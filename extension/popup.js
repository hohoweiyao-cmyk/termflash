import {
  serverURL,
  permissionPattern,
  webPagePattern,
  isXPage,
  WEB_PATTERNS,
} from "./core.js";
const $ = (id) => document.getElementById(id);
const status = (text) => {
  $("status").textContent = text;
};
const send = async (data) => {
  const r = await chrome.runtime.sendMessage(data);
  if (r.error) throw new Error(r.error);
  return r;
};
let activeTab, currentPattern, allActive, siteActive;
const hasAccess = (origins) => chrome.permissions.contains({ origins });

async function refreshScope(s) {
  allActive = s.all_websites && (await hasAccess(WEB_PATTERNS));
  siteActive =
    !!currentPattern &&
    s.web_sites.includes(currentPattern) &&
    (await hasAccess([currentPattern]));
  const coveredByAll = allActive && !!currentPattern;
  $("all-access").disabled = false;
  $("site-access").disabled = !currentPattern || coveredByAll;
  $("all-access").textContent = allActive
    ? "关闭全站划词"
    : "在所有普通网页启用";
  $("site-access").textContent =
    coveredByAll || siteActive ? "关闭此网站" : "在此网站启用";
  $("site-status").textContent = coveredByAll
    ? "此网站已随所有普通网页启用。"
    : currentPattern
      ? new URL(activeTab.url).hostname + (siteActive ? " 已启用" : " 暂未启用")
      : isXPage(activeTab?.url)
        ? "X 正文已包含在划词范围内。"
        : "请在普通网页上打开词闪设置，即可单独启用该网站。";
}

async function changeScope(scope) {
  const all = scope === "all";
  const enabled = all ? !allActive : !siteActive;
  const origins = all ? WEB_PATTERNS : [currentPattern];
  $("site-access").disabled = $("all-access").disabled = true;
  try {
    if (enabled && !(await chrome.permissions.request({ origins })))
      throw new Error("浏览器未授予访问许可。");
    const result = await send({
      type: "site-access",
      scope,
      enabled,
      pattern: currentPattern,
      tab_id: activeTab?.id,
    });
    status(
      result.reload
        ? "已启用。请刷新当前网页。"
        : enabled
          ? "已启用。现在可以直接划词。"
          : all
            ? "已恢复按网站启用。"
            : "已关闭此网站。",
    );
  } catch (e) {
    status(e.message);
  } finally {
    await send({ type: "settings" })
      .then(refreshScope)
      .catch((e) => status(e.message));
  }
}

$("site-access").onclick = () => changeScope("site");
$("all-access").onclick = () => changeScope("all");
try {
  [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  currentPattern = webPagePattern(activeTab?.url);
  const s = await send({ type: "settings" });
  await refreshScope(s);
  for (const key of ["enabled", "share_context"]) $(key).checked = s[key];
  $("server").value = s.server;
  $("identity").textContent =
    `词闪 ${chrome.runtime.getManifest().version} · 内置种子词库 / 当次 AI 解释`;
} catch (e) {
  status(e.message);
}
$("settings").onsubmit = async (e) => {
  e.preventDefault();
  try {
    const base = serverURL($("server").value);
    const granted = await chrome.permissions.request({
      origins: [permissionPattern(base)],
    });
    if (!granted) throw new Error("未获得服务地址的访问许可。");
    await send({
      type: "save",
      server: base,
      enabled: $("enabled").checked,
      share_context: $("share_context").checked,
    });
    status("已保存。下一次选词即生效。");
  } catch (e) {
    status(e.message);
  }
};
$("sync").onclick = async () => {
  $("sync").disabled = true;
  status("正在同步…");
  try {
    const r = await send({ type: "sync" });
    status(
      `已同步 ${r.count} 条${r.demo ? "演示" : "正式"}解释。服务离线时仍可查询缓存。`,
    );
  } catch (e) {
    status(e.message);
  } finally {
    $("sync").disabled = false;
  }
};
