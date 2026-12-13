import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { installSkills, invocation, isTransientBin, mergeAgentsBlock } from "../src/setup.js";

test("global setup installs the skill for Claude Code, Codex, and shared agents", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "html-review-setup-"));

  try {
    const result = installSkills(home, { global: true, home });
    for (const root of [".claude", ".codex", ".agents"]) {
      const skill = path.join(home, root, "skills", "html-review", "SKILL.md");
      assert.equal(fs.existsSync(skill), true);
      assert.match(fs.readFileSync(skill, "utf8"), /html-review poll/);
    }
    assert.match(result.join("\n"), /Claude Code skill/);
    assert.match(result.join("\n"), /Codex skill/);
    assert.match(result.join("\n"), /Shared agents skill/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("a bin that exists only for one command or one project is not an install", () => {
  // npx: the package is on PATH for the length of the setup command only.
  assert.equal(isTransientBin("/Users/x/.npm/_npx/f043fcd613c7efad/node_modules/.bin/html-review"), true);
  assert.equal(isTransientBin("C:\\Users\\x\\AppData\\Local\\npm-cache\\_npx\\a1b2\\node_modules\\.bin\\html-review.cmd"), true);

  // pnpm dlx, yarn dlx, bunx, and a plain project-local dependency: durable on
  // disk, but only resolvable from inside one project.
  assert.equal(isTransientBin("/Users/x/project/node_modules/.bin/html-review"), true);
  assert.equal(isTransientBin("/Users/x/.cache/bun/node_modules/.bin/html-review"), true);

  // Durable installs must still win.
  assert.equal(isTransientBin("/opt/homebrew/bin/html-review"), false);
  assert.equal(isTransientBin("/usr/local/bin/html-review"), false);
  assert.equal(isTransientBin("/Users/x/.volta/bin/html-review"), false);

  // Both markers count only as whole path segments.
  assert.equal(isTransientBin("/Users/x/my_npx_tools/bin/html-review"), false);
  assert.equal(isTransientBin("/Users/x/node_modules_backup/bin/html-review"), false);
});

test("invocation prefers npx when the only bin on PATH is transient", () => {
  const probe = (bin) => (_probe, _args) => ({ status: bin ? 0 : 1, stdout: bin ? `${bin}\n` : "" });
  assert.equal(invocation(probe("/Users/x/.npm/_npx/deadbeef/node_modules/.bin/html-review")), "npx -y html-review");
  assert.equal(invocation(probe("/Users/x/project/node_modules/.bin/html-review")), "npx -y html-review");
  assert.equal(invocation(probe("/Users/x/.local/bin/html-review")), "html-review");
  assert.equal(invocation(probe("")), "npx -y html-review");
});

test("the CLI lookup hides its child process window", () => {
  let options;
  invocation((_probe, _args, receivedOptions) => {
    options = receivedOptions;
    return { status: 1, stdout: "" };
  });

  assert.equal(options?.windowsHide, true);
});

test("setup rewrites the AGENTS.md block it owns, replaces the legacy one, and leaves custom text alone", () => {
  const block = "\n## Reviewing files and localhost pages with html-review\n\nNew instructions.\n";
  const created = mergeAgentsBlock("", block);
  assert.equal(created.action, "created");
  assert.match(created.text, /^<!-- html-review:start -->\n## Reviewing/);
  assert.match(created.text, /<!-- html-review:end -->\n$/);

  // A second run with the same block changes nothing.
  assert.equal(mergeAgentsBlock(created.text, block).action, "current");

  // A newer block replaces the marked one and keeps everything around it.
  const project = `# My project\n\nHouse rules.\n\n${created.text}\n## Testing\n\nRun npm test.\n`;
  const updated = mergeAgentsBlock(project, "\n## Reviewing files and localhost pages with html-review\n\nNewer still.\n");
  assert.equal(updated.action, "updated");
  assert.match(updated.text, /House rules\./);
  assert.match(updated.text, /Newer still\./);
  assert.doesNotMatch(updated.text, /New instructions\./);
  assert.match(updated.text, /## Testing\n\nRun npm test\./);
  assert.equal((updated.text.match(/html-review:start/g) || []).length, 1);

  // The block an older setup wrote had no markers: it ran from its heading to
  // the next heading. It is replaced, not duplicated.
  const legacy = "# My project\n\n## Reviewing files and localhost pages with human-review\n\nOld: poll with --timeout 600.\n\n## Testing\n\nRun npm test.\n";
  const migrated = mergeAgentsBlock(legacy, block);
  assert.equal(migrated.action, "updated");
  assert.doesNotMatch(migrated.text, /--timeout 600/);
  assert.match(migrated.text, /New instructions\./);
  assert.match(migrated.text, /## Testing\n\nRun npm test\./);
  assert.equal(mergeAgentsBlock(migrated.text, block).action, "current");

  // A project that wrote its own html-review guidance keeps it.
  const custom = "# Project\n\nWe use html-review our own way.\n";
  assert.equal(mergeAgentsBlock(custom, block).action, "custom");
  assert.equal(mergeAgentsBlock(custom, block).text, custom);
});

test("a project setup migrates a legacy AGENTS.md block on disk", () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "html-review-agents-"));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "html-review-home-"));
  try {
    fs.writeFileSync(path.join(cwd, "AGENTS.md"), "# P\n\n## Reviewing files and localhost pages with human-review\n\nThen block on poll --timeout 600.\n");
    const first = installSkills(cwd, { home });
    assert.ok(first.some((line) => line.startsWith("Updated AGENTS.md")), first.join("\n"));
    const text = fs.readFileSync(path.join(cwd, "AGENTS.md"), "utf8");
    assert.doesNotMatch(text, /--timeout 600/);
    assert.match(text, /html-review:start/);
    const second = installSkills(cwd, { home });
    assert.ok(second.some((line) => line.startsWith("AGENTS.md already current")), second.join("\n"));
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("setup migrates what the human-review name left behind and nothing else", () => {
  const block = "\n## Reviewing files and localhost pages with html-review\n\nNew instructions.\n";
  const marked = "# P\n\n<!-- human-review:start -->\nOld block.\n<!-- human-review:end -->\n\n## Testing\n";
  const merged = mergeAgentsBlock(marked, block);
  assert.equal(merged.action, "updated");
  assert.doesNotMatch(merged.text, /human-review|Old block/);
  assert.match(merged.text, /<!-- html-review:start -->[\s\S]*New instructions\.[\s\S]*<!-- html-review:end -->\n\n## Testing/);
  assert.equal(mergeAgentsBlock("We use human-review our own way.\n", block).action, "custom");

  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "html-review-rename-"));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "html-review-home-"));
  try {
    const ours = path.join(home, ".claude", "skills", "human-review");
    const theirs = path.join(home, ".codex", "skills", "human-review");
    fs.mkdirSync(ours, { recursive: true });
    fs.mkdirSync(theirs, { recursive: true });
    fs.writeFileSync(path.join(ours, "SKILL.md"), "---\nname: human-review\n---\nold\n");
    fs.writeFileSync(path.join(theirs, "SKILL.md"), "---\nname: my-own-review\n---\nkeep me\n");
    const done = installSkills(cwd, { global: true, home });
    assert.equal(fs.existsSync(ours), false);
    assert.ok(done.some((line) => line.startsWith("Removed old human-review skill")), done.join("\n"));
    assert.equal(fs.readFileSync(path.join(theirs, "SKILL.md"), "utf8"), "---\nname: my-own-review\n---\nkeep me\n");
    assert.ok(fs.existsSync(path.join(home, ".claude", "skills", "html-review", "SKILL.md")));
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
});
