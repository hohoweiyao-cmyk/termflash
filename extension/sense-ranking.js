// Advisory only: compare existing definitions; never create or rewrite a meaning.
const normalize = (value) =>
  String(value || "")
    .normalize("NFKC")
    .toLowerCase();
const segmenter = new Intl.Segmenter("zh", { granularity: "word" });
const stop = new Set(
  "the a an of to and or for with in on is are it this that from as by be used use using you your we can not 一个 一种 这个 那个 用于 使用 通过 可以 进行 就是 不是 以及 处理 提供 支持 功能 工具 软件 服务 内容 信息 用户 系统".split(
    " ",
  ),
);
const words = (text) =>
  new Set(
    [...segmenter.segment(normalize(text))]
      .filter(
        (s) => s.isWordLike && s.segment.length > 1 && !stop.has(s.segment),
      )
      .map((s) => s.segment),
  );
// Bilingual domain cues bridge English posts and Chinese definitions. These are
// shared concepts, not term-specific rules or proof that an interpretation is right.
const concepts = [
  /\b(?:llm|gpt|prompt|prompts|inference|tokenizer|tokenization|language models?)\b|语言模型|大模型|词元|分词|提示词|推理|上下文窗口/u,
  /\b(?:oauth|bearer|authentication|authorization|credential|credentials|login|log in|sign in|access token)\b|身份验证|认证|鉴权|登录|登陆|访问令牌|权限|凭证/u,
  /\b(?:crypto|cryptocurrency|blockchain|ethereum|bitcoin|wallet|airdrop|defi)\b|区块链|加密货币|代币|链上|钱包|空投/u,
  /\b(?:mouse|pointer|caret|click|cursor position)\b|鼠标|光标|指针|点击|插入点/u,
  /\b(?:ide|editor|codebase|coding|programming|debug|compiler)\b|编辑器|编程|代码库|写代码|调试|编译器/u,
  /\b(?:database|sql|query|queries|rows|pagination)\b|数据库|查询|数据行|分页|游标/u,
  /\b(?:network|proxy|dns|ip address|routing)\b|网络|代理服务器|域名解析|路由|ip地址/u,
  /\b(?:subscription|billing|renewal|monthly plan)\b|订阅|续费|月费|套餐/u,
  /\b(?:container|containers|docker|kubernetes|cluster|deployment)\b|容器|集群|部署/u,
  /\b(?:social|followers|repost|retweet|timeline)\b|社交|粉丝|转发|时间线/u,
];

export function recommendSense(items, context, term = "") {
  if (!Array.isArray(items) || items.length < 2) return null;
  const text = normalize(String(context || "").slice(0, 600)).trim();
  if (!text) return null;
  const excluded = words([term, ...items.map((t) => t.name)].join(" "));
  const contextWords = words(text);
  const documents = items.map((t) =>
    normalize(
      [t.sense, t.chinese_name, t.full_name, t.summary]
        .filter(Boolean)
        .join(" "),
    ),
  );
  const tokens = documents.map(words);
  const scores = items.map(() => 0);
  // Only signals that distinguish candidates count. Shared generic words, the
  // selected term itself, and mentions in caveats/examples cannot win a ranking.
  for (const token of contextWords) {
    if (excluded.has(token)) continue;
    const matching = tokens
      .map((set, i) => (set.has(token) ? i : -1))
      .filter((i) => i >= 0);
    if (matching.length !== 1) continue;
    scores[matching[0]] += 2;
  }
  for (const cue of concepts) {
    if (!cue.test(text)) continue;
    const matching = documents
      .map((doc, i) => (cue.test(doc) ? i : -1))
      .filter((i) => i >= 0);
    if (matching.length === 1) scores[matching[0]] += 4;
  }
  const ranked = scores
    .map((score, i) => ({ score, i }))
    .sort((a, b) => b.score - a.score);
  const first = ranked[0],
    next = ranked[1];
  if (first.score < 4 || first.score - next.score < 2 || !items[first.i].id)
    return null;
  return { recommended_id: items[first.i].id, method: "context-cues-v1" };
}
