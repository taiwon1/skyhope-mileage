const {randomBytes}=require("node:crypto");
const {HttpsError}=require("firebase-functions/v2/https");
const fail=message=>{throw new HttpsError("failed-precondition",message)};

module.exports=async function scan(db,request){
  const uid=request.auth?.uid, signed=request.auth?.token?.auth_time;
  const {token,date,localTime}=request.data||{};
  const deny=()=>{throw new HttpsError("permission-denied","교직원 권한을 확인해주세요.")};
  if(!uid || !Number.isInteger(signed)) deny();
  if(typeof token!=="string" || !/^[a-f0-9]{32}$/.test(token)) fail("유효하지 않은 QR입니다.");
  const day=new Date(date+"T00:00:00Z");
  if(typeof date!=="string" || !/^\d{4}-\d\d-\d\d$/.test(date) || day.getUTCDay()!==0 ||
     day.toISOString().slice(0,10)!==date || day.getTime()>Date.now()+32400000 ||
     typeof localTime!=="string" || !/^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(localTime)) fail("출석할 주일과 시간을 확인해주세요.");
  return db.runTransaction(async tx=>{
    const role=(await tx.get(db.doc("staff/"+uid))).get("role");
    const session=(await tx.get(db.doc("passwordRecovery/"+uid))).data();
    if(!["admin","manager","teacher"].includes(role) || (session && (session.phase!=="done" || signed<=session.after)))deny();
    const match=await tx.get(db.collection("qrSecrets").where("token","==",token).limit(2));
    if(match.size!==1)fail("등록되지 않았거나 만료된 QR입니다.");
    const name=match.docs[0].id;
    const s=(await tx.get(db.collection("students").doc(name))).data();
    if(!s || !s.qrVersion || s.qrVersion!==match.docs[0].get("version"))fail("만료된 QR입니다.");
    if(s.mileageStartDate>date)fail("등반일 이전에는 출석을 적립할 수 없습니다.");
    const records=await tx.get(db.collection("records").where("date","==",date));
    const activity="주일예배 출석";
    if(records.docs.some(d=>d.get("activity")===activity && d.get("name")===name))fail(name+" · 이미 출석했습니다.");
    const id="activity-"+encodeURIComponent(JSON.stringify([name,date,activity,""]));
    const ref=db.collection("attendanceQueue").doc(id);
    if((await tx.get(ref)).get("qrVersion")===s.qrVersion)return {name,added:false};
    const cutoff=(await tx.get(db.doc("system/settings"))).get("cutoff")||"10:00";
    tx.set(ref,{name,date,localTime,cutoff,token:null,qrVersion:s.qrVersion,scanId:randomBytes(16).toString("hex"),scannedAt:Date.now()});
    return {name,added:true};
  });
};
