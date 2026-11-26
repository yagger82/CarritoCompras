# ══════════════════════════════════════════════════════════
#  Librería San Antonio — Arranque rápido
#  Ejecutar con: .\iniciar.ps1
# ══════════════════════════════════════════════════════════

Write-Host ""
Write-Host "  Iniciando servidor San Antonio..." -ForegroundColor Cyan

$ruta = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $ruta

node backend/server.js
