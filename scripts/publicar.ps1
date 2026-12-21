<#
.SYNOPSIS
  Publica a branch de fluidez (60 Hz cravado + 120 Hz) do OTC: confere, testa e envia ao GitHub,
  de onde a Vercel publica sozinha.

.DESCRIPTION
  A Vercel deste projeto (otcsim, time robo-tech5) esta ligada ao GitHub: cada push cria uma
  PREVIA e cada push na main publica em PRODUCAO (onlinetechchallenge.com.br). Por isso nao ha
  login da Vercel nem Vercel CLI: o login que importa e o do GitHub, que o Git pede sozinho
  (Git Credential Manager) no primeiro push.

  Modos:
    (padrao)    confere + testa + envia a branch  -> a Vercel cria uma PREVIA para voce testar
    -Producao   depois de testar a previa: leva a branch para a main (avanco rapido) -> PRODUCAO
    -Simular    mostra o que faria, sem enviar nada

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\publicar.ps1
  powershell -ExecutionPolicy Bypass -File .\scripts\publicar.ps1 -Producao
#>
[CmdletBinding()]
param(
  [switch]$Producao,
  [switch]$Simular,
  [switch]$PularTestes,
  [string]$Branch = 'publicar/fluidez-120hz'
)

$ErrorActionPreference = 'Stop'
$Repo      = 'robotechftc-dotcom/OTCSim'
$Dashboard = 'https://vercel.com/robo-tech5/otcsim'

function Titulo($t) { Write-Host ''; Write-Host "== $t" -ForegroundColor Cyan }
function Ok($t)     { Write-Host "  OK  $t" -ForegroundColor Green }
function Aviso($t)  { Write-Host "  !!  $t" -ForegroundColor Yellow }
function Falha($t)  { Write-Host ''; Write-Host "  ERRO  $t" -ForegroundColor Red; exit 1 }

# roda um programa e para no primeiro erro (o PowerShell 5.1 nao para sozinho em programa nativo)
function Exec([string]$exe, [string[]]$args_) {
  & $exe @args_
  if ($LASTEXITCODE -ne 0) { Falha "'$exe $($args_ -join ' ')' terminou com erro ($LASTEXITCODE)." }
}
function Saida([string]$exe, [string[]]$args_) {
  $o = & $exe @args_
  if ($LASTEXITCODE -ne 0) { Falha "'$exe $($args_ -join ' ')' terminou com erro ($LASTEXITCODE)." }
  return ($o | Out-String).Trim()
}

# ---------------------------------------------------------------- 1. onde esta o programa
Titulo '1. Localizando o programa'
foreach ($p in 'git', 'node', 'npm') {
  if (-not (Get-Command $p -ErrorAction SilentlyContinue)) { Falha "'$p' nao esta instalado ou nao esta no PATH." }
}

$candidatas = @()
if ($PSScriptRoot) { $candidatas += (Split-Path -Parent $PSScriptRoot) }
$candidatas += (Join-Path $env:USERPROFILE 'Documents\OTCSim-publicar')
$candidatas += (Join-Path $env:USERPROFILE 'Documents\OTCSim')
$base = $null
foreach ($c in $candidatas) {
  if ($c -and (Test-Path (Join-Path $c '.git')) -and (Test-Path (Join-Path $c 'package.json'))) { $base = $c; break }
}
if (-not $base) {
  $achada = Get-ChildItem (Join-Path $env:USERPROFILE 'Documents') -Directory -Filter 'OTCSim*' -ErrorAction SilentlyContinue |
    Where-Object { Test-Path (Join-Path $_.FullName '.git') } | Select-Object -First 1
  if ($achada) { $base = $achada.FullName }
}
if (-not $base) { Falha 'Nao achei a pasta do OTCSim. Rode o script de dentro da pasta do projeto.' }
Ok "Repositorio: $base"

# a branch de fluidez mora numa pasta propria (um worktree): ache onde ela esta
$pasta = $null
$atual = $null
foreach ($linha in (Saida 'git' @('-C', $base, 'worktree', 'list', '--porcelain')) -split "`n") {
  $l = $linha.Trim()
  if ($l -like 'worktree *') { $atual = $l.Substring(9) }
  elseif ($l -eq "branch refs/heads/$Branch") { $pasta = $atual }
}
if (-not $pasta) { Falha "A branch '$Branch' nao existe neste repositorio (nem em um worktree)." }
$pasta = (Resolve-Path $pasta).Path
Ok "Branch '$Branch' esta em: $pasta"
Set-Location $pasta

# ---------------------------------------------------------------- 2. conferencias
Titulo '2. Conferindo o estado'
$sujo = Saida 'git' @('status', '--porcelain')
if ($sujo) { Falha "Ha alteracoes sem commit nesta pasta:`n$sujo`nFaca commit ou descarte antes de publicar." }
Ok 'Nenhuma alteracao solta: so o que esta commitado vai subir.'

Exec 'git' @('fetch', 'origin')
$naMain = Saida 'git' @('rev-list', '--count', "HEAD..origin/main")
if ([int]$naMain -gt 0) {
  Falha "A main do GitHub tem $naMain commit(s) novo(s) que esta branch nao tem. Atualize antes: git merge origin/main (e rode este script de novo)."
}
$aFrente = Saida 'git' @('rev-list', '--count', "origin/main..HEAD")
Ok "A branch esta $aFrente commit(s) a frente da main (nenhum atras)."
Write-Host (Saida 'git' @('log', '--oneline', 'origin/main..HEAD'))

# ---------------------------------------------------------------- 3. verificacao
if ($PularTestes) { Aviso 'Testes pulados (-PularTestes).' }
else {
  Titulo '3. Verificando (build, servidor, testes)'
  if (-not (Test-Path (Join-Path $pasta 'node_modules'))) { Falha 'Falta a pasta node_modules aqui. Rode: npm ci' }
  Exec 'npm' @('run', 'build');        Ok 'build do cliente'
  Exec 'npm' @('run', 'server:check'); Ok 'tipos do servidor'
  Exec 'npm' @('run', 'docaudit');     Ok 'guias de documentacao'
  Exec 'node' @('scripts/smokeshard.mjs'); Ok 'testes compartilhados'
  Aviso 'Se a lane BIOBUZZ falhar no orcamento "step3d p95", feche servidores de teste e rode: npm run test:bb'
  Exec 'npm' @('run', 'test:bb');      Ok 'testes BIOBUZZ'
}

# ---------------------------------------------------------------- 4. publicar
if ($Producao) {
  Titulo '4. PRODUCAO: levar para a main'
  Aviso 'Isso publica em onlinetechchallenge.com.br e reinicia o servidor de jogo da VPS (push na main).'
  if ($Simular) { Aviso 'SIMULACAO: nao enviei nada. Comando que seria rodado: git push origin HEAD:main'; exit 0 }
  $r = Read-Host "Digite PUBLICAR para confirmar"
  if ($r -ne 'PUBLICAR') { Falha 'Cancelado: nada foi enviado.' }
  Exec 'git' @('push', 'origin', 'HEAD:main')
  Ok 'Enviado para a main. A Vercel esta publicando em producao.'
} else {
  Titulo '4. PREVIA: enviar a branch'
  if ($Simular) { Aviso "SIMULACAO: nao enviei nada. Comando que seria rodado: git push -u origin $Branch"; exit 0 }
  Exec 'git' @('push', '-u', 'origin', $Branch)
  Ok "Branch enviada. A Vercel esta criando a previa."
}

Titulo 'Acompanhar'
Write-Host "  Deploys da Vercel : $Dashboard"
Write-Host "  Commits no GitHub : https://github.com/$Repo/commits/$(if ($Producao) { 'main' } else { $Branch })"
if (-not $Producao) {
  Write-Host "  Link da previa    : aparece no commit mais novo da branch (marca 'Vercel') ou na lista de deploys acima."
  Write-Host "  Depois de testar  : rode de novo com -Producao"
}
