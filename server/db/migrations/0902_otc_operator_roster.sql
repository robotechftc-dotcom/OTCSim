-- 0902 — OTC: the organizer's OPERATOR ROSTER. Fork-only (docs/otc.md).
--
-- Operators are ACCOUNTS (a tournament's `operators` are `{ userId, name }`, resolved from an
-- @username), so the roster references accounts too: the organizer registers them once here,
-- and the "new tournament" form offers this list to pick from instead of a typed @username.
-- One list per organizer account (`owner_id`). The name is read from `profiles` at read time,
-- never copied, so a rename shows up on the next read.
--
-- Both ends cascade with the profile, like every per-account table. The primary key leads with
-- `owner_id`; `operator_id` gets its own index (dbtest: every foreign key has a leading index).
-- Purely ADDITIVE.

create table if not exists otc_operator_roster (
  owner_id    text        not null references profiles(user_id) on delete cascade,
  operator_id text        not null references profiles(user_id) on delete cascade,
  added_at    timestamptz not null default now(),
  primary key (owner_id, operator_id)
);

create index if not exists otc_operator_roster_operator_idx on otc_operator_roster (operator_id);
