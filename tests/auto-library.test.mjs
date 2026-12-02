import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../server/store.mjs";
import { createApp } from "../server/app.mjs";
import { content, publishTerm } from "./fixtures.mjs";
const answer = {
  full_name: "",
  meaning: "词元",
  sense: "AI 词元",
  summary: "语言模型处理文字的小单位。",
  example: "一份读书摘要会消耗一定词元。",
  caveat: "",
  uncertain: false,
};
async function provider(t) {
  const state = { calls: 0, answer: { ...answer } };
  const server = createServer(async (req, res) => {
    for await (const c of req) {
    }
    state.calls++;
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify(state.answer) } }],
      }),
    );
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => new Promise((r) => server.close(r)));
  return {
    state,
    aiBase: "http://127.0.0.1:" + server.address().port,
    aiKey: "test",
    aiModel: "test",
    publicAI: true,
  };
}
async function setup(t, p, path = ":memory:") {
  const store = new Store(path);
  const server = createApp(store, {
    ...p,
    password: "test-password-strong",
    origin: "http://test.local",
    clientDir: "/none",
    demo: false,
  }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(async () => {
    await new Promise((r) => server.close(r));
    store.close();
  });
  let cookie = "",
    csrf = "";
  const call = (path, body, method = body ? "POST" : "GET") =>
    fetch("http://127.0.0.1:" + server.address().port + "/api" + path, {
      method,
      headers: {
        "Content-Type": "application/json",
        Cookie: cookie,
        "X-CSRF-Token": csrf,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  const login = async () => {
    const r = await call("/login", { password: "test-password-strong" });
    cookie = r.headers.get("set-cookie").split(";")[0];
    csrf = (await r.json()).csrf;
  };
  return { store, call, login };
}
test("AI queries and answers remain private across database reopen", async (t) => {
  const p = await provider(t);
  const dir = mkdtempSync(join(tmpdir(), "term-library-"));
  const path = join(dir, "db.sqlite");
  const first = await setup(t, p, path);
  const result = await (await first.call("/extension/explain", {
    term: "Token", context: "private source sentence",
  })).json();
  assert.equal(result.mode, "ai");
  assert.equal(result.stored, false);
  const second = await setup(t, p, path);
  assert.equal((await (await second.call("/terms?q=Token")).json()).items.length, 0);
  assert.equal(second.store.requests().length, 0);
  assert.equal(second.store.aiEntries(true).length, 0);
  assert.equal(p.state.calls, 1);
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
});
test("explicit other meaning leaves the published definition intact", async (t) => {
  const p = await provider(t);
  const { call, store } = await setup(t, p);
  const known = publishTerm(store, "Token");
  p.state.answer = { ...answer, meaning: "访问令牌", sense: "访问令牌" };
  const response = await (await call("/extension/explain", {
    term: "Token", context: "登录认证", another_meaning: true,
  })).json();
  assert.equal(response.meaning, "访问令牌");
  assert.equal(response.stored, false);
  const lookup = await (await call("/extension/explain", { term: "Token" })).json();
  assert.deepEqual(lookup.items.map((item) => item.id), [known.id]);
  assert.equal(p.state.calls, 1);
});
test("uncertain or unidentifiable responses do not enter demand or public library", async (t) => {
  const p = await provider(t),
    { call, store } = await setup(t, p);
  p.state.answer = { ...answer, meaning: "暂无法判断", uncertain: true };
  assert.equal(
    (await (await call("/extension/explain", { term: "Unknown" })).json()).mode,
    "ai",
  );
  assert.equal(store.aiEntries().length, 0);
  assert.equal(store.drafts().length, 0);
  assert.equal(store.requests().length, 0);
  assert.equal((await (await call("/terms")).json()).items.length, 0);
});
test("historic AI entries stay private until an editor verifies and publishes", async (t) => {
  const p = await provider(t),
    { call, store, login } = await setup(t, p);
  const demand = store.recordDemand("Token");
  const item = store.recordDemandAnswer(demand.id, answer);
  assert.equal((await call("/terms/" + item.slug)).status, 404);
  assert.equal((await call("/admin/ai-library")).status, 401);
  await login();
  assert.equal((await (await call("/admin/ai-library")).json()).items[0].id, item.id);
  const d = await (
    await call("/admin/candidates/" + item.candidate_id + "/draft", {})
  ).json();
  const draft = store.drafts()[0];
  assert.equal(draft.data.summary, item.summary);
  store.saveDraft(
    item.id,
    {
      ...draft.data,
      summary: "人工核验后的解释",
      references: content.references,
      verified_at: content.verified_at,
    },
    draft.revision,
  );
  assert.equal(
    (
      await call("/admin/drafts/" + d.id + "/publish", {
        revision: 2,
        review_confirmed: true,
      })
    ).status,
    200,
  );
  const reviewed = store.libraryTerms();
  assert.equal(reviewed.length, 1);
  assert.equal(reviewed[0].review_status, "reviewed");
  assert.equal(reviewed[0].summary, "人工核验后的解释");
  assert.equal((await call("/terms/" + item.slug)).status, 200);
  await call("/admin/terms/" + item.id + "/unpublish", {});
  assert.equal((await call("/terms/" + item.slug)).status, 404);
  assert.equal(store.libraryTerms().length, 0);
});
test("admin can hide and restore an AI meaning without changing its content", async (t) => {
  const p = await provider(t),
    { call, store, login } = await setup(t, p);
  const request = store.recordDemand("Token");
  const item = store.recordDemandAnswer(request.id, answer);
  assert.equal(
    (
      await call("/admin/ai-library/" + item.id + "/visibility", {
        active: false,
      })
    ).status,
    401,
  );
  await login();
  await call("/admin/ai-library/" + item.id + "/visibility", { active: false });
  assert.equal(store.libraryTerms().length, 0);
  assert.equal((await call("/terms/" + item.slug)).status, 404);
  assert.equal(p.state.calls, 0);
  await call("/admin/ai-library/" + item.id + "/visibility", { active: true });
  assert.equal(store.libraryTerms()[0].summary, item.summary);
});

test("one-line reports bind to the selected meaning and preserve its snapshot and private context without changing the library", async (t) => {
  const p = await provider(t),
    { call, store, login } = await setup(t, p);
  const first = publishTerm(store, "Token");
  const second = publishTerm(store, "Token", {
    sense: "访问令牌", chinese_name: "访问令牌", summary: "用于访问服务的凭证。",
  });
  const before = JSON.stringify(store.libraryTerms());
  const response = await call("/extension/corrections", {
    term: "alias supplied by client",
    term_id: second.id,
    sense: "client cannot redirect meaning",
    issue_type: "example",
    reason: "例子需要说明令牌已过期。",
    context: "PRIVATE REPORT CONTEXT",
  });
  assert.equal(response.status, 201);
  assert.equal(JSON.stringify(store.libraryTerms()), before);
  assert.equal(p.state.calls, 0, "feedback must not call AI");
  assert.equal((await call("/admin/corrections")).status, 401);
  await login();
  const c = (await (await call("/admin/corrections")).json()).items[0];
  assert.equal(c.term, "Token");
  assert.equal(c.term_id, second.id);
  assert.notEqual(c.term_id, first.id);
  assert.equal(c.candidate_id, store.get("SELECT candidate_id FROM terms WHERE id=?", second.id).candidate_id);
  assert.equal(c.sense, second.sense);
  assert.deepEqual(c.proposed, {});
  assert.equal(c.issue_type, "example");
  assert.equal(c.original.example, second.example);
  assert.equal(c.context, "PRIVATE REPORT CONTEXT");
  const draftId = (
    await (
      await call("/admin/candidates/" + c.candidate_id + "/draft", {})
    ).json()
  ).id;
  assert.equal(
    store.drafts().find((d) => d.id === draftId).data.summary,
    second.summary,
  );
  assert.doesNotMatch(
    await (await call("/terms/" + second.slug)).text(),
    /PRIVATE REPORT CONTEXT|例子需要说明/,
  );
});

test("quick reports reject blank issues and oversized context, and retain unpersisted explanations without publishing", async (t) => {
  const { call, store } = await setup(t, {});
  for (const body of [
    { term: "Unknown", reason: "   ", issue_type: "example" },
    { term: "Unknown", reason: "有误", context: "x".repeat(601) },
    { term: "Unknown", reason: "有误", issue_type: "invalid" },
    { term: "Unknown", term_id: "missing", reason: "有误" },
  ])
    assert.equal((await call("/extension/corrections", body)).status, 400);
  assert.equal(store.all("SELECT * FROM corrections").length, 0);
  const original = {
    meaning: "待确认",
    summary: "可能是协议",
    example: "用户当时看到的例子",
  };
  assert.equal(
    (
      await call("/extension/corrections", {
        term: "Unknown",
        original,
        reason: "这里指同名产品。",
        context: "用户主动附带的原句",
      })
    ).status,
    201,
  );
  const c = store.get("SELECT * FROM corrections");
  assert.equal(JSON.parse(c.original).example, original.example);
  assert.equal(c.candidate_id, store.requests()[0].candidate_id);
  assert.equal(store.libraryTerms().length, 0);
  assert.equal(store.drafts().length, 0);
});

test("legacy correction rows survive the additive migration and repeated service startup", async (t) => {
  const { DatabaseSync } = await import("node:sqlite");
  const dir = mkdtempSync(join(tmpdir(), "correction-migration-")),
    path = join(dir, "db.sqlite");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const legacy = new DatabaseSync(path);
  legacy.exec(
    `CREATE TABLE corrections(id TEXT PRIMARY KEY,candidate_id TEXT NOT NULL,term_id TEXT,term TEXT NOT NULL,original TEXT NOT NULL,proposed TEXT NOT NULL,reason TEXT NOT NULL,created_at TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'new')`,
  );
  legacy
    .prepare("INSERT INTO corrections VALUES(?,?,?,?,?,?,?,?,?)")
    .run(
      "old",
      "candidate",
      "term",
      "Token",
      '{"summary":"old snapshot"}',
      '{"summary":"old suggestion"}',
      "old reason",
      new Date().toISOString(),
      "new",
    );
  legacy.close();
  for (let i = 0; i < 2; i++) {
    const store = new Store(path);
    try {
      const c = store.get("SELECT * FROM corrections WHERE id='old'");
      assert.equal(c.reason, "old reason");
      assert.equal(JSON.parse(c.proposed).summary, "old suggestion");
      assert.equal(c.issue_type, "other");
      assert.equal(c.context, "");
      assert.equal(c.sense, "");
      assert.equal(store.all("PRAGMA table_info(corrections)").length, 12);
    } finally {
      store.close();
    }
  }
});

test("context ranking reuses exact meanings without AI, writes or context retention", async (t) => {
  const p = await provider(t),
    { call, store } = await setup(t, p);
  for (const [sense, meaning, summary] of [
    ["AI 词元", "词元", "语言模型处理文字的小单位。"],
    ["访问令牌", "访问令牌", "验证登录身份与权限的凭证。"],
  ]) {
    publishTerm(store, "Token", { sense, chinese_name: meaning, summary });
  }
  const before = store.aiEntries(),
    requestsBefore = store.requests();
  for (const [context, sense] of [
    ["OAuth bearer Token", "访问令牌"],
    ["LLM prompt Token", "AI 词元"],
  ]) {
    const response = await call("/extension/explain", {
      term: "Token",
      context,
    });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.items.length, 2);
    assert.equal(
      result.items.find((x) => x.id === result.ranking.recommended_id).sense,
      sense,
    );
    assert.deepEqual(
      result.items.map((x) => x.id),
      store.libraryTerms().map((x) => x.id),
    );
    assert.ok(!JSON.stringify(result).includes(context));
  }
  assert.equal(
    (
      await (
        await call("/extension/explain", { term: "Token", context: "Token" })
      ).json()
    ).ranking,
    null,
  );
  assert.equal(p.state.calls, 0);
  assert.deepEqual(store.aiEntries(), before);
  assert.deepEqual(store.requests(), requestsBefore);
  assert.equal(
    store.db.prepare("SELECT COUNT(*) AS n FROM ai_calls").get().n,
    0,
  );
});
