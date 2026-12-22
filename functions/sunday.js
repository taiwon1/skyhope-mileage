const {createHash}=require("node:crypto");
const webpush=require("web-push");
const {HttpsError}=require("firebase-functions/v2/https");
const {FieldValue}=require("firebase-admin/firestore");
const staffRoles=["admin","manager","teacher"];
const digest=value=>createHash("sha256").update(value).digest("hex");
const vapidPath="system/webPushKeys";
const data=snap=>snap.docs.map(d=>d.data());

function sunday(now){
  const kst=new Date(now+9*3600000);
  return kst.getUTCDay()===0 && kst.getUTCHours()>=18 ? kst.toISOString().slice(0,10):null;
}

function summary(date,students,records,visits){
  const present=new Map();
  for(const r of records){
    if(r.date===date && r.activity==="주일예배 출석") present.set(r.name,!!(present.get(r.name)||r.earlybird));
  }
  const roster=students.filter(s=>!s.mileageStartDate || s.mileageStartDate<=date);
  const absent=roster.filter(s=>!present.has(s.name)).map(s=>({name:s.name,teacher:s.teacher||"미배정"}));
  const early=roster.filter(s=>present.get(s.name)).length;
  const count=roster.length-absent.length;
  return {date,total:roster.length,count,early,regular:count-early,absent,
    visitors:visits.filter(s=>s.week1===date).length,
    joined:visits.filter(s=>s.graduated && s.week4===date).length};
}

async function publish(db,date,now=Date.now){
  if (!date || sunday(now())!==date) return;
  return db.runTransaction(async tx=>{
    const report=db.doc("sundayReports/"+date),pending=db.doc("sundayPending/"+date);
    if ((await tx.get(report)).exists) return;
    const queue=await tx.get(db.collection("attendanceQueue").where("date","==",date));
    const at=FieldValue.serverTimestamp();
    if(!queue.empty){
      if((await tx.get(pending)).exists || sunday(now())!==date) return;
      tx.create(pending,{date,pending:queue.size,at});
      return "pending";
    }
    const students=await tx.get(db.collection("students"));
    const records=await tx.get(db.collection("records").where("date","==",date));
    const visitors=await tx.get(db.collection("newcomers"));
    if(sunday(now())!==date) return;
    tx.create(report,{...summary(date,data(students),data(records),data(visitors)),at});
    tx.delete(pending);
    return "report";
  });
}

async function register(db,request){
  const uid=request.auth?.uid;
  const {action,subscription:s}=request.data||{};
  const deny=()=>{throw new HttpsError("permission-denied","교직원만 사용할 수 있어요.")};
  if(!uid) deny();
  return db.runTransaction(async tx=>{
    const role=(await tx.get(db.doc("staff/"+uid))).get("role");
    const state=(await tx.get(db.doc("passwordRecovery/"+uid))).data();
    if(!staffRoles.includes(role) || (state && (state.phase!=="done" || request.auth.token.auth_time<=state.after))) deny();
    const keys=db.doc(vapidPath);
    const pair=(await tx.get(keys)).data();
    if(action==="key"){
      if(pair) return {key:pair.publicKey};
      const created=webpush.generateVAPIDKeys();
      tx.create(keys,created);
      return {key:created.publicKey};
    }
    if(!pair || typeof s?.endpoint!=="string" || s.endpoint.length>4096 ||
       !/^https:\/\/(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com|web\.push\.apple\.com)\/[a-zA-Z0-9._~:/?=&%+-]+$/.test(s.endpoint))
      throw new HttpsError("invalid-argument","이 브라우저의 알림 주소를 지원하지 않아요.");
    const ref=db.doc("pushDevices/"+digest(s.endpoint));
    const previous=(await tx.get(ref)).data();
    if(action==="status") return {enabled:previous?.uid===uid};
    if(action==="off"){
      if(previous?.uid===uid) tx.delete(ref);
      return {enabled:false};
    }
    if(action!=="on" || !/^[\w-]{87}$/.test(s.keys?.p256dh||"") || !/^[\w-]{22}$/.test(s.keys?.auth||"")) deny();
    tx.set(ref,{uid,endpoint:s.endpoint,keys:{auth:s.keys.auth,p256dh:s.keys.p256dh}});
    return {enabled:true};
  });
}

function allowed(role,pending){ return pending ? role==="admin":staffRoles.includes(role); }

async function deliver(db,event,pending,now=Date.now,send=webpush.sendNotification){
  const {date}=event.params;
  if(!date || sunday(now())!==date) return;
  const doc=event.data.ref;
  const info=(await doc.get()).data();
  if(!info) return;
  const devices=await db.collection("pushDevices").get();
  if(devices.empty) return;
  const pair=(await db.doc(vapidPath).get()).data();
  if(!pair) return;
  const payload=JSON.stringify({date,pending,body:pending?"아직 처리하지 않은 출석 요청이 있어요.":"전체 "+info.total+"명 중 "+info.count+"명 출석 · 미출석 "+info.absent.length+"명"});
  const tasks=devices.docs.map(async device=>{
    const {uid,endpoint,keys}=device.data();
    const marker=doc.collection("sent").doc(device.id);
    const acquired=await db.runTransaction(async tx=>{
      if(!allowed((await tx.get(db.doc("staff/"+uid))).get("role"),pending)) return false;
      if((await tx.get(device.ref)).get("uid")!==uid || !(await tx.get(doc)).exists) return false;
      const old=(await tx.get(marker)).data();
      if(old?.done) return false;
      if(old?.at>now()-60000) throw Error("Delivery pending");
      tx.set(marker,{at:now()});
      return true;
    });
    if(!acquired || sunday(now())!==date) return;
    try{
      await send({endpoint,keys},payload,{TTL:Math.max(0,Math.floor((Date.parse(date+"T15:00:00Z")-now())/1000)),
        timeout:8000,vapidDetails:{subject:"https://taiwon1.github.io/skyhope-mileage/",...pair}});
    }catch(e){
      if([404,410].includes(e.statusCode)){
        await db.runTransaction(async tx=>{
          if((await tx.get(device.ref)).get("uid")===uid) tx.delete(device.ref);
        });
      }else{
        await marker.delete();
        throw Error("Push delivery failed");
      }
    }
    await marker.set({done:true});
  });
  const results=await Promise.allSettled(tasks);
  if(results.some(r=>r.status==="rejected")) throw Error("Retry undelivered notifications");
}
module.exports={sunday,summary,publish,register,deliver,allowed};
