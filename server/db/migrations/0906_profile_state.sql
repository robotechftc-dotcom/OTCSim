-- 0906 — OTC: the PLAYER'S STATE (UF). Fork-only (docs/otc.md).
--
-- Every account picks its state (a UF like 'SE', validated by `cleanUf` in
-- src/net/otcPanel.ts) right after the first login, before reaching the home page. Null =
-- not chosen yet (the client gate asks). Once set, the player cannot change it alone: a
-- change goes through a request to the admin (see the migration that adds those requests).
-- Regionals then admit only teams whose account state matches the regional's state.
--
-- Shared base for two parallel pieces of work (the login/state gate and the admin's
-- state assignment for operators and regionals) — both read this one column.
--
-- Purely ADDITIVE.

alter table profiles add column if not exists state text;
