export function pageUrl(key, sessionId) {
  return `/api/page/${key}?session=${encodeURIComponent(sessionId)}`;
}

export function replacePage(state, page) {
  state.page = page;
  state.others = page.others || [];
}

// A successful poll proves the batch was read, not that an agent applied it.
// Keep the chat handoff available until acknowledgement clears the batch.
export function feedbackHandoff(agentState, pollCommand) {
  const command = String(pollCommand || "").trim();
  return {
    visible: ["stranded", "working", "queued"].includes(agentState),
    title: agentState === "stranded"
      ? "Feedback saved — waiting for a reader"
      : agentState === "queued"
        ? "Feedback queued — waiting for source updates"
        : "Feedback read — waiting for source updates",
    prompt: command
      ? "Run `" + command + "` from this agent chat and read the feedback it returns. Apply it to the reviewed source, then run `" + command + " --ack` to acknowledge the applied batch and wait for more feedback. Keep the review active until I end it."
      : "",
    command,
  };
}
