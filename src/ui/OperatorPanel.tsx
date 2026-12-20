import { useCallback, useEffect, useMemo, useState } from 'react';
import { fetchPanel, otcAct } from '../net/otcApi';
import {
  OTC_ANNOUNCE_MAX,
  panelCounts,
  panelReport,
  regLabel,
  stateName,
  weeklyRegistrations,
  type OtcPanelData,
  type OtcPanelRegistration,
  type OtcPanelResponse,
  type OtcReport,
} from '../net/otcPanel';
import type { OtcRegStatus } from '../net/otcTournament';
import { Select } from './Select';
import { saveBlob } from './saveBlob';
import { STATUS_LABEL, dateTime, kindLabel } from './otcLabels';
import { statesOf, statesText } from '../net/otcStates';
import { onUserActive, userIdle } from './userActivity';

/**
 * OTC — the STATE OPERATOR'S PANEL, `/torneio/painel`. Fork-only (docs/otc.md).
 *
 * For an account on Robotech's operator roster (and for Robotech): the teams that took part in
 * the tournaments she operates, their registrations, the competition, results, announcements
 * and reports. The data is `OtcPanelData` (src/net/otcPanel.ts), built by the server; every
 * action here is an ordinary tournament operation (`approve`, `reject`, `setRegistration`,
 * `announce`), checked again on the server per tournament.
 *
 * Laid out on the site's own section sub-nav (`.ds-subnav-layout`, as Configure), not a
 * separate admin look.
 */

type Section = 'dashboard' | 'equipes' | 'inscricoes' | 'competicao' | 'comunicados' | 'resultados' | 'relatorios' | 'configuracoes';

const SECTIONS: { key: Section; label: string; hint: string }[] = [
  { key: 'dashboard', label: 'Dashboard', hint: 'Visão geral' },
  { key: 'equipes', label: 'Equipes', hint: 'Quem participou' },
  { key: 'inscricoes', label: 'Inscrições', hint: 'Aprovar e recusar' },
  { key: 'competicao', label: 'Competição', hint: 'Seus torneios' },
  { key: 'comunicados', label: 'Comunicados', hint: 'Avisar as equipes' },
  { key: 'resultados', label: 'Resultados', hint: 'Classificações' },
  { key: 'relatorios', label: 'Relatórios', hint: 'Planilhas CSV' },
  { key: 'configuracoes', label: 'Configurações', hint: 'Estado e conta' },
];

const isSection = (v: string): v is Section => SECTIONS.some((s) => s.key === v);

const REG_TONE: Record<OtcRegStatus, string> = { pending: 'warn', approved: 'ok', rejected: 'danger' };

const shortDate = (iso: string): string => new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
const shortDateTime = (iso: string): string => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

function RegBadge({ status }: { status: OtcRegStatus }) {
  return <span className={`ds-badge ${REG_TONE[status]}`}>{regLabel(status)}</span>;
}

function Err({ text }: { text: string }) {
  return text ? <p className="ds-hint err">{text}</p> : null;
}

export function OperatorPanel({ onOpen, onList }: { onOpen: (id: string) => void; onList: () => void }) {
  const [data, setData] = useState<OtcPanelResponse | null>(null);
  const [error, setError] = useState('');
  const [section, setSectionState] = useState<Section>(() => {
    const h = typeof location !== 'undefined' ? location.hash.slice(1) : '';
    return isSection(h) ? h : 'dashboard';
  });
  const setSection = (s: Section): void => {
    setSectionState(s);
    // the section rides the hash, so a reload or a shared link opens the same one
    history.replaceState(history.state, '', `#${s}`);
  };

  // back/forward or an edited address changes only the hash: follow it
  useEffect(() => {
    const onHash = (): void => {
      const h = location.hash.slice(1);
      if (isSection(h)) setSectionState(h);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const load = useCallback(() => {
    fetchPanel()
      .then((r) => {
        setData(r);
        setError('');
      })
      .catch((e: Error) => setError(e.message));
  }, []);
  useEffect(() => {
    load();
    const t = window.setInterval(() => !userIdle() && load(), 30000);
    const unwake = onUserActive(load);
    return () => {
      window.clearInterval(t);
      unwake();
    };
  }, [load]);

  // an operator may run several states (0908); an older server reports one
  const state = statesText(statesOf(data?.me));
  const title = state ? `Painel estadual — ${state}` : 'Painel estadual';

  if (!data) {
    return (
      <>
        <button className="ds-back" onClick={onList}>
          ← Torneios
        </button>
        <h1 className="ds-h1">Painel estadual</h1>
        <div className="ds-panel">
          {error ? (
            <div className="ds-empty">
              <div className="big">Não deu para abrir o painel</div>
              {error}
            </div>
          ) : (
            <div className="ds-loading">Carregando…</div>
          )}
        </div>
      </>
    );
  }

  const p = data.panel;
  return (
    <>
      <button className="ds-back" onClick={onList}>
        ← Torneios
      </button>
      <h1 className="ds-h1">{title}</h1>
      <p className="ds-sub">
        {data.me.admin && !state ? 'Robotech · todos os torneios' : 'Gerenciamento da temporada BIOBUZZ'}
      </p>
      {error && <p className="ds-hint err">Sem atualização: {error}</p>}

      <div className="ds-subnav-layout">
        <nav className="ds-subnav" aria-label="Seções do painel">
          {SECTIONS.map((s) => (
            <a
              key={s.key}
              className={`ds-subnav-btn${section === s.key ? ' on' : ''}`}
              href={`#${s.key}`}
              aria-current={section === s.key ? 'page' : undefined}
              onClick={(e) => {
                if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                e.preventDefault();
                setSection(s.key);
              }}
            >
              <span className="sl">{s.label}</span>
              <span className="sh">{s.hint}</span>
            </a>
          ))}
        </nav>

        <div className="ds-subnav-body">
          {section === 'dashboard' && <Dashboard p={p} go={setSection} />}
          {section === 'equipes' && <Teams p={p} onOpen={onOpen} />}
          {section === 'inscricoes' && <Registrations p={p} onChanged={load} />}
          {section === 'competicao' && <Competition p={p} onOpen={onOpen} onChanged={load} />}
          {section === 'comunicados' && <Announcements data={data} onSent={setData} />}
          {section === 'resultados' && <Results p={p} onOpen={onOpen} />}
          {section === 'relatorios' && <Reports p={p} />}
          {section === 'configuracoes' && <Settings data={data} />}
        </div>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------------------
// dashboard
// ---------------------------------------------------------------------------------------

function Dashboard({ p, go }: { p: OtcPanelData; go: (s: Section) => void }) {
  const c = panelCounts(p);
  const recent = p.registrations.slice(0, 5);
  return (
    <>
      <div className="ds-stats otc-kpis">
        <div className="ds-stat">
          <span className="sl">Equipes cadastradas</span>
          <span className="sv">{c.teams}</span>
        </div>
        <div className="ds-stat">
          <span className="sl">Inscrições aprovadas</span>
          <span className="sv">{c.approved}</span>
        </div>
        <div className="ds-stat">
          <span className="sl">Aguardando análise</span>
          <span className="sv">{c.pending}</span>
        </div>
        <div className="ds-stat">
          <span className="sl">Competidores</span>
          <span className="sv">{c.competitors}</span>
        </div>
      </div>

      <div className="otc-panel-row">
        <div className="ds-panel">
          <div className="ds-panel-h">
            <h2 className="ds-panel-title">Evolução das inscrições</h2>
          </div>
          <div className="ds-panel-body">
            <WeeklyChart regs={p.registrations} />
          </div>
        </div>
        <div className="ds-panel">
          <div className="ds-panel-h">
            <h2 className="ds-panel-title">Inscrições recentes</h2>
          </div>
          {recent.length === 0 ? (
            <div className="ds-empty">
              <div className="big">Nenhuma inscrição</div>
              Elas aparecem aqui quando uma equipe se inscrever num torneio seu.
            </div>
          ) : (
            <ul className="ds-panel-body otc-recent">
              {recent.map((r) => (
                <li key={`${r.tournamentId}:${r.userId}`}>
                  <span className="otc-recent-name">
                    {r.name}
                    <span className="otc-dim">
                      {r.number} · {r.tournamentName}
                    </span>
                  </span>
                  <RegBadge status={r.status} />
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="ds-panel">
        <div className="ds-panel-h">
          <h2 className="ds-panel-title">Ações rápidas</h2>
        </div>
        <div className="ds-panel-body otc-quick">
          <button className="ds-btn primary" onClick={() => go('competicao')}>
            Gerenciar torneio
          </button>
          <button className="ds-btn" onClick={() => go('inscricoes')}>
            Analisar inscrições
          </button>
          <button className="ds-btn" onClick={() => go('competicao')}>
            Abrir inscrições
          </button>
          <button className="ds-btn" onClick={() => go('comunicados')}>
            Enviar comunicado
          </button>
        </div>
      </div>
    </>
  );
}

/** applications per week, last 8 weeks: one series, so no legend; each bar names its value */
function WeeklyChart({ regs }: { regs: OtcPanelRegistration[] }) {
  const weeks = useMemo(() => weeklyRegistrations(regs, Date.now()), [regs]);
  const max = Math.max(1, ...weeks.map((w) => w.count));
  const label = (start: number): string => `semana de ${shortDate(new Date(start + 24 * 3600 * 1000).toISOString())}`;
  if (!weeks.some((w) => w.count > 0)) {
    return <p className="ds-hint">Nenhuma inscrição nas últimas 8 semanas.</p>;
  }
  return (
    <figure className="otc-chart">
      <div className="otc-bars" aria-hidden="true">
        {weeks.map((w, i) => (
          <div key={w.start} className="otc-bar-col" title={`${w.count} ${w.count === 1 ? 'inscrição' : 'inscrições'} na ${label(w.start)}`}>
            <span className="otc-bar-val">{w.count > 0 ? w.count : ''}</span>
            <span className="otc-bar" style={{ height: `${(w.count / max) * 100}%` }} />
            <span className="otc-bar-lab">S{i + 1}</span>
          </div>
        ))}
      </div>
      <figcaption className="otc-dim">Inscrições recebidas por semana; S8 é a semana atual.</figcaption>
      <table className="ds-sr">
        <caption>Inscrições por semana</caption>
        <tbody>
          {weeks.map((w) => (
            <tr key={w.start}>
              <th scope="row">{label(w.start)}</th>
              <td>{w.count}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

// ---------------------------------------------------------------------------------------
// teams
// ---------------------------------------------------------------------------------------

function Teams({ p, onOpen }: { p: OtcPanelData; onOpen: (id: string) => void }) {
  const [q, setQ] = useState('');
  const term = q.trim().toLowerCase();
  const shown = term ? p.teams.filter((t) => String(t.number).includes(term) || t.name.toLowerCase().includes(term)) : p.teams;
  return (
    <div className="ds-panel">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Equipes que participaram ({p.teams.length})</h2>
      </div>
      <div className="ds-panel-body stack">
        <input className="ds-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por número ou nome" aria-label="Buscar equipe" />
        {shown.length === 0 ? (
          <div className="ds-empty">
            <div className="big">{p.teams.length ? 'Nenhuma equipe encontrada' : 'Nenhuma equipe ainda'}</div>
            {p.teams.length ? 'Tente outro número ou nome.' : 'Uma equipe aparece aqui quando é aprovada num torneio seu.'}
          </div>
        ) : (
          <div className="ds-table-scroll">
            <table className="ds-table otc-table">
              <thead>
                <tr>
                  <th>Nº</th>
                  <th>Equipe</th>
                  <th>Torneios</th>
                  <th className="num">Partidas</th>
                  <th className="num">V-D-E</th>
                  <th className="num">Melhor posição</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((t) => (
                  <tr key={t.number}>
                    <td className="otc-mid">{t.number}</td>
                    <td className="otc-team">{t.name}</td>
                    <td>
                      <div className="otc-teams">
                        {t.entries.map((e) => (
                          <button key={e.tournamentId} className="ds-linkbtn otc-entry" onClick={() => onOpen(e.tournamentId)}>
                            {e.tournamentName}
                            {e.rank !== null ? ` · ${e.rank}º` : ''}
                          </button>
                        ))}
                      </div>
                    </td>
                    <td className="num">{t.played}</td>
                    <td className="num">
                      {t.wins}-{t.losses}-{t.ties}
                    </td>
                    <td className="num">{t.best !== null ? `${t.best}º` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------
// registrations
// ---------------------------------------------------------------------------------------

type RegFilter = 'all' | OtcRegStatus;
const REG_FILTERS: { key: RegFilter; label: string }[] = [
  { key: 'pending', label: 'Em análise' },
  { key: 'approved', label: 'Aprovadas' },
  { key: 'rejected', label: 'Recusadas' },
  { key: 'all', label: 'Todas' },
];

function Registrations({ p, onChanged }: { p: OtcPanelData; onChanged: () => void }) {
  const [filter, setFilter] = useState<RegFilter>(() => (p.registrations.some((r) => r.status === 'pending') ? 'pending' : 'all'));
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const shown = filter === 'all' ? p.registrations : p.registrations.filter((r) => r.status === filter);
  const keyOf = (r: OtcPanelRegistration): string => `${r.tournamentId}:${r.userId}`;
  const act = (op: string, r: OtcPanelRegistration, args: Record<string, unknown> = {}): void => {
    if (busy) return;
    setBusy(true);
    setErr('');
    otcAct(op, { id: r.tournamentId, userId: r.userId, ...args })
      .then(() => {
        setRejecting(null);
        setReason('');
        onChanged();
      })
      .catch((e: Error) => setErr(e.message))
      .finally(() => setBusy(false));
  };
  return (
    <div className="ds-panel">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Inscrições</h2>
      </div>
      <div className="ds-panel-body stack">
        <div className="ds-segs" role="group" aria-label="Filtrar inscrições">
          {REG_FILTERS.map((f) => (
            <button key={f.key} className={`ds-seg${filter === f.key ? ' on' : ''}`} aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}>
              {f.label} ({f.key === 'all' ? p.registrations.length : p.registrations.filter((r) => r.status === f.key).length})
            </button>
          ))}
        </div>
        <Err text={err} />
        {shown.length === 0 ? (
          <div className="ds-empty">
            <div className="big">Nada aqui</div>
            Nenhuma inscrição nesta situação.
          </div>
        ) : (
          <div className="ds-table-scroll">
            <table className="ds-table otc-table">
              <thead>
                <tr>
                  <th>Equipe</th>
                  <th>Torneio</th>
                  <th>Situação</th>
                  <th>Enviada</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={keyOf(r)}>
                    <td className="otc-team">
                      <span className="otc-mid">{r.number}</span> {r.name}
                    </td>
                    <td>{r.tournamentName}</td>
                    <td>
                      <RegBadge status={r.status} />
                      {r.reason && <span className="otc-stage">{r.reason}</span>}
                    </td>
                    <td className="otc-dim otc-team" title={dateTime(r.at)}>
                      {shortDateTime(r.at)}
                    </td>
                    <td>
                      {!r.open ? (
                        <span className="otc-dim">Tabela gerada</span>
                      ) : rejecting === keyOf(r) ? (
                        <div className="otc-actions">
                          <input
                            className="ds-input"
                            value={reason}
                            maxLength={200}
                            onChange={(e) => setReason(e.target.value)}
                            placeholder="Motivo"
                            aria-label={`Motivo da recusa de ${r.name}`}
                          />
                          <button className="ds-btn small" disabled={busy} onClick={() => act('reject', r, { reason })}>
                            Recusar
                          </button>
                          <button className="ds-btn ghost small" disabled={busy} onClick={() => setRejecting(null)}>
                            Cancelar
                          </button>
                        </div>
                      ) : (
                        <div className="otc-actions">
                          {r.status !== 'approved' && (
                            <button className="ds-btn primary small" disabled={busy} onClick={() => act('approve', r)}>
                              Aprovar
                            </button>
                          )}
                          {r.status !== 'rejected' && (
                            <button
                              className="ds-btn ghost small"
                              disabled={busy}
                              onClick={() => {
                                setRejecting(keyOf(r));
                                setReason('');
                              }}
                            >
                              Recusar…
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------
// competition
// ---------------------------------------------------------------------------------------

function Competition({ p, onOpen, onChanged }: { p: OtcPanelData; onOpen: (id: string) => void; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const toggle = (id: string, open: boolean): void => {
    if (busy) return;
    setBusy(true);
    setErr('');
    otcAct('setRegistration', { id, open })
      .then(onChanged)
      .catch((e: Error) => setErr(e.message))
      .finally(() => setBusy(false));
  };
  return (
    <div className="ds-panel">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Seus torneios ({p.tournaments.length})</h2>
      </div>
      {p.tournaments.length === 0 ? (
        <div className="ds-empty">
          <div className="big">Nenhum torneio seu ainda</div>
          A Robotech escolhe a operadora de cada torneio quando cria.
        </div>
      ) : (
        <div className="ds-panel-body stack">
          <Err text={err} />
          <div className="ds-table-scroll">
            <table className="ds-table otc-table">
              <thead>
                <tr>
                  <th>Torneio</th>
                  <th>Fase</th>
                  <th className="num">Equipes</th>
                  <th className="num">Em análise</th>
                  <th className="num">Partidas</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {p.tournaments.map((t) => (
                  <tr key={t.id}>
                    <td>
                      {t.name}
                      <span className="otc-stage">
                        {kindLabel(t)} {t.season}
                      </span>
                    </td>
                    <td>
                      {STATUS_LABEL[t.status]}
                      {t.status === 'setup' && <span className="otc-stage">{t.registrationOpen ? 'inscrições abertas' : 'inscrições fechadas'}</span>}
                    </td>
                    <td className="num">{t.teams}</td>
                    <td className="num">{t.pending}</td>
                    <td className="num">
                      {t.matchesDone}/{t.matchesTotal}
                    </td>
                    <td>
                      <div className="otc-actions">
                        {t.status === 'setup' && (
                          <button className="ds-btn small" disabled={busy} onClick={() => toggle(t.id, !t.registrationOpen)}>
                            {t.registrationOpen ? 'Fechar inscrições' : 'Abrir inscrições'}
                          </button>
                        )}
                        <button className="ds-btn primary small" onClick={() => onOpen(t.id)}>
                          Gerenciar
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------
// announcements
// ---------------------------------------------------------------------------------------

function Announcements({ data, onSent }: { data: OtcPanelResponse; onSent: (r: OtcPanelResponse) => void }) {
  const [to, setTo] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [sent, setSent] = useState('');
  const options = [
    { value: '', label: 'Todos os meus torneios' },
    ...data.panel.tournaments.map((t) => ({ value: t.id, label: t.name })),
  ];
  const send = (): void => {
    if (busy) return;
    setBusy(true);
    setErr('');
    setSent('');
    otcAct<OtcPanelResponse>('announce', { tournamentId: to || null, message: msg })
      .then((r) => {
        onSent(r);
        setMsg('');
        const n = r.announcements[0]?.recipients ?? 0;
        setSent(`Enviado para ${n} ${n === 1 ? 'equipe' : 'equipes'}.`);
      })
      .catch((e: Error) => setErr(e.message))
      .finally(() => setBusy(false));
  };
  return (
    <>
      <div className="ds-panel ds-panel-open">
        <div className="ds-panel-h">
          <h2 className="ds-panel-title">Novo comunicado</h2>
        </div>
        <div className="ds-panel-body stack">
          <p className="ds-hint">Chega na caixa de avisos de cada equipe inscrita (em análise ou aprovada), na próxima vez que ela abrir o simulador.</p>
          <label className="ds-field col">
            <span className="cap">Para</span>
            <Select value={to} options={options} onChange={setTo} ariaLabel="Destino do comunicado" />
          </label>
          <label className="ds-field col">
            <span className="cap">
              Mensagem
              <span className="val muted">
                {msg.length}/{OTC_ANNOUNCE_MAX}
              </span>
            </span>
            <textarea className="ds-input" rows={4} maxLength={OTC_ANNOUNCE_MAX} value={msg} onChange={(e) => setMsg(e.target.value)} />
          </label>
          <div className="ds-field-row">
            <button className="ds-btn primary" disabled={busy || !msg.trim() || data.panel.tournaments.length === 0} onClick={send}>
              Enviar comunicado
            </button>
          </div>
          {sent && <p className="ds-hint ok">{sent}</p>}
          <Err text={err} />
        </div>
      </div>

      <div className="ds-panel">
        <div className="ds-panel-h">
          <h2 className="ds-panel-title">Enviados</h2>
        </div>
        {data.announcements.length === 0 ? (
          <div className="ds-empty">
            <div className="big">Nenhum comunicado enviado</div>
            Os comunicados enviados ficam listados aqui.
          </div>
        ) : (
          <ul className="ds-panel-body otc-recent">
            {data.announcements.map((a) => (
              <li key={a.id} className="otc-ann">
                <span className="otc-dim">
                  {dateTime(a.at)} · {a.tournamentName ?? 'Todos os torneios'} · {a.recipients} {a.recipients === 1 ? 'equipe' : 'equipes'}
                  {data.me.admin ? ` · ${a.author}` : ''}
                </span>
                <span className="otc-ann-text">{a.message}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------------------
// results
// ---------------------------------------------------------------------------------------

function Results({ p, onOpen }: { p: OtcPanelData; onOpen: (id: string) => void }) {
  if (p.results.length === 0) {
    return (
      <div className="ds-panel">
        <div className="ds-empty">
          <div className="big">Nenhum resultado ainda</div>
          A classificação aparece aqui depois da primeira partida confirmada.
        </div>
      </div>
    );
  }
  return (
    <>
      {p.results.map((r) => (
        <div className="ds-panel" key={r.tournamentId}>
          <div className="ds-panel-h">
            <h2 className="ds-panel-title">{r.tournamentName}</h2>
            <span className={`ds-badge${r.final ? ' ok' : ''}`}>{r.final ? 'Classificação final' : 'Ranking parcial'}</span>
          </div>
          <div className="ds-panel-body stack">
            <div className="ds-table-scroll">
              <table className="ds-table otc-table">
                <thead>
                  <tr>
                    <th className="num">Pos.</th>
                    <th>Nº</th>
                    <th>Equipe</th>
                  </tr>
                </thead>
                <tbody>
                  {r.rows.map((x) => (
                    <tr key={x.number}>
                      <td className="num">{x.rank}º</td>
                      <td className="otc-mid">{x.number}</td>
                      <td>{x.name}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="ds-field-row">
              <button className="ds-btn ghost small" onClick={() => onOpen(r.tournamentId)}>
                Abrir torneio
              </button>
            </div>
          </div>
        </div>
      ))}
    </>
  );
}

// ---------------------------------------------------------------------------------------
// reports
// ---------------------------------------------------------------------------------------

const REPORTS: { key: OtcReport; label: string; hint: string }[] = [
  { key: 'equipes', label: 'Equipes', hint: 'Cada equipe, os torneios que jogou, vitórias, derrotas e melhor colocação.' },
  { key: 'inscricoes', label: 'Inscrições', hint: 'Toda inscrição, com a situação e o motivo de uma recusa.' },
  { key: 'resultados', label: 'Resultados', hint: 'A classificação de cada torneio, final ou parcial.' },
];

function download(name: string, text: string): void {
  // BOM: so a spreadsheet opens the accents as UTF-8
  saveBlob(new Blob(['\ufeff', text], { type: 'text/csv;charset=utf-8' }), name);
}

function Reports({ p }: { p: OtcPanelData }) {
  const day = new Date().toISOString().slice(0, 10);
  return (
    <div className="ds-panel">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Relatórios</h2>
      </div>
      <ul className="ds-panel-body otc-recent">
        {REPORTS.map((r) => (
          <li key={r.key}>
            <span className="otc-recent-name">
              {r.label}
              <span className="otc-dim">{r.hint}</span>
            </span>
            <button className="ds-btn small" onClick={() => download(`otc-${r.key}-${day}.csv`, panelReport(p, r.key))}>
              Baixar CSV
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------------------------
// settings
// ---------------------------------------------------------------------------------------

function Settings({ data }: { data: OtcPanelResponse }) {
  const states = statesOf(data.me);
  return (
    <div className="ds-panel">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Sua operação</h2>
      </div>
      <div className="ds-panel-body stack">
        <dl className="otc-dl">
          <dt>Conta</dt>
          <dd>{data.me.name}</dd>
          <dt>{states.length > 1 ? 'Estados' : 'Estado'}</dt>
          <dd>{states.length ? states.map((uf) => `${stateName(uf) ?? uf} (${uf})`).join(', ') : 'Não definido'}</dd>
          <dt>Torneios que você opera</dt>
          <dd>{data.panel.tournaments.length}</dd>
        </dl>
        <p className="ds-hint">
          {data.me.admin
            ? 'A Robotech vê todos os torneios. Os estados de cada operadora são definidos em Operadoras cadastradas, na página de torneios.'
            : 'Seus estados e os torneios que você opera são definidos pela Robotech. Para mudar, fale com ela.'}
        </p>
      </div>
    </div>
  );
}
