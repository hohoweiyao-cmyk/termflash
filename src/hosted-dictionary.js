import seed from "../dictionary/seed.json";
import { clean, searchTerms } from "../shared/search.mjs";

const terms = seed.entries.map((item) => ({
  aliases: [],
  related_slugs: [],
  ...item,
  id: item.slug,
  seed: true,
  review_status: "reviewed",
}));
const categories = [...new Set(terms.map((term) => term.category))];
const termCount = new Set(terms.map((term) => clean(term.name))).size;

export function readDictionary(path, options) {
  if (path === "/search") {
    const { q, category, limit, offset } = JSON.parse(options.body);
    const matches = searchTerms(terms, q, category);
    return {
      items: matches.slice(offset, offset + limit),
      categories,
      total: terms.length,
      term_count: termCount,
      matched: matches.length,
      demo: false,
      ai_available: false,
    };
  }
  if (path.startsWith("/terms/")) {
    const slug = decodeURIComponent(path.slice(7));
    const item = terms.find((term) => term.slug === slug);
    if (item) {
      return {
        item,
        related: terms.filter((term) => item.related_slugs.includes(term.slug)),
        demo: false,
      };
    }
    throw new Error("没有找到这个词目");
  }
  throw new Error("此操作需要自建的词闪服务");
}
