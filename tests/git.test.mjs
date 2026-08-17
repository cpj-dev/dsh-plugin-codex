import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { initGitRepo, makeTempDir } from "./helpers.mjs";
import { collectReviewContext, resolveReviewTarget } from "../plugins/dsh/scripts/lib/git.mjs";

function commitFile(repo, name, body) {
  fs.writeFileSync(path.join(repo, name), body);
  spawnSync("git", ["add", name], { cwd: repo });
  spawnSync("git", ["commit", "-m", name], { cwd: repo });
}

test("unknown --base fails before review", () => {
  const repo = initGitRepo(makeTempDir("git-base-"));
  commitFile(repo, "a.txt", "a\n");
  assert.throws(() => resolveReviewTarget(repo, { base: "does-not-exist", scope: "branch" }), /Unknown base ref/);
});

test("empty working tree is reported as empty", () => {
  const repo = initGitRepo(makeTempDir("git-empty-"));
  commitFile(repo, "a.txt", "a\n");
  const target = resolveReviewTarget(repo, { scope: "working-tree" });
  const context = collectReviewContext(repo, target);
  assert.equal(context.empty, true);
});

test("untracked symlink outside the repo is not followed", () => {
  const repo = initGitRepo(makeTempDir("git-link-"));
  commitFile(repo, "a.txt", "a\n");
  const secret = path.join(path.dirname(repo), "secret.env");
  fs.writeFileSync(secret, "DEEPSEEK_API_KEY=super-secret\n");
  fs.symlinkSync(secret, path.join(repo, "leak.env"));
  const target = resolveReviewTarget(repo, { scope: "working-tree" });
  const context = collectReviewContext(repo, target);
  assert.doesNotMatch(context.content, /super-secret/);
  assert.match(context.content, /symlink outside repository; skipped/);
});

test("auto scope prefers a dirty working tree", () => {
  const repo = initGitRepo(makeTempDir("git-auto-"));
  commitFile(repo, "a.txt", "a\n");
  fs.writeFileSync(path.join(repo, "a.txt"), "dirty\n");
  const target = resolveReviewTarget(repo, { scope: "auto" });
  assert.equal(target.kind, "working-tree");
  const context = collectReviewContext(repo, target);
  assert.equal(context.empty, false);
});
