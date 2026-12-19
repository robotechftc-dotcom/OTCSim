/**
 * LOCAL 2 PLAYERS — two people, one computer, one match (owner request, 2026-12-19:
 * "jogar com 2 players no mesmo computador, seja com 2 controles ou com 1 controle e 1 teclado").
 *
 * DOM-free on purpose, like `practiceSetups` (`src/settings.ts`): everything here that decides
 * WHO drives WHAT — which device a player holds, whether two picks collide, which robot seat the
 * second player takes, and how their stick is turned to the shared screen — is a pure function
 * `npm test` can hold without a browser. `GameController` and the setup dialog
 * (`src/ui/LocalCoopSetup.tsx`) are the only two consumers.
 *
 * ── THE MODEL ──────────────────────────────────────────────────────────────────────────────────
 * It is a SOLO PRACTICE run (no server, no ranked, no records) in which the robot a practice seat
 * would have put a bot or a Boneco on is driven by a second human instead. Player 1 is robot 0,
 * exactly as in solo practice, so everything keyed on "the local robot" (the camera, the score
 * bar's side, the touch pad, the 3D driver camera) keeps meaning player 1. Player 2 takes:
 *   - `opponent` (default): seat 2, the first OPPONENT anchor — a 1v1 across the field;
 *   - `partner`: seat 1, the PARTNER anchor — the two humans play one alliance together.
 * The other two seats still follow the player's Practice setup (None · Boneco · AI), so a 2v2
 * with two AIs on the other side is one setting away.
 *
 * ── THE VIEW ───────────────────────────────────────────────────────────────────────────────────
 * ONE shared view, player 1's alliance side. A FIELD-CENTRIC stick is defined by the sim against
 * the robot's OWN driver station (`viewAngleOf(r.alliance)`, `src/sim/robot.ts`), which for an
 * opponent across the field is the screen turned 180°: player 2 pushing "up" would drive DOWN the
 * screen they are both looking at. Two people on one couch read one screen, so player 2's
 * field-centric stick is made SCREEN-relative at the input layer (`screenRelativeStick`), the same
 * place "flip front" lives, and the sim is untouched — the command that is stepped (and recorded)
 * is simply the rotated one. A robot-centric stick is relative to the chassis and needs nothing.
 */
import type { Alliance, GameSettings, RobotCommand } from '../types';
import type { RobotSetup } from '../sim/spawn';
import { rot } from '../math';
import type { InputSource } from './input';
import { viewAngleOf } from '../sim/field';

/** which physical device a player holds. `padN` is `navigator.getGamepads()` index N. */
export type CoopDevice = 'keyboard' | 'pad0' | 'pad1' | 'pad2' | 'pad3';

/** every device the setup offers, in the order the picker lists them */
export const COOP_DEVICES: readonly CoopDevice[] = ['keyboard', 'pad0', 'pad1', 'pad2', 'pad3'];

/** where player 2's robot plays */
export type CoopSide = 'opponent' | 'partner';

/** a local two-player run, as `GameView` hands it to `GameController` */
export interface LocalCoopConfig {
  p1: CoopDevice;
  p2: CoopDevice;
  side: CoopSide;
}

/** the robot seat player 2 takes (practice-seat ids: 1 partner, 2 and 3 opponents) */
export const coopRobotId = (side: CoopSide): number => (side === 'partner' ? 1 : 2);

/** the gamepad index a device names, or null for the keyboard */
export const padIndexOf = (d: CoopDevice): number | null => (d === 'keyboard' ? null : Number(d.slice(3)));

/** the device's name on screen. `Controle 1` is index 0: players count from one. */
export const coopDeviceLabel = (d: CoopDevice): string =>
  d === 'keyboard' ? 'Teclado' : `Controle ${(padIndexOf(d) ?? 0) + 1}`;

/**
 * IS THIS PAIR OF PICKS PLAYABLE? Null when it is; otherwise the sentence the setup shows.
 *
 * The one hard rule: two players never share a device. Both on the keyboard would split one set
 * of bindings between two robots (W would drive both); both on one pad is the same thing. A pad
 * that is not plugged in is refused too — `connected` is the live list of indices — because a
 * run started on it has a robot nobody can drive.
 */
export function coopDevicesProblem(p1: CoopDevice, p2: CoopDevice, connected: readonly number[]): string | null {
  if (p1 === p2) {
    return p1 === 'keyboard'
      ? 'Os dois jogadores não podem usar o teclado. Escolha um controle para um deles.'
      : `Os dois jogadores escolheram o ${coopDeviceLabel(p1)}. Cada um precisa do seu.`;
  }
  for (const [n, d] of [
    [1, p1],
    [2, p2],
  ] as const) {
    const i = padIndexOf(d);
    if (i !== null && !connected.includes(i)) {
      return `O ${coopDeviceLabel(d)} do jogador ${n} não está conectado. Conecte e aperte um botão.`;
    }
  }
  return null;
}

/**
 * THE DEFAULT PICKS for the pads that are plugged in right now: with two pads, one each; with
 * one, player 1 on the keyboard and player 2 on the pad (the keyboard player usually sits at the
 * computer); with none, the keyboard and the first pad, which `coopDevicesProblem` then flags.
 */
export function defaultCoopDevices(connected: readonly number[]): { p1: CoopDevice; p2: CoopDevice } {
  const pads = [...connected].sort((a, b) => a - b).filter((i) => i >= 0 && i <= 3);
  const pad = (i: number): CoopDevice => `pad${i}` as CoopDevice;
  if (pads.length >= 2) return { p1: pad(pads[0]), p2: pad(pads[1]) };
  return { p1: 'keyboard', p2: pad(pads[0] ?? 0) };
}

/** coerce anything (a stale in-memory pick, a hand-built object) into a config, or null */
export function coerceCoopConfig(v: unknown): LocalCoopConfig | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const dev = (x: unknown): x is CoopDevice => typeof x === 'string' && (COOP_DEVICES as readonly string[]).includes(x);
  if (!dev(o.p1) || !dev(o.p2) || o.p1 === o.p2) return null;
  const side: CoopSide = o.side === 'partner' ? 'partner' : 'opponent';
  return { p1: o.p1, p2: o.p2, side };
}

/**
 * PLAYER 2'S ROBOT, as a setup appended to the practice line-up in place of the seat it takes.
 *
 * Same robot BUILD and assists as player 1 (the build being practised; a fair 1v1), on the
 * anchor the practice seat it replaces would have used — so it can never spawn on top of
 * player 1 or of another seat.
 */
export function coopSetup(s: GameSettings, side: CoopSide): RobotSetup {
  const id = coopRobotId(side);
  const opp: Alliance = s.alliance === 'blue' ? 'red' : 'blue';
  const alliance = side === 'partner' ? s.alliance : opp;
  const startIndex = side === 'partner' ? (s.startIndex === 1 ? 0 : 1) : 0;
  return {
    id,
    alliance,
    spec: { ...s.spec },
    assists: { ...s.assists },
    startIndex,
  };
}

/**
 * TURN A FIELD-CENTRIC STICK FROM A ROBOT'S OWN DRIVER STATION TO THE SHARED SCREEN.
 *
 * The sim reads a field-centric `driveX/driveY` against `viewAngleOf(robot alliance)`; the screen
 * is drawn from `viewAngleOf(screen alliance)`. Rotating the stick by the difference makes
 * "stick up" mean "up the screen" for both players. Same alliance ⇒ identity, so player 1 (and a
 * partner) are bit-for-bit what solo practice sends. Only the translation stick turns: rotation
 * and the tank sides are relative to the chassis already.
 */
export function screenRelativeStick(cmd: RobotCommand, robot: Alliance, screen: Alliance): void {
  if (robot === screen) return;
  const v = rot({ x: cmd.driveX, y: cmd.driveY }, viewAngleOf(robot) - viewAngleOf(screen));
  // exact zeros stay zeros (a rotated 0 is -0 or 1e-17, which would quantize the same anyway,
  // but a clean value keeps a replay's command log readable)
  cmd.driveX = Math.abs(v.x) < 1e-12 ? 0 : v.x;
  cmd.driveY = Math.abs(v.y) < 1e-12 ? 0 : v.y;
}

/** the `InputManager` source a device stands for: exactly that device, nothing else */
export const coopInputSource = (d: CoopDevice): InputSource => ({
  keyboard: d === 'keyboard',
  pad: padIndexOf(d),
});

/** the name over a robot and on its HUD chip, or undefined for a robot no player drives */
export function coopPlayerName(robotId: number, cfg: LocalCoopConfig): string | undefined {
  if (robotId === 0) return 'Jogador 1';
  if (robotId === coopRobotId(cfg.side)) return 'Jogador 2';
  return undefined;
}
