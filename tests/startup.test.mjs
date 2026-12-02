import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { cpSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = fileURLToPath(new URL("../", import.meta.url));

test(
  "built site starts with a fresh database and accepts its own origin",
  { timeout: 15000 },
  async (t) => {
    const workingDir = mkdtempSync(join(tmpdir(), "termflash startup "));
    let service;
    t.after(async () => {
      if (service && service.exitCode === null && service.signalCode === null) {
        const stopped = once(service, "exit");
        service.kill();
        await stopped;
      }
      rmSync(workingDir, { recursive: true, force: true, maxRetries: 5 });
    });
    cpSync(join(root, "dist", "client"), join(workingDir, "dist", "client"), {
      recursive: true,
    });
    const reserved = createServer().listen(0, "127.0.0.1");
    await once(reserved, "listening");
    const { port } = reserved.address();
    await new Promise((resolve, reject) =>
      reserved.close((err) => (err ? reject(err) : resolve())),
    );
    const origin = `http://127.0.0.1:${port}`;
    service = spawn(process.execPath, [join(root, "server", "index.mjs")], {
      cwd: workingDir,
      env: {
        ...process.env,
        HOST: "127.0.0.1",
        PORT: String(port),
        APP_ORIGIN: "",
        DATABASE_PATH: join(workingDir, "data", "startup.sqlite"),
        ADMIN_PASSWORD: "isolated-test-password",
        DEMO_MODE: "false",
        PUBLIC_AI_ENABLED: "false",
      },
      stdio: ["ignore", "ignore", "pipe"],
    });
    let stderr = "";
    service.stderr.setEncoding("utf8");
    service.stderr.on("data", (chunk) => {
      stderr += chunk;
    });

    let health;
    for (let attempt = 0; attempt < 100; attempt++) {
      if (service.exitCode !== null) break;
      health = await fetch(`${origin}/api/health`).catch(() => null);
      if (health?.ok) break;
      await delay(100);
    }
    assert.equal(
      health?.ok,
      true,
      stderr || "Server did not answer /api/health",
    );
    const home = await fetch(origin);
    assert.equal(home.status, 200);
    assert.match(await home.text(), /TermFlash/);
    const list = await (
      await fetch(origin + "/api/search", {
        method: "POST",
        headers: { Origin: origin, "Content-Type": "application/json" },
        body: JSON.stringify({ view: "list", limit: 4 }),
      })
    ).json();
    assert.equal(list.items.length, 4);
    assert.ok(list.matched > list.items.length);
    assert.equal(list.items[0].references, undefined);
    assert.equal(list.ai_available, false);
    const response = await fetch(`${origin}/api/extension/explain`, {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ term: "Token" }),
    });
    assert.equal(response.status, 200);
    const { items } = await response.json();
    assert.equal(items.length, 2);
    assert.ok(
      items.every((item) => item.seed && item.review_status === "reviewed"),
    );
    for (const item of items) {
      const report = await fetch(origin + "/api/extension/corrections", {
        method: "POST",
        headers: { Origin: origin, "Content-Type": "application/json" },
        body: JSON.stringify({
          term: item.name,
          term_id: item.id,
          reason: "校对样例",
        }),
      });
      assert.equal(report.status, 201);
    }
    const login = await fetch(origin + "/api/login", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ password: "isolated-test-password" }),
    });
    assert.equal(login.status, 200);
    const reports = await (
      await fetch(origin + "/api/admin/corrections", {
        headers: { Cookie: login.headers.get("set-cookie").split(";")[0] },
      })
    ).json();
    assert.equal(
      new Set(reports.items.map((report) => report.candidate_id)).size,
      2,
    );
  },
);

test("Chrome package contains the files referenced by its manifest", () => {
  const dir = join(root, "data", "extension-package");
  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  const files = [
    manifest.background.service_worker,
    manifest.action.default_popup,
    manifest.options_ui.page,
    ...Object.values(manifest.icons),
    ...Object.values(manifest.action.default_icon),
    ...manifest.content_scripts.flatMap((script) => script.js),
    ...manifest.web_accessible_resources.flatMap((entry) => entry.resources),
  ];
  for (const file of new Set(files)) {
    assert.ok(
      statSync(join(dir, file)).isFile(),
      `Missing packaged file: ${file}`,
    );
  }
  const bundled = JSON.parse(readFileSync(join(dir, "seed.json"), "utf8"));
  const source = JSON.parse(
    readFileSync(join(root, "dictionary", "seed.json"), "utf8"),
  );
  assert.deepEqual(
    bundled.map((item) => item.slug),
    source.entries.map((item) => item.slug),
  );
});
