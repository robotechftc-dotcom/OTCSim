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
#   VPS_SIM_WORKERS  threads de salas: auto (padrão), 0 = desliga, ou um número (só com docker run)
#   VPS_MAX_ROOMS    limite de salas (padrão: 10, para 2 núcleos; tabela em docs/capacity.md). Só com
#                    docker run. Torneio e ranqueada entram mesmo com o limite cheio.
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

# A imagem é construída da PASTA, não do commit: arquivo mudado à mão aqui vai para produção.
# Só avisa, para um resto antigo na VPS não travar o deploy.
dirty=$(git status --porcelain -- server src package.json package-lock.json tsconfig.server.json Dockerfile .dockerignore)
if [ -n "$dirty" ]; then
  echo "::warning::A VPS tem arquivos fora do commit $after, e eles entram na imagem:"
  printf '%s\n' "$dirty"
fi

# ---------------------------------------------------------------- Docker
# O contêiner do servidor: o que roda dist-server/index.js ou server/index.ts.
find_container() {
  local id
  for id in $(docker ps -q); do
    if docker top "$id" 2>/dev/null | grep -q 'dist-server/index\.js\|server/index\.ts'; then
      echo "$id"; return
    fi
  done
}

# Porta do host que leva à porta interna do servidor, para a checagem de /health.
host_port() {
  docker inspect -f '{{range $p, $b := .HostConfig.PortBindings}}{{range $b}}{{.HostPort}}{{"\n"}}{{end}}{{end}}' "$1" \
    | grep -m1 . || true
}

wait_health() {
  local url=$1 i
  for i in $(seq 1 30); do
    curl -fsS -o /dev/null "$url" && return 0
    sleep 2
  done
  return 1
}

restart_docker() {
  local id=$1 dir proj files svc
  dir=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' "$id")
  if [ -n "$dir" ]; then
    proj=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$id")
    files=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.config_files"}}' "$id")
    svc=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.service"}}' "$id")
    echo "==> docker compose (projeto $proj, serviço $svc em $dir): reconstruindo e subindo"
    local fargs=() f
    IFS=',' read -ra fl <<< "$files"
    for f in "${fl[@]}"; do fargs+=(-f "$f"); done
    (cd "$dir" && docker compose -p "$proj" "${fargs[@]}" up -d --build "$svc")
    hp=$(host_port "$(docker compose -p "$proj" "${fargs[@]}" ps -q "$svc" 2>/dev/null | head -1)")
    [ -z "${VPS_HEALTH_URL:-}" ] && [ -n "$hp" ] && VPS_HEALTH_URL="http://127.0.0.1:$hp/health"
    return 0
  fi

  # Contêiner criado com `docker run`: reconstrói a imagem a partir do checkout e recria o
  # contêiner com o mesmo nome, variáveis, portas, volumes, rede e política de reinício.
  local name img
  name=$(docker inspect -f '{{.Name}}' "$id" | sed 's#^/##')
  img=$(docker inspect -f '{{.Config.Image}}' "$id")
  echo "==> docker: contêiner $name (imagem $img); reconstruindo a imagem a partir de $VPS_PATH"
  docker build -t "$img" "$VPS_PATH"

  # As variáveis (DATABASE_URL e outros segredos) vão por arquivo 0600, não por "-e": argumento
  # de processo aparece no "ps" de qualquer usuário da máquina.
  local args=(-d --name "$name") line
  ENV_FILE=$(umask 077; mktemp)
  trap 'rm -f "$ENV_FILE"' EXIT
  while IFS= read -r line; do
    [ -z "$line" ] && continue
    # Estas vêm do deploy, não do contêiner antigo: copiado, um valor velho nunca mais mudaria.
    case "$line" in SIM_WORKERS=*|MAX_ROOMS=*) continue ;; esac
    if [[ "$line" =~ ^[A-Za-z_][A-Za-z0-9_.-]*= ]]; then
      printf '%s\n' "$line" >> "$ENV_FILE"
    else
      echo "AVISO: uma variável do contêiner tem mais de uma linha; só a primeira foi mantida." >&2
    fi
  done < <(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$id")
  printf 'SIM_WORKERS=%s\nMAX_ROOMS=%s\n' "${VPS_SIM_WORKERS:-auto}" "${VPS_MAX_ROOMS:-10}" >> "$ENV_FILE"
  args+=(--env-file "$ENV_FILE")
  while IFS= read -r line; do
    [ -z "$line" ] && continue
    args+=(-p "${line#:}")
  done < <(docker inspect -f '{{range $p, $b := .HostConfig.PortBindings}}{{range $b}}{{.HostIp}}:{{.HostPort}}:{{$p}}{{"\n"}}{{end}}{{end}}' "$id")
  while IFS=' ' read -r typ src dst vname; do
    case "$typ" in
      bind) args+=(-v "$src:$dst") ;;
      volume) args+=(-v "$vname:$dst") ;;
    esac
  done < <(docker inspect -f '{{range .Mounts}}{{.Type}} {{.Source}} {{.Destination}} {{.Name}}{{"\n"}}{{end}}' "$id")
  local rp rc net
  rp=$(docker inspect -f '{{.HostConfig.RestartPolicy.Name}}' "$id")
  rc=$(docker inspect -f '{{.HostConfig.RestartPolicy.MaximumRetryCount}}' "$id")
  case "$rp" in
    ''|no) ;;
    on-failure) args+=(--restart "on-failure:${rc:-0}") ;;
    *) args+=(--restart "$rp") ;;
  esac
  net=$(docker inspect -f '{{.HostConfig.NetworkMode}}' "$id")
  case "$net" in ''|default|bridge) ;; *) args+=(--network "$net") ;; esac

  local hp url
  hp=$(host_port "$id")
  if [ "$net" = host ]; then
    hp=$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$id" | sed -n 's/^PORT=//p' | head -1)
  fi
  url="${VPS_HEALTH_URL:-http://127.0.0.1:${hp:-8080}/health}"
  VPS_HEALTH_URL=$url

  # Troca segura: o antigo é parado e guardado; se o novo não responder, ele volta.
  local old="${name}-anterior"
  docker rm -f "$old" >/dev/null 2>&1 || true
  docker rename "$id" "$old"
  docker stop "$old" >/dev/null
  if docker run "${args[@]}" "$img" >/dev/null && wait_health "$url"; then
    docker rm "$old" >/dev/null
    docker image prune -f >/dev/null 2>&1 || true
    echo "    contêiner $name recriado"
    # Quantos núcleos e threads de salas ficaram de fato (com 1 núcleo, auto = nenhuma).
    docker logs "$name" 2>&1 | grep -E 'room worker thread|room cap:' || true
  else
    echo "ERRO: o contêiner novo não subiu; voltando ao anterior." >&2
    docker logs --tail 40 "$name" >&2 2>&1 || true
    docker rm -f "$name" >/dev/null 2>&1 || true
    docker rename "$old" "$name"
    docker start "$name" >/dev/null
    exit 1
  fi
}

restart() {
  if [ -n "${VPS_RESTART_CMD:-}" ]; then
    echo "==> reiniciando com VPS_RESTART_CMD"
    bash -c "$VPS_RESTART_CMD"
    return
  fi

  if command -v docker >/dev/null 2>&1 && docker ps >/dev/null 2>&1; then
    cid=$(find_container)
    if [ -n "$cid" ]; then
      restart_docker "$cid"
      return
    fi
    if ls docker-compose.y*ml compose.y*ml >/dev/null 2>&1; then
      echo "==> docker compose: reconstruindo e subindo"
      docker compose up -d --build
      return
    fi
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
  if [ -n "$pid" ] && command -v npm >/dev/null 2>&1; then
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
if wait_health "$url"; then
  echo "OK: servidor no ar em $after"
  exit 0
fi
echo "ERRO: $url não respondeu em 60 s depois do reinício." >&2
exit 1
