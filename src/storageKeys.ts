/**
 * THE STORAGE REGISTRY — every browser-storage key this app writes, in one place.
 *
 * It exists because the privacy policy used to enumerate these keys in prose, and prose
 * drifts: by the time this was written `PRIVACY_MD` named four keys (`decodesim.active`,
 * `decodesim.chain`, `decodesim.friends`, `decodesim.seen`) that DO NOT EXIST under those
 * spellings, and said nothing at all about the seven added since — graphics, view, camera,
 * prediction, the tutorial flag, the practice-run logs, the LAN backlog. A policy that
 * misdescribes what it stores is worse than no policy, and nobody was ever going to catch it
 * by reading, because the list and the code were in different files.
 *
 * So the list IS the code. Two rules keep it that way, and `npm test` enforces both:
 *
 *  1. **No `decodesim.` string literal anywhere in `src/` except this file.** That is what
 *     makes a new key impossible to add without registering it — there is nowhere else it
 *     may be written down.
 *  2. **Every file that touches `localStorage`/`sessionStorage` imports from here.** The key
 *     is always an identifier off this module, or a documented `…Key(id)` accessor derived
 *     from one, which is how the two run indexes address their per-run bodies.
 *
 * The privacy page renders its table straight off `STORAGE_KEYS` (`src/ui/YourData.tsx`), so
 * adding an entry publishes it. `PRIVACY_MD` describes the CATEGORIES and points at that
 * table; it names no keys.
 *
 * ⚠️ A FEW LITERALS LIVE OUTSIDE THIS FILE, deliberately: `index.html`'s blocking theme stamp,
 * which runs before any module loads and therefore cannot import anything. The smoke check
 * reads that script and asserts the literal in it still equals `THEME_KEY`. The opening's inline
 * script, beside it, names `INTRO_SEEN_KEY`, `SETTINGS_KEY`, `STAGED_MATCH_KEY` and
 * `ACTIVE_GAME_KEY` for the same reason and is pinned
 * the same way.
 *
 * This module is a LEAF — no imports, no DOM, no React — in the `src/contributors.ts` sense,
 * so sim-adjacent code (`net/practiceRuns.ts`) and the UI can both take it.
 */

/** which store: `localStorage` outlives the browser closing, `sessionStorage` dies with the tab */
export type StorageKind = 'local' | 'session';

/**
 * WHAT THE KEY IS FOR, in the three buckets a consent standard recognises.
 *
 *  - `necessary`  — the app cannot do what you asked without it: the room code that lets a
 *                   reload rejoin your match, the input log of the run you just drove.
 *  - `preference` — a choice you made, remembered. Nothing here is required to play.
 *  - `analytics`  — measurement of how the app is used.
 *
 * ⚠️ NOTHING IS IN `analytics`, AND THAT IS A FACT WORTH STATING rather than a gap in the
 * list. DSIM's analytics (`server/analytics.ts`) is cookieless and writes nothing to this
 * device; `ANALYTICS_KEY` below is its OFF SWITCH, which is a preference. The category stays
 * in the type because the honest answer to "which of these are analytics" is "none", and a
 * type unable to express the question could not answer it either.
 */
export type StorageCategory = 'necessary' | 'preference' | 'analytics';

export interface StorageKeyEntry {
  key: string;
  storage: StorageKind;
  /** what it holds and why, in one sentence somebody who does not write code can read */
  purpose: string;
  /** when it goes away — the column a data-protection request actually asks about */
  retention: string;
  category: StorageCategory;
}

// ---- the keys ---------------------------------------------------------------
// One exported constant per key rather than a lookup object, so a use site reads
// `localStorage.getItem(THEME_KEY)` and the smoke check can tell an identifier from a
// literal without parsing TypeScript.

/** `GameSettings` — the whole tuned setup, and the one key that also syncs to an account */
export const SETTINGS_KEY = 'decodesim.settings.v1';
/** light / dark / follow-the-OS (`src/theme.ts`, and `index.html`'s first-paint stamp) */
export const THEME_KEY = 'decodesim.theme';
/** 3D quality preset — a property of THIS machine's GPU, so never an account setting */
export const GRAPHICS_KEY = 'decodesim.graphics';
/** 2D or 3D renderer, per device. `.v2` since the default moved to 3D (2026-09-23): a new key
 *  rather than a rewrite of the old one, so every device starts on 3D once, including those
 *  that had stored `'2d'`. The old `decodesim.view` is no longer read. */
export const VIEW_KEY = 'decodesim.view.v2';
/** which 3D camera the last match was watched from */
export const CAMERA_KEY = 'decodesim.camera';
/** the driver's own height, for the height-accurate BIOBUZZ 3D driver camera — per device */
export const DRIVER_HEIGHT_KEY = 'decodesim.driverHeight';
/** which mouse-button layout the BIOBUZZ 3D free camera uses, and its zoom direction */
export const FREE_CAM_NAV_KEY = 'decodesim.freeCamNav';
/** client-side prediction on/off — a per-device netcode preference */
export const PREDICTION_KEY = 'decodesim.prediction';
/** that the "prediction is off" notice has been shown once, so it is not shown again */
export const PREDICTION_OFF_NOTICE_KEY = 'decodesim.prediction.offNotice';
/** this tab already reloaded once for an out-of-date page file after a deploy (`main.tsx`) */
export const CHUNK_RELOAD_KEY = 'decodesim.chunkReload';
/** the OTC opening already played in this tab. Written by `index.html`'s inline script */
export const INTRO_SEEN_KEY = 'decodesim.introSeen.v1';
/** usage analytics on/off. Absent means ON — `src/analytics.ts` says why */
export const ANALYTICS_KEY = 'decodesim.analytics';
/** which games’ tutorials this device has finished, exited or turned down (comma-separated ids; legacy `1` = all) */
export const TUTORIAL_SEEN_KEY = 'decodesim.tutorial.v1';
/** which in-app announcements have been read (the last 200 ids) */
export const SEEN_ANNOUNCEMENTS_KEY = 'decodesim.seenAnnouncements.v1';
/** the friends rail was left expanded */
export const FRIENDS_PANEL_OPEN_KEY = 'decodesim.friendsPanelOpen';
/** the address of the self-hosted (LAN) server this browser last joined */
export const LAN_SERVER_KEY = 'decodesim.lanServer.v1';
/** the multiplayer room this browser is in, so a reload rejoins instead of losing the match */
export const ACTIVE_GAME_KEY = 'decodesim.activeGame.v1';
/** a ranked match the matchmaker staged for you, so a reload still finds it */
export const STAGED_MATCH_KEY = 'decodesim.stagedMatch.v1';
/** index of your solo practice runs. Each run's log sits at `PRACTICE_RUNS_KEY.<id>` */
export const PRACTICE_RUNS_KEY = 'decodesim.practice.v1';
/** index of self-hosted matches awaiting upload. Bodies at `LAN_RUNS_KEY.<id>` */
export const LAN_RUNS_KEY = 'decodesim.lanruns.v1';
/** which site banners you closed, as banner id → the revision you closed (`BannerStack.tsx`) */
export const BANNERS_DISMISSED_KEY = 'decodesim.bannersDismissed.v1';
/** the "verify your email" banner, dismissed for this tab only */
export const VERIFY_BANNER_KEY = 'decodesim.verifyBanner.v1';
/**
 * the Discord Activity instance this tab was launched into. Written ONLY inside an activity
 * embed; the launch URL carries it once and the router drops it, so a reload would otherwise
 * lose the party (`net/discordActivity.ts`)
 */
export const DISCORD_INSTANCE_KEY = 'decodesim.discordInstance.v1';
/** OTC fork: which team you follow on each tournament page, `{ [tournamentId]: team }` */
export const OTC_MY_TEAM_KEY = 'decodesim.otcMyTeam.v1';

/**
 * THE INVENTORY, in the order the privacy page prints it: `necessary` first (the ones you
 * cannot decline and still play), then `preference`, alphabetically by key inside each group.
 *
 * `retention` answers "when does this go away", because that is what a deletion request
 * asks. "Until you clear your browser data" appears a lot, and it is a real answer: nothing
 * here has a server-side expiry, because nothing here is on a server.
 */
export const STORAGE_KEYS: readonly StorageKeyEntry[] = [
  {
    key: ACTIVE_GAME_KEY,
    storage: 'local',
    category: 'necessary',
    purpose:
      'O código da sala da partida multijogador em que este navegador está, para que fechar a aba sem querer e abrir de novo volte à partida em vez de abandonar sua aliança.',
    retention: 'Removido quando a partida termina ou você sai dela.',
  },
  {
    key: DISCORD_INSTANCE_KEY,
    storage: 'session',
    category: 'necessary',
    purpose:
      'A atividade do Discord em que esta aba foi aberta, para que recarregar dentro da atividade ainda encontre o mesmo grupo. Só é gravado quando o simulador roda como Atividade do Discord.',
    retention: 'Acaba com esta aba do navegador.',
  },
  {
    key: LAN_RUNS_KEY,
    storage: 'local',
    category: 'necessary',
    purpose:
      'Partidas que este dispositivo hospedou num servidor auto-hospedado, com seus registros de entrada, esperando chegar à sua conta. O Wi-Fi do local cai bem no apito final, então a partida espera aqui até um envio dar certo.',
    retention: 'Removido depois de enviado. As últimas 40 ficam guardadas; a mais antiga sai primeiro depois disso.',
  },
  {
    key: PRACTICE_RUNS_KEY,
    storage: 'local',
    category: 'necessary',
    purpose:
      'Suas corridas de treino solo: placar, duração e o registro de entradas que reproduz a corrida. O treino solo roda neste dispositivo sem servidor olhando, então esta é a única cópia até você entrar.',
    retention:
      'As últimas 10 ficam guardadas; a mais antiga sai primeiro depois disso. Apagar uma corrida remove na hora.',
  },
  {
    key: SETTINGS_KEY,
    storage: 'local',
    category: 'necessary',
    purpose:
      'Suas montagens de robô, robôs salvos, atalhos de controle, assistências do piloto, áudio, posições iniciais e layout do celular. Logado, os mesmos valores também sincronizam com sua conta.',
    retention:
      'Até você limpar os dados do navegador, ou usar "Resetar todas as configurações" no seu perfil. Logado, a cópia sincronizada vai embora com sua conta.',
  },
  {
    key: STAGED_MATCH_KEY,
    storage: 'local',
    category: 'necessary',
    purpose:
      'Uma partida ranqueada que o matchmaker montou para você, para que recarregar entre a fila e o campo ainda a encontre.',
    retention: 'Removido quando você entra na partida, ou logo depois que ela expira.',
  },
  {
    key: VERIFY_BANNER_KEY,
    storage: 'session',
    category: 'necessary',
    purpose: 'Que você dispensou o aviso de "confirme seu e-mail", para ele continuar dispensado.',
    retention: 'Acaba com esta aba do navegador.',
  },
  {
    key: CHUNK_RELOAD_KEY,
    storage: 'session',
    category: 'necessary',
    purpose:
      'De qual versão do site esta aba recarregou por último para pegar uma nova, para que um arquivo faltando não faça ela recarregar para sempre.',
    retention: 'Acaba com esta aba do navegador.',
  },
  {
    key: INTRO_SEEN_KEY,
    storage: 'session',
    category: 'necessary',
    purpose: 'Que a abertura da OTC já passou nesta aba, para ela não tocar de novo a cada recarga.',
    retention: 'Acaba com esta aba do navegador.',
  },
  {
    key: ANALYTICS_KEY,
    storage: 'local',
    category: 'preference',
    purpose:
      'Se as estatísticas de uso anônimas estão ligadas. Ausente significa ligado, porque a medição não usa cookies e não carrega identificadores; a chave fica abaixo.',
    retention: 'Até você limpar os dados do navegador.',
  },
  {
    key: BANNERS_DISMISSED_KEY,
    storage: 'local',
    category: 'preference',
    purpose:
      'Quais avisos do site (bugs conhecidos, comunicados) você fechou, para que um fechado continue fechado. Um aviso editado aparece de novo.',
    retention: 'Até você limpar os dados do navegador. Os registros de avisos que já acabaram são descartados.',
  },
  {
    key: CAMERA_KEY,
    storage: 'local',
    category: 'preference',
    purpose: 'De qual câmera 3D você assistiu a uma partida por último.',
    retention: 'Até você limpar os dados do navegador.',
  },
  {
    key: DRIVER_HEIGHT_KEY,
    storage: 'local',
    category: 'preference',
    purpose:
      'Sua altura, se você informou, para colocar a câmera 3D do piloto do BIOBUZZ na altura real dos seus olhos. Guardada por dispositivo, já que a pessoa na frente da tela não é um dado da conta.',
    retention: 'Até você limpar os dados do navegador, ou usar o botão "Limpar" da configuração.',
  },
  {
    key: FREE_CAM_NAV_KEY,
    storage: 'local',
    category: 'preference',
    purpose: 'Qual layout de botões do mouse a câmera 3D livre usa, e para que lado a rodinha dá zoom.',
    retention: 'Até você limpar os dados do navegador.',
  },
  {
    key: FRIENDS_PANEL_OPEN_KEY,
    storage: 'local',
    category: 'preference',
    purpose: 'Se a barra de amigos está aberta.',
    retention: 'Até você limpar os dados do navegador.',
  },
  {
    key: GRAPHICS_KEY,
    storage: 'local',
    category: 'preference',
    purpose:
      'A predefinição de qualidade 3D desta máquina. Guardada por dispositivo e não por conta, porque a placa de vídeo é do computador na sua frente.',
    retention: 'Até você limpar os dados do navegador.',
  },
  {
    key: LAN_SERVER_KEY,
    storage: 'local',
    category: 'preference',
    purpose: 'O endereço do servidor auto-hospedado em que você entrou por último, para você poder voltar.',
    retention: 'Até você limpar os dados do navegador, ou sair do servidor auto-hospedado.',
  },
  {
    key: PREDICTION_KEY,
    storage: 'local',
    category: 'preference',
    purpose:
      'Se o cliente prevê seu robô entre as atualizações do servidor. Uma configuração de sensação por dispositivo, não da conta.',
    retention: 'Até você limpar os dados do navegador.',
  },
  {
    key: PREDICTION_OFF_NOTICE_KEY,
    storage: 'local',
    category: 'preference',
    purpose: 'Que a explicação de "previsão desligada" já foi mostrada uma vez.',
    retention: 'Até você limpar os dados do navegador.',
  },
  {
    key: SEEN_ANNOUNCEMENTS_KEY,
    storage: 'local',
    category: 'preference',
    purpose:
      'Quais comunicados do app você já leu, como uma lista dos últimos 200 IDs. Funciona sem login, por isso não fica na sua conta.',
    retention: 'Até você limpar os dados do navegador.',
  },
  {
    key: THEME_KEY,
    storage: 'local',
    category: 'preference',
    purpose:
      'Claro, escuro ou seguir o sistema. Lido antes do primeiro desenho, para a página não piscar no tema errado.',
    retention: 'Até você limpar os dados do navegador.',
  },
  {
    key: TUTORIAL_SEEN_KEY,
    storage: 'local',
    category: 'preference',
    purpose:
      'Quais tutoriais de jogo você terminou, deixou ou recusou neste dispositivo, para o cartão de primeira vez daquele jogo não aparecer de novo.',
    retention: 'Até você limpar os dados do navegador.',
  },
  {
    key: VIEW_KEY,
    storage: 'local',
    category: 'preference',
    purpose: 'Se as partidas são desenhadas em 2D ou 3D neste dispositivo.',
    retention: 'Até você limpar os dados do navegador.',
  },
  // ---- OTC fork (src/ui/Tournament.tsx), kept together at the end so upstream merges stay clean
  {
    key: OTC_MY_TEAM_KEY,
    storage: 'local',
    category: 'preference',
    purpose:
      'Qual equipe você escolheu acompanhar em cada página de torneio da OTC, para as partidas dela ficarem filtradas e destacadas quando você voltar.',
    retention: 'Até você limpar os dados do navegador.',
  },
];

/** the entries in one category, in registry order — what the inventory table groups by */
export function storageKeysIn(category: StorageCategory): readonly StorageKeyEntry[] {
  return STORAGE_KEYS.filter((e) => e.category === category);
}

/**
 * Every category, in the order the page shows them — INCLUDING the empty one.
 *
 * The page prints "None" against a category with no entries rather than hiding it, which is
 * the whole reason `analytics` is worth listing: a visitor looking for the tracking keys gets
 * an answer instead of an absence, and if somebody later adds one it appears there by
 * construction rather than by anyone remembering to update the copy.
 */
export const STORAGE_CATEGORY_ORDER: readonly StorageCategory[] = [
  'necessary',
  'preference',
  'analytics',
];

/** the category heading, and one line saying what the group means */
export const STORAGE_CATEGORY_LABEL: Record<StorageCategory, string> = {
  necessary: 'Necessárias para jogar',
  preference: 'Suas preferências',
  analytics: 'Estatísticas de uso',
};

export const STORAGE_CATEGORY_BLURB: Record<StorageCategory, string> = {
  necessary: 'Sem elas, o que você pediu não funciona. Não são rastreamento.',
  preference: 'Escolhas que você fez, lembradas neste dispositivo. Nada aqui é necessário para jogar.',
  analytics: 'Medição de como o app é usado.',
};
