import { mkdirSync, copyFileSync, cpSync, writeFileSync } from "node:fs";
import { seedTerms } from "../server/seed.mjs";
const files = [
  "manifest.json",
  "background.js",
  "core.js",
  "english-scope.js",
  "sense-ranking.js",
  "content.js",
  "pronunciation.js",
  "popup.html",
  "popup.js",
  "popup.css",
];
const dest = "data/extension-package";
mkdirSync(dest, { recursive: true });
for (const file of files) copyFileSync("extension/" + file, dest + "/" + file);
cpSync("extension/icons", dest + "/icons", { recursive: true });
writeFileSync(dest + "/seed.json", JSON.stringify(seedTerms));
copyFileSync("LICENSE", dest + "/LICENSE");
copyFileSync("dictionary/LICENSE.md", dest + "/DICTIONARY-LICENSE.md");
console.log("扩展目录：" + process.cwd() + "/" + dest);
// Local UI test page uses the same content script, with an explicit preview-only transport.
mkdirSync("public/extension-preview", { recursive: true });
copyFileSync(
  "extension/english-scope.js",
  "public/extension-preview/english-scope.js",
);
copyFileSync("extension/content.js", "public/extension-preview/content.js");

copyFileSync(
  "extension/pronunciation.js",
  "public/extension-preview/pronunciation.js",
);
