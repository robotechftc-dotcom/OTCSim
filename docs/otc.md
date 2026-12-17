# OTC — Online Tech Challenge (fork da Robotech FTC 26914)

Este repositório é um fork do [DSIM](https://github.com/genius0412/dsim), de Dohun Kim,
licenciado sob a PolyForm Noncommercial 1.0.0 (veja `LICENSE` e `NOTICE`). O jogo é o do DSIM,
sem mudanças. O fork acrescenta duas coisas:

1. **Servidor só no Brasil** — `fly.otc.toml`, uma máquina em `gru` (São Paulo).
2. **Torneios** — a página `/torneio` (menu Play → "Torneio OTC").

## Subir o servidor (Fly, região gru)

```bash
# uma vez: crie o banco no Neon e guarde a URL do pooler
fly secrets set -a otcsim DATABASE_URL='postgres://…' OTC_ADMIN_KEY='uma-senha-longa'
./scripts/fly-deploy.sh --otc        # NUNCA um `fly deploy` sem o script
fly machine list -a otcsim           # deve haver UMA máquina, em gru
```

Troque `otcsim` pelo nome do app de vocês em `fly.otc.toml` (ou `FLY_OTC_APP=…`).
`DEPLOY_REGIONS=gru` faz o matchmaker e todas as partidas ficarem em São Paulo; sem essa
variável o servidor volta à frota do DSIM.

## Site (Vercel)

Variáveis de build: `VITE_GAME_SERVER_URL=wss://<app>.fly.dev` (e as de auth do Neon, se usarem
contas). O resto é o deploy zero-config do DSIM.

## Como um torneio funciona

| fase | quem | o quê |
|---|---|---|
| Inscrições | organizador | cria o torneio, cadastra as equipes (número + nome), escolhe partidas por equipe, 2 ou 4 alianças e melhor de 1 ou 3 |
| Classificatórias | sistema | sorteia partidas 2v2 (2 equipes por aliança); cada partida tem um **código de sala** próprio; completa a última rodada com *surrogates* |
| | equipes | na página do torneio, "Jogar → Vermelho/Azul" entra na sala certa, em BIOBUZZ |
| | sistema | quando a partida termina, o placar entra sozinho. Se a sala não tinha 2 + 2 robôs, ou teve bot, fica **em revisão** |
| Seleção | organizador | confirma as alianças (vem preenchido pelo ranking) |
| Eliminatórias | sistema | 4 alianças: SF1 = A1×A4, SF2 = A2×A3, depois a final; 2 alianças: só a final. Empate não conta, outra partida é aberta |
| Fim | — | a página mostra a aliança **campeã** e a **finalista** |

Ranking (manual BIOBUZZ, tabelas 10-2/10-3): vitória 3 RP, empate 1, mais SWARM, POLLINATOR 1 e
POLLINATOR 2 (lidos do campo no fim da partida). RS = média de RP; desempate pela média de pontos
da aliança, depois o maior placar.

O organizador pode **aceitar** um resultado em revisão, **lançar um placar à mão** ou **anular**
uma partida (ela ganha um código de sala novo e a sala antiga deixa de contar).

## Onde está o código

| arquivo | o quê |
|---|---|
| `src/net/otcTournament.ts` | todas as regras, puras (sorteio, ranking, eliminatórias) |
| `server/otc.ts` | banco (um documento JSON por torneio), API `/api/otc…`, gancho de fim de partida |
| `server/db/migrations/0900_otc_tournaments.sql` | tabelas `otc_tournaments` e `otc_codes` |
| `server/room.ts` | só acrescenta `otcBonusRp` ao resultado da partida |
| `server/index.ts` | chama `otcOnMatchEnd` quando uma sala termina |
| `server/regions.ts` | `DEPLOY_REGIONS` configurável por variável de ambiente |
| `src/ui/Tournament.tsx`, `src/ui/otc.css` | as páginas |
| `scripts/otcsmoke.ts`, `scripts/otcdbtest.ts` | `npm run test:otc` |

As mudanças fora desses arquivos foram mantidas mínimas para dar para puxar correções do DSIM.

## Limites conhecidos

- O sistema não sabe **quem** é cada equipe dentro da sala: confia que cada uma entra pelo botão
  da própria aliança. O organizador confere pela lista de nomes "Na sala" quando um resultado
  cai em revisão, e pode assistir qualquer partida.
- Eliminatória simples (não é a dupla eliminação da FTC).
- Sem banco (`DATABASE_URL`), os torneios ficam desligados.
