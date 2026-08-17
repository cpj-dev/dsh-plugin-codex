#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const plugin = JSON.parse(
  fs.readFileSync(path.join(root, "plugins/dsh/.codex-plugin/plugin.json"), "utf8")
);
if (pkg.version !== plugin.version) {
  console.error(`version mismatch: package.json=${pkg.version} plugin.json=${plugin.version}`);
  process.exit(1);
}
console.log(`version ${pkg.version} in sync`);
