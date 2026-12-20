-- 0907 — OTC: STATE CHANGE REQUESTS and the HOME-PAGE VIDEO. Fork-only (docs/otc.md).
--
-- `profiles.state` (0906) is set ONCE by the player, right after the first login. After that
-- the player cannot change it alone: they file a request (the new UF and an optional reason)
-- at the end of the account page, and the admin approves or rejects it from the console.
-- Approving writes `profiles.state` in the same transaction. One PENDING request per account
-- at a time (the partial unique index); decided requests stay as history.
-- The requester cascades with the profile like every per-account table; its foreign key has
-- an index leading with its own column (dbtest: every foreign key has a leading index). The
-- deciding admin is an env id (`ADMIN_USER_IDS`) with no foreign key, like `admin_audit`.
--
-- `home_video` is ONE row (id = 1): the metadata of the video the admin uploaded for the home
-- page. The bytes live on the game server's disk (`MEDIA_DIR`, docs/deploy.md), never in the
-- database; `file` is the name inside that directory, unique per upload, so it doubles as the
-- cache-busting version and the ETag. No row = no video.
--
-- Purely ADDITIVE.

create table if not exists state_change_requests (
  id            bigserial   primary key,
  user_id       text        not null references profiles(user_id) on delete cascade,
  from_state    text,
  to_state      text        not null,
  reason        text,
  status        text        not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at    timestamptz not null default now(),
  decided_at    timestamptz,
  decided_by    text,
  decision_note text
);

create index if not exists state_change_requests_user_idx on state_change_requests (user_id, created_at desc);
create unique index if not exists state_change_requests_one_pending on state_change_requests (user_id) where status = 'pending';
create index if not exists state_change_requests_pending_idx on state_change_requests (created_at) where status = 'pending';

create table if not exists home_video (
  id          smallint    primary key default 1 check (id = 1),
  file        text        not null,
  orig_name   text,
  mime        text        not null,
  size_bytes  bigint      not null,
  uploaded_by text,
  updated_at  timestamptz not null default now()
);
