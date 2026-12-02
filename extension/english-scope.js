(() => {
  if (globalThis.TermFlashScope) return;
  const HAS_ENGLISH = /[A-Za-z]/;
  const URL_RE =
    /https?:\/\/[^\s\p{Script=Han}，。！？；：、（）【】《》「」『』"'`<>]+/giu;
  const EMAIL_RE =
    /[^\s@\p{Script=Han}，。！？；：、（）【】《》「」『』"'`<>]+@[^\s@\p{Script=Han}，。！？；：、（）【】《》「」『』"'`<>]+\.[A-Za-z]{2,}/giu;
  const PAIRS = [
    ["“", "”"],
    ["‘", "’"],
    ['"', '"'],
    ["'", "'"],
    ["`", "`"],
    ["（", "）"],
    ["(", ")"],
    ["[", "]"],
    ["【", "】"],
    ["《", "》"],
    ["「", "」"],
    ["『", "』"],
  ];

  function trimSelectionEdges(raw) {
    let text = String(raw || "").trim();
    let prev;
    do {
      prev = text;
      for (const [open, close] of PAIRS) {
        if (
          text.startsWith(open) &&
          text.endsWith(close) &&
          text.length > open.length + close.length
        ) {
          const inner = text.slice(open.length, -close.length);
          if (open === close || (!inner.includes(open) && !inner.includes(close)))
            text = inner.trim();
        }
      }
      for (const [open, close] of PAIRS) {
        if (open === close) continue;
        if (text.startsWith(open) && !text.includes(close))
          text = text.slice(open.length).trim();
        if (text.endsWith(close) && !text.includes(open))
          text = text.slice(0, -close.length).trim();
      }
      text = text
        .replace(/^[“”"'‘’`,，。?!！？;；:：、]+/, "")
        .replace(/[“”"'‘’`,，。.?!！？;；:：、]+$/, "")
        .trim();
    } while (text !== prev);
    return text;
  }

  function hasEnglish(value) {
    const stripped = String(value || "")
      .normalize("NFKC")
      .replace(URL_RE, " ")
      .replace(EMAIL_RE, " ");
    return HAS_ENGLISH.test(stripped);
  }

  function resolveSelection(raw, { maxLength = 100 } = {}) {
    const cleaned = trimSelectionEdges(raw);
    if (!cleaned || cleaned.length > maxLength) return null;
    if (!hasEnglish(cleaned)) return null;
    return cleaned;
  }

  globalThis.TermFlashScope = {
    hasEnglish,
    resolveSelection,
    trimSelectionEdges,
  };
})();
