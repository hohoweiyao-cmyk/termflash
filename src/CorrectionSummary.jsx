import React from "react";
const kinds = {
  different_meaning: "词义不符",
  incorrect: "解释有误",
  example: "例子不对",
  other: "其他问题",
};
export default function CorrectionSummary({ correction: c }) {
  return (
    <>
      <p className="muted">
        对应词义：{c.sense || "旧记录未单独保存词义，可查看关联草稿"} ·{" "}
        {kinds[c.issue_type] || "其他问题"}
      </p>
      {c.reason && (
        <>
          <h4>用户指出的问题</h4>
          <p className="preserve-lines">{c.reason}</p>
        </>
      )}
      {c.context && (
        <>
          <h4>用户提供的原句 · 仅管理员可见</h4>
          <blockquote className="correction-context preserve-lines">
            {c.context}
          </blockquote>
        </>
      )}
      <details>
        <summary>用户看到的原解释（提交快照）</summary>
        <p>
          {c.original.full_name} · {c.original.meaning}
        </p>
        <p className="preserve-lines">{c.original.summary || "未取得解释"}</p>
        {c.original.example && (
          <p className="preserve-lines">原例子：{c.original.example}</p>
        )}
      </details>
      {c.proposed?.summary && (
        <>
          <h4>用户提供的修改稿</h4>
          <p>
            {c.proposed.full_name} · {c.proposed.meaning}
          </p>
          <p className="preserve-lines">{c.proposed.summary}</p>
        </>
      )}
    </>
  );
}
