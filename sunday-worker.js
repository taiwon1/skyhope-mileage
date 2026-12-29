const prefix="skyhope-static-"+self.registration.scope+"@";
const version="20261228-10";
const cacheName=prefix+version;
self.addEventListener("activate",event=>{
  event.waitUntil(caches.keys().then(keys=>Promise.all(keys
    .filter(key=>key.startsWith(prefix)&&key!==cacheName).map(key=>caches.delete(key)))));
});
self.addEventListener("fetch",event=>{
  const req=event.request, scope=self.registration.scope;
  if(req.method!=="GET" || !req.url.startsWith(scope))return;
  const path=req.url.slice(scope.length).split("?")[0];
  if(!/^(scripts\/[\w-]+\.js|styles\/[\w-]+\.css)$/.test(path) || req.url!==scope+path+"?v="+version)return;
  event.respondWith((async()=>{
    const cache=await caches.open(cacheName).catch(()=>null);
    const cached=await cache?.match(req).catch(()=>null);
    if(cached)return cached;
    const result=await fetch(req);
    if(cache && result.ok && !result.redirected && /javascript|text\/css/i.test(result.headers.get("content-type")))
      await cache.put(req,result.clone()).catch(()=>{});
    return result;
  })());
});

self.addEventListener("push",event=>{
  const {date,pending,body}=event.data.json();
  if(new Date(Date.now()+9*3600000).toISOString().slice(0,10)!==date)return;
  event.waitUntil(self.registration.showNotification(pending?"SkyHope · 출석 승인 필요":"SkyHope · 주일 출석 요약",
    {body,tag:"skyhope-"+date,data:{date}}));
});
self.addEventListener("notificationclick",event=>{
  event.notification.close();
  event.waitUntil(self.clients.openWindow(new URL("./index.html#sunday",self.registration.scope).href));
});
