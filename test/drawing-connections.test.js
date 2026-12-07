import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { createDrawingLayer } from "../src/drawing-ui.js";
import { normalizeDrawing, drawingDescription, drawingSvg } from "../src/drawing.js";
import { portAt, pointAtPort, nearestPort, reconnectRoute } from "../src/drawing-connections.js";
import { serializeDocument } from "../src/serialize.js";

function setup(kind="line",startMarker=false) {
  const geometry=kind==="line"?'x1="110" y1="80" x2="200" y2="80"':kind==="polyline"?'points="110,80 155,65 200,80"':'d="M110,80 Q155,50 200,80"';
  const dom=new JSDOM('<html><head></head><body><main><svg id="diagram"><defs><marker id="head"><path d="M0,0 L5,3 L0,6Z"/></marker></defs><rect id="api"/><text id="api-label">API</text><rect id="db"/><text id="db-label">Database</text><rect id="cache"/><text id="cache-label">Cache</text><'+kind+' id="link" '+geometry+' style="fill:none;stroke:#475967;stroke-width:2;stroke-dasharray:4 3;marker-'+(startMarker?'start':'end')+':url(#head)"/><rect id="badge"/><text id="label">Calls</text></svg></main></body></html>',{url:"http://localhost",pretendToBeVisual:true});
  const win=dom.window,doc=win.document;win.CSS={escape:s=>s};
  const layouts={diagram:[0,0,500,400],api:[10,50,100,60],"api-label":[40,70,40,16],db:[200,50,100,60],"db-label":[215,70,65,16],cache:[350,150,120,70],"cache-label":[385,170,45,16],link:[110,65,90,15],badge:[138,60,34,16],label:[140,60,30,16]};
  for(const [id,[x,y,width,height]] of Object.entries(layouts)) {
    const el=doc.getElementById(id);el.getBoundingClientRect=()=>({x,y,left:x,top:y,width,height,right:x+width,bottom:y+height});
    el.getScreenCTM=()=>({a:1,b:0,c:0,d:1,e:0,f:0});
  }
  const path=doc.getElementById("link");
  path.getTotalLength=()=>100;path.getPointAtLength=l=>({x:110+l*.9,y:kind==="line"?80:80-15*Math.sin(l/100*Math.PI)});
  let under=path;doc.elementFromPoint=()=>under;
  const host=doc.createElement("div");host.setAttribute("data-eh-ui","");doc.documentElement.append(host);
  const shadow=host.attachShadow({mode:"open"}),posts=[],layer=createDrawingLayer(shadow,(type,payload)=>posts.push({type,...payload})),canvas=shadow.querySelector(".drawing-canvas");
  const pointer=(type,x,y,target=canvas,options={})=>{const event=new win.MouseEvent(type,{clientX:x,clientY:y,button:0,bubbles:true,cancelable:true,composed:true,...options});Object.defineProperty(event,"pointerId",{value:1});target.dispatchEvent(event);};
  layer.configure({enabled:true,tool:"select"});
  const select=()=>{under=path;pointer("pointerdown",155,80);pointer("pointerup",155,80);};
  const durable=()=>{const entry=posts.filter(p=>p.type==="eh:drawing").at(-1);layer.saved(entry.draftId,"saved-link");layer.restore([{id:"saved-link",kind:"drawing",drawing:normalizeDrawing(entry.drawing)}]);return entry.drawing;};
  return {dom,win,doc,layer,shadow,posts,pointer,select,durable,under:id=>{under=doc.getElementById(id);},close:()=>{layer.dispose();win.close();}};
}

test("connection ports preserve offsets and rerouting preserves bends under translation",()=>{
  const r={x:100,y:200,width:80,height:60},p={x:180,y:230};
  assert.deepEqual(pointAtPort(portAt(p,r),{...r,x:140,width:120}),{x:260,y:230});
  assert.deepEqual(nearestPort({x:175,y:225},r),{x:180,y:225});
  const route=[{x:0,y:0},{x:20,y:30},{x:80,y:40}];
  assert.deepEqual(reconnectRoute(route,{x:10,y:20},{x:90,y:60}),route.map(p=>({x:p.x+10,y:p.y+20})));
  assert.deepEqual(reconnectRoute(route,{x:-10,y:0},route.at(-1)).at(-1),route.at(-1));
});

test("native connectors expose both endpoint handles and edit labels and direction without changing source",()=>{
  for(const kind of ["line","polyline","path"]) {
    const s=setup(kind);try {
      const before=serializeDocument(s.doc);s.select();
      assert.equal(s.shadow.querySelectorAll("[data-endpoint]").length,2);
      assert.equal(s.shadow.querySelectorAll("[data-resize]").length,0);
      s.shadow.querySelector(".connection-label").click();
      assert.equal(s.shadow.querySelector("textarea").value,"Calls");
      s.shadow.querySelector("textarea").value="Queries";s.layer.flush();
      const d=s.durable();assert.equal(d.tool,"connection");assert.equal(d.connection.label.selector,"#label");
      assert.deepEqual(d.members.map(m=>m.selector),["#link","#badge","#label"]);
      s.shadow.querySelector(".reverse-connection").click();
      const reversed=s.durable();assert.equal(reversed.connection.from.selector,"#db");assert.equal(reversed.connection.to.selector,"#api");
      assert.equal(reversed.connection.reversed,true);assert.equal(reversed.text,"Queries");
      const preview=s.shadow.querySelector("[data-source-connection]");
      assert.ok(preview);assert.equal(preview.querySelector("text").textContent,"Queries");
      const path=[...preview.querySelectorAll(kind)].find(el=>el.id.endsWith("-link"));
      assert.match(path.style.strokeDasharray,/4/);
      assert.match(path.style.markerEnd,/copy-/);
      assert.equal(serializeDocument(s.doc),before);
      s.layer.restore([]);assert.equal(s.shadow.querySelector("[data-source-connection]"),null);
    } finally {s.close();}
  }
});

test("reconnecting either native endpoint snaps to a new box and revisions survive durable storage",()=>{
  const s=setup();try {
    s.select();s.under("cache");
    const handle=s.shadow.querySelector('[data-endpoint="end"]');
    s.pointer("pointerdown",200,80,handle);s.pointer("pointermove",352,185);s.pointer("pointerup",352,185);
    const d=s.durable();assert.equal(d.connection.to.selector,"#cache");assert.deepEqual(d.connection.to.port,{x:0,y:.5});
    assert.deepEqual(d.connection.points.at(-1),{x:350,y:185});assert.equal(d.connection.from.selector,"#api");
    s.under("db");const start=s.shadow.querySelector('[data-endpoint="start"]');
    s.pointer("pointerdown",110,80,start);s.pointer("pointerup",295,80);
    const next=s.durable();assert.equal(next.connection.from.selector,"#db");assert.deepEqual(next.connection.points[0],{x:300,y:80});
    assert.equal(next.connection.to.selector,"#cache");
    assert.match(drawingDescription(normalizeDrawing(next)),/Database → Cache/);
  } finally {s.close();}
});

test("moving and resizing a native box carry attached routes and labels in source feedback",()=>{
  const s=setup();try {
    const before=serializeDocument(s.doc);s.under("api");
    s.pointer("pointerdown",20,100);s.pointer("pointermove",60,130);s.pointer("pointerup",60,130);
    const moved=normalizeDrawing(s.posts.find(p=>p.type==="eh:drawing").drawing);
    assert.equal(moved.tool,"move");assert.equal(moved.connections.length,1);
    assert.deepEqual(moved.connections[0].points,[{x:150,y:110},{x:200,y:80}]);
    assert.deepEqual(moved.connections[0].labelMembers.map(r=>r.selector),["#badge","#label"]);
    assert.ok(s.shadow.querySelector("[data-source-connection]"));
    const grip=s.shadow.querySelector('[data-resize="e"]');s.pointer("pointerdown",150,110,grip);s.pointer("pointerup",180,110);
    const resized=normalizeDrawing(s.posts.filter(p=>p.type==="eh:drawing").at(-1).drawing);
    assert.equal(resized.tool,"resize");assert.deepEqual(resized.connections[0].points[0],{x:180,y:110});
    assert.equal(serializeDocument(s.doc),before);
  } finally {s.close();}
});

test("keyboard movement of multiple boxes preserves attached routes and labels in one undo group", () => {
  const s = setup("polyline");
  try {
    const before = serializeDocument(s.doc);
    s.under("api"); s.pointer("pointerdown", 20, 100); s.pointer("pointerup", 20, 100);
    const options = { shiftKey: true, metaKey: true };
    s.under("db"); s.pointer("pointerdown", 210, 100, undefined, options); s.pointer("pointerup", 210, 100, undefined, options);
    assert.equal(s.shadow.querySelectorAll(".drawing-selection-outline").length, 2);
    s.shadow.querySelector(".drawing-canvas").dispatchEvent(new s.win.KeyboardEvent("keydown", { key: "ArrowDown", shiftKey: true, bubbles: true, composed: true, cancelable: true }));
    const moves = s.posts.filter(p => p.type === "eh:drawing");
    assert.equal(moves.length, 2); assert.equal(moves[0].historyGroup, moves[1].historyGroup);
    for (const message of moves) {
      const d = normalizeDrawing(message.drawing), c = d.connections[0];
      assert.equal(d.points[1].y, 60);
      assert.equal(c.from.selector, "#api"); assert.equal(c.to.selector, "#db");
      assert.deepEqual(c.points, c.originalPoints.map(p => ({ x: p.x, y: p.y + 10 })));
      assert.deepEqual(c.labelMembers.map(r => r.selector), ["#badge", "#label"]);
    }
    assert.equal(serializeDocument(s.doc), before);
  } finally { s.close(); }
});

test("dragging connected boxes and their selected arrow moves every component exactly once", () => {
  const s = setup("polyline");
  try {
    const options = { shiftKey: true, metaKey: true };
    s.under("api"); s.pointer("pointerdown", 20, 100); s.pointer("pointerup", 20, 100);
    s.under("db"); s.pointer("pointerdown", 210, 100, undefined, options); s.pointer("pointerup", 210, 100, undefined, options);
    s.under("link"); s.pointer("pointerdown", 155, 80, undefined, options); s.pointer("pointerup", 155, 80, undefined, options);
    assert.equal(s.shadow.querySelectorAll(".drawing-selection-outline").length, 3);
    s.under("api"); s.pointer("pointerdown", 20, 100, undefined, options);
    s.pointer("pointermove", 40, 115, undefined, options); s.pointer("pointermove", 60, 130, undefined, options); s.pointer("pointerup", 60, 130, undefined, options);
    const moves = s.posts.filter(p => p.type === "eh:drawing");
    assert.equal(moves.length, 3); assert.equal(new Set(moves.map(p => p.historyGroup)).size, 1);
    const connector = normalizeDrawing(moves.find(p => p.drawing.tool === "connection").drawing).connection;
    assert.deepEqual(connector.points, connector.originalPoints.map(p => ({ x: Math.round((p.x + 40) * 100) / 100, y: Math.round((p.y + 30) * 100) / 100 })));
  } finally { s.close(); }
});

test("start markers normalize semantic direction and reconnect cancellation restores the route",()=>{
  const s=setup("line",true);try {
    s.select();s.shadow.querySelector(".reverse-connection").click();
    const d=s.durable();assert.equal(d.connection.markerAtStart,true);
    assert.equal(d.connection.from.selector,"#api");assert.equal(d.connection.to.selector,"#db");
    const preview=s.shadow.querySelector("[data-source-connection] line");assert.equal(preview.style.markerStart,"none");assert.match(preview.style.markerEnd,/copy-/);
    const count=s.posts.length;s.under("cache");s.pointer("pointerdown",200,80,s.shadow.querySelector('[data-endpoint="end"]'));s.pointer("pointermove",360,180);s.pointer("pointercancel",360,180);
    assert.equal(s.posts.length,count);assert.equal(s.shadow.querySelector('[data-endpoint="end"]').getAttribute("cx"),"200");
  } finally {s.close();}
});

test("connection payloads bound geometry, ports and members and never accept executable SVG",()=>{
  const s=setup();try {
    s.select();s.shadow.querySelector(".reverse-connection").click();
    const d=s.posts.find(p=>p.type==="eh:drawing").drawing;
    for(const c of [{...d.connection,path:null},{...d.connection,points:Array(257).fill({x:0,y:0})},{...d.connection,from:{...d.connection.from,port:{x:100,y:0}}},{...d.connection,label:{...d.connection.label,selector:""}},{...d.connection,to:{...d.connection.to,port:null}}])assert.throws(()=>normalizeDrawing({...d,connection:c}));
    const normalized=normalizeDrawing({...d,text:'<script>alert(1)</script>',connection:{...d.connection,html:"unsafe"}});
    assert.equal(normalized.connection.html,undefined);assert.doesNotMatch(drawingSvg(normalized),/<script>/);
  } finally {s.close();}
});

test("Text edits a rerouted native label and Select can still delete that label independently",()=>{
  const s=setup();try {
    s.select();s.shadow.querySelector(".reverse-connection").click();s.durable();
    s.layer.configure({enabled:true,tool:"text"});
    let label=s.shadow.querySelector("[data-source-label]");s.pointer("pointerdown",155,65,label);
    assert.equal(s.shadow.querySelector("textarea").value,"Calls");
    s.shadow.querySelector("textarea").value="Reads";s.layer.flush();
    const d=s.durable();assert.equal(d.text,"Reads");assert.equal(d.connection.reversed,true);
    s.layer.configure({enabled:true,tool:"select"});label=s.shadow.querySelector("[data-source-label]");
    s.pointer("pointerdown",155,65,label);s.pointer("pointerup",155,65);
    assert.equal(s.shadow.querySelectorAll("[data-endpoint]").length,0);
    s.shadow.querySelector(".delete").click();
    const deleted=normalizeDrawing(s.posts.filter(p=>p.type==="eh:drawing").at(-1).drawing);
    assert.deepEqual(deleted.members.map(r=>r.selector),["#label"]);
    assert.equal(s.shadow.querySelector("[data-source-label]").style.visibility,"hidden");
    assert.ok(s.shadow.querySelector("[data-source-connection] line"));
  } finally {s.close();}
});

test("Text editing a node label preserves the individual label rather than all box text",()=>{
  const s=setup();try {
    s.under("api-label");s.layer.configure({enabled:true,tool:"text"});s.pointer("pointerdown",60,75);
    assert.equal(s.shadow.querySelector("textarea").value,"API");
    s.shadow.querySelector("textarea").value="Gateway";s.layer.flush();
    const d=normalizeDrawing(s.posts.find(p=>p.type==="eh:drawing").drawing);
    assert.equal(d.tool,"text");assert.equal(d.start.selector,"#api-label");assert.equal(d.start.quote,"API");
  } finally {s.close();}
});

test("a free reconnection does not attach to the SVG canvas",()=>{
  const s=setup();try {
    s.select();s.under("diagram");
    s.pointer("pointerdown",200,80,s.shadow.querySelector('[data-endpoint="end"]'));s.pointer("pointerup",480,360);
    const d=s.durable();assert.equal(d.connection.to,null);assert.deepEqual(d.connection.points.at(-1),{x:480,y:360});
  } finally {s.close();}
});

test("a dashed diagram divider does not claim a nearby arrow label",()=>{
  const s=setup();try {
    const line=s.doc.createElementNS("http://www.w3.org/2000/svg","line");
    line.setAttribute("x1","0");line.setAttribute("y1","68");line.setAttribute("x2","500");line.setAttribute("y2","68");
    line.style.stroke="#475967";line.style.strokeDasharray="4 3";
    line.getScreenCTM=()=>({a:1,b:0,c:0,d:1,e:0,f:0});line.getBoundingClientRect=()=>({left:0,top:68,width:500,height:0});
    s.doc.getElementById("diagram").append(line);s.select();s.shadow.querySelector(".connection-label").click();
    assert.equal(s.shadow.querySelector("textarea").value,"Calls");
  } finally {s.close();}
});

test("a node's decorative stroke remains part of the box rather than becoming a connection",()=>{
  const s=setup();try {
    const svg=s.doc.getElementById("diagram"),group=s.doc.createElementNS(svg.namespaceURI,"g");group.id="api-node";group.setAttribute("class","node");
    group.append(s.doc.getElementById("api"),s.doc.getElementById("api-label"));
    const icon=s.doc.createElementNS(svg.namespaceURI,"line");icon.id="icon";icon.style.stroke="#475967";
    for(const [name,value] of Object.entries({x1:15,y1:55,x2:25,y2:55}))icon.setAttribute(name,value);
    icon.getScreenCTM=()=>({a:1,b:0,c:0,d:1,e:0,f:0});icon.getBoundingClientRect=()=>({left:15,top:55,width:10,height:0});
    group.append(icon);svg.append(group);group.getBoundingClientRect=s.doc.getElementById("api").getBoundingClientRect;
    s.under("api");s.pointer("pointerdown",20,100);s.pointer("pointerup",40,120);
    const d=normalizeDrawing(s.posts.find(p=>p.type==="eh:drawing").drawing);
    assert.equal(d.tool,"move");assert.equal(d.start.selector,"#api-node");assert.equal(d.box.selector,"#api");
    assert.ok(d.connections.every(c=>c.path.selector!=="#icon"));
  } finally {s.close();}
});

test("arrows attached to sketched boxes follow their movement and Send flushes final geometry",()=>{
  const s=setup();try {
    s.layer.configure({enabled:true,tool:"box"});s.pointer("pointerdown",340,140);s.pointer("pointerup",460,210);
    s.shadow.querySelector("textarea").value="New cache";s.layer.flush();
    const box=s.posts.find(p=>p.type==="eh:drawing");s.layer.saved(box.draftId,"new-box");
    const comments=[{id:"new-box",kind:"drawing",drawing:normalizeDrawing(box.drawing)}];s.layer.restore(comments);
    s.layer.configure({enabled:true,tool:"arrow"});
    s.shadow.querySelector('g[data-drawing="new-box"]').getBoundingClientRect=()=>({left:340,top:140,width:120,height:70});
    s.pointer("pointerdown",445,175);s.under("db");s.pointer("pointerup",210,80);
    const arrow=s.posts.filter(p=>p.type==="eh:drawing").at(-1);assert.equal(arrow.drawing.start.drawingId,"new-box");
    s.layer.saved(arrow.draftId,"sketch");comments.push({id:"sketch",kind:"drawing",drawing:normalizeDrawing(arrow.drawing)});s.layer.restore(comments);
    s.layer.configure({enabled:true,tool:"select"});s.pointer("pointerdown",360,195);s.pointer("pointerup",385,225);
    s.layer.flush();
    const final=s.posts.filter(p=>p.type==="eh:drawing"&&p.id==="sketch").at(-1);
    assert.deepEqual(final.drawing.points[0],{x:470,y:205});assert.equal(final.drawing.start.drawingId,"new-box");
  } finally {s.close();}
});
