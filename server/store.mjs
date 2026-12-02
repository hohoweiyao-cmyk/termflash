import { initMetrics } from "./metrics.mjs";
import { DatabaseSync } from "node:sqlite";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { clean, contentSchema, importSchema, termInput } from "./schema.mjs";
export const stamp = () => new Date().toISOString();
export const shanghaiDate = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
export const uid = () => randomUUID();
export class Store {
  constructor(path) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
 CREATE TABLE IF NOT EXISTS posts(post_id TEXT PRIMARY KEY,thread_id TEXT NOT NULL,text_hash TEXT UNIQUE NOT NULL,data TEXT NOT NULL,score INTEGER);
 CREATE TABLE IF NOT EXISTS candidates(id TEXT PRIMARY KEY,name TEXT NOT NULL,sense TEXT NOT NULL,identity TEXT UNIQUE NOT NULL,data TEXT NOT NULL,created_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS evidence(candidate_id TEXT REFERENCES candidates(id),post_id TEXT REFERENCES posts(post_id),PRIMARY KEY(candidate_id,post_id));
 CREATE TABLE IF NOT EXISTS terms(id TEXT PRIMARY KEY,candidate_id TEXT UNIQUE REFERENCES candidates(id),slug TEXT UNIQUE NOT NULL,published TEXT,published_version INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS drafts(id TEXT PRIMARY KEY,term_id TEXT REFERENCES terms(id),data TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 1,updated_at TEXT NOT NULL);
 CREATE UNIQUE INDEX IF NOT EXISTS single_draft ON drafts(term_id);
 CREATE TABLE IF NOT EXISTS versions(id TEXT PRIMARY KEY,term_id TEXT REFERENCES terms(id),version INTEGER NOT NULL,data TEXT NOT NULL,created_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,kind TEXT NOT NULL,target_id TEXT NOT NULL,status TEXT NOT NULL,error TEXT,result TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
 CREATE UNIQUE INDEX IF NOT EXISTS active_job ON jobs(kind,target_id) WHERE status IN ('queued','running');
 CREATE TABLE IF NOT EXISTS feedback(id TEXT PRIMARY KEY,term_id TEXT,kind TEXT NOT NULL,message TEXT,query TEXT,created_at TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'new');
 CREATE TABLE IF NOT EXISTS search_misses(query TEXT PRIMARY KEY,count INTEGER NOT NULL,last_seen TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS candidate_origins(candidate_id TEXT PRIMARY KEY REFERENCES candidates(id),kind TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS user_requests(id TEXT PRIMARY KEY,query_key TEXT UNIQUE NOT NULL,term TEXT NOT NULL,candidate_id TEXT NOT NULL REFERENCES candidates(id),contexts TEXT NOT NULL DEFAULT '[]',count INTEGER NOT NULL DEFAULT 1,answer TEXT,created_at TEXT NOT NULL,last_seen TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS corrections(id TEXT PRIMARY KEY,candidate_id TEXT NOT NULL REFERENCES candidates(id),term_id TEXT,term TEXT NOT NULL,original TEXT NOT NULL,proposed TEXT NOT NULL,reason TEXT NOT NULL,created_at TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'new');
 CREATE TABLE IF NOT EXISTS ai_entries(term_id TEXT PRIMARY KEY REFERENCES terms(id),data TEXT NOT NULL,generated_at TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1);
 CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY,csrf TEXT NOT NULL,expires INTEGER NOT NULL);
 `);
    // Additive migration keeps existing correction records and old extension clients usable.
    const correctionColumns = new Set(
      this.all("PRAGMA table_info(corrections)").map((c) => c.name),
    );
    for (const name of ["issue_type", "context", "sense"]) {
      if (!correctionColumns.has(name))
        this.db.exec(
          `ALTER TABLE corrections ADD COLUMN ${name} TEXT NOT NULL DEFAULT '${name === "issue_type" ? "other" : ""}'`,
        );
    }
    initMetrics(this);
  }
  get(sql, ...p) {
    return this.db.prepare(sql).get(...p);
  }
  all(sql, ...p) {
    return this.db.prepare(sql).all(...p);
  }
  run(sql, ...p) {
    return this.db.prepare(sql).run(...p);
  }
  transaction(f) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      let v = f();
      this.db.exec("COMMIT");
      return v;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  addCandidate(raw, post_id) {
    const v = termInput.parse(raw),
      identity = clean(v.name) + "::" + clean(v.sense);
    let row = this.get("SELECT * FROM candidates WHERE identity=?", identity);
    if (!row) {
      const id = uid();
      this.run(
        "INSERT INTO candidates VALUES(?,?,?,?,?,?)",
        id,
        v.name,
        v.sense,
        identity,
        JSON.stringify(v),
        stamp(),
      );
      row = { id };
    } else {
      const old = JSON.parse(row.data);
      old.aliases = [...new Set([...old.aliases, ...v.aliases])];
      this.run(
        "UPDATE candidates SET data=? WHERE id=?",
        JSON.stringify(old),
        row.id,
      );
    }
    if (post_id)
      this.run("INSERT OR IGNORE INTO evidence VALUES(?,?)", row.id, post_id);
    return row.id;
  }
  recordDemand(term, context = "") {
    return this.transaction(() => {
      const key = clean(term);
      let request = this.get(
        "SELECT * FROM user_requests WHERE query_key=?",
        key,
      );
      if (!request) {
        const matches = this.all("SELECT * FROM candidates").filter((c) => {
          const v = JSON.parse(c.data);
          return [v.name, ...(v.aliases || [])].some((n) => clean(n) === key);
        });
        const candidate_id =
          matches.length === 1
            ? matches[0].id
            : this.addCandidate({ name: term, sense: "用户查询 · 待确认语境" });
        if (matches.length !== 1)
          this.run(
            "INSERT OR IGNORE INTO candidate_origins VALUES(?,'user_request')",
            candidate_id,
          );
        const id = uid(),
          at = stamp();
        this.run(
          "INSERT INTO user_requests(id,query_key,term,candidate_id,contexts,created_at,last_seen) VALUES(?,?,?,?,?,?,?)",
          id,
          key,
          term,
          candidate_id,
          JSON.stringify(context ? [context] : []),
          at,
          at,
        );
        request = this.get("SELECT * FROM user_requests WHERE id=?", id);
      } else {
        const contexts = JSON.parse(request.contexts);
        if (context && !contexts.includes(context)) contexts.push(context);
        this.run(
          "UPDATE user_requests SET count=count+1,contexts=?,last_seen=? WHERE id=?",
          JSON.stringify(contexts.slice(-5)),
          stamp(),
          request.id,
        );
      }
      return request;
    });
  }
  recordDemandAnswer(id, answer) {
    return this.transaction(() => {
      const req = this.get("SELECT * FROM user_requests WHERE id=?", id);
      this.run(
        "UPDATE user_requests SET answer=? WHERE id=?",
        JSON.stringify(answer),
        id,
      );
      if (answer.uncertain || /无法判断|无法确定|无法识别/.test(answer.meaning))
        return null;
      const original = JSON.parse(
        this.get("SELECT data FROM candidates WHERE id=?", req.candidate_id)
          .data,
      );
      const sense = (answer.sense || answer.meaning).slice(0, 100);
      const base = {
        name: original.name,
        sense,
        aliases: original.aliases || [],
        category: answer.category || original.category,
        kind: answer.kind || original.kind,
      };
      const identity = clean(base.name) + "::" + clean(sense);
      let candidate = this.get(
        "SELECT id FROM candidates WHERE identity=?",
        identity,
      );
      if (
        !candidate &&
        original.sense === "用户查询 · 待确认语境" &&
        !this.get("SELECT id FROM terms WHERE candidate_id=?", req.candidate_id)
      ) {
        this.run(
          "UPDATE candidates SET sense=?,identity=?,data=? WHERE id=?",
          sense,
          identity,
          JSON.stringify(base),
          req.candidate_id,
        );
        candidate = { id: req.candidate_id };
      }
      if (!candidate) {
        const candidate_id = this.addCandidate(base);
        this.run(
          "INSERT OR IGNORE INTO candidate_origins VALUES(?,'user_request')",
          candidate_id,
        );
        candidate = { id: candidate_id };
      }
      this.run(
        "UPDATE user_requests SET candidate_id=? WHERE id=?",
        candidate.id,
        id,
      );
      const term = this.ensureTerm(candidate.id);
      const content = contentSchema.parse({
        ...base,
        chinese_name: answer.meaning,
        full_name: answer.full_name || "",
        summary: answer.summary.slice(0, 300),
        explanation: answer.summary,
        where_seen: sense,
        example: answer.example || "暂无可靠例子。",
        confusion: answer.caveat || "",
        tone: "",
        official_url: "",
        related_slugs: [],
        references: [],
        verified_at: "",
      });
      this.run(
        "INSERT OR IGNORE INTO ai_entries(term_id,data,generated_at) VALUES(?,?,?)",
        term.id,
        JSON.stringify(content),
        stamp(),
      );
      // Never replace a reviewed version or an existing AI meaning with a new generation.
      return this.libraryTerms().find((t) => t.id === term.id) || null;
    });
  }
  aiEntries(includeInactive = false) {
    return this.all(
      "SELECT a.*,t.slug,t.candidate_id,t.published_version,t.published FROM ai_entries a JOIN terms t ON t.id=a.term_id ORDER BY a.generated_at DESC",
    )
      .filter(
        (r) =>
          includeInactive ||
          (r.active && !r.published && r.published_version === 0),
      )
      .map((r) => ({
        ...JSON.parse(r.data),
        id: r.term_id,
        slug: r.slug,
        candidate_id: r.candidate_id,
        generated_at: r.generated_at,
        review_status: r.published ? "reviewed" : "ai",
        active: Boolean(r.active),
        superseded: r.published_version > 0,
        verified_at: "",
      }));
  }
  libraryTerms() {
    return [
      ...this.publicTerms().map((t) => ({ ...t, review_status: "reviewed" })),
      ...this.aiEntries(),
    ];
  }
  requests() {
    return this.all(
      "SELECT * FROM user_requests ORDER BY last_seen DESC LIMIT 500",
    ).map((r) => ({
      ...r,
      contexts: JSON.parse(r.contexts),
      answer: r.answer ? JSON.parse(r.answer) : null,
    }));
  }
  importPosts(raw) {
    const data = importSchema.parse(raw);
    return this.transaction(() => {
      let added = 0,
        duplicates = 0,
        unranked = 0,
        skipped = 0;
      const candidate_ids = new Set();
      for (const p of data.posts) {
        if (p.is_repost) {
          skipped++;
          continue;
        }
        const hash = createHash("sha256").update(clean(p.text)).digest("hex");
        const existing = this.get(
          "SELECT post_id FROM posts WHERE post_id=? OR text_hash=?",
          p.post_id,
          hash,
        );
        let id = p.post_id;
        if (existing) {
          duplicates++;
          id = existing.post_id;
        } else {
          const score = [p.likes, p.reposts, p.replies].some((x) => x === null)
            ? null
            : p.likes + p.reposts + p.replies;
          if (score === null) unranked++;
          this.run(
            "INSERT INTO posts VALUES(?,?,?,?,?)",
            id,
            p.thread_id || id,
            hash,
            JSON.stringify(p),
            score,
          );
          added++;
        }
        for (const t of p.terms) candidate_ids.add(this.addCandidate(t, id));
      }
      return {
        added,
        duplicates,
        unranked,
        skipped,
        candidates: candidate_ids.size,
      };
    });
  }
  candidates() {
    return this.all(
      `SELECT c.*,MAX(p.score) AS max_score,COUNT(DISTINCT p.thread_id) AS source_count FROM candidates c LEFT JOIN evidence e ON e.candidate_id=c.id LEFT JOIN posts p ON p.post_id=e.post_id GROUP BY c.id ORDER BY max_score DESC,source_count DESC,c.created_at`,
    ).map((x) => ({
      ...JSON.parse(x.data),
      id: x.id,
      max_score: x.max_score,
      source_count: x.source_count,
      term:
        this.get(
          "SELECT id,slug,published_version,published IS NOT NULL AS is_published FROM terms WHERE candidate_id=?",
          x.id,
        ) || null,
      origin:
        this.get(
          "SELECT kind FROM candidate_origins WHERE candidate_id=?",
          x.id,
        )?.kind || "x_sample",
      sources: this.sources(x.id),
    }));
  }
  sources(id) {
    return this.all(
      "SELECT p.* FROM posts p JOIN evidence e ON e.post_id=p.post_id WHERE e.candidate_id=? ORDER BY p.score DESC",
      id,
    ).map((x) => ({ ...JSON.parse(x.data), score: x.score }));
  }
  ensureTerm(candidate_id) {
    const c = this.get("SELECT * FROM candidates WHERE id=?", candidate_id);
    if (!c) throw Object.assign(new Error("候选词不存在"), { status: 404 });
    let t = this.get("SELECT * FROM terms WHERE candidate_id=?", candidate_id);
    if (!t) {
      const id = uid();
      let base =
        clean(c.name)
          .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "-")
          .replace(/^-|-$/g, "") || "term";
      const slug = base + "-" + id.slice(0, 8);
      this.run(
        "INSERT INTO terms VALUES(?,?,?,?,?,?)",
        id,
        candidate_id,
        slug,
        null,
        0,
        stamp(),
      );
      t = this.get("SELECT * FROM terms WHERE id=?", id);
    }
    return t;
  }
  saveDraft(term_id, raw, revision) {
    const data = contentSchema.parse(raw);
    if (!this.get("SELECT id FROM terms WHERE id=?", term_id))
      throw Object.assign(new Error("词目不存在"), { status: 404 });
    const existing = this.get("SELECT * FROM drafts WHERE term_id=?", term_id);
    if (existing) {
      if (revision !== existing.revision)
        throw Object.assign(
          new Error("草稿已更新，请刷新后重试，避免覆盖修改"),
          { status: 409 },
        );
      this.run(
        "UPDATE drafts SET data=?,revision=revision+1,updated_at=? WHERE id=?",
        JSON.stringify(data),
        stamp(),
        existing.id,
      );
      return existing.id;
    }
    if (revision != null)
      throw Object.assign(new Error("草稿状态已变化，请刷新"), { status: 409 });
    const id = uid();
    this.run(
      "INSERT INTO drafts VALUES(?,?,?,1,?)",
      id,
      term_id,
      JSON.stringify(data),
      stamp(),
    );
    return id;
  }
  drafts() {
    return this.all(
      "SELECT d.*,t.slug,t.candidate_id,t.published_version FROM drafts d JOIN terms t ON t.id=d.term_id ORDER BY d.updated_at DESC",
    ).map((x) => ({
      ...x,
      data: JSON.parse(x.data),
      origin:
        this.get(
          "SELECT kind FROM candidate_origins WHERE candidate_id=?",
          x.candidate_id,
        )?.kind || "x_sample",
      sources: this.sources(x.candidate_id),
    }));
  }
  publish(id, revision, confirmed) {
    return this.transaction(() => {
      const d = this.get("SELECT * FROM drafts WHERE id=?", id);
      if (!d) throw Object.assign(new Error("草稿不存在"), { status: 404 });
      if (d.revision !== revision)
        throw Object.assign(new Error("草稿已更新，请重新预览"), {
          status: 409,
        });
      const data = contentSchema.parse(JSON.parse(d.data));
      if (
        !confirmed ||
        !data.references.length ||
        data.references.some((x) => !x.checked) ||
        !data.verified_at ||
        data.verified_at > shanghaiDate()
      )
        throw Object.assign(
          new Error("发布前请核验全部参考来源、填写核验日期并确认人工审核"),
          { status: 400 },
        );
      const t = this.get("SELECT * FROM terms WHERE id=?", d.term_id),
        sources = this.sources(t.candidate_id);
      const userRequested =
        this.get(
          "SELECT kind FROM candidate_origins WHERE candidate_id=?",
          t.candidate_id,
        )?.kind === "user_request";
      if (
        !userRequested &&
        (!sources.length || !sources.some((x) => x.score !== null))
      )
        throw Object.assign(new Error("首批词目需要可排序的真实 X 来源证据"), {
          status: 400,
        });
      const version = t.published_version + 1;
      this.run(
        "INSERT INTO versions VALUES(?,?,?,?,?)",
        uid(),
        t.id,
        version,
        JSON.stringify(data),
        stamp(),
      );
      this.run(
        "UPDATE terms SET published=?,published_version=?,updated_at=? WHERE id=?",
        JSON.stringify(data),
        version,
        stamp(),
        t.id,
      );
      this.run("DELETE FROM drafts WHERE id=?", id);
      return { id: t.id, slug: t.slug, version };
    });
  }
  publicTerms() {
    return this.all(
      "SELECT * FROM terms WHERE published IS NOT NULL ORDER BY updated_at DESC",
    ).map((t) => ({
      ...JSON.parse(t.published),
      id: t.id,
      slug: t.slug,
      version: t.published_version,
      discovered_at: this.sources(t.candidate_id).map((p) => ({
        url: p.url,
        author: p.author,
      })),
    }));
  }
  editPublished(id) {
    const t = this.get("SELECT * FROM terms WHERE id=?", id);
    if (!t?.published)
      throw Object.assign(new Error("已发布词目不存在"), { status: 404 });
    const d = this.get("SELECT id FROM drafts WHERE term_id=?", id);
    if (d) return d.id;
    const v = JSON.parse(t.published);
    v.verified_at = "";
    v.references = v.references.map((r) => ({ ...r, checked: false }));
    return this.saveDraft(id, v);
  }
  restore(id, version) {
    const old = this.get(
      "SELECT data FROM versions WHERE term_id=? AND version=?",
      id,
      version,
    );
    if (!old) throw Object.assign(new Error("历史版本不存在"), { status: 404 });
    if (this.get("SELECT id FROM drafts WHERE term_id=?", id))
      throw Object.assign(new Error("已有草稿，请先处理，避免覆盖"), {
        status: 409,
      });
    const v = JSON.parse(old.data);
    v.verified_at = "";
    v.references = v.references.map((r) => ({ ...r, checked: false }));
    return this.saveDraft(id, v);
  }
  close() {
    this.db.close();
  }
}
export { searchTerms } from "../shared/search.mjs";
