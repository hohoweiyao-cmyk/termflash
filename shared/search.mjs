export const clean = (value) =>
  value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();

export function searchTerms(terms, q = "", cat = "") {
  const key = clean(q).slice(0, 120);
  return terms
    .map((t) => {
      const values = [t.name, t.chinese_name, t.full_name, ...t.aliases].map(
        clean,
      );
      return {
        t,
        rank: !key
          ? 0
          : values.includes(key)
            ? 3
            : values.some((v) => v.startsWith(key))
              ? 2
              : values.some((v) => v.includes(key))
                ? 1
                : 0,
      };
    })
    .filter((x) => (!key || x.rank > 0) && (!cat || x.t.category === cat))
    .sort((a, b) => b.rank - a.rank)
    .map((x) => x.t);
}
