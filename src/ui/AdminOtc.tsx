import { useRef, useState } from 'react';
import {
  HOME_RULES_ACCEPT,
  HOME_VIDEO_ACCEPT,
  adminDecideStateRequest,
  adminFetchStateRequests,
  adminRemoveHomeRules,
  adminRemoveHomeVideo,
  adminUploadHomeRules,
  adminUploadHomeVideo,
  fetchHomeRules,
  fetchHomeVideo,
  type HomeVideo,
  type StateRequest,
} from '../net/accountState';
import { formatTeamNumber } from '../net/api';
import { AccountName, ListState, When, confirmed, usePolled } from './adminBits';
import { ufLabel } from './AccountState';
import { fmtDay } from './fmtDate';

/**
 * OTC (console tab "OTC"): the STATE CHANGE REQUESTS players file from their account page, and
 * the HOME-PAGE VIDEO and the RULES PDF offered under it. Fork-only. Both talk to routes that check `ADMIN_USER_IDS` themselves
 * (`server/accountState.ts`, `server/homeVideo.ts`) and write `admin_audit`.
 */
export function AdminOtc({ onOpenUser }: { onOpenUser?: (userId: string) => void }) {
  return (
    <>
      <StateRequests onOpenUser={onOpenUser} />
      <MediaAdmin slot={VIDEO_SLOT} />
      <MediaAdmin slot={RULES_SLOT} />
    </>
  );
}

function StateRequests({ onOpenUser }: { onOpenUser?: (userId: string) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const pending = usePolled(() => adminFetchStateRequests('pending').then((r) => r.requests, () => null), 30_000);
  const decided = usePolled(() => adminFetchStateRequests('decided').then((r) => r.requests, () => null), 120_000);

  const decide = async (r: StateRequest, approve: boolean): Promise<void> => {
    const who = r.username ? `@${r.username}` : (r.handle ?? r.userId);
    const note = window.prompt(
      `${approve ? 'Aprovar' : 'Recusar'} a troca de ${who}: ${ufLabel(r.fromState)} → ${ufLabel(r.toState)}?\n\nNota para a equipe (opcional, aparece no aviso que ela recebe):`,
      '',
    );
    if (note === null) return;
    setBusy(r.id);
    setStatus(null);
    try {
      await adminDecideStateRequest(r.id, approve, note);
      setStatus(approve ? `${who} agora está em ${ufLabel(r.toState)}.` : `Pedido de ${who} recusado.`);
    } catch (e) {
      setStatus(e instanceof Error ? e.message : 'Não foi possível decidir o pedido.');
    } finally {
      setBusy(null);
      pending.reload();
      decided.reload();
    }
  };

  const rows = pending.data;
  return (
    <>
      <h2 className="ds-h2">Pedidos de troca de estado</h2>
      <p className="ds-hint">
        Cada equipe escolhe o estado uma vez, ao entrar pela primeira vez. Depois, só muda por aqui: aprovar troca o estado na hora e avisa a equipe; recusar só avisa.
      </p>
      {status && (
        <p className="ds-hint" role="status">
          {status}
        </p>
      )}
      {!rows || rows.length === 0 ? (
        <ListState
          loading={!rows && !pending.err ? 'Carregando os pedidos…' : undefined}
          error={pending.err && !rows ? 'carregar os pedidos' : undefined}
          empty="Nenhum pedido em análise"
        >
          Os pedidos aparecem aqui quando uma equipe pede para mudar de estado na página da conta.
        </ListState>
      ) : (
        <div className="ds-table-scroll">
          <table className="ds-table adm-table">
            <thead>
              <tr>
                <th>Equipe</th>
                <th>Troca</th>
                <th>Motivo</th>
                <th>Enviado</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>
                    <AccountName userId={r.userId} handle={r.handle} username={r.username} known={!!r.handle} onOpen={onOpenUser} />
                    {r.teamNumber != null && <span className="ds-hint"> · {formatTeamNumber(r.teamNumber)}</span>}
                  </td>
                  <td>
                    {ufLabel(r.currentState ?? r.fromState)} → <b>{ufLabel(r.toState)}</b>
                  </td>
                  <td>{r.reason ?? <span className="ds-muted">—</span>}</td>
                  <td>
                    <When at={r.createdAt} />
                  </td>
                  <td>
                    <div className="adm-toolbar">
                      <button className="ds-btn small" disabled={busy !== null} onClick={() => void decide(r, true)}>
                        Aprovar
                      </button>
                      <button className="ds-btn ghost small" disabled={busy !== null} onClick={() => void decide(r, false)}>
                        Recusar
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {decided.data && decided.data.length > 0 && (
        <details className="ds-fold">
          <summary>Decididos recentemente ({decided.data.length})</summary>
          <div className="ds-fold-body">
            <div className="ds-table-scroll">
              <table className="ds-table adm-table">
                <thead>
                  <tr>
                    <th>Equipe</th>
                    <th>Troca</th>
                    <th>Decisão</th>
                    <th>Quando</th>
                  </tr>
                </thead>
                <tbody>
                  {decided.data.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <AccountName userId={r.userId} handle={r.handle} username={r.username} known={!!r.handle} onOpen={onOpenUser} />
                      </td>
                      <td>
                        {ufLabel(r.fromState)} → {ufLabel(r.toState)}
                      </td>
                      <td>
                        <span className={`ds-badge ${r.status === 'approved' ? 'ok' : 'warn'}`}>{r.status === 'approved' ? 'Aprovado' : 'Recusado'}</span>
                        {r.decisionNote && <span className="ds-hint"> “{r.decisionNote}”</span>}
                      </td>
                      <td>
                        <When at={r.decidedAt} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </details>
      )}
    </>
  );
}

const mb = (bytes: number): string => `${(bytes / 1024 / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`;

/** what differs between the two single-file slots of the home page */
interface MediaSlot {
  kind: 'video' | 'rules';
  fetch: () => Promise<{ file: HomeVideo | null; missingFile?: string }>;
  upload: (file: File, onProgress: (f: number) => void) => Promise<{ sizeBytes: number }>;
  remove: () => Promise<{ removed: boolean }>;
  accept: string;
  title: string;
  /** "o vídeo" / "o regulamento" */
  the: string;
  /** for buttons: "Enviar vídeo" */
  noun: string;
  removed: string;
  none: string;
  fileLabel: string;
  sent: string;
}

const VIDEO_SLOT: MediaSlot = {
  kind: 'video',
  fetch: () => fetchHomeVideo().then((r) => ({ file: r.video, missingFile: r.missingFile })),
  upload: adminUploadHomeVideo,
  remove: adminRemoveHomeVideo,
  accept: HOME_VIDEO_ACCEPT,
  title: 'Vídeo da página inicial',
  the: 'o vídeo',
  noun: 'vídeo',
  removed: 'Vídeo removido.',
  none: 'Nenhum vídeo. A página inicial não mostra a janela de vídeo enquanto não houver um.',
  fileLabel: 'Arquivo de vídeo (.mp4 ou .webm)',
  sent: 'Vídeo enviado',
};

const RULES_SLOT: MediaSlot = {
  kind: 'rules',
  fetch: () => fetchHomeRules().then((r) => ({ file: r.rules, missingFile: r.missingFile })),
  upload: adminUploadHomeRules,
  remove: adminRemoveHomeRules,
  accept: HOME_RULES_ACCEPT,
  title: 'Regulamento (download na página inicial)',
  the: 'o regulamento',
  noun: 'regulamento',
  removed: 'Regulamento removido.',
  none: 'Nenhum regulamento. A página inicial não mostra o botão de download enquanto não houver um.',
  fileLabel: 'Arquivo do regulamento (.pdf)',
  sent: 'Regulamento enviado',
};

function MediaAdmin({ slot }: { slot: MediaSlot }) {
  const current = usePolled(() => slot.fetch().catch(() => null), 300_000);
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [status, setStatus] = useState<{ text: string; err: boolean } | null>(null);

  const upload = async (): Promise<void> => {
    if (!file) return;
    if (current.data?.file && !confirmed('Substituir', `${slot.the} atual da página inicial`, 'O arquivo antigo é apagado do servidor.')) return;
    setStatus(null);
    setProgress(0);
    try {
      const r = await slot.upload(file, setProgress);
      setStatus({ text: `${slot.sent} (${mb(r.sizeBytes)}). Já aparece na página inicial.`, err: false });
      setFile(null);
      if (input.current) input.current.value = '';
    } catch (e) {
      setStatus({ text: e instanceof Error ? e.message : `Não foi possível enviar ${slot.the}.`, err: true });
    } finally {
      setProgress(null);
      current.reload();
    }
  };

  const remove = async (): Promise<void> => {
    if (!confirmed('Remover', `${slot.the} da página inicial`, 'Ele some para todos e o arquivo é apagado do servidor.')) return;
    setStatus(null);
    try {
      await slot.remove();
      setStatus({ text: slot.removed, err: false });
    } catch (e) {
      setStatus({ text: e instanceof Error ? e.message : `Não foi possível remover ${slot.the}.`, err: true });
    } finally {
      current.reload();
    }
  };

  const v = current.data?.file ?? null;
  const uploading = progress !== null;
  return (
    <>
      <h2 className="ds-h2 adm-sec">{slot.title}</h2>
      <div className="admin-card">
        {current.data === null && !current.err ? (
          <p className="ds-loading">Carregando…</p>
        ) : v ? (
          <div className="otc-video-admin">
            {slot.kind === 'video' && <video className="otc-video-player" controls preload="metadata" playsInline src={v.url} />}
            <p className="ds-hint">
              {slot.kind === 'rules' ? <a href={v.url}>{v.origName ?? 'Regulamento'}</a> : (v.origName ?? 'Vídeo')} · {mb(v.sizeBytes)} · enviado em{' '}
              {fmtDay(v.updatedAt)}
            </p>
          </div>
        ) : (
          <p className="ds-hint">{slot.none}</p>
        )}
        {current.data?.missingFile && (
          <p className="ds-hint warn" role="alert">
            O banco aponta para um arquivo ({current.data.missingFile}) que não está mais no disco do servidor. Confira se a pasta de mídia é um volume persistente (docs/deploy.md) e envie {slot.the} de novo.
          </p>
        )}
        {current.err && !current.data && <p className="ds-hint warn">Não foi possível ler {slot.the} atual.</p>}
        <label className="admin-field col">
          <span>{slot.fileLabel}</span>
          <input
            ref={input}
            type="file"
            className="ds-input"
            accept={slot.accept}
            disabled={uploading}
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
        </label>
        {uploading && (
          <div className="otc-video-progress">
            <progress max={1} value={progress ?? 0} aria-label="Progresso do envio" />
            <span className="ds-num">{Math.round((progress ?? 0) * 100)}%</span>
          </div>
        )}
        <div className="admin-buttons">
          <button className="ds-btn primary" disabled={!file || uploading} onClick={() => void upload()}>
            {uploading ? 'Enviando…' : v ? `Substituir ${slot.noun}` : `Enviar ${slot.noun}`}
          </button>
          {v && (
            <button className="ds-btn danger" disabled={uploading} onClick={() => void remove()}>
              Remover {slot.noun}
            </button>
          )}
        </div>
        {file && !uploading && <p className="ds-hint">{file.name} · {mb(file.size)}</p>}
        {status && (
          <p className={`ds-hint${status.err ? ' warn' : ''}`} role={status.err ? 'alert' : 'status'}>
            {status.text}
          </p>
        )}
      </div>
    </>
  );
}
