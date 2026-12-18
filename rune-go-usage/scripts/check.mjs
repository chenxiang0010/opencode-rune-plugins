// Static checks for the published plugin: manifest, entry point and catalog coverage.
// Rune has no automated UI tests; this script only guards the packaging of this repo.
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const fail = [];
const manifest = readFileSync(join(root, "plugin.toml"), "utf8");
for (const field of ["id = ", "name = ", "version = ", "contract = ", "description = "]) {
  if (!manifest.includes(field)) fail.push(`plugin.toml is missing ${field.trim()}`);
}
if (!manifest.includes('id = "go-usage"')) fail.push('plugin.toml id must stay "go-usage"');
// Current Rune loads init.js. The .luau tree was removed on 2026-12-08; JavaScript is the only tree.
if (!existsSync(join(root, "init.js"))) fail.push("init.js is missing");
if (!existsSync(join(root, "icons", "usage.svg"))) fail.push("icons/usage.svg is missing");

function sourceFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name === "node_modules" || name === ".git" || name === "scripts") continue;
      out.push(...sourceFiles(path));
    } else if (name.endsWith(".js")) out.push(path);
  }
  return out;
}

const used = new Set();
for (const file of sourceFiles(root)) {
  const src = readFileSync(file, "utf8");
  for (const match of src.matchAll(/(?:I18n[:.]T|f\.t)\("([^"]+)"/g)) used.add(match[1]);
}

for (const locale of ["en", "es"]) {
  const path = join(root, "locales", `${locale}.json`);
  if (!existsSync(path)) {
    fail.push(`locales/${locale}.json is missing`);
    continue;
  }
  const strings = JSON.parse(readFileSync(path, "utf8"));
  for (const key of [...used].sort()) {
    if (key.endsWith(".")) continue;
    const plural = ["one", "other", "many", "few", "zero"].some((n) => `${key}.${n}` in strings);
    if (!(key in strings) && !plural) fail.push(`${locale}: missing ${key}`);
  }
}

if (fail.length) {
  console.error(fail.join("\n"));
  process.exit(1);
}
console.log(`OK: manifest, entry point and ${used.size} i18n keys in en + es`);
