export interface Searchable {
  label: string;
  detail?: string;
}

/** Items containing every word of the query; matches in the label come first. */
export function rank<T extends Searchable>(items: T[], query: string, limit = 60): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return items.slice(0, limit);
  return items
    .map((item) => {
      const label = item.label.toLowerCase();
      const all = `${label} ${item.detail?.toLowerCase() ?? ''}`;
      if (!words.every((w) => all.includes(w))) return { item, score: 0 };
      const w = words[0]!;
      const score =
        label === query.trim().toLowerCase()
          ? 4
          : label.startsWith(w)
            ? 3
            : label.includes(w)
              ? 2
              : 1;
      return { item, score };
    })
    .filter((x) => x.score)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.item);
}
