#!/usr/bin/env bash
# Atualiza o servidor de jogo na VPS (Eletrichost) para o `main` e o reinicia.
#
# Roda NA VPS. O workflow .github/workflows/deploy-vps.yml o envia por SSH a cada push no
# `main` (ele não precisa existir na VPS antes), mas também pode ser rodado à mão:
#   VPS_PATH=/opt/OTCSim bash scripts/vps-deploy.sh
#
# Variáveis (todas opcionais):
#   VPS_PATH         pasta do checkout do OTCSim na VPS (se vazio, procura sozinho)
#   VPS_BRANCH       branch a publicar (padrão: main)
#   VPS_RESTART_CMD  comando de reinício; se vazio, o script detecta docker compose, pm2 ou systemd
#   VPS_PM2_NAME     nome do processo no pm2 (padrão: reinicia todos)
#   VPS_SERVICE      unidade do systemd (padrão: procura uma com "otcsim", "dsim" ou "game")
#   VPS_HEALTH_URL   URL de saúde (padrão: http://127.0.0.1:${PORT:-8787}/health)
set -euo pipefail

BRANCH="${VPS_BRANCH:-main}"

# Sem VPS_PATH, procura o checkout: uma pasta com server/roomWorker.ts e .git.
if [ -z "${VPS_PATH:-}" ]; then
  for root in /root /home /opt /srv /var/www /app; do
    [ -d "$root" ] || continue
    hit=$(find "$root" -maxdepth 4 -path '*/node_modules' -prune -o \
      -path '*/server/roomWorker.ts' -print 2>/dev/null | head -1 || true)
    if [ -n "$hit" ] && [ -d "$(dirname "$(dirname "$hit")")/.git" ]; then
      VPS_PATH=$(dirname "$(dirname "$hit")")
      break
    fi
  done
  if [ -z "${VPS_PATH:-}" ]; then
    echo "ERRO: não achei a pasta do OTCSim na VPS. Defina o secret VPS_PATH." >&2
    exit 1
  fi
  echo "==> pasta encontrada: $VPS_PATH"
fi

cd "$VPS_PATH"
if ! git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "ERRO: $VPS_PATH não é um checkout git do OTCSim." >&2
  exit 1
fi

echo "==> atualizando $VPS_PATH para origin/$BRANCH"
before=$(git rev-parse HEAD)
git fetch --quiet origin "$BRANCH"
git checkout --quiet "$BRANCH"
# --ff-only: nunca apaga mudanças feitas direto na VPS; se houver, o deploy para e avisa.
git merge --ff-only "origin/$BRANCH"
after=$(git rev-parse HEAD)
echo "    $before -> $after"

restart() {
  if [ -n "${VPS_RESTART_CMD:-}" ]; then
    echo "==> reiniciando com VPS_RESTART_CMD"
    bash -c "$VPS_RESTART_CMD"
    return
  fi

  if command -v docker >/dev/null 2>&1 && ls docker-compose.y*ml compose.y*ml >/dev/null 2>&1; then
    echo "==> docker compose: reconstruindo e subindo"
    docker compose up -d --build
    return
  fi

  if command -v pm2 >/dev/null 2>&1 && pm2 jlist 2>/dev/null | grep -q '"name"'; then
    echo "==> pm2: instalando dependências e reiniciando"
    npm ci --no-audit --no-fund
    if grep -q dist-server <(pm2 jlist 2>/dev/null); then npm run server:build; fi
    pm2 restart "${VPS_PM2_NAME:-all}" --update-env
    pm2 save >/dev/null 2>&1 || true
    return
  fi

  if command -v systemctl >/dev/null 2>&1; then
    svc="${VPS_SERVICE:-}"
    if [ -z "$svc" ]; then
      svc=$(systemctl list-units --type=service --all --no-legend 2>/dev/null \
        | awk '{print $1}' | grep -Ei 'otcsim|dsim|game' | head -1 || true)
    fi
    if [ -n "$svc" ]; then
      echo "==> systemd: instalando dependências e reiniciando $svc"
      npm ci --no-audit --no-fund
      if systemctl cat "$svc" 2>/dev/null | grep -q dist-server; then npm run server:build; fi
      sudo -n systemctl restart "$svc" 2>/dev/null || systemctl restart "$svc"
      return
    fi
  fi

  echo "ERRO: não sei como o servidor roda aqui. Defina VPS_RESTART_CMD (secret do GitHub)." >&2
  exit 1
}

restart

url="${VPS_HEALTH_URL:-http://127.0.0.1:${PORT:-8787}/health}"
echo "==> conferindo $url"
for i in $(seq 1 30); do
  if curl -fsS -o /dev/null "$url"; then
    echo "OK: servidor no ar em $after"
    exit 0
  fi
  sleep 2
done
echo "ERRO: $url não respondeu em 60 s depois do reinício." >&2
exit 1
