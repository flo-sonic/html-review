import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const paths = new URL("../src/paths.js", import.meta.url).href;
const stateDirIn = (home) => {
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  delete env.HTML_REVIEW_STATE_DIR;
  return execFileSync(process.execPath, ["--input-type=module", "-e", `import { stateDir } from ${JSON.stringify(paths)}; process.stdout.write(stateDir());`], { env, encoding: "utf8" });
};

test("state from before the rename moves to ~/.html-review once and is never overwritten", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "html-review-home-"));
  try {
    const legacy = path.join(home, ".human-review"), current = path.join(home, ".html-review");
    fs.mkdirSync(legacy);
    fs.writeFileSync(path.join(legacy, "state.json"), '{"old":true}');
    assert.equal(stateDirIn(home), current);
    assert.equal(fs.readFileSync(path.join(current, "state.json"), "utf8"), '{"old":true}');
    assert.equal(fs.existsSync(legacy), false);

    // A legacy directory that reappears later (an old server still running) never replaces current state.
    fs.mkdirSync(legacy);
    fs.writeFileSync(path.join(legacy, "state.json"), '{"stale":true}');
    assert.equal(stateDirIn(home), current);
    assert.equal(fs.readFileSync(path.join(current, "state.json"), "utf8"), '{"old":true}');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
