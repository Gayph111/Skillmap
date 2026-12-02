$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$nodeCommand = Get-Command node -ErrorAction Stop
$npmCliPath = Join-Path (Split-Path -Parent $nodeCommand.Source) 'node_modules\npm\bin\npm-cli.js'
if (-not (Test-Path -LiteralPath 'node_modules\next')) {
    & $nodeCommand.Source $npmCliPath ci
    if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed.' }
}
if (-not (Test-Path -LiteralPath '.env.local')) {
    $localConfig = Get-Content -LiteralPath '.env.example' -Raw
    $localConfig = $localConfig.Replace('COOKIE_SECURE=true','COOKIE_SECURE=false').Replace('RUN_MIGRATIONS=false','RUN_MIGRATIONS=true').Replace('AUTO_SEED=false','AUTO_SEED=true')
    Set-Content -LiteralPath '.env.local' -Value $localConfig -Encoding utf8
    Write-Host 'Добавьте AI_API_KEY и AI_MODEL в .env.local; для офлайн-режима задайте AI_PROVIDER=demo.'
}
& $nodeCommand.Source 'node_modules\next\dist\bin\next' dev --hostname 127.0.0.1 -p 3001
