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
  type OtcNacional,
  type OtcRoomState,
} from '../net/otcApi';
import {
  allianceCountFor,
  awaitedTeam,
  currentCaptain,
  invitable,
  teamName,
  type OtcCard,
  type OtcSlotKind,
  type OtcMatch,
  type OtcPerson,
  type OtcSummary,
  type OtcTournament,
  type OtcView,
} from '../net/otcTournament';
import { Select } from './Select';
import { formatTeamNumber } from '../net/api';
import { OperatorPanel } from './OperatorPanel';
import { STATUS_LABEL, dateTime, kindLabel } from './otcLabels';
import { BR_STATES, stateName } from '../net/otcPanel';
import { inMyState, operatorStateRefusal, stateLabel, statesOf, statesText, teamStateRefusal, tournamentState } from '../net/otcStates';

/** `/torneio/painel`: the state operator's panel (OperatorPanel.tsx) */
const OTC_PANEL_ID = 'painel';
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

// ---- the organizer's operator roster ----------------------------------------------------

/** a roster operator as the server lists her: `states` (0908) or `state` (0904) are absent from an older server */
type RosterOperator = OtcPerson & { state?: string | null; states?: string[] };

/** the organizer's registered operators (server 0902); `null` while loading or not admin */
function useOperatorRoster(enabled: boolean) {
  const [roster, setRoster] = useState<RosterOperator[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    otcAct<{ operators: RosterOperator[] }>('operatorRoster')
      .then((r) => live && (setRoster(r.operators), setError('')))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [enabled]);
  return { roster, setRoster, error };
}

/**
 * pick operators from a list of accounts (one or more). With a regional's `state`, only the
 * operators who run it (or who have no state yet) are offered; one already picked who does not
 * fit stays visible, marked, so she can be unticked (the server refuses saving her).
 */
function OperatorPicker({
  options,
  picked,
  onChange,
  disabled,
  state,
}: {
  options: RosterOperator[];
  picked: string[];
  onChange: (ids: string[]) => void;
  disabled?: boolean;
  state?: string | null;
}) {
  const toggle = (id: string): void =>
    onChange(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);
  const fits = (p: RosterOperator): boolean => !state || statesOf(p).length === 0 || statesOf(p).includes(state);
  const shown = options.filter((p) => fits(p) || picked.includes(p.userId));
  if (!shown.length) {
    return <p className="ds-hint">Nenhuma operadora cadastrada opera {stateName(state) ?? 'este estado'}. Atribua o estado em “Operadoras cadastradas”.</p>;
  }
  return (
    <div className="otc-picks" role="group" aria-label="Operadoras">
      {shown.map((p) => {
        const st = statesOf(p);
        return (
          <label key={p.userId} className="ds-checkline">
            <input type="checkbox" checked={picked.includes(p.userId)} disabled={disabled} onChange={() => toggle(p.userId)} />
            {p.name}
            <span className="otc-dim">{fits(p) ? (st.length ? st.join(', ') : 'sem estado') : `não opera ${state}`}</span>
          </label>
        );
      })}
    </div>
  );
}

/** "@a, @b" for the older server, which reads typed usernames */
const usernamesOf = (people: OtcPerson[], ids: string[]): string =>
  ids.map((id) => people.find((p) => p.userId === id)?.name ?? '').filter((n) => n.startsWith('@')).join(' ');

const STATE_OPTIONS = [{ value: '', label: 'Sem estado' }, ...BR_STATES.map((s) => ({ value: s.uf, label: `${s.name} (${s.uf})` }))];
/**
 * a tournament's state as a list row or a title shows it: the regional's state, "todos os
 * estados" for the Nacional, and for a regional with none (written before states existed)
 * "sem estado" to Robotech, who should set one, "aberto a todos os estados" to everyone else
 */
function stateTag(t: { kind: OtcSummary['kind']; state?: string | null }, admin: boolean): string {
  if (t.kind !== 'regional') return 'todos os estados';
  const uf = tournamentState(t);
  if (uf) return stateLabel(uf) ?? uf;
  return admin ? 'sem estado' : 'aberto a todos os estados';
}

const REGIONAL_STATE_OPTIONS = [{ value: '', label: 'Escolha o estado' }, ...STATE_OPTIONS.slice(1)];

/** tick the states an operator runs (0908): one or more */
function StatesPicker({ picked, onChange, disabled, label }: { picked: string[]; onChange: (s: string[]) => void; disabled?: boolean; label: string }) {
  const toggle = (uf: string): void => onChange(picked.includes(uf) ? picked.filter((x) => x !== uf) : [...picked, uf]);
  return (
    <div className="otc-picks" role="group" aria-label={label}>
      {BR_STATES.map((s) => (
        <label key={s.uf} className="ds-checkline">
          <input type="checkbox" checked={picked.includes(s.uf)} disabled={disabled} onChange={() => toggle(s.uf)} />
          {s.uf}
        </label>
      ))}
    </div>
  );
}

function RosterRow({
  p,
  busy,
  save,
}: {
  p: RosterOperator;
  busy: boolean;
  save: (op: string, args: Record<string, unknown>, after?: () => void) => void;
}) {
  const current = statesOf(p);
  const [editing, setEditing] = useState<string[] | null>(null);
  // an older server knows one state per operator: offer the single picker there
  const multi = p.states !== undefined;
  return (
    <li className="otc-roster-row">
      <span className="otc-recent-name">
        {p.name}
        <span className="otc-dim">{statesText(current) ?? 'Sem estado: pode operar regionais de qualquer estado'}</span>
      </span>
      {!multi ? (
        <Select
          value={p.state ?? ''}
          options={STATE_OPTIONS}
          onChange={(v) => save('setRosterState', { userId: p.userId, state: v })}
          ariaLabel={`Estado de ${p.name}`}
        />
      ) : editing === null ? (
        <button className="ds-btn ghost small" disabled={busy} onClick={() => setEditing(current)}>
          Estados
        </button>
      ) : null}
      <button className="ds-btn ghost small" disabled={busy} onClick={() => save('removeRosterOperator', { userId: p.userId })}>
        Remover
      </button>
      {editing !== null && (
        <div className="otc-roster-edit">
          <StatesPicker picked={editing} onChange={setEditing} disabled={busy} label={`Estados de ${p.name}`} />
          <div className="ds-field-row">
            <button
              className="ds-btn primary small"
              disabled={busy}
              onClick={() => save('setRosterStates', { userId: p.userId, states: editing }, () => setEditing(null))}
            >
              Salvar estados
            </button>
            <button className="ds-btn ghost small" disabled={busy} onClick={() => setEditing(null)}>
              Cancelar
            </button>
          </div>
        </div>
      )}
    </li>
  );
}

function RosterPanel({ roster, onChange }: { roster: RosterOperator[] | null; onChange: (r: RosterOperator[]) => void }) {
  const [user, setUser] = useState('');
  const [uf, setUf] = useState('');
  const { busy, err, run } = useAct();
  const save = (op: string, args: Record<string, unknown>, after?: () => void): void =>
    run(op, args, (v) => {
      onChange((v as { operators: RosterOperator[] }).operators);
      after?.();
    });
  return (
    <div className="ds-panel ds-panel-open">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Operadoras cadastradas</h2>
      </div>
      <div className="ds-panel-body stack">
        <p className="ds-hint">
          Cadastre aqui as contas que operam torneios e os estados de cada uma. Uma operadora só pode operar regionais dos
          seus estados; sem estado, opera qualquer um.
        </p>
        {roster === null ? (
          <div className="ds-loading">Carregando…</div>
        ) : roster.length === 0 ? (
          <p className="ds-hint">Nenhuma operadora cadastrada ainda.</p>
        ) : (
          <ul className="otc-teamlist">
            {roster.map((p) => (
              <RosterRow key={p.userId} p={p} busy={busy} save={save} />
            ))}
          </ul>
        )}
        <div className="ds-field-row">
          <input
            className="ds-input grow"
            value={user}
            onChange={(e) => setUser(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && user.trim() && save('addRosterOperator', { username: user, state: uf }, () => setUser(''))}
            placeholder="@usuário"
            aria-label="Usuário da operadora"
          />
          <Select value={uf} options={STATE_OPTIONS} onChange={setUf} ariaLabel="Estado da operadora" />
          <button className="ds-btn" disabled={busy || !user.trim()} onClick={() => save('addRosterOperator', { username: user, state: uf }, () => setUser(''))}>
            Adicionar operadora
          </button>
        </div>
        <Err text={err} />
      </div>
    </div>
  );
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
  // `painel` can never be a tournament id: the id alphabet has no `i` and no `l`
  if (id === OTC_PANEL_ID) return <OperatorPanel onOpen={(x) => onOpen(x)} onList={() => onOpen(null)} />;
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
  const [nacional, setNacional] = useState<OtcNacional[]>([]);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    fetchTournaments()
      .then((r) => {
        setList(r.tournaments);
        setMe(r.me);
        setNacional(r.nacional ?? []);
        setError('');
      })
      .catch((e: Error) => setError(e.message));
  }, []);
  usePoll(load, 15000);
  const ops = useOperatorRoster(!!me?.admin);
  // "Meu estado" by default for a team account with a state; Robotech starts on every state
  const myState = me?.state ?? null;
  const [scope, setScope] = useState<'' | 'mine' | 'all'>('');
  const effScope = scope || (myState && !me?.admin ? 'mine' : 'all');
  const shown = list && effScope === 'mine' ? list.filter((t) => inMyState(t, myState)) : list;

  return (
    <>
      <button className="ds-back" onClick={onBack}>
        ← Voltar
      </button>
      <h1 className="ds-h1">Torneio OTC</h1>
      <p className="ds-sub">Online Tech Challenge · BIOBUZZ 2v2</p>

      {me?.panel && (
        <div className="ds-panel">
          <div className="ds-panel-body">
            <div className="otc-panel-entry">
              <span className="otc-recent-name">
                {statesText(statesOf(me.panel)) ? `Painel estadual — ${statesText(statesOf(me.panel))}` : 'Painel estadual'}
                <span className="otc-dim">Equipes, inscrições, resultados e comunicados dos torneios que você opera.</span>
              </span>
              <button className="ds-btn primary" onClick={() => onOpen(OTC_PANEL_ID)}>
                Abrir painel
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="ds-panel">
        <div className="ds-panel-h">
          <h2 className="ds-panel-title">Torneios</h2>
          {myState && (
            <div className="otc-myteam">
              <Select
                value={effScope}
                options={[
                  { value: 'mine', label: `Meu estado (${myState})` },
                  { value: 'all', label: 'Todos os estados' },
                ]}
                onChange={(v) => setScope(v as 'mine' | 'all')}
                ariaLabel="Estados dos torneios"
              />
            </div>
          )}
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
        ) : !shown?.length ? (
          <div className="ds-empty">
            <div className="big">Nenhum torneio de {stateName(myState)}</div>
            Escolha “Todos os estados” para ver os outros.
          </div>
        ) : (
          <div className="ds-panel-body ds-opts">
            {shown.map((t) => (
              <button key={t.id} className="ds-opt" onClick={() => onOpen(t.id)}>
                <span className="ot">{t.name}</span>
                <span className="od">
                  {kindLabel(t)} {t.season} · {stateTag(t, !!me?.admin)} · {STATUS_LABEL[t.status]}
                  {t.registrationOpen ? ' · inscrições abertas' : ''} · {t.teams}{' '}
                  {t.teams === 1 ? 'equipe' : 'equipes'}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {list && <OfficialResults list={list} onOpen={onOpen} />}
      {nacional.map((n) => (
        <NacionalPanel key={n.season} n={n} admin={!!me?.admin} onSaved={load} />
      ))}

      {me && !me.signedIn && (
        <div className="ds-panel">
          <div className="ds-empty">
            <div className="big">Entre na conta da sua equipe</div>
            Para se inscrever e jogar, entre em Perfil com a conta da equipe.
          </div>
        </div>
      )}
      {me?.signedIn && <MyTeamPanel me={me} onSaved={load} />}
      {me?.admin && <CreatePanel roster={ops.roster} rosterError={ops.error} onCreated={onOpen} />}
      {me?.admin && <RosterPanel roster={ops.roster} onChange={ops.setRoster} />}
    </>
  );
}

function MyTeamPanel({ me }: { me: OtcListMe; onSaved: () => void }) {
  // THE ACCOUNT IS THE TEAM (0905): the number was given when the account was created and the
  // name is the account's @username, so there is nothing to type here any more.
  return (
    <div className="ds-panel">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Minha equipe</h2>
      </div>
      <div className="ds-panel-body stack">
        {me.team ? (
          <p>
            <span className="ds-num">{formatTeamNumber(me.team.number)}</span> · {me.team.name}
          </p>
        ) : (
          <p className="ds-hint">Esta conta ainda não tem número de equipe.</p>
        )}
        <p className="ds-hint">
          Cada conta é uma equipe: o número foi dado na criação da conta e o nome é o seu nome de usuário.
        </p>
      </div>
    </div>
  );
}

function FormatPickers({ mpt, setMpt }: { mpt: string; setMpt: (v: string) => void }) {
  return (
    <div className="otc-form">
      <label className="ds-field col">
        <span className="cap">Partidas classificatórias por equipe</span>
        <Select
          value={mpt}
          ariaLabel="Partidas classificatórias por equipe"
          options={Array.from({ length: 12 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))}
          onChange={setMpt}
        />
      </label>
    </div>
  );
}

const TYPE_HINT: Record<'regional-amistoso' | 'regional-oficial' | 'nacional-oficial', string> = {
  'regional-amistoso': 'Amistoso: não conta para o Nacional e não tem limite de participação.',
  'regional-oficial':
    'Oficial: cada equipe disputa um só regional oficial por temporada. As 10% melhores da classificação final (arredondando para cima, no mínimo 1 e no máximo 4) ganham vaga no Nacional oficial.',
  'nacional-oficial':
    'Nacional oficial: entram as equipes classificadas nos regionais oficiais da temporada, depois da data de revelação.',
};

function CreatePanel({
  roster,
  rosterError,
  onCreated,
}: {
  roster: RosterOperator[] | null;
  rosterError: string;
  onCreated: (id: string) => void;
}) {
  const [name, setName] = useState('');
  const [type, setType] = useState<'regional-amistoso' | 'regional-oficial' | 'nacional-oficial'>('regional-amistoso');
  const [season, setSeason] = useState('2026-27');
  const [uf, setUf] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const regional = !type.startsWith('nacional');
  // every regional has a state (the Nacional is open to all)
  const needsState = regional && !uf;
  // a picked operator who does not run the chosen state (the server refuses her too)
  const misfit = regional && uf ? (roster ?? []).find((p) => picked.includes(p.userId) && operatorStateRefusal({ kind: 'regional', state: uf }, { name: p.name, states: statesOf(p) })) : undefined;
  const [mpt, setMpt] = useState('5');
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
              value={type}
              ariaLabel="Tipo de torneio"
              options={[
                { value: 'regional-amistoso', label: 'Regional amistoso' },
                { value: 'regional-oficial', label: 'Regional oficial' },
                { value: 'nacional-oficial', label: 'Nacional oficial' },
              ]}
              onChange={setType}
            />
          </label>
          <label className="ds-field col">
            <span className="cap">Temporada</span>
            <input className="ds-input" value={season} maxLength={7} onChange={(e) => setSeason(e.target.value)} />
          </label>
          {regional && (
            <label className="ds-field col">
              <span className="cap">Estado</span>
              <Select value={uf} ariaLabel="Estado do regional" options={REGIONAL_STATE_OPTIONS} onChange={setUf} />
            </label>
          )}
        </div>
        <div className="ds-field col">
          <span className="cap">Operadoras</span>
          {rosterError ? (
            <p className="ds-hint err">{rosterError}</p>
          ) : roster === null ? (
            <div className="ds-loading">Carregando operadoras…</div>
          ) : roster.length === 0 ? (
            <p className="ds-hint">Nenhuma operadora cadastrada. Cadastre em “Operadoras cadastradas”, abaixo.</p>
          ) : (
            <OperatorPicker options={roster} picked={picked} onChange={setPicked} disabled={busy} state={regional ? uf || null : null} />
          )}
        </div>
        <p className="ds-hint">
          {TYPE_HINT[type]}
          {regional ? ' Só equipes do estado escolhido podem se inscrever.' : ''}
        </p>
        <FormatPickers mpt={mpt} setMpt={setMpt} />
        <div className="ds-field-row">
          <button
            className="ds-btn primary"
            disabled={busy || !name.trim() || needsState || !!misfit}
            onClick={() =>
              run(
                'create',
                {
                  name,
                  type,
                  ...(regional ? { state: uf } : {}),
                  // `kind` too, so an older server still makes the right kind (as a friendly)
                  kind: type.startsWith('nacional') ? 'nacional' : 'regional',
                  season,
                  operatorIds: picked,
                  operators: usernamesOf(roster ?? [], picked),
                  matchesPerTeam: Number(mpt),
                },
                (v) => onCreated((v as OtcView).tournament.id),
              )
            }
          >
            Criar torneio
          </button>
          {needsState && <span className="ds-hint">Escolha o estado do regional.</span>}
          {misfit && <span className="ds-hint err">{misfit.name} não opera {stateName(uf)}.</span>}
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
        {kindLabel(t)} {t.season} · {stateTag(t, !!me?.admin)} · {STATUS_LABEL[t.status]} · {t.teams.length} equipes
        {t.playoffAlliances ? ` · ${t.playoffAlliances} alianças` : ''}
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

      {t.final && <FinalPanel t={t} mine={myTeam} />}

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

      {(t.status === 'selection' || (t.selection && !t.selection.done)) && <SelectionPanel view={view} onChange={setView} />}

      {view.bracket.length > 0 && t.matches.some((m) => m.stage === 'playoff') && <BracketPanel view={view} />}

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
  } else if (t.status === 'setup' && !me.admin && !me.operator && t.kind === 'nacional' && t.official && !reg) {
    // the official Nacional: a qualified team takes its place itself (the server checks it)
    body = (
      <div className="otc-next">
        <span>Sua equipe se classificou num regional oficial desta temporada? Ocupe a vaga aqui.</span>
        <button className="ds-btn primary" disabled={busy} onClick={() => run('register', { id: t.id })}>
          Entrar com a vaga
        </button>
      </div>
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
    } else if (t.registrationOpen && teamStateRefusal(t, me.state, 'self') && me.state !== undefined) {
      // a regional of another state (or an account with none): the server refuses it too.
      // `me.state` undefined = an older server, which knows no states: leave the button.
      body = <p className="ds-hint">{teamStateRefusal(t, me.state, 'self')}</p>;
    } else if (t.registrationOpen) {
      body = (
        <div className="otc-next">
          <span>
            {reg?.status === 'rejected' ? (
              <>
                <span className="ds-chip">Recusada</span> {reg.reason ? `Motivo: ${reg.reason}. ` : ''}Corrija em Minha equipe
                (na lista de torneios) e envie de novo.
              </>
            ) : t.official && t.kind === 'regional' ? (
              'As inscrições estão abertas. Regional oficial: sua equipe só pode disputar um por temporada.'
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
        {m.stage === 'playoff' && (
          <span className="otc-stage">{KIND_LABEL[view.bracket.find((d) => d.n === m.slot)?.kind ?? 'upper']}</span>
        )}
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
  const changed = mpt !== String(t.matchesPerTeam);
  const slots = t.teams.length * t.matchesPerTeam;
  const pending = t.registrations.some((r) => r.status === 'pending');
  return (
    <div className="ds-panel ds-panel-open">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Formato e sorteio</h2>
      </div>
      <div className="ds-panel-body stack">
        <FormatPickers mpt={mpt} setMpt={setMpt} />
        <div className="ds-field-row">
          <button className="ds-btn" disabled={busy || !changed} onClick={() => run('options', { id: t.id, matchesPerTeam: Number(mpt) })}>
            Salvar formato
          </button>
          <button className="ds-btn primary" disabled={busy || changed || t.teams.length < 4} onClick={() => run('generate', { id: t.id })}>
            Sortear classificatórias
          </button>
        </div>
        <p className="ds-hint">
          {t.teams.length < 4
            ? 'São precisas pelo menos 4 equipes aprovadas.'
            : `${Math.ceil(slots / 4)} partidas${slots % 4 ? `, com ${4 - (slots % 4)} vaga(s) de surrogate` : ''}. Eliminatórias com ${allianceCountFor(t.teams.length)} alianças (tabela 13-2). O sorteio fecha as inscrições.`}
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

// ---- live alliance selection (13.7.1) --------------------------------------------------

function SelectionPanel({ view, onChange }: { view: OtcView; onChange: (v: OtcView) => void }) {
  const t = view.tournament;
  const me = view.me;
  const s = t.selection;
  const { busy, err, run } = useAct(onChange);
  const myTeam = me?.team?.number ?? null;
  const op = !!me?.operator;
  const online = new Set(view.online ?? []);
  if (myTeam !== null) online.add(myTeam); // this page is open: we are here

  // a team page says it is here, so the selection screen can tell "dropped" from "deciding"
  const ping = useCallback(() => {
    if (myTeam !== null) otcAct('here', { id: t.id }).catch(() => {});
  }, [myTeam, t.id]);
  usePoll(ping, 8000);

  if (!s) {
    const count = allianceCountFor(t.teams.length);
    return (
      <div className="ds-panel">
        <div className="ds-panel-h">
          <h2 className="ds-panel-title">Seleção de alianças</h2>
        </div>
        <div className="ds-panel-body stack">
          <p className="ds-hint">
            {t.teams.length} equipes ⇒ {count} alianças de 2 (tabela 13-2). As capitãs escolhem ao vivo, na ordem do ranking.
            Cada equipe precisa estar com esta página aberta.
          </p>
          {op ? (
            <div className="ds-field-row">
              <button className="ds-btn primary" disabled={busy} onClick={() => run('selStart', { id: t.id })}>
                Abrir a seleção de alianças
              </button>
            </div>
          ) : (
            <p className="ds-hint">Aguardando a operadora abrir a seleção.</p>
          )}
          <Err text={err} />
        </div>
      </div>
    );
  }

  const cap = currentCaptain(s);
  const awaited = awaitedTeam(s);
  const canInvite = invitable(s);
  const rankOf = new Map(view.rankings.map((r) => [r.number, r.rank]));
  const allied = new Set(s.formed.flat());
  const amCaptain = !s.done && !s.invite && myTeam !== null && cap === myTeam;
  const amInvited = !s.done && !!s.invite && s.invite.team === myTeam;
  const label = (n: number): string => `${n} ${teamName(t, n)}`;
  const turn = s.formed.length + 1;

  return (
    <div className="ds-panel ds-panel-open">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Seleção de alianças {s.done ? '(encerrada)' : 'ao vivo'}</h2>
        {op && !s.done && (
          <button className="ds-btn small ghost" disabled={busy || s.history.length === 0} onClick={() => run('selUndo', { id: t.id })}>
            Desfazer último passo
          </button>
        )}
      </div>
      <div className="ds-panel-body stack">
        <div className="otc-alliances">
          {Array.from({ length: s.count }, (_, i) => {
            const a = s.formed[i];
            const now = !s.done && i === s.formed.length;
            return (
              <div key={i} className={now ? 'otc-alliance now' : 'otc-alliance'}>
                <span className="otc-mid">A{i + 1}</span>
                <span>{a ? label(a[0]) : now && cap !== null ? label(cap) : '—'}</span>
                <span className="otc-dim">{a ? (a[1] !== undefined ? label(a[1]) : 'sem parceira') : now && s.invite ? `convite: ${label(s.invite.team)}` : ''}</span>
              </div>
            );
          })}
        </div>

        {!s.done && awaited !== null && (
          <div className={online.has(awaited) ? 'otc-turn' : 'otc-turn away'}>
            <span>
              {s.invite ? (
                <>
                  <b>{label(s.invite.team)}</b> decide o convite da A{turn} ({cap !== null ? label(cap) : ''}).
                </>
              ) : (
                <>
                  Vez da A{turn}: <b>{cap !== null ? label(cap) : ''}</b> convida uma equipe.
                </>
              )}{' '}
              {!online.has(awaited) && (
                <span className="ds-chip off">
                  {awaited} desconectada{op ? ' — aguarde, decida por ela ou marque ausente' : ' — aguardando voltar'}
                </span>
              )}
            </span>
            {amInvited && (
              <span className="otc-actions">
                <button className="ds-btn danger" disabled={busy} onClick={() => run('selRespond', { id: t.id, accept: false })}>
                  Recusar
                </button>
                <button className="ds-btn primary" disabled={busy} onClick={() => run('selRespond', { id: t.id, accept: true })}>
                  Aceitar
                </button>
              </span>
            )}
            {op && s.invite && !amInvited && (
              <span className="otc-actions">
                <button className="ds-btn small danger" disabled={busy} onClick={() => run('selRespond', { id: t.id, accept: false })}>
                  Recusar por ela
                </button>
                <button className="ds-btn small" disabled={busy} onClick={() => run('selRespond', { id: t.id, accept: true })}>
                  Aceitar por ela
                </button>
              </span>
            )}
          </div>
        )}
        {amCaptain && <p className="ds-hint ok">Sua equipe é a capitã da vez: convide uma equipe da lista.</p>}

        {!s.done && (
          <ul className="otc-teamlist">
            {s.order.map((n) => {
              const status = allied.has(n)
                ? 'em aliança'
                : s.absent.includes(n)
                  ? 'ausente'
                  : n === cap
                    ? 'capitã da vez'
                    : s.declined.includes(n)
                      ? 'recusou (pode ser capitã)'
                      : '';
              const pickable = !s.invite && canInvite.includes(n);
              return (
                <li key={n} className={allied.has(n) || s.absent.includes(n) ? 'otc-out' : undefined}>
                  <span>
                    <span className={online.has(n) ? 'otc-dot on' : 'otc-dot'} aria-label={online.has(n) ? 'conectada' : 'desconectada'} />
                    {rankOf.get(n)}º · {label(n)} {status && <span className="otc-dim">· {status}</span>}
                  </span>
                  <span className="otc-actions">
                    {pickable && (amCaptain || op) && (
                      <button className="ds-btn small primary" disabled={busy} onClick={() => run('selInvite', { id: t.id, team: n })}>
                        {amCaptain ? 'Convidar' : 'Convidar pela capitã'}
                      </button>
                    )}
                    {op && !allied.has(n) && !s.absent.includes(n) && (
                      <button className="ds-btn small ghost" disabled={busy} onClick={() => run('selAbsent', { id: t.id, team: n })}>
                        Ausente
                      </button>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        )}

        {s.log.length > 0 && (
          <ol className="otc-log">
            {s.log.slice(-8).map((l, i) => (
              <li key={i}>{l}</li>
            ))}
          </ol>
        )}
        <Err text={err} />
      </div>
    </div>
  );
}

// ---- double-elimination bracket (Tables 13-3..13-6) ------------------------------------

const KIND_LABEL: Record<OtcSlotKind, string> = { upper: 'Chave superior', lower: 'Chave inferior', final: 'Final' };

function srcLabel(src: string): string {
  if (src[0] === 'A') return `A${src.slice(1)}`;
  return `${src[0] === 'W' ? 'Vencedor' : 'Perdedor'} M${src.slice(1)}`;
}

function BracketPanel({ view }: { view: OtcView }) {
  const t = view.tournament;
  const defs = view.bracket;
  if (!defs.length) return null;
  const finals = defs.filter((d) => d.kind === 'final');
  const groups: OtcSlotKind[] = t.playoffAlliances === 2 ? ['final'] : ['upper', 'lower', 'final'];
  return (
    <div className="ds-panel">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Eliminatórias · dupla eliminação ({t.playoffAlliances} alianças)</h2>
      </div>
      <div className="ds-panel-body otc-bracket">
        {groups.map((k) => (
          <div key={k} className="otc-bracket-col">
            <span className="ds-tileset-label">{KIND_LABEL[k]}</span>
            {defs
              .filter((d) => d.kind === k)
              .map((d) => {
                const ms = t.matches.filter((m) => m.stage === 'playoff' && m.slot === d.n);
                const last = ms[ms.length - 1];
                const optional = d.kind === 'final' && finals.indexOf(d) > 0;
                if (optional && !last) {
                  return (
                    <div key={d.n} className="otc-slot otc-dim">
                      M{d.n} · se precisar
                    </div>
                  );
                }
                const w = last ? view.winners[last.id] : undefined;
                const seed = (i: 0 | 1, src: string): string => (last?.seeds ? `A${last.seeds[i]}` : srcLabel(src));
                return (
                  <div key={d.n} className="otc-slot">
                    <span className="otc-mid">M{d.n}</span>
                    <span className={w === 'red' ? 'otc-seed won' : 'otc-seed'}>{seed(0, d.red)}</span>
                    <span className="otc-dim">×</span>
                    <span className={w === 'blue' ? 'otc-seed won' : 'otc-seed'}>{seed(1, d.blue)}</span>
                    {last?.status === 'done' && last.result && (
                      <span className="otc-score">
                        {last.result.red.score}–{last.result.blue.score}
                      </span>
                    )}
                    {ms.length > 1 && <span className="otc-dim">({ms.length - 1} empate{ms.length > 2 ? 's' : ''})</span>}
                  </div>
                );
              })}
          </div>
        ))}
      </div>
    </div>
  );
}

// ---- Robotech --------------------------------------------------------------------------

function AdminPanel({ view, onChange, onDeleted }: { view: OtcView; onChange: (v: OtcView) => void; onDeleted: () => void }) {
  const t = view.tournament;
  const { busy, err, run } = useAct(onChange);
  const { roster } = useOperatorRoster(true);
  const [ops, setOps] = useState<string[]>(() => t.operators.map((p) => p.userId));
  const [uf, setUf] = useState(t.state ?? '');
  // the roster, plus anyone already operating this tournament who is not on it (typed before the roster)
  const opOptions = useMemo(
    () => [...(roster ?? []), ...t.operators.filter((p) => !(roster ?? []).some((r) => r.userId === p.userId))],
    [roster, t.operators],
  );
  const opsChanged = ops.slice().sort().join() !== t.operators.map((p) => p.userId).sort().join();
  const [user, setUser] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  // the team's number and name are the ACCOUNT's (0905): the @username is all it takes
  const canAdd = !!user.trim();
  return (
    <div className="ds-panel ds-panel-open">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Robotech</h2>
      </div>
      <div className="ds-panel-body stack">
        {t.kind === 'regional' && (
          <div className="ds-field col">
            <span className="cap">Estado do regional</span>
            {!t.state && <p className="ds-hint">Este regional não tem estado: qualquer equipe pode se inscrever. Escolha um.</p>}
            <div className="ds-field-row">
              <Select value={uf} options={REGIONAL_STATE_OPTIONS} onChange={setUf} ariaLabel="Estado do regional" />
              <button className="ds-btn" disabled={busy || !uf || uf === (t.state ?? '')} onClick={() => run('setState', { id: t.id, state: uf })}>
                Salvar estado
              </button>
            </div>
          </div>
        )}
        <div className="ds-field col">
          <span className="cap">Operadoras deste torneio</span>
          {opOptions.length === 0 ? (
            <p className="ds-hint">Nenhuma operadora cadastrada. Cadastre na página de torneios, em “Operadoras cadastradas”.</p>
          ) : (
            <OperatorPicker options={opOptions} picked={ops} onChange={setOps} disabled={busy} state={tournamentState(t)} />
          )}
          <div className="ds-field-row">
            <button
              className="ds-btn"
              disabled={busy || !opsChanged}
              onClick={() => run('setOperators', { id: t.id, userIds: ops, usernames: usernamesOf(opOptions, ops) })}
            >
              Salvar operadoras
            </button>
          </div>
        </div>
        {t.status === 'setup' && (
          <>
            <span className="ds-hint">Adicionar equipe direto (sem inscrição), por exemplo no Nacional:</span>
            <div className="otc-form">
              <input className="ds-input" value={user} onChange={(e) => setUser(e.target.value)} placeholder="@conta da equipe" aria-label="Conta da equipe" />
              <button className="ds-btn" disabled={busy || !canAdd} onClick={() => run('addTeam', { id: t.id, username: user }, () => setUser(''))}>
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

// ---- official tournaments: final classification, results, the Nacional -----------------

function FinalPanel({ t, mine }: { t: OtcTournament; mine: number | null }) {
  const fin = t.final!;
  return (
    <div className="ds-panel">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Classificação final</h2>
      </div>
      <div className="ds-panel-body stack">
        <p className="ds-hint">
          Encerrado em {dateTime(fin.at)}. Campeã e finalista primeiro, depois as demais pela classificação das classificatórias.
        </p>
        <div className="ds-table-scroll">
        <table className="ds-table otc-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Equipe</th>
            </tr>
          </thead>
          <tbody>
            {fin.standings.map((s) => (
              <tr key={s.number} className={s.number === mine ? 'otc-mine-row' : undefined}>
                <td className="ds-num">{s.rank}</td>
                <td>
                  {s.number} {s.name}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </div>
    </div>
  );
}

/** the list page: every finished OFFICIAL tournament, newest first, with its podium */
function OfficialResults({ list, onOpen }: { list: OtcSummary[]; onOpen: (id: string) => void }) {
  const done = list.filter((t) => t.official && t.final);
  if (!done.length) return null;
  return (
    <div className="ds-panel">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Resultados oficiais</h2>
      </div>
      <div className="ds-panel-body ds-opts">
        {done.map((t) => (
          <button key={t.id} className="ds-opt" onClick={() => onOpen(t.id)}>
            <span className="ot">
              {t.name} · {kindLabel(t)} {t.season}
            </span>
            <span className="od">
              {t
                .final!.standings.slice(0, 3)
                .map((s) => `${s.rank}º ${s.number} ${s.name}`)
                .join(' · ')}
              {' · '}ver classificação
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** "yyyy-mm-ddThh:mm" in local time, for a datetime-local input */
function localInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** one season's Nacional: who earned a place (hidden until Robotech's date), and the date itself */
function NacionalPanel({ n, admin, onSaved }: { n: OtcNacional; admin: boolean; onSaved: () => void }) {
  const [when, setWhen] = useState(localInput(n.revealAt));
  const { busy, err, run } = useAct();
  const places = n.regionals.reduce((a, r) => a + r.slots, 0);
  return (
    <div className="ds-panel">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Nacional {n.season} · classificados</h2>
      </div>
      <div className="ds-panel-body stack">
        <p className="ds-hint">
          As 10% melhores de cada regional oficial (arredondando para cima, no mínimo 1 e no máximo 4) ganham vaga no Nacional oficial.
          {n.regionals.length
            ? ` Regionais oficiais: ${n.regionals.map((r) => `${r.name} (${r.slots} ${r.slots === 1 ? 'vaga' : 'vagas'}${r.done ? '' : ', em andamento'})`).join(', ')}. Total: ${places} ${places === 1 ? 'vaga' : 'vagas'}.`
            : ' Nenhum regional oficial nesta temporada ainda.'}
        </p>
        {!n.revealed && (
          <div className="otc-next">
            <span>
              {n.revealAt
                ? `Os classificados serão revelados em ${dateTime(n.revealAt)}.`
                : 'Os classificados serão revelados numa data que a Robotech vai anunciar.'}
            </span>
          </div>
        )}
        {n.mine === true && (
          <p>
            <span className="ds-chip on">Classificada</span> Sua equipe tem vaga no Nacional. Entre no torneio do Nacional para ocupá-la.
          </p>
        )}
        {n.qualifiers && (
          <>
            {!n.revealed && <p className="ds-hint">Só a Robotech vê esta lista até a revelação.</p>}
            {n.qualifiers.length === 0 ? (
              <p className="ds-hint">Nenhum regional oficial terminou ainda.</p>
            ) : (
              <div className="ds-table-scroll">
              <table className="ds-table otc-table">
                <thead>
                  <tr>
                    <th>Equipe</th>
                    <th>Regional</th>
                    <th>Posição</th>
                  </tr>
                </thead>
                <tbody>
                  {n.qualifiers.map((q) => (
                    <tr key={`${q.from.id}:${q.number}`}>
                      <td>
                        {q.number} {q.name}
                      </td>
                      <td>{q.from.name}</td>
                      <td className="ds-num">{q.rank}º</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            )}
          </>
        )}
        {admin && (
          <label className="ds-field col">
            <span className="cap">Data de revelação dos classificados (Robotech)</span>
            <div className="ds-field-row">
              <input className="ds-input" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
              <button
                className="ds-btn"
                disabled={busy || !when}
                onClick={() => run('setReveal', { season: n.season, revealAt: new Date(when).toISOString() }, onSaved)}
              >
                Salvar data
              </button>
              {n.revealAt && (
                <button className="ds-btn ghost" disabled={busy} onClick={() => run('setReveal', { season: n.season, revealAt: '' }, () => (setWhen(''), onSaved()))}>
                  Tirar data (ocultar)
                </button>
              )}
            </div>
          </label>
        )}
        <Err text={err} />
      </div>
    </div>
  );
}
