-- 0908 — OTC: an operator runs a LIST of states. Fork-only (docs/otc.md › Regionais por estado).
--
-- 0904 gave each roster operator ONE state (`state`). The owner (2026-12-20) asked for Robotech
-- to assign "estados específicos" to operators, and one operator covering two neighbouring
-- states is the ordinary case, so the roster now holds `states`, a text[] of UFs (validated by
-- `cleanUfList`, src/net/otcStates.ts, before it is written). An empty list = no state set: such
-- an operator is not restricted, exactly as before.
--
-- `state` is KEPT and written as the first entry of `states` on every change, so an older server
-- reading the roster still sees a state. Backfilled from it here.
--
-- Regional ↔ state lives in the tournament document (`doc->>'state'`), and the player's state is
-- `profiles.state` (0906): neither needs a column here. No new foreign key.
--
-- Purely ADDITIVE.

alter table otc_operator_roster add column if not exists states text[] not null default '{}';

update otc_operator_roster set states = array[state] where state is not null and cardinality(states) = 0;
