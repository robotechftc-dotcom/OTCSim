import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { authClient } from '../lib/authClient';
import { gameServerConfigured } from '../net/env';
import { fetchProfile, updateUsername, USERNAME_RE } from '../net/api';
import { UsernameInput, useUsernameCheck, usernameHintClass } from './UsernameField';
import { trackEvent } from '../analytics';
import { GateDialog } from './TermsGate';

/**
 * The name to start the field with: ONLY a username this person already chose on our sign-up
 * form (its claim can fail to land, and this gate is the fallback). Never one derived from the
 * provider's full name or the e-mail address: the username is public and permanent, many
 * players are minors, and a filled-in field gets accepted without a thought.
 */
const suggest = (name: string | undefined): string => (name && USERNAME_RE.test(name) ? name : '');

/**
 * Blocking username gate. A signed-in account that has no unique username yet
 * (every legacy account, and any Google sign-up) is REQUIRED to pick one before
 * doing anything else — the profile URL and both-names-on-duo-boards features
 * depend on everyone having one. Non-dismissible: no backdrop-close, no ✕. Renders
 * nothing when auth/server is off, signed out, or the account already has a
 * username. Only mounted when auth is enabled, so `authClient` is non-null.
 *
 * ⚠️ `suspended` is the legal pages, for `TermsGate`'s reason — `/terms` and `/privacy`
 * are public by design, and a blocking backdrop over them hides the documents the app
 * is asking people to read. The profile check still runs, so coming back off those
 * pages does not restart from "unknown".
 */
export function UsernameGate({ suspended = false, children }: { suspended?: boolean; children?: ReactNode }) {
  const configured = gameServerConfigured();
  const session = authClient!.useSession();
  const user = session.data?.user;

  // null = unknown (still checking); true = must pick; false = fine / N/A
  const [needs, setNeeds] = useState<boolean | null>(null);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const check = useUsernameCheck(value);

  useEffect(() => {
    if (!configured || !user) {
      setNeeds(false);
      return;
    }
    let alive = true;
    fetchProfile(user.id)
      .then((p) => {
        if (!alive) return;
        setNeeds(!p.username);
        if (!p.username) setValue((v) => v || suggest(user.name));
      })
      .catch(() => {
        if (alive) setNeeds(false); // can't confirm ⇒ don't trap the user
      });
    return () => {
      alive = false;
    };
  }, [configured, user]);

  /* CHILDREN WAIT BEHIND THE GATE, the way `TermsGate`'s do: the claim dialog is a child, and a
     second modal over this one would show one dialog dimmed behind the other. While the check
     is still in flight (`null`) they wait too, so a reward never flashes up and is then
     covered by the gate a moment later. */
  if (suspended || !configured || !user || needs !== true) return needs === null && configured && user ? null : <>{children}</>;

  const submit = (e: FormEvent): void => {
    e.preventDefault();
    if (!check.ok || busy) return;
    setBusy(true);
    setErr('');
    updateUsername(check.normalized)
      .then(() => {
        /**
         * "NEW PLAYERS", for the sponsor's monthly report — fired HERE because
         * this gate is the last step of signing up and the only client-side moment
         * that means "an account that did not exist now does". A sign-in cannot
         * say it (it fires on every return visit) and the server's `profiles`
         * insert is not somewhere the analytics runs.
         *
         * NO PROPERTIES, deliberately: not the username, not the account id, not
         * the provider. The number wanted is a COUNT, and an id attached to it
         * would be the exact thing `src/analytics.ts` forbids.
         *
         * ⚠️ IT SLIGHTLY OVER-COUNTS, once. This gate also catches LEGACY accounts
         * that predate usernames, so each of those bills as a join the first time
         * its owner comes back. That is a one-off tail, not a recurring bias, and
         * `docs/sponsor.md` says so where the number is reported — a footnote is
         * cheaper than a second signal that would need a server change to carry.
         */
        trackEvent('player_joined');
        setNeeds(false);
      })
      .catch((e2: unknown) => {
        // Only the server's own username verdicts ("Esse nome de usuário já está em uso.") are written for a
        // person; anything else (a dropped connection, no server) gets the app's sentence.
        const msg = e2 instanceof Error ? e2.message : String(e2);
        const verdict = /^Esse nome de usuário/.test(msg);
        if (!verdict) console.warn('[username] save failed:', msg);
        setErr(verdict ? msg : 'Não foi possível salvar esse nome de usuário. Confira sua conexão e tente de novo.');
        setBusy(false);
      });
  };

  return (
    <GateDialog titleId="ds-uname-gate-title">
      <div className="ds-modal-h">
        <h2 className="ds-dialog-title" id="ds-uname-gate-title">Escolha o nome da sua equipe</h2>
      </div>
      <p className="ds-hint">
        Cada conta é uma equipe. Este nome de usuário é o nome da equipe e o endereço do perfil, /profile/{value || 'username'}. Todo mundo pode ver: use o nome da equipe ou um apelido, não seu nome completo. O número da equipe (5 dígitos) é dado automaticamente, na ordem de criação das contas.
      </p>
      <form className="ds-form" onSubmit={submit}>
        <label>
          <span>Nome de usuário</span>
          <UsernameInput
            value={value}
            onChange={setValue}
            autoFocus
            hintId="ds-uname-gate-hint"
            status={err ? 'error' : check.status}
          />
        </label>
        {/* a failed save is an alert; the checker's verdicts are polite live text */}
        <div
          className={`ds-form-hint ${err ? 'err' : usernameHintClass(check.status)}`}
          id="ds-uname-gate-hint"
          role={err ? 'alert' : undefined}
          aria-live={err ? undefined : 'polite'}
        >
          {err || check.message}
        </div>
        {/* the same way out TermsGate offers, primary rightmost (ui-standard §6): somebody signed
            in with the wrong Google account is otherwise stuck naming it */}
        <div className="ds-dialog-actions">
          <button type="button" className="ds-btn ghost" onClick={() => void authClient!.signOut()}>
            Sair
          </button>
          <button className="ds-btn primary" type="submit" disabled={!check.ok || busy}>
            {busy ? 'Salvando…' : 'Salvar nome de usuário'}
          </button>
        </div>
      </form>
    </GateDialog>
  );
}
