import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { normalizeDrawing, drawingSvg, drawingDescription } from "../src/drawing.js";
import { createDrawingLayer } from "../src/drawing-ui.js";
import { serializeDocument } from "../src/serialize.js";

const arrow = () => ({ tool: "arrow", points: [{ x: 50, y: 70 }, { x: 250, y: 70 }], color: "#e34b39", width: 3, text: "calls",
  viewport: { width: 1024, height: 768 }, surface: null,
  start: { selector: "#api", quote: "API", bounds: { x: 10, y: 50, width: 100, height: 60 } },
  end: { selector: "#db", quote: "Database", bounds: { x: 200, y: 50, width: 100, height: 60 } } });

test("drawing feedback preserves arrow direction, endpoint context and exact labels", () => {
  const d = normalizeDrawing(arrow());
  assert.equal(d.version, 1);
  assert.deepEqual(d.points, arrow().points);
  assert.match(drawingDescription(d), /API → Database/);
  const dom = new JSDOM(drawingSvg(d), { contentType: "image/svg+xml" });
  assert.match(dom.window.document.querySelector("path").getAttribute("d"), /M50,70 L250,70/);
  assert.equal(dom.window.document.querySelector("text").textContent, "calls");
  dom.window.close();
});

test("drawing validation rejects unbounded or executable input, and SVG escapes labels", () => {
  for (const extra of [{ tool: "script" }, { color: 'red" onload="alert(1)' }, { width: 100 }, { points: [{ x: Infinity, y: 0 }] }, { points: Array(3001).fill({ x: 1, y: 1 }) }]) {
    assert.throws(() => normalizeDrawing({ ...arrow(), ...extra }));
  }
  const d = normalizeDrawing({ ...arrow(), text: '<script>alert(1)</script> & "quoted"', html: "unsafe" });
  assert.equal(d.html, undefined);
  const dom = new JSDOM(drawingSvg(d), { contentType: "image/svg+xml" });
  assert.equal(dom.window.document.querySelector("script"), null);
  assert.equal(dom.window.document.querySelector("text").textContent, d.text);
  dom.window.close();
});

test("component operations validate source references and preserve destination geometry", () => {
  const input = { ...arrow(), tool: "move", text: "", points: [{ x: 10, y: 50 }, { x: 120, y: 180 }], members: [arrow().start] };
  const moved = normalizeDrawing(input);
  assert.deepEqual(moved.members, [arrow().start]);
  assert.deepEqual(moved.points[1], { x: 120, y: 180 });
  assert.match(drawingDescription(moved), /Move “API” to \(120, 180\)/);
  const deleted = normalizeDrawing({ ...input, tool: "delete" });
  assert.equal(drawingDescription(deleted), 'Delete “API”');
  const svg = new JSDOM(drawingSvg(deleted), { contentType: "image/svg+xml" });
  assert.ok(svg.window.document.querySelector("rect"));
  assert.ok(svg.window.document.querySelector("path"));
  svg.window.close();
  for (const extra of [{ members: [] }, { members: Array(101).fill(arrow().start) }, { start: null }, { members: [null] }, { members: [{ ...arrow().start, selector: "" }] }, { points: [{ x: 0, y: 0 }, { x: Infinity, y: 10 }] }]) assert.throws(() => normalizeDrawing({ ...input, ...extra }));
});

function setup() {
  const dom = new JSDOM('<!doctype html><html><body><main id="diagram"><div id="api">API</div><div id="db">Database</div></main></body></html>', { url: "http://localhost:9999", pretendToBeVisual: true });
  const { window } = dom, doc = window.document;
  window.CSS = { escape: (s) => s };
  let offset = 0;
  const rect = (x, y, width, height) => ({ left: x, top: y, width, height, right: x + width, bottom: y + height });
  doc.querySelector("main").getBoundingClientRect = () => rect(offset, 0, 500, 400);
  doc.getElementById("api").getBoundingClientRect = () => rect(10, 50, 100, 60);
  doc.getElementById("db").getBoundingClientRect = () => rect(200, 50, 100, 60);
  doc.elementFromPoint = (x) => doc.getElementById(x < 150 ? "api" : "db");
  const host = doc.createElement("div"); host.setAttribute("data-eh-ui", ""); doc.documentElement.append(host);
  const shadow = host.attachShadow({ mode: "open" }), posts = [];
  const layer = createDrawingLayer(shadow, (type, payload) => posts.push({ type, ...payload }));
  const close = dom.window.close.bind(dom.window);
  dom.window.close = () => { layer.dispose(); close(); };
  const canvas = shadow.querySelector(".drawing-canvas");
  const pointer = (type, x, y, options = {}) => {
    const event = new window.MouseEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true, composed: true, cancelable: true, ...options });
    Object.defineProperty(event, "pointerId", { value: 1 }); canvas.dispatchEvent(event);
  };
  return { window, doc, dom, layer, posts, shadow, canvas, pointer, moveSurface: (x) => { offset = x; window.dispatchEvent(new window.Event("resize")); } };
}

test("dragging creates anchored feedback, restores after storage, and never serializes overlays", () => {
  const { dom, doc, layer, posts, canvas, pointer, moveSurface } = setup();
  layer.configure({ enabled: true, tool: "arrow" });
  pointer("pointerdown", 50, 70); pointer("pointermove", 250, 70); pointer("pointerup", 250, 70);
  const message = posts.find((p) => p.type === "eh:drawing");
  assert.equal(message.drawing.start.quote, "API");
  assert.equal(message.drawing.end.quote, "Database");
  assert.equal(message.drawing.surface.selector, "#diagram");
  assert.equal(canvas.querySelectorAll("g").length, 1);
  layer.saved(message.draftId);
  layer.restore([{ id: "c_1", kind: "drawing", drawing: normalizeDrawing(message.drawing) }]);
  layer.configure({ enabled: false });
  assert.equal(canvas.classList.contains("enabled"), false);
  moveSurface(100);
  assert.ok(canvas.querySelector("g").getAttribute("transform").includes("translate(100 0)"));
  assert.doesNotMatch(serializeDocument(doc), /drawing-canvas|data-eh-ui|polyline|<svg/);
  layer.restore([]);
  assert.equal(canvas.querySelectorAll("g").length, 0, "ack or discard removes the overlay");
  dom.window.close();
});

test("boxes and label replacements commit text, and cancelled gestures add nothing", () => {
  const { dom, doc, layer, posts, shadow, pointer } = setup();
  layer.configure({ enabled: true, tool: "box" });
  pointer("pointerdown", 50, 160); pointer("pointermove", 150, 240); pointer("pointerup", 150, 240);
  assert.equal(posts.length, 0, "box waits for its label");
  shadow.querySelector("textarea").value = "Cache";
  layer.flush();
  const box = posts.find((m) => m.type === "eh:drawing");
  assert.equal(box.drawing.text, "Cache");
  layer.saved(box.draftId); posts.length = 0;
  layer.configure({ enabled: true, tool: "text" });
  pointer("pointerdown", 50, 70);
  assert.equal(shadow.querySelector("textarea").value, "API");
  shadow.querySelector("textarea").value = "Gateway";
  layer.flush();
  const text = posts.find((m) => m.type === "eh:drawing");
  assert.equal(text.drawing.start.quote, "API");
  assert.equal(text.drawing.text, "Gateway");
  assert.equal(doc.getElementById("api").textContent, "API", "the original label is left for the agent to update");
  layer.saved(text.draftId); posts.length = 0;
  layer.configure({ enabled: true, tool: "pen" });
  pointer("pointerdown", 50, 70); pointer("pointermove", 100, 100); pointer("pointercancel", 100, 100);
  assert.equal(posts.length, 0);
  dom.window.close();
});

test("drawing shortcuts leave native HTML edits alone and arrows can refer to a sketched box", () => {
  const { dom, doc, window, layer, canvas, posts, pointer } = setup();
  const box = normalizeDrawing({ ...arrow(), tool: "box", text: "Cache" });
  layer.restore([{ id: "c_box", kind: "drawing", drawing: box }]);
  canvas.querySelector("g").getBoundingClientRect = () => ({ left: 300, top: 200, width: 100, height: 100 });
  layer.configure({ enabled: true, tool: "arrow" });
  const undo = new window.KeyboardEvent("keydown", { key: "z", metaKey: true, bubbles: true, cancelable: true });
  doc.body.dispatchEvent(undo);
  assert.equal(undo.defaultPrevented, true, "drawing undo must not undo native text edits");
  assert.equal(posts.at(-1).type, "eh:drawing-undo");
  // Restore synthetic layout after rendering; jsdom supplies no SVG geometry.
  canvas.querySelector("g").getBoundingClientRect = () => ({ left: 300, top: 200, width: 100, height: 100 });
  pointer("pointerdown", 320, 220); pointer("pointermove", 50, 70); pointer("pointerup", 50, 70);
  const d = posts.find((p) => p.type === "eh:drawing").drawing;
  assert.equal(d.start.drawingId, "c_box");
  assert.equal(d.start.quote, "Cache");
  assert.equal(normalizeDrawing(d).start.drawingId, "c_box");
  dom.window.close();
});

test("Select moves sketches and hits thin lines without opening a text editor", () => {
  const { dom, layer, posts, shadow, pointer } = setup();
  const box = normalizeDrawing({ ...arrow(), tool: "box", points: [{ x: 300, y: 180 }, { x: 420, y: 260 }], text: "Cache" });
  layer.restore([{ id: "c_box", kind: "drawing", drawing: box }, { id: "c_arrow", kind: "drawing", drawing: normalizeDrawing(arrow()) }]);
  layer.configure({ enabled: true, tool: "select" });
  pointer("pointerdown", 350, 220); pointer("pointerup", 350, 220);
  pointer("pointerdown", 350, 220); pointer("pointermove", 390, 270); pointer("pointerup", 400, 280);
  assert.equal(shadow.querySelector(".drawing-editor").hidden, true);
  assert.equal(shadow.querySelector(".edit-label"), null);
  const update = posts.find((p) => p.type === "eh:drawing");
  assert.equal(update.id, "c_box");
  assert.equal(update.drawing.text, "Cache");
  assert.deepEqual(update.drawing.points, [{ x: 350, y: 240 }, { x: 470, y: 320 }]);
  pointer("pointerdown", 140, 77); pointer("pointerup", 140, 77);
  assert.deepEqual(posts.at(-1), { type: "eh:activate", id: "c_arrow" });
  shadow.querySelector(".delete").click();
  assert.equal(posts.at(-1).type, 'eh:drawing-delete');
  assert.equal(posts.at(-1).id, 'c_arrow');
  assert.match(posts.at(-1).historyGroup, /^draft_/);
  dom.window.close();
});

test('drawing undo and redo shortcuts stay native inside the label editor', () => {
  const { dom, doc, window, layer, posts, shadow, pointer } = setup();
  layer.configure({ enabled: true, tool: 'select' });
  for (const options of [{ key: 'z', metaKey: true, shiftKey: true }, { key: 'z', ctrlKey: true, shiftKey: true }, { key: 'y', ctrlKey: true }]) {
    const event = new window.KeyboardEvent('keydown', { ...options, bubbles: true, cancelable: true });
    doc.body.dispatchEvent(event);
    assert.equal(event.defaultPrevented, true);
    assert.equal(posts.at(-1).type, 'eh:drawing-redo');
  }
  posts.length = 0;
  layer.configure({ enabled: true, tool: 'text' }); pointer('pointerdown', 40, 70);
  const input = shadow.querySelector('textarea');
  for (const options of [{ key: 'z', metaKey: true }, { key: 'z', metaKey: true, shiftKey: true }, { key: 'y', ctrlKey: true }]) {
    const event = new window.KeyboardEvent('keydown', { ...options, bubbles: true, composed: true, cancelable: true });
    input.dispatchEvent(event); assert.equal(event.defaultPrevented, false);
  }
  assert.equal(posts.some(p => /drawing-(undo|redo)/.test(p.type)), false);
  dom.window.close();
});

test("Select previews source moves and deletions as feedback, retaining the original source", () => {
  const { dom, doc, window, layer, posts, shadow, pointer } = setup();
  const before = serializeDocument(doc);
  layer.configure({ enabled: true, tool: "select" });
  pointer("pointerdown", 30, 90); pointer("pointermove", 130, 140); pointer("pointerup", 130, 140);
  let message = posts.find((p) => p.type === "eh:drawing");
  const moved = normalizeDrawing(message.drawing);
  assert.equal(moved.tool, "move");
  assert.equal(moved.start.selector, "#api");
  assert.deepEqual(moved.points, [{ x: 10, y: 50 }, { x: 110, y: 100 }]);
  assert.equal(moved.members[0].selector, "#api");
  assert.match(doc.querySelector("style[data-eh-sdk]").textContent, /translate/);
  assert.equal(serializeDocument(doc), before);
  layer.saved(message.draftId); layer.restore([{ id: "c_move", kind: "drawing", drawing: moved }]);
  posts.length = 0;
  // A second drag updates the same request and retains the first offset.
  pointer("pointerdown", 30, 90); pointer("pointerup", 60, 110);
  message = posts.find((p) => p.type === "eh:drawing");
  assert.equal(message.id, "c_move");
  assert.deepEqual(message.drawing.points[1], { x: 140, y: 120 });
  layer.saved(message.draftId); layer.restore([{ id: "c_move", kind: "drawing", drawing: normalizeDrawing(message.drawing) }]);
  posts.length = 0;
  doc.body.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true }));
  const deleted = posts.find((p) => p.type === "eh:drawing");
  assert.equal(deleted.id, "c_move");
  assert.equal(deleted.drawing.tool, "delete");
  assert.equal(deleted.drawing.members[0].selector, "#api");
  assert.match(doc.querySelector("style[data-eh-sdk]").textContent, /visibility:hidden/);
  assert.equal(doc.getElementById("api").textContent, "API");
  assert.equal(shadow.querySelector(".drawing-editor").hidden, true);
  assert.equal(serializeDocument(doc), before);
  layer.saved(deleted.draftId); layer.restore([]);
  assert.equal(doc.querySelector("style[data-eh-sdk]").textContent, "", "discard/ack removes the preview");
  dom.window.close();
});

test("Select groups an ungrouped SVG shape with its labels and ignores scope backgrounds", () => {
  const { dom, doc, layer, posts, shadow, pointer } = setup();
  const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.id = "native";
  svg.innerHTML = '<rect id="scope"/><rect id="node"/><text id="node-label">Cache</text><text id="node-detail">Redis</text><rect id="neighbor"/>';
  doc.querySelector("main").append(svg);
  const rect = (x,y,width,height) => ({ left:x,top:y,width,height });
  for (const [id, r] of Object.entries({ native:rect(0,0,500,300), scope:rect(0,0,500,300), node:rect(100,150,120,70), 'node-label':rect(120,160,65,15), 'node-detail':rect(120,180,65,15), neighbor:rect(260,150,120,70) })) doc.getElementById(id).getBoundingClientRect = () => r;
  doc.elementFromPoint = (x) => doc.getElementById(x < 100 ? "scope" : "node");
  const before = serializeDocument(doc);
  layer.configure({ enabled:true, tool:"select" });
  pointer("pointerdown",20,20); pointer("pointerup",20,20);
  assert.equal(shadow.querySelector(".drawing-selection-actions").hidden,true);
  pointer("pointerdown",150,175); pointer("pointerup",200,205);
  const moved = posts.find((p)=>p.type==="eh:drawing").drawing;
  assert.deepEqual(moved.members.map(m=>m.selector),["#node","#node-label","#node-detail"]);
  assert.equal(moved.start.quote,"Cache Redis");
  assert.deepEqual(moved.points[1],{x:150,y:180});
  assert.equal(serializeDocument(doc),before);
  assert.doesNotMatch(doc.querySelector("style[data-eh-sdk]").textContent, /#scope|#neighbor/);
  dom.window.close();
});

test("canceling a Select drag restores the preview without persisting a move", () => {
  const { dom, doc, layer, posts, pointer } = setup();
  const before=serializeDocument(doc);
  layer.configure({enabled:true,tool:"select"});
  pointer("pointerdown",30,90); pointer("pointermove",130,140); pointer("pointercancel",130,140);
  assert.equal(posts.filter(p=>p.type==="eh:drawing").length,0);
  assert.equal(doc.querySelector("style[data-eh-sdk]").textContent,"");
  assert.equal(serializeDocument(doc),before);
  dom.window.close();
});

test("Select can move a foreignObject label independently of its SVG component", () => {
  const { dom, doc, layer, posts, pointer } = setup();
  const svg=doc.createElementNS("http://www.w3.org/2000/svg","svg");
  svg.innerHTML='<g id="svg-node" class="node"><rect width="120" height="70"/><g class="label"><foreignObject id="svg-label"><div xmlns="http://www.w3.org/1999/xhtml" id="html-label">Gateway</div></foreignObject></g></g>';
  doc.querySelector("main").append(svg);
  const group=doc.getElementById("svg-node");
  group.getBoundingClientRect=()=>({left:100,top:150,width:120,height:70});
  doc.elementFromPoint=()=>doc.getElementById("html-label");
  const before=serializeDocument(doc);
  layer.configure({enabled:true,tool:"select"});
  pointer("pointerdown",150,175); pointer("pointerup",200,205);
  const moved=posts.find(p=>p.type==="eh:drawing").drawing;
  assert.equal(moved.start.selector,"#svg-label");
  assert.equal(moved.start.quote,"Gateway");
  assert.deepEqual(moved.members.map(m=>m.selector),["#svg-label"]);
  assert.equal(serializeDocument(doc),before);
  dom.window.close();
});

test("the inline editor previews new boxes and Cancel discards the unfinished drawing", () => {
  const { dom, doc, layer, posts, shadow, canvas, pointer } = setup();
  const before = serializeDocument(doc);
  layer.configure({ enabled: true, tool: "box" });
  pointer("pointerdown", 50, 160); pointer("pointerup", 150, 240);
  assert.ok(canvas.querySelector("rect"), "the new shape stays visible while labeling it");
  assert.equal(shadow.querySelector("textarea").getAttribute("aria-label"), "Box label");
  shadow.querySelector("textarea").value = "Unfinished";
  shadow.querySelector(".drawing-editor button[type=button]").click();
  layer.flush();
  assert.equal(posts.length, 0);
  assert.equal(canvas.querySelectorAll("g").length, 0);
  assert.equal(serializeDocument(doc), before);
  dom.window.close();
});

test("Select deletes existing SVG labels independently, including grouped text and tspan", () => {
  for (const label of ['<text id="label">Existing text</text>', '<g data-block="Node"><rect/><text id="label"><tspan id="part">Existing text</tspan></text></g>']) {
    const { dom, doc, layer, posts, shadow, pointer } = setup();
    const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.innerHTML = label; doc.querySelector("main").append(svg);
    doc.elementFromPoint = () => doc.getElementById("part") || doc.getElementById("label");
    doc.getElementById("label").getBoundingClientRect = () => ({ left:100, top:100, width:80, height:20 });
    const before = serializeDocument(doc);
    layer.configure({ enabled:true, tool:"select" });
    pointer("pointerdown", 120, 110); pointer("pointerup", 120, 110);
    assert.equal(shadow.querySelector(".drawing-editor").hidden, true);
    shadow.querySelector(".drawing-selection-actions .delete").click();
    const deleted = normalizeDrawing(posts.find(p => p.type === "eh:drawing").drawing);
    assert.equal(deleted.tool, "delete");
    assert.deepEqual(deleted.members.map(m => m.selector), ["#label"]);
    assert.equal(deleted.start.quote, "Existing text");
    assert.equal(serializeDocument(doc), before);
    assert.doesNotMatch(doc.querySelector("style[data-eh-sdk]").textContent, /rect|g:/);
    dom.window.close();
  }
});

test("Select deletes native lines, polylines and curved arrows without deleting nodes or labels", () => {
  for (const tag of ["line", "polyline", "path"]) {
    const { dom, doc, layer, posts, shadow, pointer } = setup();
    const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.innerHTML = `<rect/><${tag} id="connector" style="stroke:#475967;fill:none"/><text>Calls</text>`;
    doc.querySelector("main").append(svg);
    const connector = doc.getElementById("connector");
    connector.getBoundingClientRect = () => ({ left:100, top:100, width:80, height:0 });
    doc.elementFromPoint = () => connector;
    const before = serializeDocument(doc);
    layer.configure({ enabled:true, tool:"select" });
    pointer("pointerdown", 140, 100); pointer("pointerup", 140, 100);
    shadow.querySelector(".drawing-selection-actions .delete").click();
    const deleted = normalizeDrawing(posts.find(p => p.type === "eh:drawing").drawing);
    assert.equal(deleted.tool, "delete");
    assert.deepEqual(deleted.members.map(m => m.selector), ["#connector"]);
    assert.equal(deleted.start.bounds.height, 0);
    assert.equal(serializeDocument(doc), before);
    dom.window.close();
  }
});

test("Select finds thin or dashed arrows near their stroke after scaling and scrolling", () => {
  const { dom, window, doc, layer, posts, shadow, pointer } = setup();
  const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.innerHTML = '<line id="connector" style="stroke:#475967;stroke-dasharray:4 3"/><line id="hidden" style="visibility:hidden;stroke:#475967"/><line id="unpainted" style="stroke:none"/><defs><path id="marker" style="fill:none;stroke:#475967"/></defs>';
  doc.querySelector("main").append(svg);
  window.scrollY = 200;
  for (const el of svg.querySelectorAll("line, path")) {
    el.getBoundingClientRect = () => ({ left:100, top:100, width:200, height:0 });
    el.getScreenCTM = () => ({ a:2, b:0, c:0, d:2, e:100, f:100 });
    el.getTotalLength = () => 100;
    el.getPointAtLength = (x) => ({ x, y:0 });
  }
  doc.elementFromPoint = () => svg;
  const before = serializeDocument(doc);
  layer.configure({ enabled:true, tool:"select" });
  pointer("pointerdown", 200, 112); pointer("pointerup", 200, 112);
  assert.equal(shadow.querySelector(".drawing-selection-actions").hidden, true, "misses outside the tolerance");
  pointer("pointerdown", 200, 106); pointer("pointerup", 240, 126);
  const moved = normalizeDrawing(posts.find(p => p.type === "eh:drawing").drawing);
  assert.deepEqual(moved.members.map(m => m.selector), ["#connector"]);
  assert.equal(moved.tool,"connection");
  assert.deepEqual(moved.connection.originalPoints, [{ x:100, y:300 }, { x:300, y:300 }]);
  assert.deepEqual(moved.connection.points, [{ x:140, y:320 }, { x:340, y:320 }]);
  assert.equal(moved.connection.from,null,"dragging the arrow itself detaches its endpoints");
  assert.equal(serializeDocument(doc), before);
  dom.window.close();
});

test("Select handles edge groups without selecting the diagram's group of edges", () => {
  const { dom, doc, layer, posts, shadow, pointer } = setup();
  const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.innerHTML = '<g class="edgePaths"><g id="edge" class="edgePath"><path id="curve" style="fill:none;stroke:#475967"/></g><g class="edgePath"><path/></g></g>';
  doc.querySelector("main").append(svg);
  doc.elementFromPoint = () => doc.getElementById("curve");
  layer.configure({ enabled:true, tool:"select" });
  pointer("pointerdown", 100, 100); pointer("pointerup", 100, 100);
  shadow.querySelector(".drawing-selection-actions .delete").click();
  assert.deepEqual(posts.find(p => p.type === "eh:drawing").drawing.members.map(m => m.selector), ["#edge"]);
  dom.window.close();
});

test("Select deletes an HTML label independently of its authored component", () => {
  const { dom, doc, layer, posts, shadow, pointer } = setup();
  const box = doc.getElementById("api");
  box.setAttribute("data-block", "API component");
  box.innerHTML = '<span id="html-text">API label</span>';
  doc.elementFromPoint = () => doc.getElementById("html-text");
  const before = serializeDocument(doc);
  layer.configure({ enabled:true, tool:"select" });
  pointer("pointerdown", 40, 80); pointer("pointerup", 40, 80);
  shadow.querySelector(".drawing-selection-actions .delete").click();
  const deleted = posts.find(p => p.type === "eh:drawing").drawing;
  assert.deepEqual(deleted.members.map(m => m.selector), ["#html-text"]);
  assert.equal(deleted.start.quote, "API label");
  assert.equal(serializeDocument(doc), before);
  dom.window.close();
});

test("Shift selection aligns components and moves them together without editing labels",()=>{
  const {dom,doc,layer,posts,shadow,pointer}=setup();
  layer.configure({enabled:true,tool:"select"});
  pointer("pointerdown",30,80);pointer("pointerup",30,80);
  pointer("pointerdown",230,80,{shiftKey:true});pointer("pointerup",230,80,{shiftKey:true});
  assert.equal(shadow.querySelector(".selection-count").textContent,"2 selected");
  assert.equal(shadow.querySelector('[data-menu="align"]').disabled,false);
  assert.equal(shadow.querySelector('[data-menu="space"]').disabled,true);
  shadow.querySelector('[data-align="left"]').click();
  let message=posts.find(p=>p.type==="eh:drawing");
  assert.equal(message.drawing.start.selector,"#db");assert.equal(message.drawing.points[1].x,10);
  layer.saved(message.draftId,"aligned");layer.restore([{id:"aligned",kind:"drawing",drawing:normalizeDrawing(message.drawing)}]);
  posts.length=0;
  pointer("pointerdown",30,80);pointer("pointerup",60,100);
  const moves=posts.filter(p=>p.type==="eh:drawing");
  assert.equal(moves.length,2);
  assert.equal(moves[0].drawing.targetBounds.x,40);assert.equal(moves[1].drawing.targetBounds.x,40);
  assert.equal(shadow.querySelector(".drawing-editor").hidden,true);
  assert.equal(doc.getElementById("api").textContent,"API");
  dom.window.close();
});

test("arrow keys nudge source selections precisely and group a held key for undo", () => {
  const { dom, doc, window, layer, posts, shadow, canvas, pointer } = setup();
  const before = serializeDocument(doc);
  const key = (type, name, options = {}) => {
    const event = new window.KeyboardEvent(type, { key: name, bubbles: true, composed: true, cancelable: true, ...options });
    canvas.dispatchEvent(event); return event;
  };
  layer.configure({ enabled: true, tool: "select" });
  pointer("pointerdown", 30, 80); pointer("pointerup", 30, 80);
  assert.equal(shadow.activeElement, canvas, "selecting a component focuses the canvas");
  assert.equal(key("keydown", "ArrowRight").defaultPrevented, true);
  key("keydown", "ArrowRight", { repeat: true });
  const moves = posts.filter(p => p.type === "eh:drawing");
  assert.deepEqual(moves.map(p => p.drawing.points[1]), [{ x: 11, y: 50 }, { x: 12, y: 50 }]);
  assert.equal(moves[0].historyGroup, moves[1].historyGroup);
  key("keyup", "ArrowRight");
  key("keydown", "ArrowRight");
  assert.notEqual(posts.at(-1).historyGroup, moves[0].historyGroup, "a fresh press starts another undo step");
  key("keydown", "ArrowDown", { shiftKey: true });
  assert.deepEqual(posts.at(-1).drawing.points[1], { x: 13, y: 60 });
  key("keydown", "ArrowLeft"); key("keydown", "ArrowUp");
  assert.deepEqual(posts.at(-1).drawing.targetBounds, { x: 12, y: 59, width: 100, height: 60 });
  assert.equal(shadow.querySelector(".drawing-editor").hidden, true);
  assert.equal(serializeDocument(doc), before);
  dom.window.close();
});

test("keyboard nudges apply to sketches and leave text editing and unselected pages alone", () => {
  const { dom, doc, window, layer, posts, shadow, canvas, pointer } = setup();
  const key = (options = {}, target = canvas) => {
    const event = new window.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, composed: true, cancelable: true, ...options });
    target.dispatchEvent(event); return event;
  };
  layer.configure({ enabled: true, tool: "select" });
  assert.equal(key().defaultPrevented, false);
  for (const tool of ["box", "arrow", "text"]) {
    const sketch = normalizeDrawing({ ...arrow(), tool, start: null, end: null,
      points: tool === "text" ? [{ x: 300, y: 180 }] : [{ x: 300, y: 180 }, { x: 420, y: 260 }] });
    layer.restore([{ id: "c_sketch", kind: "drawing", drawing: sketch }]);
    layer.activate("c_sketch"); posts.length = 0;
    assert.equal(key().defaultPrevented, true);
    assert.deepEqual(posts.at(-1).drawing.points, sketch.points.map(p => ({ x: p.x + 1, y: p.y })));
    layer.saved(posts.at(-1).draftId, "c_sketch");
  }
  layer.restore([{ id: "c_sent", kind: "drawing", sent: true, drawing: normalizeDrawing({ ...arrow(), tool: "box", points: [{ x: 300, y: 180 }, { x: 420, y: 260 }] }) }]);
  layer.activate("c_sent"); posts.length = 0;
  assert.equal(key().defaultPrevented, false, "sent sketches cannot be moved");
  pointer("pointerdown", 350, 220, { metaKey: true, shiftKey: true }); pointer("pointerup", 350, 220, { metaKey: true, shiftKey: true });
  assert.equal(shadow.querySelectorAll(".drawing-selection-outline").length, 0, "sent sketches can still be deselected");
  layer.restore([]); pointer("pointerdown", 30, 80); pointer("pointerup", 30, 80); posts.length = 0;
  for (const options of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }, { isComposing: true }, { keyCode: 229 }]) {
    assert.equal(key(options).defaultPrevented, false);
  }
  const otherInput = doc.createElement("input"); doc.body.append(otherInput);
  assert.equal(key({}, otherInput).defaultPrevented, false);
  assert.equal(posts.length, 0);
  layer.configure({ enabled: true, tool: "text" }); pointer("pointerdown", 40, 70);
  assert.equal(key({}, shadow.querySelector("textarea")).defaultPrevented, false);
  assert.equal(posts.length, 0);
  layer.configure({ enabled: false }); posts.length = 0;
  assert.equal(key().defaultPrevented, false);
  assert.equal(posts.length, 0);
  dom.window.close();
});

test("Cmd+Shift and Ctrl+Shift select and drag components together without toggling a dragged member", () => {
  for (const modifier of ["metaKey", "ctrlKey"]) {
    const { dom, doc, window, layer, posts, shadow, canvas, pointer } = setup();
    const before = serializeDocument(doc), options = { shiftKey: true, [modifier]: true };
    layer.configure({ enabled: true, tool: "select" });
    pointer("pointerdown", 30, 80); pointer("pointerup", 30, 80);
    pointer("pointerdown", 230, 80, options); pointer("pointerup", 230, 80, options);
    assert.equal(shadow.querySelector(".selection-count").textContent, "2 selected");
    pointer("pointerdown", 30, 80, options); pointer("pointermove", 60, 100, options); pointer("pointerup", 60, 100, options);
    let moves = posts.filter(p => p.type === "eh:drawing");
    assert.deepEqual(moves.map(p => p.drawing.points[1]), [{ x: 40, y: 70 }, { x: 230, y: 70 }]);
    assert.equal(moves[0].historyGroup, moves[1].historyGroup);
    assert.equal(shadow.querySelector(".selection-count").textContent, "2 selected");
    posts.length = 0;
    const event = new window.KeyboardEvent("keydown", { key: "ArrowDown", shiftKey: true, bubbles: true, composed: true, cancelable: true });
    canvas.dispatchEvent(event);
    moves = posts.filter(p => p.type === "eh:drawing");
    assert.deepEqual(moves.map(p => p.drawing.points[1]), [{ x: 40, y: 80 }, { x: 230, y: 80 }]);
    assert.equal(moves[0].historyGroup, moves[1].historyGroup);
    posts.length = 0;
    pointer("pointerdown", 30, 80, options); pointer("pointerup", 30, 80, options);
    assert.equal(shadow.querySelectorAll(".drawing-selection-outline").length, 1, "a modifier-click still toggles off");
    assert.equal(posts.filter(p => p.type === "eh:drawing").length, 0);
    assert.equal(serializeDocument(doc), before);
    dom.window.close();
  }
});

test("a modifier-drag can add a component and move the expanded selection in one gesture", () => {
  const { dom, layer, posts, shadow, pointer } = setup();
  layer.configure({ enabled: true, tool: "select" });
  pointer("pointerdown", 30, 80); pointer("pointerup", 30, 80);
  const options = { shiftKey: true, metaKey: true };
  pointer("pointerdown", 230, 80, options); pointer("pointermove", 250, 110, options); pointer("pointerup", 250, 110, options);
  assert.deepEqual(posts.filter(p => p.type === "eh:drawing").map(p => p.drawing.points[1]), [{ x: 30, y: 80 }, { x: 220, y: 80 }]);
  assert.equal(shadow.querySelector(".selection-count").textContent, "2 selected");
  posts.length = 0;
  pointer("pointerdown", 30, 80, options); pointer("pointermove", 60, 100, options); pointer("pointerup", 30, 80, options);
  assert.equal(posts.filter(p => p.type === "eh:drawing").length, 0, "returning a drag to its origin creates no move");
  assert.equal(shadow.querySelector(".selection-count").textContent, "2 selected", "a drag is not treated as a deselection click");
  dom.window.close();
});

test("box resizing, subsequent moves, and styled duplication preserve source and current dimensions",()=>{
  const {dom,window,doc,layer,posts,shadow,pointer}=setup();
  doc.getElementById("api").style.backgroundColor="#36a41d";
  doc.getElementById("api").style.borderRadius="12px";
  const before=serializeDocument(doc);
  layer.configure({enabled:true,tool:"select"});
  pointer("pointerdown",30,80);pointer("pointerup",30,80);
  const grip=shadow.querySelector('[data-resize="se"]');
  grip.dispatchEvent(Object.assign(new window.MouseEvent("pointerdown",{clientX:110,clientY:110,button:0,bubbles:true,cancelable:true}),{pointerId:1}));
  pointer("pointerup",170,150);
  let message=posts.find(p=>p.type==="eh:drawing");
  assert.equal(message.drawing.tool,"resize");assert.deepEqual(message.drawing.targetBounds,{x:10,y:50,width:160,height:100});
  assert.equal(message.drawing.box.selector,"#api");
  assert.match(doc.querySelector("style[data-eh-sdk]").textContent,/width:160px/);
  layer.saved(message.draftId,"resized");layer.restore([{id:"resized",kind:"drawing",drawing:normalizeDrawing(message.drawing)}]);posts.length=0;
  pointer("pointerdown",30,80);pointer("pointerup",50,100);
  message=posts.find(p=>p.type==="eh:drawing");
  assert.equal(message.id,"resized");assert.equal(message.drawing.tool,"resize");
  assert.deepEqual(message.drawing.targetBounds,{x:30,y:70,width:160,height:100});
  layer.saved(message.draftId,"resized");layer.restore([{id:"resized",kind:"drawing",drawing:normalizeDrawing(message.drawing)}]);posts.length=0;
  shadow.querySelector(".duplicate").click();
  const copy=posts.find(p=>p.type==="eh:drawing");
  assert.equal(copy.id,null);assert.equal(copy.drawing.tool,"duplicate");
  assert.deepEqual(copy.drawing.targetBounds,{x:54,y:94,width:160,height:100});
  const clone=shadow.querySelector('g[data-drawing] foreignObject div');
  assert.equal(clone.textContent,"API");assert.equal(clone.style.backgroundColor,"rgb(54, 164, 29)");assert.equal(clone.style.borderRadius,"12px");
  assert.equal(serializeDocument(doc),before);
  dom.window.close();
});

test("a filled node wins over a nearby connector, and preview overlap does not change label ownership",()=>{
  const {dom,doc,layer,posts,shadow,pointer}=setup();
  const svg=doc.createElementNS("http://www.w3.org/2000/svg","svg");
  svg.innerHTML='<rect id="left"/><text id="left-label">Left</text><rect id="right"/><text id="right-label">Right</text><line id="separator" style="stroke:#475967"/>';
  doc.querySelector("main").append(svg);
  const r=(x,y,width,height)=>({left:x,top:y,width,height});
  doc.getElementById("left").getBoundingClientRect=()=>r(10,150,100,60);
  doc.getElementById("left-label").getBoundingClientRect=()=>r(doc.querySelector("style[data-eh-sdk]").textContent?220:30,170,40,15);
  doc.getElementById("right").getBoundingClientRect=()=>r(200,150,100,60);
  doc.getElementById("right-label").getBoundingClientRect=()=>r(230,170,40,15);
  const line=doc.getElementById("separator");
  line.getBoundingClientRect=()=>r(0,208,500,0);line.getScreenCTM=()=>({a:1,b:0,c:0,d:1,e:0,f:208});line.getTotalLength=()=>500;line.getPointAtLength=x=>({x,y:0});
  const ref={selector:"#left",quote:"Left",bounds:{x:10,y:150,width:100,height:60}};
  layer.restore([{id:"moved-left",kind:"drawing",drawing:normalizeDrawing({...arrow(),tool:"move",start:ref,members:[ref,{selector:"#left-label",quote:"Left",bounds:{x:30,y:170,width:40,height:15}}],points:[{x:10,y:150},{x:220,y:150}]})}]);
  doc.elementFromPoint=()=>doc.getElementById("right");
  layer.configure({enabled:true,tool:"select"});
  pointer("pointerdown",210,205);pointer("pointerup",230,225);
  const moved=posts.find(p=>p.type==="eh:drawing").drawing;
  assert.deepEqual(moved.members.map(m=>m.selector),["#right","#right-label"]);
  assert.equal(shadow.querySelectorAll("[data-resize]").length,8);
  dom.window.close();
});

test("Alt-click selects the box behind a label while ordinary clicks select just text",()=>{
  const {dom,doc,layer,shadow,pointer}=setup();
  const svg=doc.createElementNS("http://www.w3.org/2000/svg","svg");
  svg.innerHTML='<rect id="badge" width="28" height="14"/><text id="badge-label">MCP</text>';
  doc.querySelector("main").append(svg);
  doc.getElementById("badge").getBoundingClientRect=()=>({left:100,top:150,width:28,height:14});
  doc.getElementById("badge-label").getBoundingClientRect=()=>({left:100,top:150,width:28,height:14});
  doc.elementFromPoint=()=>doc.getElementById("badge-label");
  layer.configure({enabled:true,tool:"select"});
  pointer("pointerdown",114,157);pointer("pointerup",114,157);
  assert.equal(shadow.querySelectorAll("[data-resize]").length,0);
  pointer("pointerdown",114,157,{altKey:true});pointer("pointerup",114,157,{altKey:true});
  assert.equal(shadow.querySelectorAll("[data-resize]").length,8);
  dom.window.close();
});

test("arrows can connect to a duplicated component",()=>{
  const {dom,doc,layer,posts,shadow,pointer}=setup();
  layer.configure({enabled:true,tool:"select"});pointer("pointerdown",30,80);pointer("pointerup",30,80);
  shadow.querySelector(".duplicate").click();
  const duplicate=posts.find(p=>p.type==="eh:drawing");
  layer.saved(duplicate.draftId,"copy");layer.restore([{id:"copy",kind:"drawing",drawing:normalizeDrawing(duplicate.drawing)}]);
  posts.length=0;layer.configure({enabled:true,tool:"arrow"});
  shadow.querySelector('g[data-drawing="copy"]').getBoundingClientRect=()=>({left:340,top:150,width:100,height:60});
  pointer("pointerdown",350,170);pointer("pointerup",250,70);
  const arrow=posts.find(p=>p.type==="eh:drawing").drawing;
  assert.equal(arrow.start.drawingId,"copy");assert.equal(arrow.start.quote,"API");
  assert.equal(arrow.end.selector,"#db");
  assert.equal(doc.getElementById("api").textContent,"API");
  dom.window.close();
});
