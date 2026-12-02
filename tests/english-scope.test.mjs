import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { hasEnglish, resolveSelection } from "../extension/core.js";

test("pure English words, phrases, acronyms, symbols and full-width Latin stay intact", () => {
  for (const [input, expected] of [
    ["Token", "Token"],
    ["API", "API"],
    ["Claude Code", "Claude Code"],
    ["Agentic workflow", "Agentic workflow"],
    ["Node.js", "Node.js"],
    ["TL;DR", "TL;DR"],
    ["CI/CD", "CI/CD"],
    ["HTTP/2", "HTTP/2"],
    ["C++", "C++"],
    ["C#", "C#"],
    [".NET", ".NET"],
    [".env", ".env"],
    ["@types/node", "@types/node"],
    ["codex-worker --resume", "codex-worker --resume"],
    ["S&P 500", "S&P 500"],
    ["OAuth 2.0", "OAuth 2.0"],
    ["Fable5", "Fable5"],
    ["minimumReleaseAge", "minimumReleaseAge"],
    ["ＴＯＫＥＮ", "ＴＯＫＥＮ"],
    ["“Token”", "Token"],
    ["（API）", "API"],
    ["minimumReleaseAge）", "minimumReleaseAge"],
    ["What's new", "What's new"],
  ]) {
    assert.equal(hasEnglish(input), true);
    assert.equal(resolveSelection(input), expected);
  }
});

test("pure Chinese, digits, symbols, bare URLs/emails, Chinese+URL and oversized text are silently ignored", () => {
  for (const input of [
    "",
    "   ",
    "回撤",
    "端代码实现",
    "收卡密",
    "每次都会有对方没想到的地方，非常的互补，非常有意思",
    "2026年11月23日",
    "1.66.44，而非 1.66.45",
    "100%",
    "🥰",
    "https://github.com/openai/codex",
    "http://127.0.0.1:5197/admin",
    "user@example.com",
    "点击 https://example.com/a 查看详情",
    "联系 dev@example.com 获取帮助",
    "x".repeat(101),
  ]) {
    assert.equal(
      resolveSelection(input),
      null,
      `expected ignored for: ${input.slice(0, 40)}`,
    );
  }
  assert.equal(hasEnglish("回撤"), false);
  assert.equal(hasEnglish("2026年11月23日"), false);
  assert.equal(hasEnglish("https://example.com"), false);
});

test("mixed Chinese-English selections (single or multiple English terms) keep the entire selection intact", () => {
  for (const [input, expected] of [
    ["CI流程", "CI流程"],
    ["Token消耗", "Token消耗"],
    ["用 Claude Code 写代码", "用 Claude Code 写代码"],
    ["禁止联网，你知道 Fable5 吗", "禁止联网，你知道 Fable5 吗"],
    [
      "这个流程默认开启 CI流程 自动检查。",
      "这个流程默认开启 CI流程 自动检查",
    ],
    [
      "装好 Orca 和 Claude Code 后，再通过 Tailscale 远程接入。",
      "装好 Orca 和 Claude Code 后，再通过 Tailscale 远程接入",
    ],
    [
      "在iPhone上下载一个Chrome浏览器，然后注册一个Gmail账号",
      "在iPhone上下载一个Chrome浏览器，然后注册一个Gmail账号",
    ],
    [
      "（1）装好 Orca（测试）",
      "（1）装好 Orca（测试）",
    ],
    [
      "访问 https://github.com/openai 了解 Codex",
      "访问 https://github.com/openai 了解 Codex",
    ],
  ]) {
    assert.equal(resolveSelection(input), expected, `failed for: ${input}`);
  }
});

test("content script is completely silent on pure Chinese (both drag-select and right-click) and sends full mixed selections directly", async () => {
  const scopeSource = readFileSync(
    new URL("../extension/english-scope.js", import.meta.url),
    "utf8",
  );
  const contentSource = readFileSync(
    new URL("../extension/content.js", import.meta.url),
    "utf8",
  );

  class Element {
    constructor(tag) {
      this.tagName = tag;
      this.children = [];
      this.attributes = {};
      this.style = {};
      this.dataset = {};
      this.textContent = "";
      this.className = "";
      this.nodeType = 1;
    }
    setAttribute(k, v) {
      this.attributes[k] = v;
    }
    append(...nodes) {
      this.children.push(...nodes);
    }
    replaceChildren(...nodes) {
      this.children = nodes;
    }
    attachShadow() {
      return (this.shadowRoot = new Element("#shadow"));
    }
    getBoundingClientRect() {
      return { width: 360, height: 300, left: 20, top: 20, bottom: 40 };
    }
    closest() {
      return null;
    }
    contains() {
      return false;
    }
    querySelector(sel) {
      const all = flatten(this);
      return all.find((n) => n.tagName === sel);
    }
    remove() {
      this.removed = true;
    }
  }
  const flatten = (e) => [
    e,
    ...e.children.flatMap(flatten),
    ...(e.shadowRoot ? flatten(e.shadowRoot) : []),
  ];

  const docListeners = {};
  let messageListener = null;
  const sent = [];
  let currentSelection = "";

  const doc = new Element("document");
  doc.addEventListener = (type, fn) => (docListeners[type] = fn);
  doc.createElement = (tag) => new Element(tag);
  doc.documentElement = new Element("html");

  const fakeNode = new Element("span");
  const win = {
    addEventListener: () => {},
    getSelection: () => ({
      isCollapsed: !currentSelection,
      rangeCount: currentSelection ? 1 : 0,
      anchorNode: fakeNode,
      focusNode: fakeNode,
      toString: () => currentSelection,
      getRangeAt: () => ({
        startContainer: fakeNode,
        endContainer: fakeNode,
        commonAncestorContainer: fakeNode,
        getBoundingClientRect: () => ({ left: 20, top: 20, bottom: 40 }),
      }),
    }),
  };

  const ctx = {
    document: doc,
    window: win,
    location: { hostname: "x.com", pathname: "/home" },
    innerWidth: 1000,
    innerHeight: 800,
    chrome: {
      runtime: {
        getURL: (p) => "chrome-extension://test/" + p,
        sendMessage: async (msg) => {
          sent.push(msg);
          return {
            mode: "library",
            items: [
              {
                id: "t1",
                slug: "mixed-1",
                name: msg.term,
                chinese_name: "整句中文翻译",
                sense: "整句翻译",
                summary: "把整段中英混排内容完整翻译成中文。",
                example: "",
                review_status: "ai",
              },
            ],
            server: "http://127.0.0.1:5197",
          };
        },
        onMessage: { addListener: (fn) => (messageListener = fn) },
      },
    },
  };
  ctx.globalThis = ctx;
  runInNewContext(scopeSource, ctx);
  runInNewContext(contentSource, ctx);

  const triggerMouseUp = () =>
    docListeners.mouseup({ isTrusted: true, composedPath: () => [] });

  // 1. Pure Chinese drag-selection -> completely silent, 0 cards, 0 messages
  currentSelection = "这是一段纯中文，不需要翻译";
  triggerMouseUp();
  assert.equal(doc.documentElement.children.length, 0);
  assert.equal(sent.length, 0);

  // 2. Pure Chinese right-click context menu -> ALSO completely silent, 0 cards, 0 messages
  messageListener({ type: "context-explain", term: "这是一段纯中文，不需要翻译" });
  assert.equal(doc.documentElement.children.length, 0);
  assert.equal(sent.length, 0);

  // 3. Bare URL -> completely silent
  currentSelection = "https://example.com/path";
  triggerMouseUp();
  assert.equal(doc.documentElement.children.length, 0);
  assert.equal(sent.length, 0);

  // 4. Mixed sentence with 1 English term -> sends entire selected text
  currentSelection = "CI流程";
  triggerMouseUp();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].term, "CI流程");

  // 5. Mixed sentence with multiple English terms -> sends entire selected text directly (no picker)
  currentSelection = "装好 Orca 和 Claude Code，通过 Tailscale 接入。";
  triggerMouseUp();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(sent.length, 2);
  assert.equal(sent[1].term, "装好 Orca 和 Claude Code，通过 Tailscale 接入");
});
