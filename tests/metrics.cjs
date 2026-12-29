// Offline telemetry contract test. Never load a remote SDK or production data.
const fs=require("node:fs"), assert=require("node:assert/strict");
const source=fs.readFileSync("scripts/metrics.js","utf8");
const fields={},events={},storage=new Map(),sent=[];
const field=id=>fields[id]??={};
global.window={addEventListener:(e,f)=>events[e]=f};
global.document={getElementById:field,querySelectorAll:()=>[],addEventListener:(e,f)=>events[e]=f};
global.location=new URL("https://taiwon1.github.io/skyhope-mileage/");
global.localStorage={getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)};
const mock={initializePerformance(_,config){return global.controller=config;},
  trace(_,name){return {record(start,ms,opts){sent.push({name,start,ms,opts});}}}
};
global.loadMock=async()=>mock;
const js=source.replace(/^import .*firebase\.js.*$/m,"const app={};")
  .replace(/import\("https:.*firebase-performance\.js"\)/,"globalThis.loadMock()");
assert(!js.includes("import("));
const flush=()=>new Promise(resolve=>setImmediate(resolve));
(async()=>{
  const {measure}=await import("data:text/javascript;base64,"+Buffer.from(js).toString("base64"));
  const choose=enabled=>{
    field("speed-share").checked=enabled;
    field("speed-share").onchange({currentTarget:field("speed-share")});
  };
  assert.equal(field("speed-login").checked,true);
  location.search="?invite=test";
  measure("scan")();
  await flush();
  assert(!global.controller);
  location.search="";
  const end=measure("batch",7,true);
  end(false);end();
  await flush();
  assert.equal(global.controller.instrumentationEnabled,false);
  assert.equal(sent.length,1);
  assert.equal(sent[0].name,"sky_batch");
  assert.deepEqual(sent[0].opts,{metrics:{failed:1,count:7,retry:1}});
  location.hash="#invite=unused";
  measure("scan")();
  location.hash="";
  const background=measure("tab");
  events.visibilitychange();
  background();
  await flush();
  assert.equal(sent.length,1);
  choose(false);
  assert.equal(storage.get("skyhope-speed-v1-share"),"0");
  events.storage({key:"skyhope-speed-v1-share"});
  assert.equal(field("speed-login").checked,false);
  measure("save")();
  await flush();
  assert.equal(sent.length,1);
  assert.equal(global.controller.dataCollectionEnabled,false);
  const key="skyhope-speed-v1", rows=JSON.parse(storage.get(key));
  assert(Object.values(rows).flat().every(row=>row.length===5 && row.every(Number.isFinite)));
  rows.save.unshift([0,999,0,1,0]);
  storage.set(key,JSON.stringify(rows));
  measure("scan")();
  assert.equal(JSON.parse(storage.get(key)).save.length,1);
  storage.set(key,"broken");
  assert.doesNotThrow(()=>measure("save")());
  choose(true);
  assert.equal(global.controller.dataCollectionEnabled,true);
  localStorage.setItem=()=>{throw Error("blocked")};
  choose(false);
  measure("scan")();
  await flush();
  assert.equal(sent.length,1);
  console.log("PASS default sharing, automatic traces disabled, fixed payload, opt-out, invite exclusion, background, expiry, storage fallback");
})().catch(e=>{console.error(e);process.exitCode=1});
