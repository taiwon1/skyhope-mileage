import { measure } from "./metrics.js?v=20261228-10";
import { db } from "./firebase.js?v=20261228-10";
import { createRecord,logChange } from "./history.js?v=20261228-10";
import { policy,points } from "./settings.js?v=20261228-10";
import { getStudent,studentList } from "./students.js?v=20261228-10";
import { activityId, validDate, toLocalDate, kstToday } from "./utils.js?v=20261228-10";
import { collection, doc, onSnapshot, query, where, getDocsFromServer, runTransaction }
  from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

const $ = id => document.getElementById("qr-" + id);
const desk = $("desk"), pass = $("pass");
const prefix = "skyhope:1:";
const activity = "주일예배 출석";
const staff = () => window.authState?.isAdmin || window.authState?.isTeacher;
const dateValid = date => validDate(date) && new Date(date + "T12:00:00").getDay() === 0;
let flashTimer;
const feedback = (text, error=false, scan="") => {
  $("feedback").textContent = text;
  $("feedback").classList.toggle("error",error);
  desk.dataset.scan=scan;
  clearTimeout(flashTimer);
  if (scan && scan!=="checking") flashTimer=setTimeout(()=>delete desk.dataset.scan,2100);
};
const message = error => error.code ? "저장 상태를 확인할 수 없어요. 인터넷 연결과 권한을 확인해주세요." : error.message;
export function newToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), n=>n.toString(16).padStart(2,"0")).join("");
}

async function showPass(name, token, valid) {
  const {default: generate} = await import("./qr-generator.js?v=20261228-10");
  if (!valid()) return;
  const qr = generate(0,"M");
  qr.addData(prefix + token);
  qr.make();
  const size = qr.getModuleCount();
  const canvas = $("image");
  canvas.width = canvas.height = (size+8)*12;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "white";
  ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.fillStyle = "black";
  for (let y=0;y<size;y++) for (let x=0;x<size;x++) {
    if (qr.isDark(y,x)) ctx.fillRect((x+4)*12,(y+4)*12,12,12);
  }
  $("owner").textContent = name + " · 출석 QR";
  $("download").href = canvas.toDataURL("image/png");
  pass.showModal();
}
$("hide").onclick = () => pass.close();
pass.onclose = () => {
  $("image").width = 0;
  $("download").removeAttribute("href");
  $("owner").textContent = "";
};
let personalToken;
export function setPass(name, token) {
  if (personalToken !== token) pass.close();
  personalToken = token;
  $("help").textContent = "";
  $("mine").onclick = async () => {
    if (!name || !token) {
      $("help").textContent = "관리자에게 학생 QR 발급을 요청해주세요.";
      return;
    }
    $("mine").disabled=true;
    $("mine").setAttribute("aria-busy","true");
    try { await showPass(name,token,()=>personalToken===token); }
    catch { $("help").textContent = "QR을 불러오지 못했어요. 다시 시도해주세요."; }
    finally { $("mine").disabled=false;$("mine").removeAttribute("aria-busy"); }
  };
}

async function issue(renew) {
  const name = $("roster").value;
  if (!name || !window.authState.isAdmin) return;
  if (renew && !confirm(name + " 학생의 기존 QR과 승인 전 스캔을 무효화하고 새로 발급할까요?")) return;
  stopCamera();
  $("show").disabled = $("renew").disabled = true;
  try {
    const token = await runTransaction(db, async tx=>{
      const ref = doc(db,"students",name);
      const student = (await tx.get(ref)).data();
      if (!student) throw Error("학생 명단을 다시 확인하세요.");
      const secret=doc(db,"qrSecrets",name);
      const current=(await tx.get(secret)).data();
      const reuse=!renew && current?.token && current.version===student.qrVersion;
      const token=reuse?current.token:newToken();
      const version=reuse?current.version:newToken();
      if (student.accountUid) {
        const account = doc(db,"accounts",student.accountUid);
        const linked = (await tx.get(account)).data();
        if (linked?.status !== "approved" || linked.name !== name) throw Error("계정 연결을 확인하세요.");
        if (linked.qrToken !== token) tx.update(account,{qrToken:token});
      }
      if(!reuse) {
        tx.set(secret,{token,version});
        tx.update(ref,{qrToken:null,qrVersion:version});
      }
      return token;
    });
    await showPass(name,token,()=>desk.open && window.authState.isAdmin);
  } catch (error) { feedback(message(error),true); }
  finally { $("show").disabled = $("renew").disabled = false; }
}

let waiting = [], unsubscribe, stopRoster, busy=false;
const allClasses=()=>window.authState?.isAdmin || window.authState?.isManager;
export function canApprove(student) {
  const user=window.authState;
  return allClasses() || !!(user?.isTeacher && user.teacher?.trim() && student?.teacher===user.teacher);
}
export function pendingNames(date) {
  return new Set(waiting.filter(row=>row.date===date).map(row=>row.name));
}
export function approvalQueue() {
  return waiting.filter(row=>canApprove(getStudent(row.name)));
}
export let queueReady=false;
// Preserve the scanning device's wall clock when another device approves later.
export function tabletTime(at) {
  return [at.getHours(),at.getMinutes(),at.getSeconds()].map(n=>String(n).padStart(2,"0")).join(":");
}
function scanTime(row) {
  return row.localTime || new Date(row.scannedAt).toLocaleTimeString("en-GB",{timeZone:"Asia/Seoul",hour12:false});
}
export const isEarly = row => scanTime(row) < (row.cutoff || "10:00")+":00";
const award = row => points[isEarly(row) ? "얼리버드" : activity];
const queueRef = row => doc(db,"attendanceQueue",activityId({ ...row, activity }));
const recordRef = row => doc(db,"records",activityId({ ...row, activity }));
async function existing(date) {
  const snap = await getDocsFromServer(query(collection(db,"records"),where("date","==",date)));
  return new Set(snap.docs.map(d=>d.data()).filter(r=>r.activity===activity).map(r=>r.name));
}
function validate(student,row) {
  if (!student?.qrVersion || student.qrVersion !== row.qrVersion) throw Error("유효하지 않은 QR입니다. 최신 QR을 확인하세요.");
  if (student.mileageStartDate && row.date < student.mileageStartDate) throw Error("등반일 이전에는 출석을 적립할 수 없습니다.");
}
let sound;
function prepareScan(){
  import("https://www.gstatic.com/firebasejs/10.12.0/firebase-functions.js").catch(()=>{});
  if(!document.getElementById("scan-sound").checked)return;
  try{
    sound??=new (window.AudioContext||window.webkitAudioContext)();
    sound.resume().catch(()=>{});
  }catch{}
}
function signalScan(){
  if(!document.getElementById("scan-sound").checked || sound?.state!=="running")return;
  try{
    const tone=sound.createOscillator(), volume=sound.createGain(), now=sound.currentTime;
    tone.frequency.value=760;
    volume.gain.setValueAtTime(.045,now);
    volume.gain.exponentialRampToValueAtTime(.0001,now+.08);
    tone.connect(volume).connect(sound.destination);
    tone.start(now);
    tone.stop(now+.08);
  }catch{}
}
export async function enqueue(code,date,at=new Date(),active=()=>desk.open && date===$("date").value) {
  if (!staff() || !active() || !dateValid(date)) throw Error("출석할 주일을 확인하세요.");
  if (!/^skyhope:1:[a-f0-9]{32}$/.test(code)) throw Error("SkyHope 출석 QR을 보여주세요.");
  const finish=measure("scan");
  try {
    const result=await submitScan(code,date,at,active);
    finish();
    return result;
  } catch(error){
    finish(false);
    throw error;
  }
}
async function submitScan(code,date,at,active){
  const token = code.slice(prefix.length);
  signalScan();
  const {getFunctions,httpsCallable}=await import("https://www.gstatic.com/firebasejs/10.12.0/firebase-functions.js");
  if (!active() || !staff()) throw Error("출석 화면이 변경되었습니다.");
  let response;
  try {
    response=await httpsCallable(getFunctions(undefined,"asia-northeast3"),"scanAttendance")({token,date,localTime:tabletTime(at)});
  } catch(e) {
    if(e.code==="functions/failed-precondition") throw Error(e.message);
    throw e;
  }
  const {name,added:result}=response.data;
  return {name,added:result,result:result?"승인 대기 명단에 추가했습니다.":"이미 승인 대기 중입니다."};
}

async function decide(row,remove,already,choice,expectedRevision=policy.revision) {
  const [outcome]=await decideGroup([{row,choice}],remove,already,expectedRevision);
  if(outcome.error)throw outcome.error;
  return outcome.added;
}

// Read every document before staging any writes. Keep groups small for mobile
// connections and leave room for the per-transaction security rule checks.
function decideGroup(entries,remove,already,expectedRevision) {
  return runTransaction(db,async tx=>{
    const checks=await Promise.all(entries.map(async ({row,choice})=>{
      const ref=queueRef(row),target=recordRef(row);
      const [queue,pupil,record]=await Promise.all([
        tx.get(ref),tx.get(doc(db,"students",row.name)),remove?null:tx.get(target)
      ]);
      return {row,choice,ref,target,current:queue.data(),student:pupil.data(),record};
    }));
    const seen=new Set();
    return checks.map(check=>{
      if(seen.has(check.ref.id))return {added:0};
      seen.add(check.ref.id);
      try { validateDecision(check,remove,expectedRevision); }
      catch(error){return {error};}
      const {row,choice,ref,target,current,record}=check;
      if (row.scanId && current?.scanId!==row.scanId) return {added:0};
      const added=!remove && !record.exists() && !already.has(row.name);
      if(added){
        const early=choice ?? isEarly(current);
        createRecord(tx,target,{name:row.name,date:row.date,activity,earlybird:early,
          pts:points[early?"얼리버드":activity],etcName:"",createdAt:Date.now(),
          ...(row.scanId?{scanTime:scanTime(current)}:{})});
      }
      if(row.scanId)tx.delete(ref);
      return {added:Number(added)};
    });
  });
}
function validateDecision({row,choice,current,student},remove,expectedRevision){
    const manual=!row.scanId && typeof choice==="boolean";
    if (manual && current) throw Error("QR이 접수됐어요. 창을 닫고 노란 이름을 눌러 승인해주세요.");
    if (!manual && !row.scanId) throw Error("출석 요청을 다시 확인해 주세요.");
    if (!manual && current?.scanId !== row.scanId) return;
    if (!staff()) throw Error("교사 권한을 확인하세요.");
    if ((!manual && (current.name!==row.name || current.date!==row.date)) || !canApprove(student))
      throw Error("담당 반 학생만 처리할 수 있습니다.");
    if (remove) return;
    if (!dateValid(row.date)) throw Error("출석 날짜를 확인하세요.");
    if (manual) {
      if (!student || student.mileageStartDate>row.date) throw Error("학생 등록 정보와 등반일을 확인해주세요.");
    } else validate(student,row);
    if (policy.revision!==expectedRevision) throw Error("배점이 바뀌었어요. 다시 선택해주세요.");
}
async function processGroups(items,remove,already,revision,report){
  for(let start=0;start<items.length;start+=3){
    const chunk=items.slice(start,start+3);
    const entries=chunk.map(i=>({row:i.row,choice:i.select?i.select.value==="early":undefined}));
    const outcomes=await decideGroup(entries,remove,already,revision)
      .catch(error=>chunk.map(()=>({error})));
    outcomes.forEach((outcome,j)=>report(chunk[j],outcome,start+j+1));
  }
}

async function correctAttendance(old,earlybird,revision) {
  const ref=doc(db,"records",old._id);
  const rows=await getDocsFromServer(query(collection(db,"records"),where("date","==",old.date)));
  if (rows.docs.some(d=>d.id!==old._id && d.data().activity===activity && d.data().name===old.name))
    throw Error("같은 날 출석이 여러 건입니다. 활동 기록을 먼저 확인해주세요.");
  return runTransaction(db,async tx=>{
    const current=(await tx.get(ref)).data();
    const student=(await tx.get(doc(db,"students",old.name))).data();
    if (!student || !canApprove(student) || !dateValid(old.date) || student.mileageStartDate>old.date)
      throw Error("담당 반과 출석 날짜를 확인해주세요.");
    if (!current || policy.revision!==revision || current.activity!==activity ||
      ["name","date","earlybird","pts","revision","createdAt"].some(k=>current[k]!==old[k]))
      throw Error("기록이나 배점이 바뀌었어요. 다시 열어 확인해주세요.");
    const next={...current,earlybird,pts:points[earlybird?"얼리버드":activity],revision:(current.revision||0)+1};
    tx.set(ref,next);
    logChange(tx,ref,current,next);
    return 1;
  });
}

export function openQuick(name,date,scan,old) {
  const modal=$("quick"), close=$("quick-close"), actions=$("quick-actions"), status=$("quick-status");
  if (busy || modal.open || !canApprove(getStudent(name))) return;
  const revision=policy.revision;
  const type=early=>early?"얼리버드":"일반 출석";
  $("quick-title").textContent=name+(old?" 출석 변경":scan?" 출석 승인":" 출석 등록");
  $("quick-info").textContent=date+" 주일"+(old?" · 현재 "+type(old.earlybird)+" "+old.pts+"P":
    scan?" · QR "+scanTime(scan):" · 출석 유형을 선택해주세요.");
  status.textContent="";
  actions.replaceChildren();
  for (const early of old?[!old.earlybird]:scan?[isEarly(scan),!isEarly(scan)]:[true,false]) {
    const pts=points[early?"얼리버드":activity];
    const action=old?(early?"로 변경":"으로 변경"):"";
    const button=node("button",type(early)+action+" · "+pts+"P"+(scan?" 승인":""));
    if (scan && early===isEarly(scan)) button.prepend(node("small","시간 기준"));
    button.type="button";
    button.onclick=async()=>{
      if (busy) return;
      busy=true;
      close.disabled=true;
      for (const b of actions.children) b.disabled=true;
      status.textContent="저장 중…";
      const finish=measure("single");
      try {
        if (revision!==policy.revision) throw Error("배점이 바뀌었어요. 창을 닫고 다시 선택해주세요.");
        const saved=old?await correctAttendance(old,early,revision):
          await decide(scan || {name,date},false,await existing(date),early,revision);
        finish();
        if (saved) modal.close();
        else {
          actions.replaceChildren();
          status.textContent="이미 처리됐거나 출석 상태가 변경됐어요.";
        }
      } catch(error) {
        finish(false);
        status.textContent=message(error);
      } finally {
        busy=false;
        close.disabled=false;
        for (const b of actions.children) b.disabled=false;
      }
    };
    actions.append(button);
  }
  close.onclick=()=>modal.close();
  modal.oncancel=e=>{if(busy)e.preventDefault();};
  modal.showModal();
}

// Review a fixed set of scan IDs. Later scans must wait for the next review.
export function openBatch(rows) {
  const modal=$("batch"), list=$("batch-list"), save=$("batch-save"), close=$("batch-close");
  const status=$("batch-status"), date=rows[0]?.date, revision=policy.revision;
  if (busy || modal.open || !staff() || !dateValid(date) || !rows.length) return;
  stopCamera();
  $("batch-info").textContent=date+" · "+(allClasses()?"전체 반":"우리 반")+" 대기 "+rows.length+"명";
  list.replaceChildren();
  close.textContent="취소";
  save.hidden=false;
  const items=rows.map(row=>{
    const line=node("div"), info=node("div"), select=node("select");
    const early=isEarly(row), result=node("small");
    info.append(node("strong",row.name),node("small",scanTime(row)+" · "+(early?"얼리버드":"일반")));
    if (allClasses()) info.append(node("small",getStudent(row.name)?.teacher || "반 미지정"));
    select.setAttribute("aria-label",row.name+" 출석 유형");
    select.add(new Option("얼리버드 "+points["얼리버드"]+"P","early"));
    select.add(new Option("일반 "+points[activity]+"P","regular"));
    select.add(new Option("승인 보류","hold"));
    select.value=early?"early":"regular";
    select.onchange=summary;
    line.append(info,select,result);
    list.append(line);
    return {row,select,result,done:false};
  });
  function summary() {
    const pending=items.filter(i=>!i.done);
    const early=pending.filter(i=>i.select.value==="early").length;
    const regular=pending.filter(i=>i.select.value==="regular").length;
    status.textContent="얼리버드 "+early+"명 · 일반 "+regular+"명 · 보류 "+(pending.length-early-regular)+"명";
    save.textContent=(early+regular)+"명 승인";
    save.disabled=early+regular===0;
  }
  summary();
  close.onclick=()=>modal.close();
  modal.oncancel=e=>{if(busy)e.preventDefault();};
  let retry=false;
  save.onclick=async()=>{
    const selected=items.filter(i=>!i.done && i.select.value!=="hold");
    if (busy || !selected.length || !staff()) return;
    busy=save.disabled=close.disabled=true;
    const finish=measure("batch",selected.length,retry);
    for (const i of items) i.select.disabled=true;
    let saved=0, skipped=0, failed=0;
    status.textContent="출석 기록 확인 중…";
    const progress=document.getElementById("batch-progress");
    progress.hidden=false;
    progress.max=selected.length;
    progress.value=0;
    save.setAttribute("aria-busy","true");
    try {
      const already=await existing(date);
      status.textContent="처리 중 0 / "+selected.length;
      await processGroups(selected,false,already,revision,(i,{added,error},count)=>{
        progress.value=count;
        status.textContent="처리 중 "+count+" / "+selected.length;
        if (!error) {
          i.done=true;
          i.result.textContent=added?"승인 완료":"이미 처리되었거나 요청이 변경됐어요.";
          i.result.className="processed";
          if (added) saved++; else skipped++;
        } else {
          failed++;
          i.result.textContent=message(error);
        }
      });
      close.textContent="닫기";
      summary();
      status.textContent=saved+"명 승인 완료"+(skipped?" · "+skipped+"명 건너뜀":"")+
        (failed?" · "+failed+"명 실패":"");
      if (failed) save.textContent=failed+"명 재시도";
      retry=failed>0;
      finish(!retry);
      if (!failed && !skipped && desk.open) {
        feedback(status.textContent);
        modal.close();
      }
      if (items.every(i=>i.done)) save.hidden=true;
    } catch(error) {
      retry=true;
      finish(false);
      summary();
      status.textContent=message(error);
    } finally {
      progress.hidden=true;
      save.removeAttribute("aria-busy");
      busy=close.disabled=false;
      for (const i of items) i.select.disabled=i.done;
      render();
    }
  };
  modal.showModal();
  list.scrollTop=0;
}

async function approve(rows,remove=false) {
  if (busy || !rows.length || !staff()) return;
  const selected = rows.map(row=>({row,early:isEarly(row)}));
  const earlyCount = selected.filter(r=>r.early).length;
  const label = rows.length===1 ? rows[0].name : rows.length+"명";
  const prompt = remove ? label+" 학생을 대기 명단에서 제외할까요?" :
    rows[0].date+" · "+label+" 출석을 확정할까요?\n일반 "+(rows.length-earlyCount)+"명 · 얼리버드 "+earlyCount+"명"+
      (earlyCount ? "\n얼리버드 학생 " + selected.filter(r=>r.early).map(r=>r.row.name).join(", ") : "");
  if (!confirm(prompt)) return;
  busy = true;
  stopCamera();
  $("date").disabled = $("close").disabled = $("camera").disabled = $("upload").disabled = true;
  $("issue").hidden=true;
  render();
  let saved=0, skipped=0;
  const errors=[];
  const finish=remove?()=>{}:measure(selected.length===1?"single":"batch",selected.length);
  try {
    const already = remove ? null : await existing(rows[0].date);
    await processGroups(selected,remove,already,policy.revision,({row},{added,error},count)=>{
      feedback("처리 중 "+count+"/"+selected.length+" · "+row.name);
      if(error)errors.push(row.name+" · "+message(error));
      else if(added)saved++;
      else skipped++;
    });
    const status = remove ? (errors.length ? "제외 실패" : "대기에서 제외했습니다.") :
      saved+"명 적립 완료"+(skipped ? " · 이미 처리된 "+skipped+"명 제외" : "");
    feedback([status,...errors].join(" / "),errors.length>0);
    finish(!errors.length);
  } catch(error) { finish(false);feedback(message(error),true); }
  finally {
    busy=false;
    $("issue").hidden=false;
    $("date").disabled = $("close").disabled = $("camera").disabled = $("upload").disabled = false;
    render();
  }
}

function node(tag,text="",className="") {
  const el=document.createElement(tag);
  el.textContent=text;
  el.className=className;
  return el;
}
function render() {
  const date=$("date").value;
  const scoped=approvalQueue();
  const rows=scoped.filter(row=>row.date===date).sort((a,b)=>b.scannedAt-a.scannedAt);
  const known=new Set(rows.map(r=>r.name));
  for (const row of window.records.recordList) if (row.date===date && row.activity===activity) known.add(row.name);
  const absent=studentList.filter(s=>canApprove(s) && !known.has(s.name) && (!s.mileageStartDate || s.mileageStartDate<=date));
  $("missing").hidden=!dateValid(date)||!window.records.hasRecords(date);
  $("missing").querySelector("summary").textContent="출석 미등록 "+absent.length+"명 · 승인 대기 제외";
  $("missing").querySelector("div").replaceChildren(...absent.map(s=>node("p",[s.name,s.grade,s.teacher].filter(Boolean).join(" · "))));
  const others=[...new Set(scoped.map(row=>row.date).filter(d=>d!==date))].sort().reverse();
  $("count").textContent=(!allClasses() && !window.authState.teacher) ? "담당 반 미지정" : "승인 대기 "+rows.length+"명";
  $("all").disabled=busy || !rows.length || !dateValid(date);
  $("all").onclick=()=>openBatch(rows);
  $("queue").replaceChildren();
  for (const row of rows) {
    const box=node("article"), title=node("div","","qr-line"), actions=node("div","","qr-line");
    const student=getStudent(row.name);
    title.append(node("strong",row.name),node("small",[student.grade,student.teacher,scanTime(row)].filter(Boolean).join(" · ")));
    const type=node("strong",(isEarly(row) ? "얼리버드 " : "일반 ")+award(row)+"P");
    const yes=node("button","승인","btn btn-primary"), no=node("button","제외","btn");
    yes.onclick=()=>approve([row]);
    no.onclick=()=>approve([row],true);
    yes.disabled=busy || !dateValid(date);
    no.disabled=busy;
    const change=node("button","유형 선택","btn");
    change.disabled=yes.disabled;
    change.onclick=()=>openQuick(row.name,date,row);
    actions.append(type,change,yes,no);
    box.append(title,actions);
    $("queue").append(box);
  }
  for (const day of others) {
    const button=node("button",day+" 대기 "+scoped.filter(r=>r.date===day).length+"명","btn");
    button.disabled=busy;
    button.onclick=()=>{ $("date").value=day; $("date").onchange(); };
    $("queue").append(button);
  }
}

const video=$("video"), frame=document.createElement("canvas");
const ctx=frame.getContext("2d",{willReadFrequently:true});
export function decode(source,width,height) {
  if (!width || !height) return;
  const scale=Math.min(1,960/Math.max(width,height));
  frame.width=Math.round(width*scale);
  frame.height=Math.round(height*scale);
  ctx.drawImage(source,0,0,frame.width,frame.height);
  const data=ctx.getImageData(0,0,frame.width,frame.height);
  return window.jsQR(data.data,data.width,data.height,{inversionAttempts:"dontInvert"})?.data;
}
let cameraId=0, timer, scanning=false;
function stopCamera() {
  cameraId++;
  clearTimeout(timer);
  video.srcObject?.getTracks().forEach(track=>track.stop());
  video.srcObject=null;
  video.hidden=true;
  scanning=false;
  $("camera").textContent="카메라 시작";
}
async function camera() {
  if (scanning) return stopCamera();
  if (!dateValid($("date").value)) return feedback("지난 주일 또는 오늘 주일을 선택하세요.",true);
  if (!navigator.mediaDevices?.getUserMedia) return feedback("카메라는 HTTPS 또는 이 컴퓨터의 로컬 주소에서 사용할 수 있어요. QR 이미지도 선택할 수 있습니다.",true);
  const id=++cameraId;
  prepareScan();
  scanning=true;
  $("camera").textContent="카메라 중지";
  feedback("카메라 권한을 허용해주세요.");
  try {
    await import("./qr-reader.js?v=20261228-10");
    if (id!==cameraId) return;
    const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:"environment"}},audio:false});
    if (id!==cameraId) { stream.getTracks().forEach(t=>t.stop()); return; }
    video.srcObject=stream;
    video.hidden=false;
    await video.play();
    if (id!==cameraId) return;
    feedback("학생의 QR을 카메라에 보여주세요.");
    let last="", blank=0;
    async function scan() {
      if (id!==cameraId) return;
      try {
        const code=decode(video,video.videoWidth,video.videoHeight);
        if (!code && ++blank>=3)last="";
        if (code)blank=0;
        if (code && last!==code) {
          last=code;
          feedback("QR 확인 중…",false,"checking");
          const {name,result,added}=await enqueue(code,$("date").value);
          if (id===cameraId) feedback(name+" · "+result,false,added?"received":"duplicate");
        }
      } catch(error) { if (id===cameraId) feedback(message(error),true,"error"); }
      if (id===cameraId) timer=setTimeout(scan,240);
    }
    scan();
  } catch {
    if (id!==cameraId) return;
    stopCamera();
    feedback("카메라를 열 수 없어요. 사용 권한을 확인하거나 QR 이미지를 선택하세요.",true);
  }
}

async function upload() {
  const file=$("file").files[0];
  if (!file || busy) return;
  const url=URL.createObjectURL(file);
  const date=$("date").value;
  $("file").value="";
  $("upload").disabled=true;
  feedback("이미지 확인 중…",false,"checking");
  try {
    await import("./qr-reader.js?v=20261228-10");
    const image=new Image();
    image.src=url;
    await image.decode();
    const code=decode(image,image.naturalWidth,image.naturalHeight);
    if (!code) throw Error("QR을 찾을 수 없어요. 선명한 이미지를 선택하세요.");
    const {name,result,added}=await enqueue(code,date);
    feedback(name+" · "+result,false,added?"received":"duplicate");
  } catch(error) { feedback(message(error),true,"error"); }
  finally { URL.revokeObjectURL(url); $("upload").disabled=busy; }
}

export function initDesk() {
  document.getElementById("scan-sound").onchange=prepareScan;
  document.getElementById("station-start").onclick=()=>{
    if (busy || $("upload").disabled || !staff()) return;
    const date=$("date").value;
    if (!dateValid(date)) return feedback("출석할 주일을 확인하세요.",true);
    if (!confirm(date+" 주일 출석을 시작할까요? 종료하려면 현재 계정의 비밀번호가 필요합니다.")) return;
    stopCamera();
    prepareScan();
    window.dispatchEvent(new CustomEvent("station-start",{detail:date}));
  };
  window.addEventListener("policy-changed",render);
  for (const event of ["records-updated","students-updated"]) window.addEventListener(event,()=>{if(desk.open) render();});
  $("open").onclick=()=>{
    if (!staff()) return;
    const sunday=kstToday();
    sunday.setDate(sunday.getDate()-sunday.getDay());
    $("date").max=toLocalDate();
    $("date").value=document.getElementById("roll-date").value || [sunday.getFullYear(),String(sunday.getMonth()+1).padStart(2,"0"),String(sunday.getDate()).padStart(2,"0")].join("-");
    desk.showModal();
    $("date").onchange();
    if (window.authState.isAdmin) {
      stopRoster=onSnapshot(collection(db,"students"),snap=>{
        const selected=$("roster").value;
        $("roster").replaceChildren(new Option("학생 선택",""));
        for (const student of snap.docs.slice().sort((a,b)=>a.id.localeCompare(b.id,"ko"))) {
          $("roster").add(new Option(student.id,student.id));
        }
        $("roster").value=selected;
      },()=>feedback("학생 목록을 불러오지 못했어요.",true));
    }
  };
  $("date").onchange=()=>{
    if(dateValid($("date").value) && $("date").value<document.getElementById("roll-date").max)
      window.records.ensureHistory();
    stopCamera();
    render();
    if (dateValid($("date").value)) feedback($("date").value+" 출석 · 승인 후 점수가 적립됩니다.");
    else feedback("오늘까지의 일요일만 선택할 수 있습니다.",true);
  };
  $("close").onclick=()=>desk.close();
  desk.oncancel=e=>{if(busy)e.preventDefault();};
  desk.onclose=()=>{ stopCamera(); stopRoster?.(); $("issue").open=false; };
  $("camera").onclick=camera;
  $("upload").onclick=()=>{ stopCamera(); $("file").click(); };
  $("file").onchange=upload;
  $("show").onclick=()=>issue(false);
  $("renew").onclick=()=>issue(true);
  $("migrate").onclick=async()=>{
    if(!window.authState?.isAdmin || !confirm("구버전 학생 명단의 QR을 분리합니다. 기존 구버전 QR은 무효가 되며 학생이 다시 저장해야 합니다. 진행할까요?"))return;
    $("migrate").disabled=true;
    try {
      const {getFunctions,httpsCallable}=await import("https://www.gstatic.com/firebasejs/10.12.0/firebase-functions.js");
      const {data}=await httpsCallable(getFunctions(undefined,"asia-northeast3"),"preparePrivateQr")();
      feedback(`명단 ${data.students}명 정리 · QR ${data.rotated}개 재발급 · 대기 ${data.pending}건 정리`);
    } catch(error){feedback(error.code==="functions/failed-precondition"?error.message:message(error),true);}
    finally {$("migrate").disabled=false;}
  };
  document.addEventListener("visibilitychange",()=>{ if(document.hidden)stopCamera(); });
  window.addEventListener("pagehide",stopCamera);
  window.addEventListener("beforeunload",event=>{
    if (busy) { event.preventDefault(); event.returnValue=""; }
  });
  unsubscribe?.();
  unsubscribe=onSnapshot(query(collection(db,"attendanceQueue"),where("token","==",null)),{includeMetadataChanges:true},snap=>{
    if (snap.metadata?.hasPendingWrites) return;
    waiting=snap.docs.map(d=>d.data());
    queueReady=true;
    window.dispatchEvent(new Event("queue-updated"));
    render();
  },()=>{ waiting=[]; queueReady=false; render(); window.dispatchEvent(new Event("queue-updated")); $("open").textContent="QR 연결 오류"; feedback("승인 목록 연결을 확인하세요.",true); });
}
