import React, { useEffect, useRef, useState } from "react";
import { ArrowSquareOut, MagnifyingGlass } from "@phosphor-icons/react";
import { api } from "./api";
const date = (v) =>
  new Date(v).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" });
export default function ReferenceSearch({ content, onAdd, notify }) {
  const [query, setQuery] = useState(
    (content.full_name || content.name).slice(0, 120),
  );
  const [scope, setScope] = useState(
    content.kind === "社交表达" ? "wiktionary" : "all",
  );
  const [result, setResult] = useState(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [details, setDetails] = useState({}),
    [loading, setLoading] = useState(""),
    [detailErrors, setDetailErrors] = useState({});
  const controller = useRef(null),
    generation = useRef(0);
  useEffect(
    () => () => {
      generation.current++;
      controller.current?.abort();
    },
    [],
  );
  async function search(event) {
    event?.preventDefault();
    const q = query.trim();
    if (!q) return;
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    const id = ++generation.current;
    setBusy(true);
    setError("");
    setResult(null);
    setDetails({});
    setLoading("");
    setDetailErrors({});
    try {
      const data = await api("/admin/reference-search", {
        method: "POST",
        signal: abort.signal,
        body: JSON.stringify({ query: q, scope }),
      });
      if (id === generation.current)
        setResult({ ...data, name: content.name, sense: content.sense });
    } catch (e) {
      if (id === generation.current && e.name !== "AbortError")
        setError(e.message);
    } finally {
      if (id === generation.current) setBusy(false);
    }
  }
  async function expand(item) {
    const key = `${item.site}:${item.page_id}`,
      id = generation.current;
    setLoading(key);
    setDetailErrors((s) => ({ ...s, [key]: "" }));
    try {
      const data = await api("/admin/reference-detail", {
        method: "POST",
        signal: controller.current?.signal,
        body: JSON.stringify({
          site: item.site,
          page_id: item.page_id,
          query: result.query,
        }),
      });
      if (id === generation.current) setDetails((s) => ({ ...s, [key]: data }));
    } catch (e) {
      if (id === generation.current && e.name !== "AbortError")
        setDetailErrors((s) => ({ ...s, [key]: e.message }));
    } finally {
      if (id === generation.current) setLoading("");
    }
  }
  const stale =
    result && (result.name !== content.name || result.sense !== content.sense);
  const exists = (d) =>
    content.references.some(
      (r) =>
        r.url === d.revision_url ||
        r.url === d.url ||
        r.provenance?.article_url === d.url,
    );
  function add(d) {
    if (exists(d)) return;
    if (content.references.length >= 20)
      return notify("最多保留 20 条参考来源，请先整理已有来源。");
    onAdd({
      title: `${d.label} · ${d.title}`.slice(0, 200),
      url: d.revision_url,
      checked: false,
      provenance: {
        site: d.site,
        page_id: d.page_id,
        revision_id: d.revision_id,
        fetched_at: d.fetched_at,
        article_url: d.url,
        license_url: d.license_url,
      },
    });
    notify("已加入待核验来源。请核对后保存草稿。");
  }
  return (
    <section className="reference-search" aria-label="查找参考资料">
      <div className="reference-heading">
        <div>
          <h3>查找参考资料</h3>
          <p>先找对含义，再对照来源审核。</p>
        </div>
        <span className="reference-badge">百科 / 词典</span>
      </div>
      <p className="reference-context">
        当前语境：<strong>{content.name}</strong> ·{" "}
        {content.sense || "尚未填写"}
      </p>
      <form className="reference-query" onSubmit={search}>
        <label>
          检索关键词
          <input
            maxLength={120}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="例如 Obsidian vault、词元、机场"
            required
            disabled={busy}
          />
        </label>
        <label>
          资料范围
          <select
            value={scope}
            onChange={(e) => setScope(e.target.value)}
            disabled={busy}
          >
            <option value="all">百科和词典</option>
            <option value="wikipedia">维基百科</option>
            <option value="wiktionary">维基词典</option>
          </select>
        </label>
        <button className="primary" disabled={busy || !query.trim()}>
          <MagnifyingGlass />
          {busy ? "正在查找…" : "查找参考资料"}
        </button>
      </form>
      <p className="muted reference-help">
        遇到同名词，可在关键词中加入产品名或领域。只发送上面的检索关键词；搜索结果不会自动成为正确释义。
      </p>
      {["功能名称", "软件与平台"].includes(content.kind) && (
        <p className="reference-warning">
          具体功能、订阅额度和操作方法，优先对照产品官方文档。
        </p>
      )}
      {error && (
        <p role="alert" className="reference-warning">
          {error}，可再次点击查找。
        </p>
      )}
      {stale && (
        <p role="status" className="reference-warning">
          名称或语境已修改，请调整关键词并重新查找后再加入来源。
        </p>
      )}
      <div aria-live="polite">
        {busy && (
          <p className="muted">正在查询外部资料，原有草稿可以继续编辑。</p>
        )}
        {result && (
          <p className="muted">
            检索“{result.query}” ·{" "}
            {result.groups.reduce((n, g) => n + g.items.length, 0)}{" "}
            个候选。以下为资料原文，尚未判断是否符合当前语境。
          </p>
        )}
      </div>
      {result && (
        <details className="reference-results" open key={result.query + scope}>
          <summary>候选参考资料 · 点击收起或展开</summary>
          {result.groups.map((group) => (
            <section className="reference-group" key={group.site}>
              <h4>{group.label}</h4>
              {group.error ? (
                <p role="status" className="reference-warning">
                  {group.error}。其他来源的结果仍可使用。
                </p>
              ) : !group.items.length ? (
                <p className="muted">
                  本次未找到候选。可尝试全称、别名或简繁体写法；这不代表该词不存在。
                </p>
              ) : (
                group.items.map((item) => {
                  const key = `${item.site}:${item.page_id}`,
                    d = details[key];
                  return (
                    <article className="reference-card" key={key}>
                      <div className="reference-card-title">
                        <a
                          href={d?.url || item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {d?.title || item.title} <ArrowSquareOut />
                        </a>
                        <span className="reference-badge">
                          {d?.disambiguation
                            ? "同名词列表 · 需选义项"
                            : "候选 · 待核对"}
                        </span>
                      </div>
                      {!d && (
                        <p className="reference-snippet">
                          {item.snippet ||
                            "搜索结果没有摘要，请展开正文或打开原文。"}
                        </p>
                      )}
                      {d ? (
                        <div className="reference-detail">
                          {d.disambiguation && (
                            <p className="reference-warning">
                              这是消歧页，请打开原文选择具体含义，再用该名称重新检索。
                            </p>
                          )}
                          {d.empty ? (
                            <p>
                              未取得可用正文，请打开原文核对；不会将空白内容当成释义。
                            </p>
                          ) : (
                            <>
                              <h5>正文节选</h5>
                              <p className="reference-excerpt">{d.lead}</p>
                              {d.passages.length > 0 && (
                                <details>
                                  <summary>
                                    关键词相关段落 · {d.passages.length} 段
                                  </summary>
                                  <p className="muted">
                                    按文字匹配选出，可能包含其他含义；完整上下文见原文。
                                  </p>
                                  {d.passages.map((p, i) => (
                                    <p className="reference-excerpt" key={i}>
                                      {p}
                                    </p>
                                  ))}
                                </details>
                              )}
                            </>
                          )}
                          <p className="reference-meta">
                            原文修订：{date(d.revised_at)} · 获取：
                            {date(d.fetched_at)}（北京时间）
                            <br />
                            <a
                              href={d.revision_url}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              查看此版本
                            </a>{" "}
                            ·{" "}
                            <a
                              href={d.license_url}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              CC BY-SA 4.0
                            </a>{" "}
                            ·
                            请同时核对页面的许可例外。复用文字需注明来源、修改及相应许可。
                          </p>
                          <button
                            disabled={
                              stale || d.disambiguation || d.empty || exists(d)
                            }
                            onClick={() => add(d)}
                          >
                            {exists(d) ? "已在参考来源中" : "加入待核验来源"}
                          </button>
                        </div>
                      ) : (
                        <button
                          className="text-button"
                          disabled={Boolean(loading) || busy}
                          onClick={() => expand(item)}
                        >
                          {loading === key
                            ? "正在读取…"
                            : detailErrors[key]
                              ? "重试读取正文"
                              : "展开参考正文"}
                        </button>
                      )}
                      {detailErrors[key] && (
                        <p role="alert" className="reference-warning">
                          {detailErrors[key]}
                        </p>
                      )}
                    </article>
                  );
                })
              )}
            </section>
          ))}
        </details>
      )}
    </section>
  );
}
