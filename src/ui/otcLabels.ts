/** OTC: the words the tournament pages and the state panel share. Fork-only. */
import type { OtcKind, OtcStatus } from '../net/otcTournament';

export const STATUS_LABEL: Record<OtcStatus, string> = {
  setup: 'Inscrições',
  quals: 'Classificatórias',
  selection: 'Seleção de alianças',
  playoffs: 'Eliminatórias',
  done: 'Encerrado',
};


/** "Regional oficial", "Regional amistoso", "Nacional oficial" (a document without `official` is a friendly) */
export const kindLabel = (t: { kind: OtcKind; official?: boolean }): string =>
  `${t.kind === 'nacional' ? 'Nacional' : 'Regional'} ${t.official ? 'oficial' : 'amistoso'}`;

export const dateTime = (iso: string): string =>
  new Date(iso).toLocaleString('pt-BR', { dateStyle: 'long', timeStyle: 'short' });
