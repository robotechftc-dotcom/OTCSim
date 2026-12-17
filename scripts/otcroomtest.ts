/**
 * OTC — a REAL tournament room (server/room.ts with an OTC policy), no sockets, no database.
 * Part of `npm run test:otc`. Checks what the room itself enforces: the schedule's alliances,
 * no bots, no player START, the referee's START with a missing team (no-show), ABORT back to
 * the lobby with nothing filed, and the numbers a finished match hands the tournament.
 */
import { Room, type Client, type MatchOutcome } from '../server/room';
import { initPhysics } from '../src/sim/physicsEngine';
import { initPhysics3d } from '../src/games/biobuzz/sim3d/engine';
import { DEFAULT_ASSISTS, DEFAULT_SPEC } from '../src/sim/spawn';
import type { ServerMsg } from '../src/net/protocol';

let failures = 0;
let checks = 0;
function check(name: string, ok: boolean, detail?: unknown): void {
  checks++;
  if (!ok) {
    failures++;
    console.log(`FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}`);
  }
}

await initPhysics();
await initPhysics3d();

const rec: Record<string, ServerMsg[]> = {};
const mkClient = (id: string, userId: string, alliance: 'red' | 'blue'): Client => {
  rec[id] = [];
  return {
    id,
    send: (m) => rec[id].push(m),
    player: { clientId: id, name: id, teamName: 'T', teamNumber: 1, alliance, startIndex: 0, ready: false, spec: { ...DEFAULT_SPEC }, assists: { ...DEFAULT_ASSISTS } },
    connected: true,
    disconnectAt: 0,
    userId,
    caps: [],
  } as Client;
};
const errors = (id: string): string[] =>
  rec[id].filter((m): m is Extract<ServerMsg, { t: 'error' }> => m.t === 'error').map((m) => m.message);

const results: MatchOutcome[] = [];
const room = new Room('otc-test', () => {}, { kind: 'versus', game: 'biobuzz' }, (o) => {
  results.push(o);
});
room.otc = { roster: { ua: 'red', ub: 'red', uc: 'blue', ud: 'blue' } };

// team A asks for blue; the schedule says red
room.add(mkClient('a', 'ua', 'blue'));
room.add(mkClient('c', 'uc', 'red'));
room.add(mkClient('d', 'ud', 'red'));
const st = room.otcState();
check('room: the schedule decides the alliance', st.players.find((p) => p.userId === 'ua')?.alliance === 'red' && st.players.find((p) => p.userId === 'uc')?.alliance === 'blue', st);
room.onMessage('a', { t: 'update', patch: { alliance: 'blue' } } as never);
check('room: a player cannot switch sides', room.otcState().players.find((p) => p.userId === 'ua')?.alliance === 'red');
room.onMessage('a', { t: 'addBot' } as never);
check('room: no bots in a tournament room', errors('a').some((e) => e.includes('bot')), errors('a'));
room.onMessage('a', { t: 'start' } as never);
check('room: a player cannot start', errors('a').some((e) => e.includes('árbitro')) && room.otcState().phase === 'lobby');

// referee START with team B missing
check('referee: start with a missing team', room.otcStart() === null, room.otcState());
check('referee: the match is running', room.otcState().phase === 'playing');
check('referee: a second start is refused', room.otcStart() !== null);
room.advanceForTest(120);
check('referee: abort returns to the lobby', room.otcReset() === null && room.otcState().phase === 'lobby');
check('referee: an aborted match files nothing', results.length === 0);

// a full match, played to the end
check('referee: start again', room.otcStart() === null);
const t0 = Date.now();
room.advanceForTest(60 * 60 * 4);
const ran = ((Date.now() - t0) / 1000).toFixed(1);
check('match: finished and handed to the tournament once', results.length === 1, { results: results.length, ran });
const o = results[0];
if (o) {
  check('match: three drivers recorded (B was a no-show)', o.participants.length === 3 && !o.participants.some((p) => p.userId === 'ub'), o.participants.map((p) => p.userId));
  check('match: no bots', !o.bots);
  check('match: tournament numbers present for both sides', !!o.otcStats && typeof o.otcStats.red.noFoul === 'number' && typeof o.otcStats.blue.auto === 'number', o.otcStats);
  check('match: points without fouls never above the score', !!o.otcStats && o.otcStats.red.noFoul <= o.result.score.red && o.otcStats.blue.noFoul <= o.result.score.blue);
}
check('room: no rematch in a tournament room', (room.onMessage('a', { t: 'rematch', on: true } as never), results.length === 1));

console.log(`otcroomtest: ${checks - failures}/${checks} passed (full match simulated in ${ran}s)`);
process.exit(failures ? 1 : 0);
