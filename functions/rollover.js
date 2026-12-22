const {HttpsError}=require("firebase-functions/v2/https");
const {FieldValue}=require("firebase-admin/firestore");
const {isDeepStrictEqual}=require("node:util");
const fail=message=>{throw new HttpsError("failed-precondition",message)};
const grades=new Map([["1학년","2학년"],["2학년","3학년"],["3학년","졸업"]]);

// Read the complete roster in the same transaction as the archive and updates.
// Never trust a destination grade or a deletion list from the client.
module.exports=async function rollover(db,request) {
  const uid=request.auth?.uid;
  const {year,rows}=request.data||{};
  const denied=()=>{throw new HttpsError("permission-denied","최고관리자만 승인할 수 있어요.")};
  if (!uid || !Number.isInteger(request.auth.token?.auth_time)) denied();
  const today=new Date(Date.now()+9*3600000);
  const limit=today.getUTCFullYear()+1;
  return db.runTransaction(async tx=>{
    const staff=await tx.get(db.doc("staff/"+uid));
    const recovery=(await tx.get(db.doc("passwordRecovery/"+uid))).data();
    if (staff.get("role")!=="admin" || (recovery && (recovery.phase!=="done" || request.auth.token.auth_time<=recovery.after))) denied();
    const clock=db.doc("system/academicYear");
    const previous=(await tx.get(clock)).data()?.year??2026;
    if (!Number.isInteger(year) || year!==previous+1 || year>limit) fail("이미 승인된 학년도이거나 시작할 수 없는 연도예요.");
    const roster=await tx.get(db.collection("students"));
    const expected=roster.docs.map(d=>{
      const s=d.data();
      if (!grades.has(s.grade) || d.id!==s.name) fail("학생 관리에서 이름과 학년을 확인해주세요.");
      return [s.name,s.grade,s.teacher||"",s.accountUid||""];
    }).sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0);
    if (!expected.length || !isDeepStrictEqual(rows,expected)) fail("명단이 변경됐어요. 최신 명단을 다시 검토해주세요.");
    const queue=await tx.get(db.collection("attendanceQueue").limit(1));
    if (!queue.empty) fail("QR 출석 대기 내역을 승인하거나 제외한 뒤 다시 진행해주세요.");
    const accounts=await tx.get(db.collection("accounts"));
    const linked=new Map(accounts.docs.map(d=>[d.id,d]));
    const snapshot=[];
    let graduates=0;
    for (const d of roster.docs) {
      const {name,grade,teacher,accountUid}=d.data();
      const next=grades.get(grade);
      snapshot.push({name,grade,next,teacher:teacher||"",accountUid:accountUid||""});
      if (next!=="졸업") {
        tx.update(d.ref,{grade:next});
        continue;
      }
      graduates++;
      if (accountUid) {
        const account=linked.get(accountUid);
        if (!account || account.get("name")!==name || !["approved","staff"].includes(account.get("status")))
          fail(name+" 학생의 계정 연결을 확인해주세요.");
        const change=account.get("status")==="staff"?{previousStatus:"graduated"}:{status:"graduated"};
        tx.update(account.ref,{...change,qrToken:FieldValue.delete()});
      }
      // Records are keyed by name. Reserve it to prevent another student inheriting history.
      tx.create(db.collection("alumni").doc(name),{year:previous});
      tx.delete(db.collection("qrSecrets").doc(name));
      tx.delete(d.ref);
    }
    const result={year,graduates,promoted:roster.size-graduates};
    tx.create(db.doc("yearArchives/"+previous),{...result,rows:snapshot,actor:uid,at:FieldValue.serverTimestamp()});
    tx.set(clock,{...result,actor:uid,at:FieldValue.serverTimestamp()});
    return result;
  });
};
