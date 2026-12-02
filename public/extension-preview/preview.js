const listeners = [];
window.chrome = {
  runtime: {
    onMessage: { addListener: (fn) => listeners.push(fn) },
    sendMessage: async (message) => {
      if (message.type === "settings") return { share_context: true };
      const r = await fetch(
        message.type === "correction"
          ? "/api/extension/corrections"
          : "/api/extension/explain",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            message.type === "correction"
              ? message.data
              : {
                  term: message.term,
                  context: message.context,
                  another_meaning: !!message.another_meaning,
                  product_lookup: !!message.product_lookup,
                },
          ),
        },
      );
      return { ...(await r.json()), server: location.origin };
    },
  },
};
document.getElementById("demo").onclick = () => {
  const text = document.getElementById("sample-token").firstChild;
  const offset = text.textContent.indexOf("Token");
  const range = document.createRange();
  range.setStart(text, offset);
  range.setEnd(text, offset + 5);
  const s = getSelection();
  s.removeAllRanges();
  s.addRange(range);
  listeners.forEach((fn) => fn({ type: "context-explain", term: "Token" }));
};
