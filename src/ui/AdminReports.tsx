import { useEffect, useState } from 'react';
import {
  adminFetchReports,
  adminFetchReportedUser,
  adminFetchScoreReports,
  adminResolveScoreReport,
  adminSetReportStatus,
  type ScoreReport,
} from '../net/api';
import { REPORT_LABELS, type ReportedUser, type ReportReason } from '../report';
import { NOTICE_MESSAGE_MAX } from '../notices';
import { STANDING_COST, STANDING_MAX, tierOf } from '../standing';
import { StandingEditor } from './AdminStanding';
import { SEASONS } from '../seasons';
import { AccountName, ListState, When, ago, confirmed, downloadCsv } from './adminBits';
import { adminFail } from './adminCopy';

/**
 * The REPORT QUEUE — who has been reported, how often, for what, by how many people, and
 * (the part that makes it workable) their actual matches, one click from a replay.
 *
 * A report for cheating or throwing cannot be judged from its text. The moderator has to
 * watch the match. A queue that shows the complaint but makes them go and hunt for the
 * replay somewhere else is a queue that quietly stops being worked, so the drill-down loads
 * the reports AND the reported player's recent matches in one request and puts a WATCH
 * button on every one that has a replay.
 *
 * DISTINCT REPORTERS is shown next to the total on purpose. Four reports from four people
 * and four from one are completely different signals — one is a pattern, the other might be
 * a grudge — and a queue sorted only on volume rewards whoever clicks hardest.
 */
const GAME_LABEL: Record<string, string> = Object.fromEntries(SEASONS.map((s) => [s.key, s.name]));
/** what a standing tier MEANS as a pill; every tier below warning is `danger` */
const STANDING_PILL: Record<string, string> = { good: 'ok', warning: 'warn' };

/**
 * How a replay is opened from here.
 *
 * TWO IDS, and confusing them is what made every WATCH button in the misscore queue return a
 * 404: `replayId` is what `/api/replay/<id>` serves, `matchId` is the row that points at it,
 * and the misscore queue only ever had the second one. The match is still passed — as the
 * second argument — because a moderator watching a replay from a misscore claim needs to
 * correct THAT MATCH's score, and the viewer cannot work out which match a replay belongs to
 * from the replay alone.
 */
export type WatchReplay = (replayId: string, matchId?: string) => void;

export function AdminReports({
  onWatchReplay,
  onOpenUser,
}: {
  onWatchReplay?: WatchReplay;
  onOpenUser?: (userId: string) => void;
}) {
  const [users, setUsers] = useState<ReportedUser[] | null>(null);
  const [err, setErr] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  /** OPEN FIRST, because the queue is a queue. A moderator working it wants the rows with
   *  somebody waiting on them; the rest is history and is one click away. */
  const [onlyOpen, setOnlyOpen] = useState(true);

  const load = (): void => {
    void adminFetchReports().then((u) => {
      setErr(u === null);
      if (u) setUsers(u);
    });
  };
  useEffect(load, []);

  /**
   * TRIAGE UPDATES THE ROW IN PLACE rather than re-fetching the whole queue.
   *
   * It used to call `load()` on every verdict, which re-read every reported player on the
   * service to change one number on one row — and, because the list re-sorts on recency, the
   * row you had just judged moved under the cursor while the next one slid into its place.
   * Working a queue of six was six full queue reads and six chances to press Uphold on
   * somebody you had not looked at.
   */
  const applyTriage = (userId: string): void =>
    setUsers((cur) => (cur ? cur.map((x) => (x.userId === userId ? { ...x, open: 0 } : x)) : cur));
  /** what the last verdict did, said ABOVE the list: under "Open only" the row it came from
   *  leaves the list the moment it is judged, and took its result line with it */
  const [lastVerdict, setLastVerdict] = useState<{ ok: boolean; text: string } | null>(null);

  const shown = (users ?? []).filter((u) => !onlyOpen || u.open > 0);

  return (
    <>
      <ScoreReportQueue onWatchReplay={onWatchReplay} onOpenUser={onOpenUser} />

      <h2 className="ds-h2">Moderação · denúncias</h2>
      <p className="ds-sub adm-sub">
        Jogadores que outros jogadores denunciaram, os mais recentes primeiro. Abra um para ler as denúncias e assistir às partidas recentes dele. Uma denúncia de trapaça ou de entregar partida só dá para julgar pelo replay.
      </p>

      <div className="adm-toolbar">
        <button
          className={onlyOpen ? 'ds-btn small primary' : 'ds-btn ghost small'}
          onClick={() => setOnlyOpen(true)}
        >
          Só abertas
        </button>
        <button
          className={onlyOpen ? 'ds-btn ghost small' : 'ds-btn small primary'}
          onClick={() => setOnlyOpen(false)}
        >
          Tudo
        </button>
        <span className="adm-grow" />
        {/* disabled only while the FIRST load is in flight. It was `users.length === 0` too,
            which made Refresh dead in exactly the state you press it in: the queue is empty,
            somebody says they have just reported a player, and the one control that would
            fetch them is greyed out. */}
        <button className="ds-btn ghost small" disabled={!users} onClick={load}>
          Atualizar
        </button>
        <button
          className="ds-btn ghost small"
          disabled={shown.length === 0}
          onClick={() =>
            downloadCsv(
              'reports.csv',
              ['userId', 'handle', 'username', 'open', 'total', 'reporters', 'standing', 'latest', 'reasons'],
              shown.map((u) => [
                u.userId, u.handle, u.username ?? '', u.open, u.total, u.reporters,
                u.standing ?? '', u.latest, u.reasons.map((r) => `${r.reason}x${r.n}`).join(' '),
              ]),
              'reports',
            )
          }
        >
          Exportar CSV
        </button>
      </div>

      {lastVerdict && (
        <p className={`ds-hint ${lastVerdict.ok ? 'ok' : 'err'}`} role="status">
          {lastVerdict.text}
        </p>
      )}

      {err && !users ? (
        <ListState error="carregar as denúncias" />
      ) : !users ? (
        <ListState loading="Loading reports…" />
      ) : shown.length === 0 ? (
        <ListState empty={onlyOpen ? 'Fila limpa' : 'Nenhuma denúncia'}>
          {onlyOpen && users.length > 0
            ? 'Nada está esperando decisão. Troque para Tudo para ver o histórico.'
            : 'Ninguém foi denunciado ainda.'}
        </ListState>
      ) : (
        <div className="adm-reports">
          {shown.map((u) => (
            <ReportedRow
              key={u.userId}
              u={u}
              expanded={open === u.userId}
              onToggle={() => setOpen(open === u.userId ? null : u.userId)}
              onWatchReplay={onWatchReplay}
              onOpenUser={onOpenUser}
              onTriaged={(text) => {
                applyTriage(u.userId);
                setLastVerdict({ ok: true, text });
              }}
              onFailed={(text) => setLastVerdict({ ok: false, text })}
            />
          ))}
        </div>
      )}
    </>
  );
}

function ReportedRow({
  u,
  expanded,
  onToggle,
  onWatchReplay,
  onOpenUser,
  onTriaged,
  onFailed,
}: {
  u: ReportedUser;
  expanded: boolean;
  onToggle: () => void;
  onWatchReplay?: WatchReplay;
  onOpenUser?: (userId: string) => void;
  /** the verdict landed; `text` says what it did and how many people were told */
  onTriaged: (text: string) => void;
  onFailed: (text: string) => void;
}) {
  const [detail, setDetail] = useState<Awaited<ReturnType<typeof adminFetchReportedUser>>>(null);
  const [busy, setBusy] = useState(false);
  /** the moderator's own words (0057): to the players who reported, and to the reported */
  const [toReporters, setToReporters] = useState('');
  const [toPlayer, setToPlayer] = useState('');

  useEffect(() => {
    if (!expanded || detail) return;
    void adminFetchReportedUser(u.userId).then((d) => d && setDetail(d));
  }, [expanded, detail, u.userId]);

  const triage = async (status: 'reviewed' | 'dismissed'): Promise<void> => {
    if (
      status === 'reviewed' &&
      !confirmed(
        'Aceitar as denúncias contra',
        u.handle,
        `Isso custa ${STANDING_COST.reportUpheld} de reputação, bloqueia o ranqueado e tira ` +
          ' de rating. Cada repetição custa mais.',
      )
    )
      return;
    setBusy(true);
    const out = await adminSetReportStatus(u.userId, status, { reporters: toReporters, player: toPlayer });
    setBusy(false);
    if (!out) {
      onFailed(adminFail(status === 'reviewed' ? 'aceitar as denúncias' : 'descartar as denúncias'));
      return;
    }
    setToReporters('');
    setToPlayer('');
    setDetail(null);
    onTriaged(
      `Denúncias contra ${u.handle} ${status === 'reviewed' ? 'aceitas' : 'descartadas'}.` +
        (out.notified !== null ? ` ${out.notified} ${out.notified === 1 ? 'person' : 'people'} told.` : ''),
    );
  };
  // how many distinct people filed the OPEN reports — the ones the verdict below is sent to
  const openReporters = new Set(
    (detail?.reports ?? []).filter((r) => r.status === 'open').map((r) => r.reporterUsername ?? r.reporterHandle),
  ).size;

  return (
    <div className={`adm-report ${expanded ? 'open' : ''}`}>
      <button className="adm-report-head" onClick={onToggle}>
        <span className="adm-report-who">
          <b>{u.handle}</b>
          {u.username && <span className="ds-muted"> @{u.username}</span>}
        </span>
        <span className="adm-report-counts">
          {/* OPEN is the number a moderator is working through; TOTAL is the history. Both,
              because a player with 1 open and 40 reviewed is a different problem. */}
          {u.open > 0 && <span className="ds-badge warn">{u.open} abertas</span>}
          <span className="ds-badge">{u.total} no total</span>
          <span className="ds-badge">{u.reporters} denunciante{u.reporters === 1 ? '' : 's'}</span>
          {/* STANDING is the corroborating half. Reports are what other players CLAIM; this
              is what the server itself watched them do — a full standing next to twelve
              reports reads very differently from a collapsed one. */}
          {typeof u.standing === 'number' && u.standing < STANDING_MAX && (
            <span className={`ds-badge ${STANDING_PILL[tierOf(u.standing).key] ?? 'danger'}`}>
              {tierOf(u.standing).name} {u.standing}
            </span>
          )}
        </span>
        <span className="adm-report-reasons ds-muted">
          {u.reasons.slice(0, 3).map((r) => `${REPORT_LABELS[r.reason as ReportReason] ?? r.reason} ×${r.n}`).join(' · ')}
        </span>
        <span className="adm-report-when ds-muted">{ago(u.latest)}</span>
        <span className="adm-report-caret">{expanded ? '▾' : '▸'}</span>
      </button>

      {expanded && (
        <div className="adm-report-body">
          {!detail ? (
            <ListState loading="Loading…" />
          ) : (
            <>
              <h3 className="adm-h3">Denúncias</h3>
              <div className="adm-report-list">
                {detail.reports.map((r) => (
                  <div className="adm-report-item" key={r.id}>
                    <span className="ds-badge">{REPORT_LABELS[r.reason] ?? r.reason}</span>
                    <span className="adm-report-by ds-muted">
                      por {r.reporterUsername ? `@${r.reporterUsername}` : r.reporterHandle} ·{' '}
                      <When at={r.createdAt} />
                      {r.roomCode && ` · sala ${r.roomCode}`}
                      {r.status !== 'open' && ` · ${r.status}`}
                    </span>
                    {r.detail && <p className="sr-detail">{r.detail}</p>}
                  </div>
                ))}
              </div>

              {onOpenUser && (
                <div className="adm-toolbar">
                  {/* THE WAY OUT TO THE WHOLE ACCOUNT. The drill-down answers "what are they
                      accused of"; the questions it cannot — is this their first week, have
                      they filed forty reports of their own, has somebody already warned them
                      — live on the account, and there was no link to it from here. */}
                  <button className="ds-btn ghost small" onClick={() => onOpenUser(u.userId)}>
                    Abrir conta completa
                  </button>
                </div>
              )}

              {/* WHAT THE SERVER SAW, and the controls to overrule it, in one place.
                  This used to be a read-only list: a moderator could see that someone had
                  been charged for three abandons and had no way to say the room crashed. The
                  editor is the same component the Moderation tab's user search opens, so
                  there is one standing panel in the console rather than two that drift. */}
              <h3 className="adm-h3">O que o servidor viu</h3>
              <StandingEditor userId={u.userId} handleHint={u.handle} />

              <h3 className="adm-h3">Partidas recentes dele</h3>
              {detail.matches.length === 0 ? (
                <ListState empty="Nenhuma partida registrada" />
              ) : (
                <div className="adm-report-list">
                  {detail.matches.map((m) => (
                    <div className="adm-report-item row" key={m.matchId}>
                      <span className="ds-muted">
                        {GAME_LABEL[m.game] ?? m.game} · {m.ranked ? 'Ranqueada' : 'Personalizada'} {m.mode} ·{' '}
                        {m.score} pts · {m.won === null ? '—' : m.won ? 'won' : 'lost'} ·{' '}
                        <When at={m.createdAt} />
                      </span>
                      {m.replayId && onWatchReplay ? (
                        <button
                          className="ds-btn small"
                          onClick={() => onWatchReplay(m.replayId as string, m.matchId)}
                        >
                          Ver replay
                        </button>
                      ) : (
                        <span className="ds-muted" title="Esta partida não salvou replay">sem replay</span>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* WHO IS TOLD WHAT (0057). Each reporter learns the outcome of their own report and
                  never the size of the penalty; the reported player, on an upheld verdict,
                  learns what it cost and why. Both messages are optional and quoted as the
                  moderator's note. */}
              {u.open > 0 && (
                <>
                  <h3 className="adm-h3">Avisar</h3>
                  <div className="adm-tell">
                    <p className="ds-hint">
                      Aceitar avisa {openReporters === 1 ? 'o denunciante' : `os ${openReporters || u.reporters} denunciantes`}{' '}
                      que houve providência e avisa {u.handle} quanto custou. Descartar avisa os denunciantes que não houve providência.
                    </p>
                    <label className="as-field">
                      <span className="as-cap">Mensagem aos denunciantes (opcional)</span>
                      <textarea
                        className="ds-input"
                        rows={2}
                        maxLength={NOTICE_MESSAGE_MAX}
                        value={toReporters}
                        onChange={(e) => setToReporters(e.target.value)}
                      />
                    </label>
                    <label className="as-field">
                      <span className="as-cap">Mensagem para {u.handle} (opcional, enviada se aceita)</span>
                      <textarea
                        className="ds-input"
                        rows={2}
                        maxLength={NOTICE_MESSAGE_MAX}
                        value={toPlayer}
                        onChange={(e) => setToPlayer(e.target.value)}
                      />
                    </label>
                  </div>
                </>
              )}

              <div className="sr-actions">
                {/* Triage marks the PLAYER, not each complaint — that is how the queue is
                    actually worked: you watch their matches and then make one call. */}
                <button className="ds-btn ghost small" disabled={busy || u.open === 0} onClick={() => void triage('dismissed')}>
                  Descartar {u.open > 0 ? `(${u.open})` : ''}
                </button>
                <button className="ds-btn small" disabled={busy || u.open === 0} onClick={() => void triage('reviewed')}>
                  Aceitar {u.open > 0 ? `(${u.open})` : ''}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * The MISSCORE queue — claims about a RESULT rather than about a person.
 *
 * Its own section because it is answered differently. A player report is judged by watching
 * someone drive; a misscore is judged by opening the replay and checking the arithmetic, and
 * the verdict is about the SCORE, not about the reporter. The reporter only enters it when
 * the claim turns out to be empty — which is what SMITE is for, and why every row shows how
 * many claims that person has filed and how many were rejected before offering it.
 *
 * UPHOLD costs nobody anything. There is no automatic re-score behind it: the score is
 * corrected from the replay (WATCH, then the score editor beside the field), where the evidence
 * is. What upholding does is mark the claim as real, which is what stops the filer's
 * rejected-count from growing and is the record that the sim got something wrong.
 *
 * EITHER VERDICT IS SENT TO THE FILER (0057), with the message typed on the row: upheld with the
 * corrected numbers when the match has been corrected (hence the "Score corrected" chip, so a
 * moderator can see they have not done that half yet), rejected with what a smite cost.
 */
function ScoreReportQueue({
  onWatchReplay,
  onOpenUser,
}: {
  onWatchReplay?: WatchReplay;
  onOpenUser?: (userId: string) => void;
}) {
  const [rows, setRows] = useState<ScoreReport[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  /** each row's message to its filer, by claim id */
  const [msgs, setMsgs] = useState<Record<string, string>>({});
  const load = (): void => {
    void adminFetchScoreReports('open').then((r) => setRows(r ?? []));
  };
  useEffect(load, []);
  if (!rows || rows.length === 0) return null;

  const resolve = (id: string, verdict: 'upheld' | 'rejected', smite: number): void => {
    if (
      smite > 0 &&
      !confirmed(
        'Rejeitar esta reclamação e tirar',
        `${smite} de reputação de quem a fez`,
        'Só para reclamação feita de má-fé.',
      )
    )
      return;
    setBusy(id);
    void adminResolveScoreReport(id, verdict, smite, msgs[id]).then(() => {
      setBusy(null);
      setMsgs(({ [id]: _sent, ...rest }) => rest);
      load();
    });
  };

  return (
    <>
      <h2 className="ds-h2">Moderação · placares errados</h2>
      <p className="ds-sub adm-sub">
        Reclamações de que uma partida pontuou errado. Abra o replay, confira e corrija o placar lá se precisar mudar: ACEITA registra que a sim errou, REJEITAR encerra. Puna só uma reclamação feita de má-fé. Quem reclamou é avisado em qualquer caso. O número ao lado de cada um é quantas reclamações dele já foram rejeitadas.
      </p>
      <div className="sr-list">
        {rows.map((r) => (
          <div key={r.id} className="sr-row">
            <div className="sr-head">
              <AccountName
                userId={r.reporterId}
                handle={r.reporterHandle}
                username={r.reporterUsername}
                known
                onOpen={onOpenUser}
              />
              <span className="ds-badge">{GAME_LABEL[r.game] ?? r.game}</span>
              {r.reporterRejected > 0 && (
                <span className="ds-badge warn">
                  {r.reporterRejected} de {r.reporterFiled} rejeitadas
                </span>
              )}
              {r.corrected === true && <span className="ds-badge ok">Placar corrigido</span>}
              {r.corrected === false && r.matchId && <span className="ds-badge">Placar não corrigido</span>}
              <span className="ds-muted">{new Date(r.createdAt).toLocaleString()}</span>
            </div>
            <p className="adm-report-detail">{r.detail}</p>
            <label className="as-field sr-msg">
              <span className="as-cap">Mensagem para {r.reporterUsername ? `@${r.reporterUsername}` : r.reporterHandle} (opcional)</span>
              <textarea
                className="ds-input"
                rows={2}
                maxLength={NOTICE_MESSAGE_MAX}
                value={msgs[r.id] ?? ''}
                onChange={(e) => setMsgs((cur) => ({ ...cur, [r.id]: e.target.value }))}
              />
            </label>
            <div className="adm-report-actions">
              {/* THE REPLAY, not the match. This button passed `matchId` to a route that
                  serves replays by `replays.id`, so it 404'd on every single claim — the one
                  thing a misscore queue exists to let a moderator do. A claim whose match
                  never finished writing, or whose replay was purged with an archived season,
                  genuinely has nothing to open, and says so instead of offering a dead button. */}
              {onWatchReplay &&
                (r.replayId ? (
                  <button className="ds-btn ghost small" onClick={() => onWatchReplay(r.replayId!, r.matchId ?? undefined)}>
                    ASSISTIR
                  </button>
                ) : (
                  <span className="ds-muted" title={r.matchId ? 'Esta partida não salvou replay' : 'Esta reclamação não aponta para nenhuma partida salva'}>
                    sem replay
                  </span>
                ))}
              <button
                className="ds-btn ghost small"
                disabled={busy === r.id}
                onClick={() => resolve(r.id, 'upheld', 0)}
              >
                ACEITA
              </button>
              <button
                className="ds-btn ghost small"
                disabled={busy === r.id}
                onClick={() => resolve(r.id, 'rejected', 0)}
              >
                REJEITAR
              </button>
              {/* the smite, sized by the moderator. Three rungs rather than a free number:
                  "wrong", "wrong again", and "using the queue as a weapon" are the three
                  judgements actually being made, and a text box invites a fourth that is just
                  a mood. */}
              {[25, 50, 100].map((n) => (
                <button
                  key={n}
                  className="ds-btn danger small"
                  disabled={busy === r.id}
                  onClick={() => resolve(r.id, 'rejected', n)}
                  title={`Rejeitar e tirar ${n} pontos de reputação de ${r.reporterUsername ?? r.reporterHandle}`}
                >
                  PUNIR −{n}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
