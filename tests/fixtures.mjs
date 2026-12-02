export const term = {
  name: "Token",
  sense: "AI 词元",
  aliases: ["词元"],
  category: "AI 与技术",
  kind: "概念与缩写",
};
export function postData(id = "1000001", extra = {}) {
  return {
    post_id: id,
    url: "https://x.com/test/status/" + id,
    author: "test",
    published_at: new Date(Date.now() - 86400000).toISOString(),
    collected_at: new Date().toISOString(),
    text: "独立测试样本 " + id,
    likes: 100,
    reposts: 20,
    replies: 5,
    views: 1000,
    language_confirmed: true,
    relevance_confirmed: true,
    terms: [term],
    ...extra,
  };
}
export const content = {
  ...term,
  chinese_name: "词元",
  full_name: "",
  summary: "模型处理文字的小单位。",
  explanation: "模型将文字拆成小单位处理。",
  where_seen: "模型计费说明",
  example: "输入和输出通常都计量词元。",
  confusion: "不同于访问令牌。",
  tone: "",
  official_url: "",
  related_slugs: [],
  references: [
    { title: "测试参考", url: "https://example.com/reference", checked: true },
  ],
  verified_at: new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date()),
};

export function publishTerm(store, name, overrides = {}) {
  const fields = { ...content, name, ...overrides };
  const request = store.recordDemand(name);
  const entry = store.recordDemandAnswer(request.id, {
    meaning: fields.chinese_name,
    sense: fields.sense,
    summary: fields.summary,
    example: fields.example,
    kind: fields.kind,
    category: fields.category,
  });
  const draft = store.saveDraft(entry.id, fields);
  store.publish(draft, 1, true);
  return store.publicTerms().find((item) => item.id === entry.id);
}
