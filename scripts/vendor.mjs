#!/usr/bin/env node
// Copies the parts of the noble libraries this tool uses into vendor/noble/, from npm tarballs
// you have already downloaded and unpacked:
//
//   npm pack @noble/post-quantum@0.8.1 @noble/curves@2.5.2 @noble/hashes@2.5.1
//   (unpack each .tgz into <dir>/post-quantum, <dir>/curves, <dir>/hashes)
//   node scripts/vendor.mjs <dir>
//
// The only change made to the files is rewriting "@noble/<pkg>/<file>" imports to relative paths,
// so they load in a browser with no build step and no import map.
import { readFileSync, writeFileSync, mkdirSync, rmSync, copyFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, relative, posix } from "node:path";
import { fileURLToPath } from "node:url";

const source = process.argv[2];
if (!source) throw new Error("usage: node scripts/vendor.mjs <dir with unpacked packages>");
const out = join(dirname(fileURLToPath(import.meta.url)), "..", "vendor", "noble");
const ENTRIES = ["post-quantum/ml-dsa.js", "curves/ed25519.js", "hashes/sha2.js", "hashes/utils.js"];
const IMPORT = /(\bfrom\s*|\bimport\s*)(['"])([^'"]+)\2/g;

const strip = (code) => code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const todo = [...ENTRIES], done = new Map();
while (todo.length) {
  const file = todo.pop();
  if (done.has(file)) continue;
  const [pkg, ...rest] = file.split("/");
  const path = join(source, pkg, "package", ...rest);
  const code = readFileSync(path, "utf8");
  const resolve = (spec) => spec.startsWith("@noble/") ? spec.slice(7) : spec.startsWith(".") ? posix.join(posix.dirname(file), spec) : null;
  for (const [, , , spec] of strip(code).matchAll(IMPORT)) {
    const target = resolve(spec);
    if (!target) throw new Error(`${file}: unexpected import ${spec}`);
    todo.push(target);
  }
  // Rewrite only real import/export statements (those found outside comments).
  const real = new Set([...strip(code).matchAll(IMPORT)].map((m) => m[3]).filter((spec) => spec.startsWith("@noble/")));
  let text = code;
  for (const spec of real) {
    let to = posix.relative(posix.dirname(file), spec.slice(7));
    if (!to.startsWith(".")) to = `./${to}`;
    text = text.replaceAll(`from '${spec}'`, `from '${to}'`).replaceAll(`from "${spec}"`, `from "${to}"`);
  }
  done.set(file, text);
}

rmSync(out, { recursive: true, force: true });
const lines = [];
for (const [file, text] of [...done].sort()) {
  mkdirSync(dirname(join(out, file)), { recursive: true });
  writeFileSync(join(out, file), text);
  lines.push(`${createHash("sha256").update(text).digest("hex")}  ${file}`);
}
for (const pkg of ["post-quantum", "curves", "hashes"]) {
  copyFileSync(join(source, pkg, "package", "LICENSE"), join(out, pkg, "LICENSE"));
  const { name, version } = JSON.parse(readFileSync(join(source, pkg, "package", "package.json"), "utf8"));
  lines.unshift(`# ${name} ${version}`);
}
writeFileSync(join(out, "FILES.txt"), lines.join("\n") + "\n");
console.log(`vendored ${done.size} files into ${relative(process.cwd(), out)}`);
