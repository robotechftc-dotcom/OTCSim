-- 0909 — OTC: the RULES DOCUMENT (regulamento) offered for download on the home page, under the
-- presentation video. Fork-only (docs/otc.md, server/homeVideo.ts).
--
-- Same shape and the same rules as `home_video` (0907): ONE row (id = 1) of metadata, the bytes
-- on the game server's disk in `MEDIA_DIR`, `file` unique per upload so it doubles as the ETag
-- and the cache-busting version. No row = no download button.
--
-- Purely ADDITIVE.

create table if not exists home_rules (
  id          smallint    primary key default 1 check (id = 1),
  file        text        not null,
  orig_name   text,
  mime        text        not null,
  size_bytes  bigint      not null,
  uploaded_by text,
  updated_at  timestamptz not null default now()
);
