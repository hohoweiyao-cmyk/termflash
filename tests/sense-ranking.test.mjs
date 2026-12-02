import test from "node:test";
import assert from "node:assert/strict";
import { recommendSense } from "../extension/sense-ranking.js";
const items = [
  {
    id: "llm",
    name: "Token",
    sense: "AI 词元",
    chinese_name: "词元",
    summary: "语言模型处理文字的小单位。",
    confusion: "不同于访问令牌。",
    example: "登录应用查询余额。",
  },
  {
    id: "auth",
    name: "Token",
    sense: "访问令牌",
    chinese_name: "访问令牌",
    summary: "用于验证身份或权限的凭证。",
  },
  {
    id: "coin",
    name: "Token",
    sense: "区块链代币",
    chinese_name: "代币",
    summary: "区块链上的数字资产。",
  },
];
test("bilingual cues distinguish three existing Token meanings without modifying candidates", () => {
  const before = structuredClone(items);
  for (const [context, id] of [
    ["The LLM consumes Token for each prompt.", "llm"],
    ["语言模型的上下文窗口能放多少 Token？", "llm"],
    ["Use the bearer Token for OAuth authentication.", "auth"],
    ["登录请求要带 Token，后端验证权限。", "auth"],
    ["Transfer this Token to your Ethereum wallet.", "coin"],
    ["这个 Token 已在区块链上空投。", "coin"],
  ])
    assert.equal(
      recommendSense(items, context, "Token")?.recommended_id,
      id,
      context,
    );
  assert.deepEqual(items, before);
});
test("weak, absent, shared or conflicting evidence does not claim a preference", () => {
  for (const context of ["", "Token", "这个 Token 挺好用", "API", "LLM OAuth"])
    assert.equal(recommendSense(items, context, "Token"), null, context);
  assert.equal(recommendSense([items[0]], "LLM", "Token"), null);
  assert.equal(
    recommendSense(
      [items[0], { ...items[0], id: "same" }],
      "LLM prompt",
      "Token",
    ),
    null,
  );
  assert.equal(
    recommendSense(items, "x".repeat(600) + " OAuth", "Token"),
    null,
  );
});
test("ranking works across terms, excludes caveats and examples, and preserves word boundaries", () => {
  const cursor = [
    {
      id: "editor",
      name: "Cursor",
      sense: "AI 编辑器",
      summary: "帮助编写代码的编辑器。",
      confusion: "不同于鼠标光标。",
    },
    {
      id: "pointer",
      name: "Cursor",
      sense: "鼠标光标",
      summary: "屏幕上的指针。",
    },
  ];
  assert.equal(
    recommendSense(cursor, "Move your mouse and click the cursor.", "Cursor")
      .recommended_id,
    "pointer",
  );
  assert.equal(
    recommendSense(cursor, "Open the codebase in this IDE.", "Cursor")
      .recommended_id,
    "editor",
  );
  assert.equal(
    recommendSense(items, "walletsized bearers oauthish", "Token"),
    null,
  );
  assert.equal(recommendSense([items[0], items[2]], "登录权限", "Token"), null);
});
test("specific lexical evidence can rank a new domain without predefined term rules", () => {
  const bank = [
    { id: "river", name: "Bank", sense: "河岸", summary: "河流两侧的岸边。" },
    {
      id: "finance",
      name: "Bank",
      sense: "金融机构",
      summary: "办理存款和贷款的机构。",
    },
  ];
  assert.equal(
    recommendSense(bank, "去 Bank 办理存款和贷款。", "Bank").recommended_id,
    "finance",
  );
});
