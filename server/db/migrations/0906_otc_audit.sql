-- 0906 — OTC: the TOURNAMENT AUDIT TRAIL. Fork-only (docs/otc.md).
--
-- A tournament is one JSON document that every operation overwrites (0900), so "who approved
-- this team", "who changed this score, and from what" had no answer once the write landed. This
-- table gets ONE ROW PER CHANGE, inserted in the SAME transaction as the change (server/otc.ts):
-- an operation without its row, or a row without its operation, cannot exist.
--
-- APPEND-ONLY by convention: the server never updates or deletes a row, with one exception,
-- which is account deletion replacing a deleted person's id (server/db/repo.ts).
--
-- NO FOREIGN KEYS, like `admin_audit` (0041) and for its reason: deleting a tournament or an
-- account must not erase the record of what was done. `detail` holds scores, team numbers and
-- account ids, written by the server, never a person's name or a rejection's text.
--
-- Purely ADDITIVE.

create table if not exists otc_audit (
  id            bigserial   primary key,
  -- null for a change that belongs to no tournament (the operator roster, the reveal date)
  tournament_id text,
  -- the account that did it, or 'sala' when a match room filed its own result
  actor_id      text        not null,
  -- the power it was done with: 'robotech' | 'operadora' | 'arbitro' | 'equipe' | 'sala'
  actor_role    text        not null,
  -- the operation's name in server/otc.ts ('approve', 'confirm', …)
  op            text        not null,
  -- what it was done to: a match id, an account id, a team number, a season
  target        text,
  -- { before, after } or whatever the operation has to say
  detail        jsonb       not null default '{}'::jsonb,
  at            timestamptz not null default now()
);

create index if not exists otc_audit_tournament_idx on otc_audit (tournament_id, id desc);
create index if not exists otc_audit_actor_idx on otc_audit (actor_id, id desc);
