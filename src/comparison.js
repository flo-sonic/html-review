/** Conservative comparison helpers: an ack is not proof of completion. */
export function comparisonRequests(page, note = '') {
  const requests = page.comments.map((c) => ({
    id: c.id, kind: c.kind, quote: c.quote || '', feedback: c.feedback || '',
    ...(c.anchor ? { anchor: c.anchor } : {}), ...(c.drawing ? { drawing: c.drawing } : {}), status: 'review',
  }));
  page.edits.forEach((edit, index) => requests.push({
    id: 'edit_' + index, kind: 'edit', quote: edit.before || edit.label || '', feedback: edit.after || edit.kind, edit, status: 'review',
  }));
  if (note) requests.push({ id: 'overall_note', kind: 'note', quote: 'Overall note', feedback: note, status: 'review' });
  return requests;
}

export function requestOutcome(request, before, after) {
  if (request.status === 'addressed') return { status: 'addressed', label: 'Addressed', detail: 'Confirmed by you' };
  if (request.status === 'changes') return { status: 'changes', label: 'Needs changes', detail: 'Marked by you' };
  // Suggest success only for a unique, exact text replacement; geometry and intent need judgment.
  const oldText = request.edit?.before || (request.drawing?.tool === 'text' ? request.drawing.start?.quote : '');
  const newText = request.edit?.after || (request.drawing?.tool === 'text' ? request.drawing.text : '');
  const count = (items, text) => items.filter((item) => item.text?.trim() === text?.trim()).length;
  if (oldText && newText && oldText !== newText && count(before, oldText) === 1 && count(after, oldText) === 0 && count(after, newText) === 1) {
    return { status: 'suggested', label: 'Looks addressed', detail: 'Exact replacement found; confirm the result' };
  }
  return { status: 'review', label: 'Needs review', detail: 'Check the result and confirm below' };
}

/** Compare rendered elements at a shared viewport; IDs and unique text survive reordering. */
export function diagramChanges(before, after) {
  const remaining = new Set(after), changes = { before: [], after: [] };
  const unique = (items, fn) => {
    const map = new Map();
    for (const item of items) { const key = fn(item); if (key) map.set(key, map.has(key) ? null : item); }
    return map;
  };
  const byId = unique(after, (e) => e.id);
  const byText = unique(after, (e) => e.text ? e.tag + ':' + e.text : '');
  const oldText = unique(before, (e) => e.text ? e.tag + ':' + e.text : '');
  const bySelector = new Map(after.map((e) => [e.selector, e]));
  for (const item of before) {
    const textKey = item.tag + ':' + item.text;
    const match = (item.id && byId.get(item.id)) ||
      (item.text && oldText.get(textKey) && byText.get(textKey)) || bySelector.get(item.selector);
    if (!match || !remaining.has(match) || item.tag !== match.tag) {
      changes.before.push({ selector: item.selector, kind: 'removed' }); continue;
    }
    remaining.delete(match);
    if (item.signature !== match.signature || ['x', 'y', 'width', 'height'].some((k) => Math.abs(item.bounds[k] - match.bounds[k]) > 1)) {
      changes.before.push({ selector: item.selector, kind: 'changed' });
      changes.after.push({ selector: match.selector, kind: 'changed' });
    }
  }
  for (const item of remaining) changes.after.push({ selector: item.selector, kind: 'added' });
  return changes;
}
