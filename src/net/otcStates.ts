/**
 * OTC — REGIONALS BY STATE (owner, 2026-12-20): "o administrador designa estados específicos a
 * operadores e regionais, para que as pessoas participem apenas dos regionais de seus estados".
 * Fork-only (docs/otc.md › Regionais por estado).
 *
 * Pure and DOM-free: the server (`server/otc.ts`) enforces these rules inside the writing
 * transaction, the client words the same refusals before the click, and `scripts/otcsmoke.ts`
 * holds them.
 *
 *   - A REGIONAL (amistoso or oficial) has one state, `OtcTournament.state` (a UF). A regional
 *     written before this existed has none: it stays OPEN TO EVERY STATE and reads "sem estado",
 *     so Robotech can fix it. The NACIONAL never has one: it is open to all.
 *   - A TEAM ACCOUNT has one state, `profiles.state` (0906, chosen at the login gate). It enters
 *     a regional only when the two match; an account with no state enters no stated regional.
 *   - An OPERATOR has a LIST of states (`otc_operator_roster.states`, 0908), set by Robotech.
 *     She can be named only to regionals of one of them. An operator with an empty list (one
 *     registered before this) is not restricted, and the roster shows her as "sem estado".
 */
import { BR_STATES, cleanUf, stateName } from './otcPanel';
import type { OtcKind } from './otcTournament';

/** "Sergipe (SE)"; null for no state */
export const stateLabel = (uf: string | null | undefined): string | null => {
  const n = stateName(uf);
  return n ? `${n} (${uf})` : null;
};

/**
 * A list of UFs from a client: each validated, duplicates out, in BR_STATES order. `null` when
 * any entry is not a UF (the caller refuses the whole request rather than dropping one).
 */
export function cleanUfList(raw: unknown): string[] | null {
  const arr = Array.isArray(raw) ? raw : [];
  const got = new Set<string>();
  for (const x of arr) {
    const uf = cleanUf(x);
    if (!uf) return null;
    got.add(uf);
  }
  return BR_STATES.map((s) => s.uf).filter((uf) => got.has(uf));
}

/** the state a tournament is restricted to: a regional's UF, or null (Nacional, or a regional with none) */
export const tournamentState = (t: { kind: OtcKind; state?: string | null }): string | null =>
  t.kind === 'regional' ? cleanUf(t.state) : null;

/**
 * Why this ACCOUNT cannot enter this tournament on state grounds, or null when it can.
 * `who` words it: the account itself registering ('self'), or a team named by staff.
 */
export function teamStateRefusal(
  t: { kind: OtcKind; state?: string | null },
  accountState: string | null | undefined,
  who: 'self' | { number: number; name: string },
): string | null {
  const need = tournamentState(t);
  if (!need) return null;
  const mine = cleanUf(accountState);
  const where = stateLabel(need);
  if (!mine) {
    return who === 'self'
      ? `Este regional é só para equipes de ${where}, e sua conta ainda não tem estado. Escolha o estado da sua conta para se inscrever.`
      : `A equipe ${who.number} (${who.name}) ainda não escolheu o estado da conta. Este regional é só para equipes de ${where}.`;
  }
  if (mine === need) return null;
  return who === 'self'
    ? `Este regional é só para equipes de ${where}. Sua conta é de ${stateLabel(mine)}: inscreva-se num regional do seu estado.`
    : `A equipe ${who.number} (${who.name}) é de ${stateLabel(mine)}. Este regional é só para equipes de ${where}.`;
}

/**
 * Why this OPERATOR cannot be named to this tournament, or null. `states` is the union of her
 * roster entries; empty = not restricted (registered before states were assigned).
 */
export function operatorStateRefusal(
  t: { kind: OtcKind; state?: string | null },
  op: { name: string; states: readonly string[] },
): string | null {
  const need = tournamentState(t);
  if (!need || op.states.length === 0 || op.states.includes(need)) return null;
  return `${op.name} opera ${op.states.map((s) => stateName(s) ?? s).join(', ')}, e este regional é de ${stateLabel(need)}. Atribua o estado a ela em “Operadoras cadastradas” ou escolha outra operadora.`;
}

/**
 * The tournament list's "Meu estado" filter: the regionals of the account's state, the regionals
 * open to every state, and every Nacional. With no account state there is nothing to filter by.
 */
export const inMyState = (t: { kind: OtcKind; state?: string | null }, myState: string | null | undefined): boolean => {
  const need = tournamentState(t);
  const mine = cleanUf(myState);
  return !mine || !need || need === mine;
};

/** "Alagoas", "Alagoas e Sergipe", "Alagoas, Bahia e Sergipe"; null for none */
export function statesText(states: readonly string[]): string | null {
  const names = states.map((s) => stateName(s) ?? s);
  if (!names.length) return null;
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}`;
}

/** the states a server reported for an operator: `states` (0908), else the single `state` (0904) */
export const statesOf = (x: { state?: string | null; states?: readonly string[] } | null | undefined): string[] =>
  x?.states ? [...x.states] : x?.state ? [x.state] : [];
