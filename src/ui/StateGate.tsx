import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { authClient } from '../lib/authClient';
import { gameServerConfigured } from '../net/env';
import { fetchProfile } from '../net/api';
import { saveInitialState } from '../net/accountState';
import { BR_STATES, stateName } from '../net/otcPanel';
import { GateDialog } from './TermsGate';

/**
 * OTC: BLOCKING STATE GATE — the account's state (UF, `profiles.state`, 0906), picked once
 * right after the username, before the home page. Same shape and rules as `UsernameGate`, of
 * which it is the CHILD (terms → username → state, nested so two backdrops never stack):
 * non-dismissible, children wait behind it, "can't confirm ⇒ don't trap" on a failed read.
 *
 * The pick is FINAL from the player's side: the server takes it only while the column is null
 * (`setInitialState`, server/db/repo.ts). A later change is a request to the admin, filed at
 * the end of the account page (`AccountStatePanel`). The dialog says so before the button.
 */
export function StateGate({ suspended = false, children }: { suspended?: boolean; children?: ReactNode }) {
  const configured = gameServerConfigured();
  const session = authClient!.useSession();
  const user = session.data?.user;

  // null = unknown (still checking); true = must pick; false = fine / N/A
  const [needs, setNeeds] = useState<boolean | null>(null);
  const [uf, setUf] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!configured || !user) {
      setNeeds(false);
      return;
    }
    let alive = true;
    fetchProfile(user.id)
      .then((p) => {
        // `state` absent = an older server that has no such column: nothing to ask
        if (alive) setNeeds(p.state === null);
      })
      .catch(() => {
        if (alive) setNeeds(false); // can't confirm ⇒ don't trap the user
      });
    return () => {
      alive = false;
    };
  }, [configured, user]);

  if (suspended || !configured || !user || needs !== true) return needs === null && configured && user ? null : <>{children}</>;

  const submit = (e: FormEvent): void => {
    e.preventDefault();
    if (!uf || busy) return;
    setBusy(true);
    setErr('');
    saveInitialState(uf)
      .then(() => setNeeds(false))
      .catch((e2: unknown) => {
        const status = (e2 as { status?: number }).status;
        // 409: another tab already set it. The server's sentence names the state it kept.
        if (status === 409) {
          setNeeds(false);
          return;
        }
        setErr(e2 instanceof Error ? e2.message : 'Não foi possível salvar o estado. Confira sua conexão e tente de novo.');
        setBusy(false);
      });
  };

  const picked = stateName(uf);
  return (
    <GateDialog titleId="otc-state-gate-title">
      <div className="ds-modal-h">
        <h2 className="ds-dialog-title" id="otc-state-gate-title">
          Escolha o estado da sua equipe
        </h2>
      </div>
      <p className="ds-hint">
        Os regionais são por estado: sua equipe só disputa os regionais do estado escolhido aqui. Depois de salvar, só o administrador pode mudar, por um pedido feito no fim da página da conta.
      </p>
      <form className="ds-form" onSubmit={submit}>
        <label>
          <span>Estado</span>
          <select className="ds-select" value={uf} onChange={(e) => setUf(e.target.value)} autoFocus aria-describedby="otc-state-gate-hint">
            <option value="">Escolha…</option>
            {BR_STATES.map((s) => (
              <option key={s.uf} value={s.uf}>
                {s.name} ({s.uf})
              </option>
            ))}
          </select>
        </label>
        <div className={`ds-form-hint${err ? ' err' : ''}`} id="otc-state-gate-hint" role={err ? 'alert' : undefined}>
          {err || (picked ? `Sua equipe ficará registrada em ${picked}.` : '')}
        </div>
        <div className="ds-dialog-actions">
          <button type="button" className="ds-btn ghost" onClick={() => void authClient!.signOut()}>
            Sair
          </button>
          <button className="ds-btn primary" type="submit" disabled={!uf || busy}>
            {busy ? 'Salvando…' : 'Confirmar estado'}
          </button>
        </div>
      </form>
    </GateDialog>
  );
}
