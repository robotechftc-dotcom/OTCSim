import { useEffect, useMemo, useState } from 'react';
import { useDialog } from './useDialog';
import { OptRow, type OptChoice } from './OptRow';
import { CloseGlyph } from './FriendsPanel';
import {
  COOP_DEVICES,
  coopDeviceLabel,
  coopDevicesProblem,
  defaultCoopDevices,
  padIndexOf,
  type CoopDevice,
  type CoopSide,
  type LocalCoopConfig,
} from '../input/localCoop';

/** what the dialog hands back: the run's devices and side, and free drive or a full match */
export interface LocalCoopPick extends LocalCoopConfig {
  mode: 'match' | 'free';
}

interface PadInfo {
  index: number;
  name: string;
}

/** the pads plugged in right now, by `getGamepads()` index */
function readPads(): PadInfo[] {
  const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? Array.from(navigator.getGamepads()) : [];
  const out: PadInfo[] = [];
  for (const p of pads) {
    if (!p || !p.connected || p.index > 3) continue;
    // the browser's id is "Xbox 360 Controller (XInput STANDARD GAMEPAD)" or a vendor/product
    // string; the part before the first bracket is the readable one
    const name = p.id.split('(')[0].trim() || p.id;
    out.push({ index: p.index, name: name.length > 28 ? `${name.slice(0, 27)}…` : name });
  }
  return out;
}

/** same list, same order, same names — so the 4 Hz poll re-renders only on a real change */
const samePads = (a: PadInfo[], b: PadInfo[]): boolean =>
  a.length === b.length && a.every((p, i) => p.index === b[i].index && p.name === b[i].name);

/**
 * THE LOCAL TWO-PLAYER SETUP — which device each person holds, which side player 2 is on, and
 * free drive or a match. A dialog over the Modes page rather than a routed screen: it is one
 * decision before a run, and it keeps the Modes page itself to a single new tile.
 *
 * The pad list is LIVE (the `gamepadconnected` events plus a 4 Hz poll, because a browser only
 * exposes a pad after a button on it is pressed, and some never fire the event). A pick that is
 * not playable — both on one device, or a pad that is not plugged in — disables Start and says
 * why in one sentence (`coopDevicesProblem`).
 */
export function LocalCoopSetup({
  initial,
  onStart,
  onClose,
}: {
  /** the last pick this tab made, so a second run starts where the first did */
  initial: LocalCoopPick | null;
  onStart: (pick: LocalCoopPick) => void;
  onClose: () => void;
}) {
  const ref = useDialog(onClose);
  const [pads, setPads] = useState<PadInfo[]>(() => readPads());
  const [pick, setPick] = useState<LocalCoopPick>(() => {
    if (initial) return initial;
    return { ...defaultCoopDevices(readPads().map((p) => p.index)), side: 'opponent', mode: 'match' };
  });

  useEffect(() => {
    const refresh = (): void => setPads((prev) => {
      const next = readPads();
      return samePads(prev, next) ? prev : next;
    });
    window.addEventListener('gamepadconnected', refresh);
    window.addEventListener('gamepaddisconnected', refresh);
    const t = window.setInterval(refresh, 250);
    return () => {
      window.removeEventListener('gamepadconnected', refresh);
      window.removeEventListener('gamepaddisconnected', refresh);
      window.clearInterval(t);
    };
  }, []);

  const connected = useMemo(() => pads.map((p) => p.index), [pads]);
  /**
   * THE CHOICES: the keyboard and every pad that is plugged in, plus the pad a player already
   * picked even if it has since been unplugged — dropping it from the row would silently move
   * the pick, where keeping it (marked) lets the problem line say what is wrong.
   */
  const choicesFor = (mine: CoopDevice): OptChoice<CoopDevice>[] =>
    COOP_DEVICES.filter((d) => {
      const i = padIndexOf(d);
      return i === null || connected.includes(i) || d === mine;
    }).map((d) => {
      const i = padIndexOf(d);
      const info = i === null ? undefined : pads.find((p) => p.index === i);
      return { v: d, t: coopDeviceLabel(d), d: i === null ? undefined : (info?.name ?? 'Desconectado') };
    });

  const problem = coopDevicesProblem(pick.p1, pick.p2, connected);

  return (
    <div className="ds-modal-backdrop" onClick={onClose}>
      <div
        ref={ref}
        className="ds-modal coop-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ds-coop-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="ds-modal-h">
          <h2 className="ds-dialog-title" id="ds-coop-title">
            2 jogadores · mesmo computador
          </h2>
          <button className="ds-btn ghost small" onClick={onClose} aria-label="Fechar">
            <CloseGlyph />
          </button>
        </div>
        <div className="ds-form">
          {/* ALWAYS ONE LINE, so the rows under it never move when a pad appears (§1.4) */}
          <p className="ds-hint" role="status">
            {pads.length === 0
              ? 'Nenhum controle detectado. Conecte um e aperte qualquer botão nele.'
              : 'Não achou seu controle? Aperte qualquer botão nele.'}
          </p>
          <OptRow<CoopDevice>
            label="Jogador 1"
            value={pick.p1}
            options={choicesFor(pick.p1)}
            onPick={(v) => setPick({ ...pick, p1: v })}
          />
          <OptRow<CoopDevice>
            label="Jogador 2"
            value={pick.p2}
            options={choicesFor(pick.p2)}
            onPick={(v) => setPick({ ...pick, p2: v })}
          />
          <OptRow<CoopSide>
            label="Jogador 2 joga"
            value={pick.side}
            cols="two"
            mini
            options={[
              { v: 'opponent', t: 'Contra o jogador 1' },
              { v: 'partner', t: 'Na mesma aliança' },
            ]}
            onPick={(v) => setPick({ ...pick, side: v })}
          />
          <OptRow<'match' | 'free'>
            label="Modo"
            value={pick.mode}
            cols="two"
            mini
            options={[
              { v: 'match', t: 'Partida' },
              { v: 'free', t: 'Pilotagem livre' },
            ]}
            onPick={(v) => setPick({ ...pick, mode: v })}
          />
          <div className="ds-form-hint err" role="alert">
            {/* a no-break space while there is nothing to say: the line keeps its height, so
                the centred dialog does not jump when a message lands */}
            {problem ?? '\u00a0'}
          </div>
        </div>
        <div className="ds-dialog-actions">
          <button className="ds-btn ghost" onClick={onClose}>
            Cancelar
          </button>
          <button className="ds-btn primary" disabled={problem !== null} onClick={() => onStart(pick)}>
            Começar
          </button>
        </div>
      </div>
    </div>
  );
}
