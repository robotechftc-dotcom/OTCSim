import { useEffect, useState } from 'react';
import { LINKS } from '../seasons';
import { SUPPORT_ENABLED } from '../net/env';
import { claimKofiPayment, fetchEntitlements, fetchPricing, type TierPrice } from '../net/api';
import type { StaffRole } from '../net/protocol';
import { SupporterBadge } from './SupporterBadge';
import { useAds } from '../ads/AdsProvider';
import { isElectron } from '../ads/adsense';
import { authEnabled } from '../lib/authClient';
import { MAX_SAVED_STARTS, MAX_SAVED_STARTS_SUPPORTER } from '../config';
import { trackEvent } from '../analytics';

/**
 * Donate / supporter page.
 *
 * Payment happens entirely on Ko-fi — we never touch card details, and there is
 * no checkout to build. What lives here is the CLAIM step: Ko-fi identifies a
 * buyer by the email they paid with, which frequently is not the email on their
 * DSIM account (a student paying through a parent's PayPal is the ordinary case,
 * not the edge case). Rather than guess at a match, the buyer pastes the
 * transaction id Ko-fi gave them and the server attaches the payment.
 *
 * That claim happens ONCE. It also LINKS the payer address, so every later
 * payment from it renews the membership with no second visit here — the first
 * version of this page required a fresh claim every month, which is not a
 * subscription so much as a chore.
 *
 * Perks are deliberately cosmetic or convenience. Nothing here may affect how a
 * robot drives or scores — that is a product rule, stated in the terms, and it
 * is the reason a ranked opponent never has to wonder whether they were outspent.
 * Every perk listed below is BUILT; do not add one here before it exists.
 */
export function Donate({ signedIn }: { signedIn: boolean }) {
  const { supporter, checked } = useAds();
  const [txn, setTxn] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [price, setPrice] = useState<TierPrice | null>(null);
  const [until, setUntil] = useState<string | null>(null);
  // staff hold the perks by role rather than by purchase — see the panel below
  const [role, setRole] = useState<StaffRole | null>(null);
  const [autoRenews, setAutoRenews] = useState(false);

  // Funnel step 1. Fires once per mount, and carries only WHETHER the visitor is
  // already a supporter — never who they are (see the privacy rule in analytics.ts).
  useEffect(() => {
    trackEvent('support_view', { supporter });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The price is SERVED, not hardcoded, so the number on this page can never
  // drift from the one `server/kofi.ts` actually charges — a page promising a
  // tier at a price the grant policy rejects is the worst possible bug here.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (authEnabled && signedIn) {
        const e = await fetchEntitlements();
        if (cancelled) return;
        setUntil(e.supporterUntil);
        setAutoRenews(e.autoRenews);
        setRole(e.role ?? null);
        if (e.price) {
          setPrice(e.price);
          return;
        }
      }
      const p = await fetchPricing();
      if (!cancelled) setPrice(p);
    })();
    return () => {
      cancelled = true;
    };
  }, [signedIn]);

  const priceLabel = price
    ? `${price.currency} ${price.amount.toFixed(2)} / month`
    : 'veja o preço no Ko-fi';

  const claim = async (): Promise<void> => {
    const id = txn.trim();
    if (!id || busy) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await claimKofiPayment(id);
      const date = r.supporterUntil ? new Date(r.supporterUntil).toLocaleDateString() : null;
      setUntil(r.supporterUntil);
      setAutoRenews(true); // a successful claim always links the payer address
      setMsg({
        kind: 'ok',
        text: date
          ? `Obrigado. Você é apoiador até ${date}. Os anúncios estão desligados e os próximos pagamentos renovam automaticamente.`
          : 'Obrigado. Seus benefícios de apoiador estão ativos.',
      });
      setTxn('');
      trackEvent('support_claim_ok', { months: r.months });
    } catch (e) {
      // the MESSAGE, not the transaction id — the id identifies a payment and a
      // payer, and belongs nowhere near an analytics payload
      trackEvent('support_claim_fail', {
        reason: e instanceof Error ? e.message.slice(0, 60) : 'unknown',
      });
      setMsg({ kind: 'err', text: e instanceof Error ? e.message : 'Não foi possível concluir o resgate. Tente de novo.' });
    } finally {
      setBusy(false);
    }
  };

  // Reachable by direct URL even while closed (handy for testing), but it must
  // not PRETEND to take money before Ko-fi exists - the button would lead nowhere
  // and the claim box would fail on every submission.
  if (!SUPPORT_ENABLED) {
    return (
      <>
        <h1 className="ds-h1">Apoiar o OTC Simulator</h1>
        {/* The `.ds-sub` here read "Not open yet." — the same sentence as the
            panel's "There is nothing to pay for yet", 30px apart. The panel keeps
            it because it also says the part worth knowing. */}
        <section className="ds-panel">
          <div className="ds-panel-body">
            <p className="ds-hint">
              O OTC Simulator é gratuito e continua gratuito. Ainda não há nada para pagar. Uma forma de ajudar com os servidores está chegando.
            </p>
          </div>
        </section>
      </>
    );
  }

  return (
    <>
      <h1 className="ds-h1">Apoiar o OTC Simulator</h1>
      <p className="ds-sub">
        O OTC Simulator é gratuito e continua gratuito. Servidores e banco de dados não são. É isto que os mantém funcionando.
      </p>

      {/* The desktop build carries NO ads — AdSense does not permit serving inside
          an application wrapper — so a desktop player costs bandwidth and server
          time and returns nothing. Saying so plainly is both true and the most
          persuasive thing on this page; it is deliberately a statement of fact,
          not a guilt trip, and it never appears on the web where it would be a
          lie (the web build does show ads). */}
      {isElectron() && (
        // `.ds-page-note` owns the gap down to the first panel. As an inline
        // `marginBottom: 18` it was the panel-STACK value (16) reused for a
        // paragraph-to-panel gap, so the desktop build had a different rhythm
        // above the first panel than the web build.
        <p className="ds-hint ds-page-note">
          Você está no app para computador, que nunca mostra anúncios. Apoiar é a única forma de ele se pagar.
        </p>
      )}

      {/* Staff hold the perks by role, with no purchase and therefore no expiry.
          The supporter panel below would tell them their membership runs "through
          -" and nag them to link a Ko-fi account that will never pay, so they get
          their own panel. They can still buy a membership if they want to; it just
          isn't what is granting the benefits. */}
      {checked && role && (
        <section className="ds-panel">
          <div className="ds-panel-h">
            <span className="ds-panel-title">Benefícios da equipe</span>
            {/* the BADGE, not the raw role string in a `.ds-count`. `.ds-count`
                is a count/metadata slot, and CLAUDE.md's rule is that owner and
                admin status renders as `SupporterBadge` everywhere. */}
            <SupporterBadge role={role} supporter />
          </div>
          <div className="ds-panel-body">
            {/* one sentence. The second used to enumerate two of the four benefits
                the first had just said were ALL included, with the Supporter panel
                below listing all four again. */}
            <p className="ds-hint">
              Todo benefício de apoiador está incluído no seu{' '}
              {role === 'owner' ? 'ownership' : 'cargo de admin'}.
            </p>
          </div>
        </section>
      )}

      {checked && supporter && !role && (
        <section className="ds-panel">
          <div className="ds-panel-h">
            <span className="ds-panel-title">Você é apoiador</span>
          </div>
          {/* `.ds-panel-body.stack` owns the space between these paragraphs. Written inline
              it was 8 here, 12 two panels down and 16 on the CTA — three values
              for "the next thing in this panel body", in one file. */}
          <div className="ds-panel-body stack">
            <p className="ds-hint">
              Os anúncios estão desligados no site todo e seu emblema está ativo
              {until ? `, até ${new Date(until).toLocaleDateString()}` : ''}.
            </p>
            <p className="ds-hint">
              {autoRenews
                ? 'Renova automaticamente pelo Ko-fi. Cancele quando quiser; os benefícios valem até o fim do período pago.'
                : 'Esta assinatura ainda não está ligada a uma conta Ko-fi, então não vai renovar sozinha. Resgate um pagamento abaixo para ligá-la.'}
            </p>
          </div>
        </section>
      )}

      <section className="ds-panel">
        <div className="ds-panel-h">
          <span className="ds-panel-title">Apoiador</span>
          <span className="ds-count">{priceLabel}</span>
        </div>
        {/* The "perks are cosmetic or convenience only, they never affect how a
            robot drives or scores" paragraph is GONE from here. It was a
            justification sitting directly under a four-item list every one of
            which is visibly cosmetic, and the commitment itself belongs in — and
            is in — the Terms, which is where a promise is worth something. */}
        <div className="ds-panel-body stack">
          <ul className="ds-perks">
            <li>Sem anúncios em nenhum lugar do site</li>
            <li>Um emblema de apoiador no seu perfil, no ranking e no lobby</li>
            <li>
              {MAX_SAVED_STARTS_SUPPORTER} posições iniciais salvas por lado, em vez de{' '}
              {MAX_SAVED_STARTS}
            </li>
            <li>Seis cores de chassi premium, todos os destaques, adesivos com padrões, a placa em negrito</li>
          </ul>
          <a
            className="ds-cta"
            href={LINKS.kofi}
            target="_blank"
            rel="noreferrer"
            onClick={() => trackEvent('support_kofi_click')}
          >
            Apoiar no Ko-fi ↗
          </a>
        </div>
      </section>

      <section className="ds-panel">
        <div className="ds-panel-h">
          <span className="ds-panel-title">Já pagou?</span>
        </div>
        <div className="ds-panel-body stack">
          {/* The sentence about Ko-fi billing through PayPal explained WHY the
              feature exists to somebody who only wants to use it, and the input's
              own placeholder already reads "Ko-fi transaction ID". */}
          <p className="ds-hint">
            Cole o ID da transação do seu recibo do Ko-fi. As renovações depois disso são automáticas.
          </p>
          {!authEnabled || !signedIn ? (
            <p className="ds-hint">
              Entre primeiro. A assinatura precisa ficar ligada a uma conta.
            </p>
          ) : (
            <>
              <div className="ds-claim-row">
                <input
                  className="ds-input"
                  value={txn}
                  onChange={(e) => setTxn(e.target.value)}
                  placeholder="ID da transação no Ko-fi"
                  aria-label="ID da transação no Ko-fi"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void claim();
                  }}
                />
                <button className="ds-btn primary" onClick={() => void claim()} disabled={busy || !txn.trim()}>
                  {busy ? 'Verificando…' : 'Resgatar'}
                </button>
              </div>
              {msg && (
                <p className={`ds-claim-msg ${msg.kind}`} role="status">
                  {msg.text}
                </p>
              )}
            </>
          )}
        </div>
      </section>

      <section className="ds-panel">
        <div className="ds-panel-h">
          <span className="ds-panel-title">Avulso</span>
        </div>
        <div className="ds-panel-body">
          {/* Two sentences, because the second one only makes sense with a real
              number in it. When the price hasn't loaded (server asleep, or an
              older server with no /api/pricing), `priceLabel` is the words "see
              Ko-fi for the price" — splicing that into "a tip of ___ or more"
              produces a sentence that reads like a bug, so it is omitted rather
              than filled with a placeholder.

              It no longer opens with "Prefer to buy the project a coffee?" — a
              rhetorical question with no answer branch — and no longer narrates
              the ABSENCE of a feature ("gratefully received as a plain tip with
              nothing to claim"). */}
          <p className="ds-hint">
            Contribuições avulsas passam pela mesma página do Ko-fi.
            {price
              ? ` Uma contribuição de ${price.currency} ${price.amount.toFixed(2)} ou mais pode ser resgatada acima como assinatura, e contribuições maiores compram mais meses.`
              : ' Uma contribuição igual ou acima do preço mensal pode ser resgatada acima como assinatura, e contribuições maiores compram mais meses.'}
          </p>
        </div>
      </section>
    </>
  );
}
