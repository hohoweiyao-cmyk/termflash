import { randomUUID } from "node:crypto";

export const PRICE_SOURCE =
  "https://api-docs.deepseek.com/zh-cn/quick_start/pricing/";
export const PRICE_VERSION = "deepseek-flash-cny-2026-10-02";
export const HOLIDAY_SOURCE =
  "https://www.beijing.gov.cn/fuwu/bmfw/sy/jrts/202511/t20251104_4258838.html";
const holidays2026 = [
  ["01-01", "01-03"],
  ["02-15", "02-23"],
  ["04-04", "04-06"],
  ["05-01", "05-05"],
  ["06-19", "06-21"],
  ["09-25", "09-27"],
  ["10-01", "10-07"],
];
const nowISO = () => new Date().toISOString();
export const chinaDay = (value = new Date()) =>
  new Date(new Date(value).getTime() + 8 * 3600000).toISOString().slice(0, 10);
const integer = (n) => (Number.isSafeInteger(n) && n >= 0 ? n : null);

export function priceBand(value) {
  const date = new Date(new Date(value).getTime() + 8 * 3600000);
  const hour = date.getUTCHours(),
    weekday = date.getUTCDay();
  if (
    weekday === 0 ||
    weekday === 6 ||
    !((hour >= 9 && hour < 12) || (hour >= 14 && hour < 18))
  )
    return "off_peak";
  // Do not guess a future holiday calendar. Weekend make-up workdays stay off-peak per the provider's weekday rule.
  if (date.getUTCFullYear() !== 2026) return null;
  const mmdd = date.toISOString().slice(5, 10);
  return holidays2026.some(([from, to]) => mmdd >= from && mmdd <= to)
    ? "off_peak"
    : "peak";
}

export function measuredUsage(raw) {
  const prompt_tokens = integer(raw?.prompt_tokens),
    completion_tokens = integer(raw?.completion_tokens);
  let cache_hit_tokens = integer(
    raw?.prompt_cache_hit_tokens ?? raw?.prompt_tokens_details?.cached_tokens,
  );
  let cache_miss_tokens = integer(raw?.prompt_cache_miss_tokens);
  if (prompt_tokens !== null) {
    if (
      prompt_tokens === 0 &&
      cache_hit_tokens === null &&
      cache_miss_tokens === null
    )
      cache_hit_tokens = cache_miss_tokens = 0;
    if (
      cache_hit_tokens === null &&
      cache_miss_tokens !== null &&
      cache_miss_tokens <= prompt_tokens
    )
      cache_hit_tokens = prompt_tokens - cache_miss_tokens;
    if (
      cache_miss_tokens === null &&
      cache_hit_tokens !== null &&
      cache_hit_tokens <= prompt_tokens
    )
      cache_miss_tokens = prompt_tokens - cache_hit_tokens;
    if (
      cache_hit_tokens !== null &&
      cache_miss_tokens !== null &&
      cache_hit_tokens + cache_miss_tokens !== prompt_tokens
    )
      cache_hit_tokens = cache_miss_tokens = null;
  }
  return {
    prompt_tokens,
    completion_tokens,
    cache_hit_tokens,
    cache_miss_tokens,
  };
}

export function calculateCost({
  provider,
  model,
  started_at,
  finished_at,
  usage,
}) {
  const base = {
    cost_1e8: null,
    pricing: {
      version: PRICE_VERSION,
      source: PRICE_SOURCE,
      currency: "CNY",
      method: "usage_times_tariff",
    },
  };
  if (
    provider !== "api.deepseek.com" ||
    ![
      "deepseek-flash",
      "deepseek-v4-flash",
      "deepseek-v4-flash-vision-exp",
    ].includes(model)
  )
    return { ...base, cost_status: "unsupported_model" };
  if (
    [
      usage.prompt_tokens,
      usage.completion_tokens,
      usage.cache_hit_tokens,
      usage.cache_miss_tokens,
    ].some((v) => v === null)
  )
    return { ...base, cost_status: "missing_usage" };
  const band = priceBand(started_at),
    endBand = priceBand(finished_at);
  if (!band || !endBand) return { ...base, cost_status: "unknown_calendar" };
  if (band !== endBand) return { ...base, cost_status: "crossed_price_band" };
  const multiplier = band === "peak" ? 2 : 1;
  // Store integer 1e-8 yuan units so cache-hit token charges do not disappear through rounding.
  const cost_1e8 =
    (usage.cache_hit_tokens * 2 +
      usage.cache_miss_tokens * 100 +
      usage.completion_tokens * 400) *
    multiplier;
  if (!Number.isSafeInteger(cost_1e8))
    return { ...base, cost_status: "invalid_usage" };
  return {
    cost_1e8,
    cost_status: "calculated",
    pricing: {
      ...base.pricing,
      band,
      rates_per_million: {
        cache_hit: 0.02 * multiplier,
        cache_miss: multiplier,
        output: 4 * multiplier,
      },
      holiday_source: HOLIDAY_SOURCE,
      calendar_year: 2026,
    },
  };
}

export function initMetrics(store) {
  store.db.exec(`
    CREATE TABLE IF NOT EXISTS metrics_meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS legacy_ai_usage(day TEXT PRIMARY KEY,requests INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS ai_calls(
      id TEXT PRIMARY KEY,started_at TEXT NOT NULL,finished_at TEXT,day TEXT NOT NULL,
      operation TEXT NOT NULL,provider TEXT NOT NULL,model TEXT NOT NULL,returned_model TEXT,
      status TEXT NOT NULL DEFAULT 'pending',error_code TEXT,http_status INTEGER,duration_ms INTEGER,
      prompt_tokens INTEGER,completion_tokens INTEGER,cache_hit_tokens INTEGER,cache_miss_tokens INTEGER,
      cost_1e8 INTEGER,cost_status TEXT NOT NULL DEFAULT 'pending',pricing TEXT);
    CREATE INDEX IF NOT EXISTS ai_calls_day ON ai_calls(day);
    CREATE TABLE IF NOT EXISTS lookup_events(
      id TEXT PRIMARY KEY,started_at TEXT NOT NULL,day TEXT NOT NULL,source TEXT NOT NULL,
      route TEXT NOT NULL DEFAULT 'ai',status TEXT NOT NULL DEFAULT 'pending',duration_ms INTEGER,http_status INTEGER);
    CREATE INDEX IF NOT EXISTS lookup_events_day ON lookup_events(day);
  `);
  store.transaction(() => {
    const first = store.run(
      "INSERT OR IGNORE INTO metrics_meta VALUES('started_at',?)",
      nowISO(),
    ).changes;
    if (
      first &&
      store.get(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='extension_usage'",
      )
    )
      store.run(
        "INSERT OR IGNORE INTO legacy_ai_usage SELECT day,requests FROM extension_usage",
      );
    store.run(
      "UPDATE ai_calls SET status='interrupted',error_code='SERVICE_RESTART',cost_status='unknown_interrupted' WHERE status='pending'",
    );
    store.run(
      "UPDATE lookup_events SET status='interrupted' WHERE status='pending'",
    );
  });
}

function bestEffort(fn) {
  try {
    return fn();
  } catch {
    console.error("使用统计写入失败，请检查本机数据库；未记录请求正文或凭据。");
    return null;
  }
}
export function beginAICall(store, config, operation = "lookup") {
  if (!store) return null;
  return bestEffort(() => {
    const id = randomUUID(),
      started_at = nowISO(),
      provider = new URL(config.aiBase).hostname;
    store.run(
      "INSERT INTO ai_calls(id,started_at,day,operation,provider,model) VALUES(?,?,?,?,?,?)",
      id,
      started_at,
      chinaDay(started_at),
      operation,
      provider,
      config.aiModel,
    );
    return {
      id,
      started_at,
      clock: performance.now(),
      provider,
      model: config.aiModel,
    };
  });
}
export function finishAICall(
  store,
  call,
  { raw_usage, returned_model, http_status, error_code, incomplete_cost },
) {
  if (!store || !call) return;
  bestEffort(() => {
    const finished_at = nowISO(),
      usage = measuredUsage(raw_usage);
    const cost = calculateCost({ ...call, finished_at, usage });
    if (incomplete_cost) {
      cost.pricing.reported_usage_cost_1e8 = cost.cost_1e8;
      cost.cost_1e8 = null;
      cost.cost_status = "search_billing_unconfirmed";
    }
    store.run(
      `UPDATE ai_calls SET finished_at=?,returned_model=?,status=?,error_code=?,http_status=?,duration_ms=?,prompt_tokens=?,completion_tokens=?,cache_hit_tokens=?,cache_miss_tokens=?,cost_1e8=?,cost_status=?,pricing=? WHERE id=?`,
      finished_at,
      typeof returned_model === "string" ? returned_model.slice(0, 100) : null,
      error_code ? "failed" : "success",
      error_code || null,
      http_status || null,
      Math.max(0, Math.round(performance.now() - call.clock)),
      usage.prompt_tokens,
      usage.completion_tokens,
      usage.cache_hit_tokens,
      usage.cache_miss_tokens,
      cost.cost_1e8,
      cost.cost_status,
      JSON.stringify(cost.pricing),
      call.id,
    );
  });
}

export function trackLookup(store, res, source, route = "ai", timer = null) {
  const started = bestEffort(() => {
    const id = randomUUID(),
      at = timer?.at ?? nowISO();
    store.run(
      "INSERT INTO lookup_events(id,started_at,day,source,route) VALUES(?,?,?,?,?)",
      id,
      at,
      chinaDay(at),
      source,
      route,
    );
    return { id, clock: timer?.clock ?? performance.now() };
  });
  if (!started) return;
  res.locals.lookup_route = route;
  let completed = false;
  const finish = (closed) => {
    if (completed) return;
    completed = true;
    const code = res.statusCode;
    const status = closed
      ? "interrupted"
      : code >= 500
        ? "failed"
        : code >= 400
          ? "rejected"
          : "success";
    bestEffort(() =>
      store.run(
        "UPDATE lookup_events SET route=?,status=?,duration_ms=?,http_status=? WHERE id=?",
        res.locals.lookup_route,
        status,
        Math.max(0, Math.round(performance.now() - started.clock)),
        closed ? null : code,
        started.id,
      ),
    );
  };
  res.once("finish", () => finish(false));
  res.once("close", () => finish(!res.writableFinished));
}

function timing(rows) {
  const sorted = rows
    .map((r) => r.duration_ms)
    .filter((n) => n !== null)
    .sort((a, b) => a - b);
  return {
    samples: sorted.length,
    average_ms: sorted.length
      ? Math.round(sorted.reduce((s, n) => s + n, 0) / sorted.length)
      : null,
    p95_ms: sorted.length ? sorted[Math.ceil(sorted.length * 0.95) - 1] : null,
  };
}
const count = (rows, predicate) => rows.filter(predicate).length;
function totals(calls, queries) {
  const live = queries.filter((q) => q.route !== "demo"),
    hits = count(live, (q) => q.route === "library" && q.status === "success");
  const done = calls.filter((c) => c.status !== "pending");
  return {
    queries: live.length,
    library_hits: hits,
    reuse_rate: live.length ? hits / live.length : null,
    coalesced: count(live, (q) => q.route === "coalesced"),
    demo_queries: queries.length - live.length,
    rejected: count(live, (q) => q.status === "rejected"),
    query_failures: count(live, (q) =>
      ["failed", "interrupted"].includes(q.status),
    ),
    ai_calls: calls.length,
    ai_successes: count(calls, (c) => c.status === "success"),
    ai_failures: count(calls, (c) =>
      ["failed", "interrupted"].includes(c.status),
    ),
    pending: count(calls, (c) => c.status === "pending"),
    ai_failure_rate: done.length
      ? count(done, (c) => c.status !== "success") / done.length
      : null,
    cost_1e8: calls.reduce((s, c) => s + (c.cost_1e8 ?? 0), 0),
    priced_calls: count(calls, (c) => c.cost_1e8 !== null),
    unknown_cost_calls: count(done, (c) => c.cost_1e8 === null),
    prompt_tokens: calls.reduce((s, c) => s + (c.prompt_tokens ?? 0), 0),
    completion_tokens: calls.reduce(
      (s, c) => s + (c.completion_tokens ?? 0),
      0,
    ),
    cache_hit_tokens: calls.reduce((s, c) => s + (c.cache_hit_tokens ?? 0), 0),
    known_usage_calls: count(
      calls,
      (c) => c.prompt_tokens !== null && c.completion_tokens !== null,
    ),
    ai_timing: timing(calls.filter((c) => c.status === "success")),
    query_timing: timing(live.filter((q) => q.status === "success")),
    ai_query_timing: timing(
      live.filter((q) => q.route === "ai" && q.status === "success"),
    ),
    library_timing: timing(
      live.filter((q) => q.route === "library" && q.status === "success"),
    ),
  };
}
export function metricsSummary(store, range = "7", now = new Date()) {
  const today = chinaDay(now);
  const since =
    range === "all"
      ? "0000-01-01"
      : new Date(
          Date.parse(today + "T00:00:00Z") -
            ((range === "today" ? 1 : Number(range)) - 1) * 86400000,
        )
          .toISOString()
          .slice(0, 10);
  const calls = store.all(
    "SELECT * FROM ai_calls WHERE day>=? AND day<=? ORDER BY started_at DESC",
    since,
    today,
  );
  const queries = store.all(
    "SELECT * FROM lookup_events WHERE day>=? AND day<=? ORDER BY started_at DESC",
    since,
    today,
  );
  const legacy = store.all(
    "SELECT * FROM legacy_ai_usage WHERE day>=? AND day<=?",
    since,
    today,
  );
  const days = [...new Set([...calls, ...queries, ...legacy].map((x) => x.day))]
    .sort()
    .reverse();
  return {
    range,
    since,
    today,
    timezone: "Asia/Shanghai",
    started_at: store.get(
      "SELECT value FROM metrics_meta WHERE key='started_at'",
    ).value,
    summary: totals(calls, queries),
    legacy_calls: legacy.reduce((sum, x) => sum + x.requests, 0),
    daily: days.slice(0, 30).map((day) => ({
      day,
      ...totals(
        calls.filter((r) => r.day === day),
        queries.filter((r) => r.day === day),
      ),
      legacy_calls: legacy.find((r) => r.day === day)?.requests || 0,
    })),
    recent: calls.slice(0, 30).map((r) => ({
      ...r,
      pricing: r.pricing ? JSON.parse(r.pricing) : null,
    })),
    pricing: { version: PRICE_VERSION, source: PRICE_SOURCE },
  };
}
