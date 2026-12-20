import { useEffect, useState, type FormEvent } from 'react';
import { authClient } from '../lib/authClient';
import { cancelStateRequest, fetchMyState, requestStateChange, type StateRequest } from '../net/accountState';
import { BR_STATES, stateName } from '../net/otcPanel';
import { fmtDay } from './fmtDate';

/** "Sergipe (SE)", or the bare code for one this build does not know */
export const ufLabel = (uf: string | null | undefined): string => (uf ? `${stateName(uf) ?? uf} (${uf})` : '—');

const REASON_MAX = 300;

/**
 * OTC: THE ACCOUNT'S STATE, at the end of the account section (owner, 2026-12-20). The state is
 * picked once at the gate (`StateGate`); from then on the player can only ASK for a change, and
 * the admin decides it from the console (Admin › OTC). One pending request at a time: while one
 * is in review this panel shows it and offers to withdraw it instead of a second form.
 */
export function AccountStatePanel() {
  const session = authClient!.useSession();
  const userId = session.data?.user?.id ?? null;
  const [state, setState] = useState<string | null | undefined>(undefined);
  const [request, setRequest] = useState<StateRequest | null>(null);
  const [loadErr, setLoadErr] = useState(false);
  const [unsupported, setUnsupported] = useState(false);
  const [to, setTo] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; err: boolean } | null>(null);

  useEffect(() => {
    if (!userId) return;
    let alive = true;
    fetchMyState()
      .then((r) => {
        if (!alive) return;
        // an OLDER SERVER answers this path with its public-profile route (no `request` key):
        // nothing to show until it is deployed
        if (!('request' in r)) {
          setUnsupported(true);
          return;
        }
        setState(r.state);
        setRequest(r.request);
        setLoadErr(false);
      })
      .catch((e: unknown) => {
        console.warn('[state] load failed:', e);
        if (alive) setLoadErr(true);
      });
    return () => {
      alive = false;
    };
  }, [userId]);

  if (!userId || unsupported) return null;

  const pending = request?.status === 'pending' ? request : null;
  const decided = request && request.status !== 'pending' ? request : null;

  const submit = (e: FormEvent): void => {
    e.preventDefault();
    if (!to || busy) return;
    setBusy(true);
    setMsg(null);
    requestStateChange(to, reason.trim())
      .then((r) => {
        setRequest(r.request);
        setTo('');
        setReason('');
        setMsg({ text: 'Pedido enviado. O administrador vai analisar, e a resposta chega nos seus avisos.', err: false });
      })
      .catch((e2: unknown) => setMsg({ text: e2 instanceof Error ? e2.message : 'Não foi possível enviar o pedido. Tente de novo.', err: true }))
      .finally(() => setBusy(false));
  };

  const cancel = (): void => {
    if (!window.confirm('Cancelar o pedido de troca de estado?')) return;
    setBusy(true);
    setMsg(null);
    cancelStateRequest()
      .then(() => {
        setRequest(null);
        setMsg({ text: 'Pedido cancelado.', err: false });
      })
      .catch((e2: unknown) => setMsg({ text: e2 instanceof Error ? e2.message : 'Não foi possível cancelar o pedido. Tente de novo.', err: true }))
      .finally(() => setBusy(false));
  };

  return (
    <div className="ds-panel">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Estado da equipe</h2>
      </div>
      <div className="ds-panel-body stack">
        {loadErr ? (
          <p className="ds-hint warn">Não foi possível carregar o estado da conta. Recarregue a página para tentar de novo.</p>
        ) : state === undefined ? (
          <p className="ds-hint">Verificando…</p>
        ) : (
          <>
            <div className="ds-acct-row">
              <span className="lbl">Estado</span>
              <span className="ds-acct-email">{state ? ufLabel(state) : 'Ainda não escolhido'}</span>
            </div>
            <p className="ds-hint">
              Sua equipe disputa os regionais deste estado. Só o administrador pode mudá-lo, a partir de um pedido feito aqui.
            </p>

            {decided && (
              <p className={`ds-hint${decided.status === 'rejected' ? ' warn' : ''}`} role="status">
                {decided.status === 'approved'
                  ? `Seu pedido para ${ufLabel(decided.toState)} foi aprovado`
                  : `Seu pedido para ${ufLabel(decided.toState)} foi recusado`}
                {decided.decidedAt ? ` em ${fmtDay(decided.decidedAt)}` : ''}.
                {decided.decisionNote ? ` Nota do administrador: “${decided.decisionNote}”` : ''}
              </p>
            )}

            {pending ? (
              <div className="otc-state-pending">
                <p className="ds-hint">
                  Pedido em análise: {ufLabel(pending.fromState)} → <b>{ufLabel(pending.toState)}</b>, enviado em {fmtDay(pending.createdAt)}.
                  {pending.reason ? ` Motivo: “${pending.reason}”` : ''}
                </p>
                <div>
                  <button type="button" className="ds-btn ghost small" disabled={busy} onClick={cancel}>
                    Cancelar pedido
                  </button>
                </div>
              </div>
            ) : state ? (
              <form className="otc-state-form" onSubmit={submit}>
                <label className="otc-state-field">
                  <span>Novo estado</span>
                  <select className="ds-select" value={to} onChange={(e) => setTo(e.target.value)}>
                    <option value="">Escolha…</option>
                    {BR_STATES.filter((s) => s.uf !== state).map((s) => (
                      <option key={s.uf} value={s.uf}>
                        {s.name} ({s.uf})
                      </option>
                    ))}
                  </select>
                </label>
                <label className="otc-state-field">
                  <span>Motivo (opcional)</span>
                  <textarea
                    className="ds-input"
                    rows={3}
                    maxLength={REASON_MAX}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="Por exemplo: a equipe mudou de cidade."
                  />
                </label>
                <div>
                  <button className="ds-btn" type="submit" disabled={!to || busy}>
                    {busy ? 'Enviando…' : 'Solicitar alteração de estado'}
                  </button>
                </div>
              </form>
            ) : null}
            {msg && (
              <p className={`ds-hint${msg.err ? ' warn' : ''}`} role={msg.err ? 'alert' : 'status'}>
                {msg.text}
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
