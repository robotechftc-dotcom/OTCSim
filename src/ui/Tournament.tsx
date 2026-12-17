import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Alliance } from '../types';
import { gameServerConfigured } from '../net/env';
import {
  fetchLive,
  fetchTournament,
  fetchTournaments,
  otcAct,
  savedMyTeam,
  setSavedMyTeam,
  type OtcListMe,
  type OtcRoomState,
} from '../net/otcApi';
import {
  teamName,
  type OtcCard,
  type OtcMatch,
  type OtcStatus,
  type OtcSummary,
  type OtcTournament,
  type OtcView,
} from '../net/otcTournament';
import { Select } from './Select';
import { onUserActive, userIdle } from './userActivity';

/**
 * OTC (Online Tech Challenge) — the tournament pages. Fork-only (docs/otc.md).
 *
 * `/torneio` lists the events (and holds "my team" and, for Robotech, "new tournament");
 * `/torneio/<id>` is one event. What a visitor sees depends on the account, as the server
 * reports it in `view.me`: a team applies and joins its own matches; a referee starts,
 * aborts and confirms them; an operator runs registrations and the schedule; Robotech names
 * the operators. Every write is checked again on the server.
 */

const STATUS_LABEL: Record<OtcStatus, string> = {
  setup: 'Inscrições',
  quals: 'Classificatórias',
  selection: 'Seleção de alianças',
  playoffs: 'Eliminatórias',
  done: 'Encerrado',
};

const STAGE_LABEL: Record<OtcMatch['stage'], string> = {
  qual: '',
  sf1: 'Semifinal 1',
  sf2: 'Semifinal 2',
  final: 'Final',
};

const f2 = (n: number): string => n.toFixed(2);
const f1 = (n: number): string => n.toFixed(1);

/** poll while someone is looking; an idle or hidden tab does not keep the Fly machine awake */
function usePoll(load: () => void, ms: number): void {
  useEffect(() => {
    const tick = (): void => {
      if (!userIdle()) load();
    };
    load();
    const t = window.setInterval(tick, ms);
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') load();
    };
    document.addEventListener('visibilitychange', onVisible);
    const unwake = onUserActive(load);
    return () => {
      window.clearInterval(t);
      document.removeEventListener('visibilitychange', onVisible);
      unwake();
    };
  }, [load, ms]);
}

/** one operation at a time, with its error line */
function useAct(onView?: (v: OtcView) => void) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const run = (op: string, args: Record<string, unknown> = {}, after?: (v: unknown) => void): void => {
    if (busy) return;
    setBusy(true);
    setErr('');
    otcAct<unknown>(op, args)
      .then((v) => {
        if (onView && v && typeof v === 'object' && 'tournament' in (v as object)) onView(v as OtcView);
        after?.(v);
      })
      .catch((e: Error) => setErr(e.message))
      .finally(() => setBusy(false));
  };
  return { busy, err, run };
}

function Err({ text }: { text: string }) {
  return text ? <p className="ds-hint err">{text}</p> : null;
}

export function Tournament({
  id,
  onOpen,
  onBack,
  onPlay,
  onWatch,
}: {
  id: string | null;
  onOpen: (id: string | null) => void;
  onBack: () => void;
  /** join this match's room on this alliance */
  onPlay: (code: string, side: Alliance) => void;
  onWatch: (code: string) => void;
}) {
  if (!gameServerConfigured()) {
    return (
      <>
        <button className="ds-back" onClick={onBack}>
          ← Voltar
        </button>
        <h1 className="ds-h1">Torneio OTC</h1>
        <div className="ds-panel">
          <div className="ds-empty">
            <div className="big">Sem servidor do jogo</div>
            Este site foi publicado sem servidor, e os torneios rodam nele.
          </div>
        </div>
      </>
    );
  }
  return id ? (
    <TournamentDetail id={id} onList={() => onOpen(null)} onPlay={onPlay} onWatch={onWatch} />
  ) : (
    <TournamentList onOpen={onOpen} onBack={onBack} />
  );
}

// =======================================================================================
// the list
// =======================================================================================

function TournamentList({ onOpen, onBack }: { onOpen: (id: string) => void; onBack: () => void }) {
  const [list, setList] = useState<OtcSummary[] | null>(null);
  const [me, setMe] = useState<OtcListMe | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    fetchTournaments()
      .then((r) => {
        setList(r.tournaments);
        setMe(r.me);
        setError('');
      })
      .catch((e: Error) => setError(e.message));
  }, []);
  usePoll(load, 15000);

  return (
    <>
      <button className="ds-back" onClick={onBack}>
        ← Voltar
      </button>
      <h1 className="ds-h1">Torneio OTC</h1>
      <p className="ds-sub">Online Tech Challenge · BIOBUZZ 2v2</p>

      <div className="ds-panel">
        <div className="ds-panel-h">
          <h2 className="ds-panel-title">Torneios</h2>
        </div>
        {error ? (
          <div className="ds-empty">
            <div className="big">Não deu para carregar</div>
            {error}
          </div>
        ) : list === null ? (
          <div className="ds-loading">Carregando torneios…</div>
        ) : list.length === 0 ? (
          <div className="ds-empty">
            <div className="big">Nenhum torneio ainda</div>
            Os torneios aparecem aqui quando a Robotech criar.
          </div>
        ) : (
          <div className="ds-panel-body ds-opts">
            {list.map((t) => (
              <button key={t.id} className="ds-opt" onClick={() => onOpen(t.id)}>
                <span className="ot">{t.name}</span>
                <span className="od">
                  {t.kind === 'nacional' ? 'Nacional' : 'Regional'} {t.season} · {STATUS_LABEL[t.status]}
                  {t.registrationOpen ? ' · inscrições abertas' : ''} · {t.teams}{' '}
                  {t.teams === 1 ? 'equipe' : 'equipes'}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {me && !me.signedIn && (
        <div className="ds-panel">
          <div className="ds-empty">
            <div className="big">Entre na conta da sua equipe</div>
            Para se inscrever e jogar, entre em Profile com a conta da equipe.
          </div>
        </div>
      )}
      {me?.signedIn && <MyTeamPanel me={me} onSaved={load} />}
      {me?.admin && <CreatePanel onCreated={onOpen} />}
    </>
  );
}

function MyTeamPanel({ me, onSaved }: { me: OtcListMe; onSaved: () => void }) {
  const [number, setNumber] = useState(me.team ? String(me.team.number) : '');
  const [name, setName] = useState(me.team?.name ?? '');
  const { busy, err, run } = useAct();
  const changed = !me.team || String(me.team.number) !== number || me.team.name !== name;
  return (
    <div className="ds-panel">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Minha equipe</h2>
      </div>
      <div className="ds-panel-body stack">
        <p className="ds-hint">
          Uma conta por equipe. A operadora do regional confere esses dados quando aprova a inscrição.
        </p>
        <div className="otc-form">
          <label className="ds-field col">
            <span className="cap">Número FTC</span>
            <input className="ds-input" inputMode="numeric" value={number} onChange={(e) => setNumber(e.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="26914" />
          </label>
          <label className="ds-field col">
            <span className="cap">Nome da equipe</span>
            <input className="ds-input" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="Robotech" />
          </label>
        </div>
        <div className="ds-field-row">
          <button className="ds-btn" disabled={busy || !changed || !number || !name.trim()} onClick={() => run('setTeam', { number: Number(number), name }, onSaved)}>
            Salvar
          </button>
        </div>
        <Err text={err} />
      </div>
    </div>
  );
}

function FormatPickers({
  mpt,
  setMpt,
  alliances,
  setAlliances,
  bestOf,
  setBestOf,
}: {
  mpt: string;
  setMpt: (v: string) => void;
  alliances: '2' | '4';
  setAlliances: (v: '2' | '4') => void;
  bestOf: '1' | '3';
  setBestOf: (v: '1' | '3') => void;
}) {
  return (
    <div className="otc-form">
      <label className="ds-field col">
        <span className="cap">Partidas por equipe</span>
        <Select
          value={mpt}
          ariaLabel="Partidas classificatórias por equipe"
          options={Array.from({ length: 12 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))}
          onChange={setMpt}
        />
      </label>
      <label className="ds-field col">
        <span className="cap">Eliminatórias</span>
        <Select
          value={alliances}
          ariaLabel="Alianças nas eliminatórias"
          options={[
            { value: '4', label: '4 alianças' },
            { value: '2', label: '2 alianças' },
          ]}
          onChange={setAlliances}
        />
      </label>
      <label className="ds-field col">
        <span className="cap">Séries</span>
        <Select
          value={bestOf}
          ariaLabel="Tamanho das séries"
          options={[
            { value: '1', label: 'Melhor de 1' },
            { value: '3', label: 'Melhor de 3' },
          ]}
          onChange={setBestOf}
        />
      </label>
    </div>
  );
}

function CreatePanel({ onCreated }: { onCreated: (id: string) => void }) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<'regional' | 'nacional'>('regional');
  const [season, setSeason] = useState('2026-27');
  const [operators, setOperators] = useState('');
  const [mpt, setMpt] = useState('5');
  const [alliances, setAlliances] = useState<'2' | '4'>('4');
  const [bestOf, setBestOf] = useState<'1' | '3'>('1');
  const { busy, err, run } = useAct();
  return (
    <div className="ds-panel ds-panel-open">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Novo torneio (Robotech)</h2>
      </div>
      <div className="ds-panel-body stack">
        <div className="otc-form">
          <label className="ds-field col">
            <span className="cap">Nome</span>
            <input className="ds-input" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="Regional Sergipe" />
          </label>
          <label className="ds-field col">
            <span className="cap">Tipo</span>
            <Select
              value={kind}
              ariaLabel="Tipo de torneio"
              options={[
                { value: 'regional', label: 'Regional' },
                { value: 'nacional', label: 'Nacional' },
              ]}
              onChange={setKind}
            />
          </label>
          <label className="ds-field col">
            <span className="cap">Temporada</span>
            <input className="ds-input" value={season} maxLength={7} onChange={(e) => setSeason(e.target.value)} />
          </label>
          <label className="ds-field col">
            <span className="cap">Operadoras (@usuário)</span>
            <input className="ds-input" value={operators} onChange={(e) => setOperators(e.target.value)} placeholder="@ftcamb" />
          </label>
        </div>
        <FormatPickers mpt={mpt} setMpt={setMpt} alliances={alliances} setAlliances={setAlliances} bestOf={bestOf} setBestOf={setBestOf} />
        <div className="ds-field-row">
          <button
            className="ds-btn primary"
            disabled={busy || !name.trim()}
            onClick={() =>
              run(
                'create',
                { name, kind, season, operators, matchesPerTeam: Number(mpt), playoffAlliances: Number(alliances), bestOf: Number(bestOf) },
                (v) => onCreated((v as OtcView).tournament.id),
              )
            }
          >
            Criar torneio
          </button>
        </div>
        <Err text={err} />
      </div>
    </div>
  );
}

// =======================================================================================
// one tournament
// =======================================================================================

function TournamentDetail({
  id,
  onList,
  onPlay,
  onWatch,
}: {
  id: string;
  onList: () => void;
  onPlay: (code: string, side: Alliance) => void;
  onWatch: (code: string) => void;
}) {
  const [view, setView] = useState<OtcView | null>(null);
  const [error, setError] = useState('');
  const [follow, setFollowState] = useState<string>(() => savedMyTeam(id));
  const setFollow = (v: string): void => {
    setFollowState(v);
    setSavedMyTeam(id, v);
  };
  const load = useCallback(() => {
    fetchTournament(id)
      .then((v) => {
        setView(v);
        setError('');
      })
      .catch((e: Error) => setError(e.message));
  }, [id]);
  usePoll(load, 5000);

  if (!view) {
    return (
      <>
        <button className="ds-back" onClick={onList}>
          ← Torneios
        </button>
        <h1 className="ds-h1">Torneio OTC</h1>
        <div className="ds-panel">
          {error ? (
            <div className="ds-empty">
              <div className="big">Não deu para carregar</div>
              {error}
            </div>
          ) : (
            <div className="ds-loading">Carregando…</div>
          )}
        </div>
      </>
    );
  }

  const t = view.tournament;
  const me = view.me;
  const myTeam = me?.team?.number ?? null;
  const highlight = myTeam ?? (follow ? Number(follow) : null);
  const teamOptions = [
    { value: '', label: 'Todas as equipes' },
    ...t.teams.map((x) => ({ value: String(x.number), label: `${x.number} · ${x.name}` })),
  ];
  const shown = highlight ? t.matches.filter((m) => m.red.includes(highlight) || m.blue.includes(highlight)) : t.matches;

  return (
    <>
      <button className="ds-back" onClick={onList}>
        ← Torneios
      </button>
      <h1 className="ds-h1">{t.name}</h1>
      <p className="ds-sub">
        {t.kind === 'nacional' ? 'Nacional' : 'Regional'} {t.season} · {STATUS_LABEL[t.status]} · {t.teams.length} equipes
        {t.operators.length ? ` · operadora: ${t.operators.map((p) => p.name).join(', ')}` : ''}
      </p>
      {error && <p className="ds-hint err">Sem atualização: {error}</p>}

      {me?.signedIn && <TeamBox view={view} onChange={setView} onPlay={onPlay} />}

      {view.podium && (
        <div className="ds-panel">
          <div className="ds-panel-h">
            <h2 className="ds-panel-title">Resultado</h2>
          </div>
          <div className="ds-panel-body otc-podium">
            <div className="otc-podium-line">
              <span className="ds-chip on">Campeã</span>
              <span>{view.podium.champion.map((n) => `${n} ${teamName(t, n)}`).join(' + ')}</span>
            </div>
            <div className="otc-podium-line">
              <span className="ds-chip">Finalista</span>
              <span>{view.podium.finalist.map((n) => `${n} ${teamName(t, n)}`).join(' + ')}</span>
            </div>
          </div>
        </div>
      )}

      {me?.referee && t.status !== 'setup' && t.status !== 'done' && <RefereePanel view={view} onChange={setView} onWatch={onWatch} />}

      {t.status !== 'setup' && (
        <div className="ds-panel ds-panel-open">
          <div className="ds-panel-h">
            <h2 className="ds-panel-title">Partidas</h2>
            {!myTeam && (
              <div className="otc-myteam">
                <Select value={follow} options={teamOptions} onChange={setFollow} ariaLabel="Acompanhar equipe" />
              </div>
            )}
          </div>
          {shown.length === 0 ? (
            <div className="ds-empty">
              <div className="big">Nenhuma partida</div>
              Essa equipe não tem partidas na tabela.
            </div>
          ) : (
            <div className="ds-table-scroll">
              <table className="ds-table otc-table">
                <thead>
                  <tr>
                    <th>Partida</th>
                    <th>Vermelho</th>
                    <th>Azul</th>
                    <th className="r">Placar</th>
                    <th className="r" />
                  </tr>
                </thead>
                <tbody>
                  {shown.map((m) => (
                    <MatchRow key={m.id} view={view} m={m} mine={highlight} myTeam={myTeam} onPlay={onPlay} onWatch={onWatch} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {t.status !== 'setup' && <RankingPanel view={view} mine={highlight} />}

      {t.alliances.length > 0 && (
        <div className="ds-panel">
          <div className="ds-panel-h">
            <h2 className="ds-panel-title">Alianças</h2>
          </div>
          <div className="ds-table-scroll">
            <table className="ds-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Capitã</th>
                  <th>Escolhida</th>
                </tr>
              </thead>
              <tbody>
                {t.alliances.map((a, i) => (
                  <tr key={i}>
                    <td className="rk">A{i + 1}</td>
                    {a.map((n) => (
                      <td key={n}>
                        {n} {teamName(t, n)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {t.status === 'setup' && !me?.operator && (
        <div className="ds-panel">
          <div className="ds-panel-h">
            <h2 className="ds-panel-title">Equipes aprovadas ({t.teams.length})</h2>
          </div>
          {t.teams.length === 0 ? (
            <div className="ds-empty">
              <div className="big">Nenhuma equipe aprovada ainda</div>
              {t.registrationOpen ? 'As inscrições estão abertas.' : 'As inscrições ainda não abriram.'}
            </div>
          ) : (
            <ul className="otc-teamlist otc-pad">
              {t.teams.map((x) => (
                <li key={x.number}>
                  <span>
                    {x.number} {x.name}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {me?.operator && <OperatorPanels view={view} onChange={setView} />}
      {me?.admin && <AdminPanel view={view} onChange={setView} onDeleted={onList} />}
    </>
  );
}

// ---- the team's own box ----------------------------------------------------------------

function TeamBox({ view, onChange, onPlay }: { view: OtcView; onChange: (v: OtcView) => void; onPlay: (code: string, side: Alliance) => void }) {
  const t = view.tournament;
  const me = view.me!;
  const { busy, err, run } = useAct(onChange);
  const reg = me.registration;
  const team = me.team;
  const next = team
    ? t.matches.find((m) => m.status === 'scheduled' && (m.red.includes(team.number) || m.blue.includes(team.number)))
    : undefined;
  const side: Alliance | null = next && team ? (next.red.includes(team.number) ? 'red' : 'blue') : null;

  let body: JSX.Element | null = null;
  if (team && t.status !== 'setup') {
    body = next && side ? (
      <div className="otc-next">
        <span>
          Próxima partida da sua equipe: <b>{next.id}</b>, aliança{' '}
          <span className={side === 'red' ? 'ds-chip red' : 'ds-chip blue'}>{side === 'red' ? 'Vermelha' : 'Azul'}</span>
        </span>
        <button className="ds-btn primary" onClick={() => onPlay(next.code, side)}>
          Entrar na partida
        </button>
      </div>
    ) : (
      <p className="ds-hint">Sua equipe não tem partida aberta agora.</p>
    );
  } else if (t.status === 'setup' && !me.admin && !me.operator) {
    if (reg?.status === 'approved') {
      body = (
        <div className="otc-next">
          <span>
            <span className="ds-chip on">Aprovada</span> {reg.number} {reg.name} está no torneio.
          </span>
          <button className="ds-btn small ghost" disabled={busy} onClick={() => run('withdraw', { id: t.id })}>
            Sair do torneio
          </button>
        </div>
      );
    } else if (reg?.status === 'pending') {
      body = (
        <div className="otc-next">
          <span>
            <span className="ds-chip off">Aguardando aprovação</span> {reg.number} {reg.name}
          </span>
          <button className="ds-btn small ghost" disabled={busy} onClick={() => run('withdraw', { id: t.id })}>
            Cancelar inscrição
          </button>
        </div>
      );
    } else if (t.registrationOpen) {
      body = (
        <div className="otc-next">
          <span>
            {reg?.status === 'rejected' ? (
              <>
                <span className="ds-chip">Recusada</span> {reg.reason ? `Motivo: ${reg.reason}. ` : ''}Corrija em Minha equipe
                (na lista de torneios) e envie de novo.
              </>
            ) : (
              'As inscrições estão abertas.'
            )}
          </span>
          <button className="ds-btn primary" disabled={busy} onClick={() => run('register', { id: t.id })}>
            {reg?.status === 'rejected' ? 'Enviar de novo' : 'Inscrever minha equipe'}
          </button>
        </div>
      );
    } else {
      body = <p className="ds-hint">As inscrições deste torneio estão fechadas.</p>;
    }
  }
  if (!body) return null;
  return (
    <div className="ds-panel">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Minha equipe</h2>
      </div>
      <div className="ds-panel-body stack">
        {body}
        <Err text={err} />
      </div>
    </div>
  );
}

// ---- matches + ranking -----------------------------------------------------------------

function TeamCell({ t, teams, m, mine }: { t: OtcTournament; teams: number[]; m: OtcMatch; mine: number | null }) {
  const r = m.status === 'done' ? m.result : undefined;
  return (
    <td>
      <span className="otc-teams">
        {teams.map((n) => {
          const card = r?.cards.filter((c) => c.team === n).map((c) => c.card);
          return (
            <span key={n} className={n === mine ? 'otc-team mine' : 'otc-team'}>
              {n} {teamName(t, n)}
              {m.surrogates.includes(n) ? ' *' : ''}
              {r?.noShow.includes(n) && <span className="ds-chip off">ausente</span>}
              {card?.map((c, i) => (
                <span key={i} className={c === 'red' ? 'ds-chip red' : 'ds-chip otc-yellow'}>
                  {c === 'red' ? 'vermelho' : 'amarelo'}
                </span>
              ))}
            </span>
          );
        })}
      </span>
    </td>
  );
}

function MatchRow({
  view,
  m,
  mine,
  myTeam,
  onPlay,
  onWatch,
}: {
  view: OtcView;
  m: OtcMatch;
  mine: number | null;
  myTeam: number | null;
  onPlay: (code: string, side: Alliance) => void;
  onWatch: (code: string) => void;
}) {
  const t = view.tournament;
  const w = view.winners[m.id];
  const mySide: Alliance | null = myTeam ? (m.red.includes(myTeam) ? 'red' : m.blue.includes(myTeam) ? 'blue' : null) : null;
  return (
    <tr className={mySide ? 'otc-mine-row' : undefined}>
      <td>
        <span className="otc-mid">{m.id}</span>
        {STAGE_LABEL[m.stage] && <span className="otc-stage">{STAGE_LABEL[m.stage]}</span>}
      </td>
      <TeamCell t={t} teams={m.red} m={m} mine={mine} />
      <TeamCell t={t} teams={m.blue} m={m} mine={mine} />
      <td className="r">
        {m.status === 'done' && m.result ? (
          <span className="otc-score">
            <span className={w === 'red' ? 'won' : ''}>{m.result.red.score}</span>
            {' – '}
            <span className={w === 'blue' ? 'won' : ''}>{m.result.blue.score}</span>
          </span>
        ) : m.status === 'review' ? (
          <span className="otc-dim">aguardando o árbitro</span>
        ) : (
          <span className="otc-dim">—</span>
        )}
      </td>
      <td className="r">
        {m.status === 'scheduled' && (
          <span className="otc-actions">
            {mySide && (
              <button className="ds-btn small primary" onClick={() => onPlay(m.code, mySide)}>
                Entrar
              </button>
            )}
            <button className="ds-btn small ghost" onClick={() => onWatch(m.code)}>
              Assistir
            </button>
          </span>
        )}
      </td>
    </tr>
  );
}

function RankingPanel({ view, mine }: { view: OtcView; mine: number | null }) {
  return (
    <div className="ds-panel">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Ranking</h2>
      </div>
      <div className="ds-table-scroll">
        <table className="ds-table otc-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Equipe</th>
              <th className="r">RS</th>
              <th className="r">Pontos</th>
              <th className="r">TIPS</th>
              <th className="r">AUTO</th>
              <th className="r">V-D-E</th>
              <th className="r">Jogos</th>
            </tr>
          </thead>
          <tbody>
            {view.rankings.map((r) => (
              <tr key={r.number} className={r.number === mine ? 'otc-mine-row' : undefined}>
                <td className="rk">{r.rank}</td>
                <td>
                  {r.number} {r.name}
                  {r.yellow && <span className="ds-chip otc-yellow">amarelo</span>}
                </td>
                <td className="r sc">{f2(r.rs)}</td>
                <td className="r">{f1(r.avgNoFoul)}</td>
                <td className="r">{f1(r.avgTips)}</td>
                <td className="r">{f1(r.avgAuto)}</td>
                <td className="r">
                  {r.wins}-{r.losses}-{r.ties}
                </td>
                <td className="r">{r.played}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="ds-hint otc-note">
        Ordem: RS (média de RP), média de pontos sem faltas, média de TIPS, média de AUTO. RP: vitória 3, empate 1, mais
        SWARM e POLLINATOR 1 e 2. Ausência ou desqualificação vale 0 e conta na média. * = surrogate.
      </p>
    </div>
  );
}

// ---- the referee -----------------------------------------------------------------------

function RefereePanel({ view, onChange, onWatch }: { view: OtcView; onChange: (v: OtcView) => void; onWatch: (code: string) => void }) {
  const t = view.tournament;
  const [live, setLive] = useState<Record<string, OtcRoomState>>({});
  const loadLive = useCallback(() => {
    fetchLive(t.id)
      .then(setLive)
      .catch(() => {});
  }, [t.id]);
  usePoll(loadLive, 3000);
  const queue = t.matches.filter((m) => m.status !== 'done').slice(0, 6);
  const [open, setOpen] = useState('');
  return (
    <div className="ds-panel ds-panel-open">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Arbitragem</h2>
      </div>
      <div className="ds-panel-body stack">
        {queue.length === 0 && <p className="ds-hint">Nenhuma partida pendente.</p>}
        {queue.map((m) => (
          <RefereeMatch
            key={m.id + m.status}
            view={view}
            m={m}
            room={live[m.id]}
            onChange={(v) => {
              onChange(v);
              loadLive();
            }}
            onWatch={onWatch}
            open={open === m.id}
            setOpen={(o) => setOpen(o ? m.id : '')}
          />
        ))}
      </div>
    </div>
  );
}

function RefereeMatch({
  view,
  m,
  room,
  onChange,
  onWatch,
  open,
  setOpen,
}: {
  view: OtcView;
  m: OtcMatch;
  room: OtcRoomState | undefined;
  onChange: (v: OtcView) => void;
  onWatch: (code: string) => void;
  open: boolean;
  setOpen: (o: boolean) => void;
}) {
  const t = view.tournament;
  const { busy, err, run } = useAct(onChange);
  const teams = [...m.red, ...m.blue];
  const seated = room?.players.length ?? 0;
  const connected = room?.players.filter((p) => p.connected).length ?? 0;
  return (
    <div className="otc-ref">
      <div className="otc-ref-head">
        <span>
          <b>{m.id}</b>{' '}
          <span className="otc-dim">
            {m.red.join(' + ')} × {m.blue.join(' + ')}
          </span>
        </span>
        <span className="otc-actions">
          {m.status === 'scheduled' && (
            <>
              <span className="ds-chip">
                {room ? (room.phase === 'playing' ? `jogando${room.timeLeft !== undefined ? ` · ${room.timeLeft}s` : ''}` : room.phase === 'done' ? 'terminou' : `${connected}/4 na sala`) : '0/4 na sala'}
              </span>
              <button className="ds-btn small ghost" onClick={() => onWatch(m.code)}>
                Assistir
              </button>
              {room?.phase === 'playing' ? (
                <button className="ds-btn small danger" disabled={busy} onClick={() => run('abort', { id: t.id, match: m.id })}>
                  Encerrar
                </button>
              ) : (
                <button className="ds-btn small primary" disabled={busy || !room || connected === 0} onClick={() => run('start', { id: t.id, match: m.id })}>
                  Iniciar{seated > 0 && connected < 4 ? ` (${4 - connected} ausente${4 - connected > 1 ? 's' : ''})` : ''}
                </button>
              )}
            </>
          )}
          {m.status === 'review' && <span className="ds-chip off">terminou · confirmar</span>}
          <button className="ds-btn small" onClick={() => setOpen(!open)}>
            {open ? 'Fechar' : m.status === 'review' ? 'Conferir placar' : 'Placar manual'}
          </button>
        </span>
      </div>
      {room && room.players.length > 0 && (
        <p className="ds-hint">
          Na sala: {room.players.map((p) => `${p.name}${p.connected ? '' : ' (caiu)'} · ${p.alliance === 'red' ? 'V' : 'A'}`).join(', ')}
        </p>
      )}
      {open && <ConfirmForm view={view} m={m} teams={teams} busy={busy} run={run} />}
      <Err text={err} />
    </div>
  );
}

function ConfirmForm({
  view,
  m,
  teams,
  busy,
  run,
}: {
  view: OtcView;
  m: OtcMatch;
  teams: number[];
  busy: boolean;
  run: (op: string, args?: Record<string, unknown>) => void;
}) {
  const t = view.tournament;
  const r = m.result;
  const [rs, setRs] = useState(r ? String(r.red.score) : '');
  const [bs, setBs] = useState(r ? String(r.blue.score) : '');
  const [noShow, setNoShow] = useState<number[]>(r?.noShow ?? []);
  const [cards, setCards] = useState<Record<number, '' | OtcCard>>({});
  const valid = /^\d{1,4}$/.test(rs) && /^\d{1,4}$/.test(bs);
  const cardOpts = [
    { value: '', label: 'Sem cartão' },
    { value: 'yellow', label: 'Amarelo' },
    { value: 'red', label: 'Vermelho' },
  ];
  const changedScore = !r || String(r.red.score) !== rs || String(r.blue.score) !== bs;
  return (
    <div className="otc-confirm">
      {r?.flags && r.flags.length > 0 && r.flags.map((f) => <p key={f} className="ds-hint warn">{f}</p>)}
      <div className="otc-form">
        <label className="ds-field col">
          <span className="cap">Placar vermelho</span>
          <input className="ds-input" inputMode="numeric" value={rs} onChange={(e) => setRs(e.target.value.replace(/\D/g, ''))} />
        </label>
        <label className="ds-field col">
          <span className="cap">Placar azul</span>
          <input className="ds-input" inputMode="numeric" value={bs} onChange={(e) => setBs(e.target.value.replace(/\D/g, ''))} />
        </label>
      </div>
      {r && (
        <p className="ds-hint">
          Do simulador: sem faltas {r.red.noFoul} × {r.blue.noFoul} · TIPS {r.red.tips} × {r.blue.tips} · AUTO {r.red.auto} × {r.blue.auto} · RP bônus{' '}
          {r.red.bonusRp} × {r.blue.bonusRp}
        </p>
      )}
      <ul className="otc-teamlist">
        {teams.map((n) => (
          <li key={n}>
            <span>
              {n} {teamName(t, n)} <span className="otc-dim">({m.red.includes(n) ? 'vermelho' : 'azul'})</span>
            </span>
            <span className="otc-actions">
              <label className="otc-check">
                <input
                  type="checkbox"
                  checked={noShow.includes(n)}
                  onChange={(e) => setNoShow((s) => (e.target.checked ? [...s, n] : s.filter((x) => x !== n)))}
                />
                Ausente
              </label>
              <Select
                value={cards[n] ?? ''}
                options={cardOpts}
                ariaLabel={`Cartão da equipe ${n}`}
                onChange={(v) => setCards((c) => ({ ...c, [n]: v as '' | OtcCard }))}
              />
            </span>
          </li>
        ))}
      </ul>
      <div className="ds-field-row">
        <button
          className="ds-btn primary"
          disabled={busy || !valid}
          onClick={() =>
            run('confirm', {
              id: t.id,
              match: m.id,
              ...(changedScore ? { red: { score: Number(rs) }, blue: { score: Number(bs) } } : {}),
              noShow,
              cards: Object.entries(cards)
                .filter(([, c]) => c)
                .map(([team, card]) => ({ team: Number(team), card })),
            })
          }
        >
          Confirmar resultado
        </button>
        {m.status === 'review' && (
          <button className="ds-btn danger" disabled={busy} onClick={() => run('replay', { id: t.id, match: m.id })}>
            Repetir a partida
          </button>
        )}
      </div>
      <p className="ds-hint">
        Dois amarelos viram vermelho, e o vermelho desqualifica: nas classificatórias só a equipe fica com 0; nas eliminatórias a
        aliança perde.
      </p>
    </div>
  );
}

// ---- the operator ----------------------------------------------------------------------

function OperatorPanels({ view, onChange }: { view: OtcView; onChange: (v: OtcView) => void }) {
  const t = view.tournament;
  return (
    <>
      {t.status === 'setup' && <RegistrationsPanel view={view} onChange={onChange} />}
      {t.status === 'setup' && <SchedulePanel view={view} onChange={onChange} />}
      {t.status === 'selection' && <AllianceTools view={view} onChange={onChange} />}
      <RefereesPanel view={view} onChange={onChange} />
    </>
  );
}

function RegistrationsPanel({ view, onChange }: { view: OtcView; onChange: (v: OtcView) => void }) {
  const t = view.tournament;
  const { busy, err, run } = useAct(onChange);
  const [reason, setReason] = useState<Record<string, string>>({});
  const pending = t.registrations.filter((r) => r.status === 'pending');
  const rejected = t.registrations.filter((r) => r.status === 'rejected');
  return (
    <div className="ds-panel">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Inscrições (operadora)</h2>
        <button className={t.registrationOpen ? 'ds-btn small danger' : 'ds-btn small primary'} disabled={busy} onClick={() => run('setRegistration', { id: t.id, open: !t.registrationOpen })}>
          {t.registrationOpen ? 'Fechar inscrições' : 'Abrir inscrições'}
        </button>
      </div>
      <div className="ds-panel-body stack">
        {pending.length === 0 && <p className="ds-hint">Nenhuma inscrição esperando aprovação.</p>}
        {pending.map((r) => (
          <div key={r.userId} className="otc-review">
            <span>
              <b>{r.number}</b> {r.name}
            </span>
            <span className="otc-actions">
              <input
                className="ds-input otc-reason"
                value={reason[r.userId] ?? ''}
                maxLength={200}
                onChange={(e) => setReason((s) => ({ ...s, [r.userId]: e.target.value }))}
                placeholder="Motivo, se recusar"
                aria-label={`Motivo da recusa de ${r.number}`}
              />
              <button className="ds-btn small danger" disabled={busy} onClick={() => run('reject', { id: t.id, userId: r.userId, reason: reason[r.userId] ?? '' })}>
                Recusar
              </button>
              <button className="ds-btn small primary" disabled={busy} onClick={() => run('approve', { id: t.id, userId: r.userId })}>
                Aprovar
              </button>
            </span>
          </div>
        ))}
        {t.teams.length > 0 && (
          <ul className="otc-teamlist">
            {t.teams.map((x) => (
              <li key={x.number}>
                <span>
                  <span className="ds-chip on">Aprovada</span> {x.number} {x.name}
                </span>
                <button className="ds-btn small ghost" disabled={busy} onClick={() => run('removeTeam', { id: t.id, number: x.number })}>
                  Remover
                </button>
              </li>
            ))}
          </ul>
        )}
        {rejected.length > 0 && (
          <p className="ds-hint">
            Recusadas: {rejected.map((r) => `${r.number} ${r.name}${r.reason ? ` (${r.reason})` : ''}`).join('; ')}
          </p>
        )}
        <Err text={err} />
      </div>
    </div>
  );
}

function SchedulePanel({ view, onChange }: { view: OtcView; onChange: (v: OtcView) => void }) {
  const t = view.tournament;
  const { busy, err, run } = useAct(onChange);
  const [mpt, setMpt] = useState(String(t.matchesPerTeam));
  const [alliances, setAlliances] = useState<'2' | '4'>(String(t.playoffAlliances) as '2' | '4');
  const [bestOf, setBestOf] = useState<'1' | '3'>(String(t.bestOf) as '1' | '3');
  const changed = mpt !== String(t.matchesPerTeam) || alliances !== String(t.playoffAlliances) || bestOf !== String(t.bestOf);
  const slots = t.teams.length * t.matchesPerTeam;
  const pending = t.registrations.some((r) => r.status === 'pending');
  return (
    <div className="ds-panel ds-panel-open">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Formato e sorteio</h2>
      </div>
      <div className="ds-panel-body stack">
        <FormatPickers mpt={mpt} setMpt={setMpt} alliances={alliances} setAlliances={setAlliances} bestOf={bestOf} setBestOf={setBestOf} />
        <div className="ds-field-row">
          <button className="ds-btn" disabled={busy || !changed} onClick={() => run('options', { id: t.id, matchesPerTeam: Number(mpt), playoffAlliances: Number(alliances), bestOf: Number(bestOf) })}>
            Salvar formato
          </button>
          <button className="ds-btn primary" disabled={busy || changed || t.teams.length < 4} onClick={() => run('generate', { id: t.id })}>
            Sortear classificatórias
          </button>
        </div>
        <p className="ds-hint">
          {t.teams.length < 4
            ? 'São precisas pelo menos 4 equipes aprovadas.'
            : `${Math.ceil(slots / 4)} partidas${slots % 4 ? `, com ${4 - (slots % 4)} vaga(s) de surrogate` : ''}. O sorteio fecha as inscrições.`}
          {pending ? ' Ainda há inscrições esperando aprovação.' : ''}
        </p>
        <Err text={err} />
      </div>
    </div>
  );
}

function RefereesPanel({ view, onChange }: { view: OtcView; onChange: (v: OtcView) => void }) {
  const t = view.tournament;
  const { busy, err, run } = useAct(onChange);
  const [names, setNames] = useState(t.referees.map((p) => p.name).join(' '));
  return (
    <div className="ds-panel">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Árbitros</h2>
      </div>
      <div className="ds-panel-body stack">
        <p className="ds-hint">A operadora já é árbitra. Para mais contas, escreva os usuários separados por espaço.</p>
        <div className="ds-field-row">
          <input className="ds-input grow" value={names} onChange={(e) => setNames(e.target.value)} placeholder="@arbitro1 @arbitro2" aria-label="Usuários dos árbitros" />
          <button className="ds-btn" disabled={busy} onClick={() => run('setReferees', { id: t.id, usernames: names })}>
            Salvar árbitros
          </button>
        </div>
        <Err text={err} />
      </div>
    </div>
  );
}

function AllianceTools({ view, onChange }: { view: OtcView; onChange: (v: OtcView) => void }) {
  const t = view.tournament;
  const { busy, err, run } = useAct(onChange);
  const n = t.playoffAlliances;
  const [picks, setPicks] = useState<string[][]>(() => {
    const order = view.rankings.map((r) => String(r.number));
    const caps = order.slice(0, n);
    const rest = order.slice(n);
    return caps.map((c, i) => [c, rest[i] ?? '']);
  });
  const options = [{ value: '', label: '—' }, ...view.rankings.map((r) => ({ value: String(r.number), label: `${r.rank}º · ${r.number} ${r.name}` }))];
  const all = picks.flat();
  const complete = all.every((x) => x !== '') && new Set(all).size === all.length;
  return (
    <div className="ds-panel ds-panel-open">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Seleção de alianças</h2>
      </div>
      <div className="ds-panel-body stack">
        <p className="ds-hint">Provisório até a seleção ao vivo: registre aqui as alianças formadas.</p>
        {picks.map((a, i) => (
          <div key={i} className="otc-alliance-row">
            <span className="otc-mid">A{i + 1}</span>
            {a.map((v, j) => (
              <Select
                key={j}
                value={v}
                options={options}
                ariaLabel={`Aliança ${i + 1}, ${j === 0 ? 'capitã' : 'escolhida'}`}
                onChange={(nv) => setPicks((p) => p.map((row, ri) => (ri === i ? row.map((x, xj) => (xj === j ? nv : x)) : row)))}
              />
            ))}
          </div>
        ))}
        <div className="ds-field-row">
          <button className="ds-btn primary" disabled={busy || !complete} onClick={() => run('alliances', { id: t.id, alliances: picks.map((a) => a.map(Number)) })}>
            Confirmar alianças e abrir as eliminatórias
          </button>
        </div>
        <Err text={err} />
      </div>
    </div>
  );
}

// ---- Robotech --------------------------------------------------------------------------

function AdminPanel({ view, onChange, onDeleted }: { view: OtcView; onChange: (v: OtcView) => void; onDeleted: () => void }) {
  const t = view.tournament;
  const { busy, err, run } = useAct(onChange);
  const [ops, setOps] = useState(t.operators.map((p) => p.name).join(' '));
  const [user, setUser] = useState('');
  const [num, setNum] = useState('');
  const [name, setName] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const canAdd = useMemo(() => !!user.trim() && /^\d{1,6}$/.test(num), [user, num]);
  return (
    <div className="ds-panel ds-panel-open">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Robotech</h2>
      </div>
      <div className="ds-panel-body stack">
        <label className="ds-field col">
          <span className="cap">Operadoras deste torneio (@usuário)</span>
          <div className="ds-field-row">
            <input className="ds-input grow" value={ops} onChange={(e) => setOps(e.target.value)} placeholder="@ftcamb" />
            <button className="ds-btn" disabled={busy} onClick={() => run('setOperators', { id: t.id, usernames: ops })}>
              Salvar operadoras
            </button>
          </div>
        </label>
        {t.status === 'setup' && (
          <>
            <span className="ds-hint">Adicionar equipe direto (sem inscrição), por exemplo no Nacional:</span>
            <div className="otc-form">
              <input className="ds-input" value={user} onChange={(e) => setUser(e.target.value)} placeholder="@conta da equipe" aria-label="Conta da equipe" />
              <input className="ds-input" inputMode="numeric" value={num} onChange={(e) => setNum(e.target.value.replace(/\D/g, ''))} placeholder="Número" aria-label="Número da equipe" />
              <input className="ds-input" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="Nome" aria-label="Nome da equipe" />
              <button className="ds-btn" disabled={busy || !canAdd} onClick={() => run('addTeam', { id: t.id, username: user, number: Number(num), name }, () => (setUser(''), setNum(''), setName('')))}>
                Adicionar equipe
              </button>
            </div>
          </>
        )}
        <div className="ds-field-row">
          {confirmDelete ? (
            <>
              <button className="ds-btn danger" disabled={busy} onClick={() => run('delete', { id: t.id }, onDeleted)}>
                Apagar “{t.name}” e todos os resultados
              </button>
              <button className="ds-btn ghost" onClick={() => setConfirmDelete(false)}>
                Cancelar
              </button>
            </>
          ) : (
            <button className="ds-btn danger" onClick={() => setConfirmDelete(true)}>
              Apagar torneio
            </button>
          )}
        </div>
        <Err text={err} />
      </div>
    </div>
  );
}
