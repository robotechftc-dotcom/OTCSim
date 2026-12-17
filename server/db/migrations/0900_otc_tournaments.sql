-- 0900 — OTC (Online Tech Challenge) TOURNAMENTS. Fork-only (robotechftc-dotcom/OTCSim);
-- numbered far past upstream DSIM's migrations so a future merge of theirs never collides.
--
-- A tournament is ONE JSON document (`doc`), the shape `OtcTournament` in
-- src/net/otcTournament.ts. Every change is "lock the row, run the pure function, write the
-- document back" (server/otc.ts), so the rules live in one tested module and not in SQL.
--
-- `otc_codes` maps every room code a tournament ever minted to its tournament, so a match
-- that ends in a room finds its event with one indexed read. A code is never reused: the
-- primary key refuses a collision and the generator retries.
--
-- Purely ADDITIVE, like every migration here.

create table if not exists otc_tournaments (
  id         text        primary key,
  doc        jsonb       not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists otc_codes (
  code          text primary key,
  tournament_id text not null references otc_tournaments(id) on delete cascade
);

create index if not exists otc_codes_tournament_idx on otc_codes (tournament_id);
