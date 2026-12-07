/** Layout geometry uses document CSS pixels, including scrolled diagrams. */
export function operationBounds(d) {
  if (d.targetBounds) return { ...d.targetBounds };
  return { ...d.start.bounds, ...(d.tool === "delete" ? {} : d.points[1]) };
}

export function unionBounds(rects) {
  if (!rects.length) return null;
  const x = Math.min(...rects.map(r => r.x)), y = Math.min(...rects.map(r => r.y));
  return { x, y, width: Math.max(...rects.map(r => r.x + r.width)) - x,
    height: Math.max(...rects.map(r => r.y + r.height)) - y };
}

export function alignBounds(rects, alignment) {
  const all = unionBounds(rects);
  return rects.map(r => ({ ...r,
    ...(alignment === "left" ? { x: all.x } : alignment === "center" ? { x: all.x + (all.width - r.width) / 2 } : alignment === "right" ? { x: all.x + all.width - r.width } : {}),
    ...(alignment === "top" ? { y: all.y } : alignment === "middle" ? { y: all.y + (all.height - r.height) / 2 } : alignment === "bottom" ? { y: all.y + all.height - r.height } : {}) }));
}

export function distributeBounds(rects, axis) {
  if (rects.length < 3) return rects.map(r => ({ ...r }));
  const size = axis === "x" ? "width" : "height";
  const sorted = rects.map((r, i) => ({ ...r, i })).sort((a, b) => a[axis] - b[axis]);
  const first = sorted[0], last = sorted.at(-1);
  const gap = (last[axis] + last[size] - first[axis] - sorted.reduce((sum, r) => sum + r[size], 0)) / (rects.length - 1);
  const result = rects.map(r => ({ ...r }));
  let cursor = first[axis];
  for (const r of sorted) { result[r.i][axis] = cursor; cursor += r[size] + gap; }
  return result;
}

export function resizeBounds(r, handle, delta, minimum = 20) {
  let { x, y, width, height } = r;
  const minWidth=Math.min(minimum,r.width),minHeight=Math.min(minimum,r.height);
  if (handle.includes("e")) width = Math.max(minWidth, width + delta.x);
  if (handle.includes("s")) height = Math.max(minHeight, height + delta.y);
  if (handle.includes("w")) { width = Math.max(minWidth, width - delta.x); x = r.x + r.width - width; }
  if (handle.includes("n")) { height = Math.max(minHeight, height - delta.y); y = r.y + r.height - height; }
  return { x, y, width, height };
}

/** Snap the whole selection with one correction, preserving its internal layout. */
export function snapBounds(moving, fixed, tolerance = 6) {
  const options = { x: [], y: [] };
  const overlaps = (a, b, axis, size) => a[axis] <= b[axis] + b[size] && b[axis] <= a[axis] + a[size];
  for (const axis of ['x', 'y']) {
    const size = axis === 'x' ? 'width' : 'height', cross = axis === 'x' ? 'y' : 'x', crossSize = axis === 'x' ? 'height' : 'width';
    const add = (delta, guide) => { if (Math.abs(delta) <= tolerance) options[axis].push({ delta, guide }); };
    for (const r of moving) {
      for (const target of fixed) for (const edge of [0, .5, 1]) {
        const at = target[axis] + target[size] * edge;
        add(at - r[axis] - r[size] * edge, { kind: 'align', axis, at, from: Math.min(r[cross], target[cross]) - 12, to: Math.max(r[cross] + r[crossSize], target[cross] + target[crossSize]) + 12 });
      }
      const neighbors = fixed.filter(t => overlaps(r, t, cross, crossSize)).sort((a, b) => a[axis] - b[axis]);
      for (let i = 1; i < neighbors.length; i++) {
        const left = neighbors[i - 1], right = neighbors[i], gap = right[axis] - left[axis] - left[size];
        if (gap < 0) continue;
        const middleGap = (right[axis] - left[axis] - left[size] - r[size]) / 2;
        if (middleGap >= 0) add(left[axis] + left[size] + middleGap - r[axis], { kind: 'spacing', axis, gap: middleGap, cross: r[cross] + r[crossSize] / 2, segments: [[left[axis] + left[size], left[axis] + left[size] + middleGap], [right[axis] - middleGap, right[axis]]] });
        const after = right[axis] + right[size] + gap, before = left[axis] - gap - r[size];
        for (const [at, segments] of [[after, [[left[axis] + left[size], right[axis]], [right[axis] + right[size], after]]], [before, [[before + r[size], left[axis]], [left[axis] + left[size], right[axis]]]]]) {
          add(at - r[axis], { kind: 'spacing', axis, gap, cross: r[cross] + r[crossSize] / 2, segments });
        }
      }
    }
  }
  const delta = { x: 0, y: 0 }, guides = [];
  for (const axis of ['x', 'y']) {
    const best = options[axis].sort((a, b) => Math.abs(a.delta) - Math.abs(b.delta) || (a.guide.kind === 'spacing' ? -1 : 1))[0];
    if (best) { delta[axis] = best.delta; guides.push(best.guide); }
  }
  return { delta, guides };
}
