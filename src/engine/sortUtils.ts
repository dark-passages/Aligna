export function compareAlpha(
  a: string | undefined | null,
  b: string | undefined | null
): number {
  return (a || '').localeCompare(b || '', undefined, {
    sensitivity: 'base',
    numeric: true,
  });
}

export function sortByAlpha<T>(
  items: readonly T[],
  getKey: (item: T) => string
): T[] {
  return [...items].sort((a, b) => compareAlpha(getKey(a), getKey(b)));
}
