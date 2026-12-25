import { useEffect, useRef, useState } from 'react';
import { authClient, authEnabled } from '../lib/authClient';
import { gameServerConfigured, lanServerUrl } from '../net/env';
import { inDiscordActivity } from '../net/discordActivity';
import { APP_NAME } from '../seasons';
import { BrandBars } from './Icon';
import arte from '../assets/brand/arremesso.webp';
import arteCelular from '../assets/brand/arremesso-celular.webp';
import { AuthPanel } from './AuthPanel';

/**
 * OTC: THE LOGIN WALL — opening the site signed out shows this instead of the app (owner,
 * 2026-12-20: "quando iniciar o site o usuário precisa fazer login"). After signing in, the
 * blocking gates take over (terms → username → STATE, `StateGate`), and only then the home page.
 *
 * WHERE IT DOES NOT STAND (`useLoginWall`):
 *   - no auth in this build (`authEnabled` false) or no game server: there is nothing to sign
 *     in to, and the app runs as it always did;
 *   - a LAN host's page (`lanServerUrl()` set: the client was served by, or pointed at, a
 *     self-hosted server on the local network) and a Discord activity (the auth host is
 *     outside its frame, so a sign-in there can never succeed);
 *   - the session read FAILED (offline, the desktop build's bundled fallback, auth host down):
 *     "can't confirm ⇒ don't trap", the same rule `UsernameGate` keeps. Nothing online works
 *     then anyway, and solo practice still does;
 *   - the public screens (`PUBLIC_SCREENS` in App.tsx): the legal pages, the download page and
 *     the two auth callbacks (password reset, email verification) — a signed-out visitor
 *     needs exactly those.
 */
export type LoginWallState = 'open' | 'checking' | 'wall';

export function useLoginWall(): LoginWallState {
  // a stable module constant, so skipping the hook below never changes the hook order
  if (!authEnabled || !gameServerConfigured() || lanServerUrl() || inDiscordActivity()) return 'open';
  // eslint-disable-next-line react-hooks/rules-of-hooks
  const s = authClient!.useSession() as { isPending: boolean; data: { user: unknown } | null; error?: unknown };
  if (s.data?.user) return 'open';
  if (s.error) return 'open';
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'open';
  return s.isPending ? 'checking' : 'wall';
}

export function LoginWall({ checking, onPrivacy, onTerms }: { checking: boolean; onPrivacy: () => void; onTerms: () => void }) {
  const [authOpen, setAuthOpen] = useState(false);
  const primary = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!checking) primary.current?.focus();
  }, [checking]);

  return (
    <main className="otc-login" aria-labelledby="otc-login-title">
      <picture>
        <source media="(max-width: 640px)" srcSet={arteCelular} />
        <img className="otc-login-art" src={arte} alt="" />
      </picture>
      <div className="otc-login-card">
        <div className="otc-login-brand">
          <BrandBars />
          <span className="otc-login-word">{APP_NAME}</span>
        </div>
        <h1 id="otc-login-title" className="otc-login-title">
          Entre para continuar
        </h1>
        <p className="otc-login-msg">
          Cada conta é uma equipe. Entre com a conta da sua equipe, ou crie uma, para jogar, treinar e disputar os torneios OTC.
        </p>
        {checking ? (
          <p className="otc-login-note" role="status">
            Verificando sua conta…
          </p>
        ) : (
          <div className="otc-login-actions">
            <button ref={primary} className="ds-btn primary" onClick={() => setAuthOpen(true)}>
              Entrar ou criar conta
            </button>
          </div>
        )}
        <p className="otc-login-legal">
          <button type="button" className="otc-login-link" onClick={onTerms}>
            Termos de uso
          </button>
          <span aria-hidden="true">·</span>
          <button type="button" className="otc-login-link" onClick={onPrivacy}>
            Privacidade
          </button>
        </p>
      </div>
      {authOpen && <AuthPanel onClose={() => setAuthOpen(false)} />}
    </main>
  );
}
