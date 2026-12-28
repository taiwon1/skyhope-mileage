// Exercise the worker offline, including the page and data exclusions.
const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict");
const version=fs.readFileSync("index.html","utf8").match(/scripts\/auth.js\?v=([\w-]+)/)[1];
const scope="https://demo.invalid/site/", handlers={}, responses=new Map();
let trips=0;
vm.runInNewContext(fs.readFileSync("sunday-worker.js","utf8"),{
  self:{registration:{scope},addEventListener:(key,fn)=>handlers[key]=fn},
  caches:{open:async()=>({match:async r=>responses.get(r.url)?.clone(),put:async(r,v)=>responses.set(r.url,v)})},
  fetch:async()=>new Response(String(++trips),{headers:{"Content-Type":"application/javascript"}})
});
function load(url,method="GET"){
  let answer;
  handlers.fetch({request:{url,method},respondWith:p=>answer=p});
  return answer;
}
(async()=>{
  for(const path of ["scripts/auth.js","styles/mobile.css"]){
    const url=scope+path+"?v="+version;
    const first=await load(url);
    assert(first);
    assert.equal(await first.text(),await (await load(url)).text());
    assert.equal(load(url,"POST"),undefined);
    assert.equal(load(url+"&private=1"),undefined);
  }
  assert.equal(trips,2);
  for(const url of [scope+"class.html",scope+"index.html",scope+"scripts/auth.js?v=other",scope+"accounts",
    "https://example.invalid/scripts/auth.js?v="+version])assert.equal(load(url),undefined);
  console.log("PASS static version cache and exclusions");
})().catch(e=>{console.error(e);process.exitCode=1});
