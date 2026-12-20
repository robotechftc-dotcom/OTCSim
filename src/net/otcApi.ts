/**
 * OTC tournaments — the client's calls to `/api/otc…` (server/otc.ts). Fork-only.
 * Every call carries the signed-in account's token when there is one: the server decides what
 * this account may see and do (Robotech admin, operator, referee, team).
 */
import { gameServerHttpUrl } from './env';
import { getAuthToken } from '../lib/authClient';
import { OTC_MY_TEAM_KEY } from '../storageKeys';
import type { OtcNacionalView, OtcSummary, OtcView } from './otcTournament';
import type { OtcPanelResponse } from './otcPanel';

/** a tournament room as the referee sees it (mirrors `OtcRoomState` in server/otc.ts) */
export interface OtcRoomState {
  phase: 'lobby' | 'playing' | 'done';
  players: { userId: string; name: string; alliance: 'red' | 'blue'; connected: boolean }[];
  timeLeft?: number;
}

export interface OtcAccountTeam {
  number: number;
  name: string;
}

export interface OtcListMe {
  signedIn: boolean;
  admin: boolean;
  team: OtcAccountTeam | null;
  /**
   * the state panel is open to this account (a roster operator, or Robotech); absent from an
   * older server. `states` (0908) is absent from a server older than operator state lists.
   */
  panel?: { state: string | null; states?: string[] } | null;
  /** this account's state (`profiles.state`, a UF; null = not chosen); absent from an older server */
  state?: string | null;
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const base = gameServerHttpUrl();
  if (!base) throw new Error('Este site não tem servidor do jogo configurado.');
  const token = await getAuthToken().catch(() => null);
  const headers: Record<string, string> = { ...(init.headers as Record<string, string> | undefined) };
  if (token) headers.authorization = `Bearer ${token}`;
  let res: Response;
  try {
    res = await fetch(base + path, { ...init, headers });
  } catch {
    throw new Error('Não consegui falar com o servidor. Tente de novo em alguns segundos.');
  }
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(body.error || `O servidor respondeu ${res.status}.`);
  return body as T;
}

/** a season's Nacional as the server shows it to this account (`mine`: did my account qualify; null while hidden) */
export type OtcNacional = OtcNacionalView & { mine?: boolean | null };

/** `nacional` is absent from an older server */
export const fetchTournaments = (): Promise<{ tournaments: OtcSummary[]; me: OtcListMe; nacional?: OtcNacional[] }> => call('/api/otc');

/** the state operator's panel (`/torneio/painel`) */
export const fetchPanel = (): Promise<OtcPanelResponse> => call('/api/otc/painel');

export const fetchTournament = (id: string): Promise<OtcView> => call(`/api/otc/${encodeURIComponent(id)}`);

/** referee: who is in each open match's room */
export const fetchLive = (id: string): Promise<Record<string, OtcRoomState>> =>
  call(`/api/otc/${encodeURIComponent(id)}/live`);

/** any operation; resolves to the updated tournament view for tournament operations */
export function otcAct<T = OtcView>(op: string, args: Record<string, unknown> = {}): Promise<T> {
  return call<T>('/api/otc/act', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...args, op }),
  });
}

/** the team this browser follows on tournament `id` ('' for none) */
export function savedMyTeam(id: string): string {
  try {
    const map = JSON.parse(localStorage.getItem(OTC_MY_TEAM_KEY) ?? '{}') as Record<string, unknown>;
    const v = map[id];
    return typeof v === 'string' ? v : '';
  } catch {
    return '';
  }
}

export function setSavedMyTeam(id: string, team: string): void {
  try {
    const map = JSON.parse(localStorage.getItem(OTC_MY_TEAM_KEY) ?? '{}') as Record<string, unknown>;
    if (team) map[id] = team;
    else delete map[id];
    localStorage.setItem(OTC_MY_TEAM_KEY, JSON.stringify(map));
  } catch {
    /* storage unavailable: the pick just is not remembered */
  }
}
