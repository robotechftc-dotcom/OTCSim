-- 0904 — OTC: STATE OPERATORS and their ANNOUNCEMENTS. Fork-only (docs/otc.md).
--
-- A roster operator (0902) now carries the state she runs (`state`, a UF like 'SE'; null =
-- none set yet). An operator on the roster gets the state panel (`/torneio/painel`) over the
-- tournaments she operates; the state is what the panel is titled by.
--
-- `otc_announcements` is the panel's "Comunicados" history. Delivery itself goes through the
-- player inbox (0057, kind 'otc.announce'), one row per team account; this table is the one
-- row the AUTHOR sees ("sent to 12 teams"). The tournament is kept by id AND by name, because a
-- deleted tournament must not take its announcements' history with it (no foreign key there).
-- The author cascades with the profile like every per-account table, with its own index
-- (dbtest: every foreign key has a leading index).
--
-- Purely ADDITIVE.

alter table otc_operator_roster add column if not exists state text;

create table if not exists otc_announcements (
  id              bigserial   primary key,
  author_id       text        not null references profiles(user_id) on delete cascade,
  tournament_id   text,
  tournament_name text,
  message         text        not null,
  recipients      integer     not null default 0,
  created_at      timestamptz not null default now()
);

create index if not exists otc_announcements_author_idx on otc_announcements (author_id, created_at desc);
