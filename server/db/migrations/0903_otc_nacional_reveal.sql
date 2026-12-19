-- 0902 — OTC: when the NACIONAL qualifier list of a season is revealed. Fork-only (docs/otc.md).
--
-- The best 10% of every OFFICIAL regional of a season get a place in that season's official
-- Nacional (src/net/otcTournament.ts, `nacionalSlots`). The list is computed from the regionals'
-- documents whenever it is asked for, so nothing about it is stored except the moment Robotech
-- chose to show it: before `reveal_at` the API gives the list to admins only (server/otc.ts).
-- No row = hidden until Robotech sets a date.
--
-- The season is the tournament document's own `season` string ("2026-27"), the same one the
-- one-official-regional-per-season rule reads. No foreign key: a season is not a row anywhere.
-- `set_by` is the admin's account id, kept as text like `admin_audit` (an admin is an env id).
--
-- Purely ADDITIVE, like every migration here.

create table if not exists otc_nacional_reveal (
  season     text        primary key,
  reveal_at  timestamptz not null,
  set_by     text        not null,
  updated_at timestamptz not null default now()
);
