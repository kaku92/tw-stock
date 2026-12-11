# 掃描上漲趨勢：抓上市成交金額最大的約 150 檔股票＋20 檔 ETF 的一年股價，寫進 data\scan.js
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$inv = [Globalization.CultureInfo]::InvariantCulture
$root = Split-Path -Parent $PSScriptRoot
$dataDir = Join-Path $root 'data'
$ua = @{ 'User-Agent' = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36' }
function Get-TwseJson($url) {
  $resp = Invoke-WebRequest -Uri $url -Headers $ua -TimeoutSec 30 -UseBasicParsing
  return ([Text.Encoding]::UTF8.GetString($resp.RawContentStream.ToArray()) | ConvertFrom-Json)
}
function Num($x) { $v = 0.0; if ([double]::TryParse((([string]$x) -replace ',', '').Trim(), [Globalization.NumberStyles]::Float, $inv, [ref]$v)) { return $v } return $null }
function JStr($t) { return '"' + ([string]$t).Replace('\', '\\').Replace('"', '\"') + '"' }

$nowTw = [DateTime]::UtcNow.AddHours(8)
Write-Host 'Step 1/3: finding the most actively traded stocks (TWSE) ...'
$table = $null; $asof = $null
for ($k = 0; $k -lt 10 -and $table -eq $null; $k++) {
  $d = $nowTw.AddDays(-$k)
  if ($d.DayOfWeek -eq 'Saturday' -or $d.DayOfWeek -eq 'Sunday') { continue }
  try {
    $j = Get-TwseJson ("https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?date=" + $d.ToString('yyyyMMdd') + "&type=ALLBUT0999&response=json")
    if ($j.stat -eq 'OK' -and $j.tables) { foreach ($t in $j.tables) { if ($t.data -and $t.data.Count -gt 500) { $table = $t; $asof = $d; break } } }
  } catch { Write-Host "  $($d.ToString('yyyy-MM-dd')) failed: $($_.Exception.Message)" }
  Start-Sleep -Seconds 3
}
if ($table -eq $null) { Write-Host 'Could not get the stock list from TWSE. Please try again later.'; exit 1 }
$list = @()
foreach ($row in $table.data) {
  $code = ([string]$row[0]).Trim(); $name = ([string]$row[1]).Trim(); $val = Num $row[4]
  if ($val -eq $null) { continue }
  $type = $null
  if ($code -match '^[1-9]\d{3}$') { $type = 'S' } elseif ($code -match '^00\d{2,4}[A-Z]?$' -and $code -notmatch '[LR]$') { $type = 'E' }
  if ($type) { $list += ,@($code, $name, $val, $type) }
}
$stocks = @($list | Where-Object { $_[3] -eq 'S' } | Sort-Object { -$_[2] } | Select-Object -First 150)
$etfs = @($list | Where-Object { $_[3] -eq 'E' } | Sort-Object { -$_[2] } | Select-Object -First 20)
$universe = $stocks + $etfs
Write-Host "  $($universe.Count) symbols (as of $($asof.ToString('yyyy-MM-dd')))"

Write-Host 'Step 2/3: foreign investor net buy, last 5 trading days ...'
$foreign = @{}; $got = 0
for ($k = 0; $k -lt 12 -and $got -lt 5; $k++) {
  $d = $asof.AddDays(-$k)
  if ($d.DayOfWeek -eq 'Saturday' -or $d.DayOfWeek -eq 'Sunday') { continue }
  try {
    $j = Get-TwseJson ("https://www.twse.com.tw/rwd/zh/fund/T86?date=" + $d.ToString('yyyyMMdd') + "&selectType=ALLBUT0999&response=json")
    if ($j.stat -eq 'OK' -and $j.data) {
      foreach ($row in $j.data) { $c = ([string]$row[0]).Trim(); $v = Num $row[4]; if ($v -ne $null) { $foreign[$c] = [double]$foreign[$c] + $v / 1000 } }
      $got++
    }
  } catch {}
  Start-Sleep -Seconds 3
}

Write-Host 'Step 3/3: one year of prices for each symbol (Yahoo Finance), about 3-5 minutes ...'
function Get-Yahoo1y($s) {
  for ($try = 0; $try -lt 3; $try++) {
    try { $j = Invoke-RestMethod -Uri ('https://query1.finance.yahoo.com/v8/finance/chart/' + [Uri]::EscapeDataString($s) + '?range=1y&interval=1d') -Headers $ua -TimeoutSec 30; if ($j.chart.result) { return $j.chart.result[0] } return $null }
    catch { if ($_.Exception.Message -like '*404*') { return $null }; Start-Sleep -Seconds 2 }
  }
  return $null
}
$master = Get-Yahoo1y '^TWII'
$off = [int]$master.meta.gmtoffset
$dates = @(); foreach ($ts in $master.timestamp) { $dates += [DateTimeOffset]::FromUnixTimeSeconds([long]$ts + $off).UtcDateTime.ToString('yyyy-MM-dd') }
$dates = @($dates | Select-Object -Unique)
$twNow = [DateTime]::UtcNow.AddHours(8)
if ($dates.Count -gt 0 -and $dates[-1] -eq $twNow.ToString('yyyy-MM-dd') -and ($twNow.Hour * 60 + $twNow.Minute) -lt 815) { $dates = @($dates[0..($dates.Count - 2)]) }  # drop unfinished intraday bar
$idx = @{}; for ($i = 0; $i -lt $dates.Count; $i++) { $idx[$dates[$i]] = $i }
$out = @(); $n = 0
foreach ($u in $universe) {
  $n++; if ($n % 10 -eq 0) { Write-Host "  $n / $($universe.Count)" }
  $r = Get-Yahoo1y ($u[0] + '.TW'); Start-Sleep -Milliseconds 300
  if ($r -eq $null -or -not $r.timestamp) { continue }
  $q = $r.indicators.quote[0]; $o2 = [int]$r.meta.gmtoffset
  $cl = New-Object 'object[]' $dates.Count; $vo = New-Object 'object[]' $dates.Count
  for ($i = 0; $i -lt $r.timestamp.Count; $i++) {
    $d = [DateTimeOffset]::FromUnixTimeSeconds([long]$r.timestamp[$i] + $o2).UtcDateTime.ToString('yyyy-MM-dd')
    if (-not $idx.ContainsKey($d) -or $q.close[$i] -eq $null) { continue }
    $cl[$idx[$d]] = [math]::Round([double]$q.close[$i], 2); if ($q.volume -and $q.volume[$i] -ne $null) { $vo[$idx[$d]] = [math]::Round([double]$q.volume[$i] / 1000) }
  }
  $cs = ($cl | ForEach-Object { if ($_ -eq $null) { 'null' } else { ([double]$_).ToString($inv) } }) -join ','
  $vs = ($vo | ForEach-Object { if ($_ -eq $null) { 'null' } else { ([double]$_).ToString($inv) } }) -join ','
  $fv = 'null'; if ($foreign.ContainsKey($u[0])) { $fv = ([math]::Round($foreign[$u[0]])).ToString($inv) }
  $out += ('[' + (JStr $u[0]) + ',' + (JStr $u[1]) + ',[' + $cs + '],[' + $vs + '],' + $fv + ',"' + $u[3] + '"]')
}
$updated = [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ')
$js = 'window.SCAN_DATA = {"updated":"' + $updated + '","asof":"' + $asof.ToString('yyyy-MM-dd') + '","dates":[' + (($dates | ForEach-Object { '"' + $_ + '"' }) -join ',') + '],"stocks":[' + ($out -join ',') + ']};'
[IO.File]::WriteAllText((Join-Path $dataDir 'scan.js'), $js, (New-Object System.Text.UTF8Encoding($false)))
Write-Host ''
Write-Host "Done: $($out.Count) symbols saved."
