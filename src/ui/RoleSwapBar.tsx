import type { Alliance, GameId, StartCat } from '../types';
import { chainRoleLabel } from '../games/chain/config';
import { simModuleFor } from '../games/sim';
import type { RoleSwap } from './useRoleSwap';

// role labels are game-specific: DECODE splits CLOSE/FAR (distance to goal), Chain
// Reaction splits TOP/BOTTOM (which Lab corner), and a game with its own roles names them
// through its module (BIOBUZZ: TOP/BOTTOM). `useRoleSwap` still carries the two abstract
// StartCat slots; only the wording differs per game.
const roleLabel = (r: StartCat | undefined, game?: GameId, alliance?: Alliance) => {
  if (game === 'chain') return chainRoleLabel(r);
  const byModule = simModuleFor(game).startRoleLabel;
  if (byModule) return byModule(r, alliance);
  return r === 'close' ? 'PERTO' : r === 'far' ? 'LONGE' : '—';
};

/**
 * The 2v2 start-ROLE bar: shows this robot's role (Close/Far for DECODE, Top/Bottom
 * for Chain Reaction) and drives the consent-based swap handshake (propose → the
 * partner accepts). Rendered in the lobby + ranked strategy start-position section.
 * Pure presentational over the `useRoleSwap` result.
 */
export function RoleSwapBar({
  role,
  partnerName,
  rs,
  dismissed,
  onDismiss,
  game,
  alliance,
}: {
  role: StartCat | undefined;
  partnerName: string;
  rs: RoleSwap;
  dismissed: boolean;
  onDismiss: () => void;
  game?: GameId;
  /** this robot's alliance — a point-symmetric field names the same role differently per side */
  alliance?: Alliance;
}) {
  return (
    <div className="ds-roleswap">
      <span className="ds-roleswap-role">
        Você é o robô <b>{roleLabel(role, game, alliance)}</b> 
      </span>
      <div className="ds-roleswap-ctl">
        {rs.swapping ? (
          <span className="ds-roleswap-note">Trocando funções…</span>
        ) : rs.incoming && !dismissed ? (
          <>
            <span className="ds-roleswap-note">{partnerName} quer trocar de função</span>
            <button type="button" className="ds-btn small" onClick={rs.acceptSwap}>
              Aceitar
            </button>
            <button type="button" className="ds-btn ghost small" onClick={onDismiss}>
              Recusar
            </button>
          </>
        ) : rs.requesting ? (
          <>
            <span className="ds-roleswap-note">Esperando {partnerName} aceitar…</span>
            <button type="button" className="ds-btn ghost small" onClick={rs.cancelSwap}>
              Cancelar
            </button>
          </>
        ) : (
          <button type="button" className="ds-btn ghost small" onClick={rs.requestSwap}>
            Trocar funções
          </button>
        )}
      </div>
    </div>
  );
}
