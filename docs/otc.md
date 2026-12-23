# OTC — Online Tech Challenge (fork da Robotech FTC 26914)

Este repositório é um fork do [DSIM](https://github.com/genius0412/dsim), de Dohun Kim,
licenciado sob a PolyForm Noncommercial 1.0.0 (veja `LICENSE` e `NOTICE`). O jogo é o do DSIM,
sem mudanças. O fork acrescenta:

1. **Servidor só no Brasil** — `fly.otc.toml`, uma máquina em `gru` (São Paulo).
2. **Torneios OTC** — a página `/torneio` (menu Play → "Torneio OTC"), com contas e papéis.

## Contas e papéis

Tudo usa as contas do DSIM (Neon Auth). Cada conta tem um `@usuário`.

| papel | quem | pode |
|---|---|---|
| Robotech (admin) | a conta em `ADMIN_USER_IDS` | criar/apagar torneios, nomear as operadoras de cada um, adicionar equipe direto (Nacional), e tudo abaixo |
| operadora | nomeada por torneio | abrir/fechar inscrições, aprovar/recusar equipes, formato, sorteio, nomear árbitros, alianças |
| árbitro | a operadora + contas que ela nomear | iniciar, encerrar, conferir/confirmar placar, cartões, ausências, repetir partida |
| equipe | uma conta por equipe | dizer qual equipe é (número + nome), se inscrever, entrar nas próprias partidas |

## Como um regional funciona

1. **Robotech** cria o torneio e nomeia a operadora, escolhendo da sua lista de "Operadoras cadastradas" (página de torneios; contas por @usuário, guardadas por organizador em `otc_operator_roster`).
2. **Operadora** abre as inscrições. Cada equipe, logada, preenche "Minha equipe" e clica em
   "Inscrever". A operadora aprova ou recusa (com motivo); recusada, a equipe corrige e manda de
   novo. Cada equipe só disputa **um regional OFICIAL por temporada** (ver abaixo).
3. **Operadora** sorteia as classificatórias (2v2, surrogates para completar a rodada). As
   inscrições fecham.
4. **Partidas:** a equipe clica em "Entrar na partida" e cai na sala certa, na aliança certa.
   Só as 4 equipes daquela partida entram como pilotos; qualquer um pode assistir. **Sem bot**, e
   **só o árbitro inicia**.
5. **Árbitro** vê quem está na sala e aperta **Iniciar** — quem não estiver é **ausente
   (no-show)**. Pode **Encerrar** no meio (nada é registrado). Quando a partida acaba, ele
   **confere o placar** (vem do simulador; pode corrigir), marca **ausências e cartões** e
   **confirma**. Ou manda **repetir a partida** na mesma sala.
6. **Ranking** (manual 2026-27, tabela 13-1): RS (média de RP), média de pontos sem faltas,
   média de TIPS, média de AUTO, sorteio. RP: vitória 3, empate 1, + SWARM, POLLINATOR 1 e 2.
   - **Ausente:** 0 RP, 0 pontos, 0 nos desempates, e a partida conta na média.
   - **Surrogate:** não conta.
   - **Cartões (10.6.1):** amarelo fica guardado; o segundo vira vermelho; vermelho
     desqualifica (classificatória: só a equipe, com 0 na partida; eliminatória: a aliança
     inteira perde). Amarelos zeram no fim das classificatórias.
7. **Seleção de alianças ao vivo (13.7.1):** o número de alianças sai da tabela 13-2 (4–10
   equipes: 2; 11–20: 4; 21–40: 6; 41–64: 8). A operadora abre a seleção; na vez de cada aliança,
   a capitã (sempre a melhor equipe do ranking ainda livre) convida pela própria conta e a
   convidada aceita ou recusa na tela dela. Quem recusa não pode mais ser escolhida, mas pode ser
   capitã. Se uma capitã aceita outro convite, as de baixo sobem sozinhas. Sem tempo limite;
   **proteção contra queda:** o estado fica no servidor (quem volta continua de onde parou), a
   tela mostra quem está conectado e, se a equipe da vez cair, a operadora pode esperar,
   decidir por ela (fica registrado), marcar ausente (T701: fora das eliminatórias) ou desfazer
   o último passo. Sem equipes livres, a aliança fica incompleta.
8. **Eliminatórias em dupla eliminação** (tabelas 13-3 a 13-6): chave superior e inferior, duas
   derrotas eliminam. A final da chave superior contra a vencedora da inferior; se a da inferior
   vencer, há a final extra ("se precisar"). Com 2 alianças, só finais: quem ganhar 2. Empate
   repete a partida. A página mostra a chave e, no fim, a campeã e a finalista.

## Tipos de torneio, oficiais e o Nacional (2026-12-19)

Ao criar, a Robotech escolhe o **tipo**: **Regional amistoso**, **Regional oficial** ou **Nacional
oficial** (`official` no documento; os torneios criados antes disso não têm o campo e são
**amistosos**).

- **Um regional oficial por temporada.** Uma conta (e um número de equipe) só fica inscrita, pendente
  ou aprovada, em UM regional oficial por temporada. Checado no servidor na inscrição, na aprovação
  e na entrada direta pela Robotech, dentro da transação e sob um advisory lock da temporada (duas
  inscrições simultâneas em regionais diferentes não passam juntas). **Amistosos não contam e não
  têm limite. O Nacional não conta** (quem se classifica no regional precisa poder jogá-lo).
- **Temporada** = o campo `season` do documento ("2026-27"), escolhido na criação. Não é o registro
  de jogos (`src/seasons.ts`) nem os períodos do ranqueado.
- **Classificação final:** quando um torneio oficial termina, o documento guarda `final`: a aliança
  campeã (capitã, depois a escolhida), a finalista, e as demais pela classificação das
  classificatórias. Se uma partida for refeita e o torneio reabrir, o `final` some e volta no fim.
  A lista de torneios mostra "Resultados oficiais" e a página do torneio, "Classificação final".
- **Vagas no Nacional:** as **10% melhores** da classificação final de cada regional oficial,
  **arredondando para cima, no mínimo 1 e no máximo 4** (`nacionalSlots`: 1–10 equipes → 1,
  11–20 → 2, 21–30 → 3, 31 ou mais → 4; teto `NACIONAL_MAX_SLOTS`, dono, 2026-12-21).
  Calculado a partir dos documentos dos regionais terminados, sempre que pedido.
- **Revelação:** a lista fica **oculta** até a data que a Robotech define no painel "Nacional
  <temporada> · classificados" da lista de torneios (tabela `otc_nacional_reveal`, migração 0903; sem
  data = oculta). Antes dela, a API (`GET /api/otc`, `GET /api/otc/nacional/<temporada>`) não manda a
  lista nem o "sua equipe se classificou" para ninguém além da Robotech, e a entrada no Nacional
  responde a mesma frase para classificadas e não classificadas. Depois dela, a equipe classificada
  aperta "Entrar com a vaga" na página do Nacional oficial (entra aprovada), ou a Robotech usa
  `addQualifiers` para colocar todas.
- ⚠️ **Limite conhecido:** a classificação final de cada regional é pública (pedido do dono) e a
  regra dos 10% também, então dá para deduzir os classificados antes da data fazendo a conta. O que
  fica oculto é a lista oficial e a confirmação por equipe.

## Painel estadual (2026-12-19)

`/torneio/painel` (botão "Abrir painel" na página de torneios). Abre para quem está na lista de
**Operadoras cadastradas** de algum organizador, e para a Robotech (que vê todos os torneios).
Cada operadora tem um ou mais **estados** (UF), escolhidos pela Robotech na lista (migração `0904`,
coluna `state`; desde a `0908`, a lista `states`); o título do painel é "Painel estadual — <estados>"
("Alagoas e Sergipe"). Ver "Regionais por estado", abaixo.

O painel cobre os torneios em que a conta é operadora. Seções (submenu lateral, o mesmo de
Configurar): **Dashboard** (equipes cadastradas, inscrições aprovadas, em análise, competidores,
inscrições por semana, inscrições recentes, ações rápidas), **Equipes** (quem teve vaga aprovada,
com torneios, V-D-E e melhor colocação), **Inscrições** (aprovar/recusar com motivo),
**Competição** (abrir/fechar inscrições, gerenciar), **Comunicados**, **Resultados**,
**Relatórios** (CSV com `;`) e **Configurações** (conta e estado, só leitura).

- Dados: `operatorPanel()` em `src/net/otcPanel.ts` (puro, testado em `otcsmoke.ts`), servido por
  `GET /api/otc/painel`. As ações são as operações de sempre, checadas por torneio no servidor.
- **Comunicados** vão para a caixa de avisos de cada conta de equipe inscrita (em análise ou
  aprovada) como aviso `otc.announce` (`player_notices`, 0057); o histórico fica em
  `otc_announcements` (0904). Op `announce { tournamentId?, message }`.
- "Competidores" = pessoas distintas que pilotaram numa partida confirmada (nomes do resultado).

## Regionais por estado (2026-12-20)

Pedido do dono: "o administrador designa estados específicos a operadores e regionais, para que as
pessoas participem apenas dos regionais de seus estados". Regras puras em `src/net/otcStates.ts`
(testadas em `otcsmoke.ts`), aplicadas no servidor (`server/otc.ts`) e testadas em `otcdbtest.ts`
("opstates:", "regstate:").

- **Estado da conta** = `profiles.state` (migração `0906`, escolhido no portão do primeiro login, que
  é outro trabalho). Null = não escolheu.
- **Estado do regional** = `state` no documento do torneio (UF). A Robotech escolhe ao criar (campo
  obrigatório no cliente para regional amistoso e oficial) e muda no painel "Robotech" da página do
  torneio (op `setState { id, state }`, só admin). **O Nacional nunca tem estado**: aberto a todos.
- **Regional sem estado** (criado antes disso, ou por um cliente antigo que não manda `state`):
  **aberto a todos os estados**. A Robotech vê "sem estado" na lista e um aviso no painel para
  escolher um; os outros veem "aberto a todos os estados".
- **Inscrição:** na inscrição, na aprovação e na entrada direta pela Robotech (`addTeam`), dentro da
  transação do `mutate` (igual ao limite de um regional oficial), o servidor recusa uma conta de
  outro estado ("Este regional é só para equipes de Sergipe (SE). Sua conta é de Alagoas (AL)…") e uma
  conta sem estado ("…Escolha o estado da sua conta para se inscrever"). Se a Robotech muda o estado
  de um regional, quem já estava fica (a operadora pode remover); daí em diante vale o novo estado,
  inclusive na aprovação de inscrições pendentes.
- **Operadoras:** uma operadora tem uma LISTA de estados (`otc_operator_roster.states`, `0908`; a
  coluna `state` da `0904` continua gravada com o primeiro, para cliente/servidor antigo). Se a conta
  está na lista de mais de um organizador, vale a união. Ela só pode ser nomeada (criar torneio,
  `setOperators`) para regionais de um dos seus estados, e a Robotech não muda o estado de um
  regional para um que as operadoras dele não operam. **Operadora sem estado** (cadastrada antes)
  não tem restrição. O seletor de operadoras, ao criar e no painel Robotech, mostra só as do estado
  escolhido (e as sem estado). Ops: `setRosterStates { userId, states[] }` (nova),
  `addRosterOperator` aceita `states[]` ou `state`, `setRosterState` (antiga) troca a lista por um.
- **Lista de torneios:** cada torneio mostra o estado. Uma conta com estado abre em "Meu estado (UF)"
  (regionais do estado, regionais sem estado e o Nacional), com a opção "Todos os estados"; a Robotech
  abre em todos. Na página de um regional de outro estado, o botão "Inscrever" some e aparece o motivo.
- **Painel estadual:** continua cobrindo os torneios que a conta opera; o título lista os estados dela.
- **Compatibilidade:** `GET /api/otc` manda `me.state` e `state` em cada torneio; `me.state` no
  `OtcView`; o painel manda `me.states` além de `me.state`. Um servidor antigo não manda nada disso e
  o cliente novo se comporta como antes (sem filtro, botão de inscrição normal).

## Login obrigatório, estado da equipe e vídeo da página inicial (2026-12-20)

- **Login antes de tudo.** Sem login, o site mostra só o cartão "Entre para continuar"
  (`src/ui/LoginWall.tsx`), inclusive no jogo e no lobby. Ficam abertas sem login: termos,
  privacidade, download e as duas telas de retorno de e-mail (redefinir senha, verificar e-mail).
  **Não bloqueia** quando: o build não tem auth (`VITE_NEON_AUTH_URL` vazio) ou servidor de jogo;
  a página é de um servidor de LAN (`lanServerUrl()`); é uma atividade do Discord; ou a leitura da
  sessão falhou (offline, o fallback do app desktop) — "sem como confirmar, não prende".
- **Estado (UF) escolhido uma vez.** Depois do nome de usuário vem o `StateGate` (termos → nome →
  estado, um dentro do outro). Grava `profiles.state` (0906) por `POST /api/user/state`, que só
  aceita enquanto a coluna é nula (`setInitialState`, `server/db/repo.ts`). O perfil
  (`GET /api/user/<id>`) traz `state`.
- **Troca só por pedido.** No fim da seção de conta (página Perfil › Conta, painel "Estado da
  equipe") a equipe pede a troca (novo UF + motivo opcional). Um pedido em análise por conta
  (índice único parcial, 0907); dá para cancelar. O admin decide no console, aba **OTC**:
  aprovar troca `profiles.state` na mesma transação; recusar não muda nada. Os dois avisam a
  equipe pela caixa de avisos (0057, tipos `state.approved` / `state.rejected`, com a nota do
  admin) e entram no `admin_audit` (`state.approve` / `state.reject`).
  Rotas: `server/accountState.ts` (fora de `/api/admin/`, que o `index.ts` intercepta antes).
- **Vídeo da página inicial.** O admin envia/substitui/remove na aba **OTC** do console; todo
  mundo logado vê na home, abaixo do menu (`src/ui/HomeVideo.tsx`, `<video controls
  preload="metadata" playsinline>`). Sem vídeo, a janela não aparece (o admin vê um aviso). O
  arquivo vai para o disco do servidor (`MEDIA_DIR`), os metadados para `home_video` (0907).
  Só .mp4/.webm (extensão, tipo e primeiros bytes), limite `HOME_VIDEO_MAX_MB` (500). O arquivo
  é público (a tag `<video>` não manda token); a página só o mostra depois do login. **A VPS
  precisa de um volume para `/data/media`**: ver `docs/deploy.md`, "Home-page video on the VPS".
- Testes: `scripts/statedbtest.ts` (dentro de `npm run dbtest`).

## Histórico, privacidade e travas (2026-12-22)

- **Histórico (`otc_audit`, 0911):** toda operação que muda um torneio grava uma linha na mesma
  transação: quem, com que papel (`robotech`, `operadora`, `arbitro`, `equipe`, `sala`), o quê, e o
  antes e depois (placar, situação da inscrição, seleção, estado do regional). A lista de operadoras,
  os estados delas e a data do Nacional também entram. Iniciar e encerrar uma sala entram depois da
  ação, porque a sala não é uma transação. `GET /api/otc/<id>/historico` (operadora ou Robotech;
  `?antes=<id>` pagina). Ainda não há tela para isso.
- **Permissão** é checada de novo dentro da trava da linha do torneio.
- **Travas:** classificatória não pode ser repetida depois que a seleção começou (o placar pode ser
  corrigido); uma correção na chave que troque o vencedor é recusada se as partidas seguintes já
  foram jogadas; em torneio **oficial**, um árbitro não confirma, repete nem aborta a partida da
  própria equipe (a operadora pode). Conta suspensa não age em torneios (pode desistir).
- **Site fechado** (lockdown) também recusa mudanças em torneios; administradores passam.
- **Limites:** 120 operações por minuto por conta; 20 comunicados por hora por operadora.
- **Visitantes** veem nomes de operadoras e árbitros, nunca o ID da conta. As leituras públicas ficam
  2 s em memória; qualquer mudança as descarta.
- **Conta apagada:** `deleteAccount` tira a pessoa dos documentos (`server/db/otcPrivacy.ts`): em
  torneio ainda não sorteado, a inscrição sai; depois do sorteio, ficam o número e os placares, e o
  nome vira "Equipe <número>". A exportação de dados traz as participações da conta, o estado e os
  pedidos de troca de estado.

## Subir o servidor (Fly, região gru)

```bash
fly auth login
fly secrets set -a otcsim DATABASE_URL='postgres://…' NEON_AUTH_URL='https://…' ADMIN_USER_IDS='<id da conta da Robotech>'
./scripts/fly-deploy.sh --otc        # NUNCA um `fly deploy` sem o script
fly machine list -a otcsim           # deve haver UMA máquina, em gru
```

Troque `otcsim` pelo nome do app de vocês em `fly.otc.toml` (ou `FLY_OTC_APP=…`).
`fly.otc.toml` define `DEPLOY_REGIONS=gru` (todas as partidas em São Paulo) e `SIM_WORKERS=auto`
(uma thread de salas por núcleo além do primeiro; as salas de torneio rodam nelas).

Na VPS, que é a produção, `scripts/vps-deploy.sh` define `SIM_WORKERS=auto` a cada deploy. Para
voltar atrás: variável `VPS_SIM_WORKERS=0` no repositório do GitHub (Settings → Secrets and
variables → Actions → Variables) e rodar o workflow de deploy. Conferir em `/api/perf` (só com `PERF_KEY` ou o `ADMIN_SECRET` no cabeçalho): `workers[]`
lista as threads; sem esse campo, está tudo em um núcleo (ou a VPS só tem um).

A VPS tem 2 núcleos (2026-12-22): cerca de 5 partidas 2v2 ao mesmo tempo. O deploy limita a 10 salas
(`VPS_MAX_ROOMS`, também em Variables); torneio e ranqueada entram mesmo com o limite cheio. Ao
aumentar a VPS, suba esse valor pela tabela de `docs/capacity.md` (4 núcleos: 34).

## Site (Vercel)

Variáveis de build: `VITE_GAME_SERVER_URL=wss://<app>.fly.dev` e `VITE_NEON_AUTH_URL=<a mesma do
Neon Auth>`. O `vercel.json` do DSIM só publica as branches `main` e `alpha`.

## Onde está o código

| arquivo | o quê |
|---|---|
| `src/net/otcTournament.ts` | todas as regras, puras (inscrição, sorteio, cartões, ranking, eliminatórias) |
| `server/otc.ts` | permissões, banco (um documento JSON por torneio), API `/api/otc…`, admissão na sala, resultado do fim da partida |
| `server/db/migrations/0900_*.sql` … `0911_*.sql` | torneios, códigos de sala, equipe de cada conta, lista de operadoras do organizador (0902), data de revelação do Nacional (0903), estado e comunicados das operadoras (0904), número da equipe (0905), estado da conta (0906), lista de estados da operadora (0908), histórico (0911) |
| `src/net/otcStates.ts` | regionais por estado: quem entra em qual regional, quem opera qual (puro) |
| `server/room.ts` | política OTC na sala: aliança fixa, sem bot, só o árbitro inicia/encerra, números do ranking |
| `server/index.ts` | admissão na entrada da sala e ponte para os controles do árbitro |
| `server/regions.ts` | `DEPLOY_REGIONS` configurável por variável de ambiente |
| `src/ui/Tournament.tsx`, `src/ui/otc.css` | as páginas |
| `scripts/otcsmoke.ts`, `otcdbtest.ts`, `otcroomtest.ts` | `npm run test:otc` |

## Limites conhecidos

- Se uma thread de salas cair, as partidas dela caem junto; as equipes entram de novo e o árbitro reinicia a partida.
- Não testado ainda com 4 pessoas reais conectadas: testar antes do primeiro evento.

## Regulamento para baixar na página inicial (2026-12-20)

Embaixo do vídeo da home: "Acesse o regulamento da OTC!!!" e o botão **Baixar regulamento**
(`HomeRules`, `src/ui/HomeVideo.tsx`). O admin envia o PDF na mesma aba do vídeo (Painel de
controle › OTC, `MediaAdmin` em `AdminOtc.tsx`). Servidor: segundo "slot" de `server/homeVideo.ts`
(`makeSlot`), tabela `home_rules` (migração 0909), rotas `/api/home-rules*`, só `.pdf` (extensão,
tipo e `%PDF-`), até `HOME_RULES_MAX_MB` (50). Sem arquivo, o bloco não aparece (o admin vê um aviso).
A home põe vídeo + regulamento numa coluna à direita do menu (`.otc-home-split`).
