import { useCallback, useEffect, useState } from 'react';
import {
  adminAddNote,
  adminClearLogo,
  adminClearUserRecords,
  adminClearUsername,
  adminDeleteNote,
  adminDeleteRecord,
  adminDeleteUser,
  adminFetchUser,
  adminGrantSupporter,
  adminLiftSuspension,
  adminRefundPayment,
  adminRenameUser,
  adminRevokeSupporter,
  adminSuspendUser,
  type AdminUserDetail,
  teamLogoUrl,
} from '../net/api';
import { logoPath } from '../net/protocol';
import { REPORT_LABELS, type ReportReason } from '../report';
import { SEASONS } from '../seasons';
import { STANDING_MAX, tierOf, lockRemaining } from '../standing';
import { adminFail } from './adminCopy';
import { StandingEditor } from './AdminStanding';
import { AccountName, CopyId, ListState, When, confirmed, downloadCsv } from './adminBits';
import type { WatchReplay } from './AdminReports';

/**
 * ONE ACCOUNT, EVERYTHING ABOUT IT.
 *
 * The console knew all of this already and kept it in four places that did not know about
 * each other: the Live table had a name, the report queue had counts, the standing editor had
 * the ledger, the user search had the membership. Deciding what to do about somebody meant
 * opening all four and holding the answer in your head — and three of the four had no way to
 * reach the fourth, so the usual move was to copy a uuid between tabs.
 *
 * Now every place a name appears opens this, and every action that can be taken about a
 * person is on it. The panel is deliberately READ-HEAVY at the top and action-light below:
 * the mistake this replaces is a console where the buttons are easy to find and the context
 * that decides which one to press is not.
 *
 * ⚠️ AN ACCOUNT WITH NO PROFILE ROW STILL OPENS. `known: false` is a real state, not an
 * error — see `AccountName` in `adminBits.tsx` — and it is exactly the state somebody is
 * looking at when they come here from a session that said it was signed in.
 */
const GAME_LABEL: Record<string, string> = Object.fromEntries(SEASONS.map((s) => [s.key, s.name]));

export function AdminUser({
  userId,
  onClose,
  onWatchReplay,
}: {
  userId: string;
  onClose: () => void;
  onWatchReplay?: WatchReplay;
}) {
  const [u, setU] = useState<AdminUserDetail | null>(null);
  const [err, setErr] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [rename, setRename] = useState('');
  const [months, setMonths] = useState('1');
  const [note, setNote] = useState('');
  const [showStanding, setShowStanding] = useState(false);
  const [susDays, setSusDays] = useState('7');
  /** the reason Grant / Revoke / Suspend / Delete record — see the field above the actions */
  const [reason, setReason] = useState('');
  const why = reason.trim();

  const load = useCallback(async (): Promise<void> => {
    const d = await adminFetchUser(userId);
    setErr(d === null);
    if (d) {
      setU(d);
      setRename(d.handle ?? '');
    }
  }, [userId]);

  useEffect(() => {
    setU(null);
    setStatus(null);
    setShowStanding(false);
    setReason('');
    void load();
  }, [load]);

  if (err && !u) {
    return (
      <div className="adm-user">
        <ListState error="carregar a conta" />
      </div>
    );
  }
  if (!u) return <ListState loading="Loading account…" />;

  const name = u.handle?.trim() || u.username || userId;
  const logo = u.logoV ? teamLogoUrl(logoPath(userId, u.logoV)) : null;
  // `suspension` is absent on an older server (one Fly app serves every client version), which
  // is "we were not told", not "not suspended" — but both render the same, and the panel must
  // not assert a state it was not sent.
  const suspendedUntil = u.suspension?.until ?? null;
  const standing = u.standing?.score ?? STANDING_MAX;
  const tier = tierOf(standing);
  const lockedUntil = u.standing?.restrictedUntil ?? null;
  const locked = lockedUntil !== null && lockedUntil > Date.now();

  /** run one action, then re-read. Every mutation here changes something ELSE on the panel
   *  — a grant moves the membership line, a pardon moves the standing tile — so a targeted
   *  optimistic patch would leave two of five places disagreeing. One re-read is honest. */
  const act = async (fn: () => Promise<boolean>, ok: string, fail: string): Promise<void> => {
    setBusy(true);
    const done = await fn();
    setBusy(false);
    setStatus(done ? ok : adminFail(fail));
    if (done) {
      setReason(''); // a reason belongs to ONE action; never carry it into the next
      await load();
    }
  };

  const doRename = (): void => {
    const next = rename.trim();
    if (next === (u.handle ?? '')) return;
    if (next.length < 2 || next.length > 24) {
      setStatus('Um nome de exibição tem 2–24 caracteres.');
      return;
    }
    if (!confirmed('Renomear', `“${u.handle ?? userId}” to “${next}”`, 'O nome antigo fica guardado na auditoria.')) return;
    void act(async () => (await adminRenameUser(userId, next)) !== null, `Renomeado para “${next}”.`, 'renomear o jogador');
  };

  const doGrant = (): void => {
    const n = Math.floor(Number(months));
    if (!Number.isFinite(n) || n < 1 || n > 60) {
      setStatus('Os meses precisam ser 1–60.');
      return;
    }
    if (!confirmed(`Dar ${n} mês${n === 1 ? '' : 'es'} de apoiador para`, name, `Motivo registrado: “${why}”.`)) return;
    void act(
      async () => (await adminGrantSupporter(userId, n, why)) !== null,
      `${n} mês${n === 1 ? '' : 'es'} concedido${n === 1 ? '' : 's'}.`,
      'conceder a assinatura',
    );
  };

  const doRevoke = (): void => {
    if (!confirmed('Revogar a assinatura de apoiador de', name, `Motivo registrado: “${why}”.`)) return;
    void act(
      async () => (await adminRevokeSupporter(userId, why)) !== null,
      'Assinatura encerrada.',
      'revogar a assinatura',
    );
  };

  const doClearRecords = (): void => {
    if (
      !confirmed(
        'Apagar todas as corridas de recorde de',
        name,
        'Todos os modos e trações, mais os replays. Para trapaceiro confirmado. Não dá para desfazer.',
      )
    )
      return;
    void act(
      async () => (await adminClearUserRecords(userId)) !== null,
      'Corridas de recorde limpas.',
      'limpar as corridas',
    );
  };

  /**
   * SUSPEND. The reason is asked for and is NOT optional, because it is the sentence the
   * player reads at the door — a refusal with nothing after it generates an appeal that has
   * to be answered by looking the account up by hand, which is the work this panel exists to
   * remove. Anything a moderator does not want them to read goes in a note instead, and the
   * hint under the actions says so. It is typed INLINE (the reason field, required, capped),
   * not in a one-line `window.prompt` with no length and no second look before it ships.
   */
  const doSuspend = (): void => {
    const d = Math.floor(Number(susDays));
    if (!Number.isFinite(d) || d < 1 || d > 3650) {
      setStatus('Os dias precisam ser 1–3650. Use um número grande para banimento permanente.');
      return;
    }
    if (
      !confirmed(
        'Suspender',
        `${name} do jogo on-line por ${d} dia${d === 1 ? '' : 's'}`,
        `Esse motivo aparece para ele na entrada: “${why}”.`,
      )
    )
      return;
    void act(
      async () => (await adminSuspendUser(userId, d, why)) !== null,
      `Suspenso por ${d} dia${d === 1 ? '' : 's'}.`,
      'suspender a conta',
    );
  };

  const doLift = (): void => {
    if (!confirmed('Retirar a suspensão de', name, 'Ele pode entrar em salas e na fila do ranqueado de novo na hora.')) return;
    void act(async () => (await adminLiftSuspension(userId)) !== null, 'Suspensão retirada.', 'retirar a suspensão');
  };

  const doClearUsername = (): void => {
    if (!u.username) return;
    if (
      !confirmed(
        'Tirar o nome de usuário @' + u.username + ' de',
        name,
        'Ele mantém a conta e é chamado a escolher um novo, que é verificado do mesmo jeito que o primeiro. O nome antigo fica guardado na auditoria.',
      )
    )
      return;
    void act(
      async () => (await adminClearUsername(userId)) !== null,
      'Nome de usuário limpo. Ele escolhe um novo na próxima vez que carregar.',
      'limpar o nome de usuário',
    );
  };

  const doClearLogo = (): void => {
    if (!confirmed('Remover a logo da equipe de', name, 'Ele pode enviar outra. A remoção fica registrada na auditoria.')) return;
    void act(async () => (await adminClearLogo(userId, why)) !== null, 'Logo removida.', 'remover a logo');
  };

  /**
   * DELETE. TERMINAL, so the guard is a TYPED confirmation rather than another OK button:
   * every other destructive control here is one click behind a `confirm`, and a control that
   * removes an account with its records, matches and reports should not be reachable by the
   * same reflex. The audit row survives the account — `admin_audit` has no foreign keys for
   * exactly this.
   */
  const doDelete = (): void => {
    const expect = u.username ?? userId;
    const typed = window.prompt(
      `Excluir ${name} e tudo o que é dele: recordes, partidas, denúncias, replays, assinatura.

` +
        'Isso não pode ser desfeito. A auditoria guarda o registro.\n\n' +
        `Digite ${expect} para confirmar.`,
      '',
    );
    if (typed === null) return;
    if (typed.trim().replace(/^@/, '') !== expect) {
      setStatus('Não bateu, então nada foi excluído.');
      return;
    }
    // the reason is the inline field, required before the button enables — this used to be a
    // SECOND prompt whose Cancel still deleted, with an empty reason (`?? ''`)
    void act(
      async () => (await adminDeleteUser(userId, why))?.ok === true,
      'Conta excluída.',
      // the server's own cap (DESTRUCTIVE_PER_HOUR, server/adminGate.ts)
      'excluir a conta (o limite é de 30 exclusões por hora)',
    );
  };

  const addNote = (): void => {
    const text = note.trim();
    if (!text) return;
    void act(async () => (await adminAddNote(userId, text)) !== null, 'Nota salva.', 'salvar a nota').then(
      () => setNote(''),
    );
  };

  return (
    <div className="adm-user">
      <div className="adm-user-h">
        <div className="adm-user-id">
          <h2 className="adm-user-name">{name}</h2>
          <div className="adm-user-sub">
            {u.username ? (
              <span className="ds-muted">@{u.username}</span>
            ) : (
              <span className="adm-nouser">sem nome de usuário ainda</span>
            )}
            {u.role && <span className={`ds-badge ${u.role === 'owner' ? 'accent' : 'staff'}`}>{u.role}</span>}
            {u.supporter && <span className="ds-badge">apoiador</span>}
            {suspendedUntil !== null && <span className="ds-badge danger">suspenso</span>}
            {!u.known && (
              <span className="ds-badge" title="Não existe perfil para este ID de conta">
                sem perfil
              </span>
            )}
            <code className="adm-guest-id">{userId}</code>
            <CopyId id={userId} label="ID da conta" />
          </div>
        </div>
        <button className="ds-btn ghost small" onClick={onClose}>
          Fechar
        </button>
      </div>

      <div className="adm-stats small">
        <Tile label="Reputação" value={`${standing}`} sub={tier.name} tone={tier.key === 'good' ? '' : 'bad'} />
        <Tile
          label="Denúncias"
          value={`${u.reportsAgainst.open}`}
          sub={`${u.reportsAgainst.total} no total · ${u.reportsAgainst.reporters} denunciantes`}
          tone={u.reportsAgainst.open > 0 ? 'bad' : ''}
        />
        <Tile
          label="Feitas"
          value={`${u.reportsFiled.total + u.scoreReportsFiled.total}`}
          sub={`${u.reportsFiled.rejected + u.scoreReportsFiled.rejected} rejected`}
          tone={u.reportsFiled.rejected + u.scoreReportsFiled.rejected > 2 ? 'bad' : ''}
        />
        <Tile label="Recordes" value={`${u.records.length}`} sub="nos quadros" />
        <Tile label="Partidas" value={`${u.recentMatches.length}`} sub="mais recentes" />
      </div>

      {/* THE SUSPENSION LINE GOES ABOVE THE RANKED LOCK, because they are different
          punishments and the bigger one has to be read first: a ranked lock is the automatic
          standing penalty healing on its own timer, a suspension is a moderator keeping this
          account out of every room. Somebody who reads only the first line must not come away
          thinking the account can still play. */}
      {suspendedUntil !== null && (
        <p className="adm-lockline">
          Suspenso do jogo on-line · {suspensionLeft(suspendedUntil)} ·{' '}
          {u.suspension?.reason ? `“${u.suspension.reason}”` : 'nenhum motivo registrado'}
        </p>
      )}
      {locked && (
        <p className="adm-lockline">
          O ranqueado está bloqueado para esta conta · {lockRemaining(lockedUntil as number, Date.now())}
        </p>
      )}

      <dl className="adm-facts">
        <Fact k="Entrou em" v={<When at={u.createdAt} />} />
        <Fact
          k="Assinatura"
          v={
            u.supporter ? (
              <>
                até {u.supporterUntil ? new Date(u.supporterUntil).toLocaleDateString() : '—'}
                {u.autoRenews ? ' · renova sozinha' : ' · só resgates manuais'}
              </>
            ) : (
              <span className="ds-muted">nenhuma{u.autoRenews ? ' · Ko-fi ligado (vencido)' : ''}</span>
            )
          }
        />
        <Fact
          k="Termos"
          v={
            u.termsAcceptedAt ? (
              <>
                v{u.termsVersion ?? '?'} · <When at={u.termsAcceptedAt} />
              </>
            ) : (
              <span className="ds-muted">nunca aceitos</span>
            )
          }
        />
        <Fact k="Replays" v={u.replaysPublic ? 'public' : <span className="ds-muted">privados (padrão)</span>} />
      </dl>

      {/* ACTIONS. Rename and membership were on the search row and nowhere else, so they
          were unreachable from the report queue — the one place you are actually looking at
          somebody's behaviour when you decide to take a name off them. */}
      <h3 className="adm-h3">Ações</h3>
      {/* ONE REASON FIELD for every action that records one, the way the standing editor's
          note sits above its buttons: it is visible while you type it, it has a cap, and the
          buttons that need it stay disabled until it is filled. */}
      <label className="admin-field col">
        <span>Motivo (registrado; um jogador suspenso vê)</span>
        <input
          type="text"
          className="ds-input"
          required
          maxLength={200}
          value={reason}
          placeholder="ex.: estorno, atrapalhar repetidamente"
          onChange={(e) => setReason(e.target.value)}
        />
      </label>
      <div className="adm-actions">
        <label className="admin-field">
          <span>Nome de exibição</span>
          <input type="text" className="ds-input" maxLength={24} value={rename} onChange={(e) => setRename(e.target.value)} />
        </label>
        <button className="ds-btn ghost small" disabled={busy || rename.trim() === (u.handle ?? '')} onClick={doRename}>
          Renomear
        </button>
        <label className="admin-field">
          <span>Apoiador</span>
          <input
            type="number"
            min={1}
            max={60}
            className="ds-input admin-months"
            aria-label={`Meses para conceder a ${name}`}
            value={months}
            onChange={(e) => setMonths(e.target.value)}
          />
        </label>
        <button className="ds-btn ghost small" disabled={busy || !why} onClick={doGrant}>
          Conceder
        </button>
        <button className="ds-btn danger small" disabled={busy || !why || !u.supporter} onClick={doRevoke}>
          Revogar
        </button>
        {/* a DISCLOSURE, not an action: it opens the editor below. It flipped to a green
            primary to show "open", which in a row of actions read as "the recommended one". */}
        <button
          className="ds-btn ghost small"
          aria-expanded={showStanding}
          aria-controls="adm-standing-editor"
          onClick={() => setShowStanding(!showStanding)}
        >
          Reputação <span aria-hidden>{showStanding ? '▴' : '▾'}</span>
        </button>
      </div>

      {/* NAME POLICY AND ENFORCEMENT, one row below the everyday actions. Rename and Grant are
          things a moderator does most days; these take something away from somebody for good
          or stop them playing, so they are not mixed in with them. */}
      <div className="adm-actions">
        <button className="ds-btn danger small" disabled={busy || u.records.length === 0} onClick={doClearRecords}>
          Limpar todos os recordes
        </button>
        <button className="ds-btn danger small" disabled={busy || !u.username} onClick={doClearUsername}>
          {u.username ? `Limpar @${u.username}` : 'Sem nome de usuário para limpar'}
        </button>
        {logo && (
          <>
            <img className="ds-team-logo lg" src={logo} alt="Logo da equipe" />
            <button className="ds-btn danger small" disabled={busy} onClick={doClearLogo}>
              Remover logo
            </button>
          </>
        )}
        {suspendedUntil === null ? (
          <>
            <label className="admin-field">
              <span>Suspender por</span>
              <input
                type="number"
                min={1}
                max={3650}
                className="ds-input admin-months"
                aria-label={`Dias para suspender ${name}`}
                value={susDays}
                onChange={(e) => setSusDays(e.target.value)}
              />
              <span>dias</span>
            </label>
            <button className="ds-btn danger small" disabled={busy || !why} onClick={doSuspend}>
              Suspender
            </button>
          </>
        ) : (
          <button className="ds-btn small primary" disabled={busy} onClick={doLift}>
            Retirar suspensão
          </button>
        )}
        <button className="ds-btn danger small" disabled={busy || !why || !u.known} onClick={doDelete}>
          Excluir conta
        </button>
      </div>
      <p className="ds-hint">O motivo aparece para o jogador; qualquer coisa privada vai numa nota abaixo.</p>
      {status && <p className="ds-hint">{status}</p>}

      <div id="adm-standing-editor">
        {showStanding && <StandingEditor userId={userId} handleHint={u.handle ?? undefined} />}
      </div>

      {/* NOTES. Not a punishment and never shown to the player — which is exactly why the
          standing ledger could not hold them (0036: the ledger is read BACK to the player).
          "Warned in Discord", "team says this is a shared laptop", "third alt of X": the
          things that otherwise live in one moderator's head and leave when they do. */}
      <h3 className="adm-h3">
        Notas <span className="ds-muted">· privadas para a equipe</span>
      </h3>
      <div className="adm-noteadd">
        <input
          type="text"
          className="ds-input"
          aria-label="Nova nota"
          maxLength={1000}
          value={note}
          placeholder="O que o próximo moderador precisa saber"
          onChange={(e) => setNote(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && addNote()}
        />
        <button className="ds-btn small" disabled={busy || !note.trim()} onClick={addNote}>
          Adicionar nota
        </button>
      </div>
      {u.notes.length === 0 ? (
        <ListState empty="Nenhuma nota nesta conta" />
      ) : (
        <ul className="adm-notes">
          {u.notes.map((n) => (
            <li key={n.id}>
              <span className="adm-note-body">{n.note}</span>
              <span className="ds-muted">
                {n.adminId.slice(0, 8)} · <When at={n.at} />
              </span>
              <button
                className="ds-btn danger small"
                disabled={busy}
                onClick={() => {
                  if (!confirmed('Apagar esta nota de', name, 'A exclusão também é auditada.')) return;
                  void act(
                    async () => (await adminDeleteNote(userId, n.id))?.ok === true,
                    'Nota apagada.',
                    'apagar a nota',
                  );
                }}
              >
                Apagar
              </button>
            </li>
          ))}
        </ul>
      )}

      {/* ⚠️ THE ROWS BEHIND THE TWO REPORT TILES. The panel printed "3 open · 5 total · 3
          reporters" and "14 filed · 9 rejected" and stopped: both numbers raise a question
          neither can answer. Three reports from three people in one evening and three across a
          season are the same tile; nine rejected claims spread over a year and nine aimed at
          one opponent are the same tile. The rows were always in `player_reports` — nothing
          read them from this direction. */}
      {(u.reportsAgainstList?.length ?? 0) > 0 && (
        <>
          <h3 className="adm-h3">
            Denúncias contra ele <span className="ds-muted">· {u.reportsAgainst.open} ainda abertas</span>
          </h3>
          <div className="adm-report-list">
            {(u.reportsAgainstList ?? []).map((r) => (
              <div className="adm-report-item" key={r.id}>
                <span className="ds-badge">{REPORT_LABELS[r.reason as ReportReason] ?? r.reason}</span>
                <span className="adm-report-by ds-muted">
                  por {r.reporterUsername ? `@${r.reporterUsername}` : r.reporterHandle} ·{' '}
                  <When at={r.createdAt} />
                  {r.roomCode && ` · sala ${r.roomCode}`}
                  {r.status !== 'open' && ` · ${r.status}`}
                </span>
                {r.detail && <p className="adm-report-detail">{r.detail}</p>}
              </div>
            ))}
          </div>
        </>
      )}

      {(u.reportsFiledList?.length ?? 0) > 0 && (
        <>
          <h3 className="adm-h3">
            Denúncias que ele fez{' '}
            <span className="ds-muted">· {u.reportsFiled.rejected} descartadas</span>
          </h3>
          <div className="adm-report-list">
            {(u.reportsFiledList ?? []).map((r) => (
              <div className="adm-report-item" key={r.id}>
                <span className="ds-badge">{REPORT_LABELS[r.reason as ReportReason] ?? r.reason}</span>
                <span className="adm-report-by ds-muted">
                  {/* the SUBJECT is the useful name here — the filer is the open account */}
                  contra{' '}
                  <AccountName
                    userId={r.subjectId}
                    handle={r.subjectHandle}
                    username={r.subjectUsername}
                    known={r.subjectHandle !== null}
                  />{' '}
                  · <When at={r.createdAt} />
                  {r.roomCode && ` · sala ${r.roomCode}`}
                  {r.status !== 'open' && ` · ${r.status}`}
                </span>
                {r.detail && <p className="adm-report-detail">{r.detail}</p>}
              </div>
            ))}
          </div>
        </>
      )}

      <h3 className="adm-h3">
        Partidas recentes
        {u.recentMatches.length > 0 && (
          <button
            className="ds-btn ghost small adm-h3-act"
            onClick={() =>
              downloadCsv(
                `matches-${u.username ?? userId}.csv`,
                ['matchId', 'game', 'mode', 'ranked', 'score', 'won', 'at', 'replayId'],
                u.recentMatches.map((m) => [
                  m.matchId,
                  m.game,
                  m.mode,
                  m.ranked ? 'ranked' : 'custom',
                  m.score,
                  m.won === null ? '' : m.won ? 'won' : 'lost',
                  m.createdAt,
                  m.replayId ?? '',
                ]),
                'user-matches',
              )
            }
          >
            Exportar CSV
          </button>
        )}
      </h3>
      {u.recentMatches.length === 0 ? (
        <ListState empty="Nenhuma partida registrada" />
      ) : (
        <div className="adm-report-list">
          {u.recentMatches.map((m) => (
            <div className="adm-report-item row" key={m.matchId}>
              <span className="ds-muted">
                {GAME_LABEL[m.game] ?? m.game} · {m.ranked ? 'Ranqueada' : 'Personalizada'} {m.mode} · {m.score} pts ·{' '}
                {m.won === null ? '—' : m.won ? 'won' : 'lost'} · <When at={m.createdAt} />
              </span>
              {m.replayId && onWatchReplay ? (
                <button className="ds-btn small" onClick={() => onWatchReplay(m.replayId as string, m.matchId)}>
                  Ver replay
                </button>
              ) : (
                <span className="ds-muted" title="Esta partida não salvou replay">
                  sem replay
                </span>
              )}
            </div>
          ))}
        </div>
      )}

      <h3 className="adm-h3">Corridas de recorde</h3>
      {u.records.length === 0 ? (
        <ListState empty="Nenhuma corrida no ranking" />
      ) : (
        <div className="adm-report-list">
          {u.records.map((r) => (
            <div className="adm-report-item row" key={r.recordId}>
              <span className="ds-muted">
                {GAME_LABEL[r.game] ?? r.game} · {r.mode} · {r.drivetrain} · {r.score} pts · <When at={r.createdAt} />
              </span>
              <span className="adm-rowacts">
                {r.replayId && onWatchReplay && (
                  <button className="ds-btn ghost small" onClick={() => onWatchReplay(r.replayId as string)}>
                    Assistir
                  </button>
                )}
                <button
                  className="ds-btn danger small"
                  disabled={busy}
                  onClick={() => {
                    if (
                      !confirmed(
                        'Apagar a',
                        `corrida de ${r.score} pts (${r.drivetrain}) de ${name}`,
                        'A corrida e o replay dela somem. Não dá para desfazer.',
                      )
                    )
                      return;
                    void act(() => adminDeleteRecord(r.recordId), 'Corrida apagada.', 'apagar a corrida');
                  }}
                >
                  Apagar
                </button>
              </span>
            </div>
          ))}
        </div>
      )}

      {u.grants.length > 0 && (
        <>
          <h3 className="adm-h3">Histórico da assinatura</h3>
          <ul className="adm-notes">
            {u.grants.map((g, i) => (
              <li key={i}>
                <span className="adm-note-body">
                  <b>{g.source}</b>
                  {g.months ? ` +${g.months}mo` : ''}
                  {g.note ? ` · ${g.note}` : ''}
                </span>
                <span className="ds-muted">
                  <When at={g.createdAt} />
                </span>
              </li>
            ))}
          </ul>
        </>
      )}

      {/* ⚠️ PAYMENTS, NOT GRANTS — and that is why the refund route had no caller. A GRANT is
          months; a PAYMENT is a transaction, and `/api/admin/supporter/refund` is keyed by the
          second. The membership history above showed only the first, so the id the route needs
          appeared nowhere in the console and a chargeback could not be recorded from it at all.
          Flagging a payment deliberately does NOT end the membership: it may cover other
          payments, so revoking is a second decision and Revoke above is where it lives. */}
      {(u.payments?.length ?? 0) > 0 && (
        <>
          <h3 className="adm-h3">Pagamentos resgatados</h3>
          <ul className="adm-notes">
            {(u.payments ?? []).map((p, i) => (
              <li key={p.transactionId ?? i}>
                <span className="adm-note-body">
                  <b>
                    {p.amount ?? '—'} {p.currency ?? ''}
                  </b>{' '}
                  · {p.kind}
                  {p.isSubscription ? ' · assinatura' : ''}
                  {p.transactionId ? (
                    <>
                      {' · '}
                      <code className="adm-guest-id">{p.transactionId}</code>
                      <CopyId id={p.transactionId} label="ID da transação" />
                    </>
                  ) : (
                    <span className="ds-muted"> · sem ID de transação</span>
                  )}
                  {p.refundedAt && <span className="ds-badge danger">estornado</span>}
                </span>
                <span className="ds-muted">
                  <When at={p.claimedAt} />
                </span>
                {p.transactionId && !p.refundedAt && (
                  <button
                    className="ds-btn danger small"
                    disabled={busy}
                    onClick={() => {
                      if (
                        !confirmed(
                          'Marcar o pagamento',
                          `${p.amount ?? ''} ${p.currency ?? ''} (${p.transactionId})`,
                          'Ele fica marcado como estornado. A assinatura NÃO é encerrada. Use Revogar acima para isso.',
                        )
                      )
                        return;
                      void act(
                        async () => (await adminRefundPayment(p.transactionId as string))?.ok === true,
                        'Pagamento marcado como estornado.',
                        'marcar o pagamento',
                      );
                    }}
                  >
                    Marcar reembolsado
                  </button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}

      {/* WHAT HAS BEEN DONE TO THIS ACCOUNT — the audit log, filtered to them. The Audit tab
          answers "what has this moderator done"; this answers the other direction, which is
          the one an appeal arrives as. */}
      <h3 className="adm-h3">Histórico de moderação</h3>
      {u.audit.length === 0 ? (
        <ListState empty="Nada foi feito com esta conta" />
      ) : (
        <ul className="adm-notes">
          {u.audit.map((a) => (
            <li key={a.id}>
              <span className="adm-note-body">
                <code>{a.action}</code>
                {a.note ? ` · ${a.note}` : ''}
                {Object.keys(a.detail).length > 0 && (
                  <span className="ds-muted"> · {JSON.stringify(a.detail)}</span>
                )}
              </span>
              <span className="ds-muted">
                {a.adminId.slice(0, 8)} · <When at={a.at} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * HOW LONG A SUSPENSION HAS LEFT, on the scale a suspension is actually set on.
 *
 * ⚠️ NOT `lockRemaining`. That one is the STANDING lock's formatter and its scale is minutes
 * and hours, because that is what a standing lock is — a few minutes for a dodge, hours for
 * leaving a match. A suspension is set in DAYS, so it rendered a one-week ban as "168 hours"
 * and would render the permanent one as "87600 hours". Two different punishments on two
 * different scales need two formatters; sharing one is how the wrong unit gets shipped.
 *
 * The exact end is in the `title`, because "6 days" is what you read a panel with and a date
 * is what you put in a reply to an appeal.
 */
function suspensionLeft(until: number): React.ReactNode {
  const ms = Math.max(0, until - Date.now());
  const hours = Math.ceil(ms / 3_600_000);
  const days = Math.round(ms / 86_400_000);
  const text =
    hours <= 48
      ? `falta${hours === 1 ? '' : 'm'} ${hours} hora${hours === 1 ? '' : 's'}`
      : days < 400
        ? `falta${days === 1 ? '' : 'm'} ${days} dia${days === 1 ? '' : 's'}`
        : 'na prática permanente';
  return <span title={new Date(until).toLocaleString()}>{text}</span>;
}

function Tile({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <div className={`adm-stat${tone ? ` ${tone}` : ''}`} title={sub}>
      <b>{value}</b>
      <span>{label}</span>
      {sub && <i className="adm-stat-sub">{sub}</i>}
    </div>
  );
}

function Fact({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="adm-fact">
      <dt>{k}</dt>
      <dd>{v}</dd>
    </div>
  );
}
