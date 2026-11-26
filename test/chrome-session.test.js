import test from "node:test";
import assert from "node:assert/strict";

import { feedbackHandoff, pageUrl, replacePage } from "../src/chrome-session.js";

test("page refreshes keep session context and clear stale cross-page counts", () => {
  assert.equal(pageUrl("abc123", "session with spaces"), "/api/page/abc123?session=session%20with%20spaces");

  const state = {
    page: { edits: [{ label: "old" }] },
    others: [{ key: "other", count: 60 }],
  };

  const refreshed = { key: "abc123", comments: [], edits: [], others: [] };
  replacePage(state, refreshed);

  assert.equal(state.page, refreshed);
  assert.deepEqual(state.others, []);
});

test("reading feedback leaves an agent handoff until the batch is acknowledged", () => {
  const command = "human-review poll '/tmp/architecture diagram.html'";
  for (const state of ["stranded", "working", "queued"]) {
    const handoff = feedbackHandoff(state, `  ${command}  `);
    assert.equal(handoff.visible, true, `${state} still needs source application`);
    assert.ok(handoff.prompt.includes(command));
    assert.ok(handoff.prompt.includes(`${command} --ack`));
    // Terminal users need executable command text, not chat instructions.
    assert.equal(handoff.command, command);
  }
  assert.equal(feedbackHandoff("idle", command).visible, false);
  assert.equal(feedbackHandoff("listening", command).visible, false);
});
