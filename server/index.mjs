import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { isIP } from "node:net";
import { Store } from "./store.mjs";
import { createApp } from "./app.mjs";
import { startWorker } from "./ai.mjs";
if (existsSync(".env")) process.loadEnvFile(".env");
mkdirSync("data", { recursive: true, mode: 0o700 });
let password = process.env.ADMIN_PASSWORD;
if (!password) {
  if (existsSync("data/admin-password.txt"))
    password = readFileSync("data/admin-password.txt", "utf8").trim();
  else {
    password = randomBytes(18).toString("base64url");
    writeFileSync("data/admin-password.txt", password + "\n", { mode: 0o600 });
  }
}
if (password.length < 12) throw new Error("ADMIN_PASSWORD 至少 12 个字符");
const host = process.env.HOST || "127.0.0.1",
  port = Number(process.env.PORT || 5197);
const trustedProxies =
  process.env.TRUSTED_PROXIES?.split(",")
    .map((entry) => entry.trim())
    .filter(Boolean) || [];
for (const entry of trustedProxies) {
  const [ip, prefix, ...extra] = entry.split("/");
  const family = isIP(ip);
  if (
    !family ||
    extra.length ||
    (prefix !== undefined &&
      (!/^\d+$/.test(prefix) ||
        +prefix < 1 ||
        +prefix > (family === 4 ? 32 : 128)))
  )
    throw new Error("TRUSTED_PROXIES 必须填写明确的代理 IP 或 CIDR");
}
const config = {
  password,
  origin: process.env.APP_ORIGIN || `http://127.0.0.1:${port}`,
  secure: process.env.COOKIE_SECURE === "true",
  demo: process.env.DEMO_MODE === "true",
  trustProxy: trustedProxies.length ? trustedProxies : false,
  seed: true,
  aiBase: process.env.AI_BASE_URL || "https://api.openai.com/v1",
  publicAI: process.env.PUBLIC_AI_ENABLED === "true",
  publicAIDailyLimit: Number(process.env.PUBLIC_AI_DAILY_LIMIT || 50),
  aiKey: process.env.AI_API_KEY,
  aiModel: process.env.AI_MODEL,
  aiThinking: process.env.AI_THINKING_MODE,
  referenceUserAgent: process.env.WIKIMEDIA_USER_AGENT,
};
const store = new Store(process.env.DATABASE_PATH || "data/terms.sqlite");
const stop = startWorker(store, config);
const server = createApp(store, config).listen(port, host, () =>
  console.log(
    `名词速查服务 http://${host}:${port}；管理员初始密码位于 data/admin-password.txt`,
  ),
);
for (const sig of ["SIGINT", "SIGTERM"])
  process.on(sig, () => {
    stop();
    server.close(() => {
      store.close();
      process.exit(0);
    });
  });
