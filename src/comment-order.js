/**
 * Feedback-rail ordering: latest activity first.
 *
 * Pure array maths, in its own module so it can be unit-tested in Node and
 * shipped verbatim to the browser, where chrome-client renders the rail. A
 * comment's activity time is when it was last touched — its edit time if it has
 * one, otherwise its creation time — so a freshly added or just-edited comment
 * rises to the top and stays visible in a long review.
 */

/** When a comment was last active: its edit time, else its creation time. */
export const activityTime = (comment) => comment.updatedAt || comment.createdAt || 0;

/**
 * A new array of the comments, most recently active first. Stable: comments
 * with the same activity time keep their original order, so the rail does not
 * jitter. The input array is never mutated.
 */
export function byLatestActivity(comments) {
  return comments
    .map((comment, index) => [comment, index])
    .sort((a, b) => activityTime(b[0]) - activityTime(a[0]) || a[1] - b[1])
    .map(([comment]) => comment);
}
