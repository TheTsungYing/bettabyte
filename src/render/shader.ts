/** Replaces the first `search` in a built-in shader; throws so a three upgrade cannot silently break it. */
export function replaceOnce(source: string, search: string, replacement: string): string {
  const index = source.indexOf(search);
  if (index < 0) throw new Error(`BettaByte: shader chunk ${search} not found; did three change?`);
  return source.slice(0, index) + replacement + source.slice(index + search.length);
}
