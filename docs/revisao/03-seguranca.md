# 03 · Segurança

## Controles existentes

- JWT verificado no servidor (`server/auth.ts`); papéis por torneio checados no servidor.
- Regra "um regional oficial por temporada" em transação com *advisory lock*.
- `ADMIN_USER_IDS` define a Robotech; operadoras e árbitros são nomeados por torneio.
- Cabeçalhos: `Referrer-Policy`, `X-Content-Type-Options`, CSP `frame-ancestors` (lista: self + Discord).
- Moderação/bloqueio (`server/moderation.ts`, `blocklist.ts`); limites `MAX_ROOMS`, `MAX_SPECTATORS*`.
- `npm run dbtest` (PGlite): idempotência, cascata de exclusão de conta, FKs indexadas.

## Riscos para o revisor (observados na leitura; **não** testados com ataque)

| # | Ponto | Por quê | Sugestão |
|---|---|---|---|
| S1 | `ADMIN_SECRET` na **query string** de `/api/admin/*` | vai para logs do proxy e histórico | header `Authorization`, comparação em tempo constante, rotacionar |
| S2 | CSP só com `frame-ancestors` | sem `script-src`/`connect-src` não há defesa contra XSS | CSP completa em *report-only* primeiro |
| S3 | Deploy aceita **senha SSH** no Actions | vazamento = acesso à VPS | só chave dedicada, usuário sem root, `command=` forçado |
| S4 | Abuso de WebSocket/espectadores | sala aberta custa CPU e banda | conferir limites por IP/conta |
| S5 | Lista do Nacional dedutível pela regra dos 10% | já é limite conhecido | decisão de produto |
| S6 | SDK de auth em beta (`@neondatabase/auth` 0.4.x) | quebra entre versões | versão fixa + wrapper único (`src/lib/authFlows.ts`) |
| S7 | `REQUIRE_VERIFIED_EMAIL` desligado | contas sem e-mail verificado jogam torneio/ranqueado | ligar só após provar que o e-mail chega |
| S8 | Licença PolyForm **Noncommercial** | uso em competição, ads e doações precisa ser conferido | consultar a licença/autor |
| S9 | Backup/PITR do Neon | torneio é um documento JSON por evento | confirmar retenção e testar restauração |

## A revisar também

Autorização por torneio nos endpoints `/api/otc/*` (IDOR: uma operadora agindo em torneio alheio), validação de
entrada em `server/otc.ts`, rate limit de login/inscrição, tratamento de erros sem vazar detalhes.
