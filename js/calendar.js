/* 「近期要注意」行事曆：已知會讓股價波動變大的日子（網頁和 GitHub 自動更新共用）
 * 想自己補充：在 MANUAL 照格式加一筆，date 用台灣日期 YYYY-MM-DD。 */
(function (root) {
  'use strict';
  // 聯準會（FOMC）利率決議：美國週三下午公布 → 台灣週四開盤反應。來源：federalreserve.gov 2026/11/12 公告
  var FOMC = ['2027-01-27', '2027-03-17', '2027-04-28', '2027-06-09', '2027-07-28', '2027-09-15', '2027-11-17'];
  var MANUAL = [
    { date: '2026-12-17', kind: 'cbc', title: '台灣央行理監事會（利率決議）', why: '會決定台灣利率與房市管制，影響金融股、匯率與外資動向。' }
  ];
  var KIND = {
    settle: { name: '台指期結算', why: '每月第三個星期三，期貨和選擇權到期。大戶會調整部位，盤中常出現急殺急拉（例如 2026/12/16 早盤跌逾 1200 點後收漲 764 點）。' },
    fomc: { name: '美國聯準會利率決議', why: '美國升息或降息會影響全球資金，台股通常在隔天（台灣時間週四）反應。' },
    cbc: { name: '台灣央行', why: '' }
  };
  function iso(d) { return d.toISOString().slice(0, 10); }
  function nextDay(s) { var x = new Date(s + 'T00:00:00Z'); return iso(new Date(x.getTime() + 864e5)); }
  function thirdWed(y, m) { var d = new Date(Date.UTC(y, m, 1)); var add = (3 - d.getUTCDay() + 7) % 7; return iso(new Date(Date.UTC(y, m, 1 + add + 14))); }
  /* 從 from 起 days 天內（含）的事件 */
  function upcoming(from, days) {
    var to = iso(new Date(new Date(from + 'T00:00:00Z').getTime() + days * 864e5)), out = [];
    var y = +from.slice(0, 4), m = +from.slice(5, 7) - 1;
    var k; for (k = 0; k < 3; k++) { var t = thirdWed(y + Math.floor((m + k) / 12), (m + k) % 12); out.push({ date: t, kind: 'settle', title: KIND.settle.name + '日', why: KIND.settle.why, approx: true }); }
    // 美股四巫日：3、6、9、12 月第三個星期五，期貨選擇權同時到期，台股隔週一反應
    for (k = 0; k < 4; k++) { var mm = m + k, yy = y + Math.floor(mm / 12); mm %= 12; if (mm % 3 !== 2) continue; var w = thirdWed(yy, mm), fri = iso(new Date(new Date(w + 'T00:00:00Z').getTime() + 2 * 864e5)); out.push({ date: iso(new Date(new Date(fri + 'T00:00:00Z').getTime() + 3 * 864e5)), kind: 'witch', title: '美股四巫日後第一個交易日（美國 ' + fri.slice(5).replace('-', '/') + '）', why: '美股期貨、選擇權在同一天到期，美股常大幅震盪，台股隔週一跟著反應。' }); }
    FOMC.forEach(function (d) { out.push({ date: nextDay(d), kind: 'fomc', title: KIND.fomc.name + '（美國 ' + d.slice(5).replace('-', '/') + ' 公布）', why: KIND.fomc.why }); });
    MANUAL.forEach(function (e) { out.push(e); });
    return out.filter(function (e) { return e.date >= from && e.date <= to; }).sort(function (a, b) { return a.date < b.date ? -1 : 1; });
  }
  function on(date) { return upcoming(date, 0); }
  function isSettle(date) { var d = new Date(date + 'T00:00:00Z'); return iso(d) === thirdWed(d.getUTCFullYear(), d.getUTCMonth()); }
  root.TWCalendar = { upcoming: upcoming, on: on, isSettle: isSettle, KIND: KIND };
  if (typeof module !== 'undefined') module.exports = root.TWCalendar;
})(typeof window !== 'undefined' ? window : globalThis);
