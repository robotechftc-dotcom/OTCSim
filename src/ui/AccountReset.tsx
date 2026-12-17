import { useState, type FormEvent } from 'react';
import { authEnabled } from '../lib/authClient';
import {
  completePasswordReset,
  PASSWORD_MIN,
  requestPasswordReset,
  type AuthFlowResult,
} from '../lib/authFlows';
import { AuthDisabled } from './AuthDisabled';
import { AuthPanel } from './AuthPanel';
import { ENTRY_TOKEN } from './entryToken';

/**
 * `/account/reset` — the screen the password-reset email lands on.
 *
 * TWO SHAPES, decided by whether the URL carried a token:
 *
 *  · WITH a token (the normal path, arriving from the email) — pick a new
 *    password, twice, and it is set.
 *  · WITHOUT one — the request form instead, rather than an error. People reach
 *    this URL by typing it, by opening a link whose query a mail client ate, or by
 *    coming back to a stale tab, and every one of those wants the same thing: send
 *    me a link. The sign-in modal has the same entry point; this is the copy of it
 *    that survives being bookmarked.
 *
 * ⚠️ THE CONFIRMATION IS NEUTRAL, AND THAT IS THE POINT. It never says whether an
 * account exists for the address, because an unauthenticated form that does is an
 * account-enumeration oracle — feed it a list and it tells you who has an account
 * here. `requestPasswordReset` answers `ok` for any well-formed address for the
 * same reason (see its own note).
 *
 * The reset itself does NOT create a session — Better Auth's `resetPassword`
 * answers `{status}` and nothing else — so success ends on sign-in rather than
 * pretending to be signed in. The modal opens right here, so it is one click
 * rather than a trip back through the menu.
 */
export function AccountReset({ onAccount }: { onAccount: () => void }) {
  return (
    <>
      <h1 className="ds-h1">Redefinir sua senha</h1>
      {!authEnabled ? (
        <AuthDisabled />
      ) : ENTRY_TOKEN ? (
        <SetNewPassword token={ENTRY_TOKEN} onAccount={onAccount} />
      ) : (
        <RequestLink />
      )}
    </>
  );
}

/** no token on the URL ⇒ offer to send one. Same neutral answer as the modal. */
function RequestLink() {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    const r = await requestPasswordReset(email);
    setBusy(false);
    if (r.ok) setSent(true);
    else setError(r.message);
  };

  return (
    <div className="ds-panel">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Enviar um link de redefinição</h2>
      </div>
      <div className="ds-panel-body stack start">
        {sent ? (
          <p className="ds-hint">
            Se existir uma conta para {email.trim()}, um link de redefinição está a caminho. Ele funciona uma vez e expira uma hora depois de enviado.
          </p>
        ) : (
          <form className="ds-form" onSubmit={submit}>
            <label>
              <span>E-mail</span>
              <input
                className="ds-input"
                type="email"
                required
                autoFocus
                autoComplete="email"
                aria-describedby="ds-reset-email-err"
                aria-invalid={!!error}
                value={email}
                onChange={(ev) => setEmail(ev.target.value)}
              />
            </label>
            <div id="ds-reset-email-err" className={`ds-form-hint${error ? ' err' : ''}`} role="alert">
              {error}
            </div>
            <button className={`ds-btn primary${busy ? ' busy' : ''}`} type="submit" disabled={busy} aria-busy={busy}>
              Enviar link de redefinição
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

/** the token path: choose the new password. */
function SetNewPassword({ token, onAccount }: { token: string; onAccount: () => void }) {
  const [pw, setPw] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<AuthFlowResult | null>(null);
  const [signIn, setSignIn] = useState(false);

  const tooShort = pw.length > 0 && pw.length < PASSWORD_MIN;
  const mismatch = again.length > 0 && again !== pw;
  const canSubmit = pw.length >= PASSWORD_MIN && again === pw && !busy;
  const failed = result && !result.ok ? result : null;

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setResult(null);
    const r = await completePasswordReset(token, pw);
    setBusy(false);
    setResult(r);
  };

  if (result?.ok) {
    return (
      <div className="ds-panel">
        <div className="ds-panel-h">
          <h2 className="ds-panel-title">Senha alterada</h2>
        </div>
        <div className="ds-panel-body stack start">
          <p className="ds-hint">Sua senha está definida. Entre com ela para continuar.</p>
          <button className="ds-btn primary" onClick={() => setSignIn(true)}>
            Entrar
          </button>
        </div>
        {signIn && <AuthPanel onClose={onAccount} />}
      </div>
    );
  }

  /* Local checks first — a short or mismatched password should never cost a round
     trip — then whatever the server said. ONE line, always present (`.ds-form-hint`
     reserves 1em), so the panel does not change height when it fills. */
  const message = tooShort
    ? `A senha precisa ter pelo menos ${PASSWORD_MIN} caracteres.`
    : mismatch
      ? 'As duas não são iguais.'
      : (failed?.message ?? '');

  return (
    <div className="ds-panel">
      <div className="ds-panel-h">
        <h2 className="ds-panel-title">Escolha uma nova senha</h2>
      </div>
      <div className="ds-panel-body stack start">
        <form className="ds-form" onSubmit={submit}>
          <label>
            <span>Nova senha</span>
            <input
              className="ds-input"
              type="password"
              required
              autoFocus
              autoComplete="new-password"
              aria-describedby="ds-reset-pw-msg"
              aria-invalid={tooShort || !!failed}
              value={pw}
              onChange={(e) => setPw(e.target.value)}
            />
          </label>
          <label>
            <span>Repita a nova senha</span>
            <input
              className="ds-input"
              type="password"
              required
              autoComplete="new-password"
              aria-describedby="ds-reset-pw-msg"
              aria-invalid={mismatch}
              value={again}
              onChange={(e) => setAgain(e.target.value)}
            />
          </label>
          {/* live: the length and match checks change as you type, and a polite region
              waits for a pause instead of interrupting every keystroke the way alert would */}
          <div id="ds-reset-pw-msg" className={`ds-form-hint${message ? ' err' : ''}`} aria-live="polite">
            {message}
          </div>
          <button className={`ds-btn primary${busy ? ' busy' : ''}`} type="submit" disabled={!canSubmit} aria-busy={busy}>
            Definir senha
          </button>
        </form>
        {failed?.reason === 'invalid-token' && (
          <p className="ds-hint">
            Os links de redefinição funcionam uma vez e expiram uma hora depois de enviados. Peça um novo pelo formulário de login.
          </p>
        )}
      </div>
    </div>
  );
}
