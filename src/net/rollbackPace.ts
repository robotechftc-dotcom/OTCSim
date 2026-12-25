/**
 * HOW OFTEN FULL (WORLD TIER) CHECKS ITSELF AGAINST THE ROOM, in ticks.
 *
 * A check that disagrees rewinds the whole 3D field and steps it again for the lead, and every
 * tick that may be checked costs an engine save (~1 ms, 1.2 MB). With four robots about half the
 * snapshots disagree, nearly always because some other driver moved a stick, so in a 2v2 the
 * client reconciles onto every SECOND snapshot (15 a second) and saves only for those. The room
 * still sends 30 a second: the ones between feed the interpolation buffer, the lead controller and
 * the event log. With one or two robots a step is cheap and every snapshot is checked, as before.
 *
 * Measured by `scripts/zz-net-rate.ts`; `docs/area/netcode.md` has the numbers.
 */
export const ROLLBACK_EVERY = 2;
export const ROLLBACK_EVERY_CROWDED = 4;
/** a snapshot this many ticks past the last one checked is taken whatever its tick is: the client
 *  draws too slowly to see every snapshot, or the link stalled */
export const ROLLBACK_MAX_WAIT = 12;

/** a multiple of the room's `SNAPSHOT_INTERVAL` (server/room.ts), or no save is ever restored */
export const rollbackEvery = (robots: number): number => (robots > 2 ? ROLLBACK_EVERY_CROWDED : ROLLBACK_EVERY);

/** does the client keep an engine save for this tick? Absolute ticks: the room sends on them. */
export const savesTick = (tick: number, robots: number): boolean => tick % rollbackEvery(robots) === 0;

/** leave this snapshot unchecked and wait for the next one that has a save? */
export const waitsForSave = (serverTick: number, lastChecked: number, robots: number): boolean =>
  !savesTick(serverTick, robots) && serverTick - lastChecked < ROLLBACK_MAX_WAIT;
