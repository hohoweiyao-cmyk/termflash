import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
const source = readFileSync(
  new URL("../extension/content.js", import.meta.url),
  "utf8",
).replace(/\}\)\(\);\s*$/, "globalThis.testExplain = explain; })();");
class Element {
  constructor(tag) {
    this.tagName = tag;
    this.children = [];
    this.attributes = {};
    this.style = {};
    this.dataset = {};
    this.textContent = "";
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
    return { width: 360, height: 300 };
  }
  remove() {}
}
function setup({ invalidAtStart = false, failDuringLookup = false } = {}) {
  let invalid = invalidAtStart,
    urls = 0,
    messages = 0;
  const doc = new Element("document");
  doc.addEventListener = () => {};
  doc.createElement = (tag) => new Element(tag);
  doc.documentElement = new Element("html");
  const context = {
    document: doc,
    location: { hostname: "x.com", pathname: "/home" },
    innerWidth: 1000,
    innerHeight: 800,
    window: { addEventListener: () => {} },
    chrome: {
      runtime: {
        getURL() {
          urls++;
          if (invalid) throw new Error("Extension context invalidated.");
          return "chrome-extension://test/icons/icon-48.png";
        },
        async sendMessage() {
          messages++;
          if (failDuringLookup) invalid = true;
          if (invalid) throw new Error("Extension context invalidated.");
          return { error: "服务暂不可用" };
        },
        onMessage: { addListener() {} },
      },
    },
  };
  runInNewContext(source, context);
  const explain = (term) =>
    context.testExplain(term, "", { left: 20, top: 20, bottom: 40 });
  const nodes = (e) => [
    e,
    ...e.children.flatMap(nodes),
    ...(e.shadowRoot ? nodes(e.shadowRoot) : []),
  ];
  return {
    explain,
    invalidate: () => (invalid = true),
    nodes: () => nodes(doc.documentElement),
    urls: () => urls,
    messages: () => messages,
  };
}
test("an old X page handles extension reload before opening a card without an unhandled rejection", async () => {
  const f = setup();
  f.invalidate();
  await assert.doesNotReject(f.explain("Token"));
  assert.ok(f.nodes().some((e) => /刷新 X 页面/.test(e.textContent)));
  assert.equal(f.urls(), 1);
  await assert.doesNotReject(f.explain("API"));
  assert.equal(f.urls(), 1);
});
test("reload during lookup can render its recovery message without calling invalid runtime again", async () => {
  const f = setup({ failDuringLookup: true });
  await assert.doesNotReject(f.explain("Token"));
  assert.ok(f.nodes().some((e) => /刷新 X 页面/.test(e.textContent)));
  assert.equal(f.urls(), 1);
});
test("an already invalid context initializes defensively; ordinary service errors still render", async () => {
  const invalid = setup({ invalidAtStart: true });
  await assert.doesNotReject(invalid.explain("API"));
  assert.ok(invalid.nodes().some((e) => /刷新 X 页面/.test(e.textContent)));
  const normal = setup();
  await assert.doesNotReject(normal.explain("Token"));
  assert.ok(normal.nodes().some((e) => e.textContent === "服务暂不可用"));
});
