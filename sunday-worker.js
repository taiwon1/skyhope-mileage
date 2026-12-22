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
