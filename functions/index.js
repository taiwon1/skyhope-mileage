const {randomBytes, createHash}=require("node:crypto");
const {initializeApp}=require("firebase-admin/app");
const {getAuth}=require("firebase-admin/auth");
const {getFirestore}=require("firebase-admin/firestore");
const {onCall,HttpsError}=require("firebase-functions/v2/https");
initializeApp();
const db=getFirestore(), auth=getAuth();
const options={region:"asia-northeast3",maxInstances:2,timeoutSeconds:30};
const digest=value=>createHash("sha256").update(value).digest("hex");
const denied=()=>new HttpsError("permission-denied","계정과 권한을 다시 확인해주세요.");
const invalid=()=>new HttpsError("failed-precondition","아이디와 임시 비밀번호를 확인하거나 재발급을 요청해주세요.");
const validId=id=>typeof id==="string" && /^[^/]{1,128}$/.test(id);
const recovery=uid=>db.collection("passwordRecovery").doc(uid);
const dayMs=24*60*60*1000;

async function identity(tx,uid) {
  const staff=(await tx.get(db.collection("staff").doc(uid))).data();
  if (staff) {
    if (!["teacher","manager"].includes(staff.role)) throw denied();
    return {role:staff.role,name:staff.name};
  }
  const account=(await tx.get(db.collection("accounts").doc(uid))).data();
  if (!account || !["approved","pending"].includes(account.status)) throw denied();
  if (account.status==="approved") {
    const s=await tx.get(db.collection("students").doc(account.name));
    if (s.get("accountUid")!==uid) throw denied();
  }
  return {role:account.status,name:account.name};
}

// Never expose an Auth session to someone presenting just the temporary secret.
exports.issueTemporaryPassword=onCall(options,async request=>{
  const actor=request.auth?.uid;
  const {uid,name,role}=request.data || {};
  const signed=request.auth?.token?.auth_time;
  if (!actor || !validId(uid) || uid===actor || !Number.isInteger(signed) || Date.now()/1000-signed>300) throw denied();
  if ((await db.collection("staff").doc(actor).get()).get("role")!=="admin") throw denied();
  const issuer=await auth.getUser(actor);
  if (issuer.disabled || signed<Date.parse(issuer.tokensValidAfterTime)/1000) throw denied();
  const user=await auth.getUser(uid);
  if (!user.email || user.disabled || !user.providerData.some(p=>p.providerId==="password")) throw denied();
  const temporary="SH-"+randomBytes(18).toString("base64url");
  const hash=digest(temporary), ref=recovery(uid);
  const expires=Date.now()+dayMs;
  await db.runTransaction(async tx=>{
    const admin=await tx.get(db.collection("staff").doc(actor));
    const actorState=(await tx.get(recovery(actor))).data();
    if (admin.get("role")!=="admin" || (actorState && (actorState.phase!=="done" || signed<=actorState.after))) throw denied();
    const target=await identity(tx,uid);
    if (target.role!==role || target.name!==name) throw denied();
    const current=(await tx.get(ref)).data();
    if (current && ["issuing","changing"].includes(current.phase) && Date.now()-current.started<60000)
      throw new HttpsError("aborted","처리 중입니다. 잠시 후 다시 시도해주세요.");
    if(current?.invite) tx.update(db.doc("accounts/"+uid),{invited:false});
    tx.set(ref,{phase:"issuing",actor,started:Date.now(),expires,role,name,hash});
  });
  try {
    await auth.updateUser(uid,{password:randomBytes(32).toString("hex")+"Aa1!"});
    await auth.revokeRefreshTokens(uid);
    await ref.update({phase:"ready"});
    return {temporary,expires};
  } catch {
    throw new HttpsError("unavailable","초기화를 완료하지 못했습니다. 1분 후 재발급해주세요.");
  }
});

exports.changeTemporaryPassword=onCall(options,async request=>{
  const {email,temporary,password}=request.data || {};
  if (typeof temporary!=="string" || !/^SH-[A-Za-z0-9_-]{24}$/.test(temporary) ||
      typeof email!=="string" || email.length>254) throw invalid();
  if (typeof password!=="string" || !/^[0-9]{6,128}$/.test(password))
    throw new HttpsError("invalid-argument","비밀번호는 숫자 6~128자리로 입력해주세요.");
  const hash=digest(temporary);
  const matches=await db.collection("passwordRecovery").where("hash","==",hash).limit(1).get();
  if (matches.empty) throw invalid();
  const ref=matches.docs[0].ref, uid=ref.id;
  const user=await auth.getUser(uid);
  if (user.disabled || user.email?.toLowerCase()!==email.toLowerCase()) throw invalid();
  await db.runTransaction(async tx=>{
    const state=(await tx.get(ref)).data();
    if (state?.phase!=="ready" || state.hash!==hash || state.expires<=Date.now()) throw invalid();
    const target=await identity(tx,uid);
    if (target.name!==state.name || target.role!==state.role) throw invalid();
    tx.update(ref,{phase:"changing",started:Date.now()});
  });
  try {
    await auth.updateUser(uid,{password});
    await auth.revokeRefreshTokens(uid);
    const after=Math.floor(Date.now()/1000);
    // Keep the last issuer and issue time, never retain a redeemed secret.
    await db.runTransaction(async tx=>{
      const state=(await tx.get(ref)).data();
      if (state?.phase!=="changing" || state.hash!==hash) throw invalid();
      if(state.invite) tx.update(db.doc("accounts/"+uid),{invited:false});
      tx.set(ref,{phase:"done",after,changedAt:Date.now(),actor:state.actor,issuedAt:state.issuedAt ?? (state.expires-dayMs)});
    });
    // Firestore rejects tokens with auth_time in the same second as revocation.
    await new Promise(resolve=>setTimeout(resolve,Math.max(0,(after+1)*1000-Date.now())));
    return {changed:true};
  } catch {
    throw new HttpsError("unavailable","변경을 완료하지 못했어요. 관리자에게 재발급을 요청해주세요.");
  }
});
const rollover=require("./rollover");
exports.startAcademicYear=onCall(options,request=>rollover(db,request));
const {onSchedule}=require("firebase-functions/v2/scheduler");
const {onDocumentDeleted,onDocumentCreated}=require("firebase-functions/v2/firestore");
const sunday=require("./sunday");
exports.staffPush=onCall(options,req=>sunday.register(db,req));
exports.sundayAtSix=onSchedule({...options,schedule:"0 18 * * 0",timeZone:"Asia/Seoul",retryCount:3},
  event=>sunday.publish(db,sunday.sunday(Date.parse(event.scheduleTime))));
exports.sundayQueueResolved=onDocumentDeleted({...options,document:"attendanceQueue/{id}",retry:true},
  event=>sunday.publish(db,event.data?.get("date")));
for(const [collection,pending] of [["sundayReports",false],["sundayPending",true]]){
  exports[collection+"Push"]=onDocumentCreated({...options,document:collection+"/{date}",retry:true},
    event=>sunday.deliver(db,event,pending));
}

// Provision a new identity with an unknown password. The invitation grants
// only the right to set a password, never a signed-in session.
exports.issueInvitation=onCall(options,async request=>{
  const actor=request.auth?.uid, signed=request.auth?.token?.auth_time;
  const {login,name,role,teacher="",uid:existing,cancel=false}=request.data||{};
  const duty=request.data?.duty??(teacher?"lead":"general");
  if(typeof cancel!=="boolean" || (cancel && !existing)) throw denied();
  if(!existing && role==="teacher" && (!["lead","assistant","general"].includes(duty) ||
      (duty==="general" ? teacher!=="" : !/^[가-힣a-zA-Z0-9 _-]{1,40}$/.test(teacher)||!teacher.trim())))
    throw new HttpsError("invalid-argument","교사 구분과 담당 반을 확인해주세요.");
  // Invitations use the active admin session. Password resets still require recent sign-in.
  if (!actor || !Number.isInteger(signed) ||
      !["student","teacher","manager"].includes(role) ||
      typeof name!=="string" || !/^[^/<>]{1,40}$/.test(name) || name!==name.trim() ||
      typeof teacher!=="string" || teacher.length>40 ||
      typeof login!=="string" || !/^[a-z0-9]{4,24}$/.test(login) ||
      (existing!==undefined && (!validId(existing)||existing===actor))) throw denied();
  if((await db.doc("staff/"+actor).get()).get("role")!=="admin") throw denied();
  const issuer=await auth.getUser(actor);
  if(issuer.disabled || signed<Date.parse(issuer.tokensValidAfterTime)/1000) throw denied();
  const email=login+"@students.skyhope.example";
  let user;
  try{
    user=existing ? await auth.getUser(existing):await auth.createUser({email,password:randomBytes(32).toString("hex")+"Aa1!"});
  }catch(e){
    if(e.code==="auth/email-already-exists") throw new HttpsError("already-exists","이미 사용 중인 아이디입니다.");
    throw denied();
  }
  if(user.email!==email || user.disabled) throw denied();
  const uid=user.uid,temporary="SH-"+randomBytes(18).toString("base64url");
  const issuedAt=Date.now(),expires=issuedAt+(role==="student"?30:14)*dayMs;
  const ref=recovery(uid),account=db.doc("accounts/"+uid);
  try{
    await db.runTransaction(async tx=>{
      const state=(await tx.get(recovery(actor))).data();
      if((await tx.get(db.doc("staff/"+actor))).get("role")!=="admin" ||
        (state && (state.phase!=="done" || signed<=state.after))) throw denied();
      const old=(await tx.get(ref)).data();
      const previous=(await tx.get(account)).data();
      const targetRole=role==="student"?"approved":role;
      const display={inviteExpiresAt:expires,inviteRole:role};
      if(existing){
        const target=await identity(tx,uid);
        if(!old?.invite || old.phase!=="ready" || previous?.login!==login || target.name!==name || target.role!==targetRole)
          throw new HttpsError("failed-precondition","이미 설정을 마쳤거나 계정이 변경됐어요. 로그인 후에는 비밀번호 초기화를 사용하세요.");
        if(cancel){
          if(old.expires!==request.data.expires || old.expires<=Date.now())throw new HttpsError("failed-precondition","링크가 변경되었거나 만료됐어요.");
          tx.set(ref,{phase:"ready",invite:true,name,role:targetRole,expires:0});
          tx.update(account,{inviteExpiresAt:0});
          return;
        }
        tx.update(account,display);
      }else{
        if(previous || old || (await tx.get(db.doc("staff/"+uid))).exists) throw denied();
        if(role==="student"){
          const target=db.collection("students").doc(name);
          const s=(await tx.get(target)).data();
          if(!s || s.name!==name || s.accountUid || (s.teacher||"")!==teacher)
            throw new HttpsError("failed-precondition","학생의 계정 연결과 담임을 다시 확인해주세요.");
          const secret=db.collection("qrSecrets").doc(name);
          const card=(await tx.get(secret)).data();
          const keep=card?.token && card.version===s.qrVersion;
          const qrToken=keep?card.token:randomBytes(16).toString("hex");
          const version=keep?card.version:randomBytes(16).toString("hex");
          tx.set(secret,{token:qrToken,version});
          tx.update(target,{accountUid:uid,qrToken:null,qrVersion:version});
          tx.create(account,{name,login,status:"approved",qrToken,invited:true,...display});
        }else{
          tx.create(db.doc("staff/"+uid),{name,login,role,teacher});
          tx.create(account,{name,login,status:"staff",previousStatus:"pending",invited:true,duty:role==="teacher"?duty:"manager",...display});
        }
      }
      tx.set(ref,{phase:"ready",invite:true,actor,started:issuedAt,issuedAt,expires,role:targetRole,name,hash:digest(temporary)});
    });
  }catch(e){
    // Only clean up this invocation's fresh, unlinked Auth identity on a confirmed rejection.
    if(!existing && e instanceof HttpsError && !(await account.get()).exists) await auth.deleteUser(uid);
    throw e;
  }
  return cancel?{cancelled:true}:{login,temporary,expires};
});
const scan=require("./scan");
exports.scanAttendance=onCall(options,request=>scan(db,request));

// Class membership comes only from the signed-in student's linked roster row.
exports.getMyClass=onCall(options,async request=>{
  const uid=request.auth?.uid, signed=request.auth?.token?.auth_time;
  if(!uid || !Number.isInteger(signed))throw denied();
  return db.runTransaction(async tx=>{
    const state=(await tx.get(recovery(uid))).data();
    if(state && (state.phase!=="done" || signed<=state.after))throw denied();
    const account=(await tx.get(db.collection("accounts").doc(uid))).data();
    if(account?.status!=="approved" || !validId(account.name))throw denied();
    const student=(await tx.get(db.collection("students").doc(account.name))).data();
    if(student?.accountUid!==uid || student.name!==account.name)throw denied();
    const teacher=student.teacher;
    const grade=student.grade||"";
    if(typeof teacher!=="string" || !teacher.trim())return {grade,teacher:"",friends:[]};
    const rows=await tx.get(db.collection("students").where("teacher","==",teacher));
    const friends=rows.docs.filter(d=>d.id!==account.name && d.get("name")===d.id)
      .map(d=>d.id).sort((a,b)=>a.localeCompare(b,"ko"));
    return {grade,teacher,friends};
  });
});

// Explicit, repeatable upgrade for rosters from before the QR separation.
exports.preparePrivateQr=onCall(options,async request=>{
  const uid=request.auth?.uid, signed=request.auth?.token?.auth_time;
  if(!uid || !Number.isInteger(signed))throw denied();
  return db.runTransaction(async tx=>{
    const staff=await tx.get(db.doc("staff/"+uid));
    const session=(await tx.get(recovery(uid))).data();
    if(staff.get("role")!=="admin" || (session && (session.phase!=="done" || signed<=session.after)))throw denied();
    const roster=await tx.get(db.collection("students"));
    const queue=await tx.get(db.collection("attendanceQueue"));
    const changes=[], versions=new Map();
    for(const student of roster.docs){
      const s=student.data();
      if(s.qrToken===null)continue;
      const link=s.accountUid ? await tx.get(db.collection("accounts").doc(s.accountUid)) : null;
      if(link && (link.get("name")!==student.id || !["approved","staff"].includes(link.get("status"))))
        throw new HttpsError("failed-precondition","학생과 계정 연결을 먼저 확인해주세요.");
      const rotate=!!(s.qrToken || link?.get("qrToken"));
      const card=rotate?{token:randomBytes(16).toString("hex"),version:randomBytes(16).toString("hex")}:null;
      if(card)versions.set(student.id,{old:s.qrToken,version:card.version});
      changes.push(()=>{
        tx.update(student.ref,{qrToken:null,qrVersion:card?.version||null});
        if(card)tx.set(db.collection("qrSecrets").doc(student.id),card);
        if(link && card)tx.update(link.ref,{qrToken:card.token});
      });
    }
    for(const change of changes)change();
    let pending=0;
    for(const row of queue.docs){
      if(row.get("token")===null)continue;
      const card=versions.get(row.get("name"));
      const valid=card?.old && card.old===row.get("token");
      tx.update(row.ref,{token:null,qrVersion:valid?card.version:null});
      pending++;
    }
    return {students:changes.length,rotated:versions.size,pending};
  });
});
