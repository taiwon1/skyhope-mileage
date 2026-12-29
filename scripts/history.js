import { db } from "./firebase.js?v=20261228-12";
import { collection, doc, onSnapshot, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import { toLocalDate, attendanceRecords } from "./utils.js?v=20261228-12";
import { initRollover } from "./rollover.js?v=20261228-12";
import { markMove } from "./settings.js?v=20261228-12";

import {getStudent} from "./students.js?v=20261228-12";
export function canAttend(student){
  const user=window.authState;
  return !!(user?.isAdmin || user?.isManager || (user?.isTeacher && user.teacher?.trim() && user.teacher===student?.teacher));
}
export function canManage(row) {
  const user = window.authState;
  if(row?.activity==="주일예배 출석" && !canAttend(getStudent(row.name)))return false;
  return !!row && (user?.isAdmin || (user?.isManager && row.activity!=="새친구 전도") || (user?.isTeacher && user.uid && row.authorUid === user.uid));
}

function describe(row) {
  if (!row) return "";
  const detail = row.earlybird ? "얼리버드" : row.etcName || "";
  return [row.date,row.name,row.activity,detail,row.pts+"P"].filter(Boolean).join(" ");
}

export function logChange(tx,ref,before,after,movedFrom="") {
  markMove(tx,movedFrom,ref.id);
  const {uid,name} = window.authState;
  tx.set(doc(collection(db,"activityLog")),{
    recordId:ref.id, actorUid:uid, actor:name, at:serverTimestamp(),
    action:!before ? "등록" : !after ? "삭제" : "수정",
    before:describe(before), after:describe(after),
    from:before?.date?.slice(0,4) || "", to:after?.date?.slice(0,4) || ""
  });
}

export function createRecord(tx,ref,data) {
  const {uid,name} = window.authState;
  const row = {...data,authorUid:uid,authorName:name};
  tx.set(ref,row);
  logChange(tx,ref,null,row);
}

export function initYears() {
  const el = id => document.getElementById("year-"+id);
  const desk = el("desk");
  let stop, history = [], count = 30, error = false;
  const now = () => toLocalDate().slice(0,4);
  const rollover=initRollover();
  function render() {
    if (!desk.open || !window.authState.isAdmin) return;
    const records = window.records.recordList;
    const years = new Set([now(),...records.map(r=>r.date.slice(0,4)),...history.flatMap(r=>[r.from,r.to])]);
    const last = el("select").value || now();
    el("select").replaceChildren(...[...years].filter(y=>/^\d{4}$/.test(y)).sort().reverse().map(y=>new Option(y+"년",y)));
    el("select").value = years.has(last) ? last : now();
    const year = el("select").value;
    const rows = records.filter(r=>r.date.startsWith(year+"-"));
    const total = rows.reduce((sum,r)=>sum+Number(r.pts||0),0);
    el("stats").textContent = "활동 학생 "+new Set(rows.map(r=>r.name)).size+"명 · 기록 "+rows.length+"건 · 주일 출석 "+attendanceRecords(rows).length+"건 · 총 "+total.toLocaleString("ko-KR")+"P";
    el("csv").disabled = !rows.length;
    const logs = history.filter(r=>r.from===year || r.to===year);
    const list = el("log");
    list.replaceChildren();
    if (error) list.textContent = "변경 이력을 불러오지 못했습니다.";
    else if (!logs.length) list.textContent = "이 연도에 기록된 변경이 없습니다.";
    for (const log of logs.slice(0,count)) {
      const line = document.createElement("article");
      const stamp = document.createElement("strong");
      const date = new Date(log.time);
      stamp.textContent = date.toLocaleString("ko-KR",{timeZone:"Asia/Seoul"})+" · "+log.actor+" · "+log.action;
      const text = document.createElement("div");
      text.textContent = [log.before,log.after].filter(Boolean).join(" → ");
      line.append(stamp,text);
      list.append(line);
    }
    el("more").hidden = logs.length <= count;
  }
  el("open").onclick = async ()=>{
    if (!window.authState.isAdmin) return;
    if(!window.records.hasRecords()){
      el("open").disabled=true;
      document.getElementById("history-loading").hidden=false;
      const ready=await window.records.ensureHistory();
      el("open").disabled=false;
      document.getElementById("history-loading").hidden=true;
      if(!ready || !window.authState.isAdmin || document.body.dataset.view!=="staff")return;
    }
    desk.showModal(); rollover.open();
    count=30;
    render();
    stop=onSnapshot(collection(db,"activityLog"),snap=>{
      error=false;
      history=snap.docs.map(d=>d.data()).map(r=>({...r,time:r.at?.toMillis?.() || Number(r.at) || Date.now()})).sort((a,b)=>b.time-a.time);
      render();
    },()=>{error=true; render();});
  };
  el("close").onclick = ()=>desk.close();
  desk.onclose = ()=>{ stop?.(); rollover.close(); history=[]; el("log").replaceChildren(); };
  el("select").onchange = ()=>{ count=30; render(); };
  el("more").onclick = ()=>{ count+=30; render(); };
  el("csv").onclick = ()=>window.records.exportCSV(el("select").value);
  window.addEventListener("records-updated",render);
  window.addEventListener("students-updated",render);
}
