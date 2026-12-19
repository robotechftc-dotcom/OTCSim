-- 0905 — OTC: every account IS a team, numbered automatically. Fork-only (docs/otc.md).
--
-- Owner, 2026-12-19: "o nome de usuário é o nome da equipe e, na criação da conta, é designado
-- um número de 5 dígitos (00001 … 99999), na ordem de criação". So:
--
--   profiles.team_number  integer, NOT NULL, UNIQUE, 1..99999. Shown zero-padded ("00001");
--                         stored as a plain integer. Serialized to the client as `teamNumber`.
--
-- ASSIGNMENT is a BEFORE INSERT trigger drawing from a sequence, not a column default, because
-- `ensureProfile` is `insert … on conflict (user_id) do nothing` and runs on every API route:
-- a column default (and the trigger itself) is evaluated BEFORE the conflict check, so a plain
-- `default nextval(…)` would burn a number on every call for an existing account and run the
-- 99,999 space dry in days. The trigger reuses the existing row's number when the account is
-- already there, and only draws from the sequence for an account that genuinely is new. Every
-- insert path (ensureProfile, test harnesses, a future one) is covered by the same rule.
--
-- RACE-SAFE: `nextval` never hands the same value to two transactions, and the UNIQUE
-- constraint is the backstop. A number is NEVER reused: a deleted account's number stays
-- retired (a sequence does not go back). The price of that is that a number can be skipped —
-- two first requests of the SAME brand-new account racing (one loses the conflict) or a
-- rolled-back insert each consume one. Order of creation is always preserved.
--
-- PAST 99999: the sequence has `maxvalue 99999 no cycle`, so the 100,000th account's insert
-- fails with SQLSTATE 2200H; `ensureProfile` turns that into TeamNumbersExhaustedError
-- ("Não há mais números de equipe disponíveis"). Raising the limit is a new migration that
-- alters the sequence's maxvalue and the check below (and a 6-digit display).
--
-- BACKFILL: existing profiles are numbered 1..N by `created_at`, tie-broken on `user_id`.
--
-- `otc_team_accounts` (0901, the hand-typed "I am team N" claim) is no longer read or written
-- (server/otc.ts now takes the team from here). It is KEPT, not dropped: the numbers people typed
-- are real FTC numbers and cost nothing to keep; tournament documents already copy number + name
-- into each registration, so old tournaments keep the numbers they were played with.

create sequence if not exists profiles_team_number_seq as integer minvalue 1 maxvalue 99999 no cycle;

alter table profiles add column if not exists team_number integer;

-- backfill in creation order (continues after any number already present, so a re-run is a no-op)
with base as (select coalesce(max(team_number), 0) as n0 from profiles),
ordered as (
  select user_id, row_number() over (order by created_at, user_id) as rn
    from profiles
   where team_number is null
)
update profiles p
   set team_number = (select n0 from base) + o.rn
  from ordered o
 where p.user_id = o.user_id;

-- the next new account continues after the backfill
select setval(
  'profiles_team_number_seq',
  coalesce((select max(team_number) from profiles), 1),
  (select max(team_number) from profiles) is not null
);

alter sequence profiles_team_number_seq owned by profiles.team_number;

create or replace function profiles_assign_team_number() returns trigger
language plpgsql as $$
begin
  if new.team_number is null then
    -- an account that already exists keeps its number (ensureProfile's insert … on conflict)
    select p.team_number into new.team_number from profiles p where p.user_id = new.user_id;
    if new.team_number is null then
      new.team_number := nextval('profiles_team_number_seq');
    end if;
  end if;
  return new;
end
$$;

drop trigger if exists profiles_team_number on profiles;
create trigger profiles_team_number
  before insert on profiles
  for each row execute function profiles_assign_team_number();

alter table profiles alter column team_number set not null;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_team_number_key') then
    alter table profiles add constraint profiles_team_number_key unique (team_number);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'profiles_team_number_range') then
    alter table profiles add constraint profiles_team_number_range check (team_number between 1 and 99999);
  end if;
end
$$;
