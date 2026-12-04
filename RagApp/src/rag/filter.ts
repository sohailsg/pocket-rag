import type {SearchFilter} from './search';

export type DateRange = 'any' | '24h' | '7d' | '30d';
export const DATE_RANGES: DateRange[] = ['any', '24h', '7d', '30d'];
const MS: Record<Exclude<DateRange, 'any'>, number> = {'24h': 86400000, '7d': 7 * 86400000, '30d': 30 * 86400000};

/** Turn the UI selection (files + "imported within") into a search filter; undefined means no filtering. */
export function buildFilter(files: string[], range: DateRange, now = Date.now()): SearchFilter | undefined {
  const f: SearchFilter = {};
  if (files.length) {
    f.fileNames = files;
  }
  if (range !== 'any') {
    f.importedAfter = now - MS[range];
  }
  return Object.keys(f).length ? f : undefined;
}
