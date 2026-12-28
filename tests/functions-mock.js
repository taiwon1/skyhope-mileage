// Only served in the isolated browser fixtures. Never issues a real credential.
export const getFunctions=()=>({});
export const httpsCallable=(_,name)=>async data=>{
  if(name==="getMyClass"){
    const {students,accounts}=window.__db.state;
    const uid=JSON.parse(sessionStorage.getItem("test-user")).uid;
    const me=students[accounts[uid].name];
    if(me.accountUid!==uid)throw Error("연결 확인");
    const friends=Object.values(students).filter(s=>me.teacher && s.teacher===me.teacher && s.name!==me.name).map(s=>s.name);
    return {data:{teacher:me.teacher||"",grade:me.grade||"",friends}};
  }
  if(name==="scanAttendance"){
    const {state,emit}=window.__db;
    const {token,date,localTime}=data;
    const student=Object.keys(state.qrSecrets||{}).find(n=>state.qrSecrets[n].token===token);
    if(!student)throw Error("만료된 QR입니다.");
    const qrVersion=state.qrSecrets[student].version,activity="주일예배 출석";
    if(Object.values(state.records||{}).some(r=>r.name===student&&r.date===date&&r.activity===activity))throw Error("이미 출석했습니다.");
    const key="activity-"+encodeURIComponent(JSON.stringify([student,date,activity,""]));
    const queue=state.attendanceQueue||={};
    const added=queue[key]?.qrVersion!==qrVersion;
    if(added)queue[key]={name:student,date,localTime,qrVersion,token:null,cutoff:state.system?.settings?.cutoff||"10:00",scanId:crypto.randomUUID(),scannedAt:Date.now()};
    emit();return {data:{name:student,added}};
  }
  if(name==="issueInvitation" && window.authState?.isAdmin)
    return {data:{login:data.login,expires:Date.now()+(data.role==="student"?30:14)*86400000,temporary:"SH-"+"x".repeat(24)}};
  if(name==="startAcademicYear" && window.authState?.isAdmin){
    const {state,emit}=window.__db;
    const {year,rows}=data;
    if(year!==(state.system?.academicYear?.year??2026)+1) throw Error("이미 전환됨");
    if(Object.keys(state.attendanceQueue||{}).length)
      throw Object.assign(Error("QR 출석 대기 내역을 먼저 처리해주세요."),{code:"functions/failed-precondition"});
    let graduates=0;
    for(const [student,grade,,uid] of rows){
      if(grade==="3학년"){
        graduates++;
        delete state.students[student];
        if(uid) state.accounts[uid]={name:student,status:"graduated"};
      } else state.students[student].grade=grade==="1학년"?"2학년":"3학년";
    }
    state.system||={};
    state.system.academicYear={year,graduates,promoted:rows.length-graduates};
    emit();
    return {data:state.system.academicYear};
  }
  if(name==="issueTemporaryPassword" && window.authState?.isAdmin) {
    const temporary="SH-"+Array.from(crypto.getRandomValues(new Uint8Array(12)),b=>b.toString(16).padStart(2,"0")).join("");
    return {data:{temporary,expires:Date.now()+86400000}};
  }
  if(name==="changeTemporaryPassword" && data.temporary==="SH-"+"x".repeat(24)) return {data:{changed:true}};
  throw Error("테스트 전용");
};
