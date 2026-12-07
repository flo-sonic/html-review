import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

test("a newer server replaces an older protocol even when it holds the server lock",async t=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),"human-review-upgrade-"));
  process.env.HUMAN_REVIEW_STATE_DIR=tmp;
  const {SERVER_PROTOCOL}=await import("../src/paths.js");
  const source=[
    'const fs=require("node:fs"),http=require("node:http"),path=require("node:path");',
    'const dir=process.env.HUMAN_REVIEW_STATE_DIR;',
    'const server=http.createServer((req,res)=>{res.setHeader("content-type","application/json");res.end(JSON.stringify({ok:true,pid:process.pid,protocol:'+ (SERVER_PROTOCOL-1)+'}));});',
    'server.listen(0,"127.0.0.1",()=>{fs.writeFileSync(path.join(dir,"server.lock"),String(process.pid));fs.writeFileSync(path.join(dir,"server.json"),JSON.stringify({pid:process.pid,port:server.address().port,protocol:'+(SERVER_PROTOCOL-1)+'}));process.stdout.write("ready");});',
    'process.on("SIGTERM",()=>process.exit(0));process.on("exit",()=>{try{fs.unlinkSync(path.join(dir,"server.lock"));}catch{}});',
  ].join("");
  const old=spawn(process.execPath,["-e",source],{env:process.env,stdio:["ignore","pipe","pipe"]});
  let server;
  t.after(()=>{old.kill();server?.dispose();fs.rmSync(tmp,{recursive:true,force:true});});
  await new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>reject(new Error("legacy fixture did not start")),5000);
    old.stdout.once("data",()=>{clearTimeout(timeout);resolve();});
    old.once("error",reject);
  });
  const {start}=await import("../src/server.js");
  const previous=JSON.parse(fs.readFileSync(path.join(tmp,"server.json")));
  assert.equal(previous.pid,old.pid);
  server=await start(0);
  const health=await (await fetch("http://127.0.0.1:"+server.port+"/health")).json();
  assert.equal(health.protocol,SERVER_PROTOCOL);assert.equal(health.pid,process.pid);
  assert.equal(fs.readFileSync(path.join(tmp,"server.lock"),"utf8"),String(process.pid));
  // Windows has no catchable SIGTERM: the kill is a hard terminate (exit code 1).
  assert.ok(old.exitCode!==null||old.signalCode!==null,"old server should have exited");
});
