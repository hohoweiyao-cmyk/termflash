import seed from "../dictionary/seed.json" with { type: "json" };
import { clean, contentSchema } from "./schema.mjs";

export const seedTerms = seed.entries.map(({ slug, ...entry }) => ({
  ...contentSchema.parse(entry),
  slug,
  id: slug,
  seed: true,
  review_status: "reviewed",
}));

export function withSeed(published) {
  const key = (t) => `${clean(t.name)}\0${clean(t.sense)}`;
  const known = new Set(published.map(key));
  return [...published, ...seedTerms.filter((t) => !known.has(key(t)))];
}
