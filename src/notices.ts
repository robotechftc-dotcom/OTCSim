/**
 * PLAYER NOTICES — what a moderator did, told to the people it was done to or for.
 *
 * The shared vocabulary for migration 0057's inbox: the server writes FACTS (`data`) and a
 * moderator's own words (`message`); this module words them. Pure and DOM-free, so the server,
 * the client and `npm test` agree on what every kind means, and the copy can change without
 * rewriting rows already sent.
 *
 * THE SHAPE IS TAKEN FROM WHAT OTHER GAMES SETTLED ON:
 *   - the PENALIZED player is told what happened, what it cost and for how long, the moment
 *     they are back in the client (Riot's in-client penalty notice);
 *   - a REPORTER is told when their report led to action (Overwatch, League, VALORANT), and,
 *     like Epic's "My reports", can see each report's status — including "no action";
 *   - a rating lost to a wrong result is GIVEN BACK and the player is shown the exact amount
 *     (VALORANT's ranked rollback, lichess's refund). A refund never takes rating from anyone.
 *
 * What a reporter is NOT told is the size of somebody else's penalty: that is between the
 * penalized player and the moderators, here as in every one of those games.
 */
import { REPORT_LABELS, type ReportReason } from './report';
import { tierOf } from './standing';
import { SEASONS } from './seasons';
import { RANKED_PLACEMENT } from './config';
import { stateName } from './net/otcPanel';

export const NOTICE_KINDS = [
  /** to every player in a match whose score a moderator corrected */
  'match.corrected',
  /** to the filer of a misscore claim */
  'misscore.upheld',
  'misscore.rejected',
  /** to each player who reported someone, once a moderator has ruled */
  'report.actioned',
  'report.closed',
  /** to the reported player when the reports are upheld */
  'penalty',
  /** to a player whose standing a moderator edited by hand */
  'standing.edited',
  /** to every player whose rating a recalculation of the act moved (`server/ratingRecalc.ts`) */
  'rating.recalculated',
  /** OTC fork: a state operator's announcement to the teams of her tournaments (server/otc.ts) */
  'otc.announce',
  /** OTC fork: the admin approved / rejected this account's state change request (0907) */
  'state.approved',
  'state.rejected',
] as const;

export type NoticeKind = (typeof NOTICE_KINDS)[number];

export const isNoticeKind = (v: unknown): v is NoticeKind =>
  typeof v === 'string' && (NOTICE_KINDS as readonly string[]).includes(v);

/** a moderator's message to a player: long enough to explain a decision, short enough that it
 *  is read. Capped again at the API boundary. */
export const NOTICE_MESSAGE_MAX = 500;

/** a moderator's message as stored: trimmed, control characters out (newlines kept), capped,
 *  and null when there is nothing left — so an empty box never sends an empty quote. */
export function cleanMessage(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const s = raw.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').trim().slice(0, NOTICE_MESSAGE_MAX).trim();
  return s ? s : null;
}

/** one notice as the API serves it */
export interface Notice {
  id: string;
  kind: string;
  game: string | null;
  data: Record<string, unknown>;
  message: string | null;
  createdAt: string;
  readAt: string | null;
}

export interface Score2 {
  red: number;
  blue: number;
}

/** what a notice says about the match it concerns */
export interface MatchRef {
  /** when it was played (ISO) */
  at?: string | null;
  mode?: string | null;
  ranked?: boolean | null;
}

/** a standing charge, as the player is told it */
export interface StandingCost {
  points: number;
  scoreAfter: number;
  cooldownMin: number;
  ratingCharge: number;
}

export interface MatchCorrectedData extends MatchRef {
  alliance: 'red' | 'blue';
  before: Score2;
  after: Score2;
  /** rating given back by this correction, 0 for none */
  refund: number;
}

export interface MisscoreData extends MatchRef {
  /** the latest correction of that match, when there is one */
  corrected?: { before: Score2; after: Score2 } | null;
  /** what filing it cost, when the moderator found it was filed in bad faith */
  cost?: StandingCost | null;
}

export interface ReportOutcomeData {
  /** the name the reported player had when the ruling was made */
  subject: string;
  reasons: string[];
}

export interface PenaltyData extends StandingCost {
  reasons: string[];
  /** distinct players whose reports were upheld */
  reporters: number;
}

export interface StandingEditedData {
  scoreBefore: number;
  scoreAfter: number;
  pardoned: number;
  /** 'cleared', a new lock in minutes, or null when the lock was left alone */
  lock: 'cleared' | number | null;
}

/** a recalculation moved this board's rating */
export interface RatingRecalculatedData {
  mode: '1v1' | '2v2';
  before: number;
  after: number;
}

export type MatchResult = 'win' | 'loss' | 'tie';

/** an alliance's result for a pair of totals. A tie is nobody's win, as in the sim. */
export function resultOf(alliance: 'red' | 'blue', s: Score2): MatchResult {
  const mine = alliance === 'red' ? s.red : s.blue;
  const theirs = alliance === 'red' ? s.blue : s.red;
  return mine > theirs ? 'win' : mine < theirs ? 'loss' : 'tie';
}

const RESULT_RANK: Record<MatchResult, number> = { loss: 0, tie: 1, win: 2 };

/**
 * RATING GIVEN BACK to one player when a correction changes a ranked result.
 *
 * The rating a match produced was computed from the score it was ORIGINALLY recorded with, so
 * that is the `original` to compare against, not whatever an earlier correction left. A player
 * whose corrected result is better than that, and who lost rating in the match, gets the loss
 * back. Nobody is charged: a misscore is the sim's fault, not the other alliance's, so a player
 * who was wrongly handed a win keeps the rating (VALORANT and lichess refund the loser and leave
 * the winner alone for the same reason). Re-rating properly is not possible: Glicko-2 is
 * sequential and every match since was rated against these numbers.
 */
export function ratingRefund(
  p: { alliance: 'red' | 'blue'; ratingBefore: number | null; ratingAfter: number | null },
  original: Score2,
  corrected: Score2,
): number {
  if (p.ratingBefore === null || p.ratingAfter === null) return 0;
  const lost = Math.round(p.ratingBefore - p.ratingAfter);
  if (!(lost > 0)) return 0;
  return RESULT_RANK[resultOf(p.alliance, corrected)] > RESULT_RANK[resultOf(p.alliance, original)] ? lost : 0;
}

/** "30 minutes", "2 hours", "3 days" — a lock as a person says it. `lockRemaining` stops at
 *  hours and would call a week "168 hours". */
export function durationWords(min: number): string {
  const m = Math.max(1, Math.round(min));
  if (m < 60) return `${m} minuto${m === 1 ? '' : 's'}`;
  if (m < 1440) {
    const h = Math.round(m / 60);
    return `${h} hora${h === 1 ? '' : 's'}`;
  }
  const d = Math.round(m / 1440);
  return `${d} dia${d === 1 ? '' : 's'}`;
}

const gameName = (id: string | null): string | null => SEASONS.find((s) => s.key === id)?.name ?? null;
const scoreWords = (s: Score2): string => `Vermelha ${s.red}, Azul ${s.blue}`;
const reasonWords = (reasons: string[]): string =>
  reasons.map((r) => REPORT_LABELS[r as ReportReason] ?? r).join(', ');
const num = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const score2 = (v: unknown): Score2 | null => {
  const o = v as Partial<Score2> | null;
  return o && typeof o.red === 'number' && typeof o.blue === 'number' ? { red: o.red, blue: o.blue } : null;
};

/** the cost lines shared by a penalty and a smitten claim */
function costLines(c: Partial<StandingCost>): string[] {
  const out: string[] = [];
  const points = num(c.points);
  if (points > 0) {
    const after = num(c.scoreAfter);
    out.push(`Reputação −${points}, agora ${after} (${tierOf(after).name}).`);
  }
  if (num(c.cooldownMin) > 0) out.push(`O ranqueado está bloqueado por ${durationWords(num(c.cooldownMin))}.`);
  if (num(c.ratingCharge) > 0) out.push(`−${num(c.ratingCharge)} de rating na sua escada ranqueada mais recente.`);
  return out;
}

export type NoticeTone = 'good' | 'bad' | 'info';

export interface NoticeView {
  title: string;
  /** game · mode · date, when the notice is about one match */
  meta: string | null;
  lines: string[];
  tone: NoticeTone;
}

/**
 * Word one notice. Null for a kind this build does not know (a newer server), which the client
 * skips rather than rendering a blank card.
 */
export function noticeView(
  n: Pick<Notice, 'kind' | 'game' | 'data'>,
  fmtDate: (iso: string) => string = (iso) =>
    new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
): NoticeView | null {
  const d = (n.data ?? {}) as Record<string, unknown>;
  const matchMeta = (): string | null => {
    const parts: string[] = [];
    const mode = typeof d.mode === 'string' ? d.mode : null;
    if (mode) parts.push(`${d.ranked === true ? 'Ranqueada' : d.ranked === false ? 'Personalizada' : ''} ${mode}`.trim());
    const g = gameName(n.game);
    if (g) parts.push(g);
    if (typeof d.at === 'string' && d.at) parts.push(fmtDate(d.at));
    return parts.length ? parts.join(' · ') : null;
  };

  switch (n.kind) {
    case 'match.corrected': {
      const before = score2(d.before);
      const after = score2(d.after);
      const alliance = d.alliance === 'blue' ? 'blue' : 'red';
      if (!before || !after) return null;
      const was = resultOf(alliance, before);
      const now = resultOf(alliance, after);
      const refund = num(d.refund);
      const lines = [`${scoreWords(before)} → ${scoreWords(after)}.`];
      if (now !== was) {
        lines.push(
          now === 'win'
            ? 'Agora você está registrado como vencedor.'
            : now === 'loss'
              ? 'Agora você está registrado como perdedor.'
              : 'Agora está registrado como empate.',
        );
      }
      if (refund > 0) lines.push(`+${refund} de rating devolvido pela derrota.`);
      else if (d.ranked === true && now !== was) lines.push('Seu rating fica onde estava.');
      return {
        title: 'O placar de uma partida foi corrigido',
        meta: matchMeta(),
        lines,
        tone: refund > 0 || RESULT_RANK[now] > RESULT_RANK[was] ? 'good' : 'info',
      };
    }
    case 'misscore.upheld': {
      const c = d.corrected as { before?: unknown; after?: unknown } | null | undefined;
      const before = score2(c?.before);
      const after = score2(c?.after);
      return {
        title: 'Sua reclamação de placar errado foi aceita',
        meta: matchMeta(),
        lines: [
          before && after
            ? `O placar foi corrigido: ${scoreWords(before)} → ${scoreWords(after)}.`
            : 'Um moderador concordou que o placar estava errado.',
          'Obrigado pela denúncia.',
        ],
        tone: 'good',
      };
    }
    case 'misscore.rejected': {
      const cost = (d.cost ?? null) as Partial<StandingCost> | null;
      const charged = cost ? costLines(cost) : [];
      return {
        title: 'Sua reclamação de placar errado foi rejeitada',
        meta: matchMeta(),
        lines: [
          'Um moderador conferiu o replay. O placar registrado continua valendo.',
          ...(charged.length ? ['A reclamação foi considerada de má-fé.', ...charged] : []),
        ],
        tone: charged.length ? 'bad' : 'info',
      };
    }
    case 'report.actioned': {
      const subject = typeof d.subject === 'string' && d.subject ? d.subject : 'um jogador';
      const reasons = Array.isArray(d.reasons) ? (d.reasons as string[]) : [];
      return {
        title: 'Um jogador que você denunciou foi punido',
        meta: null,
        lines: [
          `Um moderador analisou sua denúncia contra ${subject}${reasons.length ? ` (${reasonWords(reasons)})` : ''} e tomou providências.`,
          'Obrigado pela denúncia.',
        ],
        tone: 'good',
      };
    }
    case 'report.closed': {
      const subject = typeof d.subject === 'string' && d.subject ? d.subject : 'um jogador';
      const reasons = Array.isArray(d.reasons) ? (d.reasons as string[]) : [];
      return {
        title: 'Sua denúncia foi analisada',
        meta: null,
        lines: [
          `Um moderador analisou sua denúncia contra ${subject}${reasons.length ? ` (${reasonWords(reasons)})` : ''} e não tomou providências.`,
        ],
        tone: 'info',
      };
    }
    case 'penalty': {
      const reasons = Array.isArray(d.reasons) ? (d.reasons as string[]) : [];
      const n2 = num(d.reporters);
      const who = n2 > 1 ? `${n2} jogadores` : 'outro jogador';
      return {
        title: 'As denúncias contra você foram aceitas',
        meta: null,
        lines: [
          `Um moderador analisou denúncias de ${who}${reasons.length ? ` (${reasonWords(reasons)})` : ''} e as aceitou.`,
          ...costLines(d as Partial<StandingCost>),
          'Partidas ranqueadas limpas e o tempo recuperam a reputação.',
        ],
        tone: 'bad',
      };
    }
    case 'standing.edited': {
      const before = num(d.scoreBefore);
      const after = num(d.scoreAfter);
      const pardoned = num(d.pardoned);
      const lines: string[] = [];
      if (after !== before) lines.push(`Reputação ${before} → ${after} (${tierOf(after).name}).`);
      if (pardoned > 0) {
        lines.push(`${pardoned} penalidade${pardoned === 1 ? ' não conta mais' : 's não contam mais'} contra você.`);
      }
      if (d.lock === 'cleared') lines.push('Seu bloqueio no ranqueado foi retirado.');
      else if (typeof d.lock === 'number' && d.lock > 0) lines.push(`O ranqueado está bloqueado por ${durationWords(d.lock)}.`);
      const better = after > before || pardoned > 0 || d.lock === 'cleared';
      const worse = after < before || (typeof d.lock === 'number' && d.lock > 0);
      return {
        title:
          after > before
            ? 'Um moderador restaurou sua reputação'
            : after < before
              ? 'Um moderador reduziu sua reputação'
              : 'Um moderador analisou sua reputação',
        meta: null,
        lines,
        tone: worse ? 'bad' : better ? 'good' : 'info',
      };
    }
    case 'rating.recalculated': {
      const before = num(d.before);
      const after = num(d.after);
      const mode = d.mode === '2v2' ? '2v2' : '1v1';
      const g = gameName(n.game);
      return {
        title: 'Os ratings do ranqueado foram recalculados',
        meta: g ? `Ranqueado ${mode} · ${g}` : `Ranqueado ${mode}`,
        lines: [
          `Seu rating ${mode}: ${before} → ${after}.`,
          'Toda partida ranqueada deste ato foi recalculada com as novas regras: as primeiras partidas de um jogador não mexem mais tanto no rating.',
          `Para aparecer no ranking agora você precisa de ${RANKED_PLACEMENT[mode]} partidas ${mode}.`,
        ],
        tone: after > before ? 'good' : 'info',
      };
    }
    case 'otc.announce': {
      // the words are the operator's own, in `message` (shown verbatim under the card)
      const from = typeof d.from === 'string' && d.from ? d.from : null;
      const tournament = typeof d.tournament === 'string' && d.tournament ? d.tournament : null;
      return {
        title: tournament ? `Comunicado: ${tournament}` : 'Comunicado da operadora',
        meta: from ? `Torneio OTC · ${from}` : 'Torneio OTC',
        lines: ['A operadora enviou esta mensagem a todas as equipes do torneio.'],
        tone: 'info',
      };
    }
    case 'state.approved':
    case 'state.rejected': {
      // the admin's note, if any, is `message` (shown verbatim under the card)
      const to = typeof d.to === 'string' ? (stateName(d.to) ?? d.to) : null;
      const from = typeof d.from === 'string' ? (stateName(d.from) ?? d.from) : null;
      const approved = n.kind === 'state.approved';
      return {
        title: approved ? 'Troca de estado aprovada' : 'Troca de estado recusada',
        meta: 'Conta',
        lines: [
          approved
            ? `Seu estado agora é ${to ?? 'o que você pediu'}.`
            : `Seu estado continua ${from ?? 'o mesmo'}. O pedido para ${to ?? 'outro estado'} foi recusado.`,
        ],
        tone: approved ? 'good' : 'info',
      };
    }
    default:
      return null;
  }
}

/** one report this account FILED, as `GET /api/user/reports` serves it (Epic's "My reports") */
export interface FiledReport {
  /** a report about a PLAYER, or a misscore claim about a match */
  kind: 'player' | 'score';
  id: string;
  /** the reported player's name; null for a misscore claim */
  subject: string | null;
  /** the category of a player report; null for a misscore claim */
  reason: string | null;
  game: string;
  status: string;
  createdAt: string;
  reviewedAt: string | null;
  /** standing taken for a claim filed in bad faith */
  smite?: number;
}

/** what a filed report's status means to the person who filed it */
export function filedStatus(r: Pick<FiledReport, 'kind' | 'status' | 'smite'>): { label: string; tone: NoticeTone | 'open' } {
  if (r.status === 'open') return { label: 'Aguardando análise', tone: 'open' };
  if (r.kind === 'player') {
    return r.status === 'reviewed' ? { label: 'Providência tomada', tone: 'good' } : { label: 'Sem providência', tone: 'info' };
  }
  if (r.status === 'upheld') return { label: 'Aceita', tone: 'good' };
  return (r.smite ?? 0) > 0 ? { label: 'Rejeitada, reputação cobrada', tone: 'bad' } : { label: 'Rejeitada', tone: 'info' };
}

/** what a filed report is about, in one line */
export function filedWhat(r: Pick<FiledReport, 'kind' | 'subject' | 'reason'>): string {
  if (r.kind === 'score') return 'Placar errado';
  const reason = r.reason ? REPORT_LABELS[r.reason as ReportReason] ?? r.reason : null;
  return `${r.subject ?? 'Um jogador'}${reason ? `: ${reason}` : ''}`;
}
