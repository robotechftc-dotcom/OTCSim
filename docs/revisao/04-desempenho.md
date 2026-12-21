# 04 · Desempenho (FPS, rede, processamento)

## Como é hoje

Passo fixo **60 Hz** (`SIM_DT`=1/60, máx. 5 passos/frame); laço `requestAnimationFrame`; HUD React a **10 Hz**;
snapshots do servidor a **30 Hz** em delta com `permessage-deflate` (≈80% menos bytes).

## Já feito

Bundle do cliente auditado (`npm run bundleaudit`); BIOBUZZ 3D em chunks lazy; predefinições de qualidade
(sombras desligadas no "Médio"); servidor com `worker_threads` (`SIM_WORKERS`); medições em `docs/capacity.md`
(`npm run costprobe`, `scripts/loadtest.ts`). Capacidade medida ≈ 13 salas/núcleo com robôs dirigidos
(margem 8–10); o teto passa a ser a thread de sockets, ≈ 250 clientes por máquina.
⚠️ Medições feitas em **Windows**; refazer em Linux/na VPS real.

## Gargalos prováveis e como medir

| Área | Hipótese | Medição |
|---|---|---|
| FPS cliente | Three.js e canvas em notebooks fracos | Performance do Chrome, p95 do rAF, 3 qualidades |
| FPS cliente | HUD React e GC por frame | profiler React, heap timeline em 10 min |
| Rede | thread de sockets satura (zlib + writev) | `loadtest.ts` na VPS, p99 do intervalo entre snapshots |
| Servidor | `SIM_WORKERS=0` limita a 1 núcleo | decidir se o árbitro opera com workers |
| Latência | só SP; outros estados/países | RTT por UF; WebTransport adiado |

## Metas sugeridas (confirmar com o revisor)

≥ 60 FPS estáveis em notebook de entrada na qualidade Média · RTT p99 < 120 ms no Brasil ·
intervalo entre snapshots p99 < 60 ms com 8 salas 2v2 ativas na VPS.
