import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { Store } from "../server/store.mjs";
import { createApp } from "../server/app.mjs";
import { postData, content, publishTerm } from "./fixtures.mjs";
import {
  exactMatches,
  serverURL,
  isXPage,
  webPagePattern,
  permissionPattern,
} from "../extension/core.js";
const ext = "chrome-extension://" + "a".repeat(32);
async function setup(t, config = {}) {
  const store = new Store(":memory:");
  const server = createApp(store, {
    password: "test-local-password",
    origin: "http://test.local",
    clientDir: "/nonexistent",
    ...config,
  }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(async () => {
    await new Promise((r) => server.close(r));
    store.close();
  });
  const base = "http://127.0.0.1:" + server.address().port;
  return {
    store,
    call: (path, body, origin = ext) =>
      fetch(base + path, {
        method: body ? "POST" : "GET",
        headers: { Origin: origin, "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      }),
  };
}
async function provider(t) {
  const state = {
    calls: 0,
    body: null,
    value: {
      full_name: "Agentic Workflow",
      meaning: "智能体工作流",
      summary: "让智能体按步骤完成任务。",
      example: "收集资料后整理提纲。",
      caveat: "具体能力依工具而异。",
      uncertain: false,
    },
    status: 200,
  };
  const server = createServer(async (req, res) => {
    state.calls++;
    let text = "";
    for await (const c of req) text += c;
    state.body = JSON.parse(text);
    if (state.wait) await state.wait;
    res.statusCode = state.status;
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify(state.value) } }],
      }),
    );
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => new Promise((r) => server.close(r)));
  return {
    state,
    config: {
      publicAI: true,
      aiBase: "http://127.0.0.1:" + server.address().port,
      aiKey: "test-provider-key",
      aiModel: "test",
    },
  };
}
test("selection matching preserves multiple meanings and avoids substring false hits", () => {
  const terms = [content, { ...content, sense: "访问令牌" }];
  assert.equal(exactMatches(terms, "ＴＯＫＥＮ").length, 2);
  assert.equal(exactMatches(terms, "词元").length, 2);
  assert.equal(exactMatches(terms, "tok").length, 0);
});
test("service addresses exclude unsafe schemes and credential-bearing URLs", () => {
  for (const url of [
    "http://example.com",
    "https://user:pass@example.com",
    "https://example.com/path",
    "javascript:alert(1)",
  ])
    assert.throws(() => serverURL(url));
  assert.equal(
    permissionPattern("http://127.0.0.1:5197"),
    "http://127.0.0.1/*",
  );
  assert.equal(serverURL("https://example.com/"), "https://example.com");
});
test("X page boundary rejects private messages, other sites and lookalike domains", () => {
  assert.ok(isXPage("https://x.com/home"));
  for (const url of [
    "https://x.com/messages/1",
    "https://x.com/i/chat/1",
    "https://x.com.evil.test/home",
    "http://x.com/home",
    "https://example.com",
  ])
    assert.equal(isXPage(url), false);
});
test("web scope matches a site's scheme and host and excludes X and restricted pages", () => {
  assert.equal(
    webPagePattern("https://example.com/article?q=1"),
    "https://example.com/*",
  );
  assert.equal(webPagePattern("http://localhost:9000/"), "http://localhost/*");
  for (const url of [
    "chrome://settings",
    "https://chromewebstore.google.com/",
    "https://chrome.google.com/webstore",
    "https://www.twitter.com/messages/1",
  ])
    assert.equal(webPagePattern(url), null);
});
test("extension reads only published content, never drafts", async (t) => {
  const { store, call } = await setup(t);
  store.importPosts({ posts: [postData()] });
  const c = store.candidates()[0],
    term = store.ensureTerm(c.id),
    id = store.saveDraft(term.id, content);
  assert.equal(
    (await (await call("/api/extension/dictionary")).json()).items.length,
    0,
  );
  store.publish(id, 1, true);
  assert.equal(
    (await (await call("/api/extension/explain", { term: "词元" })).json())
      .mode,
    "reviewed",
  );
});
test("dictionary hits skip AI; demo remains explicitly labelled; unknown honest unavailable", async (t) => {
  const { call } = await setup(t, { demo: true });
  assert.equal(
    (await (await call("/api/extension/explain", { term: "Token" })).json())
      .mode,
    "demo",
  );
  assert.equal(
    (await call("/api/extension/explain", { term: "unknown" })).status,
    503,
  );
});
test("extension origin access is limited to public extension routes", async (t) => {
  const { call } = await setup(t, { demo: true });
  assert.equal(
    (await call("/api/login", { password: "test-local-password" })).status,
    403,
  );
  assert.equal(
    (await call("/api/extension/explain", { term: "Token" }, "https://x.com"))
      .status,
    403,
  );
  const r = await call("/api/extension/explain", { term: "Token" });
  assert.equal(r.headers.get("access-control-allow-origin"), ext);
  assert.equal(
    (await call("/api/extension/explain", { term: "x".repeat(101) })).status,
    400,
  );
  assert.equal(
    (
      await call("/api/extension/explain", {
        term: "x",
        context: "a".repeat(601),
      })
    ).status,
    400,
  );
});
test("AI explanations are shown once without adding demand, drafts, or public terms", async (t) => {
  const p = await provider(t);
  const { store, call } = await setup(t, { ...p.config, aiThinking: "disabled" });
  const result = await (await call("/api/extension/explain", {
    term: "Agentic workflow", context: "测试语境",
  })).json();
  assert.equal(result.mode, "ai");
  assert.equal(result.stored, false);
  assert.equal(result.full_name, "Agentic Workflow");
  assert.equal(p.state.body.max_tokens, 900);
  assert.deepEqual(p.state.body.thinking, { type: "disabled" });
  assert.match(p.state.body.messages[0].content, /不可信/);
  assert.equal(store.candidates().length, 0);
  assert.equal(store.requests().length, 0);
  assert.equal(store.aiEntries(true).length, 0);
  assert.equal(store.drafts().length, 0);
  assert.equal((await (await call("/api/extension/dictionary")).json()).items.length, 0);
});
test("daily AI quota survives requests and excludes cached responses", async (t) => {
  const p = await provider(t);
  const { call, store } = await setup(t, {
    ...p.config,
    publicAIDailyLimit: 1,
  });
  assert.equal(
    (await call("/api/extension/explain", { term: "one" })).status,
    200,
  );
  publishTerm(store, "one");
  assert.equal(
    (await call("/api/extension/explain", { term: "one" })).status,
    200,
  );
  assert.equal(
    (await call("/api/extension/explain", { term: "two" })).status,
    429,
  );
  assert.equal(store.get("SELECT requests FROM extension_usage").requests, 1);
  assert.equal(store.requests().length, 1);
});
test("malformed AI response leaves no demand or secret disclosure", async (t) => {
  const p = await provider(t);
  p.state.value = { summary: "incomplete" };
  const { call, store } = await setup(t, p.config);
  const r = await call("/api/extension/explain", { term: "unknown" });
  assert.equal(r.status, 502);
  assert.doesNotMatch(await r.text(), /test-provider-key/);
  assert.equal(store.candidates().length, 0);
  assert.equal(store.drafts().length, 0);
  assert.equal(store.publicTerms().length, 0);
});
test("background worker preserves offline lookup and gates ordinary webpage access and sharing", async (t) => {
  const originalChrome = globalThis.chrome,
    originalFetch = globalThis.fetch;
  const saved = {
    server: "http://127.0.0.1:5197",
    share_context: false,
    "dictionary:http://127.0.0.1:5197": {
      items: [content],
      demo: false,
      synced_at: 0,
    },
  };
  let listener,
    requests = [];
  let webGranted = false;
  let allGranted = false;
  let script = null;
  const origins = ["https://example.com/*"];
  globalThis.chrome = {
    storage: {
      local: {
        get: async (keys) =>
          Object.fromEntries(
            (Array.isArray(keys) ? keys : [keys]).map((k) => [k, saved[k]]),
          ),
        set: async (values) => Object.assign(saved, values),
      },
    },
    runtime: {
      id: "a".repeat(32),
      getURL: (name) => ext + "/" + name,
      onMessage: { addListener: (fn) => (listener = fn) },
      onInstalled: { addListener: () => {} },
      onStartup: { addListener: () => {} },
    },
    permissions: {
      contains: async ({ origins: patterns }) =>
        patterns.length > 1 ? allGranted : webGranted || allGranted,
      onAdded: { addListener: () => {} },
      onRemoved: { addListener: () => {} },
    },
    scripting: {
      getRegisteredContentScripts: async () => (script ? [script] : []),
      registerContentScripts: async ([value]) => {
        script = value;
      },
      updateContentScripts: async ([value]) => {
        script = value;
      },
      unregisterContentScripts: async () => {
        script = null;
      },
    },
    contextMenus: { onClicked: { addListener: () => {} } },
  };
  t.after(() => {
    globalThis.chrome = originalChrome;
    globalThis.fetch = originalFetch;
  });
  globalThis.fetch = async () => {
    throw new Error("offline");
  };
  await import("../extension/background.js?worker-test");
  const send = (message, url = "https://x.com/home") =>
    new Promise((resolve) =>
      listener(
        message,
        { id: "a".repeat(32), url, tab: { url }, frameId: 0 },
        resolve,
      ),
    );
  const cached = await send({ type: "lookup", term: "Token" });
  assert.equal(cached.items.length, 1);
  assert.equal(cached.offline, true);
  const meanings = [
    { ...content, id: "llm" },
    {
      ...content,
      id: "auth",
      sense: "访问令牌",
      chinese_name: "访问令牌",
      summary: "登录认证的权限凭证。",
    },
  ];
  saved["dictionary:http://127.0.0.1:5197"] = {
    items: meanings,
    demo: false,
    synced_at: Date.now(),
  };
  const offlineRanked = await send({
    type: "lookup",
    term: "Token",
    context: "OAuth bearer Token",
  });
  assert.equal(offlineRanked.ranking.recommended_id, "auth");
  assert.equal(offlineRanked.offline, true);
  globalThis.fetch = async (url, options) => {
    requests.push({ url, ...options });
    return Response.json({ mode: "library", items: meanings });
  };
  const fullSyncAt = saved["dictionary:http://127.0.0.1:5197"].synced_at;
  const localRanked = await send({
    type: "lookup",
    term: "Token",
    context: "OAuth bearer Token",
  });
  assert.equal(localRanked.ranking.recommended_id, "auth");
  assert.equal(JSON.parse(requests.at(-1).body).context, "");
  assert.deepEqual(saved["dictionary:http://127.0.0.1:5197"].items, meanings);
  assert.equal(saved["dictionary:http://127.0.0.1:5197"].synced_at, fullSyncAt);
  assert.ok(!JSON.stringify(saved).includes("OAuth"));
  assert.ok(!JSON.stringify(saved).includes("recommended_id"));
  const nextContext = await send({
    type: "lookup",
    term: "Token",
    context: "LLM prompt Token",
  });
  assert.equal(nextContext.ranking.recommended_id, "llm");
  requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url, ...options });
    if (options.method === "GET")
      return Response.json({ items: [], demo: false });
    return Response.json({ mode: "ai", summary: "test" });
  };
  saved["dictionary:http://127.0.0.1:5197"].synced_at = 0;
  await send({ type: "lookup", term: "unknown", context: "private context" });
  assert.equal(
    JSON.parse(requests.find((r) => r.method === "POST").body).context,
    "",
  );
  assert.equal(requests.find((r) => r.method === "POST").credentials, "omit");
  saved.share_context = true;
  await send({
    type: "lookup",
    term: "Claude Code",
    context: "使用 Claude Code 修改项目并跑测试。",
  });
  assert.equal(JSON.parse(requests.at(-1).body).context, "");
  await send({ type: "lookup", term: "Claude Code", context: "使用 Claude Code 修改项目并跑测试。", share_context: true });
  const contextual = JSON.parse(
    requests.filter((r) => r.method === "POST").at(-1).body,
  );
  assert.equal(contextual.term, "Claude Code");
  assert.equal(contextual.context, "使用 Claude Code 修改项目并跑测试。");
  await send({ type: "lookup", term: "Claude Code", context: "x".repeat(900), share_context: true });
  assert.equal(
    JSON.parse(requests.filter((r) => r.method === "POST").at(-1).body).context
      .length,
    600,
  );

  const report = {
    term: "Token",
    term_id: "selected-meaning",
    reason: "例子不对",
    context: "x".repeat(900),
  };
  saved.share_context = false;
  await send({ type: "correction", data: report });
  let last = requests.at(-1);
  assert.ok(last.url.endsWith("/api/extension/corrections"));
  assert.equal(
    JSON.parse(last.body).context,
    "",
    "sharing off overrides content-script payload",
  );
  assert.equal(JSON.parse(last.body).term_id, "selected-meaning");
  saved.share_context = true;
  await send({ type: "correction", data: report });
  assert.equal(JSON.parse(requests.at(-1).body).context.length, 600);
  await send({ type: "correction", data: { ...report, context: "" } });
  assert.equal(
    JSON.parse(requests.at(-1).body).context,
    "",
    "per-report opt-out is retained",
  );
  const beforePrivate = requests.length;
  assert.ok(
    (
      await send(
        { type: "correction", data: report },
        "https://x.com/messages/1",
      )
    ).disabled,
  );
  assert.equal(requests.length, beforePrivate);
  assert.ok(
    (await send({ type: "lookup", term: "Token" }, "https://x.com/messages/1"))
      .disabled,
  );

  const chineseLookup = {
    type: "lookup",
    term: "回撤",
    context: "这只基金的最大回撤。",
  };
  const webLookup = {
    type: "lookup",
    term: "Drawdown",
    context: "这只基金的最大 Drawdown 是 10%。",
  };
  const article = "https://example.com/article";
  const start = requests.length;
  saved.web_sites = origins;
  assert.ok((await send(webLookup, article)).disabled);
  assert.equal(requests.length, start);
  webGranted = true;
  assert.ok((await send(webLookup, "https://elsewhere.test/")).disabled);
  // Pure Chinese is silently ignored without any network lookup.
  const chineseResult = await send(chineseLookup, article);
  assert.equal(chineseResult.disabled, true);
  assert.equal(chineseResult.ignored, true);
  assert.equal(requests.length, start);
  await send(webLookup, article);
  let payload = JSON.parse(requests.at(-1).body);
  assert.equal(payload.term, "Drawdown");
  assert.equal(payload.context, "");
  assert.equal(payload.transient_context, undefined);
  await send({ ...webLookup, share_context: true }, article);
  payload = JSON.parse(requests.at(-1).body);
  assert.equal(payload.context, webLookup.context);
  assert.equal(payload.transient_context, true);
  saved.share_context = false;
  await send({ ...webLookup, share_context: true }, article);
  assert.equal(JSON.parse(requests.at(-1).body).context, "");

  const all = (enabled) =>
    new Promise((resolve) =>
      listener(
        { type: "site-access", scope: "all", enabled },
        { id: chrome.runtime.id, url: ext + "/popup.html" },
        resolve,
      ),
    );
  assert.match((await all(true)).error, /允许词闪/);
  assert.equal(script, null);
  allGranted = true;
  assert.ok((await all(true)).ok);
  assert.deepEqual(script.matches, ["https://*/*", "http://*/*"]);
  assert.ok(script.excludeMatches.includes("https://x.com/*"));
  await send({ type: "lookup", term: "CI流程" }, "http://example.net/");
  assert.equal(JSON.parse(requests.at(-1).body).term, "CI流程");
  assert.ok((await all(false)).ok);
  assert.deepEqual(script.matches, origins);
  assert.ok((await send(webLookup, "http://example.net/")).disabled);
  assert.ok(!(await send(webLookup, article)).disabled);
});

test("uncertain AI explanations retain a concrete caveat and remain unchecked drafts", async (t) => {
  const p = await provider(t);
  p.state.value = {
    full_name: "Model Context Protocol",
    meaning: "模型上下文协议",
    summary: "如果这里指的是 AI 工具接入，那么它可能指模型上下文协议。",
    example: "按这个含义，客户端可通过协议连接工具。",
    caveat: "缺少所用产品名，无法排除同名缩写。",
    uncertain: true,
  };
  const { call, store } = await setup(t, p.config);
  const answer = await (
    await call("/api/extension/explain", { term: "MCP" })
  ).json();
  assert.equal(answer.uncertain, true);
  assert.equal(answer.caveat, p.state.value.caveat);
  assert.match(p.state.body.messages[0].content, /不是泛指 AI 未经人工核验/);
  assert.match(p.state.body.messages[0].content, /条件表述/);
  assert.equal(store.drafts().length, 0);
  assert.equal(store.libraryTerms().length, 0);
  assert.equal(store.requests().length, 0);
  assert.equal(store.publicTerms().length, 0);
});
test("busy and frequency limits are distinct; busy rejections do not use frequency slots", async (t) => {
  const p = await provider(t);
  let release;
  p.state.wait = new Promise((r) => (release = r));
  const { call, store } = await setup(t, p.config);
  const first = call("/api/extension/explain", { term: "first" });
  const second = call("/api/extension/explain", { term: "second" });
  try {
    for (let i = 0; i < 100 && p.state.calls < 2; i++)
      await new Promise((r) => setTimeout(r, 5));
    assert.equal(p.state.calls, 2);
    const busy = await call("/api/extension/explain", { term: "third" });
    assert.equal(busy.status, 429);
    assert.equal((await busy.json()).code, "AI_BUSY");
  } finally {
    release();
  }
  await Promise.all([first, second]);
  for (const term of ["third", "fourth", "fifth", "sixth"]) {
    assert.equal((await call("/api/extension/explain", { term })).status, 200);
  }
  const limited = await call("/api/extension/explain", { term: "seventh" });
  assert.equal(limited.status, 429);
  assert.equal((await limited.json()).code, "AI_RATE_LIMIT");
  publishTerm(store, "sixth");
  assert.equal(
    (await call("/api/extension/explain", { term: "sixth" })).status,
    200,
  );
  assert.equal(p.state.calls, 6);
});
test("pronunciation prefers local US voices and falls back without using remote voices", async () => {
  const { readFile } = await import("node:fs/promises"),
    { runInNewContext } = await import("node:vm");
  const speechContext = {};
  runInNewContext(
    await readFile(
      new URL("../extension/pronunciation.js", import.meta.url),
      "utf8",
    ),
    speechContext,
  );
  const Speech = speechContext.TermFlashSpeech;
  const uk = { lang: "en-GB", localService: true, default: true },
    us = { lang: "en-US", localService: true },
    remote = { lang: "en-US", localService: false };
  assert.equal(Speech.chooseVoice([remote, uk, us]), us);
  assert.equal(Speech.chooseVoice([remote, uk]), uk);
  assert.equal(Speech.chooseVoice([remote]), undefined);
  assert.equal(
    Speech.chooseVoice([{ lang: "zh-CN", localService: true }]),
    undefined,
  );
});

test("ordinary webpage context is available to AI but leaves no history", async (t) => {
  const p = await provider(t);
  const { store, call } = await setup(t, p.config);
  p.state.value = {
    ...p.state.value,
    full_name: "",
    category: "其他领域",
    meaning: "最大回撤",
    summary: "从前一个高点下跌的比例。",
  };
  const context = "这只基金的最大 Drawdown 是 10%。";
  const r = await call("/api/extension/explain", {
    term: "Drawdown",
    context,
    transient_context: true,
  });
  assert.equal(r.status, 200);
  const result = await r.json();
  assert.equal(result.category, "其他领域");
  assert.equal(result.stored, false);
  assert.equal(JSON.parse(p.state.body.messages.at(-1).content).context, context);
  assert.deepEqual(store.requests(), []);
  assert.deepEqual(store.aiEntries(true), []);
  const repeat = await call("/api/extension/explain", { term: "Drawdown" });
  assert.equal((await repeat.json()).mode, "ai");
  assert.equal(p.state.calls, 2);
});

test("explain API rejects unlisted pure Chinese/URLs and translates entire mixed Chinese-English selections", async (t) => {
  const p = await provider(t);
  const { store, call } = await setup(t, p.config);
  p.state.value = {
    ...p.state.value,
    full_name: "",
    meaning: "安装好 Orca 与 Claude Code 后通过 Tailscale 接入",
    sense: "远程开发环境配置",
    summary:
      "先部署好远程工具 Orca 和 Anthropic 的 AI 编程助手 Claude Code，再通过组网工具 Tailscale 安全连入。",
  };

  // Pure Chinese and bare URLs rejected with 400, zero AI calls, zero demand records.
  for (const term of ["端代码实现", "2026年11月23日", "https://example.com/foo"]) {
    const r = await call("/api/extension/explain", { term });
    assert.equal(r.status, 400);
    assert.equal((await r.json()).code, "ENGLISH_ONLY");
  }
  assert.equal(p.state.calls, 0);
  assert.equal(store.requests().length, 0);

  // Mixed sentence with single English term keeps entire selection.
  const singleMixed = await call("/api/extension/explain", { term: "CI流程" });
  assert.equal(singleMixed.status, 200);
  assert.equal(
    JSON.parse(p.state.body.messages.at(-1).content).term,
    "CI流程",
  );
  assert.match(p.state.body.messages[0].content, /完整翻译/);

  // Mixed sentence with multiple English terms translates entire selection directly.
  const multiText = "装好 Orca 和 Claude Code 再通过 Tailscale 接入";
  const multi = await call("/api/extension/explain", { term: multiText });
  assert.equal(multi.status, 200);
  const multiBody = await multi.json();
  assert.equal(multiBody.term, multiText);
  assert.equal(multiBody.stored, false);
  assert.deepEqual(store.requests(), []);
  assert.deepEqual(store.aiEntries(true), []);
  assert.equal(
    JSON.parse(p.state.body.messages.at(-1).content).term,
    multiText,
  );
  assert.equal(p.state.calls, 2);
});
