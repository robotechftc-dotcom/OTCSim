/**
 * Legal page copy — privacy policy + terms of use.
 *
 * Kept as template-literal strings (the `src/contributors.ts` / `src/download.ts`
 * data-module convention) and rendered by the zero-dep `Markdown` component in
 * `src/ui/markdown.tsx`. Legal renders them with `baseLevel={1}`, so `##` is a real h2 and
 * these documents start at `##`, under the page's own `.ds-h1`.
 *
 * The supported markdown subset is narrow: headings, paragraphs, bullets, **bold**,
 * *italic*, `code`, [links](url), and `---` rules. No tables, no blockquotes, no
 * code fences — keep to that subset or it renders as literal text.
 *
 * ACCURACY IS LOAD-BEARING. The data inventory below was written against the real
 * schema (`server/db/migrations/`). If you add a table, a synced field, or a
 * third-party service, update the matching section — a policy that misdescribes what
 * you collect is worse than no policy at all.
 *
 * ⚠️ THIS FILE NO LONGER NAMES A SINGLE STORAGE KEY, and must not start again. It used
 * to list four of them, and by the time anyone checked, all four names were wrong and
 * seven real keys were missing — because the list and the code were in different files
 * and nothing could tell them apart. The keys now live in `src/storageKeys.ts`, the
 * privacy page renders the table off that registry (`src/ui/YourData.tsx`), and
 * `npm test` fails on a `decodesim.` literal written anywhere else in `src/`,
 * INCLUDING here. The prose below describes the CATEGORIES and points at the table.
 */

/**
 * Last substantive revision — shown on both pages.
 *
 * September 25, 2026 (owner): first-party analytics, the host's count removed, browser Do Not
 * Track / GPC no longer gating that analytics, and the site-lockdown and tester-group text.
 * Moving this asks EVERY signed-in account to accept the terms again, once — move it for a
 * material change, never for a typo.
 */
export const LEGAL_UPDATED = 'September 25, 2026';

/**
 * THE SAME REVISION, AS A SORTABLE KEY — what an acceptance is recorded against.
 *
 * DERIVED from `LEGAL_UPDATED` rather than written out beside it, because two hand-kept
 * spellings of one date is a way for the version everybody re-accepts to disagree with the
 * date on the page they are re-accepting. Change the line above and this follows; a smoke
 * check pins the pair so a reformat of the human date cannot silently change the key and
 * prompt every account in the app for nothing.
 *
 * ⚠️ A CHANGE HERE MAKES EVERY SIGNED-IN ACCOUNT ACCEPT AGAIN, once (see
 * `termsGateState` and `src/ui/TermsGate.tsx`). That is the point of it — continued use
 * after a material change has to be a decision somebody made — so move it when the terms
 * materially change and not for a typo.
 */
const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];

/**
 * `'August 4, 2026'` → `'2026-08-04'`. Parsed by hand rather than with `new Date()`:
 * that constructor is implementation-defined for a non-ISO string, and this value keys a
 * database column on five machines in different regions.
 *
 * An unparseable date falls back to the string itself, lowercased with the spaces
 * squeezed out — still stable, still unique per revision, just uglier. A legal gate must
 * not be able to throw at module load.
 */
export function legalVersionOf(updated: string): string {
  const m = /^([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})$/.exec(updated.trim());
  const month = m ? MONTHS.indexOf(m[1].toLowerCase()) : -1;
  if (!m || month < 0) return updated.trim().toLowerCase().replace(/\s+/g, '-');
  return `${m[3]}-${String(month + 1).padStart(2, '0')}-${m[2].padStart(2, '0')}`;
}

/** the revision an acceptance is stored as (`profiles.terms_version`, migration 0040) */
export const LEGAL_VERSION = legalVersionOf(LEGAL_UPDATED);

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
/** `LEGAL_UPDATED` escrito em português ("25 de setembro de 2026"), só para exibir. A
 *  versão gravada no banco continua vindo de `LEGAL_UPDATED`, que fica em inglês. */
export const LEGAL_UPDATED_PT = ((): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(LEGAL_VERSION);
  return m ? `${Number(m[3])} de ${MESES[Number(m[2]) - 1]} de ${m[1]}` : LEGAL_UPDATED;
})();

/**
 * SHOULD THIS ACCOUNT BE ASKED TO ACCEPT THE TERMS? A pure function, so the one rule
 * that decides whether a blocking dialog appears is testable without a browser, a
 * session or a database (`npm test` covers all four answers).
 *
 *   `undefined` ⇒ **unknown**, and it does NOT block. The version rides along with the
 *     entitlements fetch, which never throws and answers nothing at all against a server
 *     older than the route — one Fly app serves every client version. A gate that blocked
 *     on "not told" would put an un-dismissable dialog in front of every player the
 *     moment that route hiccuped.
 *   `null` ⇒ **never** accepted. This is the Google-OAuth first session and every account
 *     that predates the checkbox: they have to accept once.
 *   a different string ⇒ **stale**. The terms changed; accept the new ones.
 *
 * A recorded version NEWER than this build’s is `stale` too, deliberately: it means a
 * client is running behind the deployed legal text, and asking again is harmless where
 * guessing which way time runs is not.
 */
export type TermsGateState = 'ok' | 'unknown' | 'never' | 'stale';

export function termsGateState(
  recorded: string | null | undefined,
  current: string = LEGAL_VERSION,
): TermsGateState {
  if (recorded === undefined) return 'unknown';
  if (recorded === null || recorded === '') return 'never';
  return recorded === current ? 'ok' : 'stale';
}

/** the two states that put a dialog in front of somebody */
export const termsGateBlocks = (s: TermsGateState): boolean => s === 'never' || s === 'stale';

/** where privacy / data-deletion requests go */
export const LEGAL_CONTACT = 'genius0412.tech@gmail.com';

/**
 * WHO the terms are with, and WHOSE LAW governs them.
 *
 * These are load-bearing, not boilerplate. A contract has to name a party — "the
 * operator of DSIM" is not someone anyone can be in a dispute with — and two
 * concrete things depend on it:
 *
 *  - AdSense requires an identifiable publisher; a policy that identifies nobody
 *    is a known rejection reason.
 *  - UK/EU consumer law requires a trader selling to consumers to give a name
 *    and a geographic contact, and a recurring membership is a consumer sale.
 *    That applies to European supporters regardless of where the operator is.
 *
 * DSIM is run by an individual, which is a perfectly lawful answer — there is no
 * requirement to incorporate before accepting support. If that ever changes (an
 * LLC, a different state), update BOTH of these and the date above: the governing
 * law clause in TERMS_MD reads from them.
 */
// OTC: a Robotech precisa preencher quem opera ESTA instalação. Enquanto começar com '[', a
// página de Termos mostra o aviso de "termos incompletos" (LEGAL_IDENTIFIED abaixo).
export const LEGAL_OPERATOR = '[operador a definir pela Robotech]';
export const LEGAL_JURISDICTION = '[lei aplicável a definir]';

/** true once the placeholders above have been filled in. The Terms page shows a
 *  visible warning while this is false, so an unfinished contract cannot quietly
 *  go live and start binding people. */
export const LEGAL_IDENTIFIED =
  !LEGAL_OPERATOR.startsWith('[') && !LEGAL_JURISDICTION.startsWith('[');

export const PRIVACY_MD = `
O OTC Simulator é um simulador gratuito de treino de pilotagem para FTC, baseado no DSIM. Esta
política explica o que o app coleta, por quê, e o que você pode fazer a respeito. Ela foi
escrita para ser lida, não para ser pulada — é curta porque o app de fato coleta muito pouco.

## A versão curta

Você pode jogar todo o simulador de um jogador **sem conta e sem nos enviar nada**. O login
só é necessário para multijogador, rankings, recordes salvos e torneios. Se você nunca
entrar, nada do que está abaixo sobre contas se aplica a você.

## O que fica guardado no seu dispositivo

O simulador não usa cookies. No lugar deles, usa o armazenamento do próprio navegador, e nada
disso é transmitido, a menos que você entre e suas configurações sincronizem com sua conta.
Há três tipos:

- **Necessários para jogar**: a partida em que você está, para que recarregar volte a ela em
  vez de abandonar sua aliança; suas configurações, montagens de robô e atalhos de controle;
  as corridas de treino e partidas auto-hospedadas esperando chegar à sua conta, com os
  registros de entrada que as reproduzem.
- **Suas preferências**: tema, 2D ou 3D, qualidade gráfica, previsão, quais comunicados você
  já leu, se um painel está aberto. Nada disso é necessário para jogar.
- **Estatísticas de uso**: nada. A medição descrita abaixo não usa cookies: não define
  identificador, não grava nada neste dispositivo e não há nada aqui para ela ler na sua
  próxima visita.

**Cada chave está listada nesta página**, em “Seus dados” abaixo, com o que ela guarda e
quando some. Essa tabela é gerada a partir da lista que o próprio app usa, então não pode
ficar desatualizada em relação ao código, como uma lista escrita à mão ficaria.

Limpar os dados do navegador remove tudo. Não há recuperação, e não guardamos cópia, a menos
que você estivesse logado.

## O que fica guardado nos nossos servidores

Só se você criar uma conta:

- **Identidade**: seu e-mail e nome de exibição, tratados pelo nosso provedor de
  autenticação. Se você entrar com o Google, recebemos seu e-mail e nome do Google; nunca
  vemos sua senha do Google.
- **Perfil**: o nome de usuário que você escolheu e seu identificador público.
- **Configurações**: o mesmo conjunto de configurações descrito acima, para que sua
  preparação acompanhe você entre dispositivos.
- **Registros de jogo**: placares, modo de jogo, tração e horários de corridas de recorde,
  partidas ranqueadas e partidas de torneio.
- **Replays**: a semente aleatória, as configurações dos robôs e as entradas de cada passo
  necessárias para reconstruir uma partida. Um replay não contém nenhuma informação pessoal
  além das montagens dos robôs e da conta a que pertence.
- **Ranking**: seu rating Glicko-2, desvio e histórico de partidas.
- **Social**: pedidos de amizade, amizades, bloqueios, convites para salas e um status
  on-line ou de visto por último, se você usar esses recursos.
- **Torneios**: inscrições da sua equipe, súmulas das partidas, cartões e a seleção de
  alianças.
- **Robôs salvos**: os nomes e especificações que você salva.

Nossos servidores de jogo também processam seu endereço IP para rotear sua conexão, como
qualquer serviço de rede precisa. Ele não é guardado no banco de dados nem usado para montar
um perfil.

## Medição de uso, e por que ela não consegue identificar você

Contamos como o simulador é usado — quais páginas são acessadas, mais ou menos de onde, em
que tipo de dispositivo — porque, sem isso, estaríamos ajustando uma ferramenta gratuita no
chute. Isso é medido pelos nossos próprios servidores, não por uma rede de anúncios, e foi
construído para ser incapaz de identificar ou seguir você, e não apenas para prometer que
não vai.

**O que uma visualização de página registra.** A página acessada (com o endereço sem a query
string e sem nada que identifique uma partida, um jogador ou uma sala), o site que trouxe
você, reduzido ao nome do host, seu país, tipo de dispositivo, sistema operacional e família
do navegador, uma faixa aproximada de tamanho de tela, seu idioma e qual versão do simulador
você está usando.

**O que ela nunca registra.** Seu endereço IP, o user-agent completo do navegador, sua
conta, seu nome, seu e-mail, o tamanho exato da sua tela, onde você clica ou qualquer coisa
que você digita. Nada disso é uma coluna em qualquer tabela que essa medição grava.

**Como uma visita é contada sem identificar você.** Precisamos distinguir duas visitas para
contar visitantes. Em vez de dar um identificador ao seu navegador, nosso servidor pega seu
endereço IP e o user-agent, mistura com um segredo aleatório gerado de novo todo dia e guarda
só uma impressão curta e de mão única do resultado. O endereço e o user-agent são descartados
na hora e nunca guardados. **O segredo do dia é destruído depois de dois dias**, e a partir
daí ninguém, nem nós, consegue ligar essa impressão a um navegador.

A consequência é proposital e vale dizer com clareza: **a mesma pessoa visitando em dois dias
conta como dois visitantes**, e nada do que guardamos consegue juntá-los. Ninguém pode ser
seguido entre dias, entre dispositivos ou de um site para outro, e uma contagem de
visitantes numa semana é a soma das contagens diárias, não uma contagem de pessoas.

**Por quanto tempo fica guardado.** Os registros individuais de visualização são apagados
depois de 30 dias. O que sobrevive são totais — quantas visualizações uma página teve num
dia, quantos visitantes vieram de um país — sem nada que se refira a uma visita.

**Como desligar.** Uma chave em “Seus dados” abaixo interrompe todos os envios deste
navegador assim que você a muda. O app para computador e os servidores auto-hospedados nunca
enviam nada.

## Status ao vivo enquanto você está conectado

Para rodar a busca de partidas, hospedar partidas e manter o serviço saudável, cada servidor
de jogo mantém um **retrato ao vivo** do que está acontecendo nele agora. Isso é estado
operacional, não histórico:

- **Se você está logado**, o retrato pode incluir o ID da sua conta, uma atividade
  aproximada (nos menus / num lobby / numa partida), o código da sala de uma partida em que
  você está e se você está esperando numa fila ranqueada, e há quanto tempo.
- **Se você não está logado**, sua sessão aparece com a mesma atividade aproximada,
  identificada por um **ID de conexão**. Esse ID é o que nosso servidor gera para rotear
  mensagens no seu socket: **não** é seu endereço IP, **não** é uma impressão digital do
  dispositivo, não é guardado em nenhum outro lugar e **deixa de existir quando você
  desconecta** — reconectar gera um totalmente diferente. Ele distingue duas sessões ativas
  ao mesmo tempo. Não consegue ligar você a nada que fez antes, nem a outra sessão.
- **De ninguém** registramos qual tela ou menu está aberto, onde clica ou suas entradas.

Cada retrato é **sobrescrito pelo seguinte** poucos segundos depois, e o registro de um
servidor some quando ele para de reportar. Nada aqui se acumula numa linha do tempo, então
não pode ser usado para reconstruir o que alguém fazia antes.

À parte disso, as partidas em andamento são **listadas publicamente** para que qualquer um
possa assistir, incluindo os nomes de exibição e números de equipe dos jogadores. É essa a
lista que a tela “Assistir ao vivo” mostra.

## Administradores do site

Os administradores do simulador podem ver o retrato ao vivo descrito acima, para moderação
(investigar trapaça ou abuso) e para manter os servidores funcionando. Na prática, um
administrador pode ver todas as sessões conectadas — contas logadas pelo nome, e sessões sem
conta pelo ID de conexão temporário descrito acima — com a atividade aproximada, a sala e o
estado da fila ranqueada de cada uma. Eles **não** conseguem ver em qual tela você está, suas
entradas, suas mensagens ou qualquer histórico da sua atividade, e o ID de conexão não dá
como reconhecer um visitante que volta.

Os administradores também podem colocar o simulador em **manutenção**, que pausa novas
partidas para todos os outros enquanto uma atualização ou um reinício de temporada é
aplicado, ou **fechar o site**, que mostra uma página avisando no lugar do app. Quando isso
estiver programado ou acontecendo, você verá um aviso ou essa página. Uma conta pode ser
colocada num grupo de testes (testador beta, desenvolvedor ou colaborador) que pode usar um
site fechado; o grupo aparece na exportação dos seus dados.

Os administradores também podem **assistir a uma partida ao vivo sem aparecer na contagem
de espectadores** que os jogadores veem. Dizemos isso em vez de deixar implícito: a contagem
mostrada durante uma partida reflete espectadores comuns, e um administrador observando para
moderação fica de fora de propósito. As partidas já podem ser assistidas publicamente por
qualquer um, então isso muda quem fica *visível*, não o que fica.

## Cookies e tecnologias parecidas

O simulador **não usa cookies próprios**. Suas configurações ficam no armazenamento do seu
navegador (cada chave está listada em “Seus dados” abaixo), e o login usa um token mantido
pelo nosso provedor de autenticação. Nenhum dos dois é usado para rastrear você entre sites.
A medição de uso descrita acima não usa cookies e também não guarda nada no seu dispositivo —
nenhum identificador é definido, então não há nada para uma visita futura ler; há uma chave
para ela em “Seus dados”.

Onde a versão web mostra anúncios, o **Google AdSense** e seus parceiros podem definir
cookies ou ler identificadores do dispositivo para exibir e medir anúncios e limitar quantas
vezes você vê o mesmo. Esse é o único uso de cookies de terceiros no site.

## Anúncios

A versão web pode mostrar anúncios exibidos pelo **Google AdSense**.

**Os anúncios não são personalizados por padrão.** O simulador é feito para uma competição
escolar de robótica, então boa parte dos jogadores são adolescentes e a maioria nem está
logada — por isso não deixamos que os anúncios sejam direcionados pelo histórico de
navegação, a menos que tenhamos motivo para pensar diferente. Os pedidos de anúncio também
são marcados como sendo de usuários abaixo da idade de consentimento para fins de
publicidade.

Se você está no Reino Unido, no EEE ou na Suíça, suas escolhas de publicidade serão
perguntadas por uma ferramenta de consentimento certificada pelo Google antes de qualquer
anúncio ser personalizado, e você pode reabrir essa escolha a qualquer momento pelo link
“Dados” no rodapé do site ou em “Seus dados” abaixo. Fora dessas regiões a ferramenta não tem
consentimento a retirar, então não abre; a página diz isso em vez de deixar você clicando à
toa.

Você também pode ver e mudar as configurações de anúncios do Google em
[Configurações de anúncios do Google](https://adssettings.google.com) e ler como o Google usa
dados de sites que usam seus serviços em
[policies.google.com/technologies/partner-sites](https://policies.google.com/technologies/partner-sites).

Os anúncios **não** aparecem no app para computador, **não** aparecem em dispositivos de
toque e **não** aparecem para apoiadores.

## Pagamentos

Assinaturas de apoiador e doações são processadas pelo **Ko-fi**, que por sua vez usa o
**PayPal**. Seus dados de pagamento vão para esses serviços, nunca para nós — nunca vemos nem
guardamos número de cartão.

O que recebemos e guardamos de cada pagamento é o e-mail usado para pagar, o valor e a moeda,
e os identificadores de transação e de evento do próprio Ko-fi. O e-mail é o que liga seu
pagamento à sua conta para que a assinatura renove sem você precisar resgatá-la todo mês;
ele nunca é mostrado a ninguém e nunca é usado para falar com você. Se você excluir sua
conta, esse e-mail é apagado, mas o registro do pagamento em si fica, sem ele, porque é um
registro financeiro.

## Quem mais lida com seus dados

Usamos poucos provedores de infraestrutura, cada um agindo em nosso nome:

- **Neon**: banco de dados e autenticação.
- **EletricHost**: o servidor de jogo multijogador, que é também onde a medição de uso acima é
  contada. É nosso próprio software nos nossos próprios servidores; nenhuma empresa de
  estatísticas recebe esses dados.
- **Vercel**: hospedagem do site.
- **Google AdSense**, e o **Google Funding Choices** como ferramenta de consentimento:
  anúncios na versão web.
- **Ko-fi** e **PayPal**: pagamentos.
- **Poly Haven**: a rede de conteúdo que serve os ambientes de iluminação 3D opcionais. Um
  deles só é baixado se você escolher nas configurações de gráficos, e esse pedido revela
  seu endereço IP à rede deles, como qualquer pedido a qualquer servidor. O padrão gerado
  pelo próprio app não baixa nada.

Não vendemos seus dados e não os compartilhamos com mais ninguém.

## Por quanto tempo é guardado

Os dados da conta ficam guardados enquanto a conta existir. Replays e recordes podem ser
removidos no fim de uma temporada competitiva. Exclua sua conta e o perfil, recordes,
replays, ratings, robôs salvos e dados sociais ligados a ela são apagados junto.

O **retrato de status ao vivo** descrito acima não é guardado: cada atualização substitui a
anterior, e o registro de um servidor some segundos depois de ele parar. Os IDs de conexão
somem no instante em que o socket fecha. Não sobra nada para exportar ou apagar depois que
você desconecta.

A **medição de uso** guarda os registros individuais de visualização por 30 dias e totais
diários depois disso; o segredo diário que permite contar uma visita é destruído depois de
dois dias. Nada disso fica ligado a uma conta, então não há nada para exportar ou apagar a
pedido — a essa altura não sobra nada que se refira a você.

## Suas escolhas

- **Ver ou corrigir seus dados**: a maior parte aparece nas páginas de perfil e
  configurações.
- **Levar uma cópia**: há um botão **Exportar meus dados** em “Seus dados” abaixo. Ele baixa
  um arquivo com tudo o que os servidores têm da sua conta: perfil, configurações
  sincronizadas, robôs salvos, recordes, corridas de treino, partidas auto-hospedadas, rating
  e histórico de rating, um resumo de cada partida que você jogou, sua reputação e tempo de
  jogo, amigos, bloqueios, convites e os registros de pagamento da sua assinatura. Os replays
  aparecem por ID, porque um registro de entradas tem dezenas de kilobytes e cada um já pode
  ser baixado separadamente. Os outros jogadores ficam de fora de propósito.
- **Apagar tudo**: há um botão **Excluir conta** na sua página de Perfil, e o mesmo em “Seus
  dados” abaixo. Ele remove seu perfil, nome de usuário, configurações, robôs salvos,
  recordes e seus replays, rating e histórico de rating, e todas as amizades, bloqueios e
  convites, na hora e para sempre. Se esse botão estiver indisponível por qualquer motivo,
  mande um e-mail e faremos exatamente a mesma coisa à mão.
- **Desligar as estatísticas**: uma chave em “Seus dados” abaixo. Ela interrompe todos os
  envios deste navegador assim que você a muda.
- **Escolhas de anúncios**: veja a seção Anúncios acima.
- **Jogar anonimamente**: não entre numa conta.

Algumas coisas sobrevivem à exclusão da conta, e é mais justo dizer isso do que prometer o
contrário:

- as partidas que você jogou continuam no histórico dos outros jogadores (sem o seu nome),
  porque também são o registro das partidas deles;
- os registros de pagamento são mantidos, sem o seu e-mail, porque são registros financeiros;
- seu **login** (e-mail e senha) fica com o provedor de autenticação, e o botão não o apaga:
  mande um e-mail para que ele também seja apagado;
- se a conta tinha uma suspensão ou punição, ela fica guardada com o ID da conta, para que
  excluir e entrar de novo não a apague;
- os resultados de **torneios** já disputados continuam no registro do torneio, com o número da
  equipe e sem o nome, porque também são o resultado das outras equipes.

Você tem direito de acesso, correção, exclusão e portabilidade dos seus dados, inclusive
pela Lei Geral de Proteção de Dados (LGPD). O botão de excluir cobre a exclusão e o de
exportar cobre o acesso e a portabilidade, os dois sem precisar pedir a ninguém; para
correção ou qualquer outra coisa, mande um e-mail e atenderemos o pedido.

## Idade

O simulador é feito para jogadores com **13 anos ou mais**. Não coletamos de propósito
informações de crianças com menos de 13 anos. Se você acha que uma criança com menos de 13
anos criou uma conta, mande um e-mail e nós a excluiremos.

## Mudanças

Se esta política mudar de forma relevante, a data no topo da página muda e a atualização é
avisada nos comunicados do app.

## Contato

Dúvidas, correções e pedidos de exclusão: [${LEGAL_CONTACT}](mailto:${LEGAL_CONTACT})
`;

export const TERMS_MD = `
Estes termos cobrem o uso do OTC Simulator — o site, o serviço multijogador e o app para
computador. Usar qualquer um deles significa aceitar o que vem a seguir.

## Com quem você está concordando

O OTC Simulator é operado por **${LEGAL_OPERATOR}**, e você pode falar com uma pessoa em
[${LEGAL_CONTACT}](mailto:${LEGAL_CONTACT}). É um projeto independente, baseado no DSIM, de
Dohun Kim.

## Quem pode usar o simulador

Você precisa ter **13 anos ou mais** para criar uma conta. Se tiver menos de 18, precisa da
permissão de um responsável, e é ele quem deve fazer qualquer compra.

## Sua conta

Você é responsável pelo que acontece na sua conta. Escolha um nome de usuário que não seja
ofensivo, não se passe por outra pessoa e não engane sobre sua ligação com uma equipe ou
organização. Podemos retomar nomes de usuário que desrespeitem isso. Nos torneios, cada
equipe usa uma única conta.

## Jogo limpo

O simulador roda uma simulação em que o servidor é a autoridade, e o jogo competitivo depende
de isso ser respeitado. Não modifique o cliente para ganhar vantagem, não automatize o jogo,
não explore bugs para ganhar rating ou posição e não atrapalhe de propósito as partidas dos
outros. Contas que fizerem isso podem perder rating, recordes, a vaga num torneio ou o
acesso.

## Assinaturas de apoiador

Os benefícios de apoiador são cosméticos ou de conveniência. **Eles não dão nenhuma vantagem
competitiva**, e nunca darão — é uma regra de projeto proposital, não uma limitação atual.

As assinaturas são cobradas mensalmente pelo Ko-fi, e você pode cancelar a qualquer momento
pela sua conta do Ko-fi; cancelar interrompe as próximas cobranças, e você mantém o benefício
até o fim do período pago.

**Reembolsos.** Mande um e-mail em até **14 dias** depois de um pagamento e devolvemos o
valor integral, sem precisar de motivo — é uma promessa, não uma escolha nossa. Depois de 14
dias, um pagamento por um período já usado normalmente não é reembolsado, mas se algo deu
errado — cobrança dupla, uma assinatura que nunca ativou, um pagamento feito por uma criança
sem permissão dos responsáveis — mande um e-mail e resolveremos em vez de discutir.

Uma contribuição avulsa é uma contribuição, não uma compra. Se você contribuiu com o valor
mensal ou mais, pode resgatá-la como assinatura na página Apoiar; abaixo disso ela não compra
nem concede nada, o que a página Apoiar diz antes de você pagar.

**Valor e nível.** O preço atual aparece na página Apoiar e é o que vale; ele vem da mesma
configuração que decide o que um pagamento compra, então os dois não podem divergir. Se o
preço mudar, as assinaturas existentes mantêm as condições atuais até vencerem.

## Seu conteúdo

Nomes de robôs, nomes de usuário e tudo mais que você digita continuam seus. Você nos dá
permissão para mostrá-los onde você esperaria: rankings, perfis, resultados de partidas,
torneios e replays.

## O que não prometemos

O simulador é oferecido **como está**, gratuitamente nas partes que são gratuitas. Não
garantimos que estará disponível, sem bugs, nem que recordes e ratings sobreviverão a um
reinício de temporada ou a uma mudança de balanceamento. É uma ferramenta de treino, não um
sistema oficial de registro.

Na máxima extensão permitida por lei, não somos responsáveis por perdas indiretas ou
consequentes decorrentes do seu uso.

## Sem ligação com a FIRST

O OTC Simulator é um projeto independente e não oficial. Ele **não** é afiliado, endossado
nem patrocinado pela *FIRST*, pela FTC, pela RTX ou por qualquer parceiro deles. Nomes e
regras dos jogos são citados com o objetivo de simular a competição.

## Encerramento

Você pode parar de usar o simulador e excluir sua conta a qualquer momento — há um botão
**Excluir conta** na sua página de Perfil, e ele vale na hora. Podemos suspender uma conta
que desrespeite estes termos, e diremos o motivo sempre que for razoável. Se suspendermos a
conta de um apoiador por um motivo que não é culpa dele, devolvemos a parte não usada da
assinatura.

## Lei aplicável

Estes termos são regidos pela lei de **${LEGAL_JURISDICTION}**, e os tribunais de lá têm
competência sobre qualquer disputa. Se você é consumidor, isso não tira as proteções da lei
do lugar onde você mora — você sempre pode entrar com uma reclamação lá.

## Mudanças

Mudanças relevantes nestes termos são anunciadas no app, e a data no topo da página muda.
Quando isso acontece, você é chamado a aceitar a nova versão na próxima vez que entrar, e
continuar usando sua conta significa aceitá-la. Se uma mudança afetar uma assinatura ativa,
ela só passa a valer para essa assinatura na próxima renovação.

## Contato

[${LEGAL_CONTACT}](mailto:${LEGAL_CONTACT})
`;
