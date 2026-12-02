import { z } from "zod";
export { clean } from "../shared/search.mjs";
const text = (n = 5000) => z.string().trim().max(n);
const required = (n = 5000) => text(n).min(1);
const link = z
  .string()
  .url()
  .refine(
    (v) => ["http:", "https:"].includes(new URL(v).protocol),
    "链接必须是 http 或 https",
  );
export const category = z.enum([
  "AI 与技术",
  "软件与平台",
  "网络基础",
  "账号与订阅",
  "社交与文化",
  "其他领域",
]);
export const kind = z.enum([
  "概念与缩写",
  "软件与平台",
  "功能名称",
  "社交表达",
]);
export const termInput = z.object({
  name: required(100),
  sense: required(100),
  aliases: z.array(required(100)).max(30).default([]),
  category: category.default("AI 与技术"),
  kind: kind.default("概念与缩写"),
});
export const contentSchema = termInput.extend({
  chinese_name: required(100),
  full_name: text(250).default(""),
  summary: required(300),
  explanation: required(),
  where_seen: required(1500),
  example: required(1500),
  confusion: text(1500).default(""),
  tone: text(500).default(""),
  official_url: z.union([z.literal(""), link]).default(""),
  related_slugs: z.array(required(150)).max(20).default([]),
  references: z
    .array(
      z.object({
        title: required(200),
        url: link,
        checked: z.boolean().default(false),
        provenance: z
          .object({
            site: z.enum([
              "zh_wikipedia",
              "en_wikipedia",
              "zh_wiktionary",
              "en_wiktionary",
            ]),
            page_id: z.number().int().positive().safe(),
            revision_id: z.number().int().positive().safe(),
            fetched_at: z.string().datetime(),
            article_url: link,
            license_url: link,
          })
          .optional(),
      }),
    )
    .max(20)
    .default([]),
  verified_at: z
    .union([
      z.literal(""),
      z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .refine(
          (v) =>
            !Number.isNaN(Date.parse(v)) &&
            new Date(v).toISOString().slice(0, 10) === v,
          "核验日期无效",
        ),
    ])
    .default(""),
});
export function samplingWindowStart(collectedAt) {
  const day = new Date(Date.parse(collectedAt) + 8 * 3600000)
    .toISOString()
    .slice(0, 10);
  return Date.parse(day + "T00:00:00+08:00") - 30 * 86400000;
}
const metric = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).nullable();
export const postSchema = z
  .object({
    post_id: z.string().regex(/^\d{5,30}$/),
    url: link.refine(
      (v) =>
        /^https:\/\/(?:x\.com|twitter\.com)\/(?:[A-Za-z0-9_]+|i)\/status\/\d+/.test(
          v,
        ),
      "需要 X 原帖链接",
    ),
    author: required(100),
    published_at: z.string().datetime({ offset: true }),
    collected_at: z.string().datetime({ offset: true }),
    thread_id: z
      .string()
      .regex(/^\d{5,30}$/)
      .optional(),
    text: required(20000),
    text_is_excerpt: z.boolean().default(false),
    likes: metric,
    reposts: metric,
    replies: metric,
    views: metric.optional().default(null),
    language_confirmed: z.literal(true),
    relevance_confirmed: z.literal(true),
    is_repost: z.boolean().default(false),
    terms: z.array(termInput).max(100).default([]),
  })
  .superRefine((p, ctx) => {
    if (new URL(p.url).pathname.split("/").pop() !== p.post_id)
      ctx.addIssue({ code: "custom", message: "链接中的帖子编号不一致" });
    const pub = Date.parse(p.published_at),
      at = Date.parse(p.collected_at);
    if (pub > at || pub < samplingWindowStart(p.collected_at))
      ctx.addIssue({
        code: "custom",
        message: "帖子须位于采集日前 30 天的北京时间范围内",
      });
    if (at > Date.now() + 300000)
      ctx.addIssue({ code: "custom", message: "采集时间不能在未来" });
  });
export const importSchema = z.object({
  posts: z.array(postSchema).min(1).max(500),
});
export const feedbackSchema = z
  .object({
    term_id: text(150).default(""),
    kind: z.enum(["understood", "unclear", "correction", "missing"]),
    message: text(2000).default(""),
    query: text(120).default(""),
    website: text(200).default(""),
  })
  .superRefine((v, c) => {
    if (["missing", "correction"].includes(v.kind) && !(v.message || v.query))
      c.addIssue({ code: "custom", message: "请填写词语或纠错内容" });
  });
