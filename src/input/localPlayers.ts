import type { Alliance, RobotCommand } from '../types';
import { rot } from '../math';
import { viewAngleOf } from '../sim/field';

/**
 * TWO PEOPLE, ONE COMPUTER — which device drives which robot.
 *
 * DOM-free, clock-free and `navigator`-free on purpose, like `padNav.ts`: everything here is a
 * decision over plain numbers, so `npm test` holds the routing that keeps a keyboard press from
 * reaching the wrong robot. `InputManager` is the half that reads the hardware.
 *
 * There are exactly two schemes, and they are the only two the owner asked for:
 *  - `pads`    — two controllers. Keyboard drives NOTHING (it still starts and restarts).
 *  - `padKeys` — one controller + the keyboard; `keyboardPlayer` says who has the keyboard.
 *
 * Offline only. A ROOM is one player per client, always: none of this reaches the wire, and the
 * session path in `GameController` never reads it.
 */
export type LocalScheme = 'pads' | 'padKeys';
export type LocalPlayerNo = 1 | 2;
/** where the second local robot plays: beside player 1, or against them */
export type LocalP2Seat = 'partner' | 'opponent';

export interface LocalPlayers {
  count: 1 | 2;
  scheme: LocalScheme;
  /** `padKeys` only: which player the keyboard belongs to (the controller is the other) */
  keyboardPlayer: LocalPlayerNo;
  /** the LEGACY way of saying where player 2 plays, kept so an older blob still reads; the
   *  menu writes `p2Alliance` now and `p2SeatOf` prefers it */
  p2Seat: LocalP2Seat;
  /**
   * PLAYER 2'S OWN ALLIANCE, picked in the Treino panel (owner, 2026-12-19: "eles poderão escolher
   * sua aliança"). Player 1's is `GameSettings.alliance`; the same colour is a partner, the other
   * an opponent. ABSOLUTE rather than relative on purpose: player 1 changing colour must not drag
   * player 2 along. Absent ⇒ derived from `p2Seat`.
   */
  p2Alliance?: Alliance;
  /** `pads` only: hand the first-connected controller to player 2 instead of player 1 */
  swapPads: boolean;
}

export const DEFAULT_LOCAL_PLAYERS: LocalPlayers = {
  count: 1,
  scheme: 'padKeys',
  keyboardPlayer: 1,
  p2Seat: 'partner',
  swapPads: false,
};

/** field by field, like every other `GameSettings` field: one bad value never voids the rest */
export function coerceLocalPlayers(raw: unknown): LocalPlayers {
  const out: LocalPlayers = { ...DEFAULT_LOCAL_PLAYERS };
  if (typeof raw !== 'object' || raw === null) return out;
  const r = raw as Record<string, unknown>;
  if (r.count === 1 || r.count === 2) out.count = r.count;
  if (r.scheme === 'pads' || r.scheme === 'padKeys') out.scheme = r.scheme;
  if (r.keyboardPlayer === 1 || r.keyboardPlayer === 2) out.keyboardPlayer = r.keyboardPlayer;
  if (r.p2Seat === 'partner' || r.p2Seat === 'opponent') out.p2Seat = r.p2Seat;
  if (typeof r.swapPads === 'boolean') out.swapPads = r.swapPads;
  if (r.p2Alliance === 'red' || r.p2Alliance === 'blue') out.p2Alliance = r.p2Alliance;
  return out;
}

const otherAlliance = (a: Alliance): Alliance => (a === 'red' ? 'blue' : 'red');

/** player 2's alliance as the menu shows it: the stored pick, else what the legacy seat meant */
export function p2AllianceOf(cfg: LocalPlayers, p1Alliance: Alliance): Alliance {
  return cfg.p2Alliance ?? (cfg.p2Seat === 'opponent' ? otherAlliance(p1Alliance) : p1Alliance);
}

/** where player 2 sits in the line-up: beside player 1 on the same colour, else against them */
export function p2SeatOf(cfg: LocalPlayers, p1Alliance: Alliance): LocalP2Seat {
  return p2AllianceOf(cfg, p1Alliance) === p1Alliance ? 'partner' : 'opponent';
}

/** how many controllers the scheme needs */
export const padSlotCount = (cfg: LocalPlayers): 1 | 2 => (cfg.scheme === 'pads' ? 2 : 1);

/**
 * KEEP EACH CONTROLLER ON ITS PLAYER FOR AS LONG AS IT IS PLUGGED IN.
 *
 * `prev` is the last assignment (a `Gamepad.index` per slot, or null), `connected` the indices
 * connected now. A slot whose pad is still there keeps it; a slot whose pad left goes EMPTY —
 * it does NOT take the other player's pad, which is the whole point: "first connected pad" re-read
 * every frame hands player 2's controller to player 1 the moment player 1's battery dies. Empty
 * slots then take unassigned pads in index order, so a pad plugged back in (often under a new
 * index) returns to the player who is missing one.
 */
export function assignPads(prev: readonly (number | null)[], connected: readonly number[], slots: number): (number | null)[] {
  const live = new Set(connected);
  const out: (number | null)[] = [];
  for (let i = 0; i < slots; i++) {
    const p = prev[i];
    out.push(p !== null && p !== undefined && live.has(p) ? p : null);
  }
  const taken = new Set(out.filter((x): x is number => x !== null));
  const free = [...connected].filter((i) => !taken.has(i)).sort((a, b) => a - b);
  for (let i = 0; i < slots; i++) if (out[i] === null && free.length) out[i] = free.shift()!;
  return out;
}

/** what one local player reads: the keyboard or not, and which controller (null = none) */
export interface PlayerSource {
  keys: boolean;
  pad: number | null;
}

/**
 * THE ROUTING. `slots` is `assignPads`' answer for this scheme. Exactly one source per device:
 * the keyboard is read by at most one player, and a controller index by at most one player.
 */
export function routePlayers(cfg: LocalPlayers, slots: readonly (number | null)[]): [PlayerSource, PlayerSource] {
  if (cfg.scheme === 'pads') {
    const a = slots[0] ?? null;
    const b = slots[1] ?? null;
    return cfg.swapPads
      ? [{ keys: false, pad: b }, { keys: false, pad: a }]
      : [{ keys: false, pad: a }, { keys: false, pad: b }];
  }
  const pad = slots[0] ?? null;
  return cfg.keyboardPlayer === 1
    ? [{ keys: true, pad: null }, { keys: false, pad }]
    : [{ keys: false, pad }, { keys: true, pad: null }];
}

/**
 * ONE SCREEN, ONE "UP". A field-centric robot reads its stick in its OWN alliance's driver frame
 * (`viewAngleOf(r.alliance)` in the sim), which is right when that driver stands at their own
 * wall. Two people sharing one screen both look at it from player 1's side, so for the opponent
 * the stick is turned into the SCREEN's frame first: pushing up drives up the screen for both.
 * Robot-centric drive has no frame to fix and is returned untouched.
 */
export function stickToScreenFrame(
  cmd: RobotCommand,
  robotAlliance: Alliance,
  screenAlliance: Alliance,
  fieldCentric: boolean,
): RobotCommand {
  if (!fieldCentric || robotAlliance === screenAlliance) return cmd;
  const v = rot({ x: cmd.driveX, y: cmd.driveY }, viewAngleOf(robotAlliance) - viewAngleOf(screenAlliance));
  // snap the float dust a half-turn leaves, so a full push stays exactly 1
  const snap = (n: number): number => (Math.abs(n) < 1e-9 ? 0 : Math.abs(Math.abs(n) - 1) < 1e-9 ? Math.sign(n) : n);
  return { ...cmd, driveX: snap(v.x), driveY: snap(v.y) };
}

/** the label over each local robot, and the device line in the HUD and the menu */
export const playerLabel = (n: LocalPlayerNo): string => `Jogador ${n}`;
