# -*- coding: utf-8 -*-
"""Update market data for the TW stock page (cloud version of update.ps1).

Runs on GitHub Actions (or any computer with Python 3.8+, no extra packages).
Writes data/data.js, data/flows.json and data/sentiment.json in the same
format as scripts/update.ps1, so the local .bat flow and the web page keep working.
"""
import json, math, os, re, sys, time, html, urllib.request, urllib.parse, urllib.error
from datetime import datetime, timedelta, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, 'data')
os.makedirs(DATA, exist_ok=True)
UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36'
TW = timezone(timedelta(hours=8))


def log(*a):
    print(*a, flush=True)


def get_text(url, timeout=30):
    req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': 'application/json,text/html,*/*'})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode('utf-8', 'replace')


def get_json(url, timeout=30):
    return json.loads(get_text(url, timeout))


def num(x, scale=1.0):
    """Format a number like PowerShell's invariant ToString (no trailing .0)."""
    if x is None:
        return 'null'
    v = float(x)
    if v == int(v) and abs(v) < 1e15:
        return str(int(v))
    return repr(v)


def rnd(x, d):
    return round(float(x), d)


def ymd(ts, off):
    return datetime.fromtimestamp(int(ts) + int(off), timezone.utc).strftime('%Y-%m-%d')


def now_tw():
    return datetime.now(TW)


# ---- Watch list ----
def read_watch():
    path = os.path.join(ROOT, '我的股票.txt')
    if not os.path.exists(path):
        with open(path, 'w', encoding='utf-8-sig') as fh:
            fh.write('# 一行一檔：代號 名稱（名稱可不填）。上市、上櫃都可以。\n2330 台積電\n0050 元大台灣50\n00406A 中信台灣收益成長\n')
    out = []
    with open(path, encoding='utf-8-sig') as fh:
        for line in fh:
            l = line.strip()
            if not l or l.startswith('#'):
                continue
            parts = re.split(r'\s+', l, maxsplit=1)
            out.append((parts[0].upper(), parts[1].strip() if len(parts) > 1 else ''))
    return out


def get_yahoo(sym, rng='2y', events=True):
    q = '?range=%s&interval=1d%s' % (rng, '&events=div' if events else '')
    for attempt in range(4):
        host = 'query1' if attempt % 2 == 0 else 'query2'
        url = 'https://%s.finance.yahoo.com/v8/finance/chart/%s%s' % (host, urllib.parse.quote(sym, safe=''), q)
        try:
            j = get_json(url)
            res = (j.get('chart') or {}).get('result')
            if res and res[0].get('timestamp'):
                return res[0]
            return None
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            log('  retry...', e)
            time.sleep(3)
        except Exception as e:
            log('  retry...', e)
            time.sleep(3)
    return None


def load_old():
    """Previous data.js, so a bad Yahoo response never erases days we already had."""
    try:
        with open(os.path.join(DATA, 'data.js'), encoding='utf-8-sig') as fh:
            t = fh.read().strip()
        t = t[t.index('{'):].rstrip(';')
        return json.loads(t)
    except Exception as e:
        log('  (no previous data.js: %s)' % e)
        return {}


def yahoo_rows(r, s):
    off = int(r['meta'].get('gmtoffset') or 0)
    q = r['indicators']['quote'][0]
    adj = None
    if r['indicators'].get('adjclose'):
        adj = r['indicators']['adjclose'][0].get('adjclose')
    is_tw = s.endswith('.TW') or s.endswith('.TWO')
    rows = {}
    for i, ts in enumerate(r['timestamp']):
        c = q['close'][i]
        if c is None:
            continue
        a = float(adj[i]) if (adj is not None and i < len(adj) and adj[i] is not None and is_tw) else None
        rows[ymd(ts, off)] = [q['open'][i], float(c), a]
    return rows


def main():
    old = load_old()
    old_prices = old.get('prices') or {}
    old_names = {w[0]: w[1] for w in (old.get('watch') or [])}
    watch = read_watch()
    series = {}
    names = {}
    divs = {}
    watch_syms = []
    twii_dates = []
    macro = ['^TWII', '^SOX', '^IXIC', '^GSPC', '^VIX', 'TWD=X', '^TNX', '^N225', '^KS11']
    jobs = [(m, [m], '') for m in macro]
    for code, nm in watch:
        cands = [code] if '.' in code else [code + '.TW', code + '.TWO']
        jobs.append((code, cands, nm))

    for code, cands, given in jobs:
        r = s = None
        for cand in cands:
            log('Downloading %s ...' % cand)
            r = get_yahoo(cand)
            if r is not None:
                s = cand
                break
            time.sleep(0.5)
        if r is None:
            kept = [c for c in cands if c in old_prices]
            if kept:
                s = kept[0]
                log('  FAILED this time, keeping previous data for %s' % s)
                series[s] = {x[0]: [x[1], x[2], x[3] if len(x) > 3 else None] for x in old_prices[s]}
                if s not in macro:
                    watch_syms.append(s)
                    names[s] = given or old_names.get(s, '')
                    divs[s] = (old.get('dividends') or {}).get(s, [])
            else:
                log('  FAILED: %s (check the code in 我的股票.txt)' % code)
            continue
        rows = yahoo_rows(r, s)
        off = int(r['meta'].get('gmtoffset') or 0)
        is_tw = s.endswith('.TW') or s.endswith('.TWO')
        # Yahoo's long-range answer sometimes leaves out the latest day(s): overlay a short-range answer
        r5 = get_yahoo(s, '5d', events=False)
        if r5 is not None:
            for d, v in yahoo_rows(r5, s).items():
                if d not in rows:
                    log('  %s %s added from 5-day data' % (s, d))
                if v[2] is None and d in rows:
                    v[2] = rows[d][2]
                rows[d] = v
        # ... and never drop a day we already had in the previous data.js
        first = min(rows) if rows else '0000'
        for x in old_prices.get(s, []):
            if x[0] >= first and x[0] not in rows:
                rows[x[0]] = [x[1], x[2], x[3] if len(x) > 3 else None]
                log('  %s %s kept from previous data' % (s, x[0]))
        # latest quote from meta (e.g. today's bar still missing)
        meta = r['meta']
        try:
            if meta.get('regularMarketTime') and meta.get('regularMarketPrice') is not None:
                d = ymd(meta['regularMarketTime'], int(meta.get('gmtoffset') or 0))
                if rows and d > max(rows):
                    prev = rows[max(rows)]
                    c = float(meta['regularMarketPrice'])
                    a = c * prev[2] / prev[1] if (is_tw and prev[2] is not None) else None
                    rows[d] = [None, c, a]
                    log('  %s %s added from latest quote' % (s, d))
        except Exception:
            pass
        series[s] = rows
        if s not in macro:
            watch_syms.append(s)
            nm = given
            if not nm and s.endswith('.TW'):
                try:
                    t = get_json('https://www.twse.com.tw/rwd/zh/afterTrading/STOCK_DAY?date=%s01&stockNo=%s&response=json'
                                 % (now_tw().strftime('%Y%m'), s[:-3]))
                    tk = re.split(r'\s+', t.get('title') or '')
                    if len(tk) >= 3:
                        nm = tk[2]
                except Exception:
                    pass
                time.sleep(2)
            if not nm:
                nm = str(r['meta'].get('shortName') or '')
            names[s] = nm
            dl = []
            dv = (r.get('events') or {}).get('dividends') or {}
            for v in dv.values():
                dl.append([ymd(v['date'], off), float(v['amount'])])
            dl.sort()
            divs[s] = dl
            log('  %s = %s' % (s, nm))
        time.sleep(0.5)
    twii_dates = sorted(series.get('^TWII', {}))
    if not twii_dates:
        log('Could not download TAIEX (^TWII). Keeping the old data.')
        sys.exit(1)

    # Yahoo sometimes skips a day for TW stocks/ETFs: fill recent gaps from TWSE daily quotes
    month_cache = {}
    for s in watch_syms:
        if not s.endswith('.TW'):
            continue
        rows = series[s]
        code = s[:-3]
        first = min(rows) if rows else '9999'
        for d in twii_dates[-30:]:
            if d in rows or d < first:
                continue
            mk = code + d[:7]
            if mk not in month_cache:
                try:
                    month_cache[mk] = get_json('https://www.twse.com.tw/rwd/zh/afterTrading/STOCK_DAY?date=%s01&stockNo=%s&response=json'
                                               % (d.replace('-', '')[:6], code))
                except Exception:
                    month_cache[mk] = None
                time.sleep(3)
            t = month_cache[mk]
            if not t or t.get('stat') != 'OK':
                continue
            y, m, dd = d.split('-')
            roc = '%d/%s/%s' % (int(y) - 1911, m, dd)
            for row in t.get('data') or []:
                if row[0] != roc:
                    continue
                try:
                    o = float(row[3].replace(',', ''))
                    c = float(row[6].replace(',', ''))
                except ValueError:
                    continue
                prev = max([k for k in rows if k < d], default=None)
                a = c
                if prev and rows[prev][2] is not None:
                    a = c * rows[prev][2] / rows[prev][1]
                rows[d] = [o, c, a]
                log('  filled %s %s from TWSE: %s' % (s, d, c))

    parts = []
    for s, rows in series.items():
        dec = 4 if s in ('TWD=X', '^TNX') else 2
        items = []
        for d in sorted(rows):
            o, c, a = rows[d]
            os_ = num(rnd(o, dec)) if o is not None else 'null'
            as_ = (',' + num(rnd(a, 4))) if a is not None else ''
            items.append('["%s",%s,%s%s]' % (d, os_, num(rnd(c, dec)), as_))
        parts.append('"%s":[%s]' % (s, ','.join(items)))
    prices_json = '{' + ','.join(parts) + '}'

    # ---- Foreign / investment-trust net buy (TWSE BFI82U), unit: 100 million TWD ----
    flow_file = os.path.join(DATA, 'flows.json')
    flows = {}
    if os.path.exists(flow_file):
        try:
            with open(flow_file, encoding='utf-8-sig') as fh:
                flows = json.load(fh)
        except Exception:
            flows = {}
    nt = now_tw()
    today = nt.strftime('%Y-%m-%d')
    need = [d for d in twii_dates[-260:] if d.replace('-', '') not in flows and (d != today or nt.hour >= 15)]
    if need:
        log('Downloading foreign investor flows for %d day(s) from TWSE ...' % len(need))
    fails = 0
    for d in need:
        k = d.replace('-', '')
        try:
            t = get_json('https://www.twse.com.tw/rwd/zh/fund/BFI82U?type=day&dayDate=%s&response=json' % k)
            if t.get('stat') == 'OK':
                dt = t['data']
                n = lambda x: round(float(str(x).replace(',', '')) / 1e8, 2)
                flows[k] = [n(dt[3][3]), n(dt[2][3]), n(dt[-1][3])]
                log('  %s foreign: %s' % (k, flows[k][0]))
        except Exception as e:
            log('  %s failed: %s' % (k, e))
            fails += 1
            if fails >= 5:
                log('  TWSE not reachable, skipping flows this time')
                break
        time.sleep(3)
    flows_json = '{' + ','.join('"%s":[%s]' % (k, ','.join(num(x) for x in flows[k])) for k in sorted(flows)) + '}'
    with open(flow_file, 'w', encoding='utf-8', newline='') as fh:
        fh.write(flows_json)

    # ---- News (cnyes) & PTT Stock board sentiment: refresh the last few days ----
    with open(os.path.join(ROOT, 'js', 'lexicon.js'), encoding='utf-8-sig') as fh:
        lex = fh.read()

    def words(name):
        m = re.search(name + r':\s*\[([^\]]*)\]', lex)
        return re.findall(r"'([^']+)'", m.group(1)) if m else []
    bull_w, bear_w = words('bull'), words('bear')

    def score(t):
        sc = sum(1 for w in bull_w if w in t) - sum(1 for w in bear_w if w in t)
        if t.startswith('[標的]'):
            tt = t.rstrip()
            if tt.endswith('多'):
                sc += 1
            elif tt.endswith('空'):
                sc -= 1
        return sc

    sent_file = os.path.join(DATA, 'sentiment.json')
    news_b, ptt_b = {}, {}
    if os.path.exists(sent_file):
        try:
            with open(sent_file, encoding='utf-8-sig') as fh:
                sj = json.load(fh)
            news_b = sj.get('news') or {}
            ptt_b = sj.get('ptt') or {}
        except Exception:
            pass
    nt2 = now_tw()
    start_day = (nt2 - timedelta(days=3)).replace(hour=0, minute=0, second=0, microsecond=0)
    start_date = start_day.strftime('%Y-%m-%d')

    log('Downloading news headlines (cnyes) ...')
    seen, acc = set(), {}
    news_ok = False
    st = int(start_day.timestamp())
    now_u = int(time.time())
    while st < now_u:
        page, last = 1, 1
        while page <= last and page <= 12:
            try:
                j = get_json('https://api.cnyes.com/media/api/v1/newslist/category/tw_stock?limit=30&startAt=%d&endAt=%d&page=%d'
                             % (st, st + 86399, page))
                news_ok = True
            except Exception as e:
                log('  news failed:', e)
                break
            items = j.get('items') or {}
            last = int(items.get('last_page') or 1)
            for x in items.get('data') or []:
                nid = str(x.get('newsId'))
                if nid in seen:
                    continue
                seen.add(nid)
                tw = datetime.fromtimestamp(int(x['publishAt']), TW)
                d = tw.strftime('%Y-%m-%d')
                if d < start_date:
                    continue
                key = d + ('a' if tw.hour * 100 + tw.minute < 830 else 'b')
                a = acc.setdefault(key, {'n': 0, 'bull': 0, 'bear': 0, 'top': []})
                title = str(x.get('title') or '')
                sc = score(title)
                a['n'] += 1
                if sc > 0:
                    a['bull'] += 1
                elif sc < 0:
                    a['bear'] += 1
                if sc != 0:
                    a['top'].append([title, sc, tw.strftime('%H:%M')])
            page += 1
            time.sleep(0.3)
        st += 86400
    if news_ok:
        for k in [k for k in news_b if k[:10] >= start_date]:
            del news_b[k]
        for key, a in acc.items():
            tops = sorted(a['top'], key=lambda t: -abs(t[1]))[:3]
            news_b[key] = {'n': a['n'], 'bull': a['bull'], 'bear': a['bear'], 'top': tops}

    log('Downloading PTT Stock board titles ...')
    pacc = {}
    ptt_ok = False
    try:
        page_html = get_text('https://www.ptt.cc/bbs/Stock/index.html')
        nums = [int(x) for x in re.findall(r'/bbs/Stock/index(\d+)\.html', page_html)]
        page_no = max(nums) + 1
        year, last_month, stop, pages = nt2.year, nt2.month, False, 0
        while not stop and pages < 60:
            if pages > 0:
                page_html = get_text('https://www.ptt.cc/bbs/Stock/index%d.html' % page_no)
                time.sleep(0.4)
            body = page_html
            sep = body.find('r-list-sep')
            if sep > 0:
                body = body[:sep]
            blocks = body.split('<div class="r-ent">')
            for blk in reversed(blocks[1:]):
                tm = re.search(r'<a href="[^"]+">([^<]+)</a>', blk)
                if not tm:
                    continue
                title = html.unescape(tm.group(1)).strip()
                dm = re.search(r'<div class="date">\s*(\d+)/(\d+)\s*</div>', blk)
                if not dm:
                    continue
                m, dd = int(dm.group(1)), int(dm.group(2))
                if m > last_month + 1:
                    year -= 1
                last_month = m
                key = '%04d-%02d-%02d' % (year, m, dd)
                if key < start_date:
                    stop = True
                    break
                nm_ = re.search(r'<div class="nrec">(?:<span[^>]*>)?([^<]*)', blk)
                nr = nm_.group(1).strip() if nm_ else ''
                if nr == '爆':
                    push = 100
                elif nr.startswith('X'):
                    push = -10
                else:
                    try:
                        push = int(nr)
                    except ValueError:
                        push = 0
                a = pacc.setdefault(key, {'n': 0, 'bull': 0.0, 'bear': 0.0, 'push': 0, 'top': []})
                sc = score(title)
                w = 1 + math.log(1 + max(push, 0))
                a['n'] += 1
                a['push'] += push
                if sc > 0:
                    a['bull'] += w
                elif sc < 0:
                    a['bear'] += w
                if sc != 0 or push >= 50:
                    a['top'].append([title, sc, nr, push])
            page_no -= 1
            pages += 1
        ptt_ok = True
    except Exception as e:
        log('  PTT failed:', e)
    if ptt_ok:
        for k in [k for k in ptt_b if k >= start_date]:
            del ptt_b[k]
        for key, a in pacc.items():
            tops = sorted(a['top'], key=lambda t: -(abs(t[1]) * 10 + t[3]))[:4]
            ptt_b[key] = {'n': a['n'], 'bull': round(a['bull'], 2), 'bear': round(a['bear'], 2), 'push': a['push'],
                          'top': [[t[0], t[1], t[2]] for t in tops]}

    dumps = lambda o: json.dumps(o, ensure_ascii=False, separators=(',', ':'))
    sent_json = '{"news":{%s},"ptt":{%s}}' % (
        ','.join('"%s":%s' % (k, dumps(news_b[k])) for k in sorted(news_b)),
        ','.join('"%s":%s' % (k, dumps(ptt_b[k])) for k in sorted(ptt_b)))
    with open(sent_file, 'w', encoding='utf-8', newline='') as fh:
        fh.write(sent_json)

    updated = datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
    wl = ','.join('["%s","%s"]' % (s, re.sub(r'["\\]', '', names[s])) for s in watch_syms)

    # ---- Upcoming ex-dividend dates (TWSE TWT48U) for the watch list ----
    up = []
    try:
        t = get_json('https://www.twse.com.tw/rwd/zh/exRight/TWT48U?response=json')
        codes = {re.sub(r'\.TWO?$', '', s): s for s in watch_syms}
        for row in t.get('data') or []:
            c = str(row[1]).strip()
            if c not in codes:
                continue
            m = re.search(r'(\d+)\D+(\d+)\D+(\d+)', str(row[0]))
            if not m:
                continue
            iso = '%04d-%02d-%02d' % (int(m.group(1)) + 1911, int(m.group(2)), int(m.group(3)))
            cash = 'null'
            try:
                v = float(str(row[7]).strip())
                if v > 0:
                    cash = num(v)
            except ValueError:
                pass
            up.append('["%s","%s",%s,%s]' % (iso, codes[c], dumps(str(row[3]).strip()), cash))
    except Exception as e:
        log('  ex-dividend schedule failed:', e)
        up = [dumps(x) for x in (old.get('upcoming') or [])]
    dj = ','.join('"%s":[%s]' % (s, ','.join('["%s",%s]' % (x[0], num(x[1])) for x in divs.get(s, []))) for s in watch_syms)

    js = ('window.MARKET_DATA = {"updated":"%s","watch":[%s],"prices":%s,"flows":%s,"sentiment":%s,"dividends":{%s},"upcoming":[%s]};'
          % (updated, wl, prices_json, flows_json, sent_json, dj, ','.join(up)))
    with open(os.path.join(DATA, 'data.js'), 'w', encoding='utf-8', newline='') as fh:
        fh.write(js)
    log('')
    log('Done. Updated at (UTC) %s' % updated)


if __name__ == '__main__':
    main()
