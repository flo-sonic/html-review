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
