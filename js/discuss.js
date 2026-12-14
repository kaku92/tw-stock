/* 討論區／新聞「大家怎麼說」分析（網頁和 GitHub 自動更新共用）
 * 1. 情緒：留言裡偏多、偏空的字各有幾個（PTT 用語另外補充）
 * 2. 原因：大家把漲跌歸因到哪些事情（外資、美股、匯率…），跟數據拆解對照
 * 想自己增減關鍵字：照同樣格式改這個檔案即可。 */
(function (root) {
  'use strict';
  // PTT 推文常見口語（加在 lexicon.js 的新聞用語之外）
  var CHAT = {
    bull: ['噴', '回補', '起飛', '漲爆', '賺爛', '吃肉', '多軍', '歐印', '上車', '紅通通', '全紅', '大紅', '要漲', '會漲', '看漲', '續漲', '低接', '進場', '加碼', '買爆', '軋空', '彈', '尬多', '發大財', '賺翻', '萬點', '嘎'],
    bear: ['崩', '跌爆', '哭', '畢業', '空軍', '住套房', '套房', '綠油油', '全綠', '大綠', '要跌', '會跌', '看跌', '續跌', '跳水', '逃', '出清', '賣光', '下車', '韭菜', '割', '血流成河', '慘', '斷頭', '腰斬', '躺平', '要死', '完蛋', '空單']
  };
  // 原因標籤：data 對應到數據拆解裡的因素（沒有對應＝模型沒有的資訊）
  var REASONS = [
    { key: 'us', name: '美股／費半', data: 'sox', words: ['美股', '費半', '那斯達克', '那指', 'NASDAQ', '道瓊', '標普', '輝達', 'NVDA', '美光', '超微', 'AMD', '博通', '美科技', '科技股'] },
    { key: 'flow', name: '外資／法人籌碼', data: 'flow', words: ['外資', '法人', '投信', '自營商', '籌碼', '賣超', '買超', '提款'] },
    { key: 'fx', name: '匯率', data: 'fx', words: ['台幣', '新台幣', '匯率', '升值', '貶值', '美元', '日圓'] },
    { key: 'rate', name: '利率／聯準會', data: 'tnx', words: ['升息', '降息', '聯準會', 'Fed', 'FED', '鮑爾', '殖利率', '美債', '利率', 'CPI', '通膨', '非農', '日銀'] },
    { key: 'fear', name: '恐慌／市場情緒', data: 'vix', words: ['VIX', '恐慌', '恐慌指數', '避險', '泡沫'] },
    { key: 'tsmc', name: '台積電／AI 題材', data: null, words: ['台積', '積電', 'GG', 'AI', '晶片', '半導體', '先進製程', 'CoWoS'] },
    { key: 'gov', name: '國安基金／護盤', data: null, words: ['國安基金', '國家隊', '護盤', '撐盤', '公股', '行庫', '勞退', '金管會', '四大基金'] },
    { key: 'policy', name: '關稅／國際政治', data: null, words: ['關稅', '川普', '中國', '大陸', '地緣', '戰爭', '中東', '伊朗', '以色列', '俄', '制裁', '出口管制', '選舉'] },
    { key: 'tech', name: '技術面／期貨結算', data: null, words: ['結算', '作帳', '月線', '季線', '年線', '均線', '支撐', '壓力', '技術面', '跳空', '缺口', '融資', '斷頭', '量縮', '量能', '爆量'] },
    { key: 'earn', name: '財報／營收', data: null, words: ['財報', '營收', '法說', 'EPS', '獲利', '毛利', '展望'] }
  ];

  function count(t, list) { var n = 0; for (var i = 0; i < list.length; i++) if (t.indexOf(list[i]) >= 0) n++; return n; }
  /* 一句話的情緒：+1 偏多、-1 偏空、0 中性 */
  function mood(t, lex) {
    var b = count(t, CHAT.bull) + (lex ? count(t, lex.bull) : 0), s = count(t, CHAT.bear) + (lex ? count(t, lex.bear) : 0);
    return b > s ? 1 : s > b ? -1 : 0;
  }
  /* 一句話提到哪些原因 */
  function reasons(t) { var out = []; REASONS.forEach(function (r) { if (count(t, r.words)) out.push(r.key); }); return out; }
  /* 一堆句子 → 統計 */
  function summarize(texts, lex) {
    var o = { n: texts.length, bull: 0, bear: 0, reasons: {} };
    texts.forEach(function (t) {
      var m = mood(t, lex); if (m > 0) o.bull++; else if (m < 0) o.bear++;
      reasons(t).forEach(function (k) { o.reasons[k] = (o.reasons[k] || 0) + 1; });
    });
    o.score = score(o);
    return o;
  }
  function score(o) { return Math.round((o.bull - o.bear) / (o.bull + o.bear + 3) * 1000) / 1000; }
  function topReasons(r, n) { return Object.keys(r || {}).sort(function (a, b) { return r[b] - r[a]; }).slice(0, n || 3); }
  var byKey = {}; REASONS.forEach(function (r) { byKey[r.key] = r; });

  /* ---- PTT 網頁解析 ---- */
  function unesc(s) { return String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#43;/g, '+').replace(/&amp;/g, '&'); }
  function strip(s) { return unesc(String(s).replace(/<[^>]+>/g, '')); }
  /* 文章：回傳 { title, time, body, pushes: [{tag:'推'|'噓'|'→', text, md:'12/14', hm:'14:39'}] } */
  function parseArticle(h) {
    var i = h.indexOf('<div id="main-content"'); if (i < 0) return null;
    var main = h.slice(i);
    var title = (main.match(/標題<\/span><span class="article-meta-value">([^<]*)/) || [])[1] || '';
    var time = (main.match(/時間<\/span><span class="article-meta-value">([^<]*)/) || [])[1] || '';
    var p0 = main.indexOf('<div class="push">');
    var bodyHtml = p0 > 0 ? main.slice(0, p0) : main;
    bodyHtml = bodyHtml.replace(/<div class="article-metaline[\s\S]*?<\/div>/g, '');
    var body = strip(bodyHtml.split('<span class="f2">※ 發信站')[0]);
    var pushes = [], re = /<div class="push">[\s\S]*?push-tag">([^<]*)<\/span>[\s\S]*?push-content">([\s\S]*?)<\/span>[\s\S]*?push-ipdatetime">([^<]*)<\/span>/g, m;
    while ((m = re.exec(main))) {
      var dt = (m[3].match(/(\d+\/\d+)\s+(\d+:\d+)/) || []);
      pushes.push({ tag: m[1].trim(), text: strip(m[2]).replace(/^:\s*/, '').trim(), md: dt[1] || '', hm: dt[2] || '' });
    }
    return { title: unesc(title).trim(), time: time, body: body.trim(), pushes: pushes };
  }
  /* 看板列表／搜尋結果：[{title, href, push, md}] */
  function parseList(h) {
    var sep = h.indexOf('r-list-sep'); if (sep > 0) h = h.slice(0, sep);
    return h.split('<div class="r-ent">').slice(1).map(function (b) {
      var a = b.match(/<a href="([^"]+)">([^<]+)<\/a>/); if (!a) return null;
      var nr = ((b.match(/<div class="nrec">(?:<span[^>]*>)?([^<]*)/) || [])[1] || '').trim();
      var push = nr === '爆' ? 100 : /^X/.test(nr) ? -10 : (parseInt(nr, 10) || 0);
      return { href: a[1], title: unesc(a[2]).trim(), push: push, md: ((b.match(/<div class="date">\s*([\d\/]+)/) || [])[1] || '') };
    }).filter(Boolean);
  }

  root.TWDiscuss = { CHAT: CHAT, REASONS: REASONS, byKey: byKey, mood: mood, reasons: reasons, summarize: summarize, score: score, topReasons: topReasons, parseArticle: parseArticle, parseList: parseList };
  if (typeof module !== 'undefined') module.exports = root.TWDiscuss;
})(typeof window !== 'undefined' ? window : globalThis);
