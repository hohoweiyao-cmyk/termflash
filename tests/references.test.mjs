import test from "node:test";
import assert from "node:assert/strict";
import { createReferenceService } from "../server/references.mjs";
import { createApp } from "../server/app.mjs";
import { Store } from "../server/store.mjs";
import { postData, content } from "./fixtures.mjs";
const json = (value) => new Response(JSON.stringify(value));
const found = {
  query: {
    search: [
      {
        pageid: 42,
        title: "Token",
        snippet: '<span class="searchmatch">Token</span> &amp; text',
      },
    ],
  },
};
const page = (extra = {}) => ({
  pageid: 42,
  title: "Token",
  extract: "A unit of text processed by a language model.",
  revisions: [{ revid: 99, timestamp: "2026-09-20T01:00:00Z" }],
  ...extra,
});

test("search deduplicates in-flight requests, caches and limits upstream concurrency", async () => {
  let calls = 0,
    active = 0,
    maximum = 0;
  const service = createReferenceService({
    fetchImpl: async (url, options) => {
      const parsed = new URL(url);
      assert.ok(
        [
          "zh.wikipedia.org",
          "en.wikipedia.org",
          "zh.wiktionary.org",
          "en.wiktionary.org",
        ].includes(parsed.hostname),
      );
      assert.equal(parsed.searchParams.get("srsearch"), "Token & API");
      assert.equal(parsed.searchParams.get("srlimit"), "3");
      assert.equal(options.redirect, "error");
      calls++;
      active++;
      maximum = Math.max(maximum, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      return json(found);
    },
  });
  const [a, b] = await Promise.all([
    service.search({ query: "Token & API" }),
    service.search({ query: "Token & API" }),
  ]);
  assert.deepEqual(a, b);
  assert.equal(calls, 4);
  assert.equal(maximum, 3);
  assert.equal(a.groups[0].items[0].snippet, "Token & text");
  await service.search({ query: "Token & API" });
  assert.equal(calls, 4);
});

test("partial failure differs from empty results and Retry-After suppresses upstream requests", async () => {
  let now = Date.parse("2026-09-29T00:00:00Z"),
    zhCalls = 0;
  const service = createReferenceService({
    now: () => now,
    fetchImpl: async (url) => {
      if (new URL(url).hostname === "zh.wikipedia.org") {
        zhCalls++;
        return new Response("", {
          status: 429,
          headers: { "Retry-After": "60" },
        });
      }
      return json({ query: { search: [] } });
    },
  });
  const result = await service.search({ query: "A", scope: "wikipedia" });
  assert.match(result.groups[0].error, /限流/);
  assert.equal(result.groups[1].error, undefined);
  assert.deepEqual(result.groups[1].items, []);
  await service.search({ query: "B", scope: "wikipedia" });
  assert.equal(zhCalls, 1);
  now += 61000;
  await service.search({ query: "C", scope: "wikipedia" });
  assert.equal(zhCalls, 2);
});

test("dictionary soft redirects preserve resolved page and immutable revision", async () => {
  const urls = [];
  const service = createReferenceService({
    fetchImpl: async (url) => {
      urls.push(new URL(url));
      return json({
        query: {
          pages: [
            urls.length === 1
              ? page({
                  title: "机场",
                  revisions: [
                    {
                      revid: 98,
                      slots: { main: { content: "{{zh-see|機場}}" } },
                    },
                  ],
                })
              : page({
                  pageid: 43,
                  title: "機場",
                  extract:
                    "機場\n\nInternet slang describing a proxy service provider, also known as 机场.",
                }),
          ],
        },
      });
    },
  });
  const d = await service.detail({
    site: "zh_wiktionary",
    page_id: 42,
    query: "机场",
  });
  assert.equal(urls[1].searchParams.get("titles"), "機場");
  assert.equal(urls[1].searchParams.has("pageids"), false);
  assert.equal(urls[0].searchParams.get("explaintext"), "1");
  assert.equal(d.page_id, 43);
  assert.equal(d.title, "機場");
  assert.equal(
    d.revision_url,
    "https://zh.wiktionary.org/w/index.php?oldid=99",
  );
  assert.equal(d.passages.length, 1);
  assert.equal(d.empty, false);
  await service.detail({ site: "zh_wiktionary", page_id: 42, query: "proxy" });
  assert.equal(urls.length, 2);
});

test("disambiguation, unavailable text and missing pages are not asserted as definitions", async () => {
  const service = createReferenceService({
    fetchImpl: async (url) => {
      const id = new URL(url).searchParams.get("pageids");
      return json({
        query: {
          pages: [
            id === "1"
              ? page({ pageprops: { disambiguation: "" } })
              : id === "2"
                ? page({ extract: "" })
                : { missing: true },
          ],
        },
      });
    },
  });
  assert.equal(
    (await service.detail({ site: "en_wikipedia", page_id: 1 })).disambiguation,
    true,
  );
  assert.equal(
    (await service.detail({ site: "en_wikipedia", page_id: 2 })).empty,
    true,
  );
  await assert.rejects(
    service.detail({ site: "en_wikipedia", page_id: 3 }),
    /移除/,
  );
  await assert.rejects(
    service.detail({ site: "https://evil.example", page_id: 1 }),
    /不支持/,
  );
});

test("reference routes require auth/CSRF, reject arbitrary hosts, preserve provenance and block unchecked publication", async (t) => {
  let upstream = 0;
  const store = new Store(":memory:");
  const app = createApp(store, {
    password: "test-password-strong",
    origin: "http://test.local",
    secure: false,
    demo: false,
    clientDir: "/nonexistent",
    referenceFetch: async () => {
      upstream++;
      return json(found);
    },
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(async () => {
    await new Promise((r) => server.close(r));
    store.close();
  });
  const base = `http://127.0.0.1:${server.address().port}/api`;
  let cookie = "",
    csrf = "";
  const call = (path, body, extra = {}, method = "POST") =>
    fetch(base + path, {
      method,
      headers: {
        "Content-Type": "application/json",
        Cookie: cookie,
        "X-CSRF-Token": csrf,
        ...extra,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  assert.equal(
    (await call("/admin/reference-search", { query: "Token" })).status,
    401,
  );
  const login = await call("/login", { password: "test-password-strong" });
  cookie = login.headers.get("set-cookie").split(";")[0];
  csrf = (await login.json()).csrf;
  assert.equal(
    (
      await call(
        "/admin/reference-search",
        { query: "Token" },
        { "X-CSRF-Token": "bad" },
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await call("/admin/reference-detail", {
        site: "https://evil.example",
        page_id: 1,
      })
    ).status,
    400,
  );
  assert.equal(upstream, 0);
  assert.equal(
    (
      await call("/admin/reference-search", {
        query: "Token",
        scope: "wikipedia",
      })
    ).status,
    200,
  );
  assert.equal(upstream, 2);
  assert.equal(store.drafts().length, 0);
  assert.equal(store.candidates().length, 0);
  store.importPosts({ posts: [postData()] });
  const term = store.ensureTerm(store.candidates()[0].id);
  const provenance = {
    site: "en_wikipedia",
    page_id: 42,
    revision_id: 99,
    fetched_at: "2026-09-29T00:00:00Z",
    article_url: "https://en.wikipedia.org/wiki/Token",
    license_url: "https://creativecommons.org/licenses/by-sa/4.0/",
  };
  const draft = store.saveDraft(term.id, content);
  const data = {
    ...content,
    references: [
      {
        title: "Wikipedia · Token",
        url: "https://en.wikipedia.org/w/index.php?oldid=99",
        checked: false,
        provenance,
      },
    ],
  };
  assert.equal(
    (await call("/admin/drafts/" + draft, { data, revision: 1 }, {}, "PUT"))
      .status,
    200,
  );
  const saved = store.drafts()[0];
  assert.deepEqual(saved.data.references[0].provenance, provenance);
  assert.equal(saved.data.references[0].checked, false);
  assert.equal(
    (
      await call("/admin/drafts/" + draft + "/publish", {
        revision: 2,
        review_confirmed: true,
      })
    ).status,
    400,
  );
  assert.equal(
    store.get("SELECT published_version FROM terms WHERE id=?", term.id)
      .published_version,
    0,
  );
});
