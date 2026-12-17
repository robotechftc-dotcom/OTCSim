-- 0901 — OTC: which FTC team an account plays as. Fork-only (docs/otc.md).
--
-- One account per team (owner ruling). The account says "I am team N" here once; applying to
-- a tournament copies that into the tournament's document, where the event's operator approves
-- or rejects it. So this row is a claim, not a proof: the operator's approval is the check.
-- Cascades with the profile, like every per-account table.

create table if not exists otc_team_accounts (
  user_id    text        primary key references profiles(user_id) on delete cascade,
  number     integer     not null,
  name       text        not null,
  updated_at timestamptz not null default now()
);
