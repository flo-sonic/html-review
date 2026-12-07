/** Bounded, deterministic orthogonal routing in document CSS pixels. */
export const ROUTING_STYLES = ['straight', 'elbow', 'curved'];
const same = (a, b) => Math.abs(a.x - b.x) < .01 && Math.abs(a.y - b.y) < .01;
const inside = (p, r) => p.x > r.x + .01 && p.x < r.x + r.width - .01 && p.y > r.y + .01 && p.y < r.y + r.height - .01;
export function segmentBlocked(a, b, rects) {
  return rects.some(r => {
    if (inside(a, r) || inside(b, r)) return true;
    if (Math.abs(a.x - b.x) < .01) return a.x > r.x + .01 && a.x < r.x + r.width - .01 && Math.max(a.y, b.y) > r.y + .01 && Math.min(a.y, b.y) < r.y + r.height - .01;
    if (Math.abs(a.y - b.y) < .01) return a.y > r.y + .01 && a.y < r.y + r.height - .01 && Math.max(a.x, b.x) > r.x + .01 && Math.min(a.x, b.x) < r.x + r.width - .01;
    // Liang-Barsky clipping against the open interior also covers straight routes.
    let low = 0, high = 1;
    for (const axis of ['x', 'y']) {
      const size = axis === 'x' ? 'width' : 'height', delta = b[axis] - a[axis];
      if (!delta) { if (a[axis] <= r[axis] || a[axis] >= r[axis] + r[size]) return false; continue; }
      const t = [(r[axis] + .01 - a[axis]) / delta, (r[axis] + r[size] - .01 - a[axis]) / delta].sort((x, y) => x - y);
      low = Math.max(low, t[0]); high = Math.min(high, t[1]);
      if (low >= high) return false;
    }
    return low < high;
  });
}
function simplify(points) {
  const result = [];
  for (const p of points) {
    if (result.length && same(result.at(-1), p)) continue;
    while (result.length > 1) {
      const a = result.at(-2), b = result.at(-1);
      if (Math.abs((b.x - a.x) * (p.y - b.y) - (b.y - a.y) * (p.x - b.x)) > .01) break;
      result.pop();
    }
    result.push(p);
  }
  return result;
}
function orthogonal(a, b, rects) {
  const mid = (a.x + b.x) / 2;
  const direct = simplify([a, { x: mid, y: a.y }, { x: mid, y: b.y }, b]);
  if (!direct.slice(1).some((p, i) => segmentBlocked(direct[i], p, rects))) return direct;
  // A visibility grid around box edges. A* explores only the relevant corridors.
  const xs = [...new Set([a.x, b.x, ...rects.flatMap(r => [r.x, r.x + r.width])])].sort((x, y) => x - y);
  const ys = [...new Set([a.y, b.y, ...rects.flatMap(r => [r.y, r.y + r.height])])].sort((x, y) => x - y);
  const key = (x, y) => y * xs.length + x, point = id => ({ x: xs[id % xs.length], y: ys[Math.floor(id / xs.length)] });
  const start = key(xs.indexOf(a.x), ys.indexOf(a.y)), end = key(xs.indexOf(b.x), ys.indexOf(b.y));
  const distances = new Map([[start, 0]]), previous = new Map(), heap = [];
  const push = item => { let i = heap.length; heap.push(item); while (i) { const parent = (i - 1) >> 1; if (heap[parent].score <= item.score) break; heap[i] = heap[parent]; i = parent; } heap[i] = item; };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { let i = 0; while (i * 2 + 1 < heap.length) { let child = i * 2 + 1; if (child + 1 < heap.length && heap[child + 1].score < heap[child].score) child++; if (heap[child].score >= last.score) break; heap[i] = heap[child]; i = child; } heap[i] = last; } return top; };
  push({ id: start, cost: 0, score: 0 });
  while (heap.length) {
    const node = pop(); if (node.cost !== distances.get(node.id)) continue;
    if (node.id === end) { const route = []; for (let id = end; id !== undefined; id = previous.get(id)) route.unshift(point(id)); return simplify(route); }
    const x = node.id % xs.length, y = Math.floor(node.id / xs.length), p = point(node.id);
    for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
      if (nx < 0 || ny < 0 || nx >= xs.length || ny >= ys.length) continue;
      const id = key(nx, ny), q = point(id); if (segmentBlocked(p, q, rects)) continue;
      const cost = node.cost + Math.abs(p.x - q.x) + Math.abs(p.y - q.y);
      if (cost >= (distances.get(id) ?? Infinity)) continue;
      distances.set(id, cost); previous.set(id, node.id);
      push({ id, cost, score: cost + Math.abs(q.x - b.x) + Math.abs(q.y - b.y) });
    }
  }
  return direct;
}
export function connectionRoute(from, to, routing = 'straight', waypoints = [], obstacles = []) {
  const rects = obstacles.slice(0, 80).filter(r => r.width > 0 && r.height > 0 && !inside(from, r) && !inside(to, r)).map(r => ({ x: r.x - 12, y: r.y - 12, width: r.width + 24, height: r.height + 24 }));
  if (routing === 'straight' && !waypoints.length && !rects.length) return [from, to];
  if (routing === 'curved' && !waypoints.length && !rects.length) {
    const offset = Math.min(48, Math.hypot(to.x-from.x,to.y-from.y)/4);
    if (Math.abs(from.y-to.y)<.01 && Math.abs(from.x-to.x)>.01) return [from,{x:from.x,y:from.y-offset},{x:to.x,y:to.y-offset},to];
    if (Math.abs(from.x-to.x)<.01 && Math.abs(from.y-to.y)>.01) return [from,{x:from.x+offset,y:from.y},{x:to.x+offset,y:to.y},to];
  }
  const targets = [from, ...waypoints, to], result = [];
  for (let i = 1; i < targets.length; i++) result.push(...orthogonal(targets[i - 1], targets[i], rects).slice(i === 1 ? 0 : 1));
  if (!waypoints.length) return simplify(result);
  return result;
}
export function routePath(points, routing) {
  if (!points.length) return '';
  let path = 'M' + points[0].x + ',' + points[0].y;
  for (let i = 1; i < points.length; i++) {
    const p = points[i], next = points[i + 1], before = points[i - 1];
    if (routing !== 'curved' || !next) { path += ' L' + p.x + ',' + p.y; continue; }
    const incoming = Math.hypot(p.x - before.x, p.y - before.y), outgoing = Math.hypot(next.x - p.x, next.y - p.y), radius = Math.min(24, incoming / 2, outgoing / 2);
    if (!incoming || !outgoing) continue;
    const a = { x: p.x + (before.x - p.x) * radius / incoming, y: p.y + (before.y - p.y) * radius / incoming };
    const b = { x: p.x + (next.x - p.x) * radius / outgoing, y: p.y + (next.y - p.y) * radius / outgoing };
    path += ' L' + a.x + ',' + a.y + ' Q' + p.x + ',' + p.y + ' ' + b.x + ',' + b.y;
  }
  return path;
}
export function routeMiddle(points) {
  const lengths = points.slice(1).map((p, i) => Math.hypot(p.x - points[i].x, p.y - points[i].y));
  let left = lengths.reduce((a, b) => a + b, 0) / 2;
  for (let i = 0; i < lengths.length; i++) { if (left <= lengths[i]) { const t = lengths[i] ? left / lengths[i] : 0; return { x: points[i].x + (points[i + 1].x - points[i].x) * t, y: points[i].y + (points[i + 1].y - points[i].y) * t }; } left -= lengths[i]; }
  return points[0];
}
