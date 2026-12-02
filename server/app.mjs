import { metricsSummary, trackLookup } from "./metrics.mjs";
import express from "express";
import {
  randomBytes,
  createHash,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { feedbackSchema, contentSchema, termInput } from "./schema.mjs";
import { stamp, uid, searchTerms } from "./store.mjs";
import { demoTerms } from "./demo.mjs";
import { withSeed } from "./seed.mjs";
import { queue, blankContent } from "./ai.mjs";
import { registerContributions } from "./contributions.mjs";
import { registerExtension, extensionOrigin } from "./extension.mjs";
import { createReferenceService, referenceSites } from "./references.mjs";
const hash = (t) => createHash("sha256").update(t).digest("hex");
export function createApp(store, config) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", config.trustProxy || false);
  const salt = randomBytes(16),
    passwordHash = scryptSync(config.password, salt, 64);
  const buckets = new Map();
  function limit(key, max, ms) {
    const now = Date.now();
    if (buckets.size > 10000) {
      for (const [k, v] of buckets) if (v.until < now) buckets.delete(k);
    }
    let b = buckets.get(key);
    if (!b || b.until < now) b = { count: 0, until: now + ms };
    b.count++;
    buckets.set(key, b);
    return b.count <= max;
  }
  app.use((req, res, next) => {
    res.set({
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "X-Frame-Options": "DENY",
      "Content-Security-Policy":
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    });
    const extensionRequest =
      req.path.startsWith("/api/extension/") &&
      extensionOrigin(req.headers.origin);
    if (extensionRequest) {
      res.set({
        "Access-Control-Allow-Origin": req.headers.origin,
        Vary: "Origin",
        "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
      });
      if (req.method === "OPTIONS") return res.sendStatus(204);
    }
    if (req.path.startsWith("/api/")) res.set("Cache-Control", "no-store");
    if (
      !["GET", "HEAD", "OPTIONS"].includes(req.method) &&
      req.headers.origin &&
      req.headers.origin !== config.origin &&
      !extensionRequest
    )
      return res.status(403).json({ error: "请求来源不允许" });
    next();
  });
  app.use(express.json({ limit: "3mb" }));
  app.use("/api/admin", (req, res, next) => {
    const cookie = (req.headers.cookie || "")
      .split(";")
      .map((s) => s.trim())
      .find((s) => s.startsWith("term_session="))
      ?.slice(13);
    const sess = cookie
      ? store.get(
          "SELECT * FROM sessions WHERE token_hash=? AND expires>?",
          hash(cookie),
          Date.now(),
        )
      : null;
    if (!sess) return res.status(401).json({ error: "请先登录管理员账号" });
    if (
      !["GET", "HEAD"].includes(req.method) &&
      req.headers["x-csrf-token"] !== sess.csrf
    )
      return res.status(403).json({ error: "会话已变化，请重新登录" });
    req.session = sess;
    next();
  });
  const cookieOptions = {
    httpOnly: true,
    sameSite: "strict",
    secure: config.secure,
    path: "/",
    maxAge: 8 * 3600000,
  };
  app.post("/api/login", (req, res) => {
    if (!limit("login:" + req.ip, 10, 900000))
      return res.status(429).json({ error: "尝试过多，请稍后再试" });
    const p = z
      .object({ password: z.string().max(256) })
      .parse(req.body).password;
    const ok = timingSafeEqual(scryptSync(p, salt, 64), passwordHash);
    if (!ok) return res.status(401).json({ error: "密码不正确" });
    const token = randomBytes(32).toString("hex"),
      csrf = randomBytes(24).toString("hex");
    store.run("DELETE FROM sessions WHERE expires<?", Date.now());
    store.run(
      "INSERT INTO sessions VALUES(?,?,?)",
      hash(token),
      csrf,
      Date.now() + cookieOptions.maxAge,
    );
    res.cookie("term_session", token, cookieOptions).json({ csrf });
  });
  app.get("/api/admin/session", (req, res) =>
    res.json({
      csrf: req.session.csrf,
      ai_configured: Boolean(config.aiKey && config.aiModel),
      demo_enabled: config.demo,
      stats: {
        posts: store.get("SELECT COUNT(*) n FROM posts").n,
        published: store.publicTerms().length,
        candidates: store.get("SELECT COUNT(*) n FROM candidates").n,
        drafts: store.get("SELECT COUNT(*) n FROM drafts").n,
      },
    }),
  );
  app.post("/api/admin/logout", (req, res) => {
    store.run(
      "DELETE FROM sessions WHERE token_hash=?",
      req.session.token_hash,
    );
    res
      .clearCookie("term_session", { ...cookieOptions, maxAge: undefined })
      .json({ ok: true });
  });
  function publicData() {
    const rows = store
      .publicTerms()
      .map((t) => ({ ...t, review_status: "reviewed" }));
    const demo = config.demo && !rows.length;
    return {
      terms: demo ? demoTerms : config.seed ? withSeed(rows) : rows,
      demo,
    };
  }
  registerExtension(app, store, config, publicData, limit);
  registerContributions(app, store, publicData, limit);
  app.get("/api/admin/usage", (req, res) => {
    const range = z
      .enum(["today", "7", "30", "all"])
      .parse(req.query.range || "7");
    res.json(metricsSummary(store, range));
  });
  const listInput = z.object({
    q: z.string().max(120).default(""),
    category: z.string().max(100).default(""),
    view: z.literal("list").optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
    offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  });
  function listTerms(input, res) {
    const timer = { at: new Date().toISOString(), clock: performance.now() };
    const {
      q,
      category: cat,
      view,
      limit: size,
      offset,
    } = listInput.parse(input);
    const { terms, demo } = publicData();
    const items = searchTerms(terms, q, cat);
    if (q.trim() && items.length)
      trackLookup(
        store,
        res,
        "website_search",
        demo ? "demo" : "library",
        timer,
      );
    const page = items.slice(offset, size ? offset + size : undefined);
    res.json({
      items:
        view === "list"
          ? page.map(
              ({
                id,
                slug,
                name,
                full_name,
                chinese_name,
                summary,
                sense,
                category,
                demo,
                review_status,
              }) => ({
                id,
                slug,
                name,
                full_name,
                chinese_name,
                summary,
                sense,
                category,
                demo,
                review_status,
              }),
            )
          : page,
      demo,
      total: terms.length,
      matched: items.length,
      ai_available: Boolean(config.publicAI && config.aiKey && config.aiModel),
      categories: [...new Set(terms.map((t) => t.category))],
    });
  }
  app.get("/api/terms", (req, res) => listTerms(req.query, res));
  app.post("/api/search", (req, res) => listTerms(req.body, res));
  app.get("/api/terms/:slug", (req, res) => {
    const { terms, demo } = publicData();
    const t = terms.find((x) => x.slug === req.params.slug);
    if (!t) return res.status(404).json({ error: "词目尚未发布或已下架" });
    res.json({
      item: t,
      demo,
      related: terms.filter((x) => t.related_slugs.includes(x.slug)),
    });
  });
  app.post("/api/feedback", (req, res) => {
    if (!limit("feedback:" + req.ip, 20, 3600000))
      return res.status(429).json({ error: "提交过于频繁，请稍后再试" });
    const d = feedbackSchema.parse(req.body);
    if (d.website) return res.json({ ok: true });
    if (
      d.kind !== "missing" &&
      !publicData().terms.some((t) => t.id === d.term_id)
    )
      return res.status(400).json({ error: "词目不存在" });
    store.run(
      "INSERT INTO feedback VALUES(?,?,?,?,?,?,'new')",
      uid(),
      d.term_id,
      d.kind,
      d.message,
      d.query,
      stamp(),
    );
    res.status(201).json({ ok: true });
  });
  const references = createReferenceService({
    fetchImpl: config.referenceFetch,
    userAgent:
      config.referenceUserAgent ||
      `TermClear/0.1 (${config.origin}; source-review)`,
  });
  app.post("/api/admin/reference-search", async (req, res) => {
    const input = z
      .object({
        query: z.string().trim().min(1).max(120),
        scope: z.enum(["all", "wikipedia", "wiktionary"]).default("all"),
      })
      .parse(req.body);
    if (!limit("reference-search:" + req.session.token_hash, 12, 60000))
      return res.status(429).json({ error: "查找过于频繁，请一分钟后重试" });
    res.json(await references.search(input));
  });
  app.post("/api/admin/reference-detail", async (req, res) => {
    const input = z
      .object({
        site: z.enum(Object.keys(referenceSites)),
        page_id: z.number().int().positive().safe(),
        query: z.string().max(120).default(""),
      })
      .parse(req.body);
    if (!limit("reference-detail:" + req.session.token_hash, 40, 60000))
      return res.status(429).json({ error: "读取过于频繁，请一分钟后重试" });
    try {
      res.json(await references.detail(input));
    } catch (e) {
      res.status(502).json({
        error: /限流|超时|过长|较多|移除|不可用/.test(e.message)
          ? e.message
          : "暂时无法读取资料，请重试或打开原文",
      });
    }
  });
  app.get("/api/admin/candidates", (req, res) =>
    res.json({ items: store.candidates() }),
  );
  app.post("/api/admin/candidates", (req, res) => {
    const id = store.addCandidate(termInput.parse(req.body));
    res.status(201).json({ id });
  });
  app.get("/api/admin/posts", (req, res) =>
    res.json({
      items: store
        .all("SELECT * FROM posts ORDER BY score DESC")
        .map((x) => ({ ...JSON.parse(x.data), score: x.score })),
    }),
  );
  app.post("/api/admin/import", (req, res) =>
    res.json(store.importPosts(req.body)),
  );
  app.post("/api/admin/generate", (req, res) => {
    const v = z
      .object({ kind: z.enum(["draft", "extract"]), target_id: z.string() })
      .parse(req.body);
    const row = store.get(
      v.kind === "draft"
        ? "SELECT id FROM candidates WHERE id=?"
        : "SELECT post_id FROM posts WHERE post_id=?",
      v.target_id,
    );
    if (!row) return res.status(404).json({ error: "目标不存在" });
    if (v.kind === "draft") {
      const t = store.get(
        "SELECT id FROM terms WHERE candidate_id=?",
        v.target_id,
      );
      if (t && store.get("SELECT id FROM drafts WHERE term_id=?", t.id))
        return res
          .status(409)
          .json({ error: "已有草稿，请直接编辑，生成不会覆盖它" });
    }
    res.status(202).json({ job_id: queue(store, v.kind, v.target_id) });
  });
  app.get("/api/admin/jobs", (req, res) =>
    res.json({
      items: store.all("SELECT * FROM jobs ORDER BY created_at DESC LIMIT 100"),
    }),
  );
  app.post("/api/admin/jobs/:id/retry", (req, res) => {
    const j = store.get("SELECT * FROM jobs WHERE id=?", req.params.id);
    if (!j || j.status !== "failed")
      return res.status(409).json({ error: "只能重试失败任务" });
    res.status(202).json({ job_id: queue(store, j.kind, j.target_id) });
  });
  app.get("/api/admin/drafts", (req, res) =>
    res.json({ items: store.drafts() }),
  );
  app.post("/api/admin/candidates/:id/draft", (req, res) => {
    const t = store.ensureTerm(req.params.id),
      d = store.get("SELECT id FROM drafts WHERE term_id=?", t.id);
    if (d) return res.json({ id: d.id });
    if (t.published) return res.json({ id: store.editPublished(t.id) });
    const c = JSON.parse(
      store.get("SELECT data FROM candidates WHERE id=?", req.params.id).data,
    );
    const ai = store.get("SELECT data FROM ai_entries WHERE term_id=?", t.id);
    res.status(201).json({
      id: store.saveDraft(t.id, ai ? JSON.parse(ai.data) : blankContent(c)),
    });
  });
  app.put("/api/admin/drafts/:id", (req, res) => {
    const v = z
      .object({ revision: z.number().int(), data: contentSchema })
      .parse(req.body);
    const d = store.get("SELECT * FROM drafts WHERE id=?", req.params.id);
    if (!d) return res.status(404).json({ error: "草稿不存在" });
    store.saveDraft(d.term_id, v.data, v.revision);
    res.json({ ok: true });
  });
  app.post("/api/admin/drafts/:id/publish", (req, res) => {
    const v = z
      .object({ revision: z.number().int(), review_confirmed: z.literal(true) })
      .parse(req.body);
    res.json(store.publish(req.params.id, v.revision, v.review_confirmed));
  });
  app.get("/api/admin/published", (req, res) =>
    res.json({ items: store.publicTerms() }),
  );
  app.post("/api/admin/terms/:id/edit", (req, res) =>
    res.json({ id: store.editPublished(req.params.id) }),
  );
  app.post("/api/admin/terms/:id/unpublish", (req, res) => {
    const r = store.run(
      "UPDATE terms SET published=NULL,updated_at=? WHERE id=?",
      stamp(),
      req.params.id,
    );
    if (!r.changes) return res.status(404).json({ error: "词目不存在" });
    res.json({ ok: true });
  });
  app.get("/api/admin/terms/:id/versions", (req, res) =>
    res.json({
      items: store
        .all(
          "SELECT version,created_at,data FROM versions WHERE term_id=? ORDER BY version DESC",
          req.params.id,
        )
        .map((x) => ({ ...x, data: JSON.parse(x.data) })),
    }),
  );
  app.post("/api/admin/terms/:id/restore", (req, res) => {
    const v = z.object({ version: z.number().int().min(1) }).parse(req.body);
    res.json({ id: store.restore(req.params.id, v.version) });
  });
  app.get("/api/admin/history", (req, res) =>
    res.json({
      items: store.all(
        "SELECT id,slug,published_version,published IS NOT NULL AS is_published FROM terms WHERE published_version>0 ORDER BY updated_at DESC",
      ),
    }),
  );
  app.get("/api/admin/search-misses", (req, res) =>
    res.json({
      items: store.all(
        "SELECT * FROM search_misses ORDER BY count DESC,last_seen DESC LIMIT 100",
      ),
    }),
  );
  app.get("/api/admin/feedback", (req, res) =>
    res.json({
      items: store.all(
        "SELECT * FROM feedback ORDER BY created_at DESC LIMIT 500",
      ),
    }),
  );
  app.post("/api/admin/feedback/:id/resolve", (req, res) => {
    store.run(
      "UPDATE feedback SET status='resolved' WHERE id=?",
      req.params.id,
    );
    res.json({ ok: true });
  });
  app.get("/api/health", (req, res) => res.json({ ok: true }));
  app.use("/api", (req, res) => res.status(404).json({ error: "接口不存在" }));
  const client = resolve(config.clientDir || "dist/client");
  if (existsSync(client)) {
    app.use(
      "/assets",
      express.static(resolve(client, "assets"), {
        immutable: true,
        maxAge: "1y",
      }),
    );
    app.use(express.static(client, { index: false }));
    app.get(/.*/, (req, res) => res.sendFile(resolve(client, "index.html")));
  }
  app.use((err, req, res, next) => {
    if (err.name === "ZodError")
      return res.status(400).json({
        error: err.issues
          .map((x) => `${x.path.join(".")}: ${x.message}`)
          .slice(0, 8)
          .join("；"),
      });
    if (err.type === "entity.too.large")
      return res.status(413).json({ error: "导入文件过大，请分批导入" });
    if (err instanceof SyntaxError && "body" in err)
      return res.status(400).json({ error: "JSON 格式不正确" });
    res
      .status(err.status || 500)
      .json({ error: err.status ? err.message : "操作失败，请检查服务日志" });
    if (!err.status) console.error("Request failed:", err.message);
  });
  return app;
}
