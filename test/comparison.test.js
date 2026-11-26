import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { comparisonRequests, requestOutcome, diagramChanges } from '../src/comparison.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'human-review-comparison-'));
process.env.HUMAN_REVIEW_STATE_DIR = path.join(tmp, 'state');
const { Store } = await import('../src/state.js');
const { start } = await import('../src/server.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const source = (text) => '<!doctype html><html><head></head><body><svg><rect id="box" x="10" y="20" width="100" height="50"/><text id="label">' + text + '</text></svg></body></html>';

test('exact text replacements are suggestions; acknowledgements and geometry never imply success', () => {
  const request = { kind: 'edit', edit: { before: 'Alpha', after: 'Beta' }, status: 'review' };
  assert.equal(requestOutcome(request, [{ text: 'Alpha' }], [{ text: 'Beta' }]).status, 'suggested');
  assert.equal(requestOutcome(request, [{ text: 'Alpha' }, { text: 'Alpha' }], [{ text: 'Beta' }]).status, 'review');
  assert.equal(requestOutcome(request, [{ text: 'Alpha' }], [{ text: 'Alpha' }, { text: 'Beta' }]).status, 'review');
  assert.equal(requestOutcome({ drawing: { tool: 'move' }, status: 'review' }, [], []).status, 'review');
  assert.equal(requestOutcome({ ...request, status: 'changes' }, [], []).status, 'changes');
  assert.equal(requestOutcome({ ...request, status: 'addressed' }, [], []).status, 'addressed');
  const requests = comparisonRequests({ comments: [{ id: 'c1', kind: 'drawing', drawing: { tool: 'move' } }], edits: [request.edit] }, 'Keep styling');
  assert.equal(requests.length, 3);
  assert.equal(requests[0].drawing.tool, 'move');
});

test('rendered diff distinguishes additions, removals, movement and styling', () => {
  const item = (id, x = 0, signature = 'same', text = '') => ({ id, tag: 'text', selector: '#' + id, text, signature, bounds: { x, y: 0, width: 30, height: 20 } });
  const changes = diagramChanges([item('move'), item('delete'), item('style'), item('stable')], [item('stable'), item('move', 20), item('add'), item('style', 0, 'new')]);
  assert.deepEqual(changes.before.map((i) => [i.selector, i.kind]), [['#move', 'changed'], ['#delete', 'removed'], ['#style', 'changed']]);
  assert.deepEqual(changes.after.map((i) => [i.selector, i.kind]), [['#move', 'changed'], ['#style', 'changed'], ['#add', 'added']]);
});

test('snapshots and outcomes persist independently of pristine and acknowledgement, with bounded history', () => {
  const file = path.join(tmp, 'store.html'); fs.writeFileSync(file, source('Alpha'));
  const store = new Store(), { key } = store.openPage(file, source('Alpha'));
  const sent = { comments: [{ id: 'c1', feedback: 'Rename', quote: 'Alpha', kind: 'selection' }], edits: [] };
  const id = store.startComparison(key, sent, source('Alpha'), source('Alpha'));
  store.captureComparisonResult(key, source('Beta'));
  store.setPristine(key, source('Beta')); store.clearSent(key, ['c1'], Date.now());
  store.captureComparisonResult(key, source('Beta'), { roundId: id, complete: true });
  assert.ok(store.setComparisonOutcome(key, id, 'c1', 'addressed'));
  const restored = new Store();
  assert.equal(restored.comparisonSource(key, id, 'before'), source('Alpha'));
  assert.equal(restored.comparisonSource(key, id, 'after'), source('Beta'));
  assert.equal(restored.page(key).comparisons[0].requests[0].status, 'addressed');
  restored.captureComparisonResult(key, source('Gamma'));
  assert.equal(restored.comparisonSource(key, id, 'after'), source('Beta'), 'completed rounds are frozen');
  assert.equal(restored.comparisonSource(key, '../../outside', 'before'), null);
  assert.equal(restored.comparisonSource(key, id, 'other'), null);
  assert.equal(restored.setComparisonOutcome(key, id, 'c1', 'invalid'), false);
  assert.doesNotMatch(fs.readFileSync(path.join(tmp, 'state', 'state.json'), 'utf8'), /<!doctype/);
  for (let i = 0; i < 12; i++) {
    const next = restored.startComparison(key, sent, source('Beta'), source('Gamma'));
    restored.captureComparisonResult(key, source('Gamma'), { roundId: next, complete: true });
  }
  assert.equal(restored.page(key).comparisons.length, 10);
  assert.equal(fs.readdirSync(path.join(tmp, 'state', 'comparisons', key)).length, 20);
  fs.unlinkSync(file); const pruned = new Store();
  assert.equal(pruned.page(key), null);
  assert.equal(fs.existsSync(path.join(tmp, 'state', 'comparisons', key)), false);
});

async function harness(t, name) {
  const file = path.join(tmp, name); fs.writeFileSync(file, source('Alpha'));
  let server = await start(0);
  t.after(() => server.dispose());
  const api = async (route, body, method = body ? 'POST' : 'GET') => {
    const res = await fetch('http://127.0.0.1:' + server.port + route, { method, headers: { 'x-human-review-token': server.token, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    assert.equal(res.status, 200, await res.clone().text()); return res.json();
  };
  let opened = await api('/api/session', { file });
  const page = () => api('/api/page/' + opened.key);
  const comment = (feedback) => api('/api/page/' + opened.key + '/comment', { kind: 'selection', quote: 'Alpha', feedback });
  const send = (note = '') => api('/api/page/' + opened.key + '/send', { sessionId: opened.sessionId, note });
  const poll = () => api('/api/poll?target=' + encodeURIComponent(file));
  const ack = async () => {
    try {
      const res = await fetch('http://127.0.0.1:' + server.port + '/api/poll?target=' + encodeURIComponent(file) + '&ack=1', { headers: { 'x-human-review-token': server.token }, signal: AbortSignal.timeout(150) });
      return await res.json();
    } catch (err) { if (err.name !== 'TimeoutError') throw err; return null; }
  };
  const artifact = async (id, side, token = opened.artifactToken) => {
    const res = await fetch('http://127.0.0.1:' + server.port + '/artifact/' + token + '/' + opened.key + '/__comparison/' + id + '/' + side + '/index.html');
    return { status: res.status, html: await res.text() };
  };
  const restart = async () => { await server.dispose(); server = await start(0); opened = await api('/api/session', { file }); };
  return { file, api, page, comment, send, poll, ack, artifact, restart };
}

test('Send, rewrite, immediate ack and restart keep both versions and request outcomes', async (t) => {
  const h = await harness(t, 'lifecycle.html');
  await h.comment('Rename Alpha to Beta'); await h.send('Preserve style'); await h.poll();
  let p = await h.page(), id = p.comparisons[0].id;
  assert.equal(p.comparisons[0].requests.length, 2);
  fs.writeFileSync(h.file, source('Beta')); await h.ack();
  p = await h.page(); assert.equal(p.comments.length, 0); assert.ok(p.comparisons[0].completedAt);
  const before = await h.artifact(id, 'before'), after = await h.artifact(id, 'after');
  assert.match(before.html, /Alpha/); assert.match(after.html, /Beta/);
  assert.match(before.html, /comparison-sdk[.]js/); assert.doesNotMatch(before.html, /src="\/sdk[.]js/);
  assert.match(before.html, /<base data-eh-sdk href="http:\/\/127[.]0[.]0[.]1:/);
  assert.equal((await h.artifact(id, 'before', 'wrong')).status, 404);
  assert.equal((await h.artifact('not-a-round', 'before')).status, 404);
  await h.api('/api/page/' + p.key + '/comparison', { roundId: id, requestId: p.comparisons[0].requests[0].id, status: 'addressed' });
  await h.restart(); p = await h.page();
  assert.equal(p.comparisons[0].requests[0].status, 'addressed');
  await h.comment('Second round'); await h.send(); await h.poll();
  fs.writeFileSync(h.file, source('Gamma')); await h.ack();
  assert.match((await h.artifact(id, 'after')).html, /Beta/);
  const next = (await h.page()).comparisons[1].id;
  assert.match((await h.artifact(next, 'before')).html, /Beta/);
  assert.match((await h.artifact(next, 'after')).html, /Gamma/);
});

test('undelivered sends replace their round; queued rounds survive acknowledgement of in-flight feedback', async (t) => {
  const h = await harness(t, 'queued.html');
  await h.comment('First'); await h.send(); const original = (await h.page()).comparisons[0].id;
  await h.comment('More first-round feedback'); await h.send();
  assert.equal((await h.page()).comparisons.length, 1);
  assert.equal((await h.page()).comparisons[0].requests.length, 2);
  await h.poll();
  await h.comment('Queued request'); await h.send();
  let p = await h.page(); assert.equal(p.comparisons.length, 2); const queued = p.comparisons[1].id;
  fs.writeFileSync(h.file, source('Beta')); const delivered = await h.ack();
  assert.equal(delivered.pages[0].comments.length, 1);
  p = await h.page(); assert.ok(p.comparisons[0].completedAt); assert.equal(p.comparisons[1].completedAt, undefined);
  assert.equal(p.comments.length, 1);
  fs.writeFileSync(h.file, source('Gamma')); await h.ack();
  assert.match((await h.artifact(original, 'after')).html, /Beta/);
  assert.match((await h.artifact(queued, 'after')).html, /Gamma/);
  assert.equal((await h.page()).comments.length, 0);
});

test('watcher captures pending updates and note-only rounds are acknowledged', async (t) => {
  const h = await harness(t, 'pending.html'); await h.send('Update diagram');
  const id = (await h.page()).comparisons[0].id;
  await h.poll(); fs.writeFileSync(h.file, source('Beta'));
  for (let i = 0; i < 30 && !(await h.page()).comparisons[0].changed; i++) await sleep(50);
  const p = await h.page(); assert.equal(p.comparisons[0].changed, true); assert.equal(p.comparisons[0].completedAt, undefined);
  assert.match((await h.artifact(id, 'after')).html, /Beta/);
  await h.ack(); assert.ok((await h.page()).comparisons[0].completedAt);
});

test('rewording queued feedback updates its checklist; delivered requests retain what the agent received', async (t) => {
  const h = await harness(t, 'reword.html');
  const created = await h.comment('First wording'); await h.send();
  let p = await h.page(); const id = created.comment.id;
  await h.api('/api/page/' + p.key + '/comment/' + id, { feedback: 'Updated wording' }, 'PATCH');
  p = await h.page(); assert.equal(p.comparisons[0].requests[0].feedback, 'Updated wording');
  const batch = await h.poll(); assert.equal(batch.pages[0].comments[0].feedback, 'Updated wording');
  await h.api('/api/page/' + p.key + '/comment/' + id, { feedback: 'Next round wording' }, 'PATCH');
  p = await h.page(); assert.equal(p.comparisons[0].requests[0].feedback, 'Updated wording');
  fs.writeFileSync(h.file, source('Beta')); await h.ack();
  p = await h.page(); assert.equal(p.comments.length, 1, 'reworded, unsent feedback survives');
  await h.send();
  p = await h.page(); assert.equal(p.comparisons[1].requests[0].feedback, 'Next round wording');
  assert.match((await h.artifact(p.comparisons[1].id, 'before')).html, /Beta/, 'new round uses acknowledged baseline before watcher');
});

test('unique labels survive selector reordering and repeated labels stay conservative', () => {
  const item = (selector, text, x = 0) => ({ selector, text, tag: 'text', signature: text, bounds: { x, y: 0, width: 20, height: 10 } });
  const old = [item('text:nth-of-type(1)', 'A'), item('text:nth-of-type(2)', 'B')];
  const reordered = [item('text:nth-of-type(1)', 'B'), item('text:nth-of-type(2)', 'A')];
  assert.deepEqual(diagramChanges(old, reordered), { before: [], after: [] });
});
