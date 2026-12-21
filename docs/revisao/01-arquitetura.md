# 01 · Arquitetura

```
 Navegador / Electron (cliente)                    Servidor de jogo (autoritativo)
 ┌──────────────────────────────┐   WebSocket    ┌──────────────────────────────┐
 │ React + TypeScript + Vite    │  30 Hz delta   │ Node + ws                    │
 │ Canvas 2D (+ Three.js lazy)  │◄──────────────►│ salas em memória, física     │
 │ Rapier 2D (wasm) – predição  │  inputs 60 Hz  │ 60 Hz (Rapier), matchmaking  │
 └──────────────┬───────────────┘                │ Glicko-2, API /api/*, OTC    │
                │ HTTPS                          └──────────────┬───────────────┘
        Vercel (estático + /api/download)                       │ SQL
        Neon Auth (login)                              Postgres (Neon)
```

## Princípios (não quebrar)

1. `src/sim/` é **determinístico**: sem DOM, relógio, `Math.random` ou `Date`; estado em JSON puro; PRNG semeado.
2. **Servidor autoritativo**; o cliente prevê e reconcilia (`src/game.ts`).
3. **Compartilhado × do jogo**: `src/sim/` e `src/config.ts` são comuns; `src/games/<id>/` é de cada jogo
   (costura em `src/games/types.ts`; dois registros: cliente `games/index.ts`, servidor `games/sim.ts`).
4. **Cliente enxuto**: React + Rapier 2D. Rapier 3D e Three.js só em *chunks lazy* do BIOBUZZ 3D.
5. **Compatibilidade**: um servidor atende todas as versões de cliente (`caps` em `join`/`queue`).

## Mapa do código

| Pasta | Conteúdo |
|---|---|
| `src/sim/`, `config.ts`, `math.ts`, `types.ts` | núcleo determinístico (física, regras DECODE) |
| `src/games/{decode,chain,biobuzz}/` | regras e desenho por jogo |
| `src/render/`, `ui/`, `input/`, `tutorial/` | canvas, telas React, teclado/gamepad |
| `src/net/` | protocolo, transporte, lobby, `otcTournament.ts` (regras puras do torneio) |
| `server/` | `index.ts` (WS+HTTP), `room.ts`, `matchmaking.ts`, `otc.ts`, `db/` (repo + migrações) |
| `api/` · `electron/` · `scripts/` · `docs/` | função Vercel · casca desktop · testes/deploy · guias |

## Camada OTC

- Regras puras e testáveis: `src/net/otcTournament.ts` (inscrição, sorteio, cartões, ranking, eliminatórias).
- `server/otc.ts` (~1000 linhas): permissões, banco (**um documento JSON por torneio**), API `/api/otc…`,
  admissão na sala, resultado ao fim da partida.
- `server/room.ts`: política de sala (aliança fixa, sem bot, só o árbitro inicia/encerra).
- Migrações `0900+` (torneios, códigos de sala, equipe por conta, operadoras, revelação do Nacional, estado, comunicados).
- Regras de negócio críticas: um regional **oficial** por temporada por conta/equipe (transação + *advisory lock*);
  Nacional = 10% melhores de cada regional oficial (arredonda para cima, mín. 1), lista oculta até a data de revelação.

## Pontos de atenção arquiteturais

- Salas **em memória** num processo: reinício derruba partidas; não há réplica.
- `server/otc.ts` concentra permissões, API e banco num arquivo só — candidato a divisão.
- Torneio como documento JSON único: simples, mas concorrência e migração de formato exigem cuidado.
- Física de partículas do Chain Reaction ainda bespoke (não Rapier).
