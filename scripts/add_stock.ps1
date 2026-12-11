# 加入或移除自選股票，然後更新資料
$root = Split-Path -Parent $PSScriptRoot
$listFile = Join-Path $root '我的股票.txt'
$enc = New-Object System.Text.UTF8Encoding($true)
if (-not (Test-Path $listFile)) { [IO.File]::WriteAllLines($listFile, @('# 一行一檔：代號 名稱（名稱可不填）。上市、上櫃都可以。', '2330 台積電', '0050 元大台灣50', '00406A 中信台灣收益成長'), $enc) }
while ($true) {
  $lines = @([IO.File]::ReadAllLines($listFile, [Text.Encoding]::UTF8))
  Write-Host ''
  Write-Host '目前的自選股票：'
  foreach ($l in $lines) { if ($l.Trim() -ne '' -and -not $l.Trim().StartsWith('#')) { Write-Host "  $l" } }
  Write-Host ''
  Write-Host '輸入股票代號後按 Enter（例如 2317）。'
  Write-Host '要移除就在前面加減號（例如 -2317）。直接按 Enter 結束並開始更新資料。'
  $code = (Read-Host '代號').Trim().ToUpper()
  if ($code -eq '') { break }
  if ($code.StartsWith('-')) {
    $c = $code.Substring(1)
    $lines = $lines | Where-Object { -not (($_.Trim() -split '\s+')[0].ToUpper() -eq $c) }
    [IO.File]::WriteAllLines($listFile, [string[]]$lines, $enc)
    Write-Host "已移除 $c"
    continue
  }
  if ($code -notmatch '^[0-9A-Z.]+$') { Write-Host '代號格式不對，請只輸入數字或英文（例如 2317、00878）。'; continue }
  $exists = $lines | Where-Object { ($_.Trim() -split '\s+')[0].ToUpper() -eq $code }
  if ($exists) { Write-Host "$code 已經在清單裡了"; continue }
  $name = (Read-Host '名稱（可不填，直接按 Enter 會自動抓）').Trim()
  $lines += ("$code $name").Trim()
  [IO.File]::WriteAllLines($listFile, [string[]]$lines, $enc)
  Write-Host "已加入 $code"
}
Write-Host ''
Write-Host '開始更新資料...'
& (Join-Path $PSScriptRoot 'update.ps1')
