import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "../.test-tools/node_modules/playwright/index.mjs";

const extension = fileURLToPath(new URL("../data/extension-package", import.meta.url));
const profile = await mkdtemp(join(tmpdir(), "termflash-chromium-"));
try {
  const context = await chromium.launchPersistentContext(profile, {
    channel: "chromium",
    headless: true,
    offline: true,
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  try {
    const page = await context.newPage();
    await page.route("https://x.com/termflash-fixture", (route) =>
      route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: '<!doctype html><meta charset="utf-8"><article data-testid="tweet"><div data-testid="tweetText"><span id="english">Token</span><p id="chinese">纯中文示例</p><p><span id="new-word">Passkey</span></p></div></article>',
      }),
    );
    await page.goto("https://x.com/termflash-fixture");
    const card = page.locator("[data-term-clear=card]");
    await page.locator("#chinese").dblclick();
    assert.equal(await card.count(), 0);
    await page.locator("#english").dblclick();
    await card.getByRole("button", { name: /词元/ }).waitFor({ timeout: 10000 });
    await card.getByRole("button", { name: /访问令牌/ }).waitFor({ timeout: 10000 });
    await page.keyboard.press("Escape");
    await card.waitFor({ state: "hidden" });
    await page.locator("#new-word").dblclick();
    await card.getByText(/通行密钥/).first().waitFor({ timeout: 10000 });
    console.log(`Offline Chromium: Passkey, both Token meanings and Chinese silence passed on ${process.platform}`);
  } finally {
    await context.close();
  }
} finally {
  await rm(profile, { recursive: true, force: true, maxRetries: 5 });
}
