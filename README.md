# Human Review

Edit HTML and Markdown files directly, leave comments like a Google Doc, redraw architecture diagrams, and send all your feedback to your AI agent at once.

![Human Review demo: edit text, comment, sketch a new box and arrow, re-route a connection, snap a box into place, send to the agent, and compare the result](assets/human-review-hero.gif)

<sub>30 seconds, start to finish: a direct text edit, a comment, a new box and arrow, an elbow re-route, a snapped move, one Send, and a side-by-side diff of what the agent changed.</sub>

[Read the full launch post](https://creatoreconomy.so/p/use-my-human-review-skill-to-edit-html-markdown-visually) · [Watch the original walkthrough](https://github.com/user-attachments/assets/7cab09c9-eaa0-4e8b-984d-2925e810b5c2)

## Highlights

| | |
|---|---|
| ✍️ **Edit in place** | Change text, lists, links, and images right on the page. No more "in the third paragraph, change X to Y." |
| 💬 **Comment like a doc** | Anchor comments to an exact phrase, an image, a chart, or a whole section. |
| 🧭 **Redraw architecture diagrams** | Sketch boxes and arrows, move and resize nodes, re-route connections, snap to guides, group and lock components. |
| 📦 **Send everything at once** | Every edit, comment, and drawing goes to your agent in one batch. |
| 🔍 **Verify the result** | Diff the original against the agent's version side by side, and check off each request. |
| 🔒 **Local only** | No account, no cloud service, no database, no API key. |

## Problem

Giving AI feedback on files in chat is painful.

Sometimes you want to change one sentence yourself. Instead, you end up typing:

> In the third paragraph, change X to Y. Cut the third card because it repeats the first one. Also rewrite the CTA.

Then the agent changes the file and you have to check whether it understood every instruction. This gets even harder when you’re reviewing a long plan, Markdown document, landing page, or multi-page website.

## How to install /human-review

The easiest way to install the skill is to paste this into ChatGPT, Claude Code, Codex, or your favorite coding agent:

```text
Install the /human-review skill globally from https://github.com/petergyang/human-review
```

You can also install it with `npx`:

```sh
npx -y human-review setup --global
```

## How to use /human-review

![Human Review visual editor](assets/human-review.png)

Open an HTML or Markdown file:

```text
/human-review (your file)
```

Review a page running on localhost:

```text
/human-review (localhost URL)
```

Human Review opens the file in your browser. Make direct edits, leave comments, and click Send. Your agent receives all your feedback in one batch, updates the source, and refreshes the page for another review.

The standalone CLI does not launch an AI agent. Paste the review panel's **Copy agent prompt** into your agent chat so it can run `human-review poll`, read the feedback, and apply it. Running that command yourself in a terminal only prints JSON. A batch being read does not mean its changes are applied; the agent should use `--ack` only after updating the source.

In Claude Code, the agent waits in the background and picks up your feedback the moment you hit Send. In Codex and other agents, it waits during its turn; if the turn already ended, send a message and it picks the feedback up. Closing the tab or clicking End review releases the agent either way. Feedback you never sent is kept, and the next time you open that page you can restore or discard it.

Note: For HTML files, direct edits and resizes save automatically, so closing the tab doesn't undo them — Discard on your next open, or Revert all during the review, puts the file back. For Markdown and localhost pages, click Send so your agent can apply them to the source.

## What you can do

### Edit the page directly

- **Edit text and tweak basic formatting** (e.g., bold, italic).
- **Make bulleted and numbered lists** — type `- ` or `1. ` at the start of a line, or press ⌘⇧8 / ⌘⇧7. Tab and Shift+Tab indent and outdent.
- **Add links** — select text and press ⌘K. ⌘K inside an existing link edits or removes it.
- **Resize and move images** by dragging their corner or dragging them to a new spot.
- **Rearrange the page** — hover any block and drag the handle on its left edge to move the whole block.
- **Paste images** from your clipboard — file reviews save them beside the document; localhost reviews stage them for the agent to place in the app source.
- **Remove elements** without explaining the deletion in chat. Deletes and moves come with an Undo.

### Comment like a Google Doc

- **Select a phrase and leave a comment** anchored to the exact text.
- **Comment on an image, chart, or section** by clicking the element.
- **Edit a comment** after writing it, even one already sent — a reworded comment reaches the agent with the next Send.
- **Command-click links** to review multiple pages without losing your feedback.

### Review architecture diagrams

Switch to **Architecture** to draw your requests on top of the diagram.

- **Draw** — sketch with the Pen, connect boxes with Arrows, draw labeled Boxes, and use Text to add or change labels. Choose from ten color swatches, three stroke weights, and solid or dashed lines.
- **Select and edit** — move or delete existing nodes, arrows, and individual labels. Clicking a node's shape selects it with its labels; clicking text selects just that label; Alt-click a label to select its box. Drag box handles to resize. Duplicate copies a component with its styling (⌘D / Ctrl+D).
- **Re-route connections** — pick **Straight**, **Elbow**, or **Curved** routing. Drag bend handles to add waypoints, turn on **Avoid boxes** to route around other components, or **Reset bends** to start over. A *Route blocked* warning appears when no clear path exists. Select an arrow to reconnect either endpoint, reverse its direction, or change its label. Connections stay attached when boxes move or resize.
- **Snap into place** — pink guides show edge, center, and equal-gap alignment while you drag. Hold Alt to drag freely.
- **Nudge precisely** — arrow keys move the selection by 1 px, Shift+arrow by 10 px. Holding a key produces one undo step.
- **Work with several components** — Cmd+Shift-click (Ctrl+Shift on Windows) or Shift-click to build a selection, drag any selected component to move them together, or use Align and Space to arrange them.
- **Group and lock** — ⌘G / Ctrl+G groups the selection and ⌘⇧G / Ctrl+Shift+G ungroups it. Lock protects components from moves, resizes, nudges, and deletes. Groups and locks are stored in the HTML, so they survive the agent's rewrites.
- **Undo anything** — ⌘Z / Ctrl+Z undoes and ⌘⇧Z / Ctrl+Shift+Z or Ctrl+Y redoes. Recover individual changes with Undo and Redo in the Your changes list. Multi-component gestures recover together; new changes clear redo. History survives a tab reload and resets when feedback is sent or the agent rewrites the diagram.

Architecture drawings are requests for your agent to apply to the diagram source. They preview immediately, stay visible over the page, and are included with your comments and edits when you click Send. They never autosave into the HTML. Each drawing carries its geometry, labels, and references to the elements underneath it, so the agent can update the real diagram using its existing styling. Add an explanation in the drawing's feedback card when a freehand sketch needs context. Unsent drawings can be restored or discarded when you reopen the review.

### Send once, then verify

- **Send every edit, comment, and drawing at once** instead of writing a long chat message.
- **Compare changes** — after Send, enable **Diff** in either Text or Architecture mode to view the original HTML and the agent's result side by side, with synchronized scrolling, shared zoom, and highlights for added, removed, and changed elements.
- **Check off each request** — mark every item Addressed or Needs changes. Exact text replacements can be suggested as Looks addressed; acknowledgement alone never marks a request complete. The latest ten review rounds and your confirmations survive reloads and server restarts.

Diff is available for HTML file reviews. HTML is snapshotted; external assets use their current versions.

I use Human Review to edit AI-generated plans, update landing pages, review localhost apps, and remove the extra copy AI likes to add to UX.

To review your own file from a checkout, run `node src/cli.js /path/to/your/diagram.html`.

## What’s inside

- [`cli.js`](src/cli.js) contains the `human-review`, `poll`, `status`, and `setup` commands.
- [`server.js`](src/server.js) runs the local review session.
- [`sdk.js`](src/sdk.js) handles editing, comments, highlights, and feedback.
- [`chrome-client.js`](src/chrome-client.js) contains the visual review interface.
- [`drawing-ui.js`](src/drawing-ui.js) provides the architecture drawing layer; [`drawing.js`](src/drawing.js) validates and renders its portable feedback; [`drawing-routing.js`](src/drawing-routing.js) computes straight, elbow, and curved connection routes.
- [`markdown.js`](src/markdown.js) renders Markdown files for review.
- [`SKILL.md`](src/SKILL.md) teaches Claude Code, Codex, and other agents how to use Human Review.

Everything runs on your computer. Human Review doesn’t require an account, cloud service, database, or API key.

## Want more great AI skills?

Check out [Behind the Craft](https://behindthecraft.com), my personal AI system with over a dozen other quality skills and courses.

Subscribe to my [YouTube channel](https://www.youtube.com/@PeterYangYT?sub_confirmation=1) and [newsletter](https://creatoreconomy.so) for practical AI tutorials and interviews.

## License

MIT
