import { useEffect, useState, type ReactNode } from 'react';
import type { Alliance, GameSettings } from '../types';
import { OptRow } from './OptRow';
import {
  DEFAULT_LOCAL_PLAYERS,
  assignPads,
  p2AllianceOf,
  padSlotCount,
  playerLabel,
  routePlayers,
  type LocalPlayers,
} from '../input/localPlayers';

/** one connected controller as the menu shows it */
interface PadInfo {
  index: number;
  id: string;
  /** a button is down right now — how a player finds out which pad is theirs */
  pressing: boolean;
}

function readPads(): PadInfo[] {
  const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
  const out: PadInfo[] = [];
  for (const p of Array.from(pads)) {
    if (!p || !p.connected) continue;
    out.push({ index: p.index, id: p.id, pressing: p.buttons.some((b) => b.pressed) });
  }
  return out.sort((a, b) => a.index - b.index);
}

/** the pad's own name, shortened: browsers append vendor/product ids in brackets */
const padName = (id: string): string => {
  const name = id.replace(/\s*\(.*\)\s*$/, '').trim();
  return name.length > 40 ? `${name.slice(0, 39)}…` : name || 'Controle';
};

const ALLIANCES = [
  { v: 'red', t: 'Vermelha' },
  { v: 'blue', t: 'Azul' },
] as const;

/**
 * TWO PEOPLE, ONE COMPUTER — the TREINO panel, opened by the Treino tile on the mode page
 * (owner, 2026-12-19: hidden until Treino is picked, titled just "Treino"). It applies to the
 * Treino match only; free drive and a room are always one player per client.
 *
 * With two players each one picks an ALLIANCE: player 1's is `GameSettings.alliance` (the same
 * value Configure ▸ Partida writes), player 2's is `localPlayers.p2Alliance`. The same colour
 * makes them partners, different colours opponents (`p2SeatOf`).
 *
 * The two-player rows are HIDDEN until 2 jogadores is picked (owner, 2026-12-19 — an explicit
 * exception to §1.4's rows-never-vanish rule); among them a row that does nothing for the chosen
 * scheme is still rendered DISABLED, so switching the scheme moves nothing. The device lines are LIVE: the page
 * polls the controllers while it is open, so plugging one in, pulling one out, or pressing a
 * button on one shows up here, and they read through the very `assignPads` / `routePlayers` the
 * match uses, so what this page says is who drives what.
 */
export function LocalPlayersPicker({
  settings,
  onChange,
  children,
}: {
  settings: GameSettings;
  onChange: (s: GameSettings) => void;
  /** the panel's action (the Treino start button), laid out as the last row of the panel */
  children?: ReactNode;
}) {
  const cfg = settings.localPlayers ?? DEFAULT_LOCAL_PLAYERS;
  const set = (patch: Partial<LocalPlayers>) => onChange({ ...settings, localPlayers: { ...cfg, ...patch } });
  const [pads, setPads] = useState<PadInfo[]>(readPads);
  useEffect(() => {
    // 5 Hz is enough to see a press; nothing here drives anything
    const t = window.setInterval(() => setPads(readPads()), 200);
    const now = () => setPads(readPads());
    window.addEventListener('gamepadconnected', now);
    window.addEventListener('gamepaddisconnected', now);
    return () => {
      window.clearInterval(t);
      window.removeEventListener('gamepadconnected', now);
      window.removeEventListener('gamepaddisconnected', now);
    };
  }, []);

  const two = cfg.count === 2;
  const p2Alliance = p2AllianceOf(cfg, settings.alliance);
  const slots = assignPads([], pads.map((p) => p.index), padSlotCount(cfg));
  const route = routePlayers(cfg, slots);
  const line = (i: 0 | 1) => {
    const src = route[i];
    const who = playerLabel(i === 0 ? 1 : 2);
    if (src.keys) return { who, text: 'Teclado', ok: true };
    const pad = pads.find((p) => p.index === src.pad);
    if (!pad) return { who, text: 'Nenhum controle. Conecte um e aperte qualquer botão.', ok: false };
    return {
      who,
      text: `Controle ${pad.index + 1} · ${padName(pad.id)}${pad.pressing ? ' · botão apertado' : ''}`,
      ok: true,
    };
  };

  return (
    <section className="ds-tileset">
      <p className="ds-tileset-label">Treino</p>
      <div className="ds-sec">
        <OptRow<1 | 2>
          value={cfg.count}
          cols="two"
          onPick={(count) => set({ count })}
          options={[
            { v: 1, t: '1 jogador' },
            { v: 2, t: '2 jogadores', d: 'No mesmo computador' },
          ]}
        />
        {/* THE TWO-PLAYER ROWS appear only once 2 jogadores is picked (owner, 2026-12-19) */}
        {two && (
          <>
          <OptRow<LocalPlayers['scheme']>
            label="Entrada"
            value={cfg.scheme}
            cols="two"
            mini
            onPick={(scheme) => set({ scheme })}
            options={[
              { v: 'pads', t: '2 controles' },
              { v: 'padKeys', t: 'Controle + teclado' },
            ]}
          />
          <OptRow<1 | 2>
            label="Teclado"
            value={cfg.keyboardPlayer}
            cols="two"
            mini
            disabled={cfg.scheme !== 'padKeys'}
            onPick={(keyboardPlayer) => set({ keyboardPlayer })}
            options={[
              { v: 1, t: 'Jogador 1' },
              { v: 2, t: 'Jogador 2' },
            ]}
          />
          <OptRow<boolean>
            label="Controles"
            value={cfg.swapPads}
            cols="two"
            mini
            disabled={cfg.scheme !== 'pads'}
            onPick={(swapPads) => set({ swapPads })}
            options={[
              { v: false, t: '1º para o jogador 1' },
              { v: true, t: '1º para o jogador 2' },
            ]}
          />
          <OptRow<Alliance>
            label="Aliança do jogador 1"
            value={settings.alliance}
            cols="two"
            mini
            onPick={(alliance) => onChange({ ...settings, alliance, localPlayers: { ...cfg, p2Alliance } })}
            options={ALLIANCES}
          />
          <OptRow<Alliance>
            label="Aliança do jogador 2"
            value={p2Alliance}
            cols="two"
            mini
            onPick={(a) => set({ p2Alliance: a })}
            options={ALLIANCES}
          />
          </>
        )}
        {two &&
          ([0, 1] as const).map((i) => {
            const l = line(i);
            return (
              <p key={i} className={l.ok ? 'ds-hint' : 'ds-form-err'} role="status">
                <b>{l.who}:</b> {l.text}
              </p>
            );
          })}
        {children}
      </div>
    </section>
  );
}
