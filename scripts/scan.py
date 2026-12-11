# -*- coding: utf-8 -*-
"""Uptrend scanner (cloud version of scan.ps1). Writes data/scan.js."""
import json, os, re, sys, time
from datetime import datetime, timedelta, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from update import get_json, get_yahoo, num, ymd, now_tw, log, DATA  # noqa: E402


def to_num(x):
    try:
        return float(str(x).replace(',', '').strip())
    except ValueError:
        return None


def jstr(t):
    return json.dumps(str(t), ensure_ascii=False)


def main():
    nt = now_tw()
    log('Step 1/3: finding the most actively traded stocks (TWSE) ...')
    table = asof = None
    for k in range(10):
        d = nt - timedelta(days=k)
        if d.weekday() >= 5:
            continue
        try:
            j = get_json('https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?date=%s&type=ALLBUT0999&response=json' % d.strftime('%Y%m%d'))
            if j.get('stat') == 'OK' and j.get('tables'):
                for t in j['tables']:
                    if t.get('data') and len(t['data']) > 500:
                        table, asof = t, d
                        break
        except Exception as e:
            log('  %s failed: %s' % (d.strftime('%Y-%m-%d'), e))
        time.sleep(3)
        if table:
            break
    if table is None:
        log('Could not get the stock list from TWSE. Please try again later.')
        sys.exit(1)
    lst = []
    for row in table['data']:
        code, name, val = str(row[0]).strip(), str(row[1]).strip(), to_num(row[4])
        if val is None:
            continue
        typ = None
        if re.fullmatch(r'[1-9]\d{3}', code):
            typ = 'S'
        elif re.fullmatch(r'00\d{2,4}[A-Z]?', code) and not re.search(r'[LR]$', code):
            typ = 'E'
        if typ:
            lst.append((code, name, val, typ))
    stocks = sorted([x for x in lst if x[3] == 'S'], key=lambda x: -x[2])[:150]
    etfs = sorted([x for x in lst if x[3] == 'E'], key=lambda x: -x[2])[:20]
    universe = stocks + etfs
    log('  %d symbols (as of %s)' % (len(universe), asof.strftime('%Y-%m-%d')))

    log('Step 2/3: foreign investor net buy, last 5 trading days ...')
    foreign, got = {}, 0
    for k in range(12):
        if got >= 5:
            break
        d = asof - timedelta(days=k)
        if d.weekday() >= 5:
            continue
        try:
            j = get_json('https://www.twse.com.tw/rwd/zh/fund/T86?date=%s&selectType=ALLBUT0999&response=json' % d.strftime('%Y%m%d'))
            if j.get('stat') == 'OK' and j.get('data'):
                for row in j['data']:
                    c, v = str(row[0]).strip(), to_num(row[4])
                    if v is not None:
                        foreign[c] = foreign.get(c, 0.0) + v / 1000
                got += 1
        except Exception:
            pass
        time.sleep(3)

    log('Step 3/3: one year of prices for each symbol (Yahoo Finance), about 3-5 minutes ...')
    master = get_yahoo('^TWII', '1y', events=False)
    if master is None:
        log('Could not download TAIEX from Yahoo.')
        sys.exit(1)
    off = int(master['meta'].get('gmtoffset') or 0)
    dates = []
    for ts in master['timestamp']:
        d = ymd(ts, off)
        if d not in dates:
            dates.append(d)
    tw_now = now_tw()
    if dates and dates[-1] == tw_now.strftime('%Y-%m-%d') and tw_now.hour * 60 + tw_now.minute < 815:
        dates = dates[:-1]  # drop unfinished intraday bar
    idx = {d: i for i, d in enumerate(dates)}
    out = []
    for n, u in enumerate(universe, 1):
        if n % 10 == 0:
            log('  %d / %d' % (n, len(universe)))
        r = get_yahoo(u[0] + '.TW', '1y', events=False)
        time.sleep(0.3)
        if r is None or not r.get('timestamp'):
            continue
        q = r['indicators']['quote'][0]
        o2 = int(r['meta'].get('gmtoffset') or 0)
        cl = [None] * len(dates)
        vo = [None] * len(dates)
        for i, ts in enumerate(r['timestamp']):
            d = ymd(ts, o2)
            if d not in idx or q['close'][i] is None:
                continue
            cl[idx[d]] = round(float(q['close'][i]), 2)
            if q.get('volume') and q['volume'][i] is not None:
                vo[idx[d]] = round(float(q['volume'][i]) / 1000)
        fv = num(round(foreign[u[0]])) if u[0] in foreign else 'null'
        out.append('[%s,%s,[%s],[%s],%s,"%s"]' % (jstr(u[0]), jstr(u[1]), ','.join(num(x) for x in cl), ','.join(num(x) for x in vo), fv, u[3]))
    if len(out) < 20:
        log('Too few symbols downloaded (%d); keeping the old scan.' % len(out))
        sys.exit(1)
    updated = datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
    js = 'window.SCAN_DATA = {"updated":"%s","asof":"%s","dates":[%s],"stocks":[%s]};' % (
        updated, asof.strftime('%Y-%m-%d'), ','.join('"%s"' % d for d in dates), ','.join(out))
    with open(os.path.join(DATA, 'scan.js'), 'w', encoding='utf-8', newline='') as fh:
        fh.write(js)
    log('')
    log('Done: %d symbols saved.' % len(out))


if __name__ == '__main__':
    main()
