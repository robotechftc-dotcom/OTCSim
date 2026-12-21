# 05 · Design e interface

- Regras: `docs/ui-standard.md`, `docs/area/ui.md`. Auditorias automáticas: `npm run uiaudit` (tokens, grade de 4 px,
  escala tipográfica; *ratchet*), `npm run contrast` (WCAG, claro e escuro), `npm run shiftaudit` (layout shift).
- Tema claro/escuro por tokens `--ds-*`; o HUD da partida também muda de tema; fundo da letterbox alinhado à identidade Robotech.
- Páginas OTC: `src/ui/Tournament.tsx` + `src/ui/otc.css`; painel estadual em `/torneio/painel`.
- Acessibilidade: `docs/ui-phase6-accessibility.md`.

## Para o revisor avaliar

1. Consistência da área de torneios com o resto do app.
2. Fluxos da operadora e do árbitro em celular/tablet.
3. Acessibilidade (contraste, foco, leitor de tela) nas telas OTC.
4. Idioma: OTC em português, restante do app em inglês — padronizar?
5. Identidade visual Robotech aplicada de forma coerente (cores, tipografia, logos).
