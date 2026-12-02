import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { version, entries } = JSON.parse(
  readFileSync(new URL("./seed.json", import.meta.url), "utf8"),
);
assert.match(version, /^\d+\.\d+\.\d+$/);
assert.ok(Array.isArray(entries) && entries.length > 0);
const slugs = new Set();
const names = new Set();
const senses = new Set();
const categories = new Set([
  "AI 与技术",
  "软件与平台",
  "网络基础",
  "账号与订阅",
  "社交与文化",
  "其他领域",
]);
const kinds = new Set(["概念与缩写", "软件与平台", "功能名称", "社交表达"]);
for (const entry of entries) {
  assert.match(entry.slug, /^seed-[a-z0-9]+(?:-[a-z0-9]+)*$/);
  assert.ok(!slugs.has(entry.slug), `Duplicate slug: ${entry.slug}`);
  slugs.add(entry.slug);
  for (const key of [
    "name",
    "chinese_name",
    "sense",
    "category",
    "kind",
    "summary",
    "explanation",
    "where_seen",
    "example",
  ]) {
    assert.ok(
      typeof entry[key] === "string" && entry[key].trim(),
      `${entry.slug}: missing ${key}`,
    );
  }
  const [name, meaning] = [entry.name, entry.sense].map((value) =>
    value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase(),
  );
  names.add(name);
  const sense = [name, meaning].join("\0");
  assert.ok(!senses.has(sense), `Duplicate term and sense: ${entry.slug}`);
  senses.add(sense);
  assert.ok(
    categories.has(entry.category) && kinds.has(entry.kind),
    `${entry.slug}: invalid category or kind`,
  );
  assert.match(entry.verified_at, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(
    new Date(entry.verified_at).toISOString().slice(0, 10),
    entry.verified_at,
  );
  assert.ok(entry.references?.length, `${entry.slug}: source required`);
  for (const reference of entry.references) {
    const url = new URL(reference.url);
    assert.equal(url.protocol, "https:");
    assert.ok(
      !url.username &&
        !url.password &&
        reference.title &&
        reference.checked === true,
    );
  }
}
console.log(
  `TermFlash seed ${version}: ${names.size} unique terms, ${entries.length} meanings checked`,
);
