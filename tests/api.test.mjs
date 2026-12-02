import test from "node:test";
import assert from "node:assert/strict";
import { Store } from "../server/store.mjs";
import { createApp } from "../server/app.mjs";
import { postData, content } from "./fixtures.mjs";
async function setup(t, demo = false) {
  const store = new Store(":memory:");
  const app = createApp(store, {
    password: "test-password-strong",
    origin: "http://test.local",
    secure: false,
    demo,
    clientDir: "/nonexistent",
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  t.after(async () => {
    await new Promise((r) => server.close(r));
    store.close();
  });
  let cookie = "",
    csrf = "";
  async function call(path, method = "GET", body, extra = {}) {
    return fetch(base + path, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(cookie ? { Cookie: cookie } : {}),
        ...(csrf ? { "X-CSRF-Token": csrf } : {}),
        ...extra,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }
  async function login() {
    const r = await call("/login", "POST", {
      password: "test-password-strong",
    });
    assert.equal(r.status, 200);
    cookie = r.headers.get("set-cookie").split(";")[0];
    csrf = (await r.json()).csrf;
    return { cookie, csrf };
  }
  return { store, call, login };
}
test("admin requires session and unsafe methods require CSRF", async (t) => {
  const { call, login } = await setup(t);
  assert.equal((await call("/admin/candidates")).status, 401);
  await login();
  assert.equal((await call("/admin/candidates")).status, 200);
  assert.equal(
    (
      await call(
        "/admin/import",
        "POST",
        { posts: [postData()] },
        { "X-CSRF-Token": "bad" },
      )
    ).status,
    403,
  );
});
test("cross-origin login denied and bad credentials rejected", async (t) => {
  const { call } = await setup(t);
  assert.equal(
    (
      await call(
        "/login",
        "POST",
        { password: "test-password-strong" },
        { Origin: "https://evil.example" },
      )
    ).status,
    403,
  );
  assert.equal(
    (await call("/login", "POST", { password: "wrong" })).status,
    401,
  );
});
test("import to manual draft, save, publish, feedback and unpublish round trip", async (t) => {
  const { call, login } = await setup(t);
  await login();
  assert.equal(
    (await call("/admin/import", "POST", { posts: [postData()] })).status,
    200,
  );
  const c = (await (await call("/admin/candidates")).json()).items[0];
  assert.equal(
    (await call("/admin/candidates/" + c.id + "/draft", "POST", {})).status,
    201,
  );
  let d = (await (await call("/admin/drafts")).json()).items[0];
  assert.equal(
    (
      await call("/admin/drafts/" + d.id, "PUT", {
        data: content,
        revision: d.revision,
      })
    ).status,
    200,
  );
  const pre = await (await call("/terms")).json();
  assert.equal(pre.items.length, 0);
  assert.equal(
    (
      await call("/admin/drafts/" + d.id + "/publish", "POST", {
        revision: 2,
        review_confirmed: true,
      })
    ).status,
    200,
  );
  const terms = await (await call("/terms?q=token")).json();
  assert.equal(terms.items.length, 1);
  assert.equal((await call("/terms/" + terms.items[0].slug)).status, 200);
  assert.equal(
    (
      await call("/feedback", "POST", {
        term_id: terms.items[0].id,
        kind: "unclear",
      })
    ).status,
    201,
  );
  assert.equal((await (await call("/admin/feedback")).json()).items.length, 1);
  assert.equal(
    (await call("/admin/terms/" + d.term_id + "/unpublish", "POST")).status,
    200,
  );
  assert.equal((await call("/terms/" + terms.items[0].slug)).status, 404);
});
test("no demo by default; explicit local demo mode distinguishes every example", async (t) => {
  const normal = await setup(t);
  assert.equal((await (await normal.call("/terms")).json()).items.length, 0);
  const demo = await setup(t, true);
  const data = await (await demo.call("/terms?q=Token")).json();
  assert.equal(data.demo, true);
  assert.equal(data.items.length, 2);
  assert.ok(data.items.every((x) => x.demo));
});
test("missing query feedback and logout invalidate the session", async (t) => {
  const { call, login } = await setup(t);
  assert.equal(
    (await call("/feedback", "POST", { kind: "missing", query: "foobar" }))
      .status,
    201,
  );
  await login();
  assert.equal(
    (await (await call("/admin/feedback")).json()).items[0].query,
    "foobar",
  );
  assert.equal((await call("/admin/logout", "POST")).status, 200);
  assert.equal((await call("/admin/session")).status, 401);
});
test("AI job submitted once, not presented as completed", async (t) => {
  const { call, login } = await setup(t);
  await login();
  await call("/admin/import", "POST", { posts: [postData()] });
  const c = (await (await call("/admin/candidates")).json()).items[0];
  const a = await (
    await call("/admin/generate", "POST", { kind: "draft", target_id: c.id })
  ).json();
  const b = await (
    await call("/admin/generate", "POST", { kind: "draft", target_id: c.id })
  ).json();
  assert.equal(a.job_id, b.job_id);
  assert.equal(
    (await (await call("/admin/jobs")).json()).items[0].status,
    "queued",
  );
});
test("search inputs stay out of historical search-miss records", async (t) => {
  const { call, login, store } = await setup(t);
  await call("/terms?q=Foobar");
  await call("/search", "POST", { q: "测试私有内容" });
  assert.equal(store.get("SELECT COUNT(*) n FROM search_misses").n, 0);
  assert.equal((await call("/admin/search-misses")).status, 401);
  await login();
  assert.deepEqual((await (await call("/admin/search-misses")).json()).items, []);
});
test("an unconfigured AI explain leaves no query demand", async (t) => {
  const { store, call, login } = await setup(t);
  const explain = await call("/extension/explain", "POST", { term: "NewTerm" });
  assert.equal(explain.status, 503);
  assert.equal(store.candidates().length, 0);
  assert.equal((await call("/admin/requests")).status, 401);
  await login();
  assert.deepEqual((await (await call("/admin/requests")).json()).items, []);
});
test("reader corrections preserve before/after, require admin to review and leave public content unchanged", async (t) => {
  const { store, call, login } = await setup(t);
  store.importPosts({ posts: [postData()] });
  const term = store.ensureTerm(store.candidates()[0].id);
  const draft = store.saveDraft(term.id, content);
  store.publish(draft, 1, true);
  const input = {
    term: "Token",
    term_id: term.id,
    original: { meaning: "词元", summary: content.summary },
    proposed: { meaning: "模型词元", summary: "建议的新解释" },
    reason: "专业使用场景补充",
  };
  assert.equal(
    (await call("/extension/corrections", "POST", input)).status,
    201,
  );
  assert.equal(store.publicTerms()[0].summary, content.summary);
  assert.equal((await call("/admin/corrections")).status, 401);
  assert.equal(
    (
      await call("/extension/corrections", "POST", {
        ...input,
        proposed: { meaning: "", summary: "" },
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await call("/extension/corrections", "POST", {
        ...input,
        term_id: "private-or-missing",
      })
    ).status,
    400,
  );
  await login();
  const c = (await (await call("/admin/corrections")).json()).items[0];
  assert.equal(c.original.summary, content.summary);
  assert.equal(c.proposed.summary, "建议的新解释");
  assert.equal(c.candidate_id, term.candidate_id);
  assert.equal(
    (
      await call(
        "/admin/corrections/" + c.id + "/resolve",
        "POST",
        {},
        { "X-CSRF-Token": "wrong" },
      )
    ).status,
    403,
  );
  assert.equal(
    (await call("/admin/candidates/" + c.candidate_id + "/draft", "POST", {}))
      .status,
    200,
  );
  assert.equal(store.publicTerms()[0].summary, content.summary);
  assert.equal(
    (await call("/admin/corrections/" + c.id + "/resolve", "POST", {})).status,
    200,
  );
  assert.equal(
    (await call("/admin/corrections/not-found/resolve", "POST", {})).status,
    404,
  );
});
test("AI corrections without published term are attached to demand and stay private", async (t) => {
  const { store, call } = await setup(t);
  const input = {
    term: "RAG",
    original: {
      full_name: "Retrieval-Augmented Generation",
      meaning: "检索增强生成",
      summary: "原说明",
    },
    proposed: {
      full_name: "Retrieval-Augmented Generation",
      meaning: "检索增强生成",
      summary: "经过补充的解释",
    },
  };
  assert.equal(
    (await call("/extension/corrections", "POST", input)).status,
    201,
  );
  assert.equal(store.candidates().length, 1);
  assert.equal(store.publicTerms().length, 0);
  assert.equal(
    store.get("SELECT candidate_id FROM corrections").candidate_id,
    store.requests()[0].candidate_id,
  );
});
test("user-demand terms need reviewed references; original X candidates keep their evidence requirement", async (t) => {
  const { store } = await setup(t);
  const r = store.recordDemand("RAG");
  const term = store.ensureTerm(r.candidate_id);
  const id = store.saveDraft(term.id, {
    ...content,
    name: "RAG",
    references: [],
    verified_at: "",
  });
  assert.throws(() => store.publish(id, 1, true), /核验/);
  store.saveDraft(term.id, { ...content, name: "RAG" }, 1);
  store.publish(id, 2, true);
  assert.equal(store.publicTerms().length, 1);
  const candidate = store.addCandidate({ name: "Original", sense: "原采样" });
  store.recordDemand("original");
  const original = store.ensureTerm(candidate),
    oid = store.saveDraft(original.id, { ...content, name: "Original" });
  assert.throws(() => store.publish(oid, 1, true), /X 来源/);
});
