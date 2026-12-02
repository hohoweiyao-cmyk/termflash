import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
const source = readFileSync(
  new URL("../extension/pronunciation.js", import.meta.url),
  "utf8",
);
class Element {
  constructor(tag) {
    this.tagName = tag;
    this.children = [];
    this.attributes = {};
    this.style = {};
    this.textContent = "";
  }
  setAttribute(name, value) {
    this.attributes[name] = value;
  }
  append(...nodes) {
    this.children.push(...nodes);
  }
  replaceChildren(...nodes) {
    this.children = nodes;
  }
  attachShadow() {
    this.shadowRoot = new Element("#shadow");
    return this.shadowRoot;
  }
}
function fixture(initialVoices = []) {
  const listeners = new Set(),
    spoken = [];
  let voices = initialVoices,
    cancels = 0;
  const synth = {
    getVoices: () => voices,
    addEventListener: (name, fn) => listeners.add(fn),
    removeEventListener: (name, fn) => listeners.delete(fn),
    speak: (u) => spoken.push(u),
    cancel: () => cancels++,
  };
  const context = {
    customElements: null,
    speechSynthesis: synth,
    SpeechSynthesisUtterance: class {
      constructor(text) {
        this.text = text;
      }
    },
    document: {
      createElement: (tag) => new Element(tag),
      createElementNS: (ns, tag) => new Element(tag),
    },
  };
  runInNewContext(source, context);
  return {
    api: context.TermFlashSpeech,
    synth,
    listeners,
    spoken,
    cancels: () => cancels,
    setVoices: (values) => {
      voices = values;
      listeners.forEach((fn) => fn());
    },
  };
}
const us = { lang: "en-US", localService: true },
  uk = { lang: "en-GB", localService: true, default: true },
  remote = { lang: "en-US", localService: false };
test("pronunciation renders without customElements and handles late local voices, playback and cleanup", () => {
  const f = fixture(),
    host = new Element("div"),
    dispose = f.api.mount(host, "Token");
  const [style, button, status] = host.shadowRoot.children;
  assert.equal(button.tagName, "button");
  assert.equal(button.children[1].textContent, "英语发音");
  assert.equal(button.disabled, true);
  assert.match(status.textContent, /本机暂无/);
  f.setVoices([remote, uk, us]);
  assert.equal(button.disabled, false);
  assert.equal(button.children[1].textContent, "美式发音");
  button.onclick();
  assert.equal(f.spoken.length, 1);
  assert.equal(f.spoken[0].text, "Token");
  assert.equal(f.spoken[0].voice, us);
  assert.equal(button.attributes["aria-pressed"], "true");
  f.spoken[0].onend();
  assert.equal(button.children[1].textContent, "美式发音");
  assert.equal(status.textContent, "播放结束");
  button.onclick();
  dispose();
  assert.equal(f.cancels(), 1);
  assert.equal(f.listeners.size, 0);
  assert.equal(button.onclick, null);
});
test("pronunciation never chooses remote voices; changing cards cancels only its active audio", () => {
  const f = fixture([remote, uk]);
  const first = new Element("div"),
    second = new Element("div");
  const disposeFirst = f.api.mount(first, "API"),
    disposeSecond = f.api.mount(second, "WebAuthn");
  const a = first.shadowRoot.children[1],
    b = second.shadowRoot.children[1];
  a.onclick();
  b.onclick();
  assert.equal(f.cancels(), 1);
  assert.equal(f.spoken[1].voice, uk);
  assert.equal(a.children[1].textContent, "英语发音");
  disposeFirst();
  assert.equal(f.cancels(), 1);
  disposeSecond();
  assert.equal(f.cancels(), 2);
  assert.equal(f.api.chooseVoice([remote]), undefined);
});
test("a missing speech engine leaves a visible explanation instead of throwing or hiding the button", () => {
  const context = {
    customElements: null,
    document: {
      createElement: (tag) => new Element(tag),
      createElementNS: (ns, tag) => new Element(tag),
    },
  };
  runInNewContext(source, context);
  const host = new Element("div"),
    dispose = context.TermFlashSpeech.mount(host, "Token");
  assert.equal(host.shadowRoot.children[1].disabled, true);
  assert.equal(
    host.shadowRoot.children[2].textContent,
    "当前浏览器不支持语音播放",
  );
  dispose();
});

test("late cancellation events from stopped audio cannot reset a new playback", () => {
  const f = fixture([us]),
    host = new Element("div");
  const dispose = f.api.mount(host, "Token");
  const button = host.shadowRoot.children[1];
  button.onclick();
  const old = f.spoken[0];
  button.onclick();
  button.onclick();
  old.onerror({ error: "canceled" });
  assert.equal(button.attributes["aria-pressed"], "true");
  f.spoken[1].onend();
  assert.equal(button.attributes["aria-pressed"], "false");
  dispose();
});

test("voice quality selection prefers Samantha over the first raspy or novelty US voice", () => {
  const f = fixture();
  const albert = {
    name: "Albert",
    lang: "en-US",
    localService: true,
    default: true,
  };
  const grandpa = {
    name: "Grandpa (英语（美国）)",
    lang: "en-US",
    localService: true,
  };
  const samantha = { name: "Samantha", lang: "en-US", localService: true };
  assert.equal(f.api.chooseVoice([albert, grandpa, samantha]), samantha);
  assert.equal(f.api.chooseVoice([albert, grandpa]), undefined);
  assert.equal(f.api.chooseVoice([albert, uk]), uk);
  f.setVoices([albert, samantha]);
  const host = new Element("div");
  const dispose = f.api.mount(host, "Token");
  host.shadowRoot.children[1].onclick();
  assert.equal(f.spoken[0].voice, samantha);
  assert.equal(f.spoken[0].rate, 0.96);
  dispose();
});
