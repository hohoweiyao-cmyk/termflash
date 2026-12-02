import { publishTerm } from "./fixtures.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { Store } from "../server/store.mjs";
import { createApp } from "../server/app.mjs";
import {
  wantsProductSearch,
  productCacheKey,
  parseProductResponse,
  anthropicUsage,
} from "../server/product-search.mjs";
const source = {
  type: "web_search_result",
  title: "Acme 产品官方文档",
  url: "https://acme.example/product?utm_source=search#features",
};
const answer = {
  meaning: "Acme 开发的任务助手",
  sense: "Acme 任务助手",
  summary: "把待办资料整理为任务清单。",
  full_name: "",
  example: "整理一次搬家的任务。",
  caveat: "",
  uncertain: false,
  features: [
    { text: "从资料中整理待办清单", url: "https://acme.example/product" },
  ],
  update: null,
};
const response = (a = answer) => ({
  model: "deepseek-flash",
  stop_reason: "end_turn",
  usage: {
    input_tokens: 1000,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 200,
    output_tokens: 150,
  },
  content: [
    { type: "web_search_tool_result", content: [source] },
    { type: "text", text: JSON.stringify(a) },
  ],
});
async function setup(t, options = {}) {
  const store = new Store(":memory:");
  const state = { calls: 0, body: null, response: response(), status: 200 };
  const realFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    if (String(url).startsWith("https://api.deepseek.com/")) {
      state.calls++;
      state.body = JSON.parse(opts.body);
      if (state.wait) await state.wait;
      return new Response(JSON.stringify(state.response), {
        status: state.status,
        headers: { "content-type": "application/json" },
      });
    }
    return realFetch(url, opts);
  });
  const server = createApp(store, {
    password: "strong-test-password",
    origin: "http://test.local",
    clientDir: "/none",
    demo: false,
    publicAI: true,
    aiBase: "https://api.deepseek.com",
    aiKey: "fake-test-key",
    aiModel: "deepseek-flash",
    ...options,
  }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(async () => {
    await new Promise((r) => server.close(r));
    store.close();
  });
  const call = async (body) => {
    const r = await fetch(
      "http://127.0.0.1:" + server.address().port + "/api/extension/explain",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
    );
    return { status: r.status, data: await r.json() };
  };
  return { store, state, call };
}
test("release contexts trigger search; ordinary terms and disabled sharing do not", () => {
  assert.equal(wantsProductSearch("CUE", "MindSpore 发布 CUE 产品"), true);
  assert.equal(wantsProductSearch("CUE", "Acme introduces CUE"), true);
  assert.equal(wantsProductSearch("Token", "模型通过 API 使用 Token"), false);
  assert.equal(wantsProductSearch("CUE", ""), false);
  assert.equal(wantsProductSearch("CUE", "", true), true);
  assert.notEqual(
    productCacheKey("CUE", "Acme 发布 CUE"),
    productCacheKey("CUE", "Other 发布 CUE"),
  );
});
test("only actual search-result URLs can support facts; missing sources/truncation/uncertainty fail closed", () => {
  const r = parseProductResponse(
    response({
      ...answer,
      features: [
        ...answer.features,
        { text: "模型编造", url: "https://made-up.example/" },
      ],
      update: { text: "编造更新", url: "javascript:alert(1)" },
    }),
  );
  assert.equal(r.product_details.features.length, 1);
  assert.equal(r.product_details.features[0].url, source.url);
  assert.equal(r.product_details.update, null);
  assert.throws(
    () =>
      parseProductResponse({
        ...response(),
        content: [{ type: "text", text: JSON.stringify(answer) }],
      }),
    /SEARCH_NO_SOURCES/,
  );
  assert.throws(
    () => parseProductResponse({ ...response(), stop_reason: "max_tokens" }),
    /SEARCH_TRUNCATED/,
  );
  const none = parseProductResponse(
    response({
      ...answer,
      features: [{ text: "fake", url: "https://made-up.example/" }],
    }),
  );
  assert.equal(none.answer.uncertain, true);
  assert.equal(none.answer.meaning, "暂无法判断");
  assert.equal(none.product_details.features.length, 0);
  assert.equal(
    parseProductResponse(response({ ...answer, uncertain: true }))
      .product_details.status,
    "unconfirmed",
  );
});
test("Anthropic token categories are summed without guessing missing values", () => {
  assert.deepEqual(
    anthropicUsage({
      input_tokens: 1000,
      cache_creation_input_tokens: 50,
      cache_read_input_tokens: 200,
      output_tokens: 100,
    }),
    {
      prompt_tokens: 1250,
      completion_tokens: 100,
      prompt_cache_hit_tokens: 200,
      prompt_cache_miss_tokens: 1050,
    },
  );
  assert.equal(anthropicUsage({ input_tokens: 100 }).prompt_tokens, undefined);
});
test("only context-free known products are cached; usage remains instrumented", async (t) => {
  const { store, state, call } = await setup(t);
  publishTerm(store, "CUE", { kind: "软件与平台", category: "软件与平台" });
  const input = { term: "CUE", product_lookup: true };
  const first = await call(input);
  assert.equal(first.status, 200);
  assert.equal(first.data.product_details.status, "found");
  assert.equal(state.body.tools[0].max_uses, 1);
  assert.equal(state.body.max_tokens, 1800);
  assert.equal(state.body.thinking.type, "disabled");
  const second = await call(input);
  assert.equal(second.data.product_details.cached, true);
  assert.equal(state.calls, 1);
  assert.equal(store.get("SELECT requests FROM extension_usage").requests, 1);
  const m = store.get("SELECT * FROM ai_calls");
  assert.equal(m.operation, "product_lookup");
  assert.equal(m.prompt_tokens, 1200);
  assert.equal(m.cost_1e8, null);
  assert.equal(m.cost_status, "search_billing_unconfirmed");
  const details = await call({ ...input, context: "用户主动附带的虚构语境" });
  assert.equal(details.data.product_details.cached, undefined);
  assert.equal(state.calls, 2);
  assert.equal(store.all("SELECT * FROM product_briefs").length, 1);
  store.run("UPDATE product_briefs SET expires_at=0");
  await call(input);
  assert.equal(state.calls, 3);
});
test("known definitions survive unavailable product search; failure cache skips repeat calls", async (t) => {
  const { store, state, call } = await setup(t);
  const known = publishTerm(store, "CUE");
  state.status = 503;
  const input = { term: "CUE", product_lookup: true };
  const r = await call(input);
  assert.equal(r.data.product_details.status, "unavailable");
  assert.equal(r.data.items[0].id, known.id);
  await call(input);
  assert.equal(state.calls, 1);
  assert.equal(store.all("SELECT * FROM ai_calls")[0].status, "failed");
});
test("unknown identity is not published; provider without real search results is not treated as searched", async (t) => {
  const { store, state, call } = await setup(t);
  state.response = response({ ...answer, uncertain: true });
  const a = await call({ term: "CUE", context: "Unknown 发布 CUE" });
  assert.equal(a.data.mode, "ai");
  assert.equal(a.data.product_details.status, "unconfirmed");
  assert.equal(store.aiEntries().length, 0);
  state.response = {
    ...response(),
    content: [{ type: "text", text: JSON.stringify(answer) }],
  };
  const b = await call({ term: "Other", product_lookup: true });
  assert.equal(b.data.product_details.status, "unavailable");
  assert.equal(store.aiEntries().length, 0);
});
test("search shares daily budget and concurrent requests, and private context is not required", async (t) => {
  const { store, state, call } = await setup(t, { publicAIDailyLimit: 1 });
  let release;
  state.wait = new Promise((r) => (release = r));
  const a = call({ term: "CUE", product_lookup: true });
  while (!state.calls) await new Promise((r) => setTimeout(r, 5));
  const b = call({ term: "CUE", product_lookup: true });
  await new Promise((r) => setTimeout(r, 20));
  release();
  const results = await Promise.all([a, b]);
  assert.equal(results[0].status, 200);
  assert.equal(results[1].status, 200);
  assert.equal(state.calls, 1);
  assert.equal(JSON.parse(state.body.messages[0].content).context, "");
  const c = await call({ term: "Another", product_lookup: true });
  assert.equal(c.status, 429);
  assert.equal(state.calls, 1);
});

test("release chatter does not search known concepts; quota exhaustion still returns an existing definition", async (t) => {
  const { store, state, call } = await setup(t, { publicAIDailyLimit: 1 });
  publishTerm(store, "Token");
  publishTerm(store, "CUE", { kind: "软件与平台", category: "软件与平台" });
  await call({ term: "Token", context: "新产品发布了，用 Token 计费" });
  assert.equal(state.calls, 0);
  await call({ term: "CUE", product_lookup: true });
  assert.equal(state.calls, 1);
  const r = await call({ term: "CUE", context: "Acme 发布 CUE 2.0" });
  assert.equal(r.status, 200);
  assert.ok(r.data.items.length);
  assert.equal(r.data.product_details.status, "unavailable");
  assert.equal(state.calls, 1);
});
