import { useCallback, useEffect, useState } from 'react';
import { adminFetchAudit, adminFetchAuditActions, type AuditRow } from '../net/api';
import { AccountName, CopyId, ListState, When, downloadCsv } from './adminBits';

/**
 * THE AUDIT LOG — every admin action, newest first (migration 0041).
 *
 * The console could already do a great deal that nothing recorded. A forced rename, a record
 * deleted, every record a player ever set cleared, a season rolled, archived replays purged,
 * the whole service locked down: each of those was a `console.log` on a machine that
 * auto-stops when idle, which is not an audit trail. The four things that DID leave a record
 * left it in four different tables in four different shapes, so "what happened on Tuesday"
 * had no answer at all.
 *
 * READ-ONLY BY CONSTRUCTION. There is no route that edits or deletes a row here, and adding
 * one would defeat the point of the table. Rows outlive their targets on purpose — no foreign
 * key either side — so deleting an account does not erase the record of what was done to it.
 *
 * ⚠️ IT DOES NOT POLL. Every other panel in the console watches something that changes on its
 * own; this one changes only when an admin presses a button, and those are the same people
 * looking at it. A five-second timer here would be a database query per admin per five
 * seconds to re-read rows that are almost always identical.
 */
const PAGE = 50;

export function AdminAudit({ onOpenUser }: { onOpenUser?: (userId: string) => void }) {
  const [rows, setRows] = useState<AuditRow[] | null>(null);
  const [more, setMore] = useState(false);
  const [err, setErr] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actions, setActions] = useState<string[]>([]);
  const [action, setAction] = useState('');
  const [query, setQuery] = useState('');
  // what the SERVER is currently filtered by, as opposed to what is typed in the box. The
  // search is submitted rather than live: it is an `ilike` across five columns, and firing it
  // on every keystroke is a scan per character typed.
  const [applied, setApplied] = useState('');
  const [offset, setOffset] = useState(0);

  const load = useCallback(
    async (nextOffset: number, q: string, act: string, append: boolean): Promise<void> => {
      setBusy(true);
      const page = await adminFetchAudit({ limit: PAGE, offset: nextOffset, q: q || undefined, action: act || undefined });
      setBusy(false);
      setErr(page === null);
      if (!page) return;
      setRows((cur) => (append && cur ? [...cur, ...page.rows] : page.rows));
      setMore(page.more);
      setOffset(nextOffset);
    },
    [],
  );

  useEffect(() => {
    void load(0, '', '', false);
    void adminFetchAuditActions().then(setActions);
  }, [load]);

  const refilter = (nextAction: string, nextQuery: string): void => {
    setAction(nextAction);
    setApplied(nextQuery);
    void load(0, nextQuery, nextAction, false);
  };

  return (
    <>
      <h2 className="ds-h2">Registro de auditoria</h2>
      <p className="ds-sub adm-sub">
        Toda ação feita neste console, com quem fez, contra o quê, e por quê. Nada aqui pode ser editado ou apagado, e uma linha sobrevive à conta que ela cita.
      </p>

      <div className="adm-toolbar">
        <select
          className="ds-select"
          value={action}
          aria-label="Filtrar por ação"
          onChange={(e) => refilter(e.target.value, applied)}
        >
          <option value="">Todas as ações</option>
          {actions.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
        <input
          type="search"
          className="ds-input adm-grow"
          aria-label="Buscar no registro de auditoria"
          value={query}
          placeholder="Busque um nome, um motivo, um ID…"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && refilter(action, query.trim())}
        />
        <button className="ds-btn small" disabled={busy} onClick={() => refilter(action, query.trim())}>
          Buscar
        </button>
        {(applied || action) && (
          <button
            className="ds-btn ghost small"
            disabled={busy}
            onClick={() => {
              setQuery('');
              refilter('', '');
            }}
          >
            Limpar
          </button>
        )}
        <button
          className="ds-btn ghost small"
          disabled={!rows || rows.length === 0}
          onClick={() =>
            downloadCsv(
              'admin-audit.csv',
              ['at', 'admin', 'action', 'targetUser', 'targetName', 'targetId', 'note', 'detail'],
              (rows ?? []).map((r) => [
                r.at,
                r.adminId,
                r.action,
                r.targetUser ?? '',
                r.targetHandle ?? '',
                r.targetId ?? '',
                r.note ?? '',
                JSON.stringify(r.detail),
              ]),
              'audit',
            )
          }
        >
          Exportar CSV
        </button>
      </div>

      {err && !rows ? (
        <ListState error="carregar o registro de auditoria" />
      ) : !rows ? (
        <ListState loading="Reading the audit log…" />
      ) : rows.length === 0 ? (
        <ListState empty="Nada aqui">
          {applied || action
            ? 'Nenhuma ação corresponde a esse filtro. Limpe para ver tudo.'
            : 'Nenhuma ação de admin foi registrada ainda.'}
        </ListState>
      ) : (
        <div className="ds-table-scroll">
          <table className="ds-table adm-table">
            <thead>
              <tr>
                <th>Quando</th>
                <th>Ação</th>
                <th>Alvo</th>
                <th>Por</th>
                <th>Detalhe</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>
                    <When at={r.at} />
                  </td>
                  <td>
                    <code className="adm-action">{r.action}</code>
                  </td>
                  <td>
                    {r.targetUser ? (
                      <AccountName
                        userId={r.targetUser}
                        handle={r.targetHandle}
                        username={r.targetUsername}
                        onOpen={onOpenUser}
                      />
                    ) : r.targetId ? (
                      <span className="adm-who">
                        <code className="adm-guest-id">{r.targetId}</code>
                        <CopyId id={r.targetId} label="id" />
                      </span>
                    ) : (
                      <span className="ds-muted">o serviço</span>
                    )}
                  </td>
                  <td>
                    <span className="adm-who">
                      <code className="adm-guest-id">{r.adminId === 'secret' ? 'script de deploy' : r.adminId === 'gate' ? 'bloqueio automático' : r.adminId.slice(0, 8)}</code>
                      {r.adminId !== 'secret' && r.adminId !== 'gate' && <CopyId id={r.adminId} label="ID do admin" />}
                    </span>
                  </td>
                  <td>
                    {r.note && <span className="adm-note-body">{r.note}</span>}
                    {Object.keys(r.detail).length > 0 && (
                      <span className="ds-muted adm-detail">
                        {Object.entries(r.detail)
                          .map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
                          .join(' · ')}
                      </span>
                    )}
                    {!r.note && Object.keys(r.detail).length === 0 && <span className="ds-muted">—</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {more && (
        <div className="adm-more">
          <button
            className={`ds-btn ghost small${busy ? ' busy' : ''}`}
            aria-busy={busy}
            disabled={busy}
            onClick={() => void load(offset + PAGE, applied, action, true)}
          >
            Carregar mais
          </button>
        </div>
      )}
    </>
  );
}
