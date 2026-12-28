(function () {
  'use strict';
  var E = window.TWEngine, D = window.MARKET_DATA;
  var $ = function (id) { return document.getElementById(id); };
  if (!D) { $('loaderr').innerHTML = '<div class="err">找不到資料檔 data/data.js。請先按兩下「更新資料.bat」。</div>'; return; }
  var hasChart = typeof Chart !== 'undefined';
  if (!hasChart) $('loaderr').innerHTML = '<div class="err">圖表元件沒有載入（可能沒連網）。文字和表格仍可使用。</div>';
  var WATCH = D.watch || [['2330.TW', '台積電'], ['0050.TW', '元大台灣50'], ['00406A.TW', '中信台灣收益成長']];
  var SYMS = [['^TWII', '加權指數']].concat(WATCH.filter(function (w) { return D.prices[w[0]]; }).map(function (w) { return [w[0], (w[1] ? w[1] + ' ' : '') + w[0].replace(/\.TWO?$/, '')]; }));
  var PM = window.POSTMARKET || null;
  if (PM && PM.crowd) D.crowd = PM.crowd; // PTT 盤後閒聊情緒（模型會自己判斷要不要用）
  var DPS = { '^TWII': 0 };
  SYMS.forEach(function (x) { if (x[0] === '^TWII') return; var p = D.prices[x[0]], last = p[p.length - 1][2]; DPS[x[0]] = last >= 500 ? 0 : 2; });
  var NOTES = { '0050.TW': '追蹤台灣市值前 50 大公司，台積電占很大比重，走勢跟加權指數很像。', '00406A.TW': '主動式 ETF，2026/6 才上市（資料較少，預測較不穩）。每月配息，除息那天股價會少掉配息金額，那不是虧損；這裡的漲跌都用「還原配息」後計算。' };
  var COLORS = { sox: '#257de0', vix: '#f47230', tnx: '#00b894', fx: '#f2a600', flow: '#ee7fac', other: '#9aa0a6' };
  var UP = '#d93025', DOWN = '#0a8a2e';
  function f(n, d) { return n == null || !isFinite(n) ? '—' : n.toLocaleString('zh-TW', { minimumFractionDigits: d || 0, maximumFractionDigits: d || 0 }); }
  function pct(n, d) { return n == null || !isFinite(n) ? '—' : (n > 0 ? '+' : '') + n.toFixed(d == null ? 2 : d) + '%'; }
  function cls(n) { return n > 0 ? 'up' : n < 0 ? 'down' : ''; }
  function md(d) { return d.slice(5).replace('-', '/'); }
  var todayTw = E.twNow().toISOString().slice(0, 10);
  var upd = E.twNow(D.updated), updHM = upd.toISOString().slice(5, 16).replace('-', '/').replace('T', ' ');
  $('upd').textContent = upd.toISOString().slice(0, 16).replace('T', ' ') + '（台灣時間）';

  var models = {}, fcs = {}, bts = {};
  var SHORT = [];
  var SENTI = {}; // 每檔自動決定：加入情緒分數的回測比較準才使用
  SYMS = SYMS.filter(function (s) {
    var m = models[s[0]] = E.build(D, s[0]);
    if (!E.forecast(m)) { SHORT.push(s[1]); return false; }
    var a = E.backtest(m), b = E.backtest(m, null, true), c = E.backtest(m, null, 'chat');
    // 三種都回測：不用情緒／全部情緒／只用 PTT 盤後閒聊，誤差最小的就用
    var mode = true, best = b;
    if (a.all && b.all && a.all.n >= 40 && a.all.mae < best.all.mae * 0.99) { mode = false; best = a; }
    if (c.all && b.all && c.all.n >= 40 && c.all.mae < best.all.mae * 0.99 && E.forecast(m, 'chat').sentiOn) { mode = 'chat'; best = c; }
    var use = mode !== true;
    SENTI[s[0]] = { use: use, mode: mode, withS: a, noS: b, chat: c };
    bts[s[0]] = best;
    fcs[s[0]] = E.forecast(m, mode, best);
    return true;
  });

  /* ---------- 今日預測 ---------- */
  var f0 = fcs['^TWII'];
  var note = f0.model === 'C'
    ? '台股已經開盤：預測改用<b>今天的開盤價</b>加上模型對「開盤到收盤」這段的估計，比開盤前的預測準（回測平均誤差小約 13～30%）。'
    : f0.model === 'B'
    ? '已用到美股 ' + md(f0.usDate) + ' 收盤資料（費半、那斯達克、VIX、美債），預測 <b>' + md(f0.targetDate) + '</b> 的台股收盤。'
    : '美股還沒收盤，這是只靠台股自己資料的「初步預測」，範圍較寬。<b>建議明天早上 6 點後再更新一次</b>，會用到昨晚美股、準很多。';
  if (f0.intraday) note += ' 資料抓取時台股還在盤中，最新價只當參考，不拿來學習。';
  $('fcnote').innerHTML = note;
  function verdict(r) { var a = Math.abs(r); if (a < 0.3) return ['flat', '→ 差不多']; var w = a < 1.5 ? '小' : '大'; return r > 0 ? ['up', '▲ 看' + w + '漲'] : ['down', '▼ 看' + w + '跌']; }
  function tip(t) { return '<button class="tip" data-tip="' + t.replace(/"/g, '&quot;') + '" aria-label="說明">?</button>'; }
  var TIP_RANGE = '<b>80% 可能範圍</b>：模型認為收盤價大約<b>十次有八次</b>會落在這個範圍裡。遇到大新聞的日子常常會跑出去。';
  var TIP_PUP = '<b>上漲機率</b>：模型估計收盤會比前一個交易日高的機率。50% 就是完全沒把握，像擲硬幣。<small>模型過去的實際命中率請看「預測準不準」，通常比這個數字低。</small>';
  var TIP_MODEL = '<b>含美股</b>：已經用到昨晚美股收盤（費半、那斯達克等），比較準。<br><b>初步</b>：美股還沒收盤，只靠台股自己的資料，範圍比較寬。<br><b>開盤後更新</b>：台股開盤後，用今天的開盤價重新估收盤，最準。';
  var MODEL_LBL = { A: '初步', B: '含美股', C: '開盤後更新' };
  var WDS = '日一二三四五六';
  function mdw(d) { return md(d) + '（' + WDS[new Date(d + 'T00:00:00Z').getUTCDay()] + '）'; }
  var TAG_REAL = '<span class="tg real">✔ 實際・已收盤</span>', TAG_LIVE = '<span class="tg live">⏳ 盤中・還沒收盤</span>', TAG_PRED = '<span class="tg pred">🔮 預測</span>';
  // 今天這檔「開盤前猜的 vs 實際收盤」（盤後分析有資料、而且是同一天才顯示）
  function checkOf(sym) {
    var fc = fcs[sym]; if (!PM || fc.intraday || PM.date !== fc.baseDate) return null;
    var x = (PM.today || []).filter(function (t) { return t.sym === sym; })[0]; if (!x || !x.pred) return null;
    return '<div class="check">📋 <b>' + md(PM.date) + ' 對答案</b>：' + (x.pred.src === 'live' ? '開盤前' : '') + '預測 <span class="' + cls(x.pred.ret) + '">' + pct(x.pred.ret, 1) + '</span> → 實際 <b class="' + cls(x.ret) + '">' + pct(x.ret, 1) + '</b>　' + (x.pred.hit ? '<b class="ok">✅ 方向猜對</b>' : '<b class="bad">❌ 方向猜錯</b>') + (x.pred.inBand ? '' : '<span class="muted">（超出預測範圍）</span>') + '</div>';
  }
  // 左邊＝已經確定（或盤中）的價格，右邊＝模型預測，兩個框長得不一樣
  function pairOf(s, small) {
    var fc = fcs[s[0]], q = DPS[s[0]], now = nowOf(s), v = verdict(fc.retPct);
    return '<div class="pair2' + (small ? ' sm' : '') + '">' +
      '<div class="vbox ' + (fc.intraday ? 'live' : 'real') + '">' + (fc.intraday ? TAG_LIVE : TAG_REAL) + '<div class="lbl">' + (fc.intraday ? mdw(fc.intraday.date) + ' ' + updHM.slice(6) + ' 的價格' : mdw(fc.baseDate) + ' 收盤價') + '</div><div class="val ' + cls(now.chg) + '">' + f(now.p, q) + '</div><div class="chg ' + cls(now.chg) + '">' + pct(now.chg) + '</div></div>' +
      '<div class="vbox pred">' + TAG_PRED + '<div class="lbl">猜 ' + mdw(fc.targetDate) + ' 收盤</div><div class="val ' + cls(fc.retPct) + '">' + f(fc.price, q) + '</div><div class="chg ' + cls(fc.retPct) + '">' + pct(fc.retPct) + ' <span class="verdict ' + v[0] + '">' + v[1] + '</span></div><div class="lbl">上漲機率 ' + Math.round(fc.pUp * 100) + '%' + (small ? '' : tip(TIP_PUP)) + '</div></div></div>' +
      (small ? '' : '<div class="muted" style="font-size:12px;margin-top:4px">預測的漲跌是跟 ' + md(fc.baseDate) + ' 收盤價 ' + f(fc.base, q) + ' 比</div>');
  }
  function nowOf(s) { var fc = fcs[s[0]], m = models[s[0]]; return fc.intraday ? { p: fc.intraday.price, chg: (fc.intraday.price / fc.base - 1) * 100, lbl: '盤中 ' + updHM.slice(6) } : { p: fc.base, chg: m.rows[m.rows.length - 1].ret, lbl: md(fc.baseDate) + ' 收盤' }; }
  $('fcards').innerHTML = SYMS.map(function (s, i) {
    var fc = fcs[s[0]], q = DPS[s[0]], v = verdict(fc.retPct), now = nowOf(s);
    var lo = fc.low, hi = fc.high, span = hi - lo, min = lo - span * 0.35, max = hi + span * 0.35;
    var pos = function (x) { return Math.max(0, Math.min(100, (x - min) / (max - min) * 100)); };
    var intra = fc.intraday ? '<u style="left:' + pos(fc.intraday.price) + '%" title="盤中價"></u>' : '';
    return '<div class="fc"><div class="name">' + s[1] + '</div>' +
      '<div class="muted" style="font-size:13px;margin:4px 0 8px">模型：' + MODEL_LBL[fc.model] + tip(TIP_MODEL) + '</div>' + pairOf(s) + (checkOf(s[0]) || '') +
      (fc.noSkill ? '<div class="muted" style="font-size:13px">⚠️ 回測顯示模型對這檔猜不贏「不漲不跌」（它跟美股的關係不明顯），所以預測先當 0%，只看範圍就好。</div>' : '') +
      '<div style="margin-top:6px">80% 可能範圍' + tip(TIP_RANGE) + '：<b>' + f(lo, q) + ' ～ ' + f(hi, q) + '</b></div>' +
      '<div class="bar"><i style="left:' + pos(lo) + '%;width:' + (pos(hi) - pos(lo)) + '%"></i><b style="left:' + pos(fc.price) + '%"></b>' + intra + '</div>' +
      '<div class="muted" style="font-size:12px">藍色＝預測可能範圍，深色線＝預測價' + (fc.intraday ? '，橘色線＝現在盤中價' : '') + '</div>' +
      '<div style="margin-top:6px"><span class="muted" style="font-size:13px">模型平常一天誤差約 ±' + fc.sigma.toFixed(1) + '%</span></div>' +
      (NOTES[s[0]] ? '<details><summary>關於這檔</summary><div class="muted">' + NOTES[s[0]] + '</div></details>' : '') + '</div>';
  }).join('');

  /* ---------- 今日重點（最上面的摘要） ---------- */
  (function () {
    var hrs = (Date.now() - new Date(D.updated).getTime()) / 3600e3;
    var ago = hrs < 1 ? Math.max(1, Math.round(hrs * 60)) + ' 分鐘前' : hrs < 48 ? Math.round(hrs) + ' 小時前' : Math.round(hrs / 24) + ' 天前';
    var wd = E.twNow().getUTCDay(), old = hrs > (wd === 0 || wd === 1 ? 72 : 26);
    $('fresh').className = 'fresh' + (old ? ' old' : '');
    $('fresh').innerHTML = '資料更新於 ' + updHM + '（' + ago + '）' + (old ? '。資料有點舊了，' + (location.protocol === 'file:' ? '請執行「更新資料.bat」。' : '可以到「怎麼更新」看怎麼手動更新。') : '');
    var st = f0.intraday ? '⏳ <b>現在是盤中，今天 ' + mdw(f0.intraday.date) + ' 還沒收盤。</b>橘色框是 ' + updHM.slice(6) + ' 抓到的價格（還會變）；紫色虛線框🔮是模型猜今天的收盤。'
      : f0.baseDate === todayTw ? '✔ <b>今天 ' + mdw(todayTw) + ' 已經收盤。</b>深色框是今天<b>確定的收盤價</b>；紫色虛線框🔮是模型猜<b>下一個交易日 ' + mdw(f0.targetDate) + '</b> 的收盤。'
      : '🌙 <b>今天' + (f0.targetDate !== todayTw ? '休市' : E.twNow().getUTCHours() < 9 ? '還沒開盤' : '已開盤，但還沒抓到今天的股價') + '。</b>深色框是上一個交易日 ' + mdw(f0.baseDate) + ' <b>確定的收盤價</b>；紫色虛線框🔮是模型猜 ' + mdw(f0.targetDate) + ' 的收盤。';
    $('status').innerHTML = st;
    $('homeRows').innerHTML = SYMS.map(function (s) {
      return '<div class="row"><div class="nm">' + s[1].replace(/ (\w+)$/, '<small>$1</small>') + '</div>' + pairOf(s, true) + (checkOf(s[0]) || '') + '</div>';
    }).join('') + (f0.model !== 'A' ? '' : '<p class="fresh old">美股還沒收盤，這是「初步預測」，明天早上 6 點後會比較準。</p>');
  })();
  $('fccWrap').innerHTML = SYMS.map(function (s, i) { return '<div id="fcc' + i + '"></div>'; }).join('');
  if (SHORT.length) $('fcnote').insertAdjacentHTML('beforeend', '<br>以下股票資料太少（上市不到約 3 個月），暫時無法預測：' + SHORT.join('、'));
  SYMS.forEach(function (s, i) {
    var fc = fcs[s[0]], mx = Math.max.apply(null, fc.contrib.map(function (c) { return Math.abs(c.effect); }).concat([0.5]));
    var unit = { gap: '%', sox: '%', ndx: '%', vix: ' 點', tnx: ' bp', lagRet: '%', lagFlow: ' 億', mom5: '%', news: '', ptt: '', chat: '' };
    $('fcc' + i).innerHTML = '<b>' + s[1] + '</b><div class="contrib">' + fc.contrib.map(function (c) {
      var w = Math.abs(c.effect) / mx * 50, left = c.effect >= 0 ? 50 : 50 - w;
      var val = c.value == null ? '（無資料）' : (c.key === 'lagFlow' ? f(c.value, 0) : c.value.toFixed(2)) + unit[c.key];
      return '<div>' + c.name + ' <span class="muted">' + val + '</span></div><div class="track"><span class="mid"></span><i style="left:' + left + '%;width:' + w + '%;background:' + (c.effect >= 0 ? UP : DOWN) + '"></i></div><div class="' + cls(c.effect) + '">' + pct(c.effect) + '</div>';
    }).join('') + '</div>';
  });

  /* ---------- 預測紀錄（localStorage） ---------- */
  var LOGKEY = 'tw_forecast_log_v1', log = [];
  try { log = JSON.parse(localStorage.getItem(LOGKEY) || '[]'); } catch (e) { log = []; }
  SYMS.forEach(function (s) {
    var fc = fcs[s[0]], key = s[0] + '|' + fc.targetDate + '|' + fc.model;
    if (!log.some(function (l) { return l.key === key; })) log.push({ key: key, sym: s[0], name: s[1], target: fc.targetDate, model: fc.model, made: D.updated, base: fc.base, pred: fc.price, low: fc.low, high: fc.high, pUp: fc.pUp });
  });
  try { localStorage.setItem(LOGKEY, JSON.stringify(log)); } catch (e) {}
  function renderLog() {
    var rows = log.slice().sort(function (a, b) { return a.target < b.target ? 1 : -1; });
    var h = '<thead><tr><th>預測日</th><th>標的</th><th>類型</th><th>基準</th><th>預測</th><th>範圍</th><th>實際收盤</th><th>誤差</th><th>方向</th><th>落在範圍</th></tr></thead><tbody>';
    rows.forEach(function (l) {
      var m = models[l.sym], r = m && m.rows.filter(function (x) { return x.date === l.target; })[0], act = r ? r.close : null;
      var q = DPS[l.sym] || 0, dirOk = act != null ? (Math.sign(l.pred - l.base) === Math.sign(act - l.base) ? '✔ 對' : '✘ 錯') : '等收盤';
      var band = act != null ? (act >= l.low && act <= l.high ? '✔' : '✘') : '';
      h += '<tr><td>' + l.target + '</td><td>' + l.name + '</td><td>' + (MODEL_LBL[l.model] || '初步') + '</td><td>' + f(l.base, q) + '</td><td>' + f(l.pred, q) + '</td><td>' + f(l.low, q) + '～' + f(l.high, q) + '</td><td>' + (act ? f(act, q) : '—') + '</td><td>' + (act ? f(act - l.pred, q) : '') + '</td><td>' + dirOk + '</td><td>' + band + '</td></tr>';
    });
    $('logTable').innerHTML = h + '</tbody>';
  }
  renderLog();
  $('exportLog').onclick = function () { var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(log, null, 2)], { type: 'application/json' })); a.download = 'forecast_log.json'; a.click(); };
  $('clearLog').onclick = function () { if (confirm('確定清除所有預測紀錄？')) { log = []; localStorage.removeItem(LOGKEY); renderLog(); } };


  /* ---------- 我的持股損益（存在 localStorage） ---------- */
  (function () {
    var HK = 'tw_holdings_v1', FK = 'tw_fee_v2', holds = [];
    try { holds = JSON.parse(localStorage.getItem(HK) || '[]'); } catch (e) { holds = []; }
    try { var fs = JSON.parse(localStorage.getItem(FK) || 'null'); if (fs) { $('feeRate').value = fs.r; $('feeDisc').value = fs.d; $('feeMin').value = fs.m; } } catch (e) {}
    $('hSym').innerHTML = SYMS.filter(function (s) { return s[0] !== '^TWII'; }).map(function (s) { return '<option value="' + s[0] + '">' + s[1] + '</option>'; }).join('');
    function save() { try { localStorage.setItem(HK, JSON.stringify(holds)); localStorage.setItem(FK, JSON.stringify({ r: $('feeRate').value, d: $('feeDisc').value, m: $('feeMin').value })); } catch (e) {} }
    function fee(amount) { var r = (+$('feeRate').value || 0) / 100 * (+$('feeDisc').value || 1); return Math.max(+$('feeMin').value || 0, Math.floor(amount * r)); }
    function isEtf(sym) { return /^00/.test(sym); }
    function nowPrice(sym) { var fc = fcs[sym]; return fc.intraday ? { p: fc.intraday.price, t: '盤中 ' + md(fc.intraday.date) } : { p: fc.base, t: md(fc.baseDate) + ' 收盤' }; }
    function divReceived(x) { var r = { sum: 0, n: 0 }; if (!x.date) return r; ((D.dividends || {})[x.sym] || []).forEach(function (d) { if (d[0] > x.date && d[0] <= todayTw) { r.sum += d[1] * x.qty; r.n++; } }); return r; }
    function nextDiv(sym) { return (D.upcoming || []).filter(function (u) { return u[1] === sym && u[0] > todayTw; })[0]; }
    function money(n) { return (n > 0 ? '+' : '') + f(n, 0); }
    function render() {
      var tot = { cost: 0, val: 0, pl: 0, net: 0, fc: 0, div: 0 }, cards = '';
      var h = '<thead><tr><th>標的</th><th>買進日</th><th>買進價</th><th>股數</th><th>成本（含手續費）</th><th>現價</th><th>市值</th><th>帳面損益</th><th>報酬率</th><th>已領配息（估）</th><th>含息損益</th><th>賣出實拿損益</th><th>預測收盤價下的損益</th><th></th></tr></thead><tbody>';
      holds.forEach(function (x, i) {
        if (!fcs[x.sym]) { h += '<tr><td>' + x.sym + '</td><td colspan="12" class="muted">這檔已不在自選清單或資料不足，無法計算</td><td><button data-del="' + i + '">刪除</button></td></tr>'; return; }
        var name = (SYMS.filter(function (s) { return s[0] === x.sym; })[0] || [0, x.sym])[1], q = DPS[x.sym];
        var buyAmt = x.price * x.qty, buyFee = x.fee != null && x.fee !== '' ? +x.fee : fee(buyAmt), cost = buyAmt + buyFee;
        var np = nowPrice(x.sym), val = np.p * x.qty, pl = val - cost;
        var net = val - fee(val) - Math.floor(val * (isEtf(x.sym) ? 0.001 : 0.003)) - cost;
        var fval = fcs[x.sym].price * x.qty, fpl = fval - cost;
        var dv = divReceived(x), nextDv = nextDiv(x.sym);
        tot.cost += cost; tot.val += val; tot.pl += pl; tot.net += net; tot.fc += fpl; tot.div += dv.sum;
        cards += '<div class="hcard"><div class="top"><b>' + name + '</b><span class="pl ' + cls(pl) + '">' + money(pl) + ' 元</span></div><div class="top muted" style="font-size:13.5px"><span>' + f(x.qty, 0) + ' 股 × 買進 ' + f(x.price, 2) + '</span><span class="' + cls(pl) + '">' + pct(pl / cost * 100) + '</span></div><dl>' +
          '<dt>現價（' + np.t + '）</dt><dd>' + f(np.p, q) + '</dd><dt>成本（含手續費 ' + f(buyFee, 0) + '）</dt><dd>' + f(cost, 0) + '</dd><dt>現在市值</dt><dd>' + f(val, 0) + '</dd>' +
          (x.date ? '<dt>已領配息（估，' + dv.n + ' 次）</dt><dd>' + f(dv.sum, 0) + '</dd><dt>含息損益</dt><dd class="' + cls(pl + dv.sum) + '">' + money(pl + dv.sum) + '</dd>' : '') +
          (nextDv ? '<dt>下次除息</dt><dd>' + md(nextDv[0]) + (nextDv[3] ? '，約 ' + f(nextDv[3] * x.qty, 0) + ' 元' : '') + '</dd>' : '') +
          '<dt>現在全賣實拿' + tip('<b>賣出實拿損益</b>：如果現在全部賣掉，再扣掉賣出手續費和證交稅（股票 0.3%、ETF 0.1%）後，實際賺賠多少。') + '</dt><dd class="' + cls(net) + '">' + money(net) + '</dd>' +
          '<dt>🔮 如果 ' + md(fcs[x.sym].targetDate) + ' 收在預測價</dt><dd class="' + cls(fpl) + '">' + money(fpl) + '</dd></dl>' +
          (x.date ? '' : '<div class="muted" style="font-size:12.5px;margin-top:4px">沒填買進日期，所以不會算配息。</div>') +
          '<button class="btn" data-del="' + i + '">刪除這筆</button></div>';
        h += '<tr><td>' + name + '</td><td>' + (x.date || '—') + '</td><td>' + f(x.price, 2) + '</td><td>' + f(x.qty, 0) + '</td><td>' + f(cost, 0) + '<br><small class="muted">手續費 ' + f(buyFee, 0) + (x.fee != null && x.fee !== '' ? '（實際）' : '（估算）') + '</small></td><td>' + f(np.p, q) + '<br><small class="muted">' + np.t + '</small></td><td>' + f(val, 0) + '</td><td class="' + cls(pl) + '">' + money(pl) + '</td><td class="' + cls(pl) + '">' + pct(pl / cost * 100) + '</td><td>' + (x.date ? f(dv.sum, 0) + '<br><small class="muted">' + dv.n + ' 次</small>' : '<small class="muted">填買進日才會算</small>') + (nextDv ? '<br><small class="muted">' + md(nextDv[0]) + ' 除息' + (nextDv[3] ? '，每股 ' + nextDv[3] + ' 元，約 ' + f(nextDv[3] * x.qty, 0) + ' 元' : '') + '</small>' : '') + '</td><td class="' + cls(pl + dv.sum) + '">' + money(pl + dv.sum) + '</td><td class="' + cls(net) + '">' + money(net) + '</td><td class="' + cls(fpl) + '">' + money(fpl) + '<br><small class="muted">' + md(fcs[x.sym].targetDate) + ' 預測價 ' + f(fcs[x.sym].price, q) + '</small></td><td><button data-del="' + i + '">刪除</button></td></tr>';
      });
      if (!holds.length) h += '<tr><td colspan="14" class="muted" style="text-align:center">還沒有持股，從上面輸入後按「加入」。</td></tr>';
      $('holdTable').innerHTML = h + '</tbody>';
      $('addBox').open = !holds.length;
      $('holdCards').innerHTML = cards || '<p class="muted" style="text-align:center">還沒有持股，從上面輸入後按「加入」。</p>';
      $('homeHold').innerHTML = holds.length ? '<div class="muted" style="font-size:13.5px">我的持股（' + holds.length + ' 筆）帳面損益' + tip('<b>帳面損益</b>：用現在的價格算，股票現在值多少錢，減掉當初買進花的錢（含手續費）。還沒賣掉之前都只是「帳面上」的。') + '</div><div class="pl ' + cls(tot.pl) + '">' + money(tot.pl) + ' 元 <span style="font-size:16px">' + pct(tot.pl / tot.cost * 100) + '</span></div>' +
        '<div class="muted" style="font-size:13.5px">' + (tot.div ? '含已領配息 ' + money(tot.pl + tot.div) + ' 元｜' : '') + '🔮 如果 ' + md(f0.targetDate) + ' 收在預測價：' + '<span class="' + cls(tot.fc) + '">' + money(tot.fc) + ' 元</span></div><a href="#mine" style="font-size:14px">看每一檔明細 →</a>'
        : '<div style="font-size:14.5px">還沒輸入持股。<a href="#mine">輸入你買的股票</a>，這裡就會顯示你現在賺多少、賠多少。</div>';
      $('holdSum').innerHTML = holds.length ? (
        '<div><span class="muted">總成本</span><b>' + f(tot.cost, 0) + ' 元</b></div>' +
        '<div><span class="muted">總市值</span><b>' + f(tot.val, 0) + ' 元</b></div>' +
        '<div><span class="muted">帳面損益</span><b class="' + cls(tot.pl) + '">' + money(tot.pl) + ' 元</b><span class="muted" style="font-size:12px">' + pct(tot.pl / tot.cost * 100) + '</span></div>' +
        '<div><span class="muted">已領配息（估）</span><b>' + f(tot.div, 0) + ' 元</b></div>' +
        '<div><span class="muted">含息損益</span><b class="' + cls(tot.pl + tot.div) + '">' + money(tot.pl + tot.div) + ' 元</b></div>' +
        '<div><span class="muted">全部賣出實拿損益</span><b class="' + cls(tot.net) + '">' + money(tot.net) + ' 元</b></div>' +
        '<div><span class="muted">預測收盤價下的損益</span><b class="' + cls(tot.fc) + '">' + money(tot.fc) + ' 元</b><span class="muted" style="font-size:12px">只是參考</span></div>') : '';
    }
    $('hAdd').onclick = function () {
      var p = parseFloat($('hPrice').value), q = parseInt($('hQty').value, 10);
      if (!(p > 0) || !(q > 0)) { $('formMsg').textContent = '請填入買進價和股數（都要大於 0）'; return; }
      $('formMsg').textContent = '';
      var fv = $('hFee').value; holds.push({ sym: $('hSym').value, price: p, qty: q, date: $('hDate').value || '', fee: fv === '' ? null : +fv });
      $('hPrice').value = ''; $('hQty').value = ''; $('hFee').value = ''; save(); render();
    };
    $('holdTable').onclick = $('holdCards').onclick = function (e) { var i = e.target.getAttribute('data-del'); if (i != null && confirm('確定刪除這筆持股？')) { holds.splice(+i, 1); save(); render(); } };
    ['feeRate', 'feeDisc', 'feeMin'].forEach(function (id) { $(id).onchange = function () { save(); render(); }; });
    render();
  })();

  /* ---------- 自選股票清單 ---------- */
  $('watchList').innerHTML = '<thead><tr><th>代號</th><th>名稱</th><th>最新價</th><th>資料天數</th></tr></thead><tbody>' + WATCH.map(function (w) {
    var p = D.prices[w[0]]; if (!p) return '<tr><td>' + w[0] + '</td><td>' + (w[1] || '') + '</td><td colspan="2" class="muted">沒有資料</td></tr>';
    var last = p[p.length - 1];
    return '<tr><td>' + w[0].replace(/\.TWO?$/, '') + (/\.TWO$/.test(w[0]) ? '（上櫃）' : '') + '</td><td>' + (w[1] || '') + '</td><td>' + f(last[2], last[2] >= 500 ? 0 : 2) + '<br><small class="muted">' + last[0] + '</small></td><td>' + p.length + '</td></tr>';
  }).join('') + '</tbody>';

  /* ---------- 走勢圖＋事件 ---------- */
  var tw = models['^TWII'], evMap = {};
  (window.TW_EVENTS || []).forEach(function (e) { evMap[e.date] = e; });
  var allRows = tw.rows.slice();
  if (tw.next.intraday) allRows.push({ date: tw.next.intraday.date, close: tw.next.intraday.price, ret: (tw.next.intraday.price / tw.next.base - 1) * 100, intraday: true });
  var priceChart, range = 250;
  function drawPrice() {
    if (!hasChart) return;
    var rs = allRows.slice(-range);
    var big = rs.map(function (r) { return Math.abs(r.ret) >= 4 || evMap[r.date] ? r.close : null; });
    var data = { labels: rs.map(function (r) { return r.date; }), datasets: [
      { label: '加權指數收盤', data: rs.map(function (r) { return r.close; }), borderColor: '#257de0', borderWidth: 2, pointRadius: 0, tension: 0.1 },
      { label: '大波動日', data: big, showLine: false, pointRadius: 5, pointHoverRadius: 8, pointBackgroundColor: rs.map(function (r) { return r.ret > 0 ? UP : DOWN; }), pointBorderColor: '#fff', pointBorderWidth: 2 }] };
    if (priceChart) priceChart.destroy();
    priceChart = new Chart($('priceChart'), { type: 'line', data: data, options: { maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: function (c) { if (c.datasetIndex === 1) return null; var r = rs[c.dataIndex]; return '收盤 ' + f(r.close, 0) + '（' + pct(r.ret) + '）' + (r.intraday ? ' 盤中' : ''); }, afterBody: function (it) { var e = evMap[rs[it[0].dataIndex].date]; return e ? ['📰 ' + e.title] : []; } } } },
      scales: { x: { ticks: { maxTicksLimit: 10 }, grid: { display: false } }, y: { grid: { color: '#eef0f2' } } },
      onClick: function (ev, els) { if (!els.length) return; var d = rs[els[0].index].date; var el = document.querySelector('[data-ev="' + d + '"]'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' }); else showDay(d, true); } } });
  }
  $('rangeTabs').innerHTML = [[60, '3 個月'], [125, '6 個月'], [250, '1 年'], [600, '2 年']].map(function (r) { return '<button data-r="' + r[0] + '" class="' + (r[0] === range ? 'on' : '') + '">' + r[1] + '</button>'; }).join('');
  $('rangeTabs').onclick = function (e) { var r = e.target.getAttribute('data-r'); if (!r) return; range = +r; [].forEach.call(this.children, function (b) { b.className = b === e.target ? 'on' : ''; }); drawPrice(); };
  drawPrice();
  $('phases').innerHTML = (window.TW_PHASES || []).map(function (p) { return '<div class="ev"><span class="d">' + p.from + (p.to !== p.from ? ' ～ ' + p.to : '') + '｜' + p.title + '</span><br>' + p.text + '</div>'; }).join('');
  $('events').innerHTML = (window.TW_EVENTS || []).slice().reverse().map(function (e) {
    var r = allRows.filter(function (x) { return x.date === e.date; })[0];
    var mv = r ? '<span class="' + cls(r.ret) + '">' + pct(r.ret) + (r.intraday ? '（盤中）' : '') + '</span>' : '';
    return '<div class="ev ' + (r && r.ret < 0 ? 'dn' : 'upc') + '" data-ev="' + e.date + '"><span class="d">' + e.date + '　' + e.title + '</span>　' + mv + ' <span class="pill">' + e.tag + '</span><br>' + e.why +
      '<br><small>對應因素：' + e.factors.join('、') + (e.sources.length ? '｜來源：' + e.sources.map(function (s) { return '<a href="' + s[1] + '" target="_blank" rel="noopener">' + s[0] + '</a>'; }).join('、') : '') + '</small></div>';
  }).join('');

  /* ---------- 歸因 ---------- */
  var A = E.attribution(tw), attrChart;
  var KEYS = ['sox', 'vix', 'tnx', 'fx', 'flow', 'other'];
  if (!A) { $('why').insertAdjacentHTML('beforeend', '<p class="err">外資資料不足，無法拆解。請執行更新資料。</p>'); }
  else {
    $('attrLegend').innerHTML = KEYS.map(function (k) { return '<span style="--c:' + COLORS[k] + '">' + A.names[k] + '</span>'; }).join('') + '<span style="--c:#10213a">● 實際漲跌</span>';
    var days = A.days.slice(-60);
    if (hasChart) {
      attrChart = new Chart($('attrChart'), { type: 'bar', data: { labels: days.map(function (d) { return md(d.date); }), datasets: [{ type: 'line', label: '實際漲跌', data: days.map(function (d) { return d.ret; }), showLine: false, pointRadius: 4, pointBackgroundColor: '#10213a', pointBorderColor: '#fff', pointBorderWidth: 2, order: 0 }].concat(KEYS.map(function (k) { return { label: A.names[k], data: days.map(function (d) { return d.parts[k]; }), backgroundColor: COLORS[k], borderColor: '#fff', borderWidth: 1, stack: 's', order: 1 }; })) },
        options: { maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { mode: 'index', intersect: false, callbacks: { label: function (c) { return c.dataset.label + '：' + pct(c.raw); } } } }, scales: { x: { stacked: true, grid: { display: false }, ticks: { maxTicksLimit: 15 } }, y: { stacked: true, ticks: { callback: function (v) { return v + '%'; } }, grid: { color: '#eef0f2' } } },
          onClick: function (ev, els) { if (els.length) showDay(days[els[0].index].date); } } });
    }
    var th = '<thead><tr><th>日期</th><th>收盤</th><th>漲跌</th>' + KEYS.map(function (k) { return '<th>' + A.names[k].replace(/（.*）/, '') + '</th>'; }).join('') + '<th>外資(億)</th></tr></thead><tbody>';
    A.days.slice().reverse().forEach(function (d) {
      th += '<tr data-d="' + d.date + '"><td>' + d.date + (evMap[d.date] ? ' 📰' : '') + '</td><td>' + f(d.close, 0) + '</td><td class="' + cls(d.ret) + '">' + pct(d.ret) + '</td>' + KEYS.map(function (k) { return '<td class="' + cls(d.parts[k]) + '">' + pct(d.parts[k]) + '</td>'; }).join('') + '<td class="' + cls(d.raw.flow) + '">' + f(d.raw.flow, 0) + '</td></tr>';
    });
    $('attrTable').innerHTML = th + '</tbody>';
    $('attrTable').onclick = function (e) { var tr = e.target.closest('tr[data-d]'); if (tr) showDay(tr.getAttribute('data-d')); };
    showDay(A.days[A.days.length - 1].date);
  }
  function showDay(date, scroll) {
    if (!A) return; var d = A.days.filter(function (x) { return x.date === date; })[0];
    [].forEach.call(document.querySelectorAll('#attrTable tr'), function (tr) { tr.className = tr.getAttribute('data-d') === date ? 'sel' : ''; });
    if (!d) { $('dayTitle').textContent = date + '：這天沒有完整資料可以拆解'; $('dayDetail').innerHTML = evMap[date] ? '<div class="ev">' + evMap[date].why + '</div>' : ''; if (scroll) $('why').scrollIntoView({ behavior: 'smooth' }); return; }
    var r = d.raw, parts = KEYS.map(function (k) { return [k, d.parts[k]]; }).sort(function (a, b) { return Math.abs(b[1]) - Math.abs(a[1]); });
    $('dayTitle').innerHTML = d.date + '　加權指數 <span class="' + cls(d.ret) + '">' + pct(d.ret) + '（' + (d.pts > 0 ? '+' : '') + f(d.pts, 0) + ' 點）</span>';
    var facts = [
      '前一晚費半 ' + pct(r.sox) + '、那斯達克 ' + pct(r.ndx),
      'VIX 恐慌指數 ' + (r.vix >= 0 ? '上升 ' : '下降 ') + Math.abs(r.vix).toFixed(1) + ' 點',
      '美國 10 年債殖利率 ' + (r.tnx >= 0 ? '上升 ' : '下降 ') + Math.abs(r.tnx).toFixed(0) + ' bp',
      '新台幣' + (r.fx > 0 ? '貶值 ' : r.fx < 0 ? '升值 ' : '持平 ') + Math.abs(r.fx).toFixed(2) + '%',
      '外資' + (r.flow >= 0 ? '買超 ' : '賣超 ') + f(Math.abs(r.flow), 0) + ' 億元'
    ];
    var main = parts[0][0] === 'other' ? '這天大部分的漲跌<b>無法用這些國際與資金數字解釋</b>，比較可能是台灣本地消息、個股或情緒造成。' : '這天影響最大的是<b>' + A.names[parts[0][0]] + '</b>（約 ' + pct(parts[0][1]) + '）。';
    var mx = Math.max.apply(null, parts.map(function (p) { return Math.abs(p[1]); }).concat([0.3]));
    $('dayDetail').innerHTML = '<p>' + main + '</p><p class="muted" style="font-size:13.5px">當天數據：' + facts.join('；') + '。</p><div class="contrib">' + parts.map(function (p) {
      var w = Math.abs(p[1]) / mx * 50, left = p[1] >= 0 ? 50 : 50 - w;
      return '<div>' + A.names[p[0]] + '</div><div class="track"><span class="mid"></span><i style="left:' + left + '%;width:' + w + '%;background:' + COLORS[p[0]] + '"></i></div><div class="' + cls(p[1]) + '">' + pct(p[1]) + '</div>';
    }).join('') + '</div>' + (evMap[date] ? '<div class="ev"><b>📰 新聞：' + evMap[date].title + '</b><br>' + evMap[date].why + '</div>' : '');
    if (scroll) $('dayTitle').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }


  /* ---------- 新聞與討論區情緒 ---------- */
  (function () {
    var m = models['^TWII'], fc = fcs['^TWII'];
    function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
    function sc(v) { return v == null ? '—' : '<span class="' + cls(v) + '">' + (v > 0 ? '+' : '') + v.toFixed(2) + '</span>'; }
    function tops(a, n, ptt) { if (!a || !a.top || !a.top.length) return '<span class="muted">—</span>'; return a.top.slice(0, n).map(function (x) { return '<div style="white-space:normal;text-align:left;font-size:12.5px"><span class="' + cls(x[1]) + '">' + (x[1] > 0 ? '▲' : x[1] < 0 ? '▼' : '●') + '</span> ' + esc(x[0]) + (ptt ? ' <span class="muted">(推 ' + esc(x[2]) + ')</span>' : ' <span class="muted">' + esc(x[2] || '') + '</span>') + '</div>'; }).join(''); }
    if (!D.sentiment) { $('sentiNext').innerHTML = '<p class="err">還沒有新聞／討論區資料，請執行「更新資料.bat」。</p>'; return; }
    var nx = fc.senti;
    $('sentiNext').innerHTML = '<h3>影響「' + md(fc.targetDate) + '」預測的新聞與討論</h3><div class="grid"><div class="fc"><b>鉅亨網新聞（開盤前）</b>　分數 ' + sc(nx && nx.news ? nx.news.score : null) + '　<span class="muted">' + (nx && nx.news ? nx.news.n + ' 則，利多 ' + nx.news.bull + '／利空 ' + nx.news.bear : '尚無') + '</span>' + tops(nx && nx.news, 6) + '</div>' +
      '<div class="fc"><b>PTT 股票板</b>　分數 ' + sc(nx && nx.ptt ? nx.ptt.score : null) + '　<span class="muted">' + (nx && nx.ptt ? nx.ptt.n + ' 篇' : '尚無（PTT 算到隔一個交易日）') + '</span>' + tops(nx && nx.ptt, 6, true) + '</div></div>' +
      '<p class="sub">' + (fc.sentiOn ? '這次預測有用到情緒分數（影響大小請看上方「今日預測」的因素拆解）。' : '<b>目前預測沒有使用情緒分數</b>：回測顯示加了沒有明顯比較準（見下方比較）。每次更新都會重新比較（新聞、PTT 標題、PTT 盤後閒聊），等到哪天加了誤差明顯變小，就會自動開始使用。') + '</p>' + '<p class="sub">各股票目前是否使用情緒：' + SYMS.map(function (x) { var z = SENTI[x[0]]; return x[1] + (z && z.use ? (z.mode === 'chat' ? ' ✔ 只用盤後閒聊' : ' ✔ 使用') : ' ✘ 不使用'); }).join('、') + '</p>';
    var withS = SENTI['^TWII'].withS, noS = SENTI['^TWII'].noS;
    function k(t, a, b, unit, better) { var d = a - b; return '<div><span class="muted">' + t + '</span><b>' + a.toFixed(unit === '%' ? 0 : 0) + unit + '</b><span class="muted" style="font-size:12px">沒加情緒：' + b.toFixed(0) + unit + '（' + (Math.abs(d) < 0.5 ? '差不多' : (better(d) ? '較好' : '較差')) + '）</span></div>'; }
    if (withS.all && noS.all) {
      $('sentiKpi').innerHTML = k('方向猜對', withS.all.hit * 100, noS.all.hit * 100, '%', function (d) { return d > 0; }) +
        k('平均誤差', withS.all.mae, noS.all.mae, ' 點', function (d) { return d < 0; }) +
        k('最近 60 天方向猜對', withS.last60.hit * 100, noS.last60.hit * 100, '%', function (d) { return d > 0; });
      var dh = (withS.all.hit - noS.all.hit) * 100, dm = withS.all.mae - noS.all.mae;
      $('sentiVerdict').innerHTML = '同樣 ' + withS.all.n + ' 天比較：加入新聞與 PTT 情緒後，方向命中率 ' + (dh >= 0 ? '多了 ' : '少了 ') + Math.abs(dh).toFixed(1) + ' 個百分點，平均誤差 ' + (dm <= 0 ? '少了 ' : '多了 ') + Math.abs(dm).toFixed(0) + ' 點。' + (dm >= 0 ? '<b>也就是說，目前加了情緒沒有幫助。原因可能是：開盤前的新聞和 PTT 情緒，大多已經反映在昨晚的美股（費半）裡了；而真正影響當天的突發消息，常常是盤中才出現，開盤前看不到。</b>' : '<b>情緒分數有幫上一點忙。</b>') + '樣本還不多，結論可能會隨時間改變。';
    }
    var rs = m.rows.slice(-40).reverse();
    $('sentiTable').innerHTML = '<thead><tr><th>日期</th><th>加權漲跌</th><th>新聞分數</th><th>PTT 分數</th><th style="text-align:left">主要新聞（開盤前）</th><th style="text-align:left">PTT 熱門／情緒文章</th></tr></thead><tbody>' + rs.map(function (r) {
      var x = r.senti || {};
      return '<tr><td>' + r.date + '</td><td class="' + cls(r.ret) + '">' + pct(r.ret) + '</td><td>' + sc(r.news) + '<br><small class="muted">' + (x.news ? x.news.n + ' 則' : '') + '</small></td><td>' + sc(r.ptt) + '<br><small class="muted">' + (x.ptt ? x.ptt.n + ' 篇' : '') + '</small></td><td style="min-width:260px">' + tops(x.news, 3) + '</td><td style="min-width:260px">' + tops(x.ptt, 3, true) + '</td></tr>';
    }).join('') + '</tbody>';
  })();

  /* ---------- 因素重要性 ---------- */
  if (A) {
    $('factorNote').innerHTML = '統計期間 ' + A.from + ' ～ ' + A.to + '（' + A.n + ' 個交易日）。這 5 個因素合起來大約能解釋每天漲跌的 <b>' + Math.round(A.r2 * 100) + '%</b>，剩下 ' + Math.round((1 - A.r2) * 100) + '% 來自其他消息與情緒。';
    var desc = { sox: '前一晚費半每漲 1%', vix: 'VIX 每上升 1 點', tnx: '美債殖利率每上升 10bp', fx: '新台幣每貶值 1%', flow: '外資每多買超 100 億' };
    var scale = { sox: 1, vix: 1, tnx: 10, fx: 1, flow: 100 };
    $('factorTable').innerHTML = '<thead><tr><th>因素</th><th>相關係數</th><th>白話解釋（單看這個因素）</th></tr></thead><tbody>' + A.single.slice().sort(function (a, b) { return Math.abs(b.corr) - Math.abs(a.corr); }).map(function (s) {
      var eff = s.slope * scale[s.key];
      return '<tr><td>' + s.name + '</td><td>' + s.corr.toFixed(2) + '</td><td style="text-align:left">' + desc[s.key] + '，加權指數平均 <span class="' + cls(eff) + '">' + (eff >= 0 ? '漲 ' : '跌 ') + Math.abs(eff).toFixed(2) + '%</span></td></tr>';
    }).join('') + '</tbody>';
    $('factorText').innerHTML = '<p class="sub" style="margin-top:10px">相關係數介於 -1 到 1：越接近 ±1 代表關係越緊密。外資買賣超是「同一天」發生的，它跟漲跌互為因果（外資賣→股價跌，股價跌→外資也賣），所以只能說「一起發生」，不能說外資一定是原因。</p>';
  }

  /* ---------- 回測 ---------- */
  var btChart, betaChart, cur = '^TWII';
  $('symTabs').innerHTML = SYMS.map(function (s) { return '<button data-s="' + s[0] + '" class="' + (s[0] === cur ? 'on' : '') + '">' + s[1] + '</button>'; }).join('');
  $('symTabs').onclick = function (e) { var s = e.target.getAttribute('data-s'); if (!s) return; cur = s; [].forEach.call(this.children, function (b) { b.className = b === e.target ? 'on' : ''; }); drawBT(); };
  function dp() { return DPS[cur]; }
  function drawBT() {
    var bt = bts[cur] || (bts[cur] = E.backtest(models[cur])), L = bt.list.slice(-60), st = bt.all;
    function k(t, v, s) { return '<div><span class="muted">' + t + '</span><b>' + v + '</b><span class="muted" style="font-size:12px">' + (s || '') + '</span></div>'; }
    $('kpis').innerHTML = k('方向猜對（' + st.n + ' 天）', Math.round(st.hit * 100) + '%', '最近 20 天 ' + Math.round(bt.last20.hit * 100) + '%') +
      k('平均誤差', f(st.mae, dp()) + (cur === '^TWII' ? ' 點' : ' 元'), '若猜「不漲不跌」誤差 ' + f(st.naiveMae, dp())) +
      k('落在 80% 範圍內', Math.round(st.band * 100) + '%', '越接近 80% 代表範圍設得越合理') +
      k('最近 20 天平均誤差', bt.last20.maePct.toFixed(2) + '%', '市場越亂，誤差越大');
    if (hasChart) {
      if (btChart) btChart.destroy();
      btChart = new Chart($('btChart'), { type: 'line', data: { labels: L.map(function (o) { return md(o.date); }), datasets: [
        { label: '80% 範圍上緣', data: L.map(function (o) { return o.high; }), borderWidth: 0, pointRadius: 0, fill: '+1', backgroundColor: 'rgba(37,125,224,.13)' },
        { label: '80% 範圍下緣', data: L.map(function (o) { return o.low; }), borderWidth: 0, pointRadius: 0 },
        { label: '模型預測', data: L.map(function (o) { return o.pred; }), borderColor: '#257de0', borderWidth: 2, borderDash: [5, 4], pointRadius: 0 },
        { label: '實際收盤', data: L.map(function (o) { return o.actual; }), borderColor: '#10213a', borderWidth: 2, pointRadius: 3, pointBackgroundColor: L.map(function (o) { return o.inBand ? '#10213a' : '#f47230'; }) }] },
        options: { maintainAspectRatio: false, interaction: { mode: 'index', intersect: false }, plugins: { legend: { labels: { filter: function (i) { return i.datasetIndex !== 1; } } }, tooltip: { callbacks: { label: function (c) { return c.dataset.label + '：' + f(c.raw, dp()); } } } }, scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 12 } }, y: { grid: { color: '#eef0f2' } } } } });
      if (betaChart) betaChart.destroy();
      betaChart = new Chart($('betaChart'), { type: 'line', data: { labels: bt.list.map(function (o) { return md(o.date); }), datasets: [{ label: '費半影響力', data: bt.list.map(function (o) { return o.soxBeta; }), borderColor: '#f47230', borderWidth: 2, pointRadius: 0 }] },
        options: { maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { mode: 'index', intersect: false, callbacks: { label: function (c) { return '費半 1% → ' + c.raw.toFixed(2) + '%'; } } } }, scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 10 } }, y: { grid: { color: '#eef0f2' } } } } });
    }
    $('btTable').innerHTML = '<thead><tr><th>日期</th><th>前一日收盤</th><th>預測</th><th>80% 範圍</th><th>實際</th><th>預測漲跌</th><th>實際漲跌</th><th>方向</th><th>在範圍內</th></tr></thead><tbody>' + L.slice().reverse().map(function (o) {
      return '<tr><td>' + o.date + '</td><td>' + f(o.prevClose, dp()) + '</td><td>' + f(o.pred, dp()) + '</td><td>' + f(o.low, dp()) + '～' + f(o.high, dp()) + '</td><td>' + f(o.actual, dp()) + '</td><td class="' + cls(o.predRet) + '">' + pct(o.predRet) + '</td><td class="' + cls(o.actRet) + '">' + pct(o.actRet) + '</td><td>' + (o.hit ? '✔' : '✘') + '</td><td>' + (o.inBand ? '✔' : '✘') + '</td></tr>';
    }).join('') + '</tbody>';
  }
  drawBT();

  /* ---------- 配息、除息與填息 ---------- */
  (function () {
    function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
    var up = (D.upcoming || []).filter(function (u) { return u[0] >= todayTw; });
    $('divUpcoming').innerHTML = '<h3>即將除息（你的自選股票）</h3>' + (up.length ? '<table><thead><tr><th>除息日</th><th>股票</th><th>每股現金股利</th><th>以目前股價算的殖利率</th></tr></thead><tbody>' + up.map(function (u) {
      var p = D.prices[u[1]], last = p ? p[p.length - 1][2] : null, nm = (SYMS.filter(function (x) { return x[0] === u[1]; })[0] || [0, u[1]])[1];
      return '<tr><td>' + u[0] + '</td><td>' + esc(nm) + '</td><td>' + (u[3] ? u[3] + ' 元' : '待公告') + '</td><td>' + (u[3] && last ? (u[3] / last * 100).toFixed(2) + '%' : '—') + '</td></tr>';
    }).join('') + '</tbody></table><p class="sub">要領到這次股利，最晚要在除息日的<b>前一個交易日</b>買進（並持有到除息日）。</p>' : '<p class="sub">目前證交所公告中沒有你的自選股票要除息。</p>');
    var html = '';
    SYMS.forEach(function (s) {
      if (s[0] === '^TWII') return;
      var dv = ((D.dividends || {})[s[0]] || []).slice().sort(function (a, b) { return a[0] < b[0] ? -1 : 1; }), p = D.prices[s[0]];
      if (!dv.length || !p) return;
      var dates = p.map(function (r) { return r[0]; }), q = DPS[s[0]];
      var rows = dv.map(function (d) {
        var i = dates.indexOf(d[0]); if (i < 1) { i = dates.findIndex(function (x) { return x >= d[0]; }); if (i < 1) return null; }
        var prev = p[i - 1][2], ref = prev - d[1], ex = p[i][2], exOpen = p[i][1];
        var tick = prev < 10 ? 0.01 : prev < 50 ? 0.05 : prev < 100 ? 0.1 : prev < 500 ? 0.5 : prev < 1000 ? 1 : 5;
        var exState = Math.abs(ex - ref) <= tick / 2 ? '平息' : ex > ref ? '收在參考價之上' : '貼息';
        var fill = null; for (var k = i; k < p.length; k++) if (p[k][2] >= prev - 1e-9) { fill = k - i + 1; break; }
        var lastP = p[p.length - 1][2];
        var status = fill ? '<span class="up">已填息</span>（' + fill + ' 個交易日' + (fill === 1 ? '，當天就填息' : '') + '）' : lastP < ref ? '<span class="down">貼息中</span>（目前低於參考價）' : '尚未填息（還差 ' + f(prev - lastP, q) + ' 元）';
        return '<tr><td>' + d[0] + '</td><td>' + d[1].toFixed(d[1] < 1 ? 3 : 2) + '</td><td>' + f(prev, q) + '</td><td>' + f(ref, q) + '</td><td>' + (d[1] / prev * 100).toFixed(2) + '%</td><td>' + f(ex, q) + '<br><small class="muted">' + exState + '</small></td><td style="text-align:left">' + status + '</td></tr>';
      }).filter(Boolean).reverse();
      if (!rows.length) return;
      var yr = dv.filter(function (d) { return d[0] > new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10); }).reduce(function (a, d) { return a + d[1]; }, 0), lastP = p[p.length - 1][2];
      html += '<h3>' + esc(s[1]) + '　<span class="muted" style="font-size:13.5px;font-weight:400">近一年配息合計 ' + yr.toFixed(2) + ' 元，以現價算殖利率約 ' + (yr / lastP * 100).toFixed(2) + '%</span></h3><div class="scroll" style="max-height:300px"><table><thead><tr><th>除息日</th><th>每股股利</th><th>除息前收盤</th><th>除息參考價</th><th>單次殖利率</th><th>除息當天收盤</th><th style="text-align:left">填息狀況</th></tr></thead><tbody>' + rows.join('') + '</tbody></table></div>';
    });
    $('divTables').innerHTML = html || '<p class="sub">還沒有配息資料，請執行「更新資料.bat」。</p>';
  })();

  /* ---------- 上漲趨勢掃描 ---------- */
  (function () {
    var S = window.SCAN_DATA;
    if (!S) { $('scanNote').innerHTML = '<b>還沒有掃描資料。</b>請在「股票」資料夾按兩下 <code>掃描上漲趨勢.bat</code>（大約 5 分鐘），完成後按 Ctrl + F5。'; return; }
    function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
    function ffill(a) { var o = [], last = null; for (var i = 0; i < a.length; i++) { if (a[i] != null) last = a[i]; o.push(last); } return o; }
    function ma(a, end, n) { var s = 0, c = 0; for (var i = end - n + 1; i <= end; i++) { if (i < 0 || a[i] == null) return null; s += a[i]; c++; } return s / c; }
    function rsi(a, end, n) { var g = 0, l = 0; for (var i = end - n + 1; i <= end; i++) { if (i < 1 || a[i] == null || a[i - 1] == null) return null; var d = a[i] - a[i - 1]; if (d > 0) g += d; else l -= d; } return l === 0 ? 100 : 100 - 100 / (1 + g / l); }
    function evalAt(c, v, i, fr) {
      if (i < 70 || c[i] == null) return null;
      var m20 = ma(c, i, 20), m60 = ma(c, i, 60), m20p = ma(c, i - 10, 20); if (m20 == null || m60 == null || m20p == null) return null;
      var r20 = (c[i] / c[i - 20] - 1) * 100, r60 = (c[i] / c[i - 60] - 1) * 100, hi = Math.max.apply(null, c.slice(i - 59, i + 1));
      var va5 = ma(v, i, 5), va20 = ma(v, i, 20), vr = va5 && va20 ? va5 / va20 : null, rs = rsi(c, i, 14);
      var t = [], sc = 0;
      if (c[i] > m20) { sc++; t.push('站上月線'); }
      if (m20 > m60) { sc++; t.push('多頭排列'); }
      if (m20 > m20p) { sc++; t.push('月線上彎'); }
      if (r20 > 0 && r60 > 0) { sc++; t.push('20/60日皆漲'); }
      if (c[i] >= hi * 0.95) { sc++; t.push('接近60日新高'); }
      if (vr && vr > 1.2) { sc++; t.push('量增'); }
      if (fr != null && fr > 0) { sc++; t.push('外資買超'); }
      return { sc: sc, tags: t, r20: r20, r60: r60, rsi: rs, vr: vr, hot: (rs != null && rs > 75) || r20 > 30 };
    }
    var st = S.stocks.map(function (x) { return { code: x[0], name: x[1], c: ffill(x[2]), v: x[3], f: x[4], type: x[5] }; });
    var N = S.dates.length;
    // 回測：每 5 天看一次，技術面分數 >= 5（不含外資，因為沒有歷史資料）的股票，接下來 20 個交易日的表現
    var sig = [], all = [];
    for (var i = Math.max(70, N - 230); i + 20 < N; i += 5) {
      var fw = [];
      st.forEach(function (s) { if (s.type !== 'S' || s.c[i] == null || s.c[i + 20] == null) return; var e = evalAt(s.c, s.v, i, null); if (!e) return; var r = (s.c[i + 20] / s.c[i] - 1) * 100; fw.push(r); all.push(r); if (e.sc >= 5) sig.push({ r: r, day: i }); });
      sig.forEach(function (o) { if (o.day === i && o.avg == null) o.avg = fw.reduce(function (a, b) { return a + b; }, 0) / fw.length; });
    }
    var avgSig = sig.reduce(function (a, o) { return a + o.r; }, 0) / (sig.length || 1), avgAll = all.reduce(function (a, b) { return a + b; }, 0) / (all.length || 1);
    var beat = sig.filter(function (o) { return o.r > o.avg; }).length / (sig.length || 1), posR = sig.filter(function (o) { return o.r > 0; }).length / (sig.length || 1);
    $('scanKpi').innerHTML = '<div><span class="muted">高分股之後 20 天平均漲跌</span><b class="' + cls(avgSig) + '">' + pct(avgSig) + '</b><span class="muted" style="font-size:12px">同期全部股票平均 ' + pct(avgAll) + '</span></div>' +
      '<div><span class="muted">高分股 20 天後是上漲的比例</span><b>' + Math.round(posR * 100) + '%</b></div>' +
      '<div><span class="muted">贏過同期平均的比例</span><b>' + Math.round(beat * 100) + '%</b><span class="muted" style="font-size:12px">50% 代表跟亂選差不多</span></div>' +
      '<div><span class="muted">樣本數</span><b>' + sig.length + '</b><span class="muted" style="font-size:12px">次訊號</span></div>';
    $('scanBtNote').innerHTML = '回測方法：過去約一年，每 5 個交易日檢查一次，技術面分數 5 分以上（外資沒有歷史資料所以不算）的股票，看接下來 20 個交易日的漲跌。注意：股票名單是用「現在」成交最熱絡的股票挑的，這些股票過去多半漲得不錯，所以回測結果會<b>偏樂觀</b>。' + (beat < 0.55 ? '<b>目前看起來，這個訊號沒有明顯比亂選好。</b>' : '');
    var cur = st.map(function (s) { var e = evalAt(s.c, s.v, N - 1, s.f); if (!e) return null; e.s = s; return e; }).filter(Boolean);
    function spark(c) { var a = c.slice(-60).filter(function (x) { return x != null; }); if (a.length < 2) return ''; var mn = Math.min.apply(null, a), mx = Math.max.apply(null, a), w = 90, h = 24; return '<svg width="' + w + '" height="' + h + '"><polyline fill="none" stroke="' + (a[a.length - 1] >= a[0] ? '#d93025' : '#0a8a2e') + '" stroke-width="1.5" points="' + a.map(function (v, i) { return (i / (a.length - 1) * w).toFixed(1) + ',' + (h - 2 - (v - mn) / (mx - mn || 1) * (h - 4)).toFixed(1); }).join(' ') + '"/></svg>'; }
    function render(type) {
      var rows = cur.filter(function (e) { return e.s.type === type; }).sort(function (a, b) { return b.sc - a.sc || b.r20 - a.r20; }).slice(0, 30);
      $('scanTable').innerHTML = '<thead><tr><th>代號</th><th>名稱</th><th>分數</th><th>收盤</th><th>近 60 日走勢</th><th>20 日漲跌</th><th>60 日漲跌</th><th>外資 5 日(張)</th><th style="text-align:left">符合條件</th></tr></thead><tbody>' + rows.map(function (e) {
        var s = e.s, last = s.c[N - 1];
        return '<tr><td>' + s.code + '</td><td>' + esc(s.name) + '</td><td><b>' + e.sc + '</b>/7</td><td>' + f(last, last >= 500 ? 0 : 2) + '</td><td>' + spark(s.c) + '</td><td class="' + cls(e.r20) + '">' + pct(e.r20, 1) + '</td><td class="' + cls(e.r60) + '">' + pct(e.r60, 1) + '</td><td class="' + cls(s.f) + '">' + (s.f == null ? '—' : f(s.f, 0)) + '</td><td style="text-align:left;white-space:normal;font-size:12.5px">' + e.tags.join('、') + (e.hot ? ' <span class="pill" style="background:#fde8e8;color:#b3261e">過熱</span>' : '') + '</td></tr>';
      }).join('') + '</tbody>';
    }
    $('scanNote').innerHTML = '掃描範圍：上市成交金額最大的 ' + st.filter(function (s) { return s.type === 'S'; }).length + ' 檔股票和 ' + st.filter(function (s) { return s.type === 'E'; }).length + ' 檔 ETF（上櫃股票不在範圍內）。資料日期 ' + S.asof + '，掃描時間 ' + E.twNow(S.updated).toISOString().slice(0, 16).replace('T', ' ') + '。要更新請執行 <code>掃描上漲趨勢.bat</code>。';
    render('S');
    $('scanTabs').onclick = function (e) { var t = e.target.getAttribute('data-t'); if (!t) return; [].forEach.call(this.children, function (b) { b.className = b === e.target ? 'on' : ''; }); render(t); };
  })();

  /* ---------- 近期要注意（已知會波動比較大的日子） ---------- */
  (function () {
    var C = window.TWCalendar; if (!C) return;
    var WD = '日一二三四五六', ev = C.upcoming(todayTw, 10);
    if (!ev.length) return;
    $('homeCal').hidden = false;
    $('homeCal').innerHTML = '📅 <b>近期要注意</b>（這些日子股價常常波動比較大，預測範圍參考就好）' + ev.map(function (e) {
      var d = new Date(e.date + 'T00:00:00Z');
      return '<div style="margin-top:4px"><b>' + md(e.date) + '（' + WD[d.getUTCDay()] + '）' + (e.date === todayTw ? '今天' : '') + '</b> ' + e.title + (e.approx ? '<span class="muted">（遇假日會順延）</span>' : '') + ' ' + tip(e.why || (C.KIND[e.kind] || {}).why || '') + '</div>';
    }).join('');
    var tEv = C.on(f0.targetDate);
    if (tEv.length) $('fcnote').innerHTML += ' <b>⚠️ ' + md(f0.targetDate) + ' 是' + tEv.map(function (e) { return e.title; }).join('、') + '，盤中可能大起大落，預測範圍參考就好。</b>';
  })();

  /* ---------- 盤後分析（GitHub 每天收盤後自動整理，見 scripts/postmarket.js） ---------- */
  (function () {
    var T = window.TWDiscuss;
    function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
    if (!PM || !T) { $('postToday').innerHTML = '<p class="muted">' + (location.protocol === 'file:' ? '盤後分析由網路版（GitHub）每天自動整理，電腦版沒有這一區。請到網路版看。' : '盤後分析資料還沒產生，下一次自動更新後就會出現。') + '</p>'; return; }
    var WD = '日一二三四五六', dt = new Date(PM.date + 'T00:00:00Z');
    $('postTitle').textContent = md(PM.date) + '（' + WD[dt.getUTCDay()] + '）盤後分析';
    var RN = function (k) { return (T.byKey[k] || { name: k }).name; };
    var DN = { sox: '美股半導體（費半）', vix: '市場恐慌（VIX）', tnx: '美債利率', fx: '新台幣匯率', flow: '外資買賣超', other: '其他（台灣消息、政策、個股）' };
    // 各檔表現 vs 模型
    $('postToday').innerHTML = PM.today.map(function (x) {
      var q = DPS[x.sym] == null ? 2 : DPS[x.sym], p = x.pred, nm = (SYMS.filter(function (s) { return s[0] === x.sym; })[0] || [0, x.name])[1];
      var res = p ? '<span class="tg pred">🔮 ' + (p.src === 'live' ? '開盤前預測' : '預測（重算）') + '</span> <b class="' + cls(p.ret) + '">' + pct(p.ret, 1) + '</b>　' + (p.hit ? '<b class="ok">✅ 方向對</b>' : '<b class="bad">❌ 方向錯</b>') + (p.inBand ? '' : '・<span class="muted">超出範圍</span>') : '<span class="muted">沒有預測紀錄</span>';
      return '<div class="ptrow"><span class="nm">' + esc(nm) + '</span><span><span class="tg real">✔ 實際收盤</span> <b class="' + cls(x.ret) + '">' + f(x.close, q) + '（' + pct(x.ret) + '）</b></span><span>' + res + '</span></div>';
    }).join('') + (PM.today.some(function (x) { return x.pred && x.pred.src !== 'live'; }) ? '<p class="muted" style="font-size:12.5px">沒寫「開盤前」的是用當時資料重算的結果；從現在起每天開盤前的預測都會存在 GitHub，收盤後自動對答案。</p>' : '');
    // 數據拆解
    var parts = PM.attrTop || [], mx = Math.max.apply(null, parts.map(function (p) { return Math.abs(p[1]); }).concat([0.3]));
    $('postWhy').innerHTML = parts.length ? '<div class="contrib">' + parts.map(function (p) {
      var w = Math.abs(p[1]) / mx * 50, c = p[1] > 0 ? 'var(--up)' : 'var(--down)';
      return '<span>' + DN[p[0]] + '</span><div class="track"><span class="mid"></span><i style="background:' + c + ';' + (p[1] > 0 ? 'left:50%' : 'right:50%') + ';width:' + w + '%"></i></div><span class="' + cls(p[1]) + '">' + pct(p[1]) + '</span>';
    }).join('') + '</div><p class="sub" style="margin-top:6px">用過去一年的資料估計「每個因素平常會讓台股動多少」，再套到今天的數字。「其他」＝這些數字解釋不了的部分。</p>' : '<p class="muted">資料不足。</p>';
    // 大家怎麼說
    var t = PM.talk || {}, h = '';
    function moodBar(o) { var tot = Math.max(1, o.bull + o.bear); return '<div class="moodbar"><i style="width:' + (o.bull / tot * 100) + '%;background:var(--up)"></i><i style="width:' + (o.bear / tot * 100) + '%;background:var(--down)"></i></div>'; }
    function moodWord(s) { return s > 0.15 ? '<b class="up">偏樂觀</b>' : s < -0.15 ? '<b class="down">偏悲觀</b>' : '<b>多空差不多</b>'; }
    function tags(r, n) { return '<div class="tags">' + T.topReasons(r, n || 4).map(function (k) { return '<span>' + RN(k) + ' ×' + r[k] + '</span>'; }).join('') + '</div>'; }
    if (t.chat) {
      var c = t.chat;
      h += '<p><b>PTT 股票板「盤後閒聊」</b>：' + f(c.n) + ' 則留言，' + moodWord(c.score) + '（偏多 ' + c.bull + '、偏空 ' + c.bear + '，其餘看不出來）' + (c.href ? ' <a href="https://www.ptt.cc' + esc(c.href) + '" target="_blank" rel="noopener">看原文</a>' : '') + '</p>' + moodBar(c) + '<p class="sub" style="margin:4px 0">大家提到的原因：</p>' + tags(c.reasons);
      var qs = (c.quotes.bull || []).map(function (x) { return '<div class="q"><span class="up">▲</span> ' + esc(x) + '</div>'; }).concat((c.quotes.bear || []).map(function (x) { return '<div class="q"><span class="down">▼</span> ' + esc(x) + '</div>'; }));
      if (qs.length) h += '<p class="sub" style="margin:8px 0 2px">留言舉例：</p>' + qs.join('');
    } else h += '<p class="muted">今天的 PTT 盤後閒聊還沒抓到（通常下午 2 點後才有）。</p>';
    if (t.posts && t.posts.length) h += '<p style="margin-top:12px"><b>當天 PTT 熱門文章</b></p>' + t.posts.map(function (p) {
      return '<div class="q" style="color:inherit"><a href="https://www.ptt.cc' + esc(p.href) + '" target="_blank" rel="noopener">' + esc(p.t) + '</a> <span class="muted">（推 ' + (p.push >= 100 ? '爆' : p.push) + '，留言' + moodWord(p.score).replace(/<[^>]+>/g, '') + '）</span>' + tags(p.reasons, 3) + '</div>';
    }).join('');
    if (t.news) h += '<p style="margin-top:12px"><b>鉅亨網台股新聞</b>：' + t.news.n + ' 則標題，偏多 ' + t.news.bull + '、偏空 ' + t.news.bear + '</p>' + tags(t.news.reasons) + (t.news.top || []).slice(0, 4).map(function (x) { return '<div class="q"><span class="' + cls(x[1]) + '">' + (x[1] > 0 ? '▲' : '▼') + '</span> ' + esc(x[0]) + '</div>'; }).join('');
    if (t.threads) h += '<p style="margin-top:12px"><b>Threads</b>：' + t.threads.n + ' 則貼文，' + moodWord(t.threads.score) + '</p>' + tags(t.threads.reasons);
    else h += '<p class="muted" style="font-size:12.5px;margin-top:12px">Threads 沒有登入只看得到少數幾篇，不能自動整理，所以目前沒有放進來。</p>';
    if (t.saidTop && t.saidTop.length && t.dataTop && t.dataTop.length) h += '<p class="homepost">🔍 <b>大家說的 vs 數據說的：</b>大家最常提「' + t.saidTop.map(RN).join('、') + '」；數據顯示影響最大的是「' + t.dataTop.map(function (k) { return DN[k]; }).join('、') + '」。' + (t.agree ? '兩邊一致。' : '兩邊不太一樣。') + '</p>';
    $('postTalk').innerHTML = h;
    $('postLessons').innerHTML = (PM.lessons || []).map(function (l) { return '<li>' + l + '</li>'; }).join('');
    // 成績單
    var S = PM.score || {}, k = [];
    function kp(lbl, v, sub) { return '<div><span class="muted">' + lbl + '</span><b>' + v + '</b><span class="muted" style="font-size:12px">' + sub + '</span></div>'; }
    function pc(x) { return x == null ? '—' : Math.round(x * 100) + '%'; }
    if (S.backtest) k.push(kp('模型方向猜對（近 ' + S.backtest.n + ' 天回測）', pc(S.backtest.hit), '落在範圍內 ' + pc(S.backtest.band)));
    k.push(kp('模型實戰成績', S.live && S.live.n ? pc(S.live.hit / S.live.n) : '累積中', S.live && S.live.n ? S.live.n + ' 天（開盤前記下的預測）' : '從今天開始記錄'));
    if (S.chat) k.push(kp('盤後閒聊情緒猜隔天', S.chat.n >= 20 ? pc(S.chat.hit) : '累積中', S.chat.n + ' 天' + (S.chat.alwaysUp != null && S.chat.n >= 20 ? '・每天猜' + (S.chat.alwaysUp >= 0.5 ? '漲' : '跌') + '：' + pc(Math.max(S.chat.alwaysUp, 1 - S.chat.alwaysUp)) : '')));
    if (S.pttTitles && S.pttTitles.n >= 20) k.push(kp('PTT 標題情緒猜隔天', pc(S.pttTitles.hit), S.pttTitles.n + ' 天・每天猜' + (S.pttTitles.alwaysUp >= 0.5 ? '漲' : '跌') + '：' + pc(Math.max(S.pttTitles.alwaysUp, 1 - S.pttTitles.alwaysUp))));
    $('postKpi').innerHTML = k.join('');
    $('postKpiNote').innerHTML = '判斷標準：猜對率要明顯超過「每天都猜同一個方向」才算有用。50% 左右就跟擲硬幣一樣。' + (S.chat && S.chat.corr != null ? '盤後閒聊情緒和隔天漲跌的相關係數 ' + S.chat.corr.toFixed(2) + '（0 ＝ 沒關係，±0.3 以上才算有點關係）。' : '');
    var lift = (S.tagLift || []).filter(function (x) { return x.miss || x.ok; });
    $('postLift').innerHTML = S.missN >= 5 ? '<p class="sub"><b>模型猜錯的日子，大家在講什麼？</b>（' + S.missN + ' 天超出範圍 vs ' + S.okN + ' 天正常）</p><div class="scroll" style="max-height:none"><table><thead><tr><th>原因</th><th>猜錯的日子</th><th>平常日子</th><th>模型有這項資料？</th></tr></thead><tbody>' + lift.map(function (x) { return '<tr><td>' + x.name + '</td><td>' + pc(x.miss) + '</td><td>' + pc(x.ok) + '</td><td>' + (x.data ? '有' : '<b>沒有</b>') + '</td></tr>'; }).join('') + '</tbody></table></div>' : '';
    $('postHist').innerHTML = '<thead><tr><th>日期</th><th>加權漲跌</th><th>模型開盤前猜</th><th>對錯</th><th>盤後閒聊情緒</th><th>大家在講</th></tr></thead><tbody>' + (PM.history || []).map(function (r) {
      return '<tr><td>' + md(r[0]) + '</td><td class="' + cls(r[1]) + '">' + pct(r[1]) + '</td><td class="' + cls(r[2]) + '">' + (r[2] == null ? '—' : pct(r[2], 1)) + '</td><td>' + (r[3] == null ? '—' : r[3] ? '✅' : '❌') + '</td><td class="' + cls(r[4]) + '">' + (r[4] == null ? '—' : (r[4] > 0 ? '+' : '') + r[4].toFixed(2)) + '</td><td style="text-align:left">' + r[5].map(RN).join('、') + '</td></tr>';
    }).join('') + '</tbody>';
    // 盤中震盪
    var sw = PM.swing;
    if (sw) $('postSwing').innerHTML = '<p class="' + (sw.big || sw.reversal ? 'homepost calbox' : 'sub') + '">' + (sw.big || sw.reversal ? '⚡ <b>盤中震盪大</b>：' : '盤中：') + '最低 <span class="' + cls(sw.lowPct) + '">' + f(sw.low, 0) + '（' + pct(sw.lowPct) + '）</span>、最高 <span class="' + cls(sw.highPct) + '">' + f(sw.high, 0) + '（' + pct(sw.highPct) + '）</span>，一天上下差 ' + sw.range.toFixed(1) + '%' + (sw.reversal ? '，<b>收盤方向跟盤中相反（大反轉）</b>' : '') + (sw.settle ? '。這天是<b>台指期結算日</b>。' : '。') + '</p>';
    if (PM.noFlow) $('postWhy').insertAdjacentHTML('beforeend', '<p class="sub">外資買賣超大約下午 3 點才公布，這裡先不含外資；3 點後的更新會補上。</p>');
    // 首頁一行摘要
    var t0 = PM.today.filter(function (x) { return x.sym === '^TWII'; })[0];
    if (t0) { $('homePost').hidden = false; $('homePost').innerHTML = '📋 <b>' + md(PM.date) + ' 盤後</b>：加權指數 <span class="' + cls(t0.ret) + '">' + pct(t0.ret) + '</span>' + (t0.pred ? '，模型' + (t0.pred.hit ? '猜對' : '猜錯') + '方向' : '') + (t.chat ? '。PTT ' + moodWord(t.chat.score).replace(/<[^>]+>/g, '') + '，最常提：' + T.topReasons(t.chat.reasons, 2).map(RN).join('、') : '') + '。<a href="#post">看分析</a>'; }
  })();
  /* ---------- 收合區塊、底部選單、說明小視窗 ---------- */
  (function () {
    var OK = 'tw_open_v1', opened = {};
    try { opened = JSON.parse(localStorage.getItem(OK) || '{}'); } catch (e) {}
    function resizeCharts(sec) { if (typeof Chart === 'undefined') return; [].forEach.call(sec.querySelectorAll('canvas'), function (c) { var ch = Chart.getChart(c); if (ch) ch.resize(); }); }
    function setOpen(sec, on) { sec.classList.toggle('open', on); opened[sec.id] = on; try { localStorage.setItem(OK, JSON.stringify(opened)); } catch (e) {} if (on) resizeCharts(sec); }
    [].forEach.call(document.querySelectorAll('section.fold'), function (sec) {
      if (opened[sec.id]) sec.classList.add('open');
      var h = sec.querySelector('h2'); h.setAttribute('role', 'button'); h.tabIndex = 0;
      h.onclick = function () { setOpen(sec, !sec.classList.contains('open')); };
      h.onkeydown = function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); h.onclick(); } };
    });
    function openTarget(id) { var sec = document.getElementById(id); if (sec && sec.classList.contains('fold') && !sec.classList.contains('open')) setOpen(sec, true); }
    document.addEventListener('click', function (e) {
      var a = e.target.closest('a[href^="#"]'); if (a) { var id = a.getAttribute('href').slice(1); openTarget(id); var el = document.getElementById(id); if (el) { e.preventDefault(); el.scrollIntoView({ behavior: 'smooth', block: 'start' }); history.replaceState(null, '', '#' + id); } }
      var t = e.target.closest('[data-tip]'), box = $('tipbox');
      if (t) { e.preventDefault(); e.stopPropagation(); box.innerHTML = t.getAttribute('data-tip') + '<small>點任何地方關閉</small>'; box.classList.add('on'); }
      else if (box.classList.contains('on')) box.classList.remove('on');
    }, true);
    if (location.hash) { openTarget(location.hash.slice(1)); var el = document.getElementById(location.hash.slice(1)); if (el) setTimeout(function () { el.scrollIntoView(); }, 50); }
    // 底部選單：標示目前在哪一區
    var links = [].slice.call(document.querySelectorAll('#bnav a')), ids = ['home', 'forecast', 'post', 'mine', 'div', 'more'];
    function mark() {
      var y = window.innerHeight * 0.35, cur = 'home';
      ids.forEach(function (id) { var el = document.getElementById(id); if (el && el.getBoundingClientRect().top < y) cur = id; });
      links.forEach(function (l) { l.classList.toggle('on', l.getAttribute('href') === '#' + cur); });
    }
    window.addEventListener('scroll', mark, { passive: true }); mark();
  })();
})();
