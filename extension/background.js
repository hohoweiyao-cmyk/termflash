import { recommendSense } from "./sense-ranking.js";
import {
  DEFAULT_SERVER,
  correctionPayload,
  exactMatches,
  resolveSelection,
  serverURL,
  permissionPattern,
  isXPage,
  webPagePattern,
  WEB_PATTERNS,
  X_PATTERNS,
} from "./core.js";
const webScript = {
  id: "web-selection",
  js: ["english-scope.js", "pronunciation.js", "content.js"],
  excludeMatches: [
    ...X_PATTERNS,
    "https://chromewebstore.google.com/*",
    "https://chrome.google.com/webstore*",
  ],
};
const cacheKey = (base) => "dictionary:" + base;
const localEntries = (items) =>
  items.filter((item) => item.review_status !== "ai");
const syncs = new Map();
let seedRequest;
let cacheWrites = Promise.resolve();

function readSeed() {
  seedRequest ??= fetch(chrome.runtime.getURL("seed.json"))
    .then((response) => (response.ok ? response.json() : []))
    .then((items) => (Array.isArray(items) ? items : []))
    .catch(() => []);
  return seedRequest;
}

function writeCache(change) {
  const next = cacheWrites.then(change);
  cacheWrites = next.catch(() => {});
  return next;
}
async function settings() {
  const s = await chrome.storage.local.get([
    "server",
    "enabled",
    "share_context",
    "all_websites",
    "web_sites",
  ]);
  return {
    server: serverURL(s.server || DEFAULT_SERVER),
    enabled: s.enabled !== false,
    share_context: s.share_context === true,
    all_websites: s.all_websites === true,
    web_sites: s.web_sites || [],
  };
}
const granted = (origins) => chrome.permissions.contains({ origins });

async function webMatches(s) {
  if (!s.enabled) return [];
  if (s.all_websites && (await granted(WEB_PATTERNS))) return WEB_PATTERNS;
  const checks = await Promise.all(
    s.web_sites.map((pattern) => granted([pattern])),
  );
  return s.web_sites.filter((_, i) => checks[i]);
}

async function webEnabled(url, s) {
  const pattern = webPagePattern(url);
  if (!pattern || !s.enabled) return false;
  return (
    (s.web_sites.includes(pattern) ||
      (s.all_websites && (await granted(WEB_PATTERNS)))) &&
    (await granted([pattern]))
  );
}

let registering = Promise.resolve();
function reconcileSites() {
  registering = registering
    .catch(() => {})
    .then(async () => {
      const matches = await webMatches(await settings());
      const [previous] = await chrome.scripting.getRegisteredContentScripts({
        ids: [webScript.id],
      });
      if (matches.length) {
        const registration = { ...webScript, matches };
        if (!previous)
          await chrome.scripting.registerContentScripts([registration]);
        else if (JSON.stringify(previous.matches) !== JSON.stringify(matches))
          await chrome.scripting.updateContentScripts([registration]);
      } else if (previous) {
        await chrome.scripting.unregisterContentScripts({
          ids: [webScript.id],
        });
      }
      // An already open page can still hold an injected listener after removal.
      const { enabled_web_matches } = await chrome.storage.local.get(
        "enabled_web_matches",
      );
      if (JSON.stringify(enabled_web_matches) !== JSON.stringify(matches))
        await chrome.storage.local.set({ enabled_web_matches: matches });
    });
  return registering;
}

async function setSiteAccess(message, s) {
  const tab = Number.isInteger(message.tab_id)
    ? await chrome.tabs.get(message.tab_id).catch(() => null)
    : null;
  const pattern = webPagePattern(tab?.url);
  if (message.scope === "all") {
    if (message.enabled && !(await granted(WEB_PATTERNS)))
      throw new Error("请先允许词闪访问普通网页。");
    await chrome.storage.local.set({ all_websites: !!message.enabled });
  } else if (
    message.scope === "site" &&
    pattern === message.pattern &&
    pattern
  ) {
    if (message.enabled && !(await granted([pattern])))
      throw new Error("请先允许词闪访问这个网站。");
    const sites = s.web_sites.filter((item) => item !== pattern);
    if (message.enabled) sites.push(pattern);
    await chrome.storage.local.set({ web_sites: sites });
  } else {
    throw new Error("请从相应网页打开词闪设置。");
  }
  await reconcileSites();
  if (
    pattern &&
    message.enabled &&
    (await webEnabled(tab.url, await settings()))
  ) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: webScript.js,
      });
    } catch {
      return { reload: true };
    }
  }
  return { ok: true };
}

async function request(base, path, body) {
  let response;
  try {
    response = await fetch(base + path, {
      method: body ? "POST" : "GET",
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined,
      credentials: "omit",
      signal: AbortSignal.timeout(body ? 30000 : 6000),
    });
  } catch {
    const error = new Error(
      "暂时连不上解释服务。已缓存的词仍可查询；本机测试时请保持服务运行。",
    );
    error.offline = true;
    throw error;
  }
  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error("服务地址没有返回可用词库，请检查设置。");
  }
  if (!response.ok) throw new Error(data.error || "服务暂时不可用");
  return data;
}
async function sync(base) {
  const data = await request(base, "/api/extension/dictionary");
  if (
    !Array.isArray(data.items) ||
    data.items.length > 10000 ||
    typeof data.demo !== "boolean"
  )
    throw new Error("词库格式不正确");
  const value = {
    items: localEntries(data.items),
    demo: data.demo,
    synced_at: Date.now(),
  };
  await writeCache(() => chrome.storage.local.set({ [cacheKey(base)]: value }));
  return value;
}
function syncOnce(base) {
  if (!syncs.has(base))
    syncs.set(
      base,
      sync(base).finally(() => syncs.delete(base)),
    );
  return syncs.get(base);
}
async function lookup(message, s, fromWeb) {
  if (!s.enabled) return { disabled: true };
  const term = resolveSelection(message.term);
  if (!term) return { disabled: true, ignored: true };
  let { [cacheKey(s.server)]: data } = await chrome.storage.local.get(
    cacheKey(s.server),
  );
  const special =
    message.another_meaning || message.product_lookup || message.share_context;
  async function seedLookup() {
    if (special) return null;
    const items = exactMatches(await readSeed(), term);
    return items.length
      ? {
          mode: "reviewed",
          items,
          ranking: recommendSense(items, message.context, term),
          bundled: true,
          server: s.server,
        }
      : null;
  }
  if (!data && s.server === DEFAULT_SERVER) {
    const seed = await seedLookup();
    if (seed) return seed;
  }
  if (!data || Date.now() - data.synced_at > 86400000) {
    try {
      data = await syncOnce(s.server);
    } catch {
      // Keep the last dictionary available if the service is offline.
    }
  }
  const context =
    s.share_context && message.share_context === true
      ? String(message.context || "").slice(0, 600)
      : "";
  try {
    const result = await request(s.server, "/api/extension/explain", {
      term,
      context,
      ...(fromWeb && context ? { transient_context: true } : {}),
      another_meaning: !!message.another_meaning,
      product_lookup: !!message.product_lookup,
    });
    if (result.items) {
      await writeCache(async () => {
        const key = cacheKey(s.server);
        const { [key]: latest } = await chrome.storage.local.get(key);
        const demo = result.mode === "demo";
        const previous =
          latest?.demo === demo ? localEntries(latest.items) : [];
        const fresh = localEntries(result.items);
        const replaced = new Set(
          [...exactMatches(previous, term), ...fresh].map((item) => item.id),
        );
        await chrome.storage.local.set({
          [key]: {
            items: [
              ...previous.filter((item) => !replaced.has(item.id)),
              ...fresh,
            ],
            demo,
            synced_at: latest?.synced_at || 0,
          },
        });
      });
    }
    return {
      ...result,
      ranking: recommendSense(result.items, message.context, term),
      server: s.server,
    };
  } catch (e) {
    const items = exactMatches(localEntries(data?.items || []), term);
    if (e.offline && !special && items.length)
      return {
        mode: data.demo ? "demo" : "library",
        items,
        ranking: recommendSense(items, message.context, term),
        server: s.server,
        cached: true,
        offline: true,
        synced_at: data.synced_at,
      };
    return (
      (e.offline ? await seedLookup() : null) || {
        error: e.message,
        server: s.server,
      }
    );
  }
}
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  const fromPopup =
    sender.id === chrome.runtime.id &&
    sender.url === chrome.runtime.getURL("popup.html");
  const action = async () => {
    const s = await settings();
    const url = sender.url || sender.tab?.url;
    const fromContent = !!sender.tab && !fromPopup;
    const fromWeb = fromContent && !isXPage(url);
    if (fromWeb && (!(await webEnabled(url, s)) || sender.frameId !== 0))
      return { disabled: true };
    if (message.type === "lookup" && fromContent) {
      const result = await lookup(message, s, fromWeb);
      return { ...result, allow_context: s.share_context };
    }
    if (message.type === "correction" && fromContent) {
      return request(
        s.server,
        "/api/extension/corrections",
        correctionPayload(message.data, s.share_context),
      );
    }
    if (message.type === "settings") return settings();
    if (fromPopup && message.type === "site-access")
      return setSiteAccess(message, s);
    if (fromPopup && message.type === "sync") {
      const data = await syncOnce(s.server);
      return {
        count: data.items.length,
        demo: data.demo,
        synced_at: data.synced_at,
      };
    }
    if (fromPopup && message.type === "save") {
      const base = serverURL(message.server);
      if (
        !(await chrome.permissions.contains({
          origins: [permissionPattern(base)],
        }))
      )
        throw new Error("尚未允许访问这个解释服务。");
      await chrome.storage.local.set({
        server: base,
        enabled: !!message.enabled,
        share_context: !!message.share_context,
      });
      await reconcileSites();
      return { ok: true };
    }
    throw new Error("不支持的操作");
  };
  action()
    .then(respond)
    .catch((e) => respond({ error: e.message }));
  return true;
});
const refreshSites = () => reconcileSites().catch(console.error);
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() =>
    chrome.contextMenus.create({
      id: "explain",
      title: "用词闪解释“%s”",
      contexts: ["selection"],
      documentUrlPatterns: X_PATTERNS,
    }),
  );
  refreshSites();
});
chrome.runtime.onStartup.addListener(refreshSites);
chrome.permissions.onAdded.addListener(refreshSites);
chrome.permissions.onRemoved.addListener(refreshSites);
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (
    info.menuItemId === "explain" &&
    tab?.id != null &&
    !info.editable &&
    isXPage(tab.url)
  )
    chrome.tabs
      .sendMessage(tab.id, {
        type: "context-explain",
        term: info.selectionText,
      })
      .catch(() => {});
});
