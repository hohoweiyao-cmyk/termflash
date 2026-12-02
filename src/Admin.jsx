import React, { useState, useEffect } from "react";
import {
  BookOpen,
  ArrowLeft,
  ArrowSquareOut,
  Check,
  Plus,
  X,
  UploadSimple,
} from "@phosphor-icons/react";
import ReferenceSearch from "./ReferenceSearch";
import UsageStats from "./UsageStats";
import CorrectionSummary from "./CorrectionSummary";
import { api, post, setCSRF } from "./api";
import { LocalLink, TermContent } from "./App";
const labels = {
  usage: "使用统计",
  candidates: "候选词",
  drafts: "草稿审核",
  published: "已核验",
  aiLibrary: "AI 词库",
  sources: "来源导入",
  jobs: "生成任务",
  requests: "用户需求",
  feedback: "用户反馈",
};
const statusName = {
  queued: "等待中",
  running: "生成中",
  completed: "已完成",
  failed: "失败",
};
const categories = [
  "AI 与技术",
  "软件与平台",
  "网络基础",
  "账号与订阅",
  "社交与文化",
  "其他领域",
];
const kinds = ["概念与缩写", "软件与平台", "功能名称", "社交表达"];
const dateText = (v) =>
  v ? new Date(v).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" }) : "—";
function SourceList({ sources = [], origin }) {
  return (
    <details className="source-evidence">
      <summary>
        {origin === "user_request" ? "用户查询发现" : "原帖证据"} ·{" "}
        {sources.length} 条
      </summary>
      {!sources.length && (
        <p>
          {origin === "user_request"
            ? "由用户实际查询加入，不属于首批热帖采样。核对参考资料后可审核发布。"
            : "尚无原帖证据，不能发布到首批词库。"}
        </p>
      )}
      {sources.map((s) => (
        <div className="source-post" key={s.post_id}>
          <a href={s.url} target="_blank" rel="noopener noreferrer">
            {s.author} · 打开原帖 <ArrowSquareOut />
          </a>
          <p>{s.text}</p>
          {s.text_is_excerpt && (
            <small>此处为采样时可见摘录，完整语境请打开原帖。</small>
          )}
          <small>
            采集：{dateText(s.collected_at)} · 点赞 {s.likes ?? "未知"} / 转发{" "}
            {s.reposts ?? "未知"} / 回复 {s.replies ?? "未知"} · 互动总量{" "}
            {s.score ?? "不参与排名"}
          </small>
        </div>
      ))}
    </details>
  );
}
function Editor({ draft, onClose, onSaved, notify }) {
  const [content, setContent] = useState(draft.data),
    [revision, setRevision] = useState(draft.revision),
    [preview, setPreview] = useState(false),
    [review, setReview] = useState(false),
    [busy, setBusy] = useState(false),
    [dirty, setDirty] = useState(false),
    [aliasesText, setAliasesText] = useState(draft.data.aliases.join(", ")),
    [relatedText, setRelatedText] = useState(
      draft.data.related_slugs.join(", "),
    );
  const change = (key, value) => {
    setContent((c) => ({ ...c, [key]: value }));
    setDirty(true);
    setReview(false);
  };
  async function save() {
    setBusy(true);
    try {
      await api("/admin/drafts/" + draft.id, {
        method: "PUT",
        body: JSON.stringify({
          data: {
            ...content,
            aliases: aliasesText
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean),
            related_slugs: relatedText
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean),
          },
          revision,
        }),
      });
      const data = await api("/admin/drafts");
      const latest = data.items.find((d) => d.id === draft.id);
      setRevision(latest.revision);
      setContent(latest.data);
      setDirty(false);
      await onSaved();
      notify("草稿已保存");
      return true;
    } catch (e) {
      notify(e.message);
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function publish() {
    setBusy(true);
    try {
      await post("/admin/drafts/" + draft.id + "/publish", {
        revision,
        review_confirmed: review,
      });
      notify("词目已发布，公开查词现在可以检索到它。");
      onClose();
      await onSaved();
    } catch (e) {
      notify(e.message);
    } finally {
      setBusy(false);
    }
  }
  const fields = [
    ["name", "名称"],
    ["chinese_name", "中文称呼"],
    ["sense", "语境／含义"],
    ["full_name", "英文全称（选填）"],
    ["summary", "一句话解释"],
    ["explanation", "通俗解释"],
    ["where_seen", "常见出现位置"],
    ["example", "具体例子"],
    ["confusion", "易混淆说明（选填）"],
    ["tone", "语气与使用场合（选填）"],
    ["official_url", "官方网站（选填）"],
  ];
  return (
    <section className="editor">
      <div className="section-title">
        <h2>
          {preview ? "发布前预览" : "编辑解释"} · {content.name}
        </h2>
        <button
          className="text-button"
          onClick={() => {
            if (dirty) {
              notify("请先保存修改，再返回列表。");
              return;
            }
            onClose();
          }}
        >
          <ArrowLeft />
          返回列表
        </button>
      </div>
      {draft.suggestion && (
        <aside className="admin-item">
          <h3>网友建议 · 等待核验</h3>
          <CorrectionSummary correction={draft.suggestion} />
          {draft.suggestion.proposed?.summary && (
            <button
              onClick={() => {
                const v = draft.suggestion.proposed;
                setContent((c) => ({
                  ...c,
                  full_name: v.full_name,
                  chinese_name: v.meaning,
                  summary: v.summary.slice(0, 300),
                  explanation: v.summary,
                  references: c.references.map((r) => ({
                    ...r,
                    checked: false,
                  })),
                  verified_at: "",
                }));
                setDirty(true);
                setReview(false);
                notify("建议已填入，尚未保存。请重新核验参考来源后发布。");
              }}
            >
              填入建议（尚未保存）
            </button>
          )}
        </aside>
      )}
      <SourceList origin={draft.origin} sources={draft.sources} />
      <div className="editor-switch">
        <button
          className={!preview ? "active" : ""}
          onClick={() => setPreview(false)}
        >
          编辑内容
        </button>
        <button
          className={preview ? "active" : ""}
          onClick={() => setPreview(true)}
        >
          读者视角预览
        </button>
      </div>
      {preview ? (
        <TermContent term={content} preview />
      ) : (
        <>
          <ReferenceSearch
            content={content}
            notify={notify}
            onAdd={(reference) =>
              change("references", [...content.references, reference])
            }
          />
          <div className="form-grid">
            {fields.map(([key, label]) => (
              <label
                key={key}
                className={
                  [
                    "summary",
                    "explanation",
                    "where_seen",
                    "example",
                    "confusion",
                    "tone",
                  ].includes(key)
                    ? "full"
                    : ""
                }
              >
                {label}
                {[
                  "summary",
                  "explanation",
                  "where_seen",
                  "example",
                  "confusion",
                  "tone",
                ].includes(key) ? (
                  <textarea
                    value={content[key]}
                    onChange={(e) => change(key, e.target.value)}
                    rows={key === "explanation" ? 4 : 2}
                  />
                ) : (
                  <input
                    value={content[key]}
                    onChange={(e) => change(key, e.target.value)}
                  />
                )}
              </label>
            ))}
            <label>
              内容类型
              <select
                value={content.kind}
                onChange={(e) => change("kind", e.target.value)}
              >
                {kinds.map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
            <label>
              所属领域
              <select
                value={content.category}
                onChange={(e) => change("category", e.target.value)}
              >
                {categories.map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
            <label>
              别名（用英文逗号分隔）
              <input
                value={aliasesText}
                onChange={(e) => {
                  setAliasesText(e.target.value);
                  setDirty(true);
                  setReview(false);
                }}
              />
            </label>
            <label>
              相关词链接标识（英文逗号分隔）
              <input
                value={relatedText}
                onChange={(e) => {
                  setRelatedText(e.target.value);
                  setDirty(true);
                  setReview(false);
                }}
              />
            </label>
          </div>
          <section className="references-edit">
            <h3>释义参考来源</h3>
            <p className="muted">
              打开来源核实后再勾选。AI 提供的链接不代表已经核验。
            </p>
            {content.references.map((r, i) => (
              <div className="reference-row" key={i}>
                <input
                  aria-label={"来源标题 " + (i + 1)}
                  placeholder="来源标题"
                  value={r.title}
                  onChange={(e) =>
                    change(
                      "references",
                      content.references.map((v, j) =>
                        j === i
                          ? { ...v, title: e.target.value, checked: false }
                          : v,
                      ),
                    )
                  }
                />
                <input
                  aria-label={"来源链接 " + (i + 1)}
                  placeholder="https://…"
                  value={r.url}
                  onChange={(e) =>
                    change(
                      "references",
                      content.references.map((v, j) =>
                        j === i
                          ? {
                              title: v.title,
                              url: e.target.value,
                              checked: false,
                            }
                          : v,
                      ),
                    )
                  }
                />
                {/^https?:\/\//.test(r.url) && (
                  <a
                    href={r.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="打开参考来源"
                  >
                    <ArrowSquareOut />
                  </a>
                )}
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={r.checked}
                    onChange={(e) =>
                      change(
                        "references",
                        content.references.map((v, j) =>
                          j === i ? { ...v, checked: e.target.checked } : v,
                        ),
                      )
                    }
                  />
                  已核验
                </label>
                {r.provenance && (
                  <small className="reference-provenance">
                    版本 {r.provenance.revision_id} · 获取于{" "}
                    {dateText(r.provenance.fetched_at)} ·{" "}
                    <a
                      href={r.provenance.license_url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      资料许可
                    </a>
                  </small>
                )}
                <button
                  aria-label="删除参考来源"
                  onClick={() =>
                    change(
                      "references",
                      content.references.filter((_, j) => j !== i),
                    )
                  }
                >
                  <X />
                </button>
              </div>
            ))}
            <button
              onClick={() =>
                change("references", [
                  ...content.references,
                  { title: "", url: "", checked: false },
                ])
              }
            >
              <Plus />
              添加来源
            </button>
            <label className="date-field">
              核验日期（北京时间）
              <input
                type="date"
                value={content.verified_at}
                onChange={(e) => change("verified_at", e.target.value)}
              />
            </label>
          </section>
        </>
      )}
      <div className="editor-actions">
        <button className="primary" disabled={busy || !dirty} onClick={save}>
          {busy ? "处理中…" : dirty ? "保存草稿" : "草稿已保存"}
        </button>
        {preview && (
          <>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={review}
                onChange={(e) => setReview(e.target.checked)}
              />
              我已人工核验释义、语境与全部来源
            </label>
            <button disabled={busy || dirty || !review} onClick={publish}>
              审核通过并发布
            </button>
          </>
        )}
        {dirty && (
          <button className="text-button" onClick={onClose}>
            放弃本次未保存修改
          </button>
        )}
        {dirty && preview && <span className="muted">请先保存，再发布。</span>}
      </div>
    </section>
  );
}
export default function Admin() {
  const [session, setSession] = useState(null),
    [ready, setReady] = useState(false),
    [password, setPassword] = useState(""),
    [tab, setTab] = useState("candidates"),
    [data, setData] = useState({
      candidates: [],
      drafts: [],
      published: [],
      posts: [],
      jobs: [],
      feedback: [],
      history: [],
      misses: [],
      requests: [],
      corrections: [],
      aiLibrary: [],
    }),
    [message, setMessage] = useState(""),
    [editor, setEditor] = useState(null),
    [busy, setBusy] = useState(false),
    [json, setJson] = useState(""),
    [importChecked, setImportChecked] = useState(false),
    [versionView, setVersionView] = useState(null),
    [newTerm, setNewTerm] = useState("");
  function fail(e) {
    setMessage(e.message);
    if (e.status === 401) {
      setSession(null);
      setCSRF("");
    }
  }
  async function load() {
    try {
      const s = await api("/admin/session");
      const [c, d, p, src, j, f, h, m, requests, corrections, aiLibrary] =
        await Promise.all([
          api("/admin/candidates"),
          api("/admin/drafts"),
          api("/admin/published"),
          api("/admin/posts"),
          api("/admin/jobs"),
          api("/admin/feedback"),
          api("/admin/history"),
          api("/admin/search-misses"),
          api("/admin/requests"),
          api("/admin/corrections"),
          api("/admin/ai-library"),
        ]);
      setCSRF(s.csrf);
      setSession(s);
      setData({
        candidates: c.items,
        drafts: d.items,
        published: p.items,
        posts: src.items,
        jobs: j.items,
        feedback: f.items,
        history: h.items,
        misses: m.items,
        requests: requests.items,
        corrections: corrections.items,
        aiLibrary: aiLibrary.items,
      });
      return d.items;
    } catch (e) {
      fail(e);
    }
  }
  useEffect(() => {
    load().finally(() => setReady(true));
  }, []);
  const active = data.jobs.some((j) =>
    ["queued", "running"].includes(j.status),
  );
  useEffect(() => {
    if (!session || !active) return;
    const t = setInterval(load, 2000);
    return () => clearInterval(t);
  }, [Boolean(session), active]);
  async function act(fn) {
    setBusy(true);
    try {
      await fn();
      await load();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }
  async function createDraft(id, suggestion) {
    await act(async () => {
      const r = await post("/admin/candidates/" + id + "/draft");
      const ds = await api("/admin/drafts");
      setEditor({ ...ds.items.find((d) => d.id === r.id), suggestion });
      setTab("drafts");
    });
  }
  async function generate(kind, id) {
    await act(async () => {
      await post("/admin/generate", { kind, target_id: id });
      setMessage(
        "已加入生成队列。完成后进入草稿审核，失败可在生成任务中重试。",
      );
    });
  }
  if (!ready) return <p className="loading">正在检查管理会话…</p>;
  if (!session)
    return (
      <div className="login-page">
        <LocalLink to="/" className="brand">
          <img
            className="brand-mark"
            src="/brand/termflash-48.png"
            alt=""
            width="32"
            height="32"
          />
          <strong>词闪</strong>
        </LocalLink>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              const s = await post("/login", { password });
              setCSRF(s.csrf);
              setPassword("");
              setMessage("");
              await load();
            } catch (e) {
              setMessage(e.message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <span className="eyebrow">内容管理</span>
          <h1>让每个解释，都经得起查。</h1>
          <p>登录后管理来源、草稿与已发布词目。</p>
          <label>
            管理员密码
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </label>
          <button className="primary" disabled={busy}>
            {busy ? "正在登录…" : "登录后台"}
          </button>
          <p className="message" role="status">
            {message}
          </p>
          <p className="muted">
            本机初始密码保存在项目 data/admin-password.txt。
          </p>
          <LocalLink to="/">返回公开网站</LocalLink>
        </form>
      </div>
    );
  return (
    <div className="admin">
      <header className="admin-header">
        <LocalLink to="/" className="brand">
          <img
            className="brand-mark"
            src="/brand/termflash-48.png"
            alt=""
            width="32"
            height="32"
          />
          <strong>词闪</strong>
          <span>内容管理</span>
        </LocalLink>
        <div>
          <LocalLink to="/">查看网站</LocalLink>
          <button
            onClick={() =>
              act(async () => {
                await post("/admin/logout");
                setSession(null);
                setCSRF("");
              })
            }
          >
            退出登录
          </button>
        </div>
      </header>
      <main className="admin-main">
        <div className="admin-heading">
          <div>
            <span className="eyebrow">编辑工作台</span>
            <h1>从真实语境，到清楚解释。</h1>
          </div>
          <p>
            来源 {session.stats.posts} · 候选 {session.stats.candidates} · 草稿{" "}
            {session.stats.drafts} · 已发布 {session.stats.published}
          </p>
        </div>
        {!session.ai_configured && (
          <div className="notice">
            AI
            服务尚未配置。你仍可导入来源、手动编辑和审核；生成任务会说明缺少的配置，不会生成虚构内容。
          </div>
        )}
        <nav className="admin-tabs">
          {Object.entries(labels).map(([key, label]) => (
            <button
              key={key}
              className={tab === key ? "active" : ""}
              onClick={() => {
                if (editor) {
                  setMessage("请先保存并退出当前编辑。");
                  return;
                }
                setTab(key);
                setVersionView(null);
              }}
            >
              {label}
              {key === "drafts" && data.drafts.length > 0 ? (
                <span>{data.drafts.length}</span>
              ) : null}
            </button>
          ))}
        </nav>
        {message && (
          <div className="notice" role="status">
            {message}
            <button aria-label="关闭提示" onClick={() => setMessage("")}>
              <X />
            </button>
          </div>
        )}
        {editor ? (
          <Editor
            key={editor.id}
            draft={editor}
            onClose={() => setEditor(null)}
            onSaved={load}
            notify={setMessage}
          />
        ) : (
          <>
            {tab === "usage" && <UsageStats onAuthError={fail} />}
            {tab === "candidates" && (
              <>
                <div className="section-title">
                  <h2>待解释的词</h2>
                  <span className="muted">
                    按来源最高互动量排序，再按独立线程数排序
                  </span>
                </div>
                <form
                  className="inline-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    act(async () => {
                      await post("/admin/candidates", {
                        name: newTerm,
                        sense: "待确认语境",
                        aliases: [],
                      });
                      setNewTerm("");
                      setMessage(
                        "候选词已添加，发布前仍需补齐真实 X 来源证据。",
                      );
                    });
                  }}
                >
                  <input
                    aria-label="手动添加候选词"
                    placeholder="手动添加候选词"
                    value={newTerm}
                    onChange={(e) => setNewTerm(e.target.value)}
                    maxLength={100}
                    required
                  />
                  <button disabled={busy}>
                    <Plus />
                    添加
                  </button>
                </form>
                {data.candidates.length ? (
                  data.candidates.map((c) => (
                    <div className="admin-item" key={c.id}>
                      <div className="item-line">
                        <div>
                          <h3>
                            {c.name}
                            <span>{c.sense}</span>
                          </h3>
                          <p>
                            {c.category} ·{" "}
                            {c.origin === "user_request"
                              ? "用户查询发现"
                              : `最高互动 ${c.max_score ?? "未取得"} · ${c.source_count} 个独立线程`}
                          </p>
                        </div>
                        <div className="button-group">
                          <button
                            disabled={busy || !!c.term?.is_published}
                            onClick={() => generate("draft", c.id)}
                          >
                            AI 起草
                          </button>
                          <button
                            disabled={busy}
                            onClick={() => createDraft(c.id)}
                          >
                            手动编辑
                          </button>
                        </div>
                      </div>
                      <SourceList origin={c.origin} sources={c.sources} />
                    </div>
                  ))
                ) : (
                  <Empty
                    title="先从真实帖子开始"
                    text="到“来源导入”添加采样结果，再提取候选词。"
                  />
                )}
              </>
            )}
            {tab === "drafts" && (
              <>
                <div className="section-title">
                  <h2>等待人工核验</h2>
                  <span className="muted">草稿不会出现在公开查词中</span>
                </div>
                {data.drafts.length ? (
                  data.drafts.map((d) => (
                    <div className="admin-item item-line" key={d.id}>
                      <div>
                        <h3>
                          {d.data.name}
                          <span>{d.data.sense}</span>
                        </h3>
                        <p>{d.data.summary}</p>
                        <small>
                          更新于 {dateText(d.updated_at)} · 修订 {d.revision}
                        </small>
                      </div>
                      <button onClick={() => setEditor(d)}>编辑与预览</button>
                    </div>
                  ))
                ) : (
                  <Empty
                    title="还没有待审核草稿"
                    text="从候选词列表生成草稿，或直接手动编辑。"
                  />
                )}
              </>
            )}
            {tab === "published" && (
              <>
                <h2>线上词库</h2>
                {data.published.length ? (
                  data.published.map((t) => (
                    <div className="admin-item item-line" key={t.id}>
                      <div>
                        <h3>
                          <LocalLink to={"/terms/" + t.slug}>
                            {t.name}
                          </LocalLink>
                          <span>{t.sense}</span>
                        </h3>
                        <p>{t.summary}</p>
                        <small>
                          版本 {t.version} · 链接标识 {t.slug}
                        </small>
                      </div>
                      <div className="button-group">
                        <button
                          disabled={busy}
                          onClick={() =>
                            act(async () => {
                              const r = await post(
                                "/admin/terms/" + t.id + "/edit",
                              );
                              const ds = await api("/admin/drafts");
                              setEditor({
                                ...ds.items.find((d) => d.id === r.id),
                                suggestion,
                              });
                              setTab("drafts");
                            })
                          }
                        >
                          创建修改草稿
                        </button>
                        <button
                          onClick={() =>
                            act(async () => {
                              await post("/admin/terms/" + t.id + "/unpublish");
                              setMessage("词目已下架，历史版本仍然保留。");
                            })
                          }
                        >
                          下架
                        </button>
                      </div>
                    </div>
                  ))
                ) : (
                  <Empty
                    title="还没有正式发布的词目"
                    text="演示内容不计入正式词库。审核并发布后，网站会展示真实词库。"
                  />
                )}
                <h3 className="history-title">历史版本与下架内容</h3>
                {data.history.map((t) => (
                  <div className="history-row" key={t.id}>
                    <span>
                      {t.slug} · {t.is_published ? "已发布" : "已下架"}
                    </span>
                    <button
                      onClick={() =>
                        act(async () => {
                          const v = await api(
                            "/admin/terms/" + t.id + "/versions",
                          );
                          setVersionView({ id: t.id, items: v.items });
                        })
                      }
                    >
                      查看版本
                    </button>
                  </div>
                ))}
                {versionView && (
                  <div className="history-panel">
                    {versionView.items.map((v) => (
                      <div className="history-row" key={v.version}>
                        <span>
                          版本 {v.version} · {v.data.name} ·{" "}
                          {dateText(v.created_at)}
                        </span>
                        <button
                          onClick={() =>
                            act(async () => {
                              const r = await post(
                                "/admin/terms/" + versionView.id + "/restore",
                                { version: v.version },
                              );
                              const ds = await api("/admin/drafts");
                              setEditor({
                                ...ds.items.find((d) => d.id === r.id),
                                suggestion,
                              });
                              setTab("drafts");
                              setMessage(
                                "历史版本已恢复为草稿，重新核验后可以发布。",
                              );
                            })
                          }
                        >
                          恢复为草稿
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
            {tab === "sources" && (
              <>
                <h2>导入 X 热帖采样结果</h2>
                <p className="muted">
                  仅导入你已核对的真实原帖。互动数据未知用 null，不要填
                  0。时间按采集日回溯 30 天，以北京时间划定范围。
                </p>
                <div className="import-box">
                  <a href="/import-template.json" download>
                    下载导入模板
                  </a>
                  <label className="file-input">
                    <UploadSimple />
                    读取 JSON 文件
                    <input
                      type="file"
                      accept=".json,application/json"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        if (file.size > 3000000) {
                          setMessage("文件过大，请分批导入");
                          return;
                        }
                        setJson(await file.text());
                        setImportChecked(false);
                      }}
                    />
                  </label>
                  <label>
                    采样数据
                    <textarea
                      className="json-input"
                      value={json}
                      onChange={(e) => {
                        setJson(e.target.value);
                        setImportChecked(false);
                      }}
                      placeholder={'{ "posts": [...] }'}
                      rows={9}
                    />
                  </label>
                  <label className="checkbox">
                    <input
                      type="checkbox"
                      checked={importChecked}
                      onChange={(e) => setImportChecked(e.target.checked)}
                    />
                    已核对原帖、简体中文语境、相关性及采集时的互动数据
                  </label>
                  <button
                    className="primary"
                    disabled={busy || !importChecked || !json.trim()}
                    onClick={() =>
                      act(async () => {
                        let raw;
                        try {
                          raw = JSON.parse(json);
                        } catch {
                          throw new Error("JSON 格式不正确，请检查括号与引号");
                        }
                        const r = await post("/admin/import", raw);
                        setMessage(
                          `导入完成：新增 ${r.added}，重复 ${r.duplicates}，转帖跳过 ${r.skipped}，未排名 ${r.unranked}，涉及候选 ${r.candidates}。`,
                        );
                        setJson("");
                        setImportChecked(false);
                      })
                    }
                  >
                    校验并导入
                  </button>
                </div>
                <h3>已导入来源 · {data.posts.length} 条</h3>
                {data.posts.map((p) => (
                  <div className="admin-item" key={p.post_id}>
                    <div className="item-line">
                      <a href={p.url} target="_blank" rel="noopener noreferrer">
                        {p.author} · 互动 {p.score ?? "未取得"}{" "}
                        <ArrowSquareOut />
                      </a>
                      <button
                        disabled={busy}
                        onClick={() => generate("extract", p.post_id)}
                      >
                        AI 提取名词
                      </button>
                    </div>
                    <p>{p.text}</p>
                    <small>
                      {dateText(p.published_at)} · 采集于{" "}
                      {dateText(p.collected_at)}
                    </small>
                  </div>
                ))}
              </>
            )}
            {tab === "jobs" && (
              <>
                <h2>生成任务</h2>
                {data.jobs.length ? (
                  data.jobs.map((j) => (
                    <div className="admin-item item-line" key={j.id}>
                      <div>
                        <h3>
                          {j.kind === "draft" ? "解释草稿" : "提取名词"}
                          <span className={"job " + j.status}>
                            {statusName[j.status]}
                          </span>
                        </h3>
                        <p>
                          {j.error ||
                            (j.status === "completed"
                              ? "结果已保存到对应列表。"
                              : "后台处理中，离开这个页面不会取消任务。")}
                        </p>
                        <small>{dateText(j.created_at)}</small>
                      </div>
                      {j.status === "failed" && (
                        <button
                          disabled={busy}
                          onClick={() =>
                            act(() => post("/admin/jobs/" + j.id + "/retry"))
                          }
                        >
                          重试
                        </button>
                      )}
                    </div>
                  ))
                ) : (
                  <Empty
                    title="暂无生成任务"
                    text="从候选词或来源列表发起 AI 生成。"
                  />
                )}
              </>
            )}
            {tab === "aiLibrary" && (
              <section>
                <h2>历史 AI 词库</h2>
                <p>
                  可直接查阅和复用，尚未人工核验。可打开审核草稿或暂时下架；网友异议在“用户反馈”中复核。
                </p>
                {!data.aiLibrary.length && (
                  <p>暂无历史 AI 解释。新查询只返回当次结果。</p>
                )}
                {data.aiLibrary.map((t) => (
                  <div className="admin-item" key={t.id}>
                    <h3>
                      {t.name} · {t.sense}
                    </h3>
                    <p>{t.summary}</p>
                    <p>
                      {t.superseded
                        ? "已转入人工版本"
                        : t.active
                          ? "AI 解释 · 可查阅"
                          : "已下架"}{" "}
                      · {new Date(t.generated_at).toLocaleDateString("zh-CN")}
                    </p>
                    <div className="button-group">
                      <button onClick={() => createDraft(t.candidate_id)}>
                        打开审核草稿
                      </button>
                      {!t.superseded && (
                        <button
                          onClick={() =>
                            act(() =>
                              post(
                                "/admin/ai-library/" + t.id + "/visibility",
                                { active: !t.active },
                              ),
                            )
                          }
                        >
                          {t.active ? "暂时下架" : "恢复查阅"}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </section>
            )}
            {tab === "requests" && (
              <>
                <h2>历史查询和主动反馈</h2>
                <p className="muted">
                  历史查询和主动反馈可形成候选。历史 AI
                  成功解释时保留待审草稿。重复查询合并，已有人工草稿不覆盖。最近
                  500 个词；每词最多保留最近 5 段已允许分享的语境。
                </p>
                {!data.requests.length && <p>暂时没有新需求。</p>}
                {data.requests.map((r) => (
                  <div className="admin-item" key={r.id}>
                    <div className="item-line">
                      <h3>
                        {r.term}
                        <span>查询 {r.count} 次</span>
                      </h3>
                      <button onClick={() => createDraft(r.candidate_id)}>
                        打开词目草稿
                      </button>
                    </div>
                    <p>最近查询：{dateText(r.last_seen)}</p>
                    {r.answer ? (
                      <>
                        <p>
                          {r.answer.full_name || "英文全称尚未确认或不适用"} ·{" "}
                          {r.answer.meaning}
                        </p>
                        <p>{r.answer.summary}</p>
                        <small>
                          AI 查询解释 ·
                          未核验；已有草稿请与此处对照，不会被自动覆盖。
                        </small>
                      </>
                    ) : (
                      <p>暂未取得 AI 解释，需求已记录。</p>
                    )}
                    {r.contexts.map((c, i) => (
                      <blockquote key={i}>{c}</blockquote>
                    ))}
                  </div>
                ))}
              </>
            )}
            {tab === "feedback" && (
              <>
                <h2>释义修改建议</h2>
                <p className="muted">
                  网友建议不会自动公开。对照后打开关联草稿修改，再走核验、预览和发布流程。
                </p>
                {!data.corrections.length && <p>暂无修改建议。</p>}
                {data.corrections.map((c) => (
                  <div className="admin-item" key={c.id}>
                    <h3>
                      {c.term}
                      <span>{c.status === "new" ? "待审核" : "已处理"}</span>
                    </h3>
                    <CorrectionSummary correction={c} />
                    <small>{dateText(c.created_at)}</small>
                    <div className="button-group">
                      <button onClick={() => createDraft(c.candidate_id, c)}>
                        查看并修改草稿
                      </button>
                      {c.status === "new" && (
                        <button
                          onClick={() =>
                            act(() =>
                              post("/admin/corrections/" + c.id + "/resolve"),
                            )
                          }
                        >
                          标记已处理
                        </button>
                      )}
                    </div>
                  </div>
                ))}
                <h2>历史无结果查询</h2>
                <p className="muted">
                  正式词库最近 90
                  天的查询次数；演示查词不计入统计，不记录访问者身份。
                </p>
                {data.misses.map((m) => (
                  <div className="history-row" key={m.query}>
                    <strong>{m.query}</strong>
                    <span>
                      {m.count} 次 · 最近 {dateText(m.last_seen)}
                    </span>
                  </div>
                ))}
                {!data.misses.length && <p className="muted">暂无记录</p>}
                <h2 className="history-title">用户反馈</h2>
                {data.feedback.length ? (
                  data.feedback.map((f) => (
                    <div className="admin-item item-line" key={f.id}>
                      <div>
                        <h3>
                          {
                            {
                              missing: "想查的词",
                              correction: "纠错",
                              unclear: "仍不明白",
                              understood: "看懂了",
                            }[f.kind]
                          }
                          <span>{f.query}</span>
                        </h3>
                        <p>{f.message || f.term_id}</p>
                        <small>
                          {dateText(f.created_at)} ·{" "}
                          {f.status === "resolved" ? "已处理" : "待处理"}
                        </small>
                      </div>
                      {f.status === "new" && (
                        <div className="button-group">
                          {f.kind === "missing" && f.query && (
                            <button
                              onClick={() =>
                                act(async () => {
                                  await post("/admin/candidates", {
                                    name: f.query,
                                    sense: "待确认语境",
                                    aliases: [],
                                  });
                                  setMessage(
                                    "已加入候选列表，仍需核验语境与来源。",
                                  );
                                })
                              }
                            >
                              加入候选
                            </button>
                          )}
                          <button
                            onClick={() =>
                              act(() =>
                                post("/admin/feedback/" + f.id + "/resolve"),
                              )
                            }
                          >
                            标记已处理
                          </button>
                        </div>
                      )}
                    </div>
                  ))
                ) : (
                  <Empty
                    title="还没有用户反馈"
                    text="用户提交的词语、纠错与理解反馈会显示在这里。"
                  />
                )}
              </>
            )}
          </>
        )}
      </main>
      <footer className="admin-footer">
        AI 解释可直接查阅；完成来源核验并发布后，才标记“已核验”。
      </footer>
    </div>
  );
}
function Empty({ title, text }) {
  return (
    <div className="empty admin-empty">
      <BookOpen size={40} />
      <h3>{title}</h3>
      <p>{text}</p>
    </div>
  );
}
