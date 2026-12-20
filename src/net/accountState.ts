/**
 * OTC: the client's calls for the player's STATE (UF) and the HOME VIDEO — `server/accountState.ts`
 * and `server/homeVideo.ts`. Fork-only. Every call carries the signed-in account's token; the
 * server decides what the account may do (only the admin decides requests and changes the video).
 */
import { gameServerHttpUrl } from './env';
import { getAuthToken } from '../lib/authClient';

export interface StateRequest {
  id: string;
  userId: string;
  fromState: string | null;
  toState: string;
  reason: string | null;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
  decidedAt: string | null;
  decisionNote: string | null;
  /** console only */
  handle?: string | null;
  username?: string | null;
  teamNumber?: number | null;
  currentState?: string | null;
}

export interface HomeVideo {
  /** absolute URL of the file (versioned) */
  url: string;
  mime: string;
  sizeBytes: number;
  origName: string | null;
  updatedAt: string;
}

/** the server's own sentence on a refusal, else a generic one; never a raw status line */
export class AccountStateError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'AccountStateError';
  }
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const base = gameServerHttpUrl();
  if (!base) throw new AccountStateError('Este site não tem servidor do jogo configurado.', 0);
  const token = await getAuthToken().catch(() => null);
  const headers: Record<string, string> = { ...(init.headers as Record<string, string> | undefined) };
  if (token) headers.authorization = `Bearer ${token}`;
  if (init.body && !headers['content-type']) headers['content-type'] = 'application/json';
  let res: Response;
  try {
    res = await fetch(base + path, { ...init, headers, cache: 'no-store' });
  } catch {
    throw new AccountStateError('Não foi possível falar com o servidor. Confira sua conexão e tente de novo.', 0);
  }
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) {
    if (body.error) console.warn('[state]', res.status, body.error);
    throw new AccountStateError(body.error || `Não foi possível concluir (o servidor respondeu ${res.status}).`, res.status);
  }
  return body as T;
}

// ---- the player's own -----------------------------------------------------------------------

export const fetchMyState = (): Promise<{ state: string | null; request: StateRequest | null }> => call('/api/user/state');

export const saveInitialState = (state: string): Promise<{ state: string }> =>
  call('/api/user/state', { method: 'POST', body: JSON.stringify({ state }) });

export const requestStateChange = (state: string, reason: string): Promise<{ request: StateRequest }> =>
  call('/api/user/state/request', { method: 'POST', body: JSON.stringify({ state, reason }) });

export const cancelStateRequest = (): Promise<{ cancelled: boolean }> => call('/api/user/state/cancel', { method: 'POST' });

// ---- the admin's ----------------------------------------------------------------------------

export const adminFetchStateRequests = (status: 'pending' | 'decided'): Promise<{ requests: StateRequest[] }> =>
  call(`/api/state-requests?status=${status}`);

export const adminDecideStateRequest = (id: string, approve: boolean, note: string): Promise<{ request: StateRequest }> =>
  call('/api/state-requests/decide', { method: 'POST', body: JSON.stringify({ id, approve, note }) });

// ---- the home video -------------------------------------------------------------------------

/** the current video, or null. `missingFile` (console): the row names a file the disk lost. */
export async function fetchHomeVideo(): Promise<{ video: HomeVideo | null; missingFile?: string }> {
  const r = await call<{ video: HomeVideo | null; missingFile?: string }>('/api/home-video');
  const base = gameServerHttpUrl() ?? '';
  return { ...r, video: r.video ? { ...r.video, url: base + r.video.url } : null };
}

export const adminRemoveHomeVideo = (): Promise<{ removed: boolean }> => call('/api/home-video/remove', { method: 'POST' });

/** the largest upload the server takes by default (`HOME_VIDEO_MAX_MB`); the server has the final word */
export const HOME_VIDEO_ACCEPT = 'video/mp4,video/webm,.mp4,.webm';

/**
 * Upload a new home video: the RAW file as the body, with progress. XHR rather than fetch
 * because fetch cannot report upload progress, and a few hundred MB with no bar reads as hung.
 */
export const adminUploadHomeVideo = (file: File, onProgress: (fraction: number) => void): Promise<{ sizeBytes: number }> =>
  uploadRaw('/api/home-video/upload', 'o vídeo', file, onProgress);

// ---- the rules document (regulamento, 0909) -------------------------------------------------

/** the current rules PDF, or null; same shape as the video (`url` downloads it) */
export async function fetchHomeRules(): Promise<{ rules: HomeVideo | null; missingFile?: string }> {
  const r = await call<{ video: HomeVideo | null; missingFile?: string }>('/api/home-rules');
  const base = gameServerHttpUrl() ?? '';
  return { rules: r.video ? { ...r.video, url: base + r.video.url } : null, missingFile: r.missingFile };
}

export const adminRemoveHomeRules = (): Promise<{ removed: boolean }> => call('/api/home-rules/remove', { method: 'POST' });

export const HOME_RULES_ACCEPT = 'application/pdf,.pdf';

export const adminUploadHomeRules = (file: File, onProgress: (fraction: number) => void): Promise<{ sizeBytes: number }> =>
  uploadRaw('/api/home-rules/upload', 'o regulamento', file, onProgress);

/** POST a file as the raw body to an admin upload route, with progress */
async function uploadRaw(path: string, what: string, file: File, onProgress: (fraction: number) => void): Promise<{ sizeBytes: number }> {
  const base = gameServerHttpUrl();
  if (!base) throw new AccountStateError('Este site não tem servidor do jogo configurado.', 0);
  const token = await getAuthToken().catch(() => null);
  if (!token) throw new AccountStateError('Entre com a conta de administrador.', 401);
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${base}${path}?name=${encodeURIComponent(file.name)}`);
    xhr.setRequestHeader('authorization', `Bearer ${token}`);
    xhr.setRequestHeader('content-type', file.type || 'application/octet-stream');
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => {
      let body: { error?: string; sizeBytes?: number } = {};
      try {
        body = JSON.parse(xhr.responseText) as typeof body;
      } catch {
        /* not JSON */
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve({ sizeBytes: body.sizeBytes ?? file.size });
      else reject(new AccountStateError(body.error || `Não foi possível enviar ${what} (o servidor respondeu ${xhr.status}).`, xhr.status));
    };
    xhr.onerror = () =>
      reject(new AccountStateError(`Não foi possível enviar ${what}. Confira a conexão (e o limite de tamanho do proxy, se houver) e tente de novo.`, 0));
    xhr.send(file);
  });
}
