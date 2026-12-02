# 光 · 看图识词 —— 本地找图服务
# 在 127.0.0.1:8787 开一个小服务，替网页去百度 / 搜狗 / 必应 图片搜索，并把结果和图片转给网页。
# 原因：网页是 file:// 打开的，浏览器不允许它跨站直接读这些站点，需要一个本机中转。

param([int]$Port = 8787)

$ErrorActionPreference = 'Continue'
try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch { }
$UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'

$script:CC_BAIDU = New-Object System.Net.CookieContainer
$script:CC_SOGOU = New-Object System.Net.CookieContainer
$script:CC_BING = New-Object System.Net.CookieContainer

function HttpGet($url, $referer, $accept, $cc, $timeoutMs = 20000, $tries = 3) {
  $last = $null
  for ($try = 0; $try -lt [Math]::Max(1, $tries); $try++) {
    try {
      $r = [Net.HttpWebRequest]::Create($url)
      $r.UserAgent = $UA
      if ($referer) { $r.Referer = $referer }
      $r.Accept = $accept
      $r.CookieContainer = $cc
      $r.Timeout = $timeoutMs
      $r.AutomaticDecompression = [Net.DecompressionMethods]::GZip -bor [Net.DecompressionMethods]::Deflate
      $resp = $r.GetResponse()
      try {
        $ms = New-Object System.IO.MemoryStream
        $resp.GetResponseStream().CopyTo($ms)
        $ctype = ''
        try { $ctype = [string]$resp.ContentType } catch { }
        return @{ bytes = $ms.ToArray(); ctype = $ctype }
      } finally {
        $resp.Close()
      }
    } catch {
      $last = $_
      Start-Sleep -Milliseconds (300 * ($try + 1))
    }
  }
  throw $last
}

function Log($m) { try { Add-Content -LiteralPath ($PSScriptRoot + '\find-image.log') -Value ((Get-Date).ToString('HH:mm:ss') + ' ' + $m) -Encoding UTF8 } catch { } }

function Write-Bytes($res, $bytes, $ctype, $code) {
  $res.StatusCode = $code
  $res.ContentType = $ctype
  $res.ContentLength64 = $bytes.Length
  $res.OutputStream.Write($bytes, 0, $bytes.Length)
  $res.OutputStream.Close()
}

function Write-Json($res, $text, $code) {
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($text)
  Write-Bytes $res $bytes 'application/json; charset=utf-8' $code
}

function Clean($s) {
  if ([string]::IsNullOrEmpty($s)) { return '' }
  $s = [regex]::Replace($s, '\\u([0-9a-fA-F]{4})', {
      param($m)
      [string][char]([Convert]::ToInt32($m.Groups[1].Value, 16))
    })
  $s = $s -replace '\\/', '/'
  $s = $s -replace '\\\\', '\'
  $s = $s -replace '\\"', '"'
  $s = $s -replace '&quot;', '"'
  $s = $s -replace '&amp;', '&'
  return $s
}

# ---------------- 百度 ----------------
function WarmUpBaidu($enc) {
  try {
    $null = HttpGet ('https://image.baidu.com/search/index?tn=baiduimage&word=' + $enc) 'https://image.baidu.com/' 'text/html,*/*' $script:CC_BAIDU
  } catch { }
}

function Search-Baidu($q, $pn) {
  $enc = [uri]::EscapeDataString($q)
  $refUrl = 'https://image.baidu.com/search/index?tn=baiduimage&word=' + $enc
  if ($script:CC_BAIDU.Count -eq 0) { WarmUpBaidu $enc }

  $apiUrl = 'https://image.baidu.com/search/acjson?tn=resultjson_com&ipn=rj&ct=201326592&fp=result&queryWord=' + $enc + '&cl=2&lm=-1&ie=utf-8&oe=utf-8&st=-1&word=' + $enc + '&pn=' + $pn + '&rn=30&gsm=1e'

  $resp = $null
  try { $resp = HttpGet $apiUrl $refUrl 'text/plain, */*; q=0.01' $script:CC_BAIDU } catch { Log ('baidu err: ' + $_.Exception.Message) }

  $html = ''
  if ($resp -and $resp.bytes.Length -gt 2000) { $html = [System.Text.Encoding]::UTF8.GetString($resp.bytes) }

  # 结果异常（被限流/要求验证）时，换一份 Cookie 再试一次
  if ($html.Length -lt 2000 -or $html -notmatch '"middleURL":"http') {
    $script:CC_BAIDU = New-Object System.Net.CookieContainer
    WarmUpBaidu $enc
    try { $resp = HttpGet $apiUrl $refUrl 'text/plain, */*; q=0.01' $script:CC_BAIDU } catch { }
    if ($resp) { $html = [System.Text.Encoding]::UTF8.GetString($resp.bytes) }
  }

  # 按 "middleURL": 切分，每个片段的上一个片段末尾带 thumbURL，这段开头带 middleURL
  $chunks = [regex]::Split($html, '"middleURL":')
  $items = @()
  $seen = @{}
  for ($i = 1; $i -lt $chunks.Count; $i++) {
    $mid = [regex]::Match($chunks[$i], '^\s*"((?:[^"\\]|\\.)*)"').Groups[1].Value
    if ($mid -notmatch '^https?://') { continue }
    $prev = $chunks[$i - 1]
    $tm = [regex]::Matches($prev, '"thumbURL":"((?:[^"\\]|\\.)*)"')
    $thumb = ''
    if ($tm.Count -gt 0) { $thumb = $tm[$tm.Count - 1].Groups[1].Value }
    if ($thumb -notmatch '^https?://') { $thumb = $mid }
    if ($seen.ContainsKey($mid)) { continue }
    $seen[$mid] = 1
    $h = [regex]::Match($chunks[$i], '"fromURLHost":"((?:[^"\\]|\\.)*)"').Groups[1].Value
    $ti = [regex]::Match($chunks[$i], '"fromPageTitleEnc":"((?:[^"\\]|\\.)*)"').Groups[1].Value
    $items += New-Object psobject -Property @{
      t = (Clean $thumb)
      m = (Clean $mid)
      src = (Clean $h)
      title = (Clean $ti)
    }
  }
  return $items
}

# ---------------- 搜狗 ----------------
function Search-Sogou($q, $start) {
  $enc = [uri]::EscapeDataString($q)
  $url = 'https://pic.sogou.com/pics?query=' + $enc
  if ($start -gt 0) { $url += '&start=' + $start }

  $html = ''
  try {
    $r = HttpGet $url 'https://pic.sogou.com/' 'text/html,application/xhtml+xml,*/*' $script:CC_SOGOU
    $html = [System.Text.Encoding]::UTF8.GetString($r.bytes)
  } catch { Log ('sogou err: ' + $_.Exception.Message) }

  if ($html.Length -lt 3000) {
    $script:CC_SOGOU = New-Object System.Net.CookieContainer
    try {
      $r = HttpGet $url 'https://pic.sogou.com/' 'text/html,application/xhtml+xml,*/*' $script:CC_SOGOU
      $html = [System.Text.Encoding]::UTF8.GetString($r.bytes)
    } catch { }
  }
  if (-not $html) { return @() }

  # 页面里内嵌 __INITIAL_STATE__，每张图是一段 {"title":..,"oriPicUrl":..,"thumbUrl":..}
  $re = '\{[^{}]*?"title":"(?<t>(?:[^"\\]|\\.)*)"[^{}]*?"oriPicUrl":"(?<p>(?:[^"\\]|\\.)*)"[^{}]*?"thumbUrl":"(?<th>(?:[^"\\]|\\.)*)"'
  $items = @()
  $seen = @{}
  foreach ($m in [regex]::Matches($html, $re)) {
    $ori = Clean $m.Groups['p'].Value
    $th = Clean $m.Groups['th'].Value
    if ($ori -notmatch '^https?://') { continue }
    if ($seen.ContainsKey($ori)) { continue }
    $seen[$ori] = 1
    $items += New-Object psobject -Property @{
      t = $th
      m = $ori
      src = '搜狗图片'
      title = (Clean $m.Groups['t'].Value)
    }
  }
  return $items
}

# ---------------- 必应 ----------------
function Search-Bing($q, $first) {
  $enc = [uri]::EscapeDataString($q)
  $n = $first + 1
  $url = 'https://www.bing.com/images/search?q=' + $enc + '&form=HDRSC2&first=' + $n

  $html = ''
  try {
    $r = HttpGet $url 'https://www.bing.com/' 'text/html,application/xhtml+xml,*/*' $script:CC_BING
    $html = [System.Text.Encoding]::UTF8.GetString($r.bytes)
  } catch { Log ('bing err: ' + $_.Exception.Message) }

  if ($html.Length -lt 3000) {
    $script:CC_BING = New-Object System.Net.CookieContainer
    try {
      $r = HttpGet $url 'https://www.bing.com/' 'text/html,application/xhtml+xml,*/*' $script:CC_BING
      $html = [System.Text.Encoding]::UTF8.GetString($r.bytes)
    } catch { }
  }
  if (-not $html) { return @() }

  # 每条结果是一个 <a class="iusc" ... m="{&quot;murl&quot;:..,&quot;turl&quot;:..,&quot;t&quot;:..}">
  $items = @()
  $seen = @{}
  foreach ($m in [regex]::Matches($html, 'm="({&quot;.*?})"')) {
    $raw = Clean $m.Groups[1].Value
    $o = $null
    try { $o = $raw | ConvertFrom-Json } catch { continue }
    if (-not $o -or -not $o.murl) { continue }
    $img = [string]$o.murl
    if ($img -notmatch '^https?://') { continue }
    if ($seen.ContainsKey($img)) { continue }
    $seen[$img] = 1
    $th = [string]$o.turl
    if ($th -notmatch '^https?://') { $th = $img }
    $pg = [string]$o.purl
    $host_ = ''
    try { $host_ = ([uri]$pg).Host } catch { }
    $items += New-Object psobject -Property @{
      t = $th
      m = $img
      src = $host_
      title = ([string]$o.t)
    }
  }
  return $items
}

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://127.0.0.1:$Port/")
try {
  $listener.Start()
} catch {
  Write-Host ""
  Write-Host "  端口 $Port 启动失败（可能服务已经在运行了）。"
  Write-Host "  错误：$($_.Exception.Message)"
  Write-Host ""
  Read-Host "按回车关闭"
  exit 1
}

Write-Host ""
Write-Host "  光 · 看图识词  本地找图服务已启动"
Write-Host "  地址：http://127.0.0.1:$Port"
Write-Host "  回到网页，点卡片左上角 ✎ → 百度找图 / 搜狗搜图 / Bing 搜图。关掉这个窗口即停止。"
Write-Host ""

while ($listener.IsListening) {
  $ctx = $null
  try { $ctx = $listener.GetContext() } catch { break }
  if ($null -eq $ctx) { continue }

  $req = $ctx.Request
  $res = $ctx.Response
  try {
    $res.Headers.Set('Access-Control-Allow-Origin', '*')
    $res.Headers.Set('Access-Control-Allow-Methods', 'GET, OPTIONS')
    $res.Headers.Set('Access-Control-Allow-Headers', '*')
    $res.Headers.Set('Access-Control-Allow-Private-Network', 'true')
    $res.Headers.Set('Cache-Control', 'no-store')

    $path = $req.Url.AbsolutePath
    $qs = $req.QueryString

    if ($req.HttpMethod -eq 'OPTIONS') {
      $res.StatusCode = 204
      $res.OutputStream.Close()
      continue
    }

    if ($path -eq '/ping') {
      Write-Json $res '{"ok":true,"name":"guang-find-image","v":2}' 200
      continue
    }

    if ($path -eq '/search') {
      $q = $qs['w']
      if ([string]::IsNullOrWhiteSpace($q)) { Write-Json $res '{"ok":false,"error":"missing w"}' 400; continue }
      $pn = $qs['pn']; if ([string]::IsNullOrWhiteSpace($pn)) { $pn = '0' }
      $pnInt = 0; [void][int]::TryParse($pn, [ref]$pnInt)
      $src = $qs['src']; if ([string]::IsNullOrWhiteSpace($src)) { $src = 'baidu' }

      $items = @()
      switch ($src) {
        'sogou' { $items = Search-Sogou $q $pnInt }
        'bing' { $items = Search-Bing $q $pnInt }
        default { $items = Search-Baidu $q $pnInt; $src = 'baidu' }
      }

      $json = ConvertTo-Json -InputObject @{ ok = $true; src = $src; q = $q; count = $items.Count; items = $items } -Depth 4
      Write-Json $res $json 200
      Write-Host ("  " + $src + "：" + $q + "  ->  " + $(if ($items -is [array]) { $items.Count } else { 0 }) + " 张")
      continue
    }

    if ($path -eq '/img') {
      $u = $qs['u']
      if ($u -notmatch '^https?://') { Write-Json $res '{"ok":false,"error":"bad url"}' 400; continue }
      $resp = HttpGet $u '' 'image/*,*/*' $script:CC_BAIDU 8000 1
      $ctype = $resp.ctype
      if ([string]::IsNullOrWhiteSpace($ctype) -or $ctype -notmatch 'image') { $ctype = 'image/jpeg' }
      Write-Bytes $res $resp.bytes $ctype 200
      continue
    }

    Write-Json $res '{"ok":false,"error":"not found"}' 404
  } catch {
    try {
      $msg = $_.Exception.Message -replace '"', "'"
      Write-Json $res ('{"ok":false,"error":"' + $msg + '"}') 500
    } catch { }
    Write-Host ("  出错：" + $_.Exception.Message)
  }
}

$listener.Stop()
