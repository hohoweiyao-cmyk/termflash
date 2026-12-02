import {
  mkdirSync,
  existsSync,
  chmodSync,
  renameSync,
  unlinkSync,
} from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync, backup } from "node:sqlite";

export function verifyBackup(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const checks = db.prepare("PRAGMA integrity_check").all();
    if (checks.length !== 1 || checks[0].integrity_check !== "ok")
      throw new Error("备份完整性检查失败");
  } finally {
    db.close();
  }
}

export async function backupDatabase({
  source = process.env.DATABASE_PATH || "data/terms.sqlite",
  directory = "data/backups",
  daily = false,
  now = new Date(),
} = {}) {
  if (!existsSync(source)) throw new Error("词库数据库尚不存在");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const day = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const name = daily
    ? `trial-${day}.sqlite`
    : `terms-${now.toISOString().replace(/[:.]/g, "-")}.sqlite`;
  const dest = resolve(directory, name);
  if (existsSync(dest)) {
    verifyBackup(dest);
    return { path: dest, created: false };
  }
  const temp = `${dest}.${process.pid}.tmp`;
  const db = new DatabaseSync(source, { readOnly: true });
  try {
    await backup(db, temp);
    chmodSync(temp, 0o600);
    verifyBackup(temp);
    renameSync(temp, dest);
    return { path: dest, created: true };
  } finally {
    db.close();
    if (existsSync(temp)) unlinkSync(temp);
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  if (existsSync(".env")) process.loadEnvFile(".env");
  const result = await backupDatabase({
    daily: process.argv.includes("--daily"),
  });
  console.log(
    `${result.created ? "备份已完成" : "今日备份已核验"}：${result.path}`,
  );
}
