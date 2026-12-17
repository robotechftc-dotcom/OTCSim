/**
 * OTC tournaments — the client's calls to `/api/otc…` (server/otc.ts). Fork-only.
 *
 * The organizer key lives in sessionStorage only: it is typed once per browser tab and is
 * never written to localStorage, the account or the URL.
 */
import { gameServerHttpUrl } from './env';
import { OTC_ADMIN_SESSION_KEY, OTC_MY_TEAM_KEY } from '../storageKeys';
import type { OtcSummary, OtcView } from './otcTournament';


export function savedAdminKey(): string {
  try {
    return sessionStorage.getItem(OTC_ADMIN_SESSION_KEY) ?? '';
  } catch {
    return '';
  }
}

export function setSavedAdminKey(k: string): void {
  try {
    if (k) sessionStorage.setItem(OTC_ADMIN_SESSION_KEY, k);
    else sessionStorage.removeItem(OTC_ADMIN_SESSION_KEY);
  } catch {
    /* storage unavailable: the key just is not remembered */
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const base = gameServerHttpUrl();
  if (!base) throw new Error('Este site não tem servidor do jogo configurado.');
  let res: Response;
  try {
    res = await fetch(base + path, init);
  } catch {
    throw new Error('Não consegui falar com o servidor. Tente de novo em alguns segundos.');
  }
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(body.error || `O servidor respondeu ${res.status}.`);
  return body as T;
}

export const fetchTournaments = (): Promise<{ enabled: boolean; admin: boolean; tournaments: OtcSummary[] }> =>
  call('/api/otc');

export const fetchTournament = (id: string): Promise<OtcView> => call(`/api/otc/${encodeURIComponent(id)}`);

/** an organizer operation; resolves to the updated tournament (or `{ ok }` for check/delete) */
export function otcAdmin<T = OtcView>(op: string, args: Record<string, unknown> = {}, key = savedAdminKey()): Promise<T> {
  return call<T>('/api/otc/admin', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...args, op, key }),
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
