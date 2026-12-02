import React, { useState } from "react";
import { post } from "./api";
export default function CorrectionForm({ term }) {
  const original = {
    full_name: term.full_name || "",
    meaning: term.chinese_name || "",
    summary: (term.summary || "").slice(0, 2000),
    example: (term.example || "").slice(0, 2000),
  };
  const [proposed, setProposed] = useState({
      full_name: original.full_name,
      meaning: original.meaning,
      summary: original.summary,
    }),
    [reason, setReason] = useState(""),
    [issueType, setIssueType] = useState("other"),
    [context, setContext] = useState(""),
    [status, setStatus] = useState(""),
    [busy, setBusy] = useState(false),
    [sent, setSent] = useState(false);
  const changed = Object.keys(proposed).some(
    (key) => proposed[key] !== original[key],
  );
  return (
    <form
      className="correction"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy || sent) return;
        if (!reason.trim() && !changed) {
          setStatus("请用一句话说明哪里不对。");
          return;
        }
        setBusy(true);
        setStatus("");
        try {
          await post("/extension/corrections", {
            term: term.name,
            term_id: term.id,
            sense: term.sense || "",
            original,
            ...(changed ? { proposed } : {}),
            reason,
            issue_type: issueType,
            context,
          });
          setSent(true);
          setStatus("反馈已收到，编辑会结合这条词义核对处理。");
        } catch (e) {
          setStatus(e.message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>哪里不对？</h2>
      <p className="muted">
        正在反馈：{term.name} · {term.sense || term.chinese_name}
        。说一句就好，不用重写解释。
      </p>
      <div className="correction-kinds" role="group" aria-label="问题类型">
        {[
          ["different_meaning", "词义不符"],
          ["incorrect", "解释有误"],
          ["example", "例子不对"],
        ].map(([value, label]) => (
          <button
            type="button"
            key={value}
            aria-pressed={issueType === value}
            disabled={busy || sent}
            onClick={() => setIssueType(issueType === value ? "other" : value)}
          >
            {label}
          </button>
        ))}
      </div>
      <label>
        问题描述
        <textarea
          maxLength={2000}
          required={!changed}
          disabled={busy || sent}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="例如：这里指另一款同名产品；或：例子里的用法不对。"
        />
      </label>
      <details>
        <summary>补充原句（选填）</summary>
        <label>
          原句或使用场景
          <textarea
            maxLength={600}
            disabled={busy || sent}
            value={context}
            onChange={(e) => setContext(e.target.value)}
            placeholder="最多 600 字，只给管理员查看，请勿填写个人敏感信息。"
          />
        </label>
      </details>
      <details>
        <summary>我也想提供修改后的释义（选填）</summary>
        {[
          ["full_name", "英文全称（不适用可留空）", 250],
          ["meaning", "中文含义", 100],
          ["summary", "建议的正确释义", 2000],
        ].map(([key, title, max]) => (
          <label key={key}>
            {title}
            {key === "summary" ? (
              <textarea
                maxLength={max}
                disabled={busy || sent}
                value={proposed[key]}
                onChange={(e) =>
                  setProposed({ ...proposed, [key]: e.target.value })
                }
              />
            ) : (
              <input
                maxLength={max}
                disabled={busy || sent}
                value={proposed[key]}
                onChange={(e) =>
                  setProposed({ ...proposed, [key]: e.target.value })
                }
              />
            )}
          </label>
        ))}
      </details>
      <p className="muted">
        会附带当前解释供核对；反馈和原句仅管理员可见，不会自动改动公开释义。
      </p>
      <button className="primary" disabled={busy || sent}>
        {busy ? "提交中…" : sent ? "已提交" : "提交反馈"}
      </button>
      <p role="status">{status}</p>
    </form>
  );
}
