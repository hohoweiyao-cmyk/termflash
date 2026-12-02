import { existsSync } from "node:fs";
import { backupDatabase } from "./backup.mjs";

if (!existsSync("dist/client/index.html"))
  throw new Error("请先构建网站，再启动试用服务");
if (existsSync(".env")) process.loadEnvFile(".env");
// Preserve the existing browser and extension address while serving the built site.
Object.assign(process.env, {
  HOST: "127.0.0.1",
  PORT: "5197",
  APP_ORIGIN: "http://127.0.0.1:5197",
  NODE_ENV: "production",
});
let backingUp = false;
async function dailyBackup() {
  if (backingUp) return;
  backingUp = true;
  try {
    const result = await backupDatabase({ daily: true });
    if (result.created) console.log(`试用备份完成：${result.path}`);
  } catch (error) {
    console.error(
      `试用备份失败（网站继续运行，下次检查重试）：${error.message}`,
    );
  } finally {
    backingUp = false;
  }
}
await dailyBackup();
await import("../server/index.mjs");
// Housekeeping belongs to this running local service; no AI or X collection is scheduled.
setInterval(dailyBackup, 60 * 60 * 1000).unref();
