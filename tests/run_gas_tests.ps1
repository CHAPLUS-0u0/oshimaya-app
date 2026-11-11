# GAS（gas_agent_complete.js）の自動テスト
# Googleに繋がず、スプレッドシート・通信・メール等を偽物に差し替えて、画面なしのEdgeで動かす。
# 使い方：  powershell -NoProfile -ExecutionPolicy Bypass -File tests\run_gas_tests.ps1
$ErrorActionPreference = "Stop"
$enc = New-Object System.Text.UTF8Encoding($false)
$root = Split-Path -Parent $PSScriptRoot
$work = Join-Path $env:TEMP ("oshimaya_gas_test_" + [guid]::NewGuid().ToString("N").Substring(0, 8))
New-Item -ItemType Directory -Path $work | Out-Null

$edge = @("C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe", "C:\Program Files\Microsoft\Edge\Application\msedge.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $edge) { throw "Microsoft Edge が見つかりません" }

$gas = ([System.Uri](Join-Path $root "gas_agent_complete.js")).AbsoluteUri
$tst = ([System.Uri](Join-Path $PSScriptRoot "gas_test.js")).AbsoluteUri
$html = Join-Path $work "t.html"
[IO.File]::WriteAllText($html, "<!doctype html><meta charset=utf-8><body><script src=`"$gas`"></script><script src=`"$tst`"></script></body>", $enc)

$out = Join-Path $work "out.txt"
$p = Start-Process -FilePath $edge -ArgumentList @("--headless=new", "--disable-gpu", "--no-first-run", "--allow-file-access-from-files",
  "--user-data-dir=`"$(Join-Path $work 'profile')`"", "--virtual-time-budget=15000", "--dump-dom", ([System.Uri]$html).AbsoluteUri) `
  -RedirectStandardOutput $out -RedirectStandardError (Join-Path $work "err.txt") -PassThru -WindowStyle Hidden
$p | Wait-Process -Timeout 120 -ErrorAction SilentlyContinue
if (-not $p.HasExited) { Stop-Process -Id $p.Id -Force }
Start-Sleep -Seconds 2

$dom = [IO.File]::ReadAllText($out, $enc)
$m = [regex]::Match($dom, '<pre id="OUT">@@(.*?)@@</pre>', 'Singleline')
if (-not $m.Success) { Write-Host "テスト結果を取得できませんでした（JSの構文エラーの可能性）"; exit 2 }
$res = [System.Net.WebUtility]::HtmlDecode($m.Groups[1].Value) | ConvertFrom-Json
$fail = @($res | Where-Object { -not $_.pass })
Write-Host ("合計 {0} 件 / 合格 {1} 件 / 失敗 {2} 件" -f $res.Count, ($res.Count - $fail.Count), $fail.Count)
$fail | ForEach-Object { Write-Host ("  失敗: " + $_.name + "  -> " + $_.detail) }
Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
if ($fail.Count -gt 0) { exit 1 }
