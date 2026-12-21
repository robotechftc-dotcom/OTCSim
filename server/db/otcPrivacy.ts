/**
 * OTC tournaments and a DELETED ACCOUNT. Fork-only (docs/otc.md).
 *
 * A tournament is a JSON document (0900), so no foreign key reaches the people inside it. This is
 * the pure half of the cleanup `deleteAccount` runs: take the PERSON out and leave the RESULT.
 * Scores, team numbers, the bracket and the standings stay exactly as they were, because they are
 * other teams' official results too; what goes is the account id, the names, and the free text
 * written about the account.
 */
import type { OtcTournament } from '../../src/net/otcTournament';

export const OTC_ERASED = 'Conta apagada';
/** what replaces the account id: unique per deletion, so two deleted teams never look like one */
export const OTC_ERASED_ID = 'apagada-';
export const isErasedId = (userId: string): boolean => userId.startsWith(OTC_ERASED_ID);

export interface OtcErase {
  userId: string;
  /** the names the account is known by (display name, username), as results print them */
  names: string[];
  /** `OTC_ERASED_ID` + something random */
  placeholder: string;
  /** the account confirmed results here (its staff role may have been taken away since) */
  confirmed?: boolean;
}

/** take one account out of a tournament document. Returns whether anything changed. */
export function eraseAccount(t: OtcTournament, e: OtcErase): boolean {
  const before = JSON.stringify(t);
  const mine = (x: { userId: string }): boolean => x.userId === e.userId;
  const known = new Set(e.names.filter(Boolean).flatMap((n) => [n, n.slice(0, 40), `@${n}`]));

  const staff = !!e.confirmed || (t.operators ?? []).some(mine) || (t.referees ?? []).some(mine);
  t.operators = (t.operators ?? []).filter((p) => !mine(p));
  t.referees = (t.referees ?? []).filter((p) => !mine(p));

  const number = (t.teams ?? []).find(mine)?.number ?? null;
  if (t.status === 'setup') {
    // nothing was played: the entry simply leaves, as if the team had withdrawn
    t.registrations = (t.registrations ?? []).filter((r) => !mine(r));
    t.teams = (t.teams ?? []).filter((x) => !mine(x));
  } else {
    for (const r of t.registrations ?? []) {
      if (!mine(r)) continue;
      r.name = `Equipe ${r.number}`;
      delete r.reason;
      r.userId = e.placeholder;
    }
    for (const x of [...(t.teams ?? []), ...(t.final?.standings ?? [])]) {
      if (!mine(x)) continue;
      x.name = `Equipe ${x.number}`;
      x.userId = e.placeholder;
    }
  }

  for (const m of t.matches ?? []) {
    const r = m.result;
    if (!r) continue;
    if (staff && r.confirmedBy && known.has(r.confirmedBy)) r.confirmedBy = OTC_ERASED;
    const side = number === null ? null : m.red.includes(number) ? 'red' : m.blue.includes(number) ? 'blue' : null;
    if (!side || !r.players) continue;
    // the result keeps display names only. When none matches (renamed since), every name on that
    // side goes: losing a partner's name costs less than keeping a deleted person's
    const here = r.players.filter((p) => p.side === side);
    const hit = here.filter((p) => known.has(p.name));
    const absent = r.noShow.includes(number!);
    for (const p of hit.length ? hit : absent ? [] : here) p.name = OTC_ERASED;
  }
  return JSON.stringify(t) !== before;
}

/** what one tournament says about an account, for its data export (nobody else's data) */
export function tournamentExportOf(t: OtcTournament, userId: string): Record<string, unknown> {
  const mine = (x: { userId: string }): boolean => x.userId === userId;
  const reg = (t.registrations ?? []).find(mine);
  const team = (t.teams ?? []).find(mine);
  const place = t.final?.standings.find(mine);
  return {
    id: t.id,
    name: t.name,
    season: t.season,
    official: t.official === true,
    status: t.status,
    operator: (t.operators ?? []).some(mine),
    referee: (t.referees ?? []).some(mine),
    registration: reg
      ? { number: reg.number, name: reg.name, status: reg.status, reason: reg.reason ?? null, at: reg.at }
      : null,
    team: team ? { number: team.number, name: team.name } : null,
    finalRank: place?.rank ?? null,
  };
}
