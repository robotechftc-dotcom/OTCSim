# 02 · Infraestrutura

| Componente | Onde | Observações |
|---|---|---|
| Site (cliente) | **Vercel**, projeto `otcsim` | só builda `main`, `alpha`, `otc-torneio` (`vercel.json` → `ignoreCommand`) |
| Servidor de jogo | **VPS Eletrichost (São Paulo)**, Docker + Caddy | `wss://servidor.onlinetechchallenge.com.br`; Fly foi abandonado |
| Deploy do servidor | `.github/workflows/deploy-vps.yml` | push em `main` tocando `server/`, `src/` ou lockfile → SSH → `scripts/vps-deploy.sh` (git pull, rebuild, recria container, espera `/health`, **rollback** se falhar) |
| Banco | **Neon Postgres** | migrações rodam no boot (`server/db/migrations`) |
| Login | **Neon Auth** (Better Auth; JWT verificado com `jose`/JWKS) | e-mail+senha e Google |
| Domínio | `onlinetechchallenge.com.br` | na equipe Vercel |
| Desktop | Electron (`npm run dist`, exige `ELECTRON=1`) | |

## Variáveis (nomes apenas)

Build do site: `VITE_GAME_SERVER_URL`, `VITE_NEON_AUTH_URL`.
Servidor: `DATABASE_URL`, `NEON_AUTH_URL`, `ADMIN_USER_IDS`, `ADMIN_SECRET`, `DEPLOY_REGIONS`, `SIM_WORKERS`, `MAX_ROOMS`.
Secrets do GitHub Actions: `VPS_HOST`, `VPS_USER`, `VPS_PASSWORD` ou `VPS_SSH_KEY` (+ opcionais `VPS_PATH`, `VPS_PORT`, `VPS_RESTART_CMD`).

## Ordem de deploy quando o protocolo muda

Cliente (Vercel) primeiro, servidor depois, para não bloquear clientes antigos (`docs/deploy.md`).
Mudança de migração, replay ou texto de falta é **mudança de servidor**.

## Pontos fracos (a validar)

1. **Ponto único de falha**: um processo, salas em memória. Duas máquinas na mesma região exigem registro código→máquina (desenhado, não construído).
2. **Docs desatualizadas**: `fly.toml`, `fly.otc.toml`, `scripts/fly-deploy.sh` e trechos de `docs/deploy.md`/`docs/otc.md` ainda falam de Fly.
3. Configuração da VPS (Caddyfile, compose, firewall, backups, monitoramento) **não está versionada**.
4. Sem SSH configurado na máquina de desenvolvimento; mudança de sim exige rebuild na VPS.
5. OTC roda com `SIM_WORKERS=0` (teto ≈ 1 núcleo).
6. Nunca testado com 4 pessoas reais conectadas num evento.
7. Sem monitoramento/alerta documentado (`/health` e `/api/perf` existem).
