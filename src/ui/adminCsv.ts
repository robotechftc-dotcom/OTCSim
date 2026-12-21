/**
 * ONE CSV CELL for the admin console's exports. A leaf module so the check can import it.
 *
 * Quoted, with its own quotes doubled, unconditionally. A TEXT cell that starts with `=`, `+`,
 * `-`, `@`, a tab or a line break gets a leading apostrophe: display names are typed by players,
 * and a spreadsheet would run one that looks like a formula on the moderator's machine. Real
 * numbers are left alone, so a negative one stays a number.
 */
export function csvCell(v: string | number | null | undefined): string {
  let s = String(v ?? '');
  if (typeof v === 'string' && /^\s*[=+\-@\t\r\n]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}
