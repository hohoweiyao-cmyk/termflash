import "./english-scope.js";
export const { hasEnglish, resolveSelection, trimSelectionEdges } =
  globalThis.TermFlashScope;
export function correctionPayload(data, shareContext) {
  return {
    ...data,
    context: shareContext ? String(data?.context || "").slice(0, 600) : "",
  };
}
export const DEFAULT_SERVER = "http://127.0.0.1:5197";
export const WEB_PATTERNS = ["https://*/*", "http://*/*"];
const xHosts = ["x.com", "www.x.com", "twitter.com", "www.twitter.com"];
export const X_PATTERNS = xHosts.map((host) => "https://" + host + "/*");
export const normalize = (v) =>
  String(v || "")
    .normalize("NFKC")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
export function exactMatches(items, term) {
  const q = normalize(term);
  return q
    ? items.filter((t) =>
        [t.name, t.chinese_name, t.full_name, ...(t.aliases || [])].some(
          (v) => normalize(v) === q,
        ),
      )
    : [];
}
export function serverURL(value) {
  const u = new URL(value);
  if (u.username || u.password || u.search || u.hash || u.pathname !== "/")
    throw new Error("服务地址只填写来源地址，不含路径、密码或参数。");
  if (
    u.protocol !== "https:" &&
    !(u.protocol === "http:" && u.hostname === "127.0.0.1")
  )
    throw new Error("使用 HTTPS 地址，或本机 http://127.0.0.1:5197");
  return u.origin;
}
export function isXPage(value) {
  try {
    const u = new URL(value);
    return (
      u.protocol === "https:" &&
      xHosts.includes(u.hostname) &&
      !/^\/(?:messages|i\/chat)(?:\/|$)/.test(u.pathname)
    );
  } catch {
    return false;
  }
}
export function webPagePattern(value) {
  let u;
  try {
    u = new URL(value);
  } catch {
    return null;
  }
  if (
    !u.hostname ||
    !["http:", "https:"].includes(u.protocol) ||
    xHosts.includes(u.hostname) ||
    u.hostname === "chromewebstore.google.com" ||
    (u.hostname === "chrome.google.com" &&
      /^\/webstore(?:\/|$)/.test(u.pathname))
  )
    return null;
  return u.protocol + "//" + u.hostname + "/*";
}
export function sourceLink(base, slug) {
  return serverURL(base) + "/terms/" + encodeURIComponent(slug);
}

export function permissionPattern(value) {
  const u = new URL(serverURL(value));
  return u.protocol + "//" + u.hostname + "/*";
}
