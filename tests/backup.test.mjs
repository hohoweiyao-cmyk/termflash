import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { backupDatabase, verifyBackup } from "../scripts/backup.mjs";

test("online backup includes WAL edits, restores cleanly, and deduplicates by Shanghai day", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "term-clear-backup-"));
  const source = join(dir, "live.sqlite"),
    directory = join(dir, "backups");
  const db = new DatabaseSync(source);
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  db.exec(
    "PRAGMA journal_mode=WAL; CREATE TABLE drafts(id INTEGER PRIMARY KEY, content TEXT); INSERT INTO drafts VALUES(1,'审核中的修改');",
  );
  const result = await backupDatabase({
    source,
    directory,
    daily: true,
    now: new Date("2026-09-29T16:01:00Z"),
  });
  assert.ok(result.path.endsWith("trial-2026-09-30.sqlite"));
  if (process.platform !== "win32") {
    assert.equal(statSync(result.path).mode & 0o777, 0o600);
  }
  const restored = new DatabaseSync(result.path, { readOnly: true });
  assert.equal(
    restored.prepare("SELECT content FROM drafts").get().content,
    "审核中的修改",
  );
  restored.close();
  db.exec("UPDATE drafts SET content='继续编辑'");
  const again = await backupDatabase({
    source,
    directory,
    daily: true,
    now: new Date("2026-09-29T17:00:00Z"),
  });
  assert.equal(again.created, false);
  const manual = await backupDatabase({
    source,
    directory,
    now: new Date("2026-09-29T17:00:01Z"),
  });
  verifyBackup(manual.path);
  const fresh = new DatabaseSync(manual.path, { readOnly: true });
  assert.equal(
    fresh.prepare("SELECT content FROM drafts").get().content,
    "继续编辑",
  );
  fresh.close();
});

test("missing source and corrupt existing backup fail visibly without replacing files", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "term-clear-backup-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  await assert.rejects(
    backupDatabase({ source: join(dir, "missing"), directory: dir }),
    /尚不存在/,
  );
  const source = join(dir, "source.sqlite"),
    db = new DatabaseSync(source);
  db.exec("CREATE TABLE test(id)");
  db.close();
  writeFileSync(join(dir, "trial-2026-09-30.sqlite"), "not a database");
  await assert.rejects(
    backupDatabase({
      source,
      directory: dir,
      daily: true,
      now: new Date("2026-09-29T16:01:00Z"),
    }),
  );
});
