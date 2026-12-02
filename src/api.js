import { hosted } from "./deployment";

let csrf = "";
export function setCSRF(value) {
  csrf = value || "";
}
export async function api(path, options = {}) {
  if (hosted) {
    const { readDictionary } = await import("./hosted-dictionary");
    return readDictionary(path, options);
  }
  const response = await fetch("/api" + path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(csrf ? { "X-CSRF-Token": csrf } : {}),
      ...options.headers,
    },
  });
  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error("服务暂时不可用，请稍后再试");
  }
  if (!response.ok) {
    const e = new Error(data.error || "请求失败");
    e.status = response.status;
    throw e;
  }
  return data;
}
export const post = (path, data = {}, { signal } = {}) =>
  api(path, { method: "POST", body: JSON.stringify(data), signal });
