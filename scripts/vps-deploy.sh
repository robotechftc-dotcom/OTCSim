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

  # Último recurso: o processo do servidor rodando solto (nohup, screen, tmux, à mão).
  # Guarda o comando, a pasta e as variáveis de ambiente dele, encerra e sobe de novo igual.
  pid=""
  for p in $(pgrep -f 'server/index\.ts|dist-server/index\.js|server:start|server:prod' 2>/dev/null); do
    [ "$p" = "$$" ] && continue
    cmd=$(tr '\0' ' ' < /proc/$p/cmdline 2>/dev/null || true)
    case "$cmd" in *bash\ -s*|*vps-deploy*|*pgrep*) continue ;; esac
    case "$cmd" in *node*|*tsx*|*npm*) pid=$p; break ;; esac
  done
  if [ -n "$pid" ]; then
    # Sobe até o processo raiz da árvore do servidor (npm -> sh -> node), sem passar do shell/login.
    while :; do
      pp=$(ps -o ppid= -p "$pid" 2>/dev/null | tr -d ' ')
      { [ -z "$pp" ] || [ "$pp" -le 1 ]; } && break
      pcmd=$(tr '\0' ' ' < /proc/$pp/cmdline 2>/dev/null || true)
      case "$pcmd" in *node*|*tsx*|*npm*) pid=$pp ;; *) break ;; esac
    done
    cwd=$(readlink /proc/$pid/cwd)
    mapfile -d '' envv < /proc/$pid/environ
    # O npm reescreve a própria linha de comando, então não dá para repeti-la; relança pelo tipo.
    alltree=$(for q in $pid $(pgrep -P "$pid") $(for c in $(pgrep -P "$pid"); do pgrep -P "$c"; done); do
      tr '\0' ' ' < /proc/$q/cmdline 2>/dev/null; echo; done)
    echo "==> processo do servidor: pid $pid em $cwd"
    npm ci --no-audit --no-fund
    if printf '%s' "$alltree" | grep -q 'dist-server\|server:prod'; then
      npm run server:build
      argv=(node dist-server/index.js)
    else
      argv=(npx tsx server/index.ts)
    fi
    echo "    relançando: ${argv[*]}"
    # Encerra a árvore inteira (npm -> sh -> node): matar só o npm deixa o node segurando a porta.
    tree() { echo "$1"; for c in $(pgrep -P "$1" 2>/dev/null); do tree "$c"; done; }
    pids=$(tree "$pid")
    kill $pids 2>/dev/null || true
    for i in $(seq 1 20); do
      alive=""; for q in $pids; do kill -0 "$q" 2>/dev/null && alive=1; done
      [ -z "$alive" ] && break; sleep 0.5
    done
    kill -9 $pids 2>/dev/null || true
    log="$VPS_PATH/server.log"
    # exec + todas as saídas redirecionadas: nada fica segurando a conexão SSH aberta.
    ( cd "$cwd" && exec setsid env -i "${envv[@]}" nohup "${argv[@]}" ) >>"$log" 2>&1 < /dev/null &
    disown
    echo "    reiniciado; saída em $log"
    return
  fi

  echo "ERRO: não sei como o servidor roda aqui. Defina VPS_RESTART_CMD (secret do GitHub)." >&2
  echo "---- diagnóstico ----" >&2
  ps -eo pid,ppid,user,cmd 2>/dev/null | grep -Ei 'node|tsx|npm|docker|pm2' | grep -v grep >&2 || true
  command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}} {{.Image}} {{.Status}}' >&2 || true
  ls -la "$VPS_PATH" >&2 || true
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
