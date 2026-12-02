import React, { lazy, Suspense, useState, useEffect, useRef } from "react";
import {
  MagnifyingGlass,
  CaretRight,
  ArrowLeft,
  Check,
  LinkSimple,
  ArrowSquareOut,
} from "@phosphor-icons/react";
import { api, post } from "./api";
import CorrectionForm from "./CorrectionForm";
import Pronunciation from "./Pronunciation";
import ProductDetails from "./ProductDetails";
import { hosted, product } from "./deployment";
import "../extension/english-scope.js";
const Admin = hosted ? null : lazy(() => import("./Admin"));
const routeHref = (to) => (hosted ? "#" + to : to);
function currentRoute() {
  if (hosted) {
    const hash = location.hash;
    return new URL(
      hash.startsWith("#/") && !hash.startsWith("#//") ? hash.slice(1) : "/",
      location.origin,
    );
  }
  return new URL(location.href);
}
function useRoute() {
  const [url, setUrl] = useState(currentRoute);
  useEffect(() => {
    const f = () => {
      setUrl(currentRoute());
      window.scrollTo(0, 0);
    };
    addEventListener("popstate", f);
    if (hosted) addEventListener("hashchange", f);
    return () => {
      removeEventListener("popstate", f);
      if (hosted) removeEventListener("hashchange", f);
    };
  }, []);
  return url;
}
export function go(to, state = null) {
  history.pushState(state, "", routeHref(to));
  dispatchEvent(new PopStateEvent("popstate"));
}
export function LocalLink({ to, children, ...props }) {
  return (
    <a
      href={routeHref(to)}
      {...props}
      onClick={(e) => {
        if (!e.metaKey && !e.ctrlKey && !e.shiftKey) {
          e.preventDefault();
          go(to);
        }
      }}
    >
      {children}
    </a>
  );
}
const shortCat = {
  "AI 与技术": "AI",
  网络基础: "技术",
  社交与文化: "社交",
  其他领域: "其他",
  软件与平台: "软件",
  账号与订阅: "账号",
};
export function TermContent({
  term,
  preview = false,
  related = [],
  productDetails = null,
  context = "",
}) {
  return (
    <article className="term-content">
      <div className="eyebrow">
        {!term.demo && !preview && (
          <span className="badge">
            {term.review_status === "ai" ? "AI 解释 · 未核验" : "已核验"}
          </span>
        )}
        <span className="badge">{term.category}</span>
        <span>
          {term.kind} · {term.sense}
        </span>
      </div>
      <h1>
        {term.name}
        <span>{term.chinese_name}</span>
      </h1>
      {/[a-z]/i.test(term.name) && !/\p{Script=Han}/u.test(term.name) && (
        <Pronunciation key={term.name} term={term.name} />
      )}
      {(term.full_name || /^[A-Z][A-Z0-9/.-]{1,15}$/.test(term.name)) && (
        <p className="full-name">{term.full_name || "英文全称待确认"}</p>
      )}
      <p className="definition">{term.summary}</p>
      {term.explanation !== term.summary && (
        <p className="explanation">{term.explanation}</p>
      )}
      {!hosted && !preview && !term.demo && (
        <ProductDetails
          key={term.id}
          term={term.name}
          context={context}
          details={productDetails}
        />
      )}
      <div className="explain-section">
        <h2>在哪里会遇到？</h2>
        <p>{term.where_seen}</p>
      </div>
      <div className="example">
        <span>举个例子</span>
        <p>{term.example}</p>
      </div>
      {term.confusion && (
        <div className="explain-section">
          <h2>别混淆</h2>
          <p>{term.confusion}</p>
        </div>
      )}
      {term.tone && (
        <div className="explain-section">
          <h2>语气与使用场合</h2>
          <p>{term.tone}</p>
        </div>
      )}
      {term.official_url && (
        <a
          className="external"
          href={term.official_url}
          target="_blank"
          rel="noopener noreferrer"
        >
          访问官方网站 <ArrowSquareOut />
        </a>
      )}
      {related.length > 0 && (
        <div className="related">
          <h2>顺便弄懂</h2>
          {related.map((t) => (
            <LocalLink key={t.slug} to={"/terms/" + t.slug}>
              {t.name} · {t.full_name ? t.full_name + " · " : ""}
              {t.chinese_name}
              <CaretRight />
            </LocalLink>
          ))}
        </div>
      )}
      <details className="sources">
        <summary>参考来源与核验信息</summary>
        {term.demo ? (
          <p>这些是界面与功能演示内容，尚未作为 X 热帖词库发布。</p>
        ) : (
          <>
            <p>
              {term.review_status === "ai"
                ? "AI 生成日期：" +
                  new Date(term.generated_at).toLocaleDateString("zh-CN")
                : "最近核验：" + (term.verified_at || "尚未核验")}
              {preview && " · 草稿预览"}
            </p>
            {term.references.map((r, i) => (
              <p key={i}>
                <a href={r.url} target="_blank" rel="noopener noreferrer">
                  {r.title} <ArrowSquareOut />
                </a>
                {r.provenance && (
                  <>
                    {" "}
                    ·{" "}
                    <a
                      href={r.provenance.license_url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      资料许可
                    </a>
                  </>
                )}
              </p>
            ))}
            {term.discovered_at?.map((p, i) => (
              <p key={i}>
                <a href={p.url} target="_blank" rel="noopener noreferrer">
                  发现于 X · {p.author} <ArrowSquareOut />
                </a>
              </p>
            ))}
          </>
        )}
      </details>
    </article>
  );
}
function SearchBox({ initial = "", compact = false }) {
  const [q, setQ] = useState(initial);
  const prompt = hosted ? "输入术语或缩写" : "输入英文词、缩写，或含英文的句子";
  useEffect(() => setQ(initial), [initial]);
  return (
    <form
      className={"search-box " + (compact ? "compact" : "")}
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        if (q.trim()) go("/search", { query: q.trim() });
      }}
    >
      <MagnifyingGlass aria-hidden size={30} />
      <label className="sr-only" htmlFor="query">
        {prompt}
      </label>
      <input
        id="query"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        maxLength={100}
        placeholder={prompt}
        autoComplete="off"
      />
      <button type="submit">查一下</button>
    </form>
  );
}
function Rows({ items }) {
  return (
    <div className="term-list">
      {items.map((t) => (
        <LocalLink to={"/terms/" + t.slug} className="term-row" key={t.id}>
          <strong>{t.name}</strong>
          <span className="badge">{shortCat[t.category] || t.category}</span>
          <div>
            <b>{t.chinese_name}</b>
            {(t.full_name || /^[A-Z][A-Z0-9/.-]{1,15}$/.test(t.name)) && (
              <small className="full-name">
                {t.full_name || "英文全称待确认"}
              </small>
            )}
            <p>{t.summary}</p>
            {!t.demo && (
              <small>
                {t.review_status === "ai" ? "AI 解释 · 未核验" : "已核验"} ·{" "}
                {t.sense}
              </small>
            )}
          </div>
          <CaretRight size={22} aria-hidden />
        </LocalLink>
      ))}
    </div>
  );
}
function AutoExplanation({ query, another = false }) {
  const [result, setResult] = useState(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [context, setContext] = useState("");
  const current = useRef(null);
  useEffect(() => () => current.current?.abort(), [query, another]);
  async function generate() {
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const response = await post(
        "/extension/explain",
        {
          term: query,
          context,
          another_meaning: another,
        },
        { signal: controller.signal },
      );
      if (!controller.signal.aborted) setResult(response);
    } catch (e) {
      if (!controller.signal.aborted) setError(e.message);
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return (
    <section className="reading">
      {another && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            generate();
          }}
        >
          <label>
            原句或你想了解的场景
            <textarea
              required
              maxLength={600}
              value={context}
              onChange={(e) => setContext(e.target.value)}
              placeholder="帮助区分其他含义，最多 600 字"
            />
          </label>
          <button className="primary" disabled={busy}>
            {busy ? "正在解释…" : "结合这段语境解释"}
          </button>
        </form>
      )}
      {busy && <p role="status">正在解释…</p>}
      {error && <p role="status">{error}</p>}
      {!another && !result && (
        <>
          <p>使用 AI 时，选中的文字会发送给本站配置的 AI 服务。</p>
          <button className="primary" disabled={busy} onClick={generate}>
            {error ? "重试 AI 解释" : "使用 AI 解释"}
          </button>
        </>
      )}
      {result?.items && (
        <>
          <Rows items={result.items} />
          {result.items.length === 1 && (
            <TermContent
              term={result.items[0]}
              productDetails={result.product_details}
              context={context}
            />
          )}
        </>
      )}
      {result?.mode === "ai" && (
        <>
          <p className="badge">AI 解释 · 待确认</p>
          <h2>{result.meaning}</h2>
          <p>{result.summary}</p>
          <ProductDetails
            key={query + context}
            term={query}
            context={context}
            details={result.product_details}
          />
          {result.example && <p>举个例子：{result.example}</p>}
          {result.caveat && <p>{result.caveat}</p>}
        </>
      )}
    </section>
  );
}
function TermPage({ slug }) {
  const [data, setData] = useState(null),
    [error, setError] = useState(""),
    [feedback, setFeedback] = useState(""),
    [correct, setCorrect] = useState(false),
    [other, setOther] = useState(false),
    [message, setMessage] = useState("");
  useEffect(() => {
    let live = true;
    setData(null);
    setError("");
    setFeedback("");
    setCorrect(false);
    setOther(false);
    api("/terms/" + encodeURIComponent(slug))
      .then((d) => live && setData(d))
      .catch((e) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [slug]);
  if (error)
    return (
      <div className="empty">
        <h1>{error}</h1>
        <LocalLink to="/">回首页继续查词</LocalLink>
      </div>
    );
  if (!data)
    return (
      <p className="loading" role="status">
        正在打开词目…
      </p>
    );
  async function send(kind) {
    try {
      await post("/feedback", { kind, term_id: data.item.id, message });
      setFeedback("谢谢反馈，我们已收到。");
      setCorrect(false);
      setOther(false);
    } catch (e) {
      setFeedback(e.message);
    }
  }
  return (
    <div className="reading">
      <LocalLink to="/" className="back">
        <ArrowLeft /> 返回查词
      </LocalLink>
      {data.demo && (
        <p className="demo-note">
          演示词目 · 用于体验查词，尚未作为正式词库发布
        </p>
      )}
      <TermContent term={data.item} related={data.related} />
      {hosted ? (
        <div className="feedback-bar">
          <a href={product.dictionary}>
            建议新词或修订 <ArrowSquareOut />
          </a>
        </div>
      ) : (
        <>
          <button className="text-button" onClick={() => setOther(!other)}>
            不是这个意思？解释其他含义
          </button>
          {other && (
            <AutoExplanation
              key={data.item.id}
              query={data.item.name}
              another
            />
          )}
          <div className="feedback-bar">
            <span>这次解释，你看懂了吗？</span>
            <button onClick={() => send("understood")}>
              <Check />
              看懂了
            </button>
            <button onClick={() => send("unclear")}>仍不明白</button>
            <button
              className="text-button"
              onClick={() => setCorrect(!correct)}
            >
              对此释义有异议
            </button>
            <button
              className="text-button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(location.href);
                  setFeedback("链接已复制");
                } catch {
                  setFeedback("可复制浏览器地址分享此词目");
                }
              }}
            >
              <LinkSimple />
              分享
            </button>
          </div>
          {correct && <CorrectionForm key={data.item.id} term={data.item} />}
          <p role="status">{feedback}</p>
        </>
      )}
    </div>
  );
}
function About() {
  return (
    <div className="reading about">
      <span className="eyebrow">关于这本小词典</span>
      <h1>把陌生的词，讲明白。</h1>
      <p className="definition">
        看到一个词，不应该先学会一堆别的词，才能理解它。
      </p>
      <p>
        这里面向中文读者，解释阅读中遇到的英文词语、缩写、产品名称、专业术语以及含英文的句子；纯中文内容无需翻译。你可以直接查词，也可以按分类浏览。
      </p>
      <h2>词从哪里来？</h2>
      <p>
        词闪随包提供一份带来源的种子词库。每种含义独立维护，点击词目即可查看出处。站点编辑核验的新词或修订可以继续加入。
      </p>
      <h2>查询内容怎么处理？</h2>
      <p>
        {hosted ? (
          "这个在线词典在浏览器内查词，搜索内容不会发送给词闪服务器。词库的原创释义按 CC BY 4.0 分发，欢迎在 GitHub 核查来源和投稿。"
        ) : (
          <>
            常用词可直接查阅。点击使用 AI
            后，选中的文字及你主动填写的语境才会发送给本站配置的模型服务。查询原文及当次回答不会保存为词条。主动提交的纠错由管理员查看，请勿填写凭据或个人敏感信息。
          </>
        )}
      </p>
      <p>
        <a href={product.dictionary}>查看词库和投稿方式</a>
      </p>
      <LocalLink to="/" className="external">
        返回查词 <CaretRight />
      </LocalLink>
    </div>
  );
}
function ProductGuide() {
  return (
    <section className="product-guide" aria-labelledby="product-guide-title">
      <h2 id="product-guide-title">词闪能做什么</h2>
      <div className="product-guide-grid">
        <article>
          <h3>查术语、区分词义</h3>
          <p>
            查英文缩写、软件名称和技术名词。打开词条可看中文释义、例子和原始资料。像
            Token 这样的词可以切换不同含义。
          </p>
          <LocalLink to="/categories">
            浏览全部词条 <CaretRight />
          </LocalLink>
        </article>
        <article>
          <h3>在 X 和网页上划词</h3>
          <p>
            桌面 Chrome 扩展可用在 X
            和你授权的网站。内置词库支持离线查询，按原句线索排列词义，英文发音使用本机语音。
          </p>
          <a href={product.download}>
            下载扩展与安装说明 <ArrowSquareOut />
          </a>
        </article>
        <article>
          <h3>补充或修正词条</h3>
          <p>
            每条释义都附来源。欢迎通过 GitHub Pull Request
            添加术语、补充来源或提出修订。
          </p>
          <a href={product.dictionary}>
            贡献词库 <ArrowSquareOut />
          </a>
        </article>
        <article>
          <h3>自己部署词闪</h3>
          <p>
            使用 Node.js 或 Docker 启动网站和扩展后端。可选接入自己的 AI
            服务解释未收录内容，公共 AI 默认关闭。
          </p>
          <a href={product.source}>
            查看源码与自建说明 <ArrowSquareOut />
          </a>
        </article>
      </div>
    </section>
  );
}
export default function App() {
  const url = useRoute(),
    path = url.pathname,
    q =
      (path === "/search" ? history.state?.query : "") ||
      url.searchParams.get("q") ||
      (path === "/missing" ? url.searchParams.get("word") : "") ||
      "",
    cat = url.searchParams.get("category") || "";
  const home = path === "/",
    browse = path === "/categories",
    search = path === "/search" || path === "/missing";
  const page = Math.min(
    25000,
    Math.max(1, Number.parseInt(url.searchParams.get("page"), 10) || 1),
  );
  const size = home ? 4 : 40;
  const key = JSON.stringify([path, q, cat, page]);
  const [result, setResult] = useState(null);
  const data = result?.key === key ? result.data : null;
  const error = result?.key === key ? result.error : null;
  useEffect(() => {
    if (!home && !browse && !search) return;
    const controller = new AbortController();
    post(
      "/search",
      {
        q: q.slice(0, 120),
        category: cat.slice(0, 100),
        view: "list",
        limit: size,
        offset: (page - 1) * size,
      },
      { signal: controller.signal },
    )
      .then((data) => !controller.signal.aborted && setResult({ key, data }))
      .catch(
        (e) =>
          !controller.signal.aborted && setResult({ key, error: e.message }),
      );
    return () => controller.abort();
  }, [key, home, browse, search, q, cat, page, size]);
  if (!hosted && path.startsWith("/admin"))
    return (
      <Suspense fallback={<p role="status">正在打开内容管理…</p>}>
        <Admin />
      </Suspense>
    );
  function changePage(next) {
    const params = new URLSearchParams({ page: String(next) });
    if (cat) params.set("category", cat);
    go(`${path}?${params}`, search ? { query: q } : null);
  }
  return (
    <>
      <header className="header">
        <LocalLink to="/" className="brand">
          <img
            className="brand-mark"
            src={import.meta.env.BASE_URL + "brand/termflash-48.png"}
            alt=""
            width="36"
            height="36"
          />
          <strong>词闪</strong>
          <span>TermFlash · 划一下，懂了。</span>
        </LocalLink>
        <nav>
          <LocalLink
            to="/categories"
            aria-current={browse ? "page" : undefined}
          >
            分类浏览
          </LocalLink>
          <LocalLink
            to="/about"
            aria-current={path === "/about" ? "page" : undefined}
          >
            关于词库
          </LocalLink>
        </nav>
      </header>
      <main className="page">
        {path.startsWith("/terms/") ? (
          <TermPage slug={decodeURIComponent(path.slice(7))} />
        ) : path === "/about" ? (
          <About />
        ) : home || browse || search ? (
          <>
            <section className={home ? "hero" : "search-top"}>
              {home ? (
                <>
                  <h1>外网的词，看懂再说。</h1>
                  <p>
                    免费查英文缩写、软件名称和技术术语。每条都能看中文解释、例子和来源。
                  </p>
                  {hosted && data && (
                    <p className="product-hint">
                      已收录 {data.term_count} 个术语，共 {data.total} 条释义。查询在浏览器内完成。
                    </p>
                  )}
                </>
              ) : (
                <div className="section-title">
                  <h1>{browse ? "从一个领域开始" : "找到这个词的意思"}</h1>
                  <LocalLink to="/">返回首页</LocalLink>
                </div>
              )}
              <SearchBox initial={q} compact={!home} />
              {home && (
                <div className="suggestions">
                  <span>试试这些词：</span>
                  {[...new Set((data?.items || []).map((t) => t.name))]
                    .slice(0, 4)
                    .map((t) => (
                      <LocalLink
                        key={t}
                        to={"/search?q=" + encodeURIComponent(t)}
                      >
                        {t} ·{" "}
                        {
                          data.items.find((item) => item.name === t)
                            ?.chinese_name
                        }
                      </LocalLink>
                    ))}
                </div>
              )}
              {home && (
                <div className="product-actions">
                  <a href={product.download}>
                    下载 Chrome 扩展 <ArrowSquareOut />
                  </a>
                  <a href={product.source}>
                    GitHub 源码与安装指南 <ArrowSquareOut />
                  </a>
                </div>
              )}
            </section>
            <section className="results">
              {browse && data && (
                <div className="category-tabs">
                  <LocalLink to="/categories" className={!cat ? "active" : ""}>
                    全部
                  </LocalLink>
                  {data.categories.map((c) => (
                    <LocalLink
                      className={cat === c ? "active" : ""}
                      key={c}
                      to={"/categories?category=" + encodeURIComponent(c)}
                    >
                      {c}
                    </LocalLink>
                  ))}
                </div>
              )}
              <div className="section-title">
                <h2>
                  {home
                    ? "看看这些词"
                    : search
                      ? "“" + q + "” 的查询结果"
                      : cat || "全部词目"}
                  {data?.demo && <span className="muted">（演示内容）</span>}
                </h2>
                {search && data && (
                  <span className="muted">{data.matched} 个解释</span>
                )}
              </div>
              {error ? (
                <div className="error" role="alert">
                  {error}
                  <button onClick={() => location.reload()}>重新加载</button>
                </div>
              ) : !data ? (
                <p className="loading" role="status">
                  正在查找…
                </p>
              ) : data.items.length ? (
                <>
                  <Rows items={data.items} />
                  {!home && data.matched > size && (
                    <div className="feedback-bar" aria-label="词库分页">
                      <button
                        type="button"
                        disabled={page === 1}
                        onClick={() => changePage(page - 1)}
                      >
                        上一页
                      </button>
                      <span>第 {page} 页</span>
                      <button
                        type="button"
                        disabled={page * size >= data.matched}
                        onClick={() => changePage(page + 1)}
                      >
                        下一页
                      </button>
                    </div>
                  )}
                  {!home && data.demo && (
                    <p className="demo-note">
                      当前展示演示词目，正式内容经审核后发布。
                    </p>
                  )}
                </>
              ) : (
                <div className="empty">
                  <MagnifyingGlass size={38} />
                  <h2>{q ? "这个词暂时还没收录" : "词库正在整理中"}</h2>
                  {(() => {
                    if (hosted)
                      return (
                        <p>
                          在线版可查已收录词。
                          <a href={product.dictionary}>建议新词或修订</a>
                        </p>
                      );
                    if (!q.trim() || cat)
                      return <p>试试输入英文单词、缩写或含英文的句子。</p>;
                    const eligible =
                      globalThis.TermFlashScope.resolveSelection(q);
                    if (!eligible)
                      return (
                        <p>
                          {q.trim().length > 100
                            ? "请输入 100 字以内的英文词或含英文的句子。"
                            : "词闪仅自动解释英文词汇、缩写或含英文的句子，纯中文内容无需翻译。"}
                        </p>
                      );
                    return data.ai_available ? (
                      <AutoExplanation key={eligible} query={eligible} />
                    ) : (
                      <p>可换个词查找，或按词库贡献说明提交新词。</p>
                    );
                  })()}
                </div>
              )}
            </section>
            {home && <ProductGuide />}
          </>
        ) : (
          <div className="empty">
            <h1>这页走丢了</h1>
            <LocalLink to="/">返回首页</LocalLink>
          </div>
        )}
      </main>
      <footer className="footer">
        <span>中文解释 · 免费查阅 · 无需注册</span>
        {hosted ? (
          <a href={product.source}>GitHub 源码</a>
        ) : (
          <LocalLink to="/admin">内容管理</LocalLink>
        )}
      </footer>
    </>
  );
}
