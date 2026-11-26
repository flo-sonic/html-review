import { diagramChanges, requestOutcome } from './comparison.js';
import { drawingDescription } from './drawing.js';

export function createComparisonView({ state, api, flushFrame, artifactOrigin, toast, repaint }) {
  const $ = (id) => document.getElementById(id);
  const frames = { before: $('comparisonBefore'), after: $('comparisonAfter') };
  let active = false, selected = '', pageKey = '', version = '', round = null, items = {}, focusId = '', viewportWidth = 1000;
  const send = (side, type, payload = {}) => frames[side].contentWindow?.postMessage({ type: 'eh:compare-' + type, roundId: selected, ...payload }, '*');
  const rounds = () => state.page?.comparisons || [];
  const refFor = (request, side) => {
    const d = request.drawing;
    if (d) {
      if (['box', 'arrow', 'pen'].includes(d.tool)) {
        const [a, b = a] = d.points;
        return { bounds: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) } };
      }
      const source = d.tool === 'connection' ? d.connection?.path : d.start;
      if (side === 'after' && ['box', 'duplicate', 'resize', 'move', 'text', 'arrow', 'pen'].includes(d.tool)) {
        const b = d.targetBounds || (d.tool === 'move' ? { ...d.start.bounds, ...d.points[1] } : null);
        if (b) return { bounds: b };
        if (d.tool === 'text') { const found = items.after?.find((i) => i.text === d.text); if (found) return found; }
      }
      if (source) return source;
      const [a, b = a] = d.points;
      return { bounds: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) } };
    }
    const text = side === 'after' && request.edit ? request.edit.after : request.quote;
    return items[side]?.find((i) => i.text === text) || (text && items[side]?.find((i) => i.text.includes(text))) || null;
  };
  function focus(request) {
    focusId = request.id;
    for (const side of ['before', 'after']) send(side, 'focus', { ref: refFor(request, side) });
    renderRequests();
  }
  function highlights() {
    if (!items.before || !items.after) return;
    const changes = diagramChanges(items.before, items.after);
    for (const side of ['before', 'after']) send(side, 'highlight', { marks: $('comparisonHighlights').checked ? changes[side] : [] });
  }
  function resize() {
    if (!active) return;
    const available = frames.before.closest('.comparison-viewport').clientWidth;
    const setting = $('comparisonZoom').value;
    const scale = setting === 'fit' ? Math.min(1, available / viewportWidth) : Number(setting);
    for (const frame of Object.values(frames)) {
      const height = frame.closest('.comparison-viewport').clientHeight;
      Object.assign(frame.parentElement.style, { width: viewportWidth * scale + 'px', height: height + 'px' });
      Object.assign(frame.style, { width: viewportWidth + 'px', height: height / scale + 'px', transform: 'scale(' + scale + ')' });
    }
  }
  function loadRound() {
    round = rounds().find((r) => r.id === selected);
    if (!round) return;
    version = state.key + ':' + selected + ':' + round.updatedAt;
    items = {}; focusId = '';
    for (const side of ['before', 'after']) {
      frames[side].src = artifactOrigin + '/artifact/' + state.artifactToken + '/' + state.key + '/__comparison/' + selected + '/' + side + '/index.html?v=' + round.updatedAt;
    }
    $('comparisonResultState').textContent = round.completedAt ? 'Acknowledged by agent' : round.changed ? 'Update in progress' : 'Waiting for update';
    resize(); renderRequests();
  }
  function renderRequests() {
    if (!round) return;
    // Metadata can refresh without reloading the frozen diagrams.
    round = rounds().find((r) => r.id === selected) || round;
    const requests = round.requests || [];
    $('comparisonProgress').textContent = requests.filter((r) => r.status === 'addressed').length + '/' + requests.length + ' confirmed';
    $('comparisonStatus').textContent = !round.completedAt && !round.changed ? 'Waiting for a source update. Requests stay available after acknowledgement.' : round.completedAt ? 'The agent acknowledged this round. Review the result to confirm each request.' : 'The source has changed. The agent has not acknowledged this round yet.';
    const list = $('comparisonRequestList'); list.replaceChildren();
    for (const request of requests) {
      const card = document.createElement('div'); card.className = 'comparison-request' + (request.id === focusId ? ' active' : '');
      const outcome = requestOutcome(request, items.before || [], items.after || []);
      const badge = document.createElement('span'); badge.className = 'comparison-outcome ' + outcome.status; badge.textContent = outcome.label; badge.title = outcome.detail;
      const locate = document.createElement('button'); locate.className = 'comparison-locate';
      locate.textContent = request.drawing ? drawingDescription(request.drawing) : request.kind === 'edit' ? request.edit.kind + ': ' + request.quote : request.quote || 'Request';
      locate.addEventListener('click', () => focus(request));
      const detail = document.createElement('p'); detail.textContent = request.feedback;
      detail.hidden = request.feedback === locate.textContent;
      const actions = document.createElement('div'); actions.className = 'comparison-actions';
      for (const [status, label] of [['addressed', 'Addressed'], ['changes', 'Needs changes'], ['review', 'Reset']]) {
        if (status === 'review' && request.status === 'review') continue;
        const button = document.createElement('button'); button.textContent = label; button.setAttribute('aria-pressed', String(request.status === status));
        button.addEventListener('click', async () => {
          button.disabled = true;
          try {
            const response = await api('/api/page/' + state.key + '/comparison', { method: 'POST', body: JSON.stringify({ roundId: selected, requestId: request.id, status }) });
            state.page = response.page; renderRequests();
          } catch (err) { button.disabled = false; toast(err.message); }
        });
        actions.append(button);
      }
      card.append(badge, locate, detail, actions); list.append(card);
    }
  }
  function close() {
    active = false;
    document.body.classList.remove('comparison-active');
    $('comparisonView').hidden = true; $('comparisonRequests').hidden = true;
    $('frame').hidden = false; $('comparisonToggle').setAttribute('aria-pressed', 'false');
    $('comparisonToggle').textContent = 'Diff · Compare original and result';
  }
  function render() {
    if (pageKey !== state.key) { close(); pageKey = state.key; selected = ''; }
    const supported = state.page?.kind !== 'url' && !state.page?.markdown;
    $('comparisonToggle').disabled = !supported || !rounds().length;
    $('comparisonToggle').title = !supported ? 'Diff is available for HTML files' : !rounds().length ? 'Send a review round to capture the original diagram' : 'Compare this review with the agent result';
    if (!active) return;
    const select = $('comparisonRound'); select.replaceChildren();
    rounds().forEach((r, index) => {
      const option = document.createElement('option'); option.value = r.id;
      option.textContent = 'Round ' + (index + 1) + ' · ' + new Date(r.createdAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
      select.append(option);
    });
    if (!rounds().some((r) => r.id === selected)) selected = rounds().at(-1)?.id || '';
    select.value = selected;
    round = rounds().find((r) => r.id === selected);
    if (round && version !== state.key + ':' + selected + ':' + round.updatedAt) loadRound();
    else renderRequests();
    $('comparisonResultState').textContent = round?.completedAt ? 'Acknowledged by agent' : round?.changed ? 'Update in progress' : 'Waiting for update';
  }
  $('comparisonToggle').addEventListener('click', async () => {
    if (active) { close(); repaint(); return; }
    try { await flushFrame(); } catch (err) { toast(err.message); return; }
    viewportWidth = Math.max(320, $('frame').clientWidth);
    active = true; document.body.classList.add('comparison-active');
    $('frame').hidden = true; $('comparisonView').hidden = false; $('comparisonRequests').hidden = false;
    $('comparisonToggle').setAttribute('aria-pressed', 'true'); $('comparisonToggle').textContent = 'Close diff · Return to editing';
    version = ''; repaint();
  });
  $('comparisonRound').addEventListener('change', () => { selected = $('comparisonRound').value; loadRound(); });
  $('comparisonHighlights').addEventListener('change', highlights);
  $('comparisonZoom').addEventListener('change', resize);
  for (const side of ['before', 'after']) {
    const viewport = frames[side].closest('.comparison-viewport');
    viewport.addEventListener('scroll', () => {
      if (!active || !$('comparisonSync').checked) return;
      const other = frames[side === 'before' ? 'after' : 'before'].closest('.comparison-viewport');
      if (other.scrollLeft !== viewport.scrollLeft) other.scrollLeft = viewport.scrollLeft;
    }, { passive: true });
  }
  new ResizeObserver(resize).observe($('comparisonView'));
  window.addEventListener('message', (event) => {
    if (!active || event.origin !== 'null') return;
    const side = Object.keys(frames).find((s) => event.source === frames[s].contentWindow);
    const m = event.data;
    if (!side || !m || m.roundId !== selected || m.side !== side) return;
    if (m.type === 'eh:compare-ready' && Array.isArray(m.items)) { items[side] = m.items.slice(0, 5000); highlights(); renderRequests(); }
    if (m.type === 'eh:compare-scroll' && $('comparisonSync').checked && Number.isFinite(m.x) && Number.isFinite(m.y)) send(side === 'before' ? 'after' : 'before', 'scroll', { x: m.x, y: m.y });
  });
  return { render, close };
}
