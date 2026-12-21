# 06 · Plano de remodelação e perguntas

| Fase | Objetivo | Entregáveis | Risco |
|---|---|---|---|
| 0 | Revisão externa | parecer sobre S1–S9, gargalos e metas | nenhum |
| 1 | Higiene | arquivar Fly, atualizar docs, `SECURITY.md`, CODEOWNERS, proteção da `main` | baixo |
| 2 | Segurança | S1, S2 (report-only), S3, rotação de segredos, rate limit | médio (clientes antigos) |
| 3 | Infra | compose e Caddyfile versionados, backups, monitoramento/alerta, teste de restauração | médio |
| 4 | Desempenho | medir na VPS real; metas de FPS e RTT; ajustar qualidade padrão e HUD | baixo |
| 5 | Design | acessibilidade e consistência das telas OTC | baixo |
| 6 | Torneio ao vivo | ensaio com 4 pessoas reais + árbitro; checklist de evento | — |

**Regra de execução:** nada em `main` sem `npm run build`, `npm test` e `npm run test:otc` verdes. Migração, protocolo
e texto de falta são mudança de servidor e exigem deploy na VPS. Cada tema vira uma branch própria.

## Perguntas ao revisor

1. Sala única em memória é aceitável para N equipes simultâneas? Menor mudança para tolerar reinício?
2. Priorize S1–S9 por risco real; falta algo (autorização por torneio, IDOR, abuso de WS)?
3. As metas de FPS/RTT são realistas? Que medições faltam?
4. Deploy Actions → SSH → Docker com rollback é seguro o bastante? Alternativa?
5. Riscos de licença (PolyForm NC) para a OTC.
