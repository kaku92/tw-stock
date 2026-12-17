/* 盤後分析＋持續學習（GitHub Actions 在 scripts/update.py 之後執行；需要 Node 18 以上，不用安裝套件）
 *
 * 做的事：
 *  1. 記下模型「開盤前」的預測（data/journal.json），收盤後自動對答案 → 真正的實戰成績，不會因為換手機而不見
 *  2. 收盤後把當天漲跌拆成各因素（美股、外資、匯率…）
 *  3. 抓 PTT 股票板「盤後閒聊」推文、當天熱門文章、鉅亨網新聞：大家偏多還偏空、把漲跌歸因到什麼
 *  4. 長期比較：大家的情緒能不能預測隔天？模型猜錯的日子大家在講什麼？→ 寫成「學到什麼」
 *  5. 輸出 data/postmarket.js 給網頁顯示
 *
 * 這是學習用的統計，不是投資建議。 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..'), DATA = path.join(ROOT, 'data');
const E = require('../js/engine.js'), TD = require('../js/discuss.js'), CAL = require('../js/calendar.js');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36';
const BACKFILL_FROM = process.env.BACKFILL_FROM || '2025-10-01';   // 盤後閒聊往回補到哪一天
const MAX_FETCH = +(process.env.MAX_FETCH || 60);                  // 每次最多補幾天（對 PTT 客氣一點）

const log = (...a) => console.log(...a);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const twNow = () => new Date(Date.now() + 8 * 3600e3);              // 用 UTC 欄位讀出來就是台灣時間
const twDate = d => d.toISOString().slice(0, 10);
const round = (x, d) => x == null || !isFinite(x) ? null : Math.round(x * Math.pow(10, d)) / Math.pow(10, d);

async function getText(url, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA, Cookie: 'over18=1' }, signal: AbortSignal.timeout(30000) });
      if (r.status === 404) return null;
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.text();
    } catch (e) { log('  retry', url, e.message); await sleep(2000); }
  }
  return null;
}
function readJson(f, def) { try { return JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8')); } catch (e) { return def; } }
function writeJson(f, o) { fs.writeFileSync(path.join(DATA, f), JSON.stringify(o)); }
function loadWindowScript(file) { const ctx = { window: {} }; vm.runInNewContext(fs.readFileSync(file, 'utf8'), ctx); return ctx.window; }

const D = loadWindowScript(path.join(DATA, 'data.js')).MARKET_DATA;
const LEX = loadWindowScript(path.join(ROOT, 'js', 'lexicon.js')).TW_LEXICON;
const crowd = readJson('crowd.json', { chat: {}, posts: {}, news: {}, threads: {} });
['chat', 'posts', 'news', 'threads'].forEach(k => { crowd[k] = crowd[k] || {}; });
const journal = readJson('journal.json', { fc: {} });
journal.fc = journal.fc || {};

/* ---------------- 1. PTT 盤後閒聊 ---------------- */
function quoteOf(list) { return list.filter(t => t.length >= 4 && t.length <= 40 && !/https?:/.test(t)).slice(0, 2); }
function summarizeChat(art, date) {
  // 只算「隔天開盤前」的推文，避免偷看到隔天的走勢
  const next = E.nextBizDay(date), y = +date.slice(0, 4), m0 = +date.slice(5, 7);
  const cutoff = next + ' 09:00';
  const texts = [], bullQ = [], bearQ = [], rq = [];
  art.pushes.forEach(p => {
    if (!p.md) return;
    const [mm, dd] = p.md.split('/').map(Number);
    const yy = mm < m0 ? y + 1 : y;
    const stamp = `${yy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')} ${p.hm}`;
    if (stamp >= cutoff) return;
    texts.push(p.text);
    const md = TD.mood(p.text, LEX), rs = TD.reasons(p.text);
    if (rs.length) rq.push(p.text);
    if (md > 0 && rs.length) bullQ.push(p.text); else if (md < 0 && rs.length) bearQ.push(p.text);
  });
  const s = TD.summarize(texts, LEX);
  return { n: s.n, bull: s.bull, bear: s.bear, score: s.score, reasons: s.reasons, quotes: { bull: quoteOf(bullQ), bear: quoteOf(bearQ) } };
}
async function updateChat() {
  const now = twNow(), nowStr = twDate(now) + ' ' + now.toISOString().slice(11, 16);
  let fetched = 0, page = 1, done = false;
  while (!done && page <= 40 && fetched < MAX_FETCH) {
    const h = await getText('https://www.ptt.cc/bbs/Stock/search?q=' + encodeURIComponent('盤後閒聊') + '&page=' + page);
    if (!h) break;
    const items = TD.parseList(h).filter(x => /^\[閒聊\]\s*\d{4}\/\d{2}\/\d{2}\s*盤後閒聊/.test(x.title));
    if (!items.length) break;
    for (const it of items) {
      const d = it.title.match(/(\d{4})\/(\d{2})\/(\d{2})/).slice(1).join('-');
      if (d < BACKFILL_FROM) { done = true; break; }
      const old = crowd.chat[d];
      if (old && old.final) continue;
      if (fetched >= MAX_FETCH) break;
      const art = TD.parseArticle(await getText('https://www.ptt.cc' + it.href) || '');
      fetched++;
      await sleep(600);
      if (!art) continue;
      const c = summarizeChat(art, d);
      c.href = it.href;
      c.final = nowStr >= E.nextBizDay(d) + ' 09:00';
      crowd.chat[d] = c;
      log(`  盤後閒聊 ${d}: ${c.n} 則留言，偏多 ${c.bull}／偏空 ${c.bear}`);
    }
    page++;
    await sleep(500);
  }
  log(`PTT 盤後閒聊：這次抓了 ${fetched} 天，累計 ${Object.keys(crowd.chat).length} 天`);
}

/* ---------------- 2. 當天熱門文章 ---------------- */
async function updatePosts(date) {
  const md = (+date.slice(5, 7)) + '/' + date.slice(8, 10);
  let h = await getText('https://www.ptt.cc/bbs/Stock/index.html');
  if (!h) return;
  let pageNo = Math.max(...[...h.matchAll(/\/bbs\/Stock\/index(\d+)\.html/g)].map(m => +m[1])) + 1;
  const found = [];
  for (let p = 0; p < 45; p++) {
    if (p > 0) { h = await getText(`https://www.ptt.cc/bbs/Stock/index${pageNo}.html`); await sleep(300); if (!h) break; }
    const list = TD.parseList(h);
    list.forEach(x => { if (x.md.trim() === md) found.push(x); });
    // 已經翻到更早的日期就停
    const older = list.some(x => { const [a, b] = x.md.trim().split('/').map(Number); const [c, d] = md.split('/').map(Number); return a < c || (a === c && b < d) || (a === 12 && c === 1); });
    if (older) break;
    pageNo--;
  }
  const seen = new Set();
  const hot = found.filter(x => !/^\[公告\]|盤中閒聊|盤後閒聊/.test(x.title) && x.push >= 20 && !seen.has(x.href) && seen.add(x.href))
    .sort((a, b) => b.push - a.push).slice(0, 6);
  const out = [];
  for (const x of hot) {
    const art = TD.parseArticle(await getText('https://www.ptt.cc' + x.href) || '');
    await sleep(500);
    if (!art) continue;
    const s = TD.summarize(art.pushes.map(p => p.text), LEX);
    const r = {};
    TD.reasons(x.title + '\n' + art.body).forEach(k => { r[k] = (r[k] || 0) + 3; });   // 文章本身的理由權重大一點
    Object.keys(s.reasons).forEach(k => { r[k] = (r[k] || 0) + s.reasons[k]; });
    out.push({ t: x.title, href: x.href, push: x.push, n: s.n, bull: s.bull, bear: s.bear, score: s.score, reasons: r });
  }
  if (out.length) crowd.posts[date] = out;
  log(`PTT 熱門文章 ${date}: ${out.length} 篇`);
}

/* ---------------- 3. 鉅亨網新聞標題 ---------------- */
async function updateNews(date) {
  const st = Math.floor(Date.parse(date + 'T00:00:00+08:00') / 1000);
  const titles = [];
  for (let page = 1, last = 1; page <= last && page <= 12; page++) {
    const t = await getText(`https://api.cnyes.com/media/api/v1/newslist/category/tw_stock?limit=30&startAt=${st}&endAt=${st + 86399}&page=${page}`);
    if (!t) break;
    let j; try { j = JSON.parse(t); } catch (e) { break; }
    const items = (j.items || {});
    last = +items.last_page || 1;
    (items.data || []).forEach(x => titles.push(String(x.title || '')));
    await sleep(300);
  }
  if (!titles.length) return;
  const s = TD.summarize(titles, LEX);
  const top = titles.filter(t => TD.reasons(t).length && TD.mood(t, LEX) !== 0).slice(0, 6).map(t => [t, TD.mood(t, LEX), TD.reasons(t)]);
  crowd.news[date] = { n: s.n, bull: s.bull, bear: s.bear, score: s.score, reasons: s.reasons, top };
  log(`鉅亨網新聞 ${date}: ${titles.length} 則`);
}

/* ---------------- 4. Threads（需要 Meta 開發者權杖，沒有就跳過） ---------------- */
/* ---------------- 盤中震盪：加權指數當天最高、最低（Yahoo） ---------------- */
async function updateIntraday() {
  const t = await getText('https://query1.finance.yahoo.com/v8/finance/chart/%5ETWII?range=1mo&interval=1d');
  if (!t) return;
  let r; try { r = JSON.parse(t).chart.result[0]; } catch (e) { return; }
  const q = r.indicators.quote[0], off = +(r.meta.gmtoffset || 28800);
  journal.days = journal.days || {};
  r.timestamp.forEach((ts, i) => {
    if (q.close[i] == null || q.high[i] == null) return;
    const d = new Date((ts + off) * 1000).toISOString().slice(0, 10);
    journal.days[d] = { o: round(q.open[i], 2), h: round(q.high[i], 2), l: round(q.low[i], 2), c: round(q.close[i], 2), settle: CAL.isSettle(d) };
  });
  log('加權指數最高最低：', Object.keys(journal.days).length, '天');
}

async function updateThreads(date) {
  const tok = process.env.THREADS_TOKEN;
  if (!tok) { log('Threads：沒有設定 THREADS_TOKEN，跳過'); return; }
  const texts = [];
  for (const q of ['台股', '加權指數', '台積電']) {
    const t = await getText('https://graph.threads.net/v1.0/keyword_search?q=' + encodeURIComponent(q) + '&search_type=RECENT&fields=text,timestamp&limit=100&access_token=' + encodeURIComponent(tok), 1);
    if (!t) continue;
    try { (JSON.parse(t).data || []).forEach(p => { if (p.text && twDate(new Date(Date.parse(p.timestamp) + 8 * 3600e3)) === date) texts.push(p.text); }); } catch (e) {}
  }
  if (!texts.length) { log('Threads：沒有抓到貼文'); return; }
  const s = TD.summarize(texts, LEX);
  crowd.threads[date] = { n: s.n, bull: s.bull, bear: s.bear, score: s.score, reasons: s.reasons };
  log(`Threads ${date}: ${texts.length} 則`);
}

/* ---------------- 5. 模型預測紀錄＋盤後報告 ---------------- */
const meanOf = a => a.reduce((s, v) => s + v, 0) / a.length;
function corrOf(a, b) { const ma = meanOf(a), mb = meanOf(b); let c = 0, va = 0, vb = 0; a.forEach((x, i) => { c += (x - ma) * (b[i] - mb); va += (x - ma) ** 2; vb += (b[i] - mb) ** 2; }); return c / Math.sqrt(va * vb); }
function residOn(y, x) { const mx = meanOf(x), my = meanOf(y); let c = 0, v = 0; x.forEach((xx, i) => { c += (xx - mx) * (y[i] - my); v += (xx - mx) ** 2; }); const b = c / v; return y.map((yy, i) => yy - my - b * (x[i] - mx)); }
function chatScores() { const o = {}; Object.keys(crowd.chat).forEach(d => { if (crowd.chat[d].n >= 30) o[d] = crowd.chat[d].score; }); return o; }

function analyze() {
  D.crowd = chatScores();
  const now = twNow(), nowStr = twDate(now) + ' ' + now.toISOString().slice(11, 16);
  const syms = [['^TWII', '加權指數']].concat((D.watch || []).filter(w => D.prices[w[0]]));
  const out = {};
  syms.forEach(([sym, name]) => {
    const m = E.build(D, sym);
    if (!E.forecast(m)) return;
    const a = E.backtest(m), b = E.backtest(m, null, true), c = E.backtest(m, null, 'chat');
    // 跟網頁一樣：不用情緒／全部情緒／只用盤後閒聊，回測誤差最小的就用
    let mode = true, bt = b;
    if (a.all && b.all && a.all.n >= 40 && a.all.mae < bt.all.mae * 0.99) { mode = false; bt = a; }
    if (c.all && b.all && c.all.n >= 40 && c.all.mae < bt.all.mae * 0.99 && E.forecast(m, 'chat').sentiOn) { mode = 'chat'; bt = c; }
    const use = mode !== true, fc = E.forecast(m, mode, bt);
    // 開盤前的預測才記（開盤後就鎖住，不再改）
    if (nowStr < fc.targetDate + ' 09:00') {
      const day = journal.fc[fc.targetDate] = journal.fc[fc.targetDate] || {};
      day[sym] = { made: D.updated, model: fc.model, mode: mode === true ? 'none' : mode === 'chat' ? 'chat' : 'all', base: round(fc.base, 2), ret: round(fc.retPct, 3), sigma: round(fc.sigma, 3), pUp: round(fc.pUp, 3), low: round(fc.low, 2), high: round(fc.high, 2), senti: fc.sentiOn };
    }
    // 對答案
    m.rows.forEach(r => {
      const j = (journal.fc[r.date] || {})[sym];
      if (j && j.act == null) { j.act = round(r.close, 2); j.actRet = round(r.ret, 3); j.hit = Math.sign(j.ret) === Math.sign(r.ret); j.inBand = r.close >= j.low && r.close <= j.high; }
    });
        // 當天外資資料還沒出來（約 15:00 公布）→ 先用不含外資的拆解
    const lastD = m.rows[m.rows.length - 1].date;
    let A = E.attribution(m), noFlow = false;
    if (!A || !A.days.some(d => d.date === lastD)) { A = E.attribution(m, ['sox', 'vix', 'tnx', 'fx']); noFlow = true; }
    out[sym] = { name, m, fc, bt, a, b, c, use, mode, A, noFlow };
  });
  return out;
}

function buildReport(res) {
  const T = res['^TWII'];
  const last = T.m.rows[T.m.rows.length - 1], date = last.date;
  const nm = TD.byKey;
  const ATTR = T.A ? T.A.days.filter(d => d.date === date)[0] : null;
  const DATA_NAME = { sox: '美股半導體（費半）', vix: '市場恐慌（VIX）', tnx: '美債利率', fx: '新台幣匯率', flow: '外資買賣超', other: '其他（台灣消息、政策、個股）' };

  // 各檔今天的表現與模型成績
  const today = Object.keys(res).map(sym => {
    const r = res[sym], row = r.m.rows[r.m.rows.length - 1];
    if (row.date !== date) return null;
    const live = (journal.fc[date] || {})[sym];
    const btd = r.bt.list.filter(x => x.date === date)[0];
    const pred = live ? { ret: live.ret, low: live.low, high: live.high, hit: live.hit, inBand: live.inBand, src: 'live' }
      : btd ? { ret: round(btd.predRet, 3), low: round(btd.low, 2), high: round(btd.high, 2), hit: btd.hit, inBand: btd.inBand, src: 'replay' } : null;
    const A = r.A && r.A.days.filter(d => d.date === date)[0];
    return { sym, name: r.name, close: row.close, ret: round(row.ret, 3), pts: round(row.close - row.prevClose, 2), pred, parts: A ? Object.fromEntries(Object.keys(A.parts).map(k => [k, round(A.parts[k], 3)])) : null };
  }).filter(Boolean);

  // 數據拆解：前三大因素
  const parts = ATTR ? Object.keys(ATTR.parts).map(k => [k, ATTR.parts[k]]).sort((x, y) => Math.abs(y[1]) - Math.abs(x[1])) : [];
  const dataTop = parts.filter(p => p[0] !== 'other').slice(0, 2).filter(p => Math.abs(p[1]) >= 0.15).map(p => p[0]);

  // 大家說的原因（盤後閒聊＋熱門文章＋新聞）
  const said = {};
  const add = (r, w) => Object.keys(r || {}).forEach(k => { said[k] = (said[k] || 0) + r[k] * w; });
  const chat = crowd.chat[date], news = crowd.news[date], posts = crowd.posts[date] || [], thr = crowd.threads[date];
  if (chat) add(chat.reasons, 1);
  posts.forEach(p => add(p.reasons, 1));
  if (news) add(news.reasons, 2);
  if (thr) add(thr.reasons, 1);
  const saidTop = TD.topReasons(said, 3);
  const saidData = saidTop.map(k => nm[k].data).filter(Boolean);
  const agree = dataTop.length && saidTop.length ? dataTop.some(k => saidData.indexOf(k) >= 0) : null;

  // 盤中震盪
  const dd = (journal.days || {})[date], prevClose = last.prevClose;
  let swing = null;
  if (dd && prevClose) {
    swing = { open: dd.o, high: dd.h, low: dd.l, close: last.close, prev: prevClose,
      lowPct: round((dd.l / prevClose - 1) * 100, 2), highPct: round((dd.h / prevClose - 1) * 100, 2), range: round((dd.h - dd.l) / prevClose * 100, 2), settle: dd.settle };
    swing.big = swing.range >= 3;
    swing.reversal = (swing.lowPct <= -1.5 && last.ret > 0) || (swing.highPct >= 1.5 && last.ret < 0);
  }
  // 結算日 vs 平常日的盤中震幅（資料從 postmarket 開始跑後累積）
  const dk = Object.keys(journal.days || {}).sort(), rng = { s: [], o: [] };
  dk.forEach((d, i) => { if (!i) return; const x = journal.days[d], p = journal.days[dk[i - 1]].c; (x.settle ? rng.s : rng.o).push((x.h - x.l) / p * 100); });
  const avg = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : null;
  const settleStat = { n: rng.s.length, settle: round(avg(rng.s), 2), other: round(avg(rng.o), 2), nOther: rng.o.length };
  const nextWork = E.nextBizDay(date), upcoming = CAL.upcoming(nextWork, 7);

  /* ---- 長期學習 ---- */
  const L = [];
  const rowsT = T.m.rows, idx = {}; rowsT.forEach((r, i) => { idx[r.date] = i; });
  // (a) 實戰成績（開盤前記下的預測）
  const liveT = Object.keys(journal.fc).filter(d => journal.fc[d]['^TWII'] && journal.fc[d]['^TWII'].act != null).map(d => journal.fc[d]['^TWII']);
  const live = { n: liveT.length, hit: liveT.filter(x => x.hit).length, band: liveT.filter(x => x.inBand).length };
  // (b) 盤後閒聊情緒 → 隔天加權指數方向
  function evalCrowd(src, minAbs) {
    let n = 0, hit = 0, same = 0, sameN = 0, up = 0; const xs = [], ys = [], ss = [];
    Object.keys(src).forEach(d => {
      const v = src[d]; if (v == null) return;
      const i = idx[d];
      if (i != null && Math.abs(v) >= minAbs) { sameN++; if (Math.sign(v) === Math.sign(rowsT[i].ret)) same++; }
      // 隔一個交易日
      let j = i != null ? i + 1 : rowsT.findIndex(r => r.date > d);
      if (j < 0 || j >= rowsT.length || !rowsT[j]) return;
      xs.push(v); ys.push(rowsT[j].ret); ss.push(rowsT[j].sox);
      if (Math.abs(v) < minAbs) return;
      n++; if (Math.sign(v) === Math.sign(rowsT[j].ret)) hit++; if (rowsT[j].ret > 0) up++;
    });
    const mx = xs.reduce((s, v) => s + v, 0) / (xs.length || 1), my = ys.reduce((s, v) => s + v, 0) / (ys.length || 1);
    let c = 0, vx = 0, vy = 0; xs.forEach((x, i) => { c += (x - mx) * (ys[i] - my); vx += (x - mx) ** 2; vy += (ys[i] - my) ** 2; });
    // 扣掉「昨晚美股（費半）」的影響後還剩多少關係：留言常在晚上看完美股才寫，等於間接反映美股
    let pcorr = null;
    const ok = xs.map((x, i) => ss[i] != null), X = xs.filter((x, i) => ok[i]), Y = ys.filter((x, i) => ok[i]), S = ss.filter((x, i) => ok[i]);
    if (X.length > 30) { const r = (a, b) => residOn(a, b); pcorr = round(corrOf(r(X, S), r(Y, S)), 3); }
    return { n, hit: n ? hit / n : null, alwaysUp: n ? up / n : null, sameDay: sameN ? same / sameN : null, corr: xs.length > 10 ? round(c / Math.sqrt(vx * vy), 3) : null, corrUS: X.length > 30 ? round(corrOf(X, S), 3) : null, pcorr, days: xs.length };
  }
  const chatEval = evalCrowd(D.crowd, 0.05);
  const pttTitles = {}; Object.keys((D.sentiment || {}).ptt || {}).forEach(d => { pttTitles[d] = TD.score(D.sentiment.ptt[d]); });
  const pttEval = evalCrowd(pttTitles, 0.05);
  // (c) 模型猜錯的日子，大家在討論什麼（用回測的「當時預測」，資料比較多）
  const btMap = {}; T.bt.list.forEach(x => { btMap[x.date] = x; });
  const missTags = {}, okTags = {}; let missN = 0, okN = 0;
  Object.keys(crowd.chat).forEach(d => {
    const b = btMap[d]; if (!b) return;
    const tops = TD.topReasons(crowd.chat[d].reasons, 3);
    if (!b.inBand) { missN++; tops.forEach(k => { missTags[k] = (missTags[k] || 0) + 1; }); }
    else { okN++; tops.forEach(k => { okTags[k] = (okTags[k] || 0) + 1; }); }
  });
  const tagLift = Object.keys(TD.byKey).map(k => ({ key: k, name: nm[k].name, data: nm[k].data, miss: missN ? (missTags[k] || 0) / missN : 0, ok: okN ? (okTags[k] || 0) / okN : 0 }))
    .filter(x => x.miss > 0 || x.ok > 0).sort((a, b) => (b.miss - b.ok) - (a.miss - a.ok));
  // (d) 大家說的 vs 數據說的：歷史上多常一致
  const hist = (journal.agree || []).filter(x => x.date !== date);
  if (agree != null) hist.push({ date, agree, said: saidTop, data: dataTop });
  journal.agree = hist.slice(-250);
  const agreeRate = journal.agree.length ? journal.agree.filter(x => x.agree).length / journal.agree.length : null;

  /* ---- 寫成白話的「學到什麼」 ---- */
  const pc = x => Math.round(x * 100) + '%';
  const dLabel = (+date.slice(5, 7)) + '/' + (+date.slice(8, 10));
  const t0 = today.filter(x => x.sym === '^TWII')[0];
  if (t0 && t0.pred) L.push(`${dLabel} 模型${t0.pred.src === 'live' ? '開盤前' : '（用當時資料重算）'}猜加權指數 ${t0.pred.ret > 0 ? '漲' : '跌'} ${Math.abs(t0.pred.ret).toFixed(2)}%，實際 ${t0.ret > 0 ? '漲' : '跌'} ${Math.abs(t0.ret).toFixed(2)}%：方向${t0.pred.hit ? '猜對' : '猜錯'}${t0.pred.inBand ? '，也在預測範圍內' : '，而且超出預測範圍（模型沒料到這麼大的變動）'}。`);
  if (t0 && t0.pred && Math.abs(t0.ret) >= 2 && Math.sign(t0.ret) === Math.sign(t0.pred.ret) && Math.abs(t0.ret) > Math.abs(t0.pred.ret) * 1.5) L.push(`大漲大跌的日子，模型通常猜對方向、但<b>低估幅度</b>（回測：漲跌超過 2% 的 66 天，方向猜對 85%，猜的幅度平均只有實際的 4 成）（這天猜 ${t0.pred.ret > 0 ? '+' : ''}${t0.pred.ret.toFixed(1)}%，實際 ${t0.ret > 0 ? '+' : ''}${t0.ret.toFixed(1)}%）。原因是前一天大跌後的「空單回補、斷頭賣完」這種籌碼效應，模型沒有這項資料。`);
  if (swing && (swing.big || swing.reversal)) L.push(`${dLabel} 盤中震盪很大：最低到 ${Math.round(swing.low).toLocaleString()} 點（${swing.lowPct}%），最高 ${Math.round(swing.high).toLocaleString()} 點（${swing.highPct > 0 ? '+' : ''}${swing.highPct}%），一天上下差了 ${swing.range}%${swing.reversal ? '，而且收盤方向跟盤中最低／最高點相反（大反轉）' : ''}。${swing.settle ? '這天是台指期結算日，大戶調整期貨部位常讓盤中急殺急拉。' : ''}模型只預測「收盤」，盤中可能先跑出預測範圍外，不要因為盤中的大跌或大漲就慌張。`);
  if (settleStat.n >= 3) L.push(`累積紀錄：台指期結算日平均盤中震幅 ${settleStat.settle}%（${settleStat.n} 次），平常日 ${settleStat.other}%（${settleStat.nOther} 天）。${settleStat.settle > settleStat.other * 1.2 ? '結算日確實比較會震盪。' : '目前看起來結算日沒有特別比較會震盪。'}`);
  else L.push('過去兩年的收盤資料：台指期結算日的「收盤漲跌」沒有比平常大（平均 1.1% vs 1.3%），但盤中可能比較震盪。從現在起每天記錄盤中最高最低，累積幾次結算日後會自動比較。');
  if (parts.length) {
    const o = parts.filter(p => p[0] === 'other')[0];
    if (o && Math.abs(o[1]) > Math.max(0.5, Math.abs(last.ret) * 0.4)) L.push(`這天的漲跌有一大塊（${o[1] > 0 ? '+' : ''}${o[1].toFixed(2)}%）不是美股、外資、匯率能解釋的，屬於「其他」：通常是台灣自己的消息、政策或大型股個別事件。這種日子要看新聞和討論才知道原因。`);
  }
  if (saidTop.length && dataTop.length) L.push(agree ? `大家這天最常提的原因（${saidTop.map(k => nm[k].name).join('、')}）跟數據拆解的最大因素（${dataTop.map(k => DATA_NAME[k]).join('、')}）一致。` : `大家這天最常提的是「${saidTop.map(k => nm[k].name).join('、')}」，但數據拆解顯示影響最大的是「${dataTop.map(k => DATA_NAME[k]).join('、')}」。討論區講的不一定是真正推動股價的原因。`);
  if (agreeRate != null && journal.agree.length >= 10) L.push(`累計 ${journal.agree.length} 天，大家說的主因和數據一致的比例是 ${pc(agreeRate)}。`);
  if (chatEval.n >= 20) {
    const h = chatEval.hit, base = Math.max(chatEval.alwaysUp, 1 - chatEval.alwaysUp);
    let v;
    if (h >= base + 0.05 && h >= 0.55) v = '比「每天都猜同一個方向」還準一點，有參考價值，但還要更多天數確認。';
    else if (h <= 0.45) v = '比擲硬幣還差，反而像「反指標」（大家越樂觀隔天越容易跌）。模型會自動學到這個負相關，但樣本不夠多時不要太相信。';
    else v = '跟擲硬幣差不多，<b>單看討論區情緒猜不出隔天漲跌</b>。';
    L.push(`PTT 盤後閒聊情緒拿來猜「隔天」加權指數：${chatEval.n} 天猜對 ${pc(h)}（每天都猜${chatEval.alwaysUp >= 0.5 ? '漲' : '跌'}的話是 ${pc(base)}）。${v}`);
    if (chatEval.pcorr != null && chatEval.corrUS != null && chatEval.corrUS >= 0.2) L.push(`但要小心：盤後閒聊的情緒跟「昨晚美股費半」的相關是 ${chatEval.corrUS.toFixed(2)}，因為很多人是晚上看完美股才留言。<b>把美股的影響扣掉之後，情緒和隔天漲跌的相關只剩 ${chatEval.pcorr.toFixed(2)}</b>（${Math.abs(chatEval.pcorr) < 0.1 ? '幾乎沒有關係' : '還有一點關係'}）。也就是說，大家的情緒多半只是轉述美股，模型本來就已經看美股了。`);
    if (chatEval.sameDay != null && chatEval.sameDay >= 0.58) L.push(`反過來看，盤後閒聊的情緒跟「當天」漲跌一致的比例是 ${pc(chatEval.sameDay)}：大家的情緒大多是在<b>反映</b>今天已經發生的漲跌，而不是預告明天。`);
  } else L.push(`PTT 盤後閒聊的歷史資料還在累積（目前 ${chatEval.n} 天可評估，至少要 20 天才下結論，120 天以上模型才會試著把它當成預測因素）。`);
  if (pttEval.n >= 20) {
    const base = Math.max(pttEval.alwaysUp, 1 - pttEval.alwaysUp);
    L.push(`PTT 股票板「文章標題」的情緒（${pttEval.n} 天）猜隔天方向猜對 ${pc(pttEval.hit)}，每天都猜${pttEval.alwaysUp >= 0.5 ? '漲' : '跌'}是 ${pc(base)}${pttEval.hit >= base + 0.05 ? '，略有幫助' : '，<b>沒有比較準</b>'}；跟「當天」漲跌一致的比例是 ${pc(pttEval.sameDay)}。`);
  }
  const lift = tagLift.filter(x => x.miss - x.ok >= 0.08 && missN >= 8)[0];
  if (lift) L.push(`模型猜錯（超出範圍）的 ${missN} 天裡，大家有 ${pc(lift.miss)} 的日子在討論「${lift.name}」，平常只有 ${pc(lift.ok)}。${lift.data ? '' : '這是模型目前<b>沒有</b>的資料，代表遇到這類消息時，模型的預測要打折扣。'}`);
  const useS = Object.keys(res).filter(s => res[s].use).map(s => res[s].name + (res[s].mode === 'chat' ? '（只用盤後閒聊）' : ''));
  const tc = res['^TWII'];
  if (tc.c && tc.c.all && tc.b.all && tc.c.all.n >= 40) L.push(`加權指數回測 ${tc.b.all.n} 天：不用情緒方向猜對 ${pc(tc.b.all.hit)}、平均誤差 ${tc.b.all.maePct.toFixed(2)}%；加入盤後閒聊情緒 ${pc(tc.c.all.hit)}、${tc.c.all.maePct.toFixed(2)}%${tc.a.all ? `；新聞＋PTT 標題＋盤後閒聊全加 ${pc(tc.a.all.hit)}、${tc.a.all.maePct.toFixed(2)}%` : ''}。差距 ${Math.abs(tc.c.all.hit - tc.b.all.hit) * tc.b.all.n < 8 ? '只有幾天，算在運氣範圍內' : '有一點'}。`);
  L.push(useS.length ? `每次更新都會重新回測，目前這些標的加入討論區情緒後誤差明顯比較小（小 1% 以上），所以自動使用：${useS.join('、')}。其他標的不使用。` : '每次更新都會重新回測，目前加入新聞／討論區情緒都沒有讓預測明顯更準（誤差要小 1% 以上才算），所以模型不使用。');

  // 把每天的「學到什麼」存起來（經驗紀錄），之後回頭看得到
  journal.notes = journal.notes || {};
  journal.notes[date] = L.map(x => x.replace(/<[^>]+>/g, ''));
  Object.keys(journal.notes).sort().slice(0, -120).forEach(d => { delete journal.notes[d]; });
  const history = rowsT.slice(-20).map(r => {
    const j = (journal.fc[r.date] || {})['^TWII'], c = crowd.chat[r.date];
    return [r.date, round(r.ret, 2), j ? j.ret : null, j ? j.hit : null, c ? c.score : null, c ? TD.topReasons(c.reasons, 2) : []];
  }).reverse();

  return {
    generated: new Date().toISOString(), date, updated: D.updated,
    today, attrTop: parts.map(p => [p[0], round(p[1], 3)]), noFlow: !!T.noFlow, swing, settleStat, upcoming,
    talk: { chat: chat || null, posts, news: news || null, threads: thr || null, saidTop, dataTop, agree },
    lessons: L,
    score: { live, backtest: T.bt.last60 ? { n: T.bt.last60.n, hit: round(T.bt.last60.hit, 3), band: round(T.bt.last60.band, 3) } : null, chat: chatEval, pttTitles: pttEval, modes: Object.fromEntries(Object.keys(res).map(k => [k, res[k].mode === true ? 'none' : res[k].mode === 'chat' ? 'chat' : 'all'])), tagLift: tagLift.slice(0, 6), missN, okN, agreeRate: round(agreeRate, 3), agreeN: journal.agree.length },
    history,
    crowd: D.crowd   // 網頁的模型也用得到
  };
}

(async function main() {
  const res0 = E.build(D, '^TWII');
  const lastDate = res0.rows[res0.rows.length - 1].date;
  log('最後一個完整交易日：', lastDate);
  const hm = twNow().toISOString().slice(11, 16), intraday = hm >= '09:00' && hm < '13:35';   // 13:30 收盤
  if (intraday) log('盤中：只更新預測紀錄，不抓討論區');
  if (!intraday) try { await updateChat(); } catch (e) { log('盤後閒聊失敗：', e.message); }
  try { await updateIntraday(); } catch (e) { log('最高最低失敗：', e.message); }
  if (!intraday) {
    try { await updatePosts(lastDate); } catch (e) { log('熱門文章失敗：', e.message); }
    try { await updateNews(lastDate); } catch (e) { log('新聞失敗：', e.message); }
    try { await updateThreads(lastDate); } catch (e) { log('Threads 失敗：', e.message); }
  }
  // 只留最近 60 天的文章／新聞明細（盤後閒聊的分數全部保留，模型要用）
  ['posts', 'news', 'threads'].forEach(k => { Object.keys(crowd[k]).sort().slice(0, -60).forEach(d => { delete crowd[k][d]; }); });
  writeJson('crowd.json', crowd);

  const res = analyze();
  const rep = buildReport(res);
  writeJson('journal.json', journal);
  fs.writeFileSync(path.join(DATA, 'postmarket.js'), 'window.POSTMARKET = ' + JSON.stringify(rep) + ';');
  log('盤後報告：', rep.date);
  rep.lessons.forEach(l => log(' -', l.replace(/<[^>]+>/g, '')));
})();
