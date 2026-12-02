import { publishTerm } from "./fixtures.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Store } from "../server/store.mjs";
import { createApp } from "../server/app.mjs";
import { callAI } from "../server/ai.mjs";
import {
  priceBand,
  measuredUsage,
  calculateCost,
  metricsSummary,
  beginAICall,
  chinaDay,
} from "../server/metrics.mjs";
const config = {
  aiBase: "https://api.deepseek.com",
  aiKey: "fixture-secret-not-real",
  aiModel: "deepseek-flash",
  aiThinking: "disabled",
};
const usage = {
  prompt_tokens: 2000,
  prompt_cache_hit_tokens: 1500,
  prompt_cache_miss_tokens: 500,
  completion_tokens: 400,
};
const value = {
  full_name: "",
  meaning: "示例工具",
  sense: "工具",
  summary: "帮助整理资料的工具。",
  example: "整理读书摘录。",
  caveat: "",
  uncertain: false,
};
function quote(at, raw = usage, extra = {}) {
  return calculateCost({
    provider: "api.deepseek.com",
    model: "deepseek-flash",
    started_at: at,
    finished_at: at,
    usage: measuredUsage(raw),
    ...extra,
  });
}

test("pricing honors Shanghai peak boundaries, holidays and cache rates without rounding away small charges", () => {
  assert.equal(priceBand("2026-10-08T00:59:59Z"), "off_peak");
  assert.equal(priceBand("2026-10-08T01:00:00Z"), "peak");
  assert.equal(priceBand("2026-10-08T04:00:00Z"), "off_peak");
  assert.equal(priceBand("2026-10-08T06:00:00Z"), "peak");
  assert.equal(priceBand("2026-10-08T10:00:00Z"), "off_peak");
  assert.equal(priceBand("2026-10-02T02:00:00Z"), "off_peak");
  assert.equal(priceBand("2026-10-10T02:00:00Z"), "off_peak");
  assert.equal(quote("2026-10-08T02:00:00Z").cost_1e8, 426000);
  assert.equal(quote("2026-10-02T02:00:00Z").cost_1e8, 213000);
  assert.equal(
    quote("2026-10-02T02:00:00Z", {
      prompt_tokens: 1,
      prompt_cache_hit_tokens: 1,
      completion_tokens: 0,
    }).cost_1e8,
    2,
  );
  assert.equal(chinaDay("2026-10-02T16:00:00Z"), "2026-10-03");
});

test("unknown, inconsistent and incomplete usage or price windows never masquerade as zero cost", () => {
  for (const raw of [
    null,
    { prompt_tokens: 200, completion_tokens: 20 },
    { ...usage, prompt_cache_miss_tokens: 1900 },
    { ...usage, completion_tokens: -1 },
  ]) {
    assert.equal(quote("2026-10-02T02:00:00Z", raw).cost_1e8, null);
  }
  assert.equal(
    quote("2026-10-02T02:00:00Z", usage, {
      provider: "another-provider.invalid",
    }).cost_status,
    "unsupported_model",
  );
  assert.equal(quote("2027-01-04T02:00:00Z").cost_status, "unknown_calendar");
  assert.equal(
    quote("2026-10-08T00:59:59Z", usage, {
      finished_at: "2026-10-08T01:00:01Z",
    }).cost_status,
    "crossed_price_band",
  );
  const fallback = measuredUsage({
    prompt_tokens: 2000,
    prompt_tokens_details: { cached_tokens: 1500 },
    completion_tokens: 400,
  });
  assert.equal(fallback.cache_miss_tokens, 500);
});

async function fixture(t) {
  const original = globalThis.fetch;
  const state = {
    calls: 0,
    status: 200,
    content: JSON.stringify(value),
    usage,
    wait: null,
  };
  globalThis.fetch = async (url, options) => {
    if (!String(url).startsWith("https://api.deepseek.com/"))
      return original(url, options);
    state.calls++;
    if (state.wait) await state.wait;
    if (state.error) throw state.error;
    return Response.json(
      {
        model: "deepseek-flash",
        choices: [{ message: { content: state.content } }],
        usage: state.usage,
      },
      { status: state.status },
    );
  };
  const store = new Store(":memory:");
  const app = createApp(store, {
    ...config,
    publicAI: true,
    password: "fixture-admin-password",
    origin: "http://test.local",
    clientDir: "/nonexistent",
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(async () => {
    await new Promise((r) => server.close(r));
    globalThis.fetch = original;
    store.close();
  });
  const base = "http://127.0.0.1:" + server.address().port;
  const req = (path, body, cookie) =>
    original(base + path, {
      method: body ? "POST" : "GET",
      headers: {
        "Content-Type": "application/json",
        ...(cookie ? { Cookie: cookie } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const login = await req("/api/login", { password: "fixture-admin-password" });
  const cookie = login.headers.get("set-cookie").split(";")[0];
  return { store, state, req, cookie };
}

test("new call records actual usage once; dictionary and website reuse add no model expense; admin metrics remain private", async (t) => {
  const { store, state, req, cookie } = await fixture(t);
  assert.equal((await req("/api/admin/usage")).status, 401);
  const first = await req("/api/extension/explain", {
    term: "FixtureTool",
    context: "PRIVATE CONTEXT NEVER IN METRICS",
  });
  assert.equal(first.status, 200);
  await first.json();
  publishTerm(store, "FixtureTool");
  await req("/api/extension/explain", {
    term: "FixtureTool",
    context: "different context",
  });
  await req("/api/terms?q=FixtureTool");
  await req("/api/terms?q=not-found");
  await req("/api/terms");
  await req("/api/extension/dictionary");
  const stats = await (
    await req("/api/admin/usage?range=all", null, cookie)
  ).json();
  assert.equal(state.calls, 1);
  assert.equal(stats.summary.ai_calls, 1);
  assert.equal(stats.summary.queries, 3);
  assert.equal(stats.summary.library_hits, 2);
  assert.equal(stats.summary.reuse_rate, 2 / 3);
  assert.equal(stats.summary.prompt_tokens, 2000);
  assert.equal(stats.summary.cache_hit_tokens, 1500);
  assert.ok(stats.summary.cost_1e8 > 0);
  assert.equal(stats.summary.unknown_cost_calls, 0);
  assert.equal(stats.summary.ai_timing.samples, 1);
  assert.equal(stats.summary.library_timing.samples, 2);
  const all = JSON.stringify(stats);
  assert.ok(!all.includes("PRIVATE CONTEXT"));
  assert.ok(!all.includes(config.aiKey));
  assert.ok(!all.includes("FixtureTool"));
  assert.equal(
    (await req("/api/admin/usage?range=invalid", null, cookie)).status,
    400,
  );
  assert.equal(store.get("SELECT COUNT(*) n FROM ai_calls").n, 1);
});

test("coalesced lookups count as two requests and one billable call", async (t) => {
  const { store, state, req } = await fixture(t);
  let release;
  state.wait = new Promise((r) => {
    release = r;
  });
  const a = req("/api/extension/explain", { term: "SharedFixture" });
  for (let i = 0; i < 100 && !state.calls; i++)
    await new Promise((r) => setTimeout(r, 5));
  const b = req("/api/extension/explain", { term: "SharedFixture" });
  for (
    let i = 0;
    i < 100 && store.get("SELECT COUNT(*) n FROM lookup_events").n < 2;
    i++
  )
    await new Promise((r) => setTimeout(r, 5));
  release();
  await Promise.all([a, b]);
  const s = metricsSummary(store).summary;
  assert.equal(s.queries, 2);
  assert.equal(s.coalesced, 1);
  assert.equal(s.ai_calls, 1);
  assert.equal(s.priced_calls, 1);
});

test("format failure retains charged usage, transport failure stays unknown, and schema failure is a query failure", async (t) => {
  const { store, state, req } = await fixture(t);
  state.content = "invalid JSON from model";
  assert.equal(
    (await req("/api/extension/explain", { term: "FormatFailure" })).status,
    502,
  );
  let call = store.get("SELECT * FROM ai_calls");
  assert.equal(call.error_code, "INVALID_JSON");
  assert.ok(call.cost_1e8 > 0);
  state.error = new DOMException("secret must not be stored", "TimeoutError");
  assert.equal(
    (await req("/api/extension/explain", { term: "TimeoutFailure" })).status,
    502,
  );
  delete state.error;
  state.content = JSON.stringify({ unknown: "schema-invalid" });
  assert.equal(
    (await req("/api/extension/explain", { term: "SchemaFailure" })).status,
    502,
  );
  const stats = metricsSummary(store);
  assert.equal(stats.summary.ai_calls, 3);
  assert.equal(stats.summary.query_failures, 3);
  assert.equal(stats.summary.ai_failures, 2);
  assert.equal(stats.summary.unknown_cost_calls, 1);
  assert.equal(stats.summary.priced_calls, 2);
  assert.equal(stats.summary.known_usage_calls, 2);
  assert.ok(!JSON.stringify(stats).includes("secret must not"));
});

test("unconfigured requests are visible failures but do not invent model calls", async (t) => {
  const store = new Store(":memory:");
  const server = createApp(store, {
    password: "fixture-password",
    origin: "http://test.local",
    clientDir: "/none",
  }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(async () => {
    await new Promise((r) => server.close(r));
    store.close();
  });
  await fetch(
    "http://127.0.0.1:" + server.address().port + "/api/extension/explain",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ term: "NoConfig" }),
    },
  );
  const s = metricsSummary(store).summary;
  assert.equal(s.queries, 1);
  assert.equal(s.query_failures, 1);
  assert.equal(s.ai_calls, 0);
});

test("background generation uses the same call instrumentation without creating lookup events", async (t) => {
  const { store } = await fixture(t);
  await callAI(
    config,
    "fixture",
    { private: "DO NOT RECORD" },
    { store, operation: "draft" },
  );
  const stats = metricsSummary(store);
  assert.equal(stats.summary.ai_calls, 1);
  assert.equal(stats.summary.queries, 0);
  assert.equal(stats.recent[0].operation, "draft");
  assert.ok(!JSON.stringify(stats).includes("DO NOT RECORD"));
});

test("restart preserves stats, snapshots legacy counts once and marks unfinished records unknown", () => {
  const dir = mkdtempSync(join(tmpdir(), "term-metrics-")),
    path = join(dir, "db.sqlite");
  try {
    const seed = new DatabaseSync(path);
    seed.exec(
      "CREATE TABLE extension_usage(day TEXT PRIMARY KEY, requests INTEGER NOT NULL)",
    );
    seed.prepare("INSERT INTO extension_usage VALUES(?,21)").run(chinaDay());
    seed.close();
    let store = new Store(path);
    const started = metricsSummary(store).started_at;
    beginAICall(store, config, "lookup");
    store.run("UPDATE extension_usage SET requests=22");
    store.close();
    store = new Store(path);
    const stats = metricsSummary(store);
    assert.equal(stats.legacy_calls, 21);
    assert.equal(stats.started_at, started);
    assert.equal(stats.summary.ai_failures, 1);
    assert.equal(stats.summary.unknown_cost_calls, 1);
    assert.equal(stats.recent[0].cost_status, "unknown_interrupted");
    assert.equal(stats.summary.ai_timing.average_ms, null);
    store.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
