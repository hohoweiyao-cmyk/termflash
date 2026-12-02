import React, { useEffect, useState } from "react";
import { api } from "./api";

const number = (n) => new Intl.NumberFormat("zh-CN").format(n ?? 0);
const percent = (n) => (n === null ? "—" : (n * 100).toFixed(1) + "%");
const seconds = (n) =>
  n === null ? "—" : n < 1000 ? `${n} 毫秒` : `${(n / 1000).toFixed(2)} 秒`;
const money = (n) =>
  n === null
    ? "未知"
    : n > 0 && n < 100
      ? "＜ ¥0.000001"
      : "¥" + (n / 1e8).toFixed(6);
const date = (s) =>
  new Date(s).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" });
const operations = {
  lookup: "新词解释",
  product_lookup: "产品资料搜索",
  draft: "后台起草",
  extract: "后台提词",
};
const statuses = {
  pending: "进行中",
  success: "已返回",
  failed: "失败",
  interrupted: "中断",
};
const costs = {
  search_billing_unconfirmed: "搜索内部用量尚未确认，费用待核对",
  missing_usage: "缺少用量或缓存明细",
  unsupported_model: "尚无匹配价表",
  unknown_calendar: "待更新节假日日历",
  crossed_price_band: "跨峰谷边界",
  unknown_interrupted: "中断，费用待核对",
  pending: "等待返回",
  invalid_usage: "用量数据异常",
};
const errors = {
  NETWORK: "网络异常",
  TIMEOUT: "超时",
  INVALID_RESPONSE: "响应格式异常",
  INVALID_JSON: "解释格式异常",
  MISSING_CONTENT: "缺少解释内容",
  SERVICE_RESTART: "服务重启",
};
function Stat({ title, value, note }) {
  return (
    <div className="usage-stat">
      <span>{title}</span>
      <strong>{value}</strong>
      <small>{note}</small>
    </div>
  );
}
export default function UsageStats({ onAuthError }) {
  const [range, setRange] = useState("7"),
    [revision, setRevision] = useState(0),
    [data, setData] = useState(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(false),
    [updated, setUpdated] = useState(null);
  useEffect(() => {
    let live = true;
    setLoading(true);
    setError("");
    setData(null);
    api("/admin/usage?range=" + range)
      .then((value) => {
        if (live) {
          setData(value);
          setUpdated(new Date().toISOString());
        }
      })
      .catch((e) => {
        if (!live) return;
        setError(e.message);
        if (e.status === 401) onAuthError(e);
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [range, revision]);
  const s = data?.summary;
  const maximum = Math.max(1, ...(data?.daily || []).map((d) => d.ai_calls));
  return (
    <section className="usage-panel">
      <div className="section-title usage-heading">
        <div>
          <h2>使用统计</h2>
          <p className="muted">看清词库复用、模型消耗和响应速度。</p>
        </div>
        <div className="usage-controls">
          <label>
            统计范围
            <select value={range} onChange={(e) => setRange(e.target.value)}>
              <option value="today">今天</option>
              <option value="7">近 7 天</option>
              <option value="30">近 30 天</option>
              <option value="all">全部</option>
            </select>
          </label>
          <button onClick={() => setRevision((v) => v + 1)} disabled={loading}>
            刷新统计
          </button>
        </div>
      </div>
      {error && (
        <p role="alert" className="notice">
          {error}
        </p>
      )}
      {loading && <p role="status">正在读取统计…</p>}
      {data && (
        <>
          <p className="usage-caption">
            北京时间 · 自 {date(data.started_at)} 开始详细记录 · 更新于{" "}
            {date(updated)}
          </p>
          <div className="usage-grid">
            <Stat
              title="查词请求"
              value={number(s.queries)}
              note={`其中 ${number(s.library_hits)} 次直接复用词库`}
            />
            <Stat
              title="词库复用率"
              value={percent(s.reuse_rate)}
              note={`另有 ${number(s.coalesced)} 次合并等待，无重复模型调用`}
            />
            <Stat
              title="实际 AI 调用"
              value={number(s.ai_calls)}
              note={`已返回 ${s.ai_successes} · 失败/中断 ${s.ai_failures} · 进行中 ${s.pending}`}
            />
            <Stat
              title="已核算模型费用"
              value={
                s.priced_calls || !s.ai_calls ? money(s.cost_1e8) : "待核算"
              }
              note={`${s.priced_calls} 次已有费用 · ${s.unknown_cost_calls} 次费用未知`}
            />
          </div>
          {(data.legacy_calls > 0 || s.unknown_cost_calls > 0) && (
            <p className="notice">
              {data.legacy_calls > 0 &&
                `所选时段另有 ${number(data.legacy_calls)} 次旧版新词 AI 尝试，只保留次数，没有 token、费用和耗时记录；不混入上方新统计。 `}
              {s.unknown_cost_calls > 0 &&
                `有 ${s.unknown_cost_calls} 次调用无法核算费用，已核算金额不是完整总费用。`}
            </p>
          )}
          <p className="usage-caption">
            费用使用接口返回的实际 token
            用量及官方人民币价表计算，包含输入缓存优惠；不等于平台最终扣款，赠送额度、余额及账单以
            DeepSeek 为准。
          </p>
          <div className="usage-grid usage-secondary">
            <Stat
              title="AI 平均生成耗时"
              value={seconds(s.ai_timing.average_ms)}
              note={`${s.ai_timing.samples} 次成功返回样本`}
            />
            <Stat
              title="AI P95 耗时"
              value={seconds(s.ai_timing.p95_ms)}
              note="95% 的成功调用在此时间内返回"
            />
            <Stat
              title="词库平均查询耗时"
              value={seconds(s.library_timing.average_ms)}
              note={`${s.library_timing.samples} 次成功命中样本`}
            />
            <Stat
              title="AI 调用失败率"
              value={percent(s.ai_failure_rate)}
              note={`查词失败/中断 ${s.query_failures} 次 · 拒绝 ${s.rejected} 次`}
            />
          </div>
          <p className="usage-caption">
            耗时为服务端计时，不含浏览器网络与渲染。AI 查词完整处理平均{" "}
            {seconds(s.ai_query_timing.average_ms)}
            ，包含解释校验和入库；失败与进行中的调用不参与平均值和 P95。
          </p>
          <div className="usage-token-line">
            <span>
              已知输入 <strong>{number(s.prompt_tokens)}</strong> tokens
            </span>
            <span>
              其中缓存命中 <strong>{number(s.cache_hit_tokens)}</strong>
            </span>
            <span>
              已知输出 <strong>{number(s.completion_tokens)}</strong> tokens
            </span>
            <small>
              输入/输出完整的调用：{s.known_usage_calls}/{s.ai_calls}
              ；缺失用量不作零消耗。
            </small>
          </div>
          <h3>每日记录</h3>
          <p className="usage-caption">
            按请求开始的北京时间归属日期，最多展示最近 30 个有记录的日期。
          </p>
          {data.daily.length ? (
            <div
              className="usage-table-wrap"
              tabIndex={0}
              role="region"
              aria-label="每日使用记录"
            >
              <table className="usage-table">
                <thead>
                  <tr>
                    <th>日期</th>
                    <th>查词</th>
                    <th>词库命中</th>
                    <th>AI 调用</th>
                    <th>失败/中断</th>
                    <th>已核算费用</th>
                    <th>未知费用调用</th>
                    <th>旧版次数</th>
                  </tr>
                </thead>
                <tbody>
                  {data.daily.map((d) => (
                    <tr key={d.day}>
                      <td>{d.day}</td>
                      <td>{d.queries}</td>
                      <td>{d.library_hits}</td>
                      <td>
                        <span
                          className="usage-bar"
                          style={{
                            "--fill": `${(d.ai_calls / maximum) * 100}%`,
                          }}
                        >
                          {d.ai_calls}
                        </span>
                      </td>
                      <td>{d.ai_failures}</td>
                      <td>
                        {d.priced_calls || !d.ai_calls
                          ? money(d.cost_1e8)
                          : "待核算"}
                      </td>
                      <td>{d.unknown_cost_calls}</td>
                      <td>{d.legacy_calls || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="empty-small">
              这段时间还没有记录。正常查词后，点击“刷新统计”即可查看。
            </p>
          )}
          <h3>最近 AI 调用</h3>
          <p className="usage-caption">
            最近 30
            次，包含新词解释和后台起草/提词。仅记录技术用量，不额外保存选词、原帖、IP
            或密钥。
          </p>
          {data.recent.length ? (
            <div
              className="usage-table-wrap"
              tabIndex={0}
              role="region"
              aria-label="最近 AI 调用"
            >
              <table className="usage-table">
                <thead>
                  <tr>
                    <th>北京时间 / 用途</th>
                    <th>模型</th>
                    <th>状态</th>
                    <th>输入 / 输出</th>
                    <th>缓存命中</th>
                    <th>耗时</th>
                    <th>费用</th>
                  </tr>
                </thead>
                <tbody>
                  {data.recent.map((r) => (
                    <tr key={r.id}>
                      <td>
                        {date(r.started_at)}
                        <small>{operations[r.operation] || r.operation}</small>
                      </td>
                      <td>{r.returned_model || r.model}</td>
                      <td>
                        <span className={`usage-status ${r.status}`}>
                          {statuses[r.status]}
                        </span>
                        {r.error_code && (
                          <small>
                            {errors[r.error_code] ||
                              (/^HTTP_\d{3}$/.test(r.error_code)
                                ? r.error_code.replace("_", " ")
                                : "请求异常")}
                          </small>
                        )}
                      </td>
                      <td>
                        {r.prompt_tokens ?? "—"} / {r.completion_tokens ?? "—"}
                      </td>
                      <td>{r.cache_hit_tokens ?? "—"}</td>
                      <td>{seconds(r.duration_ms)}</td>
                      <td>
                        {money(r.cost_1e8)}
                        <small>
                          {r.cost_status === "calculated"
                            ? r.pricing.band === "peak"
                              ? "高峰价"
                              : "空闲价"
                            : costs[r.cost_status] || "待核对"}
                        </small>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="empty-small">
              尚无逐次调用记录。已收录词查询不会触发 AI。
            </p>
          )}
          <details className="usage-method">
            <summary>统计口径与价格依据</summary>
            <p>
              查词请求计入网站非空搜索命中和有效解释接口请求。网站搜索未命中后转
              AI
              只算一次；首页列表、详情浏览、演示词与扩展离线查询不计入。此处不是独立用户数，也不是全部页面访问量。
            </p>
            <p>
              词库复用率＝直接命中词库次数 ÷
              查词请求数，分母包含失败、拒绝与进行中的请求。合并等待单独计数。模型调用数以实际发出的请求为准；后台起草与提词也计入费用，不计入查词请求。
            </p>
            <p>
              “已返回”表示模型接口返回可解析
              JSON；业务字段校验或入库仍可能失败，这类情况体现在查词失败数。P95
              使用成功样本的第 95 百分位；样本少时仅作观察。
            </p>
            <p>
              费用按请求当时保存的价表快照计算，不会随以后改价重算。当前依据{" "}
              {data.pricing.version}，只匹配 DeepSeek 官方 Flash
              接口；跨峰谷边界、用量缺失、未来节假日日历不完整或未知模型均标为未知。2026
              年节假日采用国务院公布的放假日期。没有接入账户账单，不把平台余额变化归因于单次查询。
            </p>
            <a
              href={data.pricing.source}
              target="_blank"
              rel="noopener noreferrer"
            >
              查看 DeepSeek 官方价格 ↗
            </a>
          </details>
        </>
      )}
    </section>
  );
}
