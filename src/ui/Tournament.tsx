import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Alliance } from '../types';
import { gameServerConfigured } from '../net/env';
import {
  fetchTournament,
  fetchTournaments,
  otcAdmin,
  savedAdminKey,
  savedMyTeam,
  setSavedAdminKey,
  setSavedMyTeam,
} from '../net/otcApi';
import {
  teamName,
  winnerOf,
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
 * `/torneio` lists the events; `/torneio/<id>` is one event: its matches (each with its own
 * room code and Play/Watch buttons), the ranking, the playoff alliances and the podium. The
 * organizer tools appear on the same pages once the organizer key has been entered in this
 * tab; nothing about them is hidden from the server's point of view — every write is checked
 * there against `OTC_ADMIN_KEY`.
 */

const STATUS_LABEL: Record<OtcStatus, string> = {
  setup: 'Inscrições',
  quals: 'Classificatórias',
  selection: 'Seleção de alianças',
  playoffs: 'Eliminatórias',
  done: 'Encerrado',
};

const STAGE_LABEL: Record<OtcMatch['stage'], string> = {
  qual: 'Classificatória',
  sf1: 'Semifinal 1',
  sf2: 'Semifinal 2',
  final: 'Final',
};

const fmtRs = (n: number): string => n.toFixed(2);
const fmtAvg = (n: number): string => n.toFixed(1);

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

export function Tournament({
  id,
  onOpen,
  onBack,
  onPlay,
  onWatch,
}: {
  /** the event to show, or null for the list */
  id: string | null;
  onOpen: (id: string | null) => void;
  onBack: () => void;
  /** join this match's room on this alliance */
  onPlay: (code: string, side: Alliance) => void;
  onWatch: (code: string) => void;
}) {
  const [adminKey, setAdminKey] = useState(savedAdminKey);
  const admin = adminKey !== '';
  const setKey = (k: string): void => {
    setSavedAdminKey(k);
    setAdminKey(k);
  };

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
    <TournamentDetail id={id} admin={admin} onList={() => onOpen(null)} onPlay={onPlay} onWatch={onWatch} />
  ) : (
    <TournamentList admin={admin} setKey={setKey} onOpen={onOpen} onBack={onBack} />
  );
}

// ---------------------------------------------------------------------------------------
// list
// ---------------------------------------------------------------------------------------

function TournamentList({
  admin,
  setKey,
  onOpen,
  onBack,
}: {
  admin: boolean;
  setKey: (k: string) => void;
  onOpen: (id: string) => void;
  onBack: () => void;
}) {
  const [list, setList] = useState<OtcSummary[] | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    fetchTournaments()
      .then((r) => {
        setList(r.tournaments);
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
            O organizador cria o torneio aqui mesmo, com a senha de organizador.
          </div>
        ) : (
          <div className="ds-panel-body ds-opts">
            {list.map((t) => (
              <button key={t.id} className="ds-opt" onClick={() => onOpen(t.id)}>
                <span className="ot">{t.name}</span>
                <span className="od">
                  {STATUS_LABEL[t.status]} · {t.teams} {t.teams === 1 ? 'equipe' : 'equipes'}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {admin ? <CreatePanel onCreated={onOpen} onLogout={() => setKey('')} /> : <KeyPanel setKey={setKey} />}
    </>
  );
}

function KeyPanel({ setKey }: { setKey: (k: string) => void }) {
  const [key, setLocal] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const go = (): void => {
    if (!key || busy) return;
    setBusy(true);
    otcAdmin('check', {}, key)
      .then(() => setKey(key))
      .catch((e: Error) => setErr(e.message))
      .finally(() => setBusy(false));
  };
  return (
    <div className="ds-panel">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Organizador</h2>
      </div>
      <div className="ds-panel-body stack">
        <div className="ds-field-row">
          <input
            className="ds-input grow"
            type="password"
            value={key}
            onChange={(e) => {
              setLocal(e.target.value);
              setErr('');
            }}
            onKeyDown={(e) => e.key === 'Enter' && go()}
            placeholder="Senha de organizador"
            aria-label="Senha de organizador"
          />
          <button className="ds-btn" disabled={!key || busy} aria-busy={busy} onClick={go}>
            Entrar
          </button>
        </div>
        {err && <p className="ds-hint err">{err}</p>}
      </div>
    </div>
  );
}

function CreatePanel({ onCreated, onLogout }: { onCreated: (id: string) => void; onLogout: () => void }) {
  const [name, setName] = useState('');
  const [mpt, setMpt] = useState('5');
  const [alliances, setAlliances] = useState<'2' | '4'>('4');
  const [bestOf, setBestOf] = useState<'1' | '3'>('1');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const go = (): void => {
    if (!name.trim() || busy) return;
    setBusy(true);
    otcAdmin('create', {
      name,
      matchesPerTeam: Number(mpt),
      playoffAlliances: Number(alliances),
      bestOf: Number(bestOf),
    })
      .then((v) => onCreated(v.tournament.id))
      .catch((e: Error) => setErr(e.message))
      .finally(() => setBusy(false));
  };
  return (
    <div className="ds-panel ds-panel-open">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Novo torneio</h2>
        <button className="ds-btn small ghost" onClick={onLogout}>
          Sair do modo organizador
        </button>
      </div>
      <div className="ds-panel-body stack">
        <label className="ds-field col">
          <span className="cap">Nome</span>
          <input
            className="ds-input"
            value={name}
            maxLength={40}
            onChange={(e) => setName(e.target.value)}
            placeholder="Regional Sergipe"
          />
        </label>
        <FormatPickers mpt={mpt} setMpt={setMpt} alliances={alliances} setAlliances={setAlliances} bestOf={bestOf} setBestOf={setBestOf} />
        <div className="ds-field-row">
          <button className="ds-btn primary" disabled={!name.trim() || busy} aria-busy={busy} onClick={go}>
            Criar torneio
          </button>
        </div>
        {err && <p className="ds-hint err">{err}</p>}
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
  lockMpt,
}: {
  mpt: string;
  setMpt: (v: string) => void;
  alliances: '2' | '4';
  setAlliances: (v: '2' | '4') => void;
  bestOf: '1' | '3';
  setBestOf: (v: '1' | '3') => void;
  lockMpt?: boolean;
}) {
  return (
    <div className="otc-format">
      <label className="ds-field col">
        <span className="cap">Partidas por equipe</span>
        {lockMpt ? (
          <span className="ds-num">{mpt}</span>
        ) : (
          <Select
            value={mpt}
            ariaLabel="Partidas classificatórias por equipe"
            options={Array.from({ length: 12 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))}
            onChange={setMpt}
          />
        )}
      </label>
      <label className="ds-field col">
        <span className="cap">Eliminatórias</span>
        <Select
          value={alliances}
          ariaLabel="Alianças nas eliminatórias"
          options={[
            { value: '4', label: '4 alianças (semis + final)' },
            { value: '2', label: '2 alianças (só a final)' },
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

// ---------------------------------------------------------------------------------------
// one tournament
// ---------------------------------------------------------------------------------------

function TournamentDetail({
  id,
  admin,
  onList,
  onPlay,
  onWatch,
}: {
  id: string;
  admin: boolean;
  onList: () => void;
  onPlay: (code: string, side: Alliance) => void;
  onWatch: (code: string) => void;
}) {
  const [view, setView] = useState<OtcView | null>(null);
  const [error, setError] = useState('');
  const [myTeam, setMyTeamState] = useState<string>(() => savedMyTeam(id));
  const setMyTeam = (v: string): void => {
    setMyTeamState(v);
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
  const mine = myTeam ? Number(myTeam) : null;
  const teamOptions = [
    { value: '', label: 'Todas as equipes' },
    ...t.teams.map((x) => ({ value: String(x.number), label: `${x.number} · ${x.name}` })),
  ];
  const matches = mine ? t.matches.filter((m) => m.red.includes(mine) || m.blue.includes(mine)) : t.matches;

  return (
    <>
      <button className="ds-back" onClick={onList}>
        ← Torneios
      </button>
      <h1 className="ds-h1">{t.name}</h1>
      <p className="ds-sub">
        {STATUS_LABEL[t.status]} · {t.teams.length} equipes · {t.matchesPerTeam} partidas por equipe ·{' '}
        {t.playoffAlliances} alianças · melhor de {t.bestOf}
      </p>
      {error && <p className="ds-hint err">Sem atualização: {error}</p>}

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

      {t.status !== 'setup' && (
        <div className="ds-panel ds-panel-open">
          <div className="ds-panel-h">
            <h2 className="ds-panel-title">Partidas</h2>
            <div className="otc-myteam">
              <Select value={myTeam} options={teamOptions} onChange={setMyTeam} ariaLabel="Minha equipe" />
            </div>
          </div>
          {matches.length === 0 ? (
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
                    <th>Sala</th>
                    <th className="r">Jogar</th>
                  </tr>
                </thead>
                <tbody>
                  {matches.map((m) => (
                    <MatchRow key={m.id} t={t} m={m} mine={mine} onPlay={onPlay} onWatch={onWatch} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {t.status !== 'setup' && <RankingPanel view={view} mine={mine} />}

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

      {t.status === 'setup' && !admin && (
        <div className="ds-panel">
          <div className="ds-empty">
            <div className="big">Inscrições abertas</div>
            {t.teams.length} {t.teams.length === 1 ? 'equipe cadastrada' : 'equipes cadastradas'}. A tabela sai quando
            o organizador sortear as partidas.
          </div>
        </div>
      )}

      {admin && <Organizer view={view} onChange={setView} onDeleted={onList} />}
    </>
  );
}

function TeamCell({ t, teams, m, mine }: { t: OtcTournament; teams: number[]; m: OtcMatch; mine: number | null }) {
  return (
    <td>
      <span className="otc-teams">
        {teams.map((n) => (
          <span key={n} className={n === mine ? 'otc-team mine' : 'otc-team'}>
            {n} {teamName(t, n)}
            {m.surrogates.includes(n) ? ' *' : ''}
          </span>
        ))}
      </span>
    </td>
  );
}

function MatchRow({
  t,
  m,
  mine,
  onPlay,
  onWatch,
}: {
  t: OtcTournament;
  m: OtcMatch;
  mine: number | null;
  onPlay: (code: string, side: Alliance) => void;
  onWatch: (code: string) => void;
}) {
  const w = m.result ? winnerOf(m.result) : null;
  const mySide: Alliance | null = mine ? (m.red.includes(mine) ? 'red' : m.blue.includes(mine) ? 'blue' : null) : null;
  const open = m.status === 'scheduled';
  return (
    <tr>
      <td>
        <span className="otc-mid">{m.id}</span>
        <span className="otc-stage">{m.stage === 'qual' ? '' : STAGE_LABEL[m.stage]}</span>
      </td>
      <TeamCell t={t} teams={m.red} m={m} mine={mine} />
      <TeamCell t={t} teams={m.blue} m={m} mine={mine} />
      <td className="r">
        {m.result ? (
          <span className="otc-score">
            <span className={w === 'red' ? 'won' : ''}>{m.result.red.score}</span>
            {' – '}
            <span className={w === 'blue' ? 'won' : ''}>{m.result.blue.score}</span>
            {m.status === 'review' && <span className="ds-chip off">revisão</span>}
          </span>
        ) : (
          <span className="otc-dim">—</span>
        )}
      </td>
      <td>
        <span className="otc-code">{open ? m.code : '—'}</span>
      </td>
      <td className="r">
        {open ? (
          <span className="otc-actions">
            {(!mySide || mySide === 'red') && (
              <button className="ds-btn small otc-red" onClick={() => onPlay(m.code, 'red')}>
                Vermelho
              </button>
            )}
            {(!mySide || mySide === 'blue') && (
              <button className="ds-btn small otc-blue" onClick={() => onPlay(m.code, 'blue')}>
                Azul
              </button>
            )}
            <button className="ds-btn small ghost" onClick={() => onWatch(m.code)}>
              Assistir
            </button>
          </span>
        ) : (
          <span className="otc-dim">{m.status === 'review' ? 'aguardando organizador' : 'jogada'}</span>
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
              <th className="r">RP</th>
              <th className="r">V-D-E</th>
              <th className="r">Média</th>
              <th className="r">Máx</th>
              <th className="r">Jogos</th>
            </tr>
          </thead>
          <tbody>
            {view.rankings.map((r) => (
              <tr key={r.number} className={r.number === mine ? 'otc-mine-row' : undefined}>
                <td className="rk">{r.rank}</td>
                <td>
                  {r.number} {r.name}
                </td>
                <td className="r sc">{fmtRs(r.rs)}</td>
                <td className="r">{r.rp}</td>
                <td className="r">
                  {r.wins}-{r.losses}-{r.ties}
                </td>
                <td className="r">{fmtAvg(r.avgScore)}</td>
                <td className="r">{r.maxScore}</td>
                <td className="r">{r.played}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="ds-hint otc-note">
        RS = média de RP. RP: vitória 3, empate 1, mais SWARM, POLLINATOR 1 e POLLINATOR 2. * = surrogate (não
        conta para a equipe).
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------------------
// organizer tools
// ---------------------------------------------------------------------------------------

function useOp(id: string, onChange: (v: OtcView) => void) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const run = (op: string, args: Record<string, unknown> = {}, after?: () => void): void => {
    if (busy) return;
    setBusy(true);
    setErr('');
    otcAdmin(op, { id, ...args })
      .then((v) => {
        onChange(v);
        after?.();
      })
      .catch((e: Error) => setErr(e.message))
      .finally(() => setBusy(false));
  };
  return { busy, err, run };
}

function Organizer({
  view,
  onChange,
  onDeleted,
}: {
  view: OtcView;
  onChange: (v: OtcView) => void;
  onDeleted: () => void;
}) {
  const t = view.tournament;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  return (
    <>
      {t.status === 'setup' && <SetupTools view={view} onChange={onChange} />}
      {t.status === 'selection' && <AllianceTools view={view} onChange={onChange} />}
      {t.status !== 'setup' && <ResultTools view={view} onChange={onChange} />}
      <div className="ds-panel danger">
        <div className="ds-panel-h">
          <h2 className="ds-panel-title">Apagar torneio</h2>
        </div>
        <div className="ds-panel-body stack start">
          {confirmDelete ? (
            <div className="ds-field-row">
              <button
                className="ds-btn danger"
                disabled={busy}
                onClick={() => {
                  setBusy(true);
                  otcAdmin('delete', { id: t.id })
                    .then(onDeleted)
                    .catch((e: Error) => {
                      setErr(e.message);
                      setConfirmDelete(false);
                    })
                    .finally(() => setBusy(false));
                }}
              >
                Apagar “{t.name}” e todos os resultados
              </button>
              <button className="ds-btn ghost" onClick={() => setConfirmDelete(false)}>
                Cancelar
              </button>
            </div>
          ) : (
            <button className="ds-btn danger" onClick={() => setConfirmDelete(true)}>
              Apagar torneio
            </button>
          )}
          {err && <p className="ds-hint err">{err}</p>}
        </div>
      </div>
    </>
  );
}

/** "26914 Robotech" / "26914; Robotech" / "26914 - Robotech", one per line */
function parseTeams(text: string): { number: number; name: string }[] {
  const out: { number: number; name: string }[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = line.trim().match(/^#?(\d{1,6})\s*[-;,:–—]?\s*(.*)$/);
    if (m) out.push({ number: Number(m[1]), name: m[2].trim() });
  }
  return out;
}

function SetupTools({ view, onChange }: { view: OtcView; onChange: (v: OtcView) => void }) {
  const t = view.tournament;
  const { busy, err, run } = useOp(t.id, onChange);
  const [text, setText] = useState('');
  const parsed = useMemo(() => parseTeams(text), [text]);
  const [mpt, setMpt] = useState(String(t.matchesPerTeam));
  const [alliances, setAlliances] = useState<'2' | '4'>(String(t.playoffAlliances) as '2' | '4');
  const [bestOf, setBestOf] = useState<'1' | '3'>(String(t.bestOf) as '1' | '3');
  const formatChanged =
    mpt !== String(t.matchesPerTeam) || alliances !== String(t.playoffAlliances) || bestOf !== String(t.bestOf);
  const slots = t.teams.length * t.matchesPerTeam;
  return (
    <>
      <div className="ds-panel">
        <div className="ds-panel-h">
          <h2 className="ds-panel-title">Equipes ({t.teams.length})</h2>
        </div>
        <div className="ds-panel-body stack">
          <label className="ds-field col">
            <span className="cap">Adicionar equipes, uma por linha: número e nome</span>
            <textarea
              className="ds-input"
              rows={4}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={'26914 Robotech\n12345 Outra Equipe'}
            />
          </label>
          <div className="ds-field-row">
            <button
              className="ds-btn"
              disabled={busy || parsed.length === 0}
              onClick={() => run('addTeams', { teams: parsed }, () => setText(''))}
            >
              Adicionar {parsed.length || ''} {parsed.length === 1 ? 'equipe' : 'equipes'}
            </button>
          </div>
          {t.teams.length > 0 && (
            <ul className="otc-teamlist">
              {t.teams.map((x) => (
                <li key={x.number}>
                  <span>
                    {x.number} {x.name}
                  </span>
                  <button
                    className="ds-btn small ghost"
                    disabled={busy}
                    onClick={() => run('removeTeam', { number: x.number })}
                    aria-label={`Remover ${x.number} ${x.name}`}
                  >
                    Remover
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="ds-panel ds-panel-open">
        <div className="ds-panel-h">
          <h2 className="ds-panel-title">Formato e sorteio</h2>
        </div>
        <div className="ds-panel-body stack">
          <FormatPickers mpt={mpt} setMpt={setMpt} alliances={alliances} setAlliances={setAlliances} bestOf={bestOf} setBestOf={setBestOf} />
          <div className="ds-field-row">
            <button
              className="ds-btn"
              disabled={busy || !formatChanged}
              onClick={() =>
                run('options', { matchesPerTeam: Number(mpt), playoffAlliances: Number(alliances), bestOf: Number(bestOf) })
              }
            >
              Salvar formato
            </button>
            <button
              className="ds-btn primary"
              disabled={busy || formatChanged || t.teams.length < 4}
              onClick={() => run('generate')}
            >
              Sortear classificatórias
            </button>
          </div>
          <p className="ds-hint">
            {t.teams.length < 4
              ? 'São precisas pelo menos 4 equipes.'
              : `${Math.ceil(slots / 4)} partidas${slots % 4 ? `, com ${4 - (slots % 4)} vaga(s) de surrogate` : ''}. Depois do sorteio as equipes não mudam mais.`}
          </p>
          {err && <p className="ds-hint err">{err}</p>}
        </div>
      </div>
    </>
  );
}

function AllianceTools({ view, onChange }: { view: OtcView; onChange: (v: OtcView) => void }) {
  const t = view.tournament;
  const { busy, err, run } = useOp(t.id, onChange);
  const n = t.playoffAlliances;
  // default: the top N ranked are captains, each picking the best team left (serpentine-free)
  const [picks, setPicks] = useState<string[][]>(() => {
    const order = view.rankings.map((r) => String(r.number));
    const caps = order.slice(0, n);
    const rest = order.slice(n);
    return caps.map((c, i) => [c, rest[i] ?? '']);
  });
  const options = [
    { value: '', label: '—' },
    ...view.rankings.map((r) => ({ value: String(r.number), label: `${r.rank}º · ${r.number} ${r.name}` })),
  ];
  const all = picks.flat();
  const complete = all.every((x) => x !== '') && new Set(all).size === all.length;
  return (
    <div className="ds-panel ds-panel-open">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Seleção de alianças</h2>
      </div>
      <div className="ds-panel-body stack">
        <p className="ds-hint">Já vem preenchido pelo ranking. Ajuste conforme as escolhas feitas na seleção.</p>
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
          <button
            className="ds-btn primary"
            disabled={busy || !complete}
            onClick={() => run('alliances', { alliances: picks.map((a) => a.map(Number)) })}
          >
            Confirmar alianças e abrir as eliminatórias
          </button>
        </div>
        {!complete && <p className="ds-hint">Cada aliança precisa de duas equipes diferentes, sem repetir.</p>}
        {err && <p className="ds-hint err">{err}</p>}
      </div>
    </div>
  );
}

function ResultTools({ view, onChange }: { view: OtcView; onChange: (v: OtcView) => void }) {
  const t = view.tournament;
  const { busy, err, run } = useOp(t.id, onChange);
  const review = t.matches.filter((m) => m.status === 'review');
  const [matchId, setMatchId] = useState('');
  const [rs, setRs] = useState('');
  const [bs, setBs] = useState('');
  const [rb, setRb] = useState('0');
  const [bb, setBb] = useState('0');
  const rpOpts = ['0', '1', '2', '3'].map((v) => ({ value: v, label: `${v} RP` }));
  const sel = t.matches.find((m) => m.id === matchId);
  const valid = !!sel && /^\d{1,4}$/.test(rs) && /^\d{1,4}$/.test(bs);
  return (
    <div className="ds-panel ds-panel-open">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Resultados (organizador)</h2>
      </div>
      <div className="ds-panel-body stack">
        {review.length === 0 ? (
          <p className="ds-hint">Nenhum resultado esperando revisão.</p>
        ) : (
          review.map((m) => (
            <div key={m.id} className="otc-review">
              <div>
                <b>{m.id}</b> {m.result?.red.score} – {m.result?.blue.score}
                {m.result?.flags?.map((f) => (
                  <span key={f} className="ds-hint warn otc-flag">
                    {f}
                  </span>
                ))}
                {m.result?.players && (
                  <span className="ds-hint otc-flag">
                    Na sala: {m.result.players.map((p) => `${p.name || '?'} (${p.side === 'red' ? 'V' : 'A'})`).join(', ')}
                  </span>
                )}
              </div>
              <span className="otc-actions">
                <button className="ds-btn small" disabled={busy} onClick={() => run('accept', { match: m.id })}>
                  Aceitar
                </button>
                <button className="ds-btn small danger" disabled={busy} onClick={() => run('void', { match: m.id })}>
                  Anular e jogar de novo
                </button>
              </span>
            </div>
          ))
        )}

        <div className="otc-manual">
          <label className="ds-field col">
            <span className="cap">Partida</span>
            <Select
              value={matchId}
              ariaLabel="Partida para corrigir"
              options={[{ value: '', label: 'Escolha…' }, ...t.matches.map((m) => ({ value: m.id, label: m.id }))]}
              onChange={setMatchId}
            />
          </label>
          <label className="ds-field col">
            <span className="cap">Vermelho</span>
            <input className="ds-input otc-score-in" inputMode="numeric" value={rs} onChange={(e) => setRs(e.target.value.replace(/\D/g, ''))} />
          </label>
          <label className="ds-field col">
            <span className="cap">Bônus vermelho</span>
            <Select value={rb} options={rpOpts} onChange={setRb} ariaLabel="RP bônus do vermelho" />
          </label>
          <label className="ds-field col">
            <span className="cap">Azul</span>
            <input className="ds-input otc-score-in" inputMode="numeric" value={bs} onChange={(e) => setBs(e.target.value.replace(/\D/g, ''))} />
          </label>
          <label className="ds-field col">
            <span className="cap">Bônus azul</span>
            <Select value={bb} options={rpOpts} onChange={setBb} ariaLabel="RP bônus do azul" />
          </label>
        </div>
        <div className="ds-field-row">
          <button
            className="ds-btn"
            disabled={busy || !valid}
            onClick={() =>
              run('manual', { match: matchId, red: { score: Number(rs), bonusRp: Number(rb) }, blue: { score: Number(bs), bonusRp: Number(bb) } })
            }
          >
            Lançar placar
          </button>
          <button className="ds-btn danger" disabled={busy || !sel} onClick={() => run('void', { match: matchId })}>
            Anular e gerar sala nova
          </button>
        </div>
        {err && <p className="ds-hint err">{err}</p>}
      </div>
    </div>
  );
}
