/* 研究用：比較各種「縮小預測誤差」的做法（逐日 walk-forward，只用當天以前的資料）。
 * 執行：node research/backtest.js [起始列，預設 80]
 * 不影響網站；網站實際用的模型在 js/engine.js。 */
global.window = global;
require('../data/data.js');
const E = require('../js/engine.js');
const D = window.MARKET_DATA;
const START = +(process.argv[2] || 80), WIN = 250;

function solve(A, b) { const n = b.length, M = A.map((r, i) => r.concat([b[i]]));
  for (let c = 0; c < n; c++) { let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r; [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; } }
  return M.map((r, i) => r[n] / r[i]); }
// 加權脊迴歸（特徵標準化），w=null 為等權
function ridge(X, y, lam, w) {
  const n = X.length, k = X[0].length; w = w || X.map(() => 1); const W = w.reduce((a, b) => a + b, 0);
  const mu = [], sd = [];
  for (let j = 0; j < k; j++) { let s = 0; for (let i = 0; i < n; i++) s += w[i] * X[i][j]; mu[j] = s / W; let v = 0; for (let i = 0; i < n; i++) v += w[i] * (X[i][j] - mu[j]) ** 2; sd[j] = Math.sqrt(v / W) || 1; }
  const ym = y.reduce((a, v, i) => a + w[i] * v, 0) / W;
  const Z = X.map(x => x.map((v, j) => (v - mu[j]) / sd[j]));
  const A = [], b = [];
  for (let j = 0; j < k; j++) { A[j] = []; for (let l = 0; l < k; l++) { let s = 0; for (let i = 0; i < n; i++) s += w[i] * Z[i][j] * Z[i][l]; A[j][l] = s + (j === l ? lam * W / n : 0); }
    let s = 0; for (let i = 0; i < n; i++) s += w[i] * Z[i][j] * (y[i] - ym); b[j] = s; }
  const bz = solve(A, b), coef = bz.map((c, j) => c / sd[j]);
  const icpt = ym - coef.reduce((a, c, j) => a + c * mu[j], 0);
  return { coef, icpt, mu, sd, pred: x => icpt + coef.reduce((a, c, j) => a + c * x[j], 0) };
}
function huber(X, y, lam) { // IRLS，門檻 1.345×MAD 尺度
  let m = ridge(X, y, lam);
  for (let it = 0; it < 8; it++) { const r = X.map((x, i) => y[i] - m.pred(x)); const s = median(r.map(Math.abs)) / 0.6745 || 1, c = 1.345 * s;
    m = ridge(X, y, lam, r.map(e => Math.abs(e) <= c ? 1 : c / Math.abs(e))); }
  return m;
}
function median(a) { const s = a.slice().sort((x, y) => x - y), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; }
function quant(a, q) { const s = a.slice().sort((x, y) => x - y), p = (s.length - 1) * q, l = Math.floor(p); return s[l] + (s[Math.min(l + 1, s.length - 1)] - s[l]) * (p - l); }
const mean = a => a.reduce((x, y) => x + y, 0) / a.length;

const FEATS = ['sox', 'ndx', 'vix', 'tnx', 'lagRet', 'lagFlow', 'mom5'];
function feats(rows, end) { return FEATS.filter(f => f !== 'lagFlow' || rows.slice(Math.max(0, end - WIN), end).filter(r => r[f] != null).length >= 120); }
const ok = (r, F) => F.every(f => r[f] != null && isFinite(r[f]));
function train(rows, end, F, target) {
  const X = [], y = [], idx = [];
  for (let i = Math.max(0, end - WIN * 2); i < end; i++) if (ok(rows[i], F) && target(rows[i]) != null) { X.push(F.map(f => rows[i][f])); y.push(target(rows[i])); idx.push(i); }
  const s = Math.max(0, X.length - WIN); return { X: X.slice(s), y: y.slice(s), idx: idx.slice(s) };
}
function winsor(X, x) { // 依訓練資料把每個特徵限制在 2.5%～97.5% 分位數內
  const k = X[0].length, lo = [], hi = [];
  for (let j = 0; j < k; j++) { const c = X.map(r => r[j]); lo[j] = quant(c, 0.025); hi[j] = quant(c, 0.975); }
  const clip = r => r.map((v, j) => Math.min(hi[j], Math.max(lo[j], v)));
  return { X: X.map(clip), x: clip(x) };
}
function ewVol(rows, end, lam = 0.94) { let v = null; for (let i = Math.max(0, end - WIN); i < end; i++) if (rows[i].ret != null) { const e = rows[i].ret; v = v == null ? e * e : lam * v + (1 - lam) * e * e; } return v == null ? NaN : Math.sqrt(v); }

function run(sym) {
  const M = E.build(D, sym), rows = M.rows, out = [];
  const op = {}; (D.prices[sym] || []).forEach(q => { op[q[0]] = q[1]; });
  rows.forEach(r => { const o = op[r.date]; r.gap = o ? (o / r.prevClose - 1) * 100 : null; if (r.gap != null && Math.abs(r.gap - r.ret) < 1e-9 && Math.abs(r.gap) < 1e-9) r.gap = null; });
  const gap = r => r.open == null ? null : r.gapRet;
  for (let i = START; i < rows.length; i++) {
    const F = feats(rows, i), r = rows[i]; if (!ok(r, F)) continue;
    const T = train(rows, i, F, q => q.ret); if (T.X.length < 60) continue;
    const x = F.map(f => r[f]), p = {};
    const cur = ridge(T.X, T.y, 2); p.cur = cur.pred(x);
    p.zero = 0; p.mean = mean(T.y);
    for (const l of [20, 100, 400]) p['ridge' + l] = ridge(T.X, T.y, l).pred(x);
    // 自動選 λ：用窗內最後 60 天當驗證
    { const n = T.X.length, cut = n - 60; let best = null;
      for (const l of [2, 10, 30, 100, 300, 1000]) { const mm = ridge(T.X.slice(0, cut), T.y.slice(0, cut), l); const e = mean(T.X.slice(cut).map((xx, j) => Math.abs(T.y[cut + j] - mm.pred(xx)))); if (!best || e < best.e) best = { l, e }; }
      p.ridgeCV = ridge(T.X, T.y, best.l).pred(x); }
    p.huber = huber(T.X, T.y, 2).pred(x);
    const Wz = winsor(T.X, x); p.winsor = ridge(Wz.X, T.y, 2).pred(Wz.x);
    p.winHub = huber(Wz.X, T.y, 30).pred(Wz.x);
    // 精簡：只用費半（美股科技）
    { const j = F.indexOf('sox'); p.soxOnly = ridge(T.X.map(z => [z[j]]), T.y, 2).pred([x[j]]); }
    { const js = ['sox', 'vix', 'lagFlow'].map(f => F.indexOf(f)).filter(j => j >= 0); const Wy = winsor(T.X.map(z => js.map(j => z[j])), js.map(j => x[j])); p.usFlow = huber(Wy.X, T.y, 2).pred(Wy.x); }
    // 波動調整目標：預測 ret/σ，再乘回今天的 σ
    { const sig = T.idx.map(k => Math.max(0.3, ewVol(rows, k) || 1)); const m = ridge(T.X, T.y.map((v, j) => v / sig[j]), 2, sig.map(s => s * s)); p.volScaled = m.pred(x) * ewVol(rows, i); }
    // 開盤後：已知今天開盤跳空，預測「開盤→收盤」那一段（盤中更新用）
    p.afterOpen = null;
    if (r.gap != null) { const T2 = train(rows, i, F.concat(['gap']), q => q.gap == null ? null : q.ret - q.gap);
      if (T2.X.length >= 60) { const hm = huber(T2.X, T2.y, 2); p.afterOpen = r.gap + 0.5 * hm.pred(F.concat(['gap']).map(f => r[f]));
        const rs = T2.X.map((xx, j) => T2.y[j] - 0.5 * hm.pred(xx)); let v = null; rs.forEach(e => { v = v == null ? e * e : 0.94 * v + 0.06 * e * e; });
        p.aoSig = Math.max(Math.sqrt(v), 0.6 * Math.sqrt(mean(rs.map(e => e * e)))); } }
    // 區間：(1) 目前：殘差 EWMA σ × 常態 80%；(2) 依過去樣本外誤差的經驗分位數（conformal）
    const resid = T.X.map((xx, j) => T.y[j] - cur.pred(xx));
    let v = null; resid.forEach(e => { v = v == null ? e * e : 0.94 * v + 0.06 * e * e; });
    const base = Math.sqrt(mean(resid.map(e => e * e)));
    out.push({ date: r.date, act: r.ret, gap: r.gap, p, F, i, sigCur: Math.max(Math.sqrt(v), base * 0.6), volRet: ewVol(rows, i) });
  }
  // 事後縮小（Mincer–Zarnowitz 校正）：用過去 120 天的樣本外預測估計「實際 ≈ α×預測」，α 夾在 0～1
  for (let t = 0; t < out.length; t++) {
    const h = out.slice(Math.max(0, t - 120), t); let a = 1;
    if (h.length >= 40) { const sxy = h.reduce((s, o) => s + o.p.cur * o.act, 0), sxx = h.reduce((s, o) => s + o.p.cur ** 2, 0); a = Math.max(0, Math.min(1, sxy / sxx)); }
    out[t].p.calib = out[t].p.cur * a; out[t].alpha = a;
    const h2 = h.length >= 40 ? h : null; let a2 = 1;
    if (h2) { const sxy = h2.reduce((s, o) => s + o.p.winHub * o.act, 0), sxx = h2.reduce((s, o) => s + o.p.winHub ** 2, 0); a2 = Math.max(0, Math.min(1, sxy / sxx)); }
    out[t].p.winHubCal = out[t].p.winHub * a2;
    out[t].p.ens = mean([out[t].p.cur, out[t].p.huber, out[t].p.winsor, out[t].p.soxOnly]);
    out[t].p.half = out[t].p.cur * 0.5;
  }
  return { rows, out };
}

function score(out, key) {
  const e = out.map(o => o.act - o.p[key]);
  return { mae: mean(e.map(Math.abs)), rmse: Math.sqrt(mean(e.map(v => v * v))), hit: key === 'zero' ? NaN : mean(out.map(o => Math.sign(o.p[key]) === Math.sign(o.act) ? 1 : 0)),
    big: mean(out.filter(o => Math.abs(o.act) > 2).map(o => Math.abs(o.act - o.p[key]))) };
}
function intervals(out) {
  const z = 1.2816, res = [];
  out.forEach((o, t) => {
    const h = out.slice(Math.max(0, t - 120), t);
    const curW = z * o.sigCur;
    // conformal：過去 120 天 |誤差|/σ 的 80% 分位數 × 今天的 σ
    let k = z; if (h.length >= 40) k = quant(h.map(q => Math.abs(q.act - q.p.cur) / q.sigCur), 0.8);
    res.push({ inCur: Math.abs(o.act - o.p.cur) <= curW, wCur: curW, inConf: Math.abs(o.act - o.p.cur) <= k * o.sigCur, wConf: k * o.sigCur,
      pUp: 1 - normCdf(-o.p.cur / o.sigCur), pUpC: 1 - normCdf(-o.p.ens / (o.sigCur * k / z)), up: o.act > 0 ? 1 : 0 });
  });
  return res;
}
function normCdf(x) { return 0.5 * (1 + erf(x / Math.SQRT2)); }
function erf(x) { const t = 1 / (1 + 0.3275911 * Math.abs(x)), y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x); return x >= 0 ? y : -y; }
const KEYS = ['zero', 'mean', 'cur', 'ridge20', 'ridge100', 'ridge400', 'ridgeCV', 'huber', 'winsor', 'winHub', 'soxOnly', 'usFlow', 'volScaled', 'calib', 'winHubCal', 'half', 'ens'];
for (const sym of (process.env.SYMS || '^TWII,2330.TW,0050.TW').split(',')) {
  const { out } = run(sym), h = Math.floor(out.length / 2);
  console.log(`\n=== ${sym}  n=${out.length} (${out[0].date}～${out[out.length - 1].date})  前半/後半各 ${h}`);
  console.log('model        MAE    RMSE   hit  |  MAE前半 MAE後半 | 大波動日(|實際|>2%) MAE');
  for (const k of KEYS) { const a = score(out, k), b = score(out.slice(0, h), k), c = score(out.slice(h), k);
    console.log(k.padEnd(11), a.mae.toFixed(3), a.rmse.toFixed(3), isNaN(a.hit) ? '  - ' : (a.hit * 100).toFixed(0) + '%', ' |', b.mae.toFixed(3), ' ', c.mae.toFixed(3), ' |', a.big.toFixed(3)); }
  // Diebold–Mariano 檢定（絕對誤差差異，Newey–West 5 期）：t 大於約 2 才算統計上顯著
  const dm = (a, b, L = out) => { const d = L.map(o => Math.abs(o.act - o.p[a]) - Math.abs(o.act - o.p[b])), m = mean(d), n = d.length; let v = mean(d.map(x => (x - m) ** 2));
    for (let l = 1; l <= 5; l++) { let c = 0; for (let t = l; t < n; t++) c += (d[t] - m) * (d[t - l] - m); v += 2 * (1 - l / 6) * c / n; } return m / Math.sqrt(v / n); };
  console.log(`DM t 值（負＝前者誤差較小）：ens vs cur ${dm('ens', 'cur').toFixed(2)}；huber vs cur ${dm('huber', 'cur').toFixed(2)}；cur vs zero ${dm('cur', 'zero').toFixed(2)}；half vs cur ${dm('half', 'cur').toFixed(2)}`);
  const ao = out.filter(o => o.p.afterOpen != null);
  console.log(`DM t：開盤後 vs 開盤前 ${dm('afterOpen', 'cur', ao).toFixed(2)}`);
  console.log(`開盤後更新（已知開盤價，開盤價＋一半的盤中模型）n=${ao.length}: MAE ${score(ao, 'afterOpen').mae.toFixed(3)}  hit ${(score(ao, 'afterOpen').hit * 100).toFixed(0)}%   同期開盤前 cur MAE ${score(ao, 'cur').mae.toFixed(3)}；只用開盤跳空當預測 MAE ${mean(ao.map(o => Math.abs(o.act - o.gap))).toFixed(3)}`);
  const I = intervals(out), I2 = I.slice(h);
  console.log(`80% 區間：目前 涵蓋 ${(mean(I.map(q => q.inCur)) * 100).toFixed(0)}%（後半 ${(mean(I2.map(q => q.inCur)) * 100).toFixed(0)}%）平均半寬 ${mean(I.map(q => q.wCur)).toFixed(2)}%；conformal 涵蓋 ${(mean(I.map(q => q.inConf)) * 100).toFixed(0)}%（後半 ${(mean(I2.map(q => q.inConf)) * 100).toFixed(0)}%）半寬 ${mean(I.map(q => q.wConf)).toFixed(2)}%`);
  const bins = [[0, .3], [.3, .45], [.45, .55], [.55, .7], [.7, 1.01]].map(([a, b]) => { const s = I.filter(q => q.pUp >= a && q.pUp < b); return `${a}-${b > 1 ? 1 : b}: 說${s.length ? (mean(s.map(q => q.pUp)) * 100).toFixed(0) : '-'}% 實${s.length ? (mean(s.map(q => q.up)) * 100).toFixed(0) : '-'}% (n=${s.length})`; });
  console.log('上漲機率校準 ' + bins.join(' | '));
  console.log(`Brier（越小越好）：目前 ${mean(I.map(q => (q.pUp - q.up) ** 2)).toFixed(4)}  新 ${mean(I.map(q => (q.pUpC - q.up) ** 2)).toFixed(4)}  （永遠說50% = 0.25）`);
  console.log(`開盤後 80% 範圍涵蓋 ${(mean(ao.map(o => Math.abs(o.act - o.p.afterOpen) <= 1.2816 * o.p.aoSig ? 1 : 0)) * 100).toFixed(0)}%（後半 ${(mean(ao.slice(Math.floor(ao.length / 2)).map(o => Math.abs(o.act - o.p.afterOpen) <= 1.2816 * o.p.aoSig ? 1 : 0)) * 100).toFixed(0)}%），平均半寬 ${mean(ao.map(o => 1.2816 * o.p.aoSig)).toFixed(2)}%`);
  module.exports[sym] = out;
}
