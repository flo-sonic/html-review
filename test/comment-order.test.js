import test from "node:test";
import assert from "node:assert/strict";
import { activityTime, byLatestActivity } from "../src/comment-order.js";

test("activityTime prefers the edit time over the creation time", () => {
  assert.equal(activityTime({ createdAt: 10 }), 10);
  assert.equal(activityTime({ createdAt: 10, updatedAt: 20 }), 20);
  assert.equal(activityTime({}), 0);
});

test("comments created in order render newest first", () => {
  const comments = [
    { id: "a", createdAt: 1 },
    { id: "b", createdAt: 2 },
    { id: "c", createdAt: 3 },
  ];
  assert.deepEqual(byLatestActivity(comments).map((c) => c.id), ["c", "b", "a"]);
});

test("an edited comment moves to the top even if it was created first", () => {
  const comments = [
    { id: "a", createdAt: 1, updatedAt: 9 },
    { id: "b", createdAt: 2 },
    { id: "c", createdAt: 3 },
  ];
  assert.deepEqual(byLatestActivity(comments).map((c) => c.id), ["a", "c", "b"]);
});

test("equal activity times keep insertion order, so the rail does not jitter", () => {
  const comments = [
    { id: "a", createdAt: 5 },
    { id: "b", createdAt: 5 },
    { id: "c", createdAt: 5 },
  ];
  assert.deepEqual(byLatestActivity(comments).map((c) => c.id), ["a", "b", "c"]);
});

test("the input array is not mutated", () => {
  const comments = [
    { id: "a", createdAt: 1 },
    { id: "b", createdAt: 2 },
  ];
  const snapshot = comments.map((c) => c.id);
  byLatestActivity(comments);
  assert.deepEqual(comments.map((c) => c.id), snapshot);
});
