import { z } from "zod";
import { uid, stamp } from "./store.mjs";
import { clean } from "./schema.mjs";
const wording = z.object({
  full_name: z.string().trim().max(250).default(""),
  meaning: z.string().trim().max(100).default(""),
  summary: z.string().trim().max(2000).default(""),
  example: z.string().trim().max(2000).default(""),
});
const correctionSchema = z
  .object({
    term: z.string().trim().min(1).max(100),
    term_id: z.string().max(150).default(""),
    original: wording.optional(),
    proposed: wording
      .extend({
        meaning: z.string().trim().min(1).max(100),
        summary: z.string().trim().min(1).max(2000),
      })
      .optional(),
    reason: z.string().trim().max(2000).default(""),
    website: z.string().max(200).default(""),
    issue_type: z
      .enum(["different_meaning", "incorrect", "example", "other"])
      .default("other"),
    context: z.string().trim().max(600).default(""),
    sense: z.string().trim().max(100).default(""),
  })
  .refine((v) => v.reason.length > 0 || v.proposed, {
    message: "请用一句话说明哪里不对，或填写建议的释义。",
    path: ["reason"],
  });
export function registerContributions(app, store, publicData, limit) {
  app.post("/api/extension/corrections", (req, res) => {
    if (!limit("correction:" + req.ip, 20, 3600000))
      return res.status(429).json({ error: "提交过于频繁，请稍后再试" });
    const data = correctionSchema.parse(req.body);
    if (data.website) return res.json({ ok: true });
    let candidate_id, selected;
    if (data.term_id) {
      const term = publicData().terms.find((t) => t.id === data.term_id);
      selected = term;
      if (!term)
        return res.status(400).json({ error: "词目不存在，请刷新解释后重试" });
      candidate_id = store.get(
        "SELECT candidate_id FROM terms WHERE id=?",
        term.id,
      )?.candidate_id;
    }
    if (!candidate_id && selected?.seed) {
      candidate_id = store.transaction(() => {
        const identity = clean(selected.name) + "::" + clean(selected.sense);
        const existing = store.get(
          "SELECT id FROM candidates WHERE identity=?",
          identity,
        );
        if (existing) return existing.id;
        const id = store.addCandidate(selected);
        store.run("INSERT INTO candidate_origins VALUES(?,'user_request')", id);
        return id;
      });
    }
    if (!candidate_id)
      candidate_id = store.recordDemand(data.term).candidate_id;
    const id = uid();
    store.run(
      "INSERT INTO corrections(id,candidate_id,term_id,term,original,proposed,reason,created_at,issue_type,context,sense) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
      id,
      candidate_id,
      data.term_id,
      selected?.name || data.term,
      JSON.stringify(
        data.original || {
          full_name: selected?.full_name || "",
          meaning: selected?.chinese_name || "",
          summary: selected?.summary || "",
          example: selected?.example || "",
        },
      ),
      JSON.stringify(data.proposed || {}),
      data.reason,
      stamp(),
      data.issue_type,
      data.context,
      selected?.sense || data.sense,
    );
    res.status(201).json({ ok: true });
  });
  app.get("/api/admin/requests", (req, res) =>
    res.json({ items: store.requests() }),
  );
  app.get("/api/admin/corrections", (req, res) =>
    res.json({
      items: store
        .all("SELECT * FROM corrections ORDER BY created_at DESC LIMIT 500")
        .map((r) => ({
          ...r,
          original: JSON.parse(r.original),
          proposed: JSON.parse(r.proposed),
        })),
    }),
  );
  app.post("/api/admin/corrections/:id/resolve", (req, res) => {
    if (
      !store.run(
        "UPDATE corrections SET status='resolved' WHERE id=?",
        req.params.id,
      ).changes
    )
      return res.status(404).json({ error: "建议不存在" });
    res.json({ ok: true });
  });
  app.get("/api/admin/ai-library", (req, res) =>
    res.json({ items: store.aiEntries(true) }),
  );
  app.post("/api/admin/ai-library/:id/visibility", (req, res) => {
    const { active } = z.object({ active: z.boolean() }).parse(req.body);
    if (
      !store.run(
        "UPDATE ai_entries SET active=? WHERE term_id=?",
        Number(active),
        req.params.id,
      ).changes
    )
      return res.status(404).json({ error: "AI 词目不存在" });
    res.json({ ok: true });
  });
}
