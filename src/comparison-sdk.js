/** Read-only snapshot viewer. No editing SDK, autosave, or server mutations. */
const params = new URL(import.meta.url).searchParams;
const roundId = params.get('round'), side = params.get('side');
const chromeOrigin = location.protocol + '//' + (location.hostname === '127.0.0.1' ? 'localhost' : '127.0.0.1') + ':' + location.port;
const post = (type, data = {}) => parent.postMessage({ type: 'eh:compare-' + type, roundId, side, ...data }, chromeOrigin);
const host = document.createElement('div');
host.setAttribute('data-eh-ui', '');
const shadow = host.attachShadow({ mode: 'open' });
shadow.innerHTML = '<style>:host{all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647}.mark{position:fixed;border:2px solid #d99a25;border-radius:3px;background:#d99a2515;box-sizing:border-box}.removed{border-color:#dc5248;background:#dc524815}.added{border-color:#2d9b64;background:#2d9b6415}.focus{border:3px solid #427be0;background:#427be015}</style><div id=marks></div>';
document.documentElement.append(host);
let marks = [], focus = null, scrollTarget = null;
const find = (selector) => { try { return selector ? document.querySelector(selector) : null; } catch { return null; } };
const selector = (el) => {
  if (el.id) return '#' + CSS.escape(el.id);
  const parts = [];
  for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
    if (node.id) { parts.unshift('#' + CSS.escape(node.id)); break; }
    const siblings = node.parentElement ? [...node.parentElement.children].filter((s) => s.localName === node.localName) : [node];
    parts.unshift(node.localName + ':nth-of-type(' + (siblings.indexOf(node) + 1) + ')');
  }
  return parts.join(' > ');
};
const bounds = (el) => {
  const r = el.getBoundingClientRect();
  return { x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height };
};
function descriptors() {
  const items = [];
  for (const el of document.body.querySelectorAll('*')) {
    if (el === host || el.closest('defs,script,style,template,[data-eh-ui]')) continue;
    const shape = /^(rect|line|path|polyline|polygon|circle|ellipse|text|image)$/.test(el.localName);
    const leaf = !el.children.length && el.localName !== 'tspan' && el.textContent.trim();
    const style = getComputedStyle(el);
    const box = bounds(el);
    if ((!shape && !leaf) || (!box.width && !box.height) || style.display === 'none' || style.visibility === 'hidden') continue;
    const text = shape && el.localName !== 'text' ? '' : el.textContent.trim().replace(/\s+/g, ' ');
    const attrs = [...el.attributes].filter((a) => !['id', 'class', 'style', 'contenteditable'].includes(a.name)).map((a) => [a.name, a.value]).sort();
    const signature = JSON.stringify([text, attrs, style.fill, style.stroke, style.strokeWidth, style.color, style.backgroundColor, style.border, style.font, style.opacity, style.markerStart, style.markerEnd]);
    items.push({ id: el.id, selector: selector(el), tag: el.localName, text, signature, bounds: box });
    if (items.length >= 5000) break;
  }
  return items;
}
function paint() {
  const container = shadow.getElementById('marks');
  container.replaceChildren();
  const draw = (box, kind) => {
    if (!box) return;
    const el = document.createElement('div');
    el.className = 'mark ' + kind;
    Object.assign(el.style, { left: box.x - scrollX - 3 + 'px', top: box.y - scrollY - 3 + 'px', width: Math.max(6, box.width + 6) + 'px', height: Math.max(6, box.height + 6) + 'px' });
    container.append(el);
  };
  for (const mark of marks) { const el = find(mark.selector); if (el) draw(bounds(el), mark.kind); }
  if (focus) draw((find(focus.selector) && bounds(find(focus.selector))) || focus.bounds, 'focus');
}
window.addEventListener('message', (event) => {
  if (event.source !== parent || event.origin !== chromeOrigin) return;
  const m = event.data;
  if (!m || m.roundId !== roundId) return;
  if (m.type === 'eh:compare-highlight') { marks = Array.isArray(m.marks) ? m.marks.slice(0, 5000) : []; paint(); }
  if (m.type === 'eh:compare-focus') {
    focus = m.ref || null;
    const box = focus && ((find(focus.selector) && bounds(find(focus.selector))) || focus.bounds);
    if (box) window.scrollTo({ left: Math.max(0, box.x - innerWidth / 2), top: Math.max(0, box.y - innerHeight / 3), behavior: 'instant' });
    paint();
  }
  if (m.type === 'eh:compare-scroll') {
    window.scrollTo({ left: m.x, top: m.y, behavior: 'instant' });
    scrollTarget = { x: scrollX, y: scrollY };
  }
  if (m.type === 'eh:compare-measure') measure();
});
let scheduled = false;
window.addEventListener('scroll', () => {
  if (scheduled) return;
  scheduled = true;
  requestAnimationFrame(() => {
    scheduled = false; paint();
    if (scrollTarget && Math.abs(scrollTarget.x - scrollX) < 1 && Math.abs(scrollTarget.y - scrollY) < 1) { scrollTarget = null; return; }
    scrollTarget = null;
    post('scroll', { x: scrollX, y: scrollY });
  });
}, { passive: true });
function readOnly() {
  for (const el of document.querySelectorAll('[contenteditable]')) el.removeAttribute('contenteditable');
  document.designMode = 'off';
}
for (const type of ['beforeinput', 'submit', 'drop']) document.addEventListener(type, (e) => { e.preventDefault(); e.stopImmediatePropagation(); }, true);
for (const type of ['click', 'dblclick']) document.addEventListener(type, (e) => { e.preventDefault(); e.stopImmediatePropagation(); }, true);
document.addEventListener('keydown', (e) => { e.stopImmediatePropagation(); if (e.target.closest('input,textarea,select')) e.preventDefault(); }, true);
const measure = () => { readOnly(); post('ready', { items: descriptors() }); paint(); };
let timer;
new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(measure, 150); }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
window.addEventListener('resize', () => { clearTimeout(timer); timer = setTimeout(measure, 150); });
window.addEventListener('load', measure);
document.fonts?.ready.then(measure);
measure();
