import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const skippedDirectories = new Set([".git", ".internal", ".claude", ".codex", ".agents", "node_modules"]);

function collectMarkdownFiles(directory) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!skippedDirectories.has(entry.name)) {
        files.push(...collectMarkdownFiles(path.join(directory, entry.name)));
      }
      continue;
    }
    if (entry.name.endsWith(".md") && entry.name !== "implementation-notes.md") {
      files.push(path.join(directory, entry.name));
    }
  }
  return files;
}

test("local Markdown links resolve", () => {
  const linkPattern = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  const failures = [];
  for (const file of collectMarkdownFiles(rootDir)) {
    const content = readFileSync(file, "utf8");
    for (const match of content.matchAll(linkPattern)) {
      const destination = match[1].replace(/^<|>$/g, "");
      if (destination.startsWith("#") || /^[a-z][a-z0-9+.-]*:/i.test(destination)) {
        continue;
      }
      const relativePath = decodeURIComponent(destination.split("#", 1)[0]);
      if (!relativePath) {
        continue;
      }
      const target = path.resolve(path.dirname(file), relativePath);
      if (!existsSync(target)) {
        failures.push(`${path.relative(rootDir, file)} -> ${destination}`);
      }
    }
  }
  assert.deepEqual(failures, []);
});

test("community health and bilingual entry files exist", () => {
  const expectedFiles = [
    "LICENSE",
    "NOTICE",
    "README.md",
    "README.zh-CN.md",
    "CONTRIBUTING.md",
    "CONTRIBUTING.zh-CN.md",
    "SECURITY.md",
    "SECURITY.zh-CN.md",
    "SUPPORT.md",
    "SUPPORT.zh-CN.md",
    "CODE_OF_CONDUCT.md",
    "CODE_OF_CONDUCT.zh-CN.md",
    "CHANGELOG.md",
    "docs/README.md",
    "docs/commands.md",
    "docs/troubleshooting.md",
    "docs/architecture.md",
    "docs/broker.md",
    "docs/state-and-jobs.md",
    "docs/development.md",
    "docs/testing.md",
    "docs/dsh-compat.md",
    "docs/zh-CN/README.md",
    "docs/zh-CN/commands.md",
    "docs/zh-CN/troubleshooting.md",
    ".github/ISSUE_TEMPLATE/bug_report.yml",
    ".github/ISSUE_TEMPLATE/feature_request.yml",
    ".github/PULL_REQUEST_TEMPLATE.md",
    ".github/workflows/test.yml"
  ];
  for (const file of expectedFiles) {
    assert.equal(existsSync(path.join(rootDir, file)), true, `${file} is required`);
  }
});

test("README command table matches companion usage and MCP tools", () => {
  const readme = readFileSync(path.join(rootDir, "README.md"), "utf8");
  const companion = readFileSync(path.join(rootDir, "plugins/dsh/scripts/dsh-companion.mjs"), "utf8");
  const mcp = readFileSync(path.join(rootDir, "plugins/dsh/scripts/mcp/server.mjs"), "utf8");
  for (const skill of ["check", "setup", "review", "critique", "rescue", "run", "status", "result", "cancel"]) {
    assert.match(readme, new RegExp(`\\$dsh:${skill}`));
    assert.match(companion, new RegExp(`dsh-companion\\.mjs ${skill}|${skill}:`));
    assert.match(mcp, new RegExp(`dsh_${skill}`));
  }
  assert.match(readme, /\$dsh:import/);
  assert.match(mcp, /dsh_import/);
});

test("plugin.json does not declare hooks or plugin_hooks", () => {
  const plugin = JSON.parse(readFileSync(path.join(rootDir, "plugins/dsh/.codex-plugin/plugin.json"), "utf8"));
  assert.equal(plugin.hooks, undefined);
  assert.equal(plugin.plugin_hooks, undefined);
});

test("English and Chinese entry pages link to each other", () => {
  const pairs = [
    ["README.md", "README.zh-CN.md"],
    ["CONTRIBUTING.md", "CONTRIBUTING.zh-CN.md"],
    ["SECURITY.md", "SECURITY.zh-CN.md"],
    ["SUPPORT.md", "SUPPORT.zh-CN.md"],
    ["CODE_OF_CONDUCT.md", "CODE_OF_CONDUCT.zh-CN.md"]
  ];
  for (const [englishFile, chineseFile] of pairs) {
    const english = readFileSync(path.join(rootDir, englishFile), "utf8");
    const chinese = readFileSync(path.join(rootDir, chineseFile), "utf8");
    assert.match(english, new RegExp(chineseFile.replace(".", "\\.")));
    assert.match(chinese, new RegExp(englishFile.replace(".", "\\.")));
  }
});
