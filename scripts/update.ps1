# Update market data for the TW stock analysis page.
# Downloads prices from Yahoo Finance and institutional flows from TWSE,
# then writes data\data.js. Nothing is installed; it only reads public web data.
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$inv = [Globalization.CultureInfo]::InvariantCulture
$root = Split-Path -Parent $PSScriptRoot
$dataDir = Join-Path $root 'data'
if (-not (Test-Path $dataDir)) { New-Item -ItemType Directory -Path $dataDir | Out-Null }
$ua = @{ 'User-Agent' = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36' }

# ---- Watch list: 我的股票.txt (one stock per line: "code name", name optional, # = comment) ----
$listFile = Join-Path $root '我的股票.txt'
if (-not (Test-Path $listFile)) {
  [IO.File]::WriteAllLines($listFile, @('# 一行一檔：代號 名稱（名稱可不填）。上市、上櫃都可以。', '2330 台積電', '0050 元大台灣50', '00406A 中信台灣收益成長'), (New-Object System.Text.UTF8Encoding($true)))
}
$watch = @()
foreach ($line in [IO.File]::ReadAllLines($listFile, [Text.Encoding]::UTF8)) {
  $l = $line.Trim(); if ($l -eq '' -or $l.StartsWith('#')) { continue }
  $parts = $l -split '\s+', 2
  $nm = ''; if ($parts.Count -gt 1) { $nm = $parts[1].Trim() }
  $watch += ,@($parts[0].ToUpper(), $nm)
}

function Get-Yahoo($s) {
  $url = 'https://query1.finance.yahoo.com/v8/finance/chart/' + [Uri]::EscapeDataString($s) + '?range=2y&interval=1d&events=div'
  for ($try = 0; $try -lt 3; $try++) {
    try {
      $j = Invoke-RestMethod -Uri $url -Headers $ua -TimeoutSec 30
      if ($j.chart.result -and $j.chart.result[0].timestamp) { return $j.chart.result[0] }
      return $null
    } catch {
      if ($_.Exception.Message -like '*404*') { return $null }
      Write-Host "  retry... $($_.Exception.Message)"; Start-Sleep -Seconds 3
    }
  }
  return $null
}
function Get-TwseJson($url) {
  # decode as UTF-8 explicitly (Windows PowerShell 5.1 may guess the wrong encoding)
  $resp = Invoke-WebRequest -Uri $url -Headers $ua -TimeoutSec 30 -UseBasicParsing
  $bytes = $resp.RawContentStream.ToArray()
  return ([Text.Encoding]::UTF8.GetString($bytes) | ConvertFrom-Json)
}

$series = [ordered]@{}
$names = @{}
$divs = @{}
$watchSyms = @()
$twiiDates = @()
$macro = @('^TWII','^SOX','^IXIC','^GSPC','^VIX','TWD=X','^TNX','^N225','^KS11')
$jobs = @()
foreach ($m in $macro) { $jobs += ,@($m, @($m), '') }
foreach ($w in $watch) {
  $code = $w[0]
  if ($code.Contains('.')) { $cands = @($code) } else { $cands = @("$code.TW", "$code.TWO") }
  $jobs += ,@($code, $cands, $w[1])
}
foreach ($job in $jobs) {
  $r = $null; $s = $null
  foreach ($cand in $job[1]) {
    Write-Host "Downloading $cand ..."
    $r = Get-Yahoo $cand
    if ($r -ne $null) { $s = $cand; break }
    Start-Sleep -Milliseconds 500
  }
  if ($r -eq $null) { Write-Host "  FAILED: $($job[0]) (check the code in 我的股票.txt)"; continue }
  $off = [int]$r.meta.gmtoffset
  $q = $r.indicators.quote[0]
  $adj = $null; if ($r.indicators.adjclose) { $adj = $r.indicators.adjclose[0].adjclose }
  $rows = New-Object 'System.Collections.Generic.SortedDictionary[string,object]'
  for ($i = 0; $i -lt $r.timestamp.Count; $i++) {
    $c = $q.close[$i]; if ($c -eq $null) { continue }
    $d = [DateTimeOffset]::FromUnixTimeSeconds([long]$r.timestamp[$i] + $off).UtcDateTime.ToString('yyyy-MM-dd')
    $a = $null; if ($adj -ne $null -and $adj[$i] -ne $null -and ($s -like '*.TW' -or $s -like '*.TWO')) { $a = [double]$adj[$i] }
    $rows[$d] = @($q.open[$i], [double]$c, $a)
    if ($s -eq '^TWII') { $twiiDates += $d }
  }
  $series[$s] = $rows
  if ($macro -notcontains $s) {
    $watchSyms += $s
    $nm = $job[2]
    if ($nm -eq '' -and $s -like '*.TW') {
      try { $t = Get-TwseJson ("https://www.twse.com.tw/rwd/zh/afterTrading/STOCK_DAY?date=" + [DateTime]::UtcNow.AddHours(8).ToString('yyyyMM') + "01&stockNo=" + $s.Replace('.TW','') + "&response=json"); $tk = ($t.title -split '\s+'); if ($tk.Count -ge 3) { $nm = $tk[2] } } catch {}
      Start-Sleep -Seconds 2
    }
    if ($nm -eq '') { $nm = [string]$r.meta.shortName }
    $names[$s] = $nm
    $dl = @()
    if ($r.events -and $r.events.dividends) {
      foreach ($p in $r.events.dividends.PSObject.Properties) {
        $dv = $p.Value
        $dd = [DateTimeOffset]::FromUnixTimeSeconds([long]$dv.date + $off).UtcDateTime.ToString('yyyy-MM-dd')
        $dl += ,@($dd, [double]$dv.amount)
      }
    }
    $divs[$s] = $dl
    Write-Host "  $s = $nm"
  }
  Start-Sleep -Milliseconds 500
}

# Yahoo sometimes skips a day for TW stocks/ETFs: fill recent gaps from TWSE daily quotes
$monthCache = @{}
foreach ($s in $watchSyms) {
  if (-not ($s -like '*.TW')) { continue }
  $rows = $series[$s]; $code = $s.Replace('.TW','')
  $firstDate = ($rows.Keys | Select-Object -First 1)
  foreach ($d in ($twiiDates | Select-Object -Last 30)) {
    if ($rows.ContainsKey($d) -or $d -lt $firstDate) { continue }
    $mk = $code + $d.Substring(0,7)
    if (-not $monthCache.ContainsKey($mk)) {
      try { $monthCache[$mk] = Invoke-RestMethod -Uri ("https://www.twse.com.tw/rwd/zh/afterTrading/STOCK_DAY?date=" + $d.Replace('-','').Substring(0,6) + "01&stockNo=$code&response=json") -Headers $ua -TimeoutSec 30 } catch { $monthCache[$mk] = $null }
      Start-Sleep -Seconds 3
    }
    $t = $monthCache[$mk]; if ($t -eq $null -or $t.stat -ne 'OK') { continue }
    $p = $d.Split('-'); $roc = ([int]$p[0] - 1911).ToString() + '/' + $p[1] + '/' + $p[2]
    foreach ($row in $t.data) {
      if ($row[0] -ne $roc) { continue }
      $o = [double]::Parse(($row[3] -replace ',', ''), $inv); $c = [double]::Parse(($row[6] -replace ',', ''), $inv)
      $prev = $rows.Keys | Where-Object { $_ -lt $d } | Select-Object -Last 1
      $a = $c; if ($prev -and $rows[$prev][2] -ne $null) { $a = $c * $rows[$prev][2] / $rows[$prev][1] }
      $rows[$d] = @($o, $c, $a)
      Write-Host "  filled $s $d from TWSE: $c"
    }
  }
}

$sb = New-Object System.Text.StringBuilder
[void]$sb.Append('{')
$first = $true
foreach ($s in $series.Keys) {
  $dec = 2; if ($s -eq 'TWD=X' -or $s -eq '^TNX') { $dec = 4 }
  if (-not $first) { [void]$sb.Append(',') }; $first = $false
  [void]$sb.Append('"' + $s + '":[')
  $n = 0
  foreach ($d in $series[$s].Keys) {
    $v = $series[$s][$d]
    $os = 'null'; if ($v[0] -ne $null) { $os = ([math]::Round([double]$v[0], $dec)).ToString($inv) }
    $cs = ([math]::Round([double]$v[1], $dec)).ToString($inv)
    $as = ''; if ($v[2] -ne $null) { $as = ',' + ([math]::Round([double]$v[2], 4)).ToString($inv) }
    if ($n -gt 0) { [void]$sb.Append(',') }
    [void]$sb.Append('["' + $d + '",' + $os + ',' + $cs + $as + ']')
    $n++
  }
  [void]$sb.Append(']')
}
[void]$sb.Append('}')
$pricesJson = $sb.ToString()

# ---- Foreign / investment-trust net buy (TWSE BFI82U), unit: 100 million TWD ----
$flowFile = Join-Path $dataDir 'flows.json'
$flows = @{}
if (Test-Path $flowFile) {
  $fj = [IO.File]::ReadAllText($flowFile) | ConvertFrom-Json
  foreach ($p in $fj.PSObject.Properties) { $flows[$p.Name] = @($p.Value) }
}
$nowTw = [DateTime]::UtcNow.AddHours(8)
$todayTw = $nowTw.ToString('yyyy-MM-dd')
$need = $twiiDates | Select-Object -Last 260 | Where-Object { -not $flows.ContainsKey($_.Replace('-','')) -and ($_ -ne $todayTw -or $nowTw.Hour -ge 15) }
$need = @($need)
if ($need.Count -gt 0) { Write-Host "Downloading foreign investor flows for $($need.Count) day(s) from TWSE ..." }
foreach ($d in $need) {
  $k = $d.Replace('-','')
  try {
    $t = Invoke-RestMethod -Uri ("https://www.twse.com.tw/rwd/zh/fund/BFI82U?type=day&dayDate=$k&response=json") -Headers $ua -TimeoutSec 30
    if ($t.stat -eq 'OK') {
      # rows: 0 dealer(self) 1 dealer(hedge) 2 trust 3 foreign 4 foreign dealer 5 total (by position; avoids text-encoding issues)
      $num = { param($x) [math]::Round([double]::Parse(($x -replace ',', ''), $inv) / 1e8, 2) }
      $vals = @((& $num $t.data[3][3]), (& $num $t.data[2][3]), (& $num $t.data[$t.data.Count - 1][3]))
      $flows[$k] = $vals
      Write-Host "  $k foreign: $($vals[0])"
    }
  } catch { Write-Host "  $k failed: $($_.Exception.Message)" }
  Start-Sleep -Seconds 3
}
$fsb = New-Object System.Text.StringBuilder
[void]$fsb.Append('{')
$keys = $flows.Keys | Sort-Object
$i = 0
foreach ($k in $keys) {
  $v = $flows[$k]
  $parts = @(); foreach ($x in $v) { if ($x -eq $null) { $parts += 'null' } else { $parts += ([double]$x).ToString($inv) } }
  if ($i -gt 0) { [void]$fsb.Append(',') }
  [void]$fsb.Append('"' + $k + '":[' + ($parts -join ',') + ']')
  $i++
}
[void]$fsb.Append('}')
$flowsJson = $fsb.ToString()
$utf8 = New-Object System.Text.UTF8Encoding($false)
[IO.File]::WriteAllText($flowFile, $flowsJson, $utf8)

# ---- News (cnyes) & PTT Stock board sentiment: refresh the last few days ----
function JStr($t) { return '"' + ([string]$t).Replace('\', '\\').Replace('"', '\"').Replace("`r", ' ').Replace("`n", ' ').Replace("`t", ' ') + '"' }
function Get-Text($url) {
  $resp = Invoke-WebRequest -Uri $url -Headers $ua -TimeoutSec 30 -UseBasicParsing
  return [Text.Encoding]::UTF8.GetString($resp.RawContentStream.ToArray())
}
$lexText = [IO.File]::ReadAllText((Join-Path $root 'js\lexicon.js'), [Text.Encoding]::UTF8)
function Get-Words($name) { $m = [regex]::Match($lexText, $name + ':\s*\[([^\]]*)\]'); return @([regex]::Matches($m.Groups[1].Value, "'([^']+)'") | ForEach-Object { $_.Groups[1].Value }) }
$bullW = Get-Words 'bull'; $bearW = Get-Words 'bear'
function Get-Score($t) {
  $sc = 0
  foreach ($w in $bullW) { if ($t.Contains($w)) { $sc++ } }
  foreach ($w in $bearW) { if ($t.Contains($w)) { $sc-- } }
  if ($t.StartsWith('[標的]')) { if ($t.TrimEnd().EndsWith('多')) { $sc++ } elseif ($t.TrimEnd().EndsWith('空')) { $sc-- } }
  return $sc
}
$sentFile = Join-Path $dataDir 'sentiment.json'
$newsB = @{}; $pttB = @{}
if (Test-Path $sentFile) {
  $sj = [IO.File]::ReadAllText($sentFile, [Text.Encoding]::UTF8) | ConvertFrom-Json
  foreach ($p in $sj.news.PSObject.Properties) { $newsB[$p.Name] = $p.Value }
  foreach ($p in $sj.ptt.PSObject.Properties) { $pttB[$p.Name] = $p.Value }
}
$nowTw2 = [DateTime]::UtcNow.AddHours(8)
$startDate = $nowTw2.Date.AddDays(-3).ToString('yyyy-MM-dd')
foreach ($k in @($newsB.Keys)) { if ($k.Substring(0,10) -ge $startDate) { $newsB.Remove($k) } }
foreach ($k in @($pttB.Keys)) { if ($k -ge $startDate) { $pttB.Remove($k) } }

Write-Host 'Downloading news headlines (cnyes) ...'
$seen = @{}; $acc = @{}
$st0 = [DateTimeOffset]::new([DateTime]::SpecifyKind($nowTw2.Date.AddDays(-3), [DateTimeKind]::Unspecified), [TimeSpan]::FromHours(8)).ToUnixTimeSeconds()
$nowU = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
for ($st = $st0; $st -lt $nowU; $st += 86400) {
  $page = 1; $last = 1
  while ($page -le $last -and $page -le 12) {
    try { $j = (Get-Text ("https://api.cnyes.com/media/api/v1/newslist/category/tw_stock?limit=30&startAt=$st&endAt=" + ($st + 86399) + "&page=$page")) | ConvertFrom-Json } catch { Write-Host "  news failed: $($_.Exception.Message)"; break }
    $last = [int]$j.items.last_page
    foreach ($x in $j.items.data) {
      if ($seen.ContainsKey([string]$x.newsId)) { continue }; $seen[[string]$x.newsId] = 1
      $tw = [DateTimeOffset]::FromUnixTimeSeconds([long]$x.publishAt).UtcDateTime.AddHours(8)
      $d = $tw.ToString('yyyy-MM-dd'); if ($d -lt $startDate) { continue }
      $part = 'b'; if ($tw.Hour * 100 + $tw.Minute -lt 830) { $part = 'a' }
      $key = $d + $part
      if (-not $acc.ContainsKey($key)) { $acc[$key] = @{ n = 0; bull = 0; bear = 0; top = New-Object System.Collections.ArrayList } }
      $sc = Get-Score ([string]$x.title)
      $acc[$key].n++; if ($sc -gt 0) { $acc[$key].bull++ } elseif ($sc -lt 0) { $acc[$key].bear++ }
      if ($sc -ne 0) { [void]$acc[$key].top.Add(@([string]$x.title, $sc, $tw.ToString('HH:mm'))) }
    }
    $page++; Start-Sleep -Milliseconds 300
  }
}
foreach ($key in $acc.Keys) {
  $a = $acc[$key]; $tops = @($a.top | Sort-Object { -[math]::Abs($_[1]) } | Select-Object -First 3)
  $newsB[$key] = '{"n":' + $a.n + ',"bull":' + $a.bull + ',"bear":' + $a.bear + ',"top":[' + (($tops | ForEach-Object { '[' + (JStr $_[0]) + ',' + $_[1] + ',' + (JStr $_[2]) + ']' }) -join ',') + ']}'
}

Write-Host 'Downloading PTT Stock board titles ...'
$pacc = @{}
try {
  $html = Get-Text 'https://www.ptt.cc/bbs/Stock/index.html'
  $nums = @([regex]::Matches($html, '/bbs/Stock/index(\d+)\.html') | ForEach-Object { [int]$_.Groups[1].Value })
  $pageNo = ($nums | Measure-Object -Maximum).Maximum + 1
  $year = $nowTw2.Year; $lastMonth = $nowTw2.Month; $stop = $false; $pages = 0
  while (-not $stop -and $pages -lt 60) {
    if ($pages -gt 0) { $html = Get-Text ("https://www.ptt.cc/bbs/Stock/index$pageNo.html"); Start-Sleep -Milliseconds 400 }
    $body = $html; $sep = $body.IndexOf('r-list-sep'); if ($sep -gt 0) { $body = $body.Substring(0, $sep) }
    $blocks = $body -split '<div class="r-ent">'
    for ($b = $blocks.Count - 1; $b -ge 1; $b--) {
      $blk = $blocks[$b]
      $tm = [regex]::Match($blk, '<a href="[^"]+">([^<]+)</a>'); if (-not $tm.Success) { continue }
      $title = [Net.WebUtility]::HtmlDecode($tm.Groups[1].Value).Trim()
      $dm = [regex]::Match($blk, '<div class="date">\s*(\d+)/(\d+)\s*</div>'); if (-not $dm.Success) { continue }
      $m = [int]$dm.Groups[1].Value; $dd = [int]$dm.Groups[2].Value
      if ($m -gt $lastMonth + 1) { $year-- }; $lastMonth = $m
      $key = '{0:D4}-{1:D2}-{2:D2}' -f $year, $m, $dd
      if ($key -lt $startDate) { $stop = $true; break }
      $nm = [regex]::Match($blk, '<div class="nrec">(?:<span[^>]*>)?([^<]*)'); $nr = $nm.Groups[1].Value.Trim()
      $push = 0; if ($nr -eq '爆') { $push = 100 } elseif ($nr.StartsWith('X')) { $push = -10 } else { [void][int]::TryParse($nr, [ref]$push) }
      if (-not $pacc.ContainsKey($key)) { $pacc[$key] = @{ n = 0; bull = 0.0; bear = 0.0; push = 0; top = New-Object System.Collections.ArrayList } }
      $sc = Get-Score $title; $w = 1 + [math]::Log(1 + [math]::Max($push, 0))
      $pacc[$key].n++; $pacc[$key].push += $push
      if ($sc -gt 0) { $pacc[$key].bull += $w } elseif ($sc -lt 0) { $pacc[$key].bear += $w }
      if ($sc -ne 0 -or $push -ge 50) { [void]$pacc[$key].top.Add(@($title, $sc, $nr, $push)) }
    }
    $pageNo--; $pages++
  }
} catch { Write-Host "  PTT failed: $($_.Exception.Message)" }
foreach ($key in $pacc.Keys) {
  $a = $pacc[$key]; $tops = @($a.top | Sort-Object { -([math]::Abs($_[1]) * 10 + $_[3]) } | Select-Object -First 4)
  $pttB[$key] = '{"n":' + $a.n + ',"bull":' + ([math]::Round($a.bull, 2)).ToString($inv) + ',"bear":' + ([math]::Round($a.bear, 2)).ToString($inv) + ',"push":' + $a.push + ',"top":[' + (($tops | ForEach-Object { '[' + (JStr $_[0]) + ',' + $_[1] + ',' + (JStr $_[2]) + ']' }) -join ',') + ']}'
}
function ObjJson($v) { if ($v -is [string]) { return $v } else { return ($v | ConvertTo-Json -Depth 6 -Compress) } }
$sentJson = '{"news":{' + ((@($newsB.Keys) | Sort-Object | ForEach-Object { '"' + $_ + '":' + (ObjJson $newsB[$_]) }) -join ',') + '},"ptt":{' + ((@($pttB.Keys) | Sort-Object | ForEach-Object { '"' + $_ + '":' + (ObjJson $pttB[$_]) }) -join ',') + '}}'
[IO.File]::WriteAllText($sentFile, $sentJson, (New-Object System.Text.UTF8Encoding($false)))

$updated = [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ')
$wl = @(); foreach ($s in $watchSyms) { $wl += ('["' + $s + '","' + ($names[$s] -replace '["\\]', '') + '"]') }
# ---- Upcoming ex-dividend dates (TWSE TWT48U) for the watch list ----
$upJ = @()
try {
  $t = Get-TwseJson 'https://www.twse.com.tw/rwd/zh/exRight/TWT48U?response=json'
  $codes = @{}; foreach ($s in $watchSyms) { $codes[($s -replace '\.TWO?$', '')] = $s }
  foreach ($row in $t.data) {
    $c = ([string]$row[1]).Trim(); if (-not $codes.ContainsKey($c)) { continue }
    $m = [regex]::Match([string]$row[0], '(\d+)\D+(\d+)\D+(\d+)'); if (-not $m.Success) { continue }
    $iso = '{0:D4}-{1:D2}-{2:D2}' -f ([int]$m.Groups[1].Value + 1911), [int]$m.Groups[2].Value, [int]$m.Groups[3].Value
    $cash = 'null'; $v = 0.0; if ([double]::TryParse(([string]$row[7]).Trim(), [Globalization.NumberStyles]::Float, $inv, [ref]$v) -and $v -gt 0) { $cash = $v.ToString($inv) }
    $upJ += ('["' + $iso + '","' + $codes[$c] + '","' + ([string]$row[3]).Trim() + '",' + $cash + ']')
  }
} catch { Write-Host "  ex-dividend schedule failed: $($_.Exception.Message)" }
$dJ = @(); foreach ($s in $watchSyms) { $items = @(); foreach ($x in $divs[$s]) { $items += ('["' + $x[0] + '",' + ([double]$x[1]).ToString($inv) + ']') }; $dJ += ('"' + $s + '":[' + ($items -join ',') + ']') }
$js = 'window.MARKET_DATA = {"updated":"' + $updated + '","watch":[' + ($wl -join ',') + '],"prices":' + $pricesJson + ',"flows":' + $flowsJson + ',"sentiment":' + $sentJson + ',"dividends":{' + ($dJ -join ',') + '},"upcoming":[' + ($upJ -join ',') + ']};'
[IO.File]::WriteAllText((Join-Path $dataDir 'data.js'), $js, $utf8)
Write-Host ''
Write-Host "Done. Updated at (UTC) $updated"
