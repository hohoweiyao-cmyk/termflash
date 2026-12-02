(() => {
  if (window.__termClearLoaded) return;
  window.__termClearLoaded = true;
  const onX = /^(?:www\.)?(?:x\.com|twitter\.com)$/.test(location.hostname);
  const isPreview = typeof chrome.runtime.getURL !== "function";
  const genericPage = !onX && !isPreview;
  let webSettings = null;
  function refreshWebSettings() {
    chrome.runtime
      .sendMessage({ type: "settings" })
      .then((response) => {
        webSettings = response;
        if (!webSettings?.enabled || webSettings.disabled) close();
      })
      .catch(() => {
        webSettings = null;
        close();
      });
  }
  // Resolve extension resources while the context is alive. Old X tabs retain
  // this script after a reload, but runtime.getURL can then throw synchronously.
  const brandIconURL = (() => {
    if (genericPage) return "";
    try {
      return typeof chrome.runtime.getURL === "function"
        ? chrome.runtime.getURL("icons/icon-48.png")
        : "/brand/termflash-48.png";
    } catch {
      return "";
    }
  })();
  const refreshMessage = onX
    ? "词闪扩展已重新加载，请刷新 X 页面后继续使用。"
    : "词闪扩展已重新加载，请刷新当前网页后继续使用。";
  const failureMessage = (error, fallback) =>
    /Extension context invalidated/i.test(error?.message || "")
      ? refreshMessage
      : fallback;
  let host = null,
    root = null,
    sequence = 0,
    lastSelection = "",
    anchor = null,
    lastContext = "",
    sharedContext = false,
    disposePronunciation = null;
  function resolveSelectionText(raw) {
    if (globalThis.TermFlashScope?.resolveSelection)
      return globalThis.TermFlashScope.resolveSelection(raw);
    const text = String(raw || "")
      .trim()
      .replace(/^[“”"'‘’（(\[]+|[“”"'‘’）,，。.?!！？)\]]+$/g, "");
    if (
      !text ||
      text.length > 100 ||
      !/[A-Za-z]/.test(text.normalize("NFKC").replace(/https?:\/\/\S+/gi, " "))
    )
      return null;
    return text;
  }
  const blocked = () =>
    onX && /^\/(messages|i\/chat)(\/|$)/.test(location.pathname);
  const canSelect = () =>
    !blocked() &&
    (!genericPage || (webSettings?.enabled && !webSettings.disabled));
  const editable = 'input,textarea,select,[role="textbox"]';
  function inEditor(node) {
    const element = node?.nodeType === 1 ? node : node?.parentElement;
    return element?.isContentEditable || !!element?.closest(editable);
  }
  const node = (tag, text, cls) => {
    const e = document.createElement(tag);
    if (text) e.textContent = text;
    if (cls) e.className = cls;
    return e;
  };
  const css = `:host{all:initial;position:fixed!important;z-index:2147483647!important;width:min(360px,calc(100vw - 24px))!important;color-scheme:light dark!important;font-family:"PingFang SC","Microsoft YaHei",sans-serif!important}*{box-sizing:border-box}section{background:#fafaf8;color:#172238;border:1px solid #d9dfeb;border-radius:16px;box-shadow:0 12px 48px #111b3430;max-height:calc(100vh - 28px);overflow:auto;padding:22px;font-size:14px;line-height:1.65}header{display:flex;align-items:center;justify-content:space-between;color:#2559fa;font-size:11px;font-weight:700;letter-spacing:.6px;margin-bottom:14px}button,a{font:inherit;cursor:pointer}button{border:0;background:transparent;color:inherit}button:focus-visible,a:focus-visible{outline:2px solid #2559fa;outline-offset:3px}.brand{display:flex;align-items:center;gap:7px;letter-spacing:0}.brand img{width:26px;height:26px;border-radius:7px;flex:none}.brand-name{font-size:14px;font-weight:750}.brand-en{font-size:10px;opacity:.65;font-weight:500}header button{font-size:22px;line-height:1;padding:2px 7px;color:#6b7585}h2{font-size:27px;line-height:1.25;margin:0 0 8px;letter-spacing:-.5px;overflow-wrap:anywhere}h2.mixed-title{font-size:18px;line-height:1.45;letter-spacing:-.2px}h3{font-size:14px;margin:12px 0 5px}p{margin:8px 0;overflow-wrap:anywhere}.tag{display:inline-block;color:#295ebc;background:#e9f0ff;padding:3px 8px;border-radius:5px;font-size:10px;margin:6px 0 8px}.tag.ai{background:#fff1d6;color:#835712}.summary{font-size:17px;font-weight:600;line-height:1.65}.muted{font-size:12px;color:#6a7383}.example{background:#ecf1fc;border-left:2px solid #2559fa;padding:10px 12px;border-radius:0 6px 6px 0;margin-top:14px;font-size:13px}.example small{display:block;color:#607293;font-size:10px;margin-bottom:4px}input,textarea{display:block;width:100%;font:inherit;color:inherit;background:transparent;border:1px solid #aeb9cc;border-radius:6px;padding:8px;margin:5px 0 12px}textarea{min-height:100px;resize:vertical}.correction{border-top:1px solid #aeb9cc;margin-top:14px;padding-top:12px}.correction label{display:block;font-size:12px}.correction textarea{min-height:76px}.correction details{margin:12px 0}.correction summary{cursor:pointer;color:#2559fa;font-size:12px}.correction-kinds{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0}.correction .correction-kinds button{background:transparent;color:inherit;border:1px solid #aeb9cc;padding:5px 8px;font-size:12px}.correction .correction-kinds button[aria-pressed="true"]{background:#e9f0ff;color:#2559fa;border-color:#2559fa}.correction .context-toggle{display:flex;align-items:center;gap:7px}.correction input[type="checkbox"]{width:auto;margin:0;accent-color:#2559fa}.correction button{background:#2559fa;color:white;padding:8px 12px;border-radius:6px}.correction button:disabled{opacity:.5}.full-name{font-size:12px;color:#6a7383;overflow-wrap:anywhere}footer button{color:#2559fa;padding:0}.context-share{margin:8px 0;font-size:12px}.context-share summary{cursor:pointer}footer{border-top:1px solid #e0e5ed;margin-top:17px;padding-top:12px;display:flex;justify-content:space-between;gap:10px;font-size:11px}a{color:#2559fa;text-decoration:none}.choice{display:block;text-align:left;border:1px solid #dce3f1;border-radius:9px;padding:11px;width:100%;margin:9px 0}.choice strong{display:block;font-size:14px;color:#2559fa}.choice span{font-size:12px}.back{color:#2559fa;font-size:11px;padding:0 0 8px}.spinner{height:2px;background:#e7edfa;margin:20px 0;overflow:hidden}.spinner:after{content:'';display:block;width:35%;height:100%;background:#2559fa;animation:move 1s infinite}@keyframes move{to{transform:translateX(290%)}}@media(prefers-reduced-motion:reduce){.spinner:after{animation:none}}@media(prefers-color-scheme:dark){section{background:#172032;color:#f0f4ff;border-color:#35425a}.muted,header button{color:#b0bdce}.tag,.example{background:#263755;color:#c1d8ff}.tag.ai{background:#423821;color:#ffe0a6}footer,.choice{border-color:#35425a}a,.choice strong,.back,header{color:#9fbaff}}`;
  function close() {
    disposePronunciation?.();
    disposePronunciation = null;
    sequence++;
    host?.remove();
    host = null;
    root = null;
    lastSelection = "";
    lastContext = "";
  }
  function place() {
    if (!host || !anchor) return;
    const width = host.getBoundingClientRect().width;
    host.style.left =
      Math.max(12, Math.min(anchor.left, innerWidth - width - 12)) + "px";
    const height = host.getBoundingClientRect().height;
    let top = anchor.bottom + 10;
    if (top + height > innerHeight - 12) top = anchor.top - height - 10;
    host.style.top =
      Math.max(12, Math.min(top, innerHeight - height - 12)) + "px";
  }
  function shell(term) {
    if (!host) {
      host = node("div");
      host.dataset.termClear = "card";
      root = host.attachShadow({ mode: "open" });
      document.documentElement.append(host);
    }
    disposePronunciation?.();
    disposePronunciation = null;
    root.replaceChildren();
    const style = node("style", css);
    const panel = node("section");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "词闪：" + term);
    panel.setAttribute("aria-live", "polite");
    const head = node("header");
    const brand = node("span", "", "brand");
    if (brandIconURL) {
      const logo = node("img");
      logo.src = brandIconURL;
      logo.alt = "";
      brand.append(logo);
    }
    brand.append(
      node("span", "词闪", "brand-name"),
      node("span", "TermFlash", "brand-en"),
    );
    head.append(brand);
    const x = node("button", "×");
    x.setAttribute("aria-label", "关闭解释");
    x.onclick = close;
    head.append(x);
    const hasHan = /\p{Script=Han}/u.test(term);
    panel.append(head, node("h2", term, hasHan && term.length > 14 ? "mixed-title" : ""));
    if (!hasHan && /[a-z]/i.test(term)) {
      const pronunciation = node("div");
      panel.append(pronunciation);
      if (globalThis.TermFlashSpeech) {
        disposePronunciation = globalThis.TermFlashSpeech.mount(
          pronunciation,
          term,
        );
      } else {
        // A partially updated installation should show a useful state, not a hole.
        const unavailable = node("button", "英语发音");
        unavailable.disabled = true;
        pronunciation.append(
          unavailable,
          node("small", "请重新加载词闪扩展并刷新页面", "muted"),
        );
      }
    }
    root.append(style, panel);
    place();
    return panel;
  }
  function external(text, url) {
    const a = node("a", text);
    a.href = url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.style.display = "block";
    return a;
  }
  function footer(
    panel,
    term,
    server = "http://127.0.0.1:5197",
    slug,
    data = {},
    item,
  ) {
    const f = node("footer");
    const query = encodeURIComponent(term);
    f.append(
      external(
        slug ? "查看完整词目 ↗" : "在网站中查找 ↗",
        server +
          (slug ? "/terms/" + encodeURIComponent(slug) : "/search?q=" + query),
      ),
    );
    const correct = node(
      "button",
      data.error ? "补充释义建议" : "对此释义有异议",
    );
    correct.disabled = Boolean(data.items?.length > 1);
    const reportContext = lastContext;
    correct.onclick = async () => {
      if (panel.querySelector(".correction")) return;
      const original = {
        full_name: item?.full_name || data.full_name || "",
        meaning: item?.chinese_name || data.meaning || "",
        summary: (item?.summary || data.summary || "").slice(0, 2000),
        example: (item?.example || data.example || "").slice(0, 2000),
      };
      const form = node("form", "", "correction");
      form.append(
        node("h3", "哪里不对？"),
        node("p", "说一句就好，不用重写解释。反馈仅管理员可见。", "muted"),
        node(
          "p",
          "对应词义：" +
            (item?.sense || data.sense || original.meaning || "待确认"),
          "muted",
        ),
      );
      let issueType = "other",
        busy = false,
        sent = false;
      const kinds = node("div", "", "correction-kinds");
      kinds.setAttribute("role", "group");
      kinds.setAttribute("aria-label", "问题类型");
      for (const [value, title] of [
        ["different_meaning", "词义不符"],
        ["incorrect", "解释有误"],
        ["example", "例子不对"],
      ]) {
        const b = node("button", title);
        b.type = "button";
        b.setAttribute("aria-pressed", "false");
        b.onclick = () => {
          issueType = issueType === value ? "other" : value;
          for (const button of kinds.children)
            button.setAttribute("aria-pressed", "false");
          b.setAttribute("aria-pressed", String(issueType === value));
        };
        kinds.append(b);
      }
      const reasonLabel = node("label", "问题描述"),
        reason = node("textarea");
      reason.maxLength = 2000;
      reason.placeholder = "例如：这里指另一款同名产品；或：例子里的用法不对。";
      reasonLabel.append(reason);
      form.append(kinds, reasonLabel);
      const contextBox = node("div", "", "muted");
      const includeContext = node("input");
      includeContext.type = "checkbox";
      includeContext.checked = false;
      includeContext.disabled = true;
      if (reportContext) {
        contextBox.textContent = "正在读取语境分享设置…";
        form.append(contextBox);
      }
      const advanced = node("details");
      advanced.append(node("summary", "我也想提供修改后的释义（选填）"));
      const fields = {};
      for (const [key, title, max] of [
        ["full_name", "英文全称（不适用可留空）", 250],
        ["meaning", "中文含义", 100],
        ["summary", "建议的正确释义", 2000],
      ]) {
        const label = node("label", title),
          input = node(key === "summary" ? "textarea" : "input");
        input.value = original[key] || "";
        input.maxLength = max;
        fields[key] = input;
        label.append(input);
        advanced.append(label);
      }
      const submit = node("button", "提交反馈"),
        status = node("p", "", "muted");
      status.setAttribute("role", "status");
      form.append(
        advanced,
        node("p", "请勿填写个人敏感信息。反馈不会自动修改公开释义。", "muted"),
        submit,
        status,
      );
      form.onsubmit = async (event) => {
        event.preventDefault();
        if (busy || sent) return;
        const proposed = Object.fromEntries(
          Object.entries(fields).map(([key, field]) => [key, field.value]),
        );
        const changed = Object.keys(proposed).some(
          (key) => proposed[key] !== original[key],
        );
        if (!reason.value.trim() && !changed) {
          status.textContent = "请用一句话说明哪里不对。";
          reason.focus();
          place();
          return;
        }
        if (changed && (!proposed.meaning.trim() || !proposed.summary.trim())) {
          status.textContent =
            "提供修改稿时，请补全中文含义和释义；也可以只填写问题描述。";
          place();
          return;
        }
        busy = true;
        submit.disabled = true;
        status.textContent = "正在提交…";
        try {
          const result = await chrome.runtime.sendMessage({
            type: "correction",
            data: {
              term: item?.name || term,
              term_id: item?.id || "",
              sense: item?.sense || data.sense || "",
              original,
              ...(changed ? { proposed } : {}),
              reason: reason.value,
              issue_type: issueType,
              context:
                includeContext.checked && !includeContext.disabled
                  ? reportContext.slice(0, 600)
                  : "",
            },
          });
          if (result.error) throw new Error(result.error);
          sent = true;
          submit.textContent = "已提交";
          for (const input of form.querySelectorAll("input,textarea,button"))
            input.disabled = true;
          status.textContent = "反馈已收到，编辑会结合这条词义核对处理。";
        } catch (e) {
          status.textContent = failureMessage(
            e,
            e.message || "提交失败，请稍后重试",
          );
          submit.disabled = false;
        } finally {
          busy = false;
        }
        place();
      };
      panel.append(form);
      place();
      reason.focus();
      if (reportContext) {
        try {
          const settings = await chrome.runtime.sendMessage({
            type: "settings",
          });
          if (!form.isConnected || sent) return;
          if (settings?.share_context === true) {
            contextBox.textContent = "";
            const label = node("label", "", "context-toggle");
            includeContext.disabled = false;
            includeContext.checked = !genericPage;
            label.append(
              includeContext,
              node("span", "附带附近原句（仅管理员可见）"),
            );
            const preview = node("details");
            preview.append(
              node("summary", "查看将附带的原句"),
              node("p", reportContext.slice(0, 600)),
            );
            contextBox.append(label, preview);
          } else
            contextBox.textContent =
              "未开启语境分享，本次只发送问题描述和当前解释。";
        } catch {
          contextBox.textContent = "未取得分享设置，本次不附带原句。";
        }
        place();
      }
    };
    f.append(correct);
    panel.append(f);
    place();
  }
  function example(panel, text) {
    if (!text) return;
    const e = node("div", "", "example");
    e.append(node("small", "举个例子"), node("div", text));
    panel.append(e);
  }
  function productDetails(panel, term, data) {
    const d = data.product_details;
    if (d) {
      panel.append(node("h3", "产品功能与更新"));
      if (d.status === "found") {
        panel.append(node("h3", d.identity), node("p", d.summary, "summary"));
        for (const f of d.features || [])
          panel.append(node("p", "• " + f.text));
        if (d.update) panel.append(node("p", "本次更新：" + d.update.text));
        panel.append(
          node(
            "p",
            "AI 根据搜索资料整理 · " +
              new Date(d.checked_at).toLocaleDateString("zh-CN") +
              (d.cached ? " · 缓存" : ""),
            "muted",
          ),
        );
        for (const s of d.sources || []) {
          if (!/^https?:\/\//i.test(s.url)) continue;
          const a = node("a", s.title, "back");
          a.href = s.url;
          a.target = "_blank";
          a.rel = "noopener noreferrer";
          a.style.display = "block";
          panel.append(a);
        }
      }
      if (d.note) panel.append(node("p", d.note, "muted"));
    }
    if (!data.offline && (!d || d.status !== "found")) {
      const b = node(
        "button",
        d ? "稍后重查产品资料" : "查产品功能与更新",
        "back",
      );
      b.onclick = () => explain(term, lastContext, anchor, false, true);
      panel.append(b);
    }
  }
  function contextAction(panel, term, data) {
    if (
      !data.allow_context ||
      !lastContext ||
      sharedContext ||
      data.offline
    )
      return;
    const context = lastContext;
    const details = node("details", "", "context-share");
    const share = node(
      "button",
      data.items?.length ? "附上原句，解释其他含义" : "附上原句，再解释",
      "back",
    );
    share.onclick = (event) => {
      if (event.isTrusted)
        explain(term, context, anchor, !!data.items?.length, false, true);
    };
    details.append(
      node("summary", "查看并附上附近原句"),
      node("p", context, "muted"),
      share,
    );
    details.ontoggle = place;
    panel.append(details);
  }
  function render(term, data) {
    const p = shell(data.items?.length === 1 ? data.items[0].name : term);
    if (data.error) {
      p.append(node("p", data.error, "muted"));
      footer(p, term, data.server, undefined, data);
      return;
    }
    contextAction(p, term, data);
    p.append(
      node(
        "span",
        data.product_details?.status === "found"
          ? "产品资料 · AI 整理"
          : data.mode === "ai"
            ? "AI 解释 · 待确认"
            : data.mode === "demo"
              ? "演示词目 · 非正式词库"
              : data.items?.length > 1
                ? "选择适用含义"
                : data.items?.[0]?.review_status === "ai"
                  ? "AI 解释 · 未核验"
                  : "已核验",
        data.mode === "ai" || data.product_details?.status === "found"
          ? "tag ai"
          : "tag",
      ),
    );
    if (data.mode === "ai") {
      if (data.full_name || /^[A-Z][A-Z0-9/.-]{1,15}$/.test(term))
        p.append(node("p", data.full_name || "英文全称待确认", "full-name"));
      const meaning =
        data.uncertain && !/无法判断|无法确定|无法识别/.test(data.meaning)
          ? "这里可能指：" + data.meaning
          : data.meaning;
      p.append(node("h3", meaning), node("p", data.summary, "summary"));
      productDetails(p, term, data);
      example(p, data.example);
      if (data.caveat) p.append(node("p", data.caveat, "muted"));
      footer(p, term, data.server, undefined, data);
      return;
    }
    productDetails(p, term, data);
    if (data.items?.length > 1) {
      const recommended = data.items.find(
        (item) => item.id === data.ranking?.recommended_id,
      );
      const choices = recommended
        ? [
            recommended,
            ...data.items.filter((item) => item.id !== recommended.id),
          ]
        : data.items;
      p.append(
        node(
          "p",
          recommended
            ? "根据原句线索，已将较相关的含义排在前面；也可以选择其他含义。"
            : "语境线索不足，请选择符合这句话的含义：",
          "muted",
        ),
      );
      for (const item of choices) {
        const b = node("button", "", "choice");
        b.append(
          node(
            "strong",
            (item === recommended ? "语境优先 · " : "") +
              item.name +
              " · " +
              item.chinese_name,
          ),
          node(
            "span",
            (item.full_name ? item.full_name + " · " : "") +
              (item.review_status === "ai" ? "AI 解释 · " : "") +
              item.sense,
          ),
          node("span", item.summary),
        );
        b.onclick = () =>
          render(term, { ...data, items: [item], allItems: data.items });
        p.append(b);
      }
      otherMeaning(p, term, data);
      footer(p, term, data.server, undefined, data);
      return;
    }
    const item = data.items?.[0];
    if (!item) {
      p.append(node("p", "暂时没有可用解释。", "muted"));
      footer(p, term, data.server, undefined, data);
      return;
    }
    if (data.allItems) {
      const back = node("button", "← 选择其他含义", "back");
      back.onclick = () =>
        render(term, { ...data, items: data.allItems, allItems: null });
      p.append(back);
    }
    p.querySelector("h2").textContent = item.name;
    if (
      (item.full_name && item.full_name !== item.name) ||
      /^[A-Z][A-Z0-9/.-]{1,15}$/.test(item.name)
    )
      p.append(node("p", item.full_name || "英文全称待确认", "full-name"));
    if (data.product_details?.status !== "found")
      p.append(
        node("h3", item.chinese_name),
        node("p", item.summary, "summary"),
      );
    example(p, item.example);
    if (item.confusion) p.append(node("p", item.confusion, "muted"));
    if (data.cached)
      p.append(
        node(
          "p",
          (data.offline ? "服务离线，显示" : "") +
            "本机缓存 · " +
            new Date(data.synced_at).toLocaleDateString("zh-CN"),
          "muted",
        ),
      );
    if (item.generated_at)
      p.append(
        node(
          "p",
          "生成日期：" +
            new Date(item.generated_at).toLocaleDateString("zh-CN"),
          "muted",
        ),
      );
    otherMeaning(p, term, data);
    footer(p, term, data.server, item.slug, data, item);
  }
  function otherMeaning(panel, term, data) {
    if (data.offline) return;
    const button = node("button", "不是这个意思？解释其他含义", "back");
    button.onclick = () => explain(term, lastContext, anchor, true);
    panel.append(button);
  }
  function nearby(selection) {
    if (!selection.rangeCount) return "";
    const range = selection.getRangeAt(0);
    const container = range.commonAncestorContainer;
    const element =
      container.nodeType === 1 ? container : container.parentElement;
    const post = genericPage
      ? element?.closest(
          "p,li,dd,dt,blockquote,td,th,pre,figcaption,h1,h2,h3,h4,h5,h6",
        ) || element?.closest("div")
      : element?.closest('[data-testid="tweetText"]');
    if (
      !post ||
      !post.contains(range.startContainer) ||
      !post.contains(range.endContainer)
    )
      return "";
    const text = post.textContent || "";
    const before = range.cloneRange();
    before.selectNodeContents(post);
    before.setEnd(range.startContainer, range.startOffset);
    // Center on the selected occurrence, not the first match in a long post.
    const position = before.toString().length;
    const start = Math.max(0, Math.min(position - 220, text.length - 600));
    return text.slice(start, start + 600);
  }
  async function explain(
    term,
    context,
    rect,
    another_meaning = false,
    product_lookup = false,
    share_context = false,
  ) {
    if (!canSelect() || !term || term.length > 100) return;
    const key = term + "|" + context;
    if (
      !another_meaning &&
      !product_lookup &&
      !share_context &&
      key === lastSelection &&
      host
    )
      return;
    lastSelection = key;
    lastContext = context;
    sharedContext = share_context;
    const id = ++sequence;
    anchor = rect;
    const panel = shell(term);
    panel.append(
      node("p", product_lookup ? "正在搜索产品资料…" : "正在查词…", "muted"),
      node("div", "", "spinner"),
    );
    place();
    try {
      const data = await chrome.runtime.sendMessage({
        type: "lookup",
        term,
        context,
        another_meaning,
        product_lookup,
        share_context,
      });
      if (id !== sequence) return;
      if (data.disabled) {
        close();
        return;
      }
      render(term, data);
    } catch (error) {
      if (id === sequence)
        render(term, {
          error: failureMessage(
            error,
            "扩展已更新或服务未响应，请刷新网页后再试。",
          ),
        });
    }
  }
  function selection() {
    if (!canSelect()) {
      close();
      return;
    }
    const s = window.getSelection();
    if (!s || s.isCollapsed || !s.rangeCount) return;
    const range = s.getRangeAt(0);
    if (inEditor(range.startContainer) || inEditor(range.endContainer)) return;
    const text = resolveSelectionText(s.toString());
    if (!text) return;
    const r = range.getBoundingClientRect();
    explain(text, nearby(s), {
      left: r.left,
      top: r.top,
      bottom: r.bottom,
    });
  }
  document.addEventListener("mouseup", (e) => {
    if (!e.isTrusted || e.composedPath().includes(host)) return;
    selection();
  });
  document.addEventListener("keyup", (e) => {
    if (e.key === "Escape") close();
    else if (
      e.isTrusted &&
      e.shiftKey &&
      e.key.startsWith("Arrow") &&
      !e.composedPath().includes(host)
    )
      selection();
  });
  document.addEventListener("pointerdown", (e) => {
    if (host && !e.composedPath().includes(host)) close();
  });
  document.addEventListener(
    "scroll",
    (e) => {
      if (host && !e.composedPath().includes(host)) close();
    },
    { capture: true, passive: true },
  );
  window.addEventListener("resize", close);
  window.addEventListener("popstate", close);
  if (genericPage) {
    refreshWebSettings();
    chrome.storage.onChanged.addListener((changes, area) => {
      if (
        area === "local" &&
        ["enabled", "share_context", "enabled_web_matches"].some(
          (key) => changes[key],
        )
      )
        refreshWebSettings();
    });
  }
  chrome.runtime.onMessage.addListener((message) => {
    if (message.type === "context-explain" && canSelect()) {
      const s = window.getSelection();
      if (inEditor(s?.anchorNode) || inEditor(s?.focusNode)) return;
      const text = resolveSelectionText(message.term);
      if (!text) return;
      const r = s?.rangeCount
        ? s.getRangeAt(0).getBoundingClientRect()
        : { left: innerWidth / 2, top: 100, bottom: 120 };
      explain(text, s ? nearby(s) : "", {
        left: r.left,
        top: r.top,
        bottom: r.bottom,
      });
    }
  });
})();
