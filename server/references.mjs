export const referenceSites = {
  zh_wikipedia: {
    host: "zh.wikipedia.org",
    label: "维基百科 · 中文版",
    kind: "wikipedia",
  },
  en_wikipedia: {
    host: "en.wikipedia.org",
    label: "维基百科 · 英文版",
    kind: "wikipedia",
  },
  zh_wiktionary: {
    host: "zh.wiktionary.org",
    label: "维基词典 · 中文版",
    kind: "wiktionary",
  },
  en_wiktionary: {
    host: "en.wiktionary.org",
    label: "维基词典 · 英文版",
    kind: "wiktionary",
  },
};
const licenseURL = "https://creativecommons.org/licenses/by-sa/4.0/";
const plain = (s = "") =>
  String(s)
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (_, e) => {
      if (e[0] !== "#")
        return { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " }[
          e.toLowerCase()
        ];
      const n =
        e[1].toLowerCase() === "x"
          ? parseInt(e.slice(2), 16)
          : Number(e.slice(1));
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
    })
    .trim();
const articleURL = (host, title) =>
  `https://${host}/wiki/${encodeURIComponent(title.replaceAll(" ", "_"))}`;

export function createReferenceService({
  fetchImpl = fetch,
  userAgent = "TermClear/0.1 (http://127.0.0.1:5197/)",
  now = Date.now,
} = {}) {
  const cache = new Map(),
    inflight = new Map(),
    cooldown = new Map(),
    waiting = [];
  let active = 0;
  async function limited(task) {
    if (active >= 3) {
      if (waiting.length >= 24) throw new Error("资料请求较多，请稍后再试");
      await new Promise((resolve) => waiting.push(resolve));
    } else active++;
    try {
      return await task();
    } finally {
      if (waiting.length) waiting.shift()();
      else active--;
    }
  }
  async function request(site, params) {
    const spec = referenceSites[site];
    if (!spec) throw new Error("资料来源不支持");
    const url =
      `https://${spec.host}/w/api.php?` +
      new URLSearchParams({
        action: "query",
        format: "json",
        formatversion: "2",
        ...params,
      });
    const saved = cache.get(url);
    if (saved && saved.expires > now()) return saved.value;
    if (inflight.has(url)) return inflight.get(url);
    const promise = limited(async () => {
      if ((cooldown.get(site) || 0) > now())
        throw new Error("来源暂时限流，请稍后重试");
      const response = await fetchImpl(url, {
        headers: { "User-Agent": userAgent },
        signal: AbortSignal.timeout(10000),
        redirect: "error",
      });
      if ([429, 503].includes(response.status)) {
        const value = response.headers.get("retry-after");
        const delay = /^\d+$/.test(value || "")
          ? Number(value) * 1000
          : Date.parse(value || "") - now();
        cooldown.set(
          site,
          now() + Math.max(5000, Number.isFinite(delay) ? delay : 30000),
        );
        throw new Error("来源暂时限流，请稍后重试");
      }
      if (!response.ok) throw new Error("该来源暂不可用，请稍后重试");
      const chunks = [];
      let bytes = 0;
      for await (const chunk of response.body) {
        bytes += chunk.length;
        if (bytes > 2_000_000) throw new Error("资料正文过长，请打开原文查看");
        chunks.push(chunk);
      }
      const data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (data.error) throw new Error("资料接口暂不可用，请稍后重试");
      const value = { data, fetched_at: new Date(now()).toISOString() };
      if (cache.size >= 100) cache.delete(cache.keys().next().value);
      cache.set(url, { value, expires: now() + 3600000 });
      return value;
    })
      .catch((e) => {
        if (["TimeoutError", "AbortError"].includes(e.name))
          throw new Error("资料请求超时，请重试或打开原文");
        throw e;
      })
      .finally(() => inflight.delete(url));
    inflight.set(url, promise);
    return promise;
  }
  return {
    async search({ query, scope = "all" }) {
      const sites = Object.entries(referenceSites).filter(
        ([, s]) => scope === "all" || s.kind === scope,
      );
      const groups = await Promise.all(
        sites.map(async ([site, spec]) => {
          try {
            const { data, fetched_at } = await request(site, {
              list: "search",
              srsearch: query,
              srnamespace: "0",
              srlimit: "3",
              srprop: "snippet",
            });
            return {
              site,
              label: spec.label,
              fetched_at,
              items: (data.query?.search || []).map((p) => ({
                site,
                page_id: p.pageid,
                title: p.title,
                url: articleURL(spec.host, p.title),
                snippet: plain(p.snippet).slice(0, 650),
              })),
            };
          } catch (e) {
            return {
              site,
              label: spec.label,
              items: [],
              error: /限流|超时|过长|较多/.test(e.message)
                ? e.message
                : "该来源暂不可用，请稍后重试",
            };
          }
        }),
      );
      return { query, groups };
    },
    async detail({ site, page_id, query = "" }) {
      const spec = referenceSites[site];
      const params = {
        pageids: String(page_id),
        redirects: "1",
        prop: "extracts|info|pageprops|revisions",
        explaintext: "1",
        exsectionformat: "plain",
        rvprop:
          spec?.kind === "wiktionary"
            ? "ids|timestamp|content"
            : "ids|timestamp",
        rvslots: "main",
        ppprop: "disambiguation",
      };
      let response = await request(site, params);
      let page = response.data.query?.pages?.[0];
      // Chinese dictionary entries often use a template rather than an HTTP/MediaWiki redirect.
      const wikiText = page?.revisions?.[0]?.slots?.main?.content || "";
      const target =
        spec.kind === "wiktionary" &&
        wikiText.match(/\{\{zh-see\|([^|}\n]{1,100})/i)?.[1];
      if (target) {
        const { pageids, ...rest } = params;
        response = await request(site, { ...rest, titles: target.trim() });
        page = response.data.query?.pages?.[0];
      }
      if (!page || page.missing || !page.revisions?.[0]?.revid)
        throw new Error("词条已移除或无法读取，请打开原文核对");
      const text = String(page.extract || "").trim();
      const paragraphs = text
        .split(/\n\s*\n/)
        .map((p) => p.trim())
        .filter((p) => p.length > 35);
      const keys = query
        .toLowerCase()
        .split(/[\s,，;；]+/)
        .filter((p) => p.length >= 2)
        .slice(0, 8);
      const passages = paragraphs
        .filter((p) => keys.some((key) => p.toLowerCase().includes(key)))
        .slice(0, 3)
        .map((p) => p.slice(0, 1000));
      const revision = page.revisions[0];
      return {
        site,
        label: spec.label,
        page_id: page.pageid,
        title: page.title,
        url: articleURL(spec.host, page.title),
        revision_url: `https://${spec.host}/w/index.php?oldid=${revision.revid}`,
        revision_id: revision.revid,
        revised_at: revision.timestamp,
        fetched_at: response.fetched_at,
        lead: text.slice(0, 1600),
        passages,
        disambiguation: Object.hasOwn(page.pageprops || {}, "disambiguation"),
        license_url: licenseURL,
        empty: !text,
      };
    },
  };
}
