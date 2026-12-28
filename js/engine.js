/* 台股分析與預測引擎（純 JavaScript，無需安裝）
 * 方法：滾動視窗（最近 250 個交易日，每天重新學習）的「組合預測」：
 *   一般脊迴歸、抗極端值的 Huber 迴歸、把極端輸入截掉的脊迴歸、只看費半的單因子模型，四個平均。
 *   開盤後再用「今天開盤價」更新預測。
 *   為什麼這樣做、回測結果：見 research/README.md。
 * 這是統計模型，不是投資建議。 */
(function (root) {
  'use strict';
  var WINDOW = 250, LAMBDA = 2.0, BACKTEST_DAYS = 160;

  function ln(a, b) { return (a / b - 1) * 100; }  // 簡單報酬率（%），跟新聞說的漲跌幅一致
  function bisectLeft(arr, x) { var lo = 0, hi = arr.length; while (lo < hi) { var m = (lo + hi) >> 1; if (arr[m] < x) lo = m + 1; else hi = m; } return lo; }
  function series(prices, sym) {
    var rows = (prices[sym] || []).filter(function (r) { return r[2] != null; });
    var dates = rows.map(function (r) { return r[0]; }), map = {}, adj = {};
    // r[3] = 還原股價（已扣掉配息影響），用來算真正的漲跌；沒有就用收盤價
    rows.forEach(function (r) { map[r[0]] = r[2]; adj[r[0]] = r[3] != null ? r[3] : r[2]; });
    return { dates: dates, close: map, adj: adj, rows: rows };
  }
  function lastBefore(s, date, inclusive) { var i = bisectLeft(s.dates, date); if (inclusive && s.dates[i] === date) return s.dates[i]; return i > 0 ? s.dates[i - 1] : null; }

  // 台灣時間
  function twNow(iso) { var d = iso ? new Date(iso) : new Date(); return new Date(d.getTime() + 8 * 3600e3); }
  function twDateStr(d) { return d.toISOString().slice(0, 10); }

  /* ---------- 解線性方程（高斯消去） ---------- */
  function solve(A, b) {
    var n = b.length, M = A.map(function (r, i) { return r.slice().concat([b[i]]); });
    for (var c = 0; c < n; c++) {
      var p = c; for (var r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      var t = M[c]; M[c] = M[p]; M[p] = t;
      if (Math.abs(M[c][c]) < 1e-12) continue;
      for (r = 0; r < n; r++) if (r !== c) { var f = M[r][c] / M[c][c]; for (var k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
    }
    return M.map(function (r, i) { return Math.abs(r[i]) < 1e-12 ? 0 : r[n] / r[i]; });
  }
  /* 脊迴歸：X 每列是特徵，y 為目標。特徵先標準化，回傳原始尺度係數 */
  function ridge(X, y, lambda, w) { // w：每筆資料的權重（Huber 用），不給就是等權
    var n = X.length, k = X[0].length, mu = new Float64Array(k), sd = new Float64Array(k), i, j, l, W = 0, ym = 0, x, wi;
    for (i = 0; i < n; i++) { wi = w ? w[i] : 1; W += wi; ym += wi * y[i]; x = X[i]; for (j = 0; j < k; j++) mu[j] += wi * x[j]; }
    ym /= W; for (j = 0; j < k; j++) mu[j] /= W;
    for (i = 0; i < n; i++) { wi = w ? w[i] : 1; x = X[i]; for (j = 0; j < k; j++) { var d = x[j] - mu[j]; sd[j] += wi * d * d; } }
    for (j = 0; j < k; j++) sd[j] = Math.sqrt(sd[j] / W) || 1;
    var A = [], b = [], z = new Float64Array(k);
    for (j = 0; j < k; j++) { A[j] = new Array(k).fill(0); b[j] = 0; }
    for (i = 0; i < n; i++) {
      wi = w ? w[i] : 1; x = X[i]; var yi = wi * (y[i] - ym);
      for (j = 0; j < k; j++) z[j] = (x[j] - mu[j]) / sd[j];
      for (j = 0; j < k; j++) { var wz = wi * z[j], Aj = A[j]; b[j] += z[j] * yi; for (l = j; l < k; l++) Aj[l] += wz * z[l]; }
    }
    for (j = 0; j < k; j++) { A[j][j] += lambda * W / n; for (l = 0; l < j; l++) A[j][l] = A[l][j]; }
    var bz = solve(A, b), coef = bz.map(function (c, j) { return c / sd[j]; });
    var icpt = ym - coef.reduce(function (a, c, j) { return a + c * mu[j]; }, 0);
    var resid = X.map(function (x, i) { return y[i] - predictRow(coef, icpt, x); });
    return { coef: coef, icpt: icpt, resid: resid, mu: Array.prototype.slice.call(mu), sd: Array.prototype.slice.call(sd) };
  }
  /* Huber 迴歸：誤差特別大的日子（例如暴跌）權重自動調低，不讓少數極端日主導權重（反覆加權最小平方法） */
  function huber(X, y, lambda) {
    var m = ridge(X, y, lambda);
    for (var it = 0; it < 4; it++) {
      var a = m.resid.map(Math.abs), s = median(a) / 0.6745 || 1, c = 1.345 * s;
      m = ridge(X, y, lambda, a.map(function (e) { return e <= c ? 1 : c / e; }));
    }
    return m;
  }
  function median(a) { var s = Float64Array.from(a).sort(), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; }
  function quantile(a, q) { var s = Float64Array.from(a).sort(), p = (s.length - 1) * q, l = Math.floor(p), u = Math.min(l + 1, s.length - 1); return s[l] + (s[u] - s[l]) * (p - l); }
  function predictRow(coef, icpt, x) { var s = icpt; for (var j = 0; j < coef.length; j++) s += coef[j] * x[j]; return s; }
  function ewmaStd(res, lam) { lam = lam || 0.94; var v = null; res.forEach(function (e) { v = v == null ? e * e : lam * v + (1 - lam) * e * e; }); var base = Math.sqrt(res.reduce(function (a, e) { return a + e * e; }, 0) / res.length); return Math.max(Math.sqrt(v || 0), base * 0.6); }
  function normCdf(z) { var t = 1 / (1 + 0.2316419 * Math.abs(z)), d = 0.3989423 * Math.exp(-z * z / 2); var p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return z > 0 ? 1 - p : p; }

  /* ---------- 建立每日特徵表 ---------- */
  function build(data, targetSym) {
    var P = data.prices, tgt = series(P, targetSym);
    var sox = series(P, '^SOX'), ndx = series(P, '^IXIC'), vix = series(P, '^VIX'), tnx = series(P, '^TNX'), fx = series(P, 'TWD=X');
    var flows = data.flows || {};
    var upd = twNow(data.updated), updDate = twDateStr(upd), updHM = upd.getUTCHours() * 100 + upd.getUTCMinutes();
    var dates = tgt.dates.slice(), intraday = null;
    // 若資料是在台股收盤前抓的，最後一根是盤中價，不能拿來學習
    if (dates.length && dates[dates.length - 1] === updDate && updHM < 1335) {
      var ld = dates.pop(); intraday = { date: ld, price: tgt.close[ld], open: tgt.rows[tgt.rows.length - 1][1] };
    }
    // 美股某交易日在台灣時間隔天約 05:00（冬令）/04:00（夏令）收盤；保守用 UTC 21:00 判斷是否已收盤
    var updUTC = new Date(data.updated);
    function usComplete(d) { var close = new Date(d + 'T21:05:00Z'); return updUTC >= close; }
    function usWindow(s, prevTw, tw) { // 介於兩個台股交易日之間收盤的美股報酬
      var a = lastBefore(s, prevTw), b = lastBefore(s, tw);
      if (!a || !b) return null; if (a === b) return 0; return ln(s.close[b], s.close[a]);
    }
    function lvlChg(s, prevTw, tw) { var a = lastBefore(s, prevTw), b = lastBefore(s, tw); if (!a || !b) return null; return s.close[b] - s.close[a]; }
    function fxChg(prevTw, tw) { var a = lastBefore(fx, prevTw, true), b = lastBefore(fx, tw, true); if (!a || !b || a === b) return a && b ? 0 : null; return ln(fx.close[b], fx.close[a]); }
    var openOf = {}; tgt.rows.forEach(function (q) { if (q[1] != null) openOf[q[0]] = q[1]; });
    var rows = [];
    for (var i = 1; i < dates.length; i++) {
      var t = dates[i], p = dates[i - 1];
      var r = ln(tgt.adj[t], tgt.adj[p]);
      var f = flows[t.replace(/-/g, '')];
      rows.push({ date: t, prev: p, close: tgt.close[t], prevClose: tgt.close[p], ret: r, exDiv: Math.abs((tgt.close[t] / tgt.close[p] - 1) * 100 - r) > 0.3,
        sox: usWindow(sox, p, t), ndx: usWindow(ndx, p, t), vix: lvlChg(vix, p, t), tnx: lvlChg(tnx, p, t) == null ? null : lvlChg(tnx, p, t) * 100,
        fx: fxChg(p, t), flow: f ? f[0] : null, trust: f ? f[1] : null,
        gap: openOf[t] ? ln(openOf[t], tgt.close[p]) - ((tgt.close[t] / tgt.close[p] - 1) * 100 - r) : null }); // 開盤跳空（已扣配息）
    }
    // 落後特徵（預測用：前一天已知的資訊）
    for (i = 0; i < rows.length; i++) {
      rows[i].lagRet = i > 0 ? rows[i - 1].ret : 0;
      rows[i].lagFlow = i > 0 ? rows[i - 1].flow : null;
      var m = 0; for (var k = 1; k <= 5; k++) m += i - k >= 0 ? rows[i - k].ret : 0; rows[i].mom5 = m;
    }
    // 新聞／PTT 情緒：把每則的發布時間對應到「它能影響的那個交易日」（開盤前看得到的才算）
    var senti = mapSentiment(data.sentiment, tgt.dates);
    rows.forEach(function (r) { var x = senti[r.date]; r.news = x && x.news ? x.news.score : null; r.ptt = x && x.ptt ? x.ptt.score : null; r.senti = x || null; });
    // PTT「盤後閒聊」推文情緒（由 GitHub 自動更新整理，見 scripts/postmarket.js）：收盤後到隔天開盤前的留言 → 影響下一個交易日
    var chat = mapChat(data.crowd, tgt.dates);
    rows.forEach(function (r) { r.chat = chat[r.date] != null ? chat[r.date] : null; });
    // 下一個要預測的交易日：最後一個完整台股交易日之後
    var lastTw = dates[dates.length - 1];
    var usAfter = sox.dates.filter(function (d) { return d >= lastTw && usComplete(d); });
    var usPending = !sox.dates.some(function (d) { return d >= lastTw; }) || sox.dates.filter(function (d) { return d >= lastTw; }).some(function (d) { return !usComplete(d); });
    var lastUs = usAfter.length ? usAfter[usAfter.length - 1] : null;
    function usRet(s) { var a = lastBefore(s, lastTw); if (!a || !lastUs) return 0; var b = s.dates.indexOf(lastUs) >= 0 ? lastUs : lastBefore(s, lastUs, true); return ln(s.close[b], s.close[a]); }
    function usLvl(s) { var a = lastBefore(s, lastTw); if (!a || !lastUs) return 0; var b = s.close[lastUs] != null ? lastUs : lastBefore(s, lastUs, true); return s.close[b] - s.close[a]; }
    var lastRow = rows[rows.length - 1];
    // 要預測的日子：下一個交易日；如果那天已經過去卻沒有收盤價（臨時休市），就再往後找
    var target = intraday ? intraday.date : nextBizDay(lastTw), updTw = new Date(updUTC.getTime() + 8 * 3600e3).toISOString().slice(0, 10);
    while (!intraday && target < updTw) target = nextBizDay(target);
    var next = {
      base: tgt.close[lastTw], baseDate: lastTw, targetDate: target,
      hasUS: !!lastUs, usDate: lastUs, usPending: !lastUs,
      x: { sox: usRet(sox), ndx: usRet(ndx), vix: usLvl(vix), tnx: usLvl(tnx) * 100, lagRet: lastRow.ret, lagFlow: lastRow.flow, mom5: (function () { var s = 0; for (var k = 0; k < 5; k++) s += rows[rows.length - 1 - k].ret; return s; })() },
      intraday: intraday
    };
    if (intraday && intraday.open) next.x.gap = ln(intraday.open, tgt.close[lastTw]);
    next.x.chat = chat[next.targetDate] != null ? chat[next.targetDate] : null;
    var sx = senti[next.targetDate]; next.x.news = sx && sx.news ? sx.news.score : null; next.x.ptt = sx && sx.ptt ? sx.ptt.score : null; next.senti = sx || null;
    return { rows: rows, next: next, sym: targetSym };
  }
  function sentScore(o) { return (o.bull - o.bear) / (o.bull + o.bear + 3); }
  function mapSentiment(S, twDates) {
    var out = {}; if (!S) return out;
    var cal = twDates.slice(), last = cal[cal.length - 1];
    for (var k = 0; k < 15; k++) { last = nextBizDay(last); cal.push(last); }
    function nextTrading(d, inclusive) { var i = bisectLeft(cal, d); if (inclusive && cal[i] === d) return d; if (cal[i] === d) i++; return cal[i] || null; }
    function add(t, kind, o) { if (!t) return; var e = out[t] || (out[t] = {}); var a = e[kind] || (e[kind] = { n: 0, bull: 0, bear: 0, top: [] }); a.n += o.n; a.bull += o.bull; a.bear += o.bear; a.top = a.top.concat(o.top || []); }
    Object.keys(S.news || {}).forEach(function (key) { var d = key.slice(0, 10), part = key.slice(10); add(nextTrading(d, part === 'a'), 'news', S.news[key]); });
    // PTT 只有日期沒有時間：保守起見，算到「隔一個交易日」
    Object.keys(S.ptt || {}).forEach(function (d) { add(nextTrading(d, false), 'ptt', S.ptt[d]); });
    Object.keys(out).forEach(function (t) { ['news', 'ptt'].forEach(function (k) { var a = out[t][k]; if (a) { a.score = sentScore(a); a.top.sort(function (x, y) { return Math.abs(y[1]) - Math.abs(x[1]);}); } }); });
    return out;
  }
  function mapChat(C, twDates) {
    var out = {}; if (!C) return out;
    var cal = twDates.slice(), last = cal[cal.length - 1];
    for (var k = 0; k < 15; k++) { last = nextBizDay(last); cal.push(last); }
    Object.keys(C).forEach(function (d) { var i = bisectLeft(cal, d); if (cal[i] === d) i++; var t = cal[i]; if (t && C[d] != null) out[t] = C[d]; });
    return out;
  }
  // 台股平日休市日（只列週一～五）。來源：證交所「開休市日期」公告；每年 11 月左右公布隔年的，記得補上。
  // 沒列到的（例如颱風假）也不會卡住：build() 發現目標日已經過去卻沒開盤，會自動往後找。
  var TW_HOLIDAYS = ['2026-12-25',
    '2027-01-01', '2027-02-02', '2027-02-03', '2027-02-04', '2027-02-05', '2027-02-08', '2027-02-09', '2027-02-10', '2027-03-01', '2027-04-05', '2027-04-06', '2027-04-30',
    '2027-06-09', '2027-09-15', '2027-09-28', '2027-10-11', '2027-10-25', '2027-12-24', '2027-12-31'];
  function nextBizDay(d) {
    var x = new Date(d + 'T00:00:00Z'), s;
    do { x = new Date(x.getTime() + 864e5); s = x.toISOString().slice(0, 10); } while (x.getUTCDay() === 0 || x.getUTCDay() === 6 || TW_HOLIDAYS.indexOf(s) >= 0);
    return s;
  }

  /* ---------- 預測模型 ---------- */
  var FEATS_B = ['sox', 'ndx', 'vix', 'tnx', 'lagRet', 'lagFlow', 'mom5', 'news', 'ptt', 'chat'];   // 美股已收盤
  var FEATS_A = ['lagRet', 'lagFlow', 'mom5', 'news', 'ptt', 'chat'];                               // 美股尚未收盤
  var NAMES = { gap: '今天開盤漲跌（已知）', sox: '昨晚費城半導體', ndx: '昨晚那斯達克', vix: 'VIX 恐慌指數變化', tnx: '美國10年債殖利率變化', lagRet: '前一天台股漲跌', lagFlow: '前一天外資買賣超', mom5: '近5日累積漲跌', news: '新聞情緒（開盤前）', ptt: 'PTT 股票板情緒', chat: 'PTT 盤後閒聊情緒', fx: '新台幣匯率變化', flow: '當天外資買賣超' };
  function usable(row, feats) { return feats.every(function (f) { return row[f] != null && isFinite(row[f]); }); }
  function trainSet(rows, feats, end, target) {
    var X = [], y = [];
    for (var i = Math.max(0, end - WINDOW * 2); i < end; i++) { var t = target(rows[i]); if (t != null && isFinite(t) && usable(rows[i], feats)) { X.push(feats.map(function (f) { return rows[i][f]; })); y.push(t); } }
    if (X.length > WINDOW) { X = X.slice(-WINDOW); y = y.slice(-WINDOW); }
    return { X: X, y: y };
  }
  /* 組合預測（forecast combination）：四個簡單模型平均。單一模型容易被少數極端日或某個因素「帶偏」，
   * 平均之後比較穩。回測（research/）：加權指數、台積電、0050 的平均誤差都小幅下降，前後兩段期間都一樣。 */
  function fit(rows, feats, end) {
    // 同一天、同一組特徵只算一次（網頁會用三種情緒設定各回測一次，特徵常常一樣）
    var key = end + '|' + feats.join(','), C = rows._fitCache || (rows._fitCache = {});
    if (!(key in C)) C[key] = fitNew(rows, feats, end);
    return C[key];
  }
  function fitNew(rows, feats, end) {
    var T = trainSet(rows, feats, end, function (r) { return r.ret; }), X = T.X, y = T.y;
    if (X.length < 60) return null;
    var k = feats.length, lo = [], hi = [], j;
    for (j = 0; j < k; j++) { var col = X.map(function (r) { return r[j]; }); lo[j] = quantile(col, 0.025); hi[j] = quantile(col, 0.975); }
    function clip(x) { return x.map(function (v, j) { return Math.min(hi[j], Math.max(lo[j], v)); }); }
    var members = [{ m: ridge(X, y, LAMBDA), idx: null, clip: false }, { m: huber(X, y, LAMBDA), idx: null, clip: false }, { m: ridge(X.map(clip), y, LAMBDA), idx: null, clip: true }];
    var js = feats.indexOf('sox');
    if (js >= 0) members.push({ m: ridge(X.map(function (r) { return [r[js]]; }), y, LAMBDA), idx: [js], clip: false });
    var base = members[0].m;
    return { feats: feats, n: X.length, mu: base.mu, coef: base.coef, sigma: ewmaStd(base.resid), members: members.length,
      // 回傳預測值與每個因素的貢獻（四個模型各自的貢獻取平均）
      predict: function (x) {
        var eff = feats.map(function () { return 0; }), tot = 0;
        members.forEach(function (o) {
          var xx = o.clip ? clip(x) : x, ids = o.idx || feats.map(function (f, j) { return j; }), m = o.m, p = m.icpt;
          ids.forEach(function (jj, q) { p += m.coef[q] * xx[jj]; eff[jj] += m.coef[q] * (xx[jj] - m.mu[q]) / members.length; });
          tot += p / members.length;
        });
        return { mu: tot, effect: eff };
      } };
  }
  /* 開盤後：已經知道今天開盤漲跌，只剩「開盤→收盤」要猜。 */
  function fitAfterOpen(rows, feats, end) {
    var F = feats.concat(['gap']), T = trainSet(rows, F, end, function (r) { return r.gap == null ? null : r.ret - r.gap; });
    if (T.X.length < 60) return null;
    var m = huber(T.X, T.y, LAMBDA); m.feats = F; m.sigma = ewmaStd(m.resid.map(function (e, i) { return T.y[i] - 0.5 * (T.y[i] - e); })); return m;
  }
  var Z80 = 1.2816;
  var USE_SENTI = true;
  function chooseFeats(rows, end, wantUS, noSenti) {
    var base = wantUS ? FEATS_B : FEATS_A;
    ['lagFlow', 'news', 'ptt', 'chat'].forEach(function (f) {
      var cnt = 0; for (var i = Math.max(0, end - WINDOW); i < end; i++) if (rows[i][f] != null) cnt++;
      // noSenti：true＝不用任何情緒；'chat'＝只用 PTT 盤後閒聊
      if (cnt < 120 || ((noSenti === true || !USE_SENTI) && (f === 'news' || f === 'ptt' || f === 'chat')) || (noSenti === 'chat' && (f === 'news' || f === 'ptt'))) base = base.filter(function (g) { return g !== f; });
    });
    return base;
  }
  /* bt：同一設定的回測結果（app.js / postmarket.js 會傳進來），用來判斷模型對這檔有沒有預測力 */
  function forecast(model, noSenti, bt) {
    var rows = model.rows, nx = model.next, feats = chooseFeats(rows, rows.length, nx.hasUS, noSenti);
    var m = rows.length ? fit(rows, feats, rows.length) : null;
    if (!m) return null; // 資料太少（少於約 60 個交易日）
    var x = feats.map(function (f) { var v = nx.x[f]; return v == null ? m.mu[feats.indexOf(f)] : v; });
    var sentiOn = feats.indexOf('news') >= 0 || feats.indexOf('ptt') >= 0 || feats.indexOf('chat') >= 0;
    var P = m.predict(x), mu = P.mu, sig = m.sigma;
    var contrib = feats.map(function (f, j) { return { key: f, name: NAMES[f], value: nx.x[f], effect: P.effect[j] }; });
    var modelId = nx.hasUS ? 'B' : 'A', afterOpen = false;
    // 開盤後更新：預測 =「開盤漲跌」+ 一半的「開盤→收盤」模型預測（回測：誤差比開盤前小 13～30%）
    if (nx.intraday && nx.x.gap != null && isFinite(nx.x.gap)) {
      var a = fitAfterOpen(rows, feats, rows.length);
      if (a) {
        var xa = a.feats.map(function (f, j) { var v = nx.x[f]; return v == null ? a.mu[j] : v; }), intra = 0.5 * predictRow(a.coef, a.icpt, xa);
        mu = nx.x.gap + intra; sig = a.sigma; modelId = 'C'; afterOpen = true;
        contrib = [{ key: 'gap', name: NAMES.gap, value: nx.x.gap, effect: nx.x.gap }].concat(a.feats.slice(0, -1).map(function (f, j) { return { key: f, name: NAMES[f], value: nx.x[f], effect: 0.5 * a.coef[j] * (xa[j] - a.mu[j]) }; }));
      }
    }
    contrib.sort(function (a, b) { return Math.abs(b.effect) - Math.abs(a.effect); });
    // 回測顯示模型連「猜不漲不跌」都比不過（例如跟美股關係不大的股票），就不硬猜方向
    var noSkill = !afterOpen && bt && bt.all && bt.all.n >= 60 && bt.all.maePct >= bt.all.zeroPct;
    if (noSkill) mu = 0;
    var pct = mu;
    return { base: nx.base, baseDate: nx.baseDate, targetDate: nx.targetDate, retPct: pct, sigma: sig, noSkill: noSkill, afterOpen: afterOpen,
      price: nx.base * (1 + (pct) / 100), low: nx.base * (1 + (pct - Z80 * sig) / 100), high: nx.base * (1 + (pct + Z80 * sig) / 100),
      pUp: 1 - normCdf(-pct / sig), contrib: contrib, model: modelId, usDate: nx.usDate, intraday: nx.intraday, n: m.n, coef: m.coef, feats: feats, senti: nx.senti, sentiOn: sentiOn };
  }

  /* ---------- 回測：每天只用「當時」已知的資料預測隔天，看準不準 ---------- */
  function backtest(model, days, noSenti) {
    var rows = model.rows, out = [], start = Math.max(80, rows.length - (days || BACKTEST_DAYS));
    for (var i = start; i < rows.length; i++) {
      var feats = chooseFeats(rows, i, true, noSenti), m = fit(rows, feats, i);
      if (!m || !usable(rows[i], feats)) continue;
      var x = feats.map(function (f) { return rows[i][f]; }), mu = m.predict(x).mu, sig = m.sigma;
      var r = rows[i], pb = r.close / (1 + r.ret / 100); // 除息日用「扣掉配息後」的前一日價格
      out.push({ date: r.date, prevClose: r.prevClose, actual: r.close, actRet: r.ret, predRet: mu, sigma: sig,
        pred: pb * (1 + (mu) / 100), low: pb * (1 + (mu - Z80 * sig) / 100), high: pb * (1 + (mu + Z80 * sig) / 100), exDiv: r.exDiv,
        hit: Math.sign(mu) === Math.sign(r.ret), inBand: Math.abs(r.ret - mu) <= Z80 * sig, soxBeta: m.coef[feats.indexOf('sox')], flowBeta: feats.indexOf('lagFlow') >= 0 ? m.coef[feats.indexOf('lagFlow')] : null });
    }
    function stats(a) {
      if (!a.length) return null;
      var mae = a.reduce(function (s, o) { return s + Math.abs(o.actual - o.pred); }, 0) / a.length;
      var naive = a.reduce(function (s, o) { return s + Math.abs(o.actual - o.prevClose); }, 0) / a.length;
      return { n: a.length, hit: a.filter(function (o) { return o.hit; }).length / a.length, band: a.filter(function (o) { return o.inBand; }).length / a.length, mae: mae, naiveMae: naive, maePct: a.reduce(function (s, o) { return s + Math.abs(o.actRet - o.predRet); }, 0) / a.length,
        zeroPct: a.reduce(function (s, o) { return s + Math.abs(o.actRet); }, 0) / a.length };
    }
    return { list: out, all: stats(out), last20: stats(out.slice(-20)), last60: stats(out.slice(-60)) };
  }

  /* ---------- 漲跌歸因：把每天的漲跌拆成各因素的貢獻 ---------- */
  var ATTR_ALL = ['sox', 'vix', 'tnx', 'fx', 'flow'];
  var ATTR_NAMES = { sox: '美股半導體（費半）', vix: '市場恐慌（VIX）', tnx: '美債利率', fx: '新台幣匯率', flow: '外資買賣超', other: '其他（台灣消息、情緒、個股）' };
  function attribution(model, keys) {
    var ATTR = keys || ATTR_ALL; // 外資資料（約 15:00 公布）還沒出來時，可以先不含外資來拆解
    var rows = model.rows.filter(function (r) { return usable(r, ATTR); });
    if (rows.length < 60) return null;
    var X = rows.map(function (r) { return ATTR.map(function (f) { return r[f]; }); }), y = rows.map(function (r) { return r.ret; });
    var m = ridge(X, y, 1.0);
    var yMean = y.reduce(function (a, b) { return a + b; }, 0) / y.length, sst = y.reduce(function (a, v) { return a + Math.pow(v - yMean, 2); }, 0);
    var sse = m.resid.reduce(function (a, v) { return a + v * v; }, 0);
    var days = rows.map(function (r, i) {
      var parts = {}; ATTR.forEach(function (f, j) { parts[f] = m.coef[j] * (r[f] - m.mu[j]); });
      parts.other = r.ret - ATTR.reduce(function (a, f) { return a + parts[f]; }, 0);
      return { date: r.date, ret: r.ret, close: r.close, pts: r.close - r.prevClose, raw: r, parts: parts };
    });
    // 單一因素相關性（給新手看的直覺）
    function corr(a, b) { var n = a.length, ma = a.reduce(function (s, v) { return s + v; }, 0) / n, mb = b.reduce(function (s, v) { return s + v; }, 0) / n, c = 0, va = 0, vb = 0; for (var i = 0; i < n; i++) { c += (a[i] - ma) * (b[i] - mb); va += Math.pow(a[i] - ma, 2); vb += Math.pow(b[i] - mb, 2); } return c / Math.sqrt(va * vb); }
    var single = ATTR.map(function (f) { var xs = rows.map(function (r) { return r[f]; }); var c = corr(xs, y); var sx = Math.sqrt(xs.reduce(function (s, v) { var mm = xs.reduce(function (a, b) { return a + b; }, 0) / xs.length; return s + Math.pow(v - mm, 2); }, 0) / xs.length); var sy = Math.sqrt(sst / y.length); return { key: f, name: ATTR_NAMES[f], corr: c, slope: c * sy / sx }; });
    return { days: days, coef: m.coef, r2: 1 - sse / sst, names: ATTR_NAMES, keys: ATTR, single: single, n: rows.length, from: rows[0].date, to: rows[rows.length - 1].date };
  }

  root.TWEngine = { mapSentiment: mapSentiment, mapChat: mapChat, nextBizDay: nextBizDay, build: build, forecast: forecast, backtest: backtest, attribution: attribution, NAMES: NAMES, ATTR_NAMES: ATTR_NAMES, twNow: twNow };
  if (typeof module !== 'undefined') module.exports = root.TWEngine;
})(typeof window !== 'undefined' ? window : globalThis);
