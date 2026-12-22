-- 0907 — a display name must never be an E-MAIL ADDRESS. Fork-only.
--
-- `profiles.handle` is public (leaderboards, search, rosters). Until server/auth.ts stopped
-- doing it, an account whose token had no name was created with its e-mail as the handle. This
-- replaces ONLY those handles, with the account's public @username or, without one, the same
-- 'Player' a new account gets. The pattern is `containsEmail` in server/auth.ts.
--
-- Nothing is lost: the address itself lives with the auth provider. Idempotent.

update profiles
   set handle = coalesce(username, 'Player'), updated_at = now()
 where handle ~ '[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+';
