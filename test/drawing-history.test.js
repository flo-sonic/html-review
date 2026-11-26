import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DrawingHistory, drawingSnapshot, drawingHistoryShortcut, sameDrawingSnapshot } from '../src/drawing-history.js';

const ref = { selector: '#box', quote: 'API', bounds: { x: 10, y: 20, width: 80, height: 60 } };
const drawing = (x = 100, tool = 'move') => ({ tool, points: tool === 'text' ? [{ x: 10, y: 20 }] : [{ x: 10, y: 20 }, { x, y: 80 }],
  start: ref, members: [ref], color: '#e34b39', width: 3, text: '', viewport: { width: 800, height: 600 } });
const comment = (id = 'c_000000000001', x = 100, tool = 'move') => drawingSnapshot({ id, drawing: drawing(x, tool), createdAt: 1 });
const storage = () => { const data = new Map(); return { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value) }; };

test('history recovers prior moves, deletion and labels rather than dropping the entire request', () => {
  const history = new DrawingHistory(); history.open('page', []);
  const moved = comment(), movedAgain = comment(moved.id, 200), deleted = comment(moved.id, 200, 'delete');
  history.record('page', null, moved, 'move-one');
  history.record('page', moved, movedAgain, 'move-two');
  history.record('page', movedAgain, deleted, 'delete');
  let entry = history.find('page', 'undo');
  assert.equal(entry.id, 'delete');
  assert.equal(history.changes(entry, 'undo')[0].restore.drawing.tool, 'move');
  history.applied('page', entry, 'undo');
  entry = history.find('page', 'undo');
  assert.equal(entry.id, 'move-two');
  assert.equal(history.changes(entry, 'undo')[0].restore.drawing.points[1].x, 100);
  history.applied('page', entry, 'undo');
  assert.equal(history.find('page', 'redo').id, 'move-two');
  history.applied('page', entry, 'redo');
  assert.equal(history.find('page', 'redo').id, 'delete');
  const label = comment('c_000000000002', 0, 'text'); label.drawing.text = 'Gateway';
  const revised = structuredClone(label); revised.drawing.text = 'API gateway';
  history.record('page', null, label, 'label-one');
  history.record('page', label, revised, 'label-two');
  assert.equal(history.changes(history.find('page', 'undo'), 'undo')[0].restore.drawing.text, 'Gateway');
});

test('grouped changes undo together; per-row recovery respects later revisions of that component', () => {
  const history = new DrawingHistory(); history.open('page', []);
  const a = comment(), b = comment('c_000000000002');
  history.record('page', null, a, 'group'); history.record('page', null, b, 'group');
  const group = history.find('page', 'undo'); assert.equal(group.changes.length, 2);
  history.record('page', a, comment(a.id, 150), 'later');
  assert.equal(history.can('page', group, 'undo'), false);
  const later = history.find('page', 'undo'); history.applied('page', later, 'undo');
  assert.equal(history.can('page', group, 'undo'), true);
  history.applied('page', group, 'undo');
  assert.equal(history.find('page', 'redo').id, 'group');
  assert.equal(history.changes(group, 'redo')[0].restore.id, a.id);
});

test('new edits clear redo; history survives reload and stays isolated by page', () => {
  const saved = storage(), history = new DrawingHistory(saved); history.open('a', []);
  const a = comment(); history.record('a', null, a, 'first');
  history.applied('a', history.find('a', 'undo'), 'undo');
  const reloaded = new DrawingHistory(saved); reloaded.open('a', []);
  assert.equal(reloaded.find('a', 'redo').id, 'first');
  reloaded.open('b', []); assert.equal(reloaded.find('b', 'redo'), undefined);
  const b = comment('c_000000000002'); reloaded.record('a', null, b, 'branch');
  assert.equal(reloaded.find('a', 'redo'), undefined);
  reloaded.open('a', [{ ...b, sent: true }]);
  assert.equal(reloaded.find('a', 'undo'), undefined);
});

test('reload detects an external revision and bounds history without breaking storage failures', () => {
  const history = new DrawingHistory({ setItem() { throw new Error('quota'); } }, 2); history.open('a', []);
  const a = comment(); history.record('a', null, a, 'one');
  const b = comment(a.id, 150); history.record('a', a, b, 'two');
  const c = comment(a.id, 200); history.record('a', b, c, 'three');
  assert.equal(history.open('a', [c]).length, 2);
  assert.equal(history.open('a', [comment(a.id, 300)]).length, 0);
});

test('standard history commands distinguish undo and redo without intercepting composition', () => {
  assert.equal(drawingHistoryShortcut({ key: 'z', metaKey: true }), 'undo');
  assert.equal(drawingHistoryShortcut({ key: 'Z', metaKey: true, shiftKey: true }), 'redo');
  assert.equal(drawingHistoryShortcut({ key: 'z', ctrlKey: true, shiftKey: true }), 'redo');
  assert.equal(drawingHistoryShortcut({ key: 'y', ctrlKey: true }), 'redo');
  assert.equal(drawingHistoryShortcut({ key: 'z', ctrlKey: true, altKey: true }), null);
  assert.equal(drawingHistoryShortcut({ key: 'z', metaKey: true, isComposing: true }), null);
});

test('server history restores stable request IDs, persists recovery and refuses sent or stale changes', async t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'human-review-history-'));
  process.env.HUMAN_REVIEW_STATE_DIR = path.join(tmp, 'state');
  const { start } = await import('../src/server.js');
  let server = await start();
  t.after(() => { server.dispose(); fs.rmSync(tmp, { recursive: true, force: true }); });
  const file = path.join(tmp, 'diagram.html'); fs.writeFileSync(file, '<svg><rect id="box"/><text>API</text></svg>');
  async function request(route, body, method = 'POST') {
    const res = await fetch('http://127.0.0.1:' + server.port + route, { method,
      headers: { 'content-type': 'application/json', 'x-human-review-token': server.token },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const raw = await res.text();
    assert.match(res.headers.get('content-type') || '', /application\/json/, route + ' returned ' + res.status + ': ' + raw);
    return { status: res.status, ...JSON.parse(raw) };
  }
  let session = await request('/api/session', { file });
  const base = '/api/page/' + session.key;
  const added = await request(base + '/comment', { kind: 'drawing', drawing: drawing() });
  const first = drawingSnapshot(added.comment);
  const patched = await request(base + '/comment/' + first.id, { drawing: drawing(200) }, 'PATCH');
  const second = drawingSnapshot(patched.page.comments[0]);
  const undo = { changes: [{ id: first.id, expected: second, restore: first }] };
  let result = await request(base + '/drawing-history', undo);
  assert.equal(result.status, 200); assert.ok(sameDrawingSnapshot(result.page.comments[0], first));
  assert.equal((await request(base + '/drawing-history', undo)).status, 200, 'lost response retry is idempotent');
  result = await request(base + '/drawing-history', { changes: [{ id: first.id, expected: first, restore: second }] });
  assert.equal(result.status, 200);
  const remove = { changes: [{ id: first.id, expected: second, restore: null }] };
  assert.equal((await request(base + '/drawing-history', remove)).page.comments.length, 0);
  server.dispose(); server = await start();
  session = await request('/api/session', { file });
  result = await request(base + '/drawing-history', { changes: [{ id: first.id, expected: null, restore: second }] });
  assert.equal(result.status, 200); assert.equal(result.page.comments[0].id, first.id);
  assert.equal(fs.readFileSync(file, 'utf8'), '<svg><rect id="box"/><text>API</text></svg>');
  const third = await request(base + '/comment/' + first.id, { drawing: drawing(300) }, 'PATCH');
  assert.equal((await request(base + '/drawing-history', undo)).status, 409);
  assert.equal(third.page.comments[0].drawing.points[1].x, 300);
  const unknown = comment('c_000000000099');
  result = await request(base + '/drawing-history', { changes: [
    { id: first.id, expected: drawingSnapshot(third.page.comments[0]), restore: null },
    { id: unknown.id, expected: unknown, restore: null },
  ] });
  assert.equal(result.status, 409, 'a grouped failure changes nothing');
  const current = await request(base + '?session=' + session.sessionId, undefined, 'GET'); assert.equal(current.comments.length, 1);
  const unsafe = structuredClone(second); unsafe.drawing.color = 'red" onload="alert(1)';
  assert.equal((await request(base + '/drawing-history', { changes: [{ id: first.id, expected: null, restore: unsafe }] })).status, 400);
  await request(base + '/send', { sessionId: session.sessionId });
  assert.equal((await request(base + '/drawing-history', { changes: [{ id: first.id, expected: drawingSnapshot(current.comments[0]), restore: null }] })).status, 409);
  const sketch = await request(base + '/comment', { kind: 'drawing', drawing: { ...drawing(), tool: 'box', start: null, text: 'Cache' } });
  const box = drawingSnapshot(sketch.comment);
  const linked = await request(base + '/comment', { kind: 'drawing', drawing: { ...drawing(), tool: 'arrow',
    start: { drawingId: box.id, selector: '', quote: 'Cache', bounds: ref.bounds }, text: 'reads',
  } });
  await request(base + '/drawing-history', { changes: [{ id: box.id, expected: box, restore: null }] });
  const recovered = await request(base + '/drawing-history', { changes: [{ id: box.id, expected: null, restore: box }] });
  assert.equal(recovered.page.comments.find(c => c.id === box.id).drawing.text, 'Cache');
  assert.equal(recovered.page.comments.find(c => c.id === linked.comment.id).drawing.start.drawingId, box.id,
    'restoring a sketch preserves the arrow endpoint reference');
});
