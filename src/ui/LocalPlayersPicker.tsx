import { useEffect, useState } from 'react';
import type { GameSettings } from '../types';
import { OptRow } from './OptRow';
import {
  DEFAULT_LOCAL_PLAYERS,
  assignPads,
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

/**
 * TWO PEOPLE, ONE COMPUTER — the picker on the mode page, right under the offline tiles it
 * applies to (Solo practice and Free drive; a room is always one player per client).
 *
 * Every row is always rendered and DISABLED when it does nothing (§1.4: rows never appear or
 * vanish), so switching to two players moves nothing below. The device lines are LIVE: the page
 * polls the controllers while it is open, so plugging one in, pulling one out, or pressing a
 * button on one shows up here, and they read through the very `assignPads` / `routePlayers` the
 * match uses, so what this page says is who drives what.
 */
export function LocalPlayersPicker({
  settings,
  onChange,
}: {
  settings: GameSettings;
  onChange: (s: GameSettings) => void;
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
      <p className="ds-tileset-label">Jogadores neste computador</p>
      <div className="stack">
        <OptRow<1 | 2>
          value={cfg.count}
          cols="two"
          onPick={(count) => set({ count })}
          options={[
            { v: 1, t: '1 jogador' },
            { v: 2, t: '2 jogadores', d: 'Treino solo e pilotagem livre' },
          ]}
        />
        <OptRow<LocalPlayers['scheme']>
          label="Entrada"
          value={cfg.scheme}
          cols="two"
          mini
          disabled={!two}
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
          disabled={!two || cfg.scheme !== 'padKeys'}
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
          disabled={!two || cfg.scheme !== 'pads'}
          onPick={(swapPads) => set({ swapPads })}
          options={[
            { v: false, t: '1º para o jogador 1' },
            { v: true, t: '1º para o jogador 2' },
          ]}
        />
        <OptRow<LocalPlayers['p2Seat']>
          label="Jogador 2 joga como"
          value={cfg.p2Seat}
          cols="two"
          mini
          disabled={!two}
          onPick={(p2Seat) => set({ p2Seat })}
          options={[
            { v: 'partner', t: 'Parceiro' },
            { v: 'opponent', t: 'Adversário' },
          ]}
        />
        {two &&
          ([0, 1] as const).map((i) => {
            const l = line(i);
            return (
              <p key={i} className={l.ok ? 'ds-hint' : 'ds-form-err'} role="status">
                <b>{l.who}:</b> {l.text}
              </p>
            );
          })}
      </div>
    </section>
  );
}
