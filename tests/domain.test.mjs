import test from "node:test";
import assert from "node:assert/strict";
import { Store, searchTerms } from "../server/store.mjs";
import { postData, term, content } from "./fixtures.mjs";
import { queue, startWorker } from "../server/ai.mjs";
function fixture(t) {
  const s = new Store(":memory:");
  t.after(() => s.close());
  return s;
}
function draft(s) {
  s.importPosts({ posts: [postData()] });
  const c = s.candidates()[0],
    t = s.ensureTerm(c.id);
  const id = s.saveDraft(t.id, content);
  return { id, t, c };
}
test("import deduplicates post IDs and copied text, remains atomic", (t) => {
  const s = fixture(t);
  let r = s.importPosts({ posts: [postData(), postData()] });
  assert.equal(r.added, 1);
  assert.equal(r.duplicates, 1);
  r = s.importPosts({
    posts: [postData("1000002", { text: postData().text })],
  });
  assert.equal(r.duplicates, 1);
  assert.equal(s.candidates()[0].source_count, 1);
  assert.throws(() =>
    s.importPosts({
      posts: [postData("1000003"), postData("1000004", { likes: -1 })],
    }),
  );
  assert.equal(s.get("SELECT COUNT(*) n FROM posts").n, 1);
});
test("missing metrics do not become zero and rankings use max engagement", (t) => {
  const s = fixture(t);
  s.importPosts({
    posts: [
      postData("1000001", { likes: null }),
      postData("1000002"),
      postData("1000003", {
        likes: 200,
        terms: [{ ...term, name: "API", sense: "接口" }],
      }),
    ],
  });
  const c = s.candidates();
  assert.equal(c[0].name, "API");
  assert.equal(c[0].max_score, 225);
  assert.equal(c[1].max_score, 125);
  assert.equal(
    s.get("SELECT score FROM posts WHERE post_id=?", "1000001").score,
    null,
  );
});
test("thread count is distinct; highest post score is not sum of thread", (t) => {
  const s = fixture(t);
  s.importPosts({
    posts: [
      postData("1000001", { thread_id: "999999" }),
      postData("1000002", { thread_id: "999999", likes: 150 }),
    ],
  });
  assert.equal(s.candidates()[0].source_count, 1);
  assert.equal(s.candidates()[0].max_score, 175);
});
test("equal engagement ranks by number of independent threads", (t) => {
  const s = fixture(t);
  s.importPosts({
    posts: [
      postData("1000001", { terms: [{ ...term, name: "API" }] }),
      postData("1000002"),
      postData("1000003"),
    ],
  });
  assert.equal(s.candidates()[0].name, "Token");
  assert.equal(s.candidates()[0].source_count, 2);
});
test("post older than 30 days, invalid URL and future capture are rejected", (t) => {
  const s = fixture(t);
  for (const extra of [
    { published_at: new Date(Date.now() - 31 * 86400000).toISOString() },
    { url: "https://evil.example/status/1000001" },
    { collected_at: new Date(Date.now() + 86400000).toISOString() },
    { language_confirmed: false },
  ])
    assert.throws(() => s.importPosts({ posts: [postData("1000001", extra)] }));
  assert.equal(s.candidates().length, 0);
});
test("ordinary reposts are skipped", (t) => {
  const s = fixture(t);
  assert.equal(
    s.importPosts({ posts: [postData("1000001", { is_repost: true })] })
      .skipped,
    1,
  );
  assert.equal(s.candidates().length, 0);
});
test("aliases merge while different senses stay separate", (t) => {
  const s = fixture(t);
  s.importPosts({ posts: [postData()] });
  s.addCandidate(
    { ...term, name: " TOKEN ", aliases: ["token unit"] },
    "1000001",
  );
  s.addCandidate({ ...term, sense: "身份认证" }, "1000001");
  assert.equal(s.candidates().length, 2);
  assert.ok(
    s
      .candidates()
      .find((c) => c.sense === term.sense)
      .aliases.includes("token unit"),
  );
});
test("draft stays private until reviewed, editing preserves published content", (t) => {
  const s = fixture(t);
  const d = draft(s);
  assert.equal(s.publicTerms().length, 0);
  assert.throws(() => s.publish(d.id, 1, false));
  s.publish(d.id, 1, true);
  assert.equal(s.publicTerms()[0].version, 1);
  const edit = s.editPublished(d.t.id);
  const v = s.drafts()[0];
  s.saveDraft(d.t.id, { ...v.data, summary: "修改中的解释" }, v.revision);
  assert.equal(s.publicTerms()[0].summary, content.summary);
  assert.equal(s.drafts()[0].id, edit);
});
test("stale draft revision cannot overwrite or publish", (t) => {
  const s = fixture(t);
  const d = draft(s);
  s.saveDraft(d.t.id, content, 1);
  assert.throws(
    () => s.saveDraft(d.t.id, { ...content, summary: "stale" }, 1),
    /草稿已更新/,
  );
  assert.throws(() => s.publish(d.id, 1, true), /草稿已更新/);
});
test("no source, no metrics or unchecked reference blocks publication", (t) => {
  const s = fixture(t);
  const id = s.addCandidate(term),
    tr = s.ensureTerm(id);
  let d = s.saveDraft(tr.id, content);
  assert.throws(() => s.publish(d, 1, true), /来源证据/);
  s.importPosts({ posts: [postData("1000001", { likes: null })] });
  assert.throws(() => s.publish(d, 1, true), /来源证据/);
  s.importPosts({ posts: [postData("1000002")] });
  s.saveDraft(
    tr.id,
    { ...content, references: [{ ...content.references[0], checked: false }] },
    1,
  );
  assert.throws(() => s.publish(d, 2, true), /核验/);
});
test("version restoration is a draft, never publishes directly", (t) => {
  const s = fixture(t);
  const d = draft(s);
  s.publish(d.id, 1, true);
  const edit = s.editPublished(d.t.id);
  s.saveDraft(d.t.id, { ...content, summary: "第二版" }, 1);
  s.publish(edit, 2, true);
  s.restore(d.t.id, 1);
  assert.equal(s.publicTerms()[0].summary, "第二版");
  assert.equal(s.drafts()[0].data.summary, content.summary);
  assert.equal(s.drafts()[0].data.verified_at, "");
  assert.throws(() => s.restore(d.t.id, 1), /已有草稿/);
});
test("search handles normalized case, Chinese alias and multiple senses", () => {
  const a = { ...content, id: "1" },
    b = { ...content, id: "2", sense: "访问令牌", category: "账号与订阅" };
  assert.equal(searchTerms([a, b], "  TOKEN ").length, 2);
  assert.equal(searchTerms([a, b], "词元", "AI 与技术").length, 1);
  assert.equal(searchTerms([a, b], "不存在").length, 0);
  assert.equal(searchTerms([a, b], "Ｔｏｋｅｎ").length, 2);
});
test("active AI tasks are idempotent", (t) => {
  const s = fixture(t);
  const id = s.addCandidate(term);
  assert.equal(queue(s, "draft", id), queue(s, "draft", id));
  assert.equal(s.get("SELECT COUNT(*) n FROM jobs").n, 1);
});
test("missing AI configuration fails honestly without publishing; retry possible", async (t) => {
  const s = fixture(t);
  const id = s.addCandidate(term);
  queue(s, "draft", id);
  const stop = startWorker(s, {});
  t.after(stop);
  await new Promise((r) => setTimeout(r, 750));
  const job = s.get("SELECT * FROM jobs");
  assert.equal(job.status, "failed");
  assert.match(job.error, /尚未配置/);
  assert.equal(s.publicTerms().length, 0);
  assert.notEqual(queue(s, "draft", id), job.id);
});
test("restart marks interrupted work failed", (t) => {
  const s = fixture(t);
  const id = queue(s, "draft", "none");
  s.run("UPDATE jobs SET status='running' WHERE id=?", id);
  const stop = startWorker(s, {});
  stop();
  assert.equal(
    s.get("SELECT status FROM jobs WHERE id=?", id).status,
    "failed",
  );
});

test("sampling boundary uses Asia/Shanghai calendar dates", async () => {
  const { samplingWindowStart } = await import("../server/schema.mjs");
  assert.equal(
    new Date(samplingWindowStart("2026-09-24T17:00:00Z")).toISOString(),
    "2026-08-25T16:00:00.000Z",
  );
  assert.equal(
    new Date(samplingWindowStart("2026-09-24T15:00:00Z")).toISOString(),
    "2026-08-24T16:00:00.000Z",
  );
});
test("invalid calendar verification date is rejected", async () => {
  const { contentSchema } = await import("../server/schema.mjs");
  assert.throws(() =>
    contentSchema.parse({ ...content, verified_at: "2026-02-31" }),
  );
});
test("AI provider success produces only an unchecked private draft and extracted candidates", async (t) => {
  const { createServer } = await import("node:http");
  const s = fixture(t);
  s.importPosts({ posts: [postData()] });
  let response = content;
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const input = JSON.parse(body);
    assert.match(input.messages[0].content, /不可信/);
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify(response) } }],
      }),
    );
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => new Promise((r) => server.close(r)));
  const config = {
    aiBase: "http://127.0.0.1:" + server.address().port,
    aiKey: "mock-test-key",
    aiModel: "mock",
  };
  const id = queue(s, "draft", s.candidates()[0].id);
  const stop = startWorker(s, config);
  t.after(stop);
  async function completed(id) {
    for (let n = 0; n < 40; n++) {
      const j = s.get("SELECT * FROM jobs WHERE id=?", id);
      if (["completed", "failed"].includes(j.status)) return j;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error("worker timed out");
  }
  assert.equal((await completed(id)).status, "completed");
  assert.equal(s.drafts()[0].data.references[0].checked, false);
  assert.equal(s.drafts()[0].data.verified_at, "");
  assert.equal(s.publicTerms().length, 0);
  response = { terms: [{ ...term, name: "API", sense: "应用程序编程接口" }] };
  assert.equal(
    (await completed(queue(s, "extract", "1000001"))).status,
    "completed",
  );
  assert.equal(s.candidates().length, 2);
  response = { broken: true };
  const second = s.addCandidate({ ...term, name: "Broken" });
  assert.equal((await completed(queue(s, "draft", second))).status, "failed");
  assert.equal(s.drafts().length, 1);
  stop();
});
