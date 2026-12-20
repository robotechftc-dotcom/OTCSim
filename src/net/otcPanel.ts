/**
 * OTC — the STATE OPERATOR'S PANEL (`/torneio/painel`). Fork-only (docs/otc.md).
 *
 * An operator registered on Robotech's roster (0902) with a state (0904) gets a panel over the
 * tournaments she operates: the teams that took part, every registration, the competition, the
 * results, announcements to the teams and CSV reports. Robotech sees every tournament.
 *
 * Pure and DOM-free: the server builds `OtcPanelData` from the documents (`operatorPanel`), the
 * client draws it and words the chart and the reports from it, and `scripts/otcsmoke.ts` holds
 * both halves.
 */
import { finalStandings, rankings, type OtcKind, type OtcRegStatus, type OtcStatus, type OtcTournament } from './otcTournament';

/** the 27 federative units, in the order a Brazilian reads a state list (by name) */
export const BR_STATES: readonly { uf: string; name: string }[] = [
  { uf: 'AC', name: 'Acre' },
  { uf: 'AL', name: 'Alagoas' },
  { uf: 'AP', name: 'Amapá' },
  { uf: 'AM', name: 'Amazonas' },
  { uf: 'BA', name: 'Bahia' },
  { uf: 'CE', name: 'Ceará' },
  { uf: 'DF', name: 'Distrito Federal' },
  { uf: 'ES', name: 'Espírito Santo' },
  { uf: 'GO', name: 'Goiás' },
  { uf: 'MA', name: 'Maranhão' },
  { uf: 'MT', name: 'Mato Grosso' },
  { uf: 'MS', name: 'Mato Grosso do Sul' },
  { uf: 'MG', name: 'Minas Gerais' },
  { uf: 'PA', name: 'Pará' },
  { uf: 'PB', name: 'Paraíba' },
  { uf: 'PR', name: 'Paraná' },
  { uf: 'PE', name: 'Pernambuco' },
  { uf: 'PI', name: 'Piauí' },
  { uf: 'RJ', name: 'Rio de Janeiro' },
  { uf: 'RN', name: 'Rio Grande do Norte' },
  { uf: 'RS', name: 'Rio Grande do Sul' },
  { uf: 'RO', name: 'Rondônia' },
  { uf: 'RR', name: 'Roraima' },
  { uf: 'SC', name: 'Santa Catarina' },
  { uf: 'SP', name: 'São Paulo' },
  { uf: 'SE', name: 'Sergipe' },
  { uf: 'TO', name: 'Tocantins' },
];

/** a valid UF ("se" → "SE"), or null for anything else, the empty string included */
export function cleanUf(raw: unknown): string | null {
  const v = String(raw ?? '').trim().toUpperCase();
  return BR_STATES.some((s) => s.uf === v) ? v : null;
}

export const stateName = (uf: string | null | undefined): string | null => BR_STATES.find((s) => s.uf === uf)?.name ?? null;

/** an announcement's text: trimmed, control characters out (newlines kept), capped */
export const OTC_ANNOUNCE_MAX = 500;
export function cleanAnnouncement(raw: unknown): string {
  // eslint-disable-next-line no-control-regex
  return String(raw ?? '').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').trim().slice(0, OTC_ANNOUNCE_MAX).trim();
}

// ---------------------------------------------------------------------------------------
// the panel's data
// ---------------------------------------------------------------------------------------

export interface OtcPanelTournament {
  id: string;
  name: string;
  kind: OtcKind;
  official: boolean;
  season: string;
  status: OtcStatus;
  registrationOpen: boolean;
  teams: number;
  pending: number;
  matchesDone: number;
  matchesTotal: number;
  createdAt: string;
}

export interface OtcPanelRegistration {
  tournamentId: string;
  tournamentName: string;
  /** whether the operator can still approve or reject it (before the schedule) */
  open: boolean;
  userId: string;
  number: number;
  name: string;
  status: OtcRegStatus;
  reason?: string;
  at: string;
}

export interface OtcPanelEntry {
  tournamentId: string;
  tournamentName: string;
  status: OtcStatus;
  /** final classification when it ended, else the qualification rank once a match counted; null before */
  rank: number | null;
  played: number;
  wins: number;
  losses: number;
  ties: number;
}

export interface OtcPanelTeam {
  number: number;
  /** the name of its most recent entry */
  name: string;
  entries: OtcPanelEntry[];
  played: number;
  wins: number;
  losses: number;
  ties: number;
  /** the best rank across entries (null: none yet) */
  best: number | null;
}

export interface OtcPanelResult {
  tournamentId: string;
  tournamentName: string;
  season: string;
  official: boolean;
  status: OtcStatus;
  /** true: the final classification; false: the qualification ranking so far */
  final: boolean;
  rows: { rank: number; number: number; name: string }[];
}

export interface OtcPanelData {
  tournaments: OtcPanelTournament[];
  /** every registration, newest first */
  registrations: OtcPanelRegistration[];
  /** every team that entered (an approved place), by number */
  teams: OtcPanelTeam[];
  results: OtcPanelResult[];
  /** the people who drove in a played match, by display name */
  competitors: number;
}

export interface OtcAnnouncement {
  id: string;
  /** null: every tournament the author operates */
  tournamentId: string | null;
  tournamentName: string | null;
  author: string;
  message: string;
  recipients: number;
  at: string;
}

/** what `GET /api/otc/painel` answers */
export interface OtcPanelResponse {
  /** `state` is the first of `states` (0908); `states` is absent from an older server */
  me: { name: string; admin: boolean; state: string | null; states?: string[] };
  panel: OtcPanelData;
  announcements: OtcAnnouncement[];
}

/** the panel over these tournaments (the ones the caller operates, or every one for Robotech) */
export function operatorPanel(ts: OtcTournament[]): OtcPanelData {
  const tournaments: OtcPanelTournament[] = [];
  const registrations: OtcPanelRegistration[] = [];
  const results: OtcPanelResult[] = [];
  const teams = new Map<number, OtcPanelTeam & { lastAt: string }>();
  const drivers = new Set<string>();

  for (const t of ts) {
    const done = t.matches.filter((m) => m.status === 'done');
    tournaments.push({
      id: t.id,
      name: t.name,
      kind: t.kind,
      official: t.official === true,
      season: t.season,
      status: t.status,
      registrationOpen: t.registrationOpen,
      teams: t.teams.length,
      pending: t.registrations.filter((r) => r.status === 'pending').length,
      matchesDone: done.length,
      matchesTotal: t.matches.length,
      createdAt: t.createdAt,
    });
    for (const r of t.registrations) {
      registrations.push({
        tournamentId: t.id,
        tournamentName: t.name,
        open: t.status === 'setup',
        userId: r.userId,
        number: r.number,
        name: r.name,
        status: r.status,
        ...(r.reason ? { reason: r.reason } : {}),
        at: r.at,
      });
    }
    for (const m of done) for (const p of m.result?.players ?? []) if (p.name) drivers.add(p.name);

    const ranks = rankings(t);
    const final = finalStandings(t);
    const rankOf = (n: number): number | null => {
      const f = final?.find((x) => x.number === n);
      if (f) return f.rank;
      const r = ranks.find((x) => x.number === n);
      return r && r.played > 0 ? r.rank : null;
    };
    const at = t.createdAt;
    for (const x of t.teams) {
      const r = ranks.find((y) => y.number === x.number);
      const entry: OtcPanelEntry = {
        tournamentId: t.id,
        tournamentName: t.name,
        status: t.status,
        rank: rankOf(x.number),
        played: r?.played ?? 0,
        wins: r?.wins ?? 0,
        losses: r?.losses ?? 0,
        ties: r?.ties ?? 0,
      };
      let team = teams.get(x.number);
      if (!team) {
        team = { number: x.number, name: x.name, entries: [], played: 0, wins: 0, losses: 0, ties: 0, best: null, lastAt: at };
        teams.set(x.number, team);
      } else if (at > team.lastAt) {
        team.name = x.name;
        team.lastAt = at;
      }
      team.entries.push(entry);
      team.played += entry.played;
      team.wins += entry.wins;
      team.losses += entry.losses;
      team.ties += entry.ties;
      if (entry.rank !== null && (team.best === null || entry.rank < team.best)) team.best = entry.rank;
    }

    const rows = final
      ? final.map((s) => ({ rank: s.rank, number: s.number, name: s.name }))
      : ranks.some((r) => r.played > 0)
        ? ranks.map((r) => ({ rank: r.rank, number: r.number, name: r.name }))
        : [];
    if (rows.length) {
      results.push({
        tournamentId: t.id,
        tournamentName: t.name,
        season: t.season,
        official: t.official === true,
        status: t.status,
        final: !!final,
        rows,
      });
    }
  }

  registrations.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.number - b.number));
  return {
    tournaments,
    registrations,
    teams: [...teams.values()].sort((a, b) => a.number - b.number).map(({ lastAt: _, ...x }) => x),
    results,
    competitors: drivers.size,
  };
}

// ---------------------------------------------------------------------------------------
// the dashboard: counts and the weekly chart
// ---------------------------------------------------------------------------------------

export interface OtcPanelCounts {
  /** distinct team numbers with a live (pending or approved) registration */
  teams: number;
  approved: number;
  pending: number;
  competitors: number;
}

export function panelCounts(p: OtcPanelData): OtcPanelCounts {
  const live = new Set(p.registrations.filter((r) => r.status !== 'rejected').map((r) => r.number));
  return {
    teams: live.size,
    approved: p.registrations.filter((r) => r.status === 'approved').length,
    pending: p.registrations.filter((r) => r.status === 'pending').length,
    competitors: p.competitors,
  };
}

const WEEK_MS = 7 * 24 * 3600 * 1000;

/**
 * Registrations per week, the last `weeks` weeks ending at `nowMs` (oldest first). A
 * registration counts in the week of its LAST submission (`at`), rejected ones included: the
 * chart is how many applications came in, not how many stood.
 */
export function weeklyRegistrations(
  regs: Pick<OtcPanelRegistration, 'at'>[],
  nowMs: number,
  weeks = 8,
): { start: number; count: number }[] {
  const out = Array.from({ length: weeks }, (_, i) => ({ start: nowMs - (weeks - i) * WEEK_MS, count: 0 }));
  for (const r of regs) {
    const t = Date.parse(r.at);
    if (!Number.isFinite(t) || t > nowMs) continue;
    const back = Math.floor((nowMs - t) / WEEK_MS);
    if (back < weeks) out[weeks - 1 - back].count++;
  }
  return out;
}

// ---------------------------------------------------------------------------------------
// reports
// ---------------------------------------------------------------------------------------

/** one CSV cell: quoted when it must be, a leading = + - @ neutralised (spreadsheet formulas) */
function cell(v: string | number | null): string {
  let s = v === null ? '' : String(v);
  if (/^[=+\-@]/.test(s)) s = `'${s}`;
  return /[",;\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** rows → CSV with a `;` separator (what a pt-BR spreadsheet opens), CRLF line ends */
export function toCsv(rows: (string | number | null)[][]): string {
  return rows.map((r) => r.map(cell).join(';')).join('\r\n') + '\r\n';
}

const REG_LABEL: Record<OtcRegStatus, string> = { pending: 'Em análise', approved: 'Aprovada', rejected: 'Recusada' };
export const regLabel = (s: OtcRegStatus): string => REG_LABEL[s];

export type OtcReport = 'equipes' | 'inscricoes' | 'resultados';

export function panelReport(p: OtcPanelData, which: OtcReport): string {
  if (which === 'equipes') {
    return toCsv([
      ['Número', 'Equipe', 'Torneios', 'Partidas', 'Vitórias', 'Derrotas', 'Empates', 'Melhor colocação'],
      ...p.teams.map((t) => [t.number, t.name, t.entries.length, t.played, t.wins, t.losses, t.ties, t.best]),
    ]);
  }
  if (which === 'inscricoes') {
    return toCsv([
      ['Torneio', 'Número', 'Equipe', 'Situação', 'Motivo', 'Enviada em'],
      ...p.registrations.map((r) => [r.tournamentName, r.number, r.name, REG_LABEL[r.status], r.reason ?? '', r.at]),
    ]);
  }
  return toCsv([
    ['Torneio', 'Temporada', 'Tipo', 'Classificação', 'Posição', 'Número', 'Equipe'],
    ...p.results.flatMap((r) =>
      r.rows.map((x) => [r.tournamentName, r.season, r.official ? 'Oficial' : 'Amistoso', r.final ? 'Final' : 'Parcial', x.rank, x.number, x.name]),
    ),
  ]);
}
