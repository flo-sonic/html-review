import { normalizeDrawing, drawingDescription } from './drawing.js';

// Keep request IDs stable when restoring sketches: connections reference them.
export function drawingSnapshot(comment) {
  if (!comment) return null;
  return {
    id: comment.id, kind: 'drawing', drawing: normalizeDrawing(comment.drawing),
    feedback: String(comment.feedback || drawingDescription(comment.drawing)),
    createdAt: Number.isFinite(comment.createdAt) ? comment.createdAt : Date.now(),
    ...(comment.clientId ? { clientId: comment.clientId } : {}),
  };
}

export function sameDrawingSnapshot(a, b) {
  if (!a || !b) return a === b;
  return a.id === b.id && a.feedback === b.feedback &&
    JSON.stringify(normalizeDrawing(a.drawing)) === JSON.stringify(normalizeDrawing(b.drawing));
}

export function drawingHistoryShortcut(event) {
  if (!(event.metaKey || event.ctrlKey) || event.altKey || event.isComposing || event.keyCode === 229) return null;
  const key = event.key.toLowerCase();
  if (key === 'z') return event.shiftKey ? 'redo' : 'undo';
  if (key === 'y' && event.ctrlKey && !event.shiftKey) return 'redo';
  return null;
}

export function isHistoryInput(event) {
  return (event.composedPath?.() || [event.target]).some(el =>
    el?.matches?.('input, textarea, select') || el?.isContentEditable ||
    (el?.hasAttribute?.('contenteditable') && el.getAttribute('contenteditable') !== 'false'));
}

/** Per-page, bounded request history; only unsent requests are recoverable. */
export class DrawingHistory {
  constructor(storage = null, limit = 50) {
    this.storage = storage;
    this.limit = limit;
    this.pages = new Map();
  }
  storageKey(key) { return `human-review:drawing-history:${key}`; }
  save(key) {
    try { this.storage?.setItem(this.storageKey(key), JSON.stringify(this.pages.get(key))); } catch {}
  }
  open(key, comments) {
    if (!this.pages.has(key)) {
      let entries = null;
      try {
        const saved = JSON.parse(this.storage?.getItem(this.storageKey(key)) || 'null');
        if (Array.isArray(saved)) entries = saved.slice(-this.limit).map(entry => ({
          id: String(entry.id), group: entry.group, undone: !!entry.undone, undoneAt: Number(entry.undoneAt) || 0,
          changes: entry.changes.slice(0, 100).map(change => ({
            id: String(change.id), before: drawingSnapshot(change.before), after: drawingSnapshot(change.after),
          })),
        }));
      } catch {}
      this.pages.set(key, entries || []);
      if (!entries) for (const comment of comments.filter(c => c.kind === 'drawing' && !c.sent)) {
        this.record(key, null, comment, comment.id);
      }
    }
    this.reconcile(key, comments);
    return this.pages.get(key);
  }
  reconcile(key, comments) {
    const entries = this.pages.get(key) || [], expected = new Map();
    for (const entry of entries) for (const change of entry.changes) {
      if (!expected.has(change.id)) expected.set(change.id, change.before);
      if (!entry.undone) expected.set(change.id, change.after);
    }
    const current = new Map(comments.filter(c => c.kind === 'drawing').map(c => [c.id, c]));
    const invalid = new Set([...expected].filter(([id, snapshot]) =>
      current.get(id)?.sent || !sameDrawingSnapshot(snapshot, current.get(id) || null)).map(([id]) => id));
    if (invalid.size) {
      this.pages.set(key, entries.filter(entry => !entry.changes.some(change => invalid.has(change.id))));
      this.save(key);
    }
  }
  record(key, before, after, group) {
    before = drawingSnapshot(before); after = drawingSnapshot(after);
    if (sameDrawingSnapshot(before, after)) return;
    const entries = (this.pages.get(key) || []).filter(entry => !entry.undone);
    let entry = group && entries.at(-1)?.group === group ? entries.at(-1) : null;
    if (!entry) {
      entry = { id: group || (after || before).id + ':' + Date.now(), group, undone: false, changes: [] };
      entries.push(entry);
    }
    const id = (after || before).id, existing = entry.changes.find(change => change.id === id);
    if (existing) existing.after = after;
    else entry.changes.push({ id, before, after });
    this.pages.set(key, entries.slice(-this.limit)); this.save(key);
  }
  can(key, entry, direction) {
    if (entry.undone !== (direction === 'redo')) return false;
    const entries = this.pages.get(key) || [], index = entries.indexOf(entry);
    const other = direction === 'undo' ? entries.slice(index + 1).filter(e => !e.undone)
      : entries.slice(0, index).filter(e => e.undone);
    return !other.some(e => e.changes.some(change => entry.changes.some(c => c.id === change.id)));
  }
  find(key, direction, id) {
    const entries = (this.pages.get(key) || []).filter(e => this.can(key, e, direction));
    if (id) return entries.find(e => e.id === id);
    return direction === 'undo' ? entries.at(-1) : entries.sort((a, b) => b.undoneAt - a.undoneAt)[0];
  }
  changes(entry, direction) {
    return entry.changes.map(change => ({ id: change.id,
      expected: direction === 'undo' ? change.after : change.before,
      restore: direction === 'undo' ? change.before : change.after,
    }));
  }
  applied(key, entry, direction) {
    entry.undone = direction === 'undo';
    entry.undoneAt = entry.undone ? Math.max(Date.now(), ...this.pages.get(key).map(e => (e.undoneAt || 0) + 1)) : 0;
    this.save(key);
  }
  clear(key) { this.pages.set(key, []); this.save(key); }
  clearAll() { for (const key of this.pages.keys()) this.clear(key); }
}
