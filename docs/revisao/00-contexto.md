# OTC — Contexto geral do desenvolvimento

> Pacote de revisão externa, dividido por etapa. Este arquivo é só o **contexto e o índice**; o detalhe de
> cada tema está nos arquivos numerados. Nenhum arquivo deste pacote contém credenciais.

- Repositório: https://github.com/robotechftc-dotcom/OTCSim (produção = `main`)
- Origem: fork do **DSIM** (Dohun Kim), licença PolyForm Noncommercial 1.0.0 (`LICENSE`, `NOTICE`)
- Equipe: Robotech FTC 26914 · Estado descrito: dezembro de 2026

## O que é

Simulador 2D de prática da **FIRST Tech Challenge (FTC)** com a camada **OTC (Online Tech Challenge)**:
torneios online (regionais e Nacional) com contas, papéis (Robotech → operadora → árbitro → equipe), inscrição,
sorteio, partidas 2v2 arbitradas, ranking, alianças e eliminatórias em dupla eliminação (manual 2026-27).

| Jogo | Situação |
|---|---|
| DECODE (FTC 2025-26) | completo, pontuado, ranqueado |
| Chain Reaction (CAD 2026) | completo, pontuado |
| BIOBUZZ (FTC 2026-27) | completo; física/visão 2D ou 3D |

## Linha do tempo resumida

- Base DSIM: jogos, física Rapier, servidor autoritativo, contas, ranqueado Glicko-2.
- Fork OTC: servidor só no Brasil, página `/torneio`, contas e papéis, regionais, alianças ao vivo.
- Dez/2026: servidor saiu do Fly para **VPS Eletrichost (SP)**; tipos de torneio (amistoso/oficial/Nacional),
  vagas do Nacional (10%), painel estadual das operadoras, identidade visual Robotech.

## Índice do pacote

| Arquivo | Tema |
|---|---|
| [01-arquitetura.md](01-arquitetura.md) | como o sistema é organizado por dentro |
| [02-infraestrutura.md](02-infraestrutura.md) | onde roda, como é publicado, pontos fracos |
| [03-seguranca.md](03-seguranca.md) | controles existentes e riscos S1–S9 |
| [04-desempenho.md](04-desempenho.md) | FPS, rede, capacidade, metas |
| [05-design.md](05-design.md) | interface, tema, acessibilidade |
| [06-plano.md](06-plano.md) | fases propostas e perguntas ao revisor |

## O que enviar ao revisor — e o que não

**Enviar:** acesso de leitura ao repositório e estes arquivos (mais `docs/otc.md`, `docs/deploy.md`,
`docs/capacity.md`, `CLAUDE.md`, `docs/area/*.md`).
**Nunca enviar:** `.env`, `DATABASE_URL`, `ADMIN_SECRET`, chaves/senhas SSH ou da VPS, tokens Vercel/GitHub, dados
de contas. Se ele precisar de ambiente: um *branch* de teste do Neon e servidor local.

## Como rodar localmente

```bash
npm ci
npm run dev           # cliente  http://localhost:5173
npm run server        # servidor ws://localhost:8787  (.env: VITE_GAME_SERVER_URL=ws://localhost:8787)
npm run build && npm test && npm run test:otc && npm run dbtest
```
