import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "human-review-drawings-"));
process.env.HUMAN_REVIEW_STATE_DIR = path.join(tmp, "state");
const { start } = await import("../src/server.js");
const drawing = (text = "calls") => ({ tool: "arrow", points: [{ x: 50, y: 70 }, { x: 250, y: 70 }], color: "#e34b39", width: 3, text,
  viewport: { width: 1024, height: 768 }, surface: null,
  start: { selector: "#api", quote: "API", bounds: { x: 10, y: 50, width: 100, height: 60 } },
  end: { selector: "#db", quote: "Database", bounds: { x: 200, y: 50, width: 100, height: 60 } } });

test("drawings persist, ship with other feedback, and revised labels survive an in-flight ack", async (t) => {
  const file = path.join(tmp, "diagram.html"), original = '<html><body><div id="api">API</div><div id="db">Database</div></body></html>';
  fs.writeFileSync(file, original);
  let server = await start(0);
  t.after(() => server.dispose());
  const request = async (route, method = "GET", body) => {
    const response = await fetch('http://127.0.0.1:' + server.port + route, {
      method, headers: { "x-human-review-token": server.token, "content-type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    assert.equal(response.status, 200, await response.clone().text());
    return response.json();
  };
  let opened = await request("/api/session", "POST", { file });
  const route = '/api/page/' + opened.key;
  const clientId = 'draft_' + crypto.randomUUID();
  const added = await request(route + "/comment", "POST", { kind: "drawing", drawing: drawing(), clientId });
  const retried = await request(route + "/comment", "POST", { kind: "drawing", drawing: drawing(), clientId });
  assert.equal(retried.comment.id, added.comment.id, "retrying a lost response does not duplicate a drawing");
  await request(route + "/comment", "POST", { kind: "selection", quote: "API", feedback: "Keep this label" });
  assert.equal(added.page.unsent.comments, 1);
  assert.equal(fs.readFileSync(file, "utf8"), original, "drawings never autosave into source");

  server.dispose(); server = await start(0);
  opened = await request("/api/session", "POST", { file });
  const restored = await request(route);
  assert.equal(restored.comments[0].drawing.text, "calls");
  assert.equal(restored.comments.length, 2);
  await request(route + "/send", "POST", { sessionId: opened.sessionId });
  // A label can still change in a waiting batch, without an extra Send.
  const pending = await request(route + '/comment/' + added.comment.id, "PATCH", { drawing: drawing("queries") });
  assert.equal(pending.delivery, "updated-pending");
  const batch = await request('/api/poll?target=' + encodeURIComponent(file));
  assert.equal(batch.pages[0].comments[0].drawing.text, "queries");
  assert.match(batch.pages[0].comments[0].svg, /queries/);
  assert.match(batch.next_step, /never autosaved/);
  assert.equal(batch.pages[0].comments[1].feedback, "Keep this label");

  const revisionId = 'draft_' + crypto.randomUUID();
  const revised = await request(route + '/comment/' + added.comment.id, "PATCH", { drawing: drawing("reads"), clientId: revisionId });
  const retryRevision = await request(route + '/comment/' + added.comment.id, "PATCH", { drawing: drawing("reads"), clientId: revisionId });
  assert.equal(retryRevision.delivery, "already-saved");
  assert.equal(revised.delivery, "resend");
  const replacement = revised.page.comments.find((c) => c.kind === "drawing");
  assert.notEqual(replacement.id, added.comment.id);
  assert.equal(replacement.sent, false);
  await request(route + "/send", "POST", { sessionId: opened.sessionId });
  const next = await request('/api/poll?ack=1&target=' + encodeURIComponent(file));
  assert.equal(next.pages[0].comments.length, 1);
  assert.equal(next.pages[0].comments[0].drawing.text, "reads");
  const page = await request(route);
  assert.equal(page.comments.length, 1, "only the revised drawing remains after the first ack");

  await request('/api/session/' + opened.sessionId + '/end', "POST", { reason: "ended" });
  const closed = await request('/api/poll?ack=1&target=' + encodeURIComponent(file));
  assert.equal(closed.status, "closed");
  assert.equal((await request(route)).comments.length, 0, "the final ack removes the applied drawing");
});

test("drawing payloads are validated and discarded through the normal review lifecycle", async (t) => {
  const file = path.join(tmp, "invalid.html"), original = "<html><body>Diagram</body></html>";
  fs.writeFileSync(file, original);
  const server = await start(0); t.after(() => server.dispose());
  const request = (route, body) => fetch('http://127.0.0.1:' + server.port + route, {
    method: "POST", headers: { "x-human-review-token": server.token, "content-type": "application/json" }, body: JSON.stringify(body),
  });
  const opened = await (await request("/api/session", { file })).json();
  const route = '/api/page/' + opened.key;
  const invalid = await request(route + "/comment", { kind: "drawing", drawing: { ...drawing(), color: 'red" onload="evil()' } });
  assert.equal(invalid.status, 400);
  const added = await (await request(route + "/comment", { kind: "drawing", drawing: drawing() })).json();
  assert.equal(added.page.comments.length, 1);
  const discarded = await (await request(route + "/discard", {})).json();
  assert.equal(discarded.page.comments.length, 0);
  assert.equal(fs.readFileSync(file, "utf8"), original);
});

test("component moves persist through restart and later deletions survive acknowledgement", async (t) => {
  const file = path.join(tmp, "components.html"), original = '<html><body><div id="api">API</div></body></html>';
  fs.writeFileSync(file, original);
  let server = await start(0); t.after(() => server.dispose());
  const request = async (route, method = "GET", body) => {
    const response = await fetch('http://127.0.0.1:' + server.port + route, { method, headers: { "x-human-review-token": server.token, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
    assert.equal(response.status, 200, await response.clone().text()); return response.json();
  };
  let opened = await request("/api/session", "POST", { file });
  const route = '/api/page/' + opened.key;
  const move = { ...drawing(), tool: "move", text: "", points: [{ x: 10, y: 50 }, { x: 100, y: 200 }], members: [drawing().start] };
  const added = await request(route + '/comment', "POST", { kind: "drawing", drawing: move });
  await request(route + '/send', "POST", { sessionId: opened.sessionId });
  server.dispose(); server = await start(0);
  opened = await request('/api/session', "POST", { file });
  const batch = await request('/api/poll?target=' + encodeURIComponent(file));
  assert.equal(batch.pages[0].comments[0].drawing.tool, "move");
  assert.deepEqual(batch.pages[0].comments[0].drawing.points[1], { x: 100, y: 200 });
  assert.equal(batch.pages[0].comments[0].drawing.members[0].selector, "#api");
  assert.match(batch.next_step, /relocates the selected source item/);
  assert.match(batch.next_step, /individual label or connector, change only its members/);
  const revised = await request(route + '/comment/' + added.comment.id, "PATCH", { drawing: { ...move, tool: "delete" }, clientId: 'draft_' + crypto.randomUUID() });
  assert.equal(revised.delivery, "resend");
  await request(route + '/send', "POST", { sessionId: opened.sessionId });
  const next = await request('/api/poll?ack=1&target=' + encodeURIComponent(file));
  assert.equal(next.pages[0].comments.length, 1);
  assert.equal(next.pages[0].comments[0].drawing.tool, "delete");
  assert.equal(fs.readFileSync(file, "utf8"), original, "neither operation autosaves the preview to source");
  await request('/api/session/' + opened.sessionId + '/end', "POST", { reason: "ended" });
  assert.equal((await request('/api/poll?ack=1&target=' + encodeURIComponent(file))).status, "closed");
  assert.equal((await request(route)).comments.length, 0);
});

test("resize and styled duplicate requests survive restart, revisions and acknowledgement",async t=>{
  const file=path.join(tmp,"layout.html"),original='<svg><g id="api"><rect fill="#36a41d"/><text>API</text></g></svg>';
  fs.writeFileSync(file,original);
  let server=await start(0);t.after(()=>server.dispose());
  const request=async (route,method="GET",body)=>{
    const res=await fetch("http://127.0.0.1:"+server.port+route,{method,headers:{"x-human-review-token":server.token,"content-type":"application/json"},...(body?{body:JSON.stringify(body)}:{})});
    assert.equal(res.status,200,await res.clone().text());return res.json();
  };
  let opened=await request("/api/session","POST",{file}),route="/api/page/"+opened.key;
  const base={...drawing(),text:"",members:[drawing().start],box:{...drawing().start,selector:"#api > rect"},targetBounds:{x:10,y:50,width:160,height:90},points:[{x:10,y:50},{x:10,y:50}]};
  await request(route+"/comment","POST",{kind:"drawing",drawing:{...base,tool:"resize"}});
  const clientId="draft_"+crypto.randomUUID();
  const added=await request(route+"/comment","POST",{kind:"drawing",drawing:{...base,tool:"duplicate",targetBounds:{...base.targetBounds,x:220}},clientId});
  const retry=await request(route+"/comment","POST",{kind:"drawing",drawing:{...base,tool:"duplicate",targetBounds:{...base.targetBounds,x:220}},clientId});
  assert.equal(added.comment.id,retry.comment.id);
  await request(route+"/send","POST",{sessionId:opened.sessionId});
  server.dispose();server=await start(0);opened=await request("/api/session","POST",{file});
  const batch=await request("/api/poll?target="+encodeURIComponent(file));
  assert.deepEqual(batch.pages[0].comments.map(c=>c.drawing.tool),["resize","duplicate"]);
  assert.deepEqual(batch.pages[0].comments[0].drawing.targetBounds,base.targetBounds);
  assert.equal(batch.pages[0].comments[1].drawing.box.selector,"#api > rect");
  const revised={...base,tool:"duplicate",targetBounds:{...base.targetBounds,x:300}};
  await request(route+"/comment/"+added.comment.id,"PATCH",{drawing:revised,clientId:"draft_"+crypto.randomUUID()});
  await request(route+"/send","POST",{sessionId:opened.sessionId});
  const next=await request("/api/poll?ack=1&target="+encodeURIComponent(file));
  assert.equal(next.pages[0].comments.length,1);assert.equal(next.pages[0].comments[0].drawing.targetBounds.x,300);
  assert.equal(fs.readFileSync(file,"utf8"),original);
  await request("/api/session/"+opened.sessionId+"/end","POST",{reason:"ended"});
  assert.equal((await request("/api/poll?ack=1&target="+encodeURIComponent(file))).status,"closed");
  assert.equal((await request(route)).comments.length,0);
});

test("connection reconnection and attached routes survive restart, Send and acknowledgement",async t=>{
  const file=path.join(tmp,"connections.html"),original='<svg><rect id="api"/><rect id="db"/><line id="link"/><text id="label">calls</text></svg>';
  fs.writeFileSync(file,original);let server=await start(0);t.after(()=>server.dispose());
  const request=async(route,method="GET",body)=>{
    const response=await fetch("http://127.0.0.1:"+server.port+route,{method,headers:{"x-human-review-token":server.token,"content-type":"application/json"},...(body?{body:JSON.stringify(body)}:{})});
    assert.equal(response.status,200,await response.clone().text());return response.json();
  };
  let opened=await request("/api/session","POST",{file});const route="/api/page/"+opened.key;
  const base=drawing(),pathRef={selector:"#link",quote:"calls",bounds:{x:50,y:70,width:200,height:0}},label={selector:"#label",quote:"calls",bounds:{x:130,y:55,width:40,height:16}};
  const connection={path:pathRef,points:base.points,originalPoints:base.points,from:{...base.start,port:{x:.4,y:1/3}},to:{...base.end,drawingId:"copied-db",port:{x:.5,y:1/3}},label,labelMembers:[label],text:"queries",reversed:false};
  const edited={...base,tool:"connection",text:"queries",start:pathRef,end:null,members:[pathRef,label],targetBounds:pathRef.bounds,connection};
  const clientId="draft_"+crypto.randomUUID(),added=await request(route+"/comment","POST",{kind:"drawing",drawing:edited,clientId});
  const retried=await request(route+"/comment","POST",{kind:"drawing",drawing:edited,clientId});assert.equal(retried.comment.id,added.comment.id);
  await request(route+"/comment","POST",{kind:"drawing",drawing:{...base,tool:"move",text:"",members:[base.start],connections:[connection]}});
  server.dispose();server=await start(0);opened=await request("/api/session","POST",{file});
  await request(route+"/send","POST",{sessionId:opened.sessionId});
  const batch=await request("/api/poll?target="+encodeURIComponent(file));
  const c=batch.pages[0].comments[0].drawing.connection;assert.equal(c.path.selector,"#link");assert.equal(c.to.drawingId,"copied-db");assert.equal(c.from.port.y,.333333);
  assert.deepEqual(batch.pages[0].comments[1].drawing.connections[0].points,base.points);assert.match(batch.next_step,/final directed route/);
  const revised={...edited,text:"reads",connection:{...connection,text:"reads",reversed:true,points:base.points.toReversed(),from:connection.to,to:connection.from}};
  await request(route+"/comment/"+added.comment.id,"PATCH",{drawing:revised,clientId:"draft_"+crypto.randomUUID()});
  await request(route+"/send","POST",{sessionId:opened.sessionId});
  const next=await request("/api/poll?ack=1&target="+encodeURIComponent(file));
  assert.equal(next.pages[0].comments.length,1);assert.equal(next.pages[0].comments[0].drawing.connection.reversed,true);assert.equal(next.pages[0].comments[0].drawing.text,"reads");
  assert.equal(fs.readFileSync(file,"utf8"),original);
});

test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
