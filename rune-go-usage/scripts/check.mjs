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

// The root package lets `opencode plugin add github:anak1n-twelf/opencode-rune-usage#main` install the plugin.
const manifestVersion = /^version = "([^"]+)"/m.exec(manifest)?.[1];
const packagePath = join(root, "package.json");
if (!existsSync(packagePath)) {
  fail.push("package.json is missing");
} else {
  let pkg;
  try {
    pkg = JSON.parse(readFileSync(packagePath, "utf8"));
  } catch (error) {
    fail.push(`package.json is not valid JSON: ${error.message}`);
  }
  if (pkg) {
    if (pkg.name !== "opencode-rune-usage") fail.push("package.json name must be opencode-rune-usage");
    if (pkg.version !== manifestVersion) {
      fail.push(`package.json version ${pkg.version} does not match plugin.toml version ${manifestVersion}`);
    }
    const gui = pkg.exports?.["./gui-experimental"];
    if (typeof gui !== "string" || !gui.startsWith("./")) {
      fail.push('package.json exports["./gui-experimental"] must be a "./" path to plugin.toml');
    } else {
      if (gui.split("/").pop() !== "plugin.toml") fail.push('package.json exports["./gui-experimental"] must point to plugin.toml');
      const target = join(root, gui.slice(2));
      if (!existsSync(target) || !statSync(target).isFile()) {
        fail.push(`package.json exports["./gui-experimental"] target ${gui} is missing`);
      }
    }
    for (const [key, target] of Object.entries(pkg.exports ?? {})) {
      if (typeof target === "string" && target.startsWith("./") && !existsSync(join(root, target.slice(2)))) {
        fail.push(`package.json export ${key} target ${target} is missing`);
      }
    }
    if (!Array.isArray(pkg.files)) {
      fail.push("package.json files must be a list");
    } else {
      for (const required of ["plugin.toml", "locales/en.json", "locales/es.json", "locales/zh.json", "icons/usage.svg"]) {
        if (!pkg.files.includes(required)) fail.push(`package.json files must include ${required}`);
      }
    }
  }
}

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

for (const locale of ["en", "es", "zh"]) {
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
console.log(`OK: manifest, entry point and ${used.size} i18n keys in en + es + zh`);
