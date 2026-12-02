(() => {
  if (globalThis.TermFlashSpeech) return;
  let owner = null;
  function chooseVoice(voices) {
    // OS enumeration order is not a quality ranking: macOS lists Albert first.
    const novelty =
      /^(?:Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Wobble|Fred|Good News|Grandma|Grandpa|Jester|Organ|Superstar|Ralph|Trinoids|Whisper|Zarvox)(?:\b|$)/i;
    const english = voices.filter(
      (v) =>
        v.localService &&
        /^en(?:[-_]|$)/i.test(v.lang) &&
        !novelty.test(v.name || ""),
    );
    const american = english.filter((v) => /^en[-_]US$/i.test(v.lang));
    const candidates = american.length ? american : english;
    const preferred = [
      /^Samantha\b/i,
      /^Ava\b/i,
      /^Allison\b/i,
      /(?:Aria|Jenny|Zira)\b/i,
      /^Alex\b/i,
    ];
    for (const pattern of preferred) {
      const matches = candidates.filter((v) => pattern.test(v.name || ""));
      const voice =
        matches.find((v) => /enhanced|premium/i.test(v.name)) || matches[0];
      if (voice) return voice;
    }
    return candidates.find((v) => v.default) || candidates[0];
  }
  // Content scripts cannot rely on CustomElementRegistry. Mount ordinary DOM
  // directly; the website uses this same function through a React effect.
  function mount(host, value) {
    const term = String(value || "").trim();
    if (!/[a-z]/i.test(term)) return () => {};
    const root = host.shadowRoot || host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = `:host{display:block;margin:8px 0 12px;font:12px/1.6 'PingFang SC',sans-serif;color-scheme:light}button{display:inline-flex;align-items:center;gap:6px;font:inherit;font-weight:600;background:#edf2ff;border:1px solid #c5d3fc;border-radius:8px;padding:6px 10px;color:#2559fa;cursor:pointer}button:disabled{color:#69758b;background:#f3f5f9;cursor:default}button:focus-visible{outline:2px solid #2559fa;outline-offset:2px}svg{width:16px;height:16px;flex:none}span{display:block;color:#737d8e;font-size:11px;margin-top:3px}@media(prefers-color-scheme:dark){button{background:#21365b;color:#bbd1ff;border-color:#456495}button:disabled{background:#263146;color:#acb9ce}span{color:#b0bdce}}`;
    const button = document.createElement("button");
    button.type = "button";
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("viewBox", "0 0 24 24");
    icon.setAttribute("aria-hidden", "true");
    for (const d of [
      "M11 4 6 8H3v8h3l5 4V4Z",
      "M15 8a6 6 0 0 1 0 8",
      "M18 5a10 10 0 0 1 0 14",
    ]) {
      const path = document.createElementNS(
        "http://www.w3.org/2000/svg",
        "path",
      );
      path.setAttribute("d", d);
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", "currentColor");
      path.setAttribute("stroke-width", "1.7");
      path.setAttribute("stroke-linecap", "round");
      path.setAttribute("stroke-linejoin", "round");
      icon.append(path);
    }
    const label = document.createElement("b");
    label.style.fontWeight = "inherit";
    const status = document.createElement("span");
    status.setAttribute("role", "status");
    button.append(icon, label);
    root.replaceChildren(style, button, status);
    const synth = globalThis.speechSynthesis;
    let voice,
      disposed = false,
      playback = 0;
    const control = { reset: update };
    function update() {
      if (disposed) return;
      voice = chooseVoice(synth?.getVoices() || []);
      button.disabled = !voice;
      const text =
        voice && /^en[-_]US$/i.test(voice.lang) ? "美式发音" : "英语发音";
      label.textContent = text;
      button.setAttribute("aria-label", `${term}，${text}`);
      button.setAttribute(
        "title",
        voice ? `${voice.name || text} · 本机英语语音` : text,
      );
      button.setAttribute("aria-pressed", "false");
      status.textContent = voice
        ? ""
        : synth
          ? "本机暂无可用英语语音"
          : "当前浏览器不支持语音播放";
    }
    function finish(message = "") {
      if (disposed || owner !== control) return;
      owner = null;
      update();
      status.textContent = message;
    }
    update();
    const onVoices = () => {
      if (owner !== control) update();
    };
    synth?.addEventListener("voiceschanged", onVoices);
    button.onclick = () => {
      if (disposed || !voice) return;
      if (owner === control) {
        playback++;
        owner = null;
        synth.cancel();
        update();
        return;
      }
      if (owner) {
        const previous = owner;
        owner = null;
        synth.cancel();
        previous.reset();
      }
      const playbackId = ++playback;
      try {
        const utterance = new SpeechSynthesisUtterance(term);
        utterance.voice = voice;
        utterance.lang = voice.lang;
        utterance.rate = 0.96;
        utterance.onend = () => {
          if (playbackId === playback) finish("播放结束");
        };
        utterance.onerror = (event) =>
          playbackId === playback &&
          finish(
            ["interrupted", "canceled"].includes(event.error)
              ? ""
              : "暂时无法播放，请重试",
          );
        owner = control;
        label.textContent = "停止播放";
        button.setAttribute("aria-label", `停止播放 ${term}`);
        button.setAttribute("aria-pressed", "true");
        status.textContent = "正在播放";
        synth.speak(utterance);
      } catch {
        finish("暂时无法播放，请重试");
      }
    };
    return () => {
      disposed = true;
      button.onclick = null;
      synth?.removeEventListener("voiceschanged", onVoices);
      if (owner === control) {
        owner = null;
        synth?.cancel();
      }
    };
  }
  globalThis.TermFlashSpeech = { mount, chooseVoice };
})();
