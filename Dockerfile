# DECODE authoritative game server. Two stages:
#   1. build  — install ALL deps and esbuild-BUNDLE server/index.ts (+ the shared
#      src/sim it imports) into one plain-JS file.
#   2. runtime — install only prod deps and run the bundle with plain `node`.
#
# Why bundle instead of running `tsx server/index.ts` directly: tsx transpiles the
# whole TS tree with esbuild on EVERY cold boot (~7s on a fresh machine). With
# auto_start_machines, that boot happens on the first player's connection and made
# the platform health check flap before the process was ready. Pre-bundling moves
# that transpile to build time, so the runtime boot is a sub-second `node` start.

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.server.json ./
COPY server ./server
COPY src ./src
# --packages=external keeps node_modules deps (ws, pg, @dimforge/rapier2d-compat with
# its embedded WASM) as normal runtime imports; only our own code is bundled.
# TWO entries: the server, and the room worker it spawns when SIM_WORKERS is set
# (server/roomHost.ts looks for roomWorker.js beside index.js; without it, rooms stay
# in-process and the boot log says so).
RUN npx esbuild server/index.ts server/roomWorker.ts --bundle --platform=node --format=esm \
    --packages=external --outdir=dist-server

FROM node:22-alpine
WORKDIR /app
# runtime deps only (react, react-dom, ws, pg, rapier, tsx-not-needed) — small + fast
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY --from=build /app/dist-server ./dist-server
# migrate.ts resolves ./migrations relative to import.meta.url. In the bundle that
# is /app/dist-server/index.js, so the SQL files must sit next to it (they are NOT
# bundled — they're read at runtime with readdirSync). Without this, boot logs
# "migration failed ... ENOENT .../dist-server/migrations" and records stay disabled.
COPY server/db/migrations ./dist-server/migrations

# Fly/Cloud injects PORT; default 8080. GET /health returns 200.
ENV PORT=8080
# OTC: liga a apresentação de LAN (hospedar sala na aba e entrar por código, WebRTC).
# Só troca SDP entre navegadores; a partida roda na rede local. Ver docs/lan-webrtc.md.
ENV LAN_SIGNALLING=1
# Salas (as de torneio também) em uma thread por núcleo além do primeiro. '0' = todas no processo
# principal. A variável do contêiner/compose vence esta; na VPS quem manda é VPS_SIM_WORKERS
# (scripts/vps-deploy.sh).
ENV SIM_WORKERS=auto
# OTC: o vídeo da página inicial (server/homeVideo.ts) fica em disco, nesta pasta. VOLUME faz o
# Docker criar um volume para ela, que o scripts/vps-deploy.sh reaproveita ao recriar o
# contêiner (ele copia os volumes do antigo); sem isso, cada deploy apagaria o vídeo.
# Melhor ainda: um volume COM NOME (-v otcsim-media:/data/media), ver docs/deploy.md.
ENV MEDIA_DIR=/data/media
VOLUME ["/data/media"]
EXPOSE 8080

# The server writes nothing to disk and listens above 1024, so it does not need root.
USER node

CMD ["node", "dist-server/index.js"]
