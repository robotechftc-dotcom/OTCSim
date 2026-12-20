-- 0906 — OTC: a TEAM LOGO per account (the team's "profile picture"), shown in matches.
--
-- Owner, 2026-12-20: "quero que possa ser selecionada uma logo para a equipe (foto de perfil),
-- exportada do usuário, que será exibida nas partidas". Every account IS a team (0905), so the
-- logo lives on `profiles`.
--
--   profiles.logo       bytea, the image as uploaded AFTER the client cut it to a small square
--                       (`src/ui/TeamLogo.tsx`: 128×128 WebP/PNG). Capped at 64 KiB here; the
--                       route (`POST /api/user/logo`) refuses anything over 48 KiB first.
--   profiles.logo_type  its MIME type — only image/png, image/jpeg, image/webp are written.
--   profiles.logo_at    when it was set. The cache-busting VERSION of `GET /api/logo/<id>`:
--                       the bytes are served `immutable`, so a new upload needs a new URL.
--
-- The column is NEVER read by `getProfile` (it rides every room join); that reads only
-- `logo_at`. The bytes are read by the one route that serves them. Deleting the account deletes
-- the row, and the logo with it.

alter table profiles add column if not exists logo bytea;
alter table profiles add column if not exists logo_type text;
alter table profiles add column if not exists logo_at timestamptz;

alter table profiles drop constraint if exists profiles_logo_shape;
alter table profiles add constraint profiles_logo_shape check (
  (logo is null and logo_type is null and logo_at is null)
  or (
    logo is not null and logo_at is not null
    and octet_length(logo) between 1 and 65536
    and logo_type in ('image/png', 'image/jpeg', 'image/webp')
  )
);
