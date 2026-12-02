import React, { useState } from "react";
import { post } from "./api";
export default function ProductDetails({ term, context = "", details = null }) {
  const [result, setResult] = useState(details),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function search() {
    setBusy(true);
    setError("");
    try {
      const r = await post("/extension/explain", {
        term,
        context,
        product_lookup: true,
      });
      setResult(r.product_details || null);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="explain-section product-details">
      {result && (
        <>
          <h2>产品功能与更新</h2>
          {result.status === "found" && (
            <>
              <p>
                {result.identity} · {result.summary}
              </p>
              <ul>
                {result.features.map((f, i) => (
                  <li key={i}>{f.text}</li>
                ))}
              </ul>
              {result.update && <p>本次更新：{result.update.text}</p>}
              <small>
                AI 根据搜索资料整理 ·{" "}
                {new Date(result.checked_at).toLocaleDateString("zh-CN")}
                {result.cached ? " · 缓存" : ""}
              </small>
              {result.sources.map((s) => (
                <p key={s.url}>
                  <a href={s.url} target="_blank" rel="noopener noreferrer">
                    {s.title}
                  </a>
                </p>
              ))}
            </>
          )}
          {result.note && <p>{result.note}</p>}
        </>
      )}
      {(!result || result.status !== "found") && (
        <button disabled={busy} onClick={search}>
          {busy
            ? "正在搜索产品资料…"
            : result
              ? "稍后重查产品资料"
              : "查产品功能与更新"}
        </button>
      )}
      {error && <p role="status">{error}</p>}
    </section>
  );
}
