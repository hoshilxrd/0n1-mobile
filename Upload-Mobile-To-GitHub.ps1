param(
    [Parameter(Mandatory)][string]$Repo,   # e.g. hoshilxrd/0n1-mobile
    [Parameter(Mandatory)][string]$Token   # GitHub PAT with Contents: Read & write on 0n1-mobile
)

$ErrorActionPreference = 'Stop'
$mobRoot = $PSScriptRoot
$cleanRepo = ($Repo -replace '^https?://github\.com/', '').Trim('/').Replace('.git', '')

$headers = @{
    Authorization = "Bearer $Token"
    Accept        = 'application/vnd.github+json'
    'User-Agent'  = '0N1Hub-MobileDeploy/1.0'
}

$files = @(
    'index.html',
    'styles.css',
    'app.js',
    'manifest.webmanifest',
    'sw.js',
    'fonts/inter-cyrillic.woff2',
    'fonts/inter-latin.woff2',
    'icons/icon-180.png',
    'icons/icon-512.png'
)

foreach ($rel in $files) {
    $full = Join-Path $mobRoot ($rel -replace '/', '\')
    if (-not (Test-Path $full)) {
        Write-Warning "Пропущен (не найден): $rel"
        continue
    }

    $url = "https://api.github.com/repos/$cleanRepo/contents/$rel"
    $sha = $null
    try {
        $existing = Invoke-RestMethod -Method Get -Uri $url -Headers $headers -ErrorAction Stop
        $sha = $existing.sha
    } catch { }

    $bytes = [IO.File]::ReadAllBytes($full)
    $b64 = [Convert]::ToBase64String($bytes)
    $bodyObj = @{
        message = "Deploy 0N1 Mobile: $rel"
        content = $b64
    }
    if ($sha) { $bodyObj.sha = $sha }

    $json = $bodyObj | ConvertTo-Json -Compress
    Invoke-RestMethod -Method Put -Uri $url -Headers $headers -Body $json -ContentType 'application/json' | Out-Null
    Write-Host "OK: $rel ($([math]::Round($bytes.Length / 1KB, 1)) KB)" -ForegroundColor Green
}

$owner = ($cleanRepo -split '/')[0].ToLowerInvariant()
$repoName = ($cleanRepo -split '/')[1]
Write-Host ''
Write-Host "Все файлы залиты в $cleanRepo!" -ForegroundColor Cyan
Write-Host "Теперь включи Settings -> Pages -> Branch: main -> Save." -ForegroundColor Gray
Write-Host "Адрес для iPhone 16: https://$owner.github.io/$repoName/" -ForegroundColor White
