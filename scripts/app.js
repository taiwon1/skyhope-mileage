import { measure, ready } from "./metrics.js?v=20261228-10";
import { kstToday, validDate, attendanceRecords } from "./utils.js?v=20261228-10";
import { mayView } from "./settings.js?v=20261228-10";
import { approvalQueue, canApprove, pendingNames, queueReady, openQuick, openBatch } from "./qr.js?v=20261228-10";
import { studentList } from "./students.js?v=20261228-10";
/**
 * app.js
 * 앱 진입점 — 탭 전환, 전체 초기화
 */

import { startListener as startNewcomers } from "./newcomer.js?v=20261228-10";
import { startListener as startRecords  } from "./records.js?v=20261228-10";
import { startListener as startStudents } from "./students.js?v=20261228-10";
import { startListener as startNotices  } from "./notice.js?v=20261228-10";
export { showAlert } from "./utils.js?v=20261228-10";

// ── 탭 전환 ──────────────────────────────────────────────
let navigation=0;
async function showTab(id) {
  if (!window.authState.isAdmin && !window.authState.isTeacher) return;
  if (["summary", "ranking"].includes(id) && !mayView(id)) return;
  if (id === "attend" && !window.authState?.isAdmin && !window.authState?.isTeacher) return;
  const request=++navigation;
  const finish=measure("tab");
  const loading=document.getElementById("history-loading");
  loading.hidden=true;
  if(id!=="home" && !window.records.hasRecords()){
    loading.hidden=false;
    const ok=await window.records.ensureHistory();
    if(request!==navigation)return;
    loading.hidden=true;
    if(!ok || document.body.dataset.view!=="staff"){finish(false);return;}
  }
  // 섹션
  document.querySelectorAll(".section").forEach(s => s.classList.remove("active"));
  document.getElementById("tab-" + id).classList.add("active");

  document.querySelectorAll("nav [data-tab]").forEach(button => {
    const selected = button.dataset.tab === id;
    button.classList.toggle("active", selected);
    if (selected) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
  if (id === "home") renderHome();

  // 렌더
  if (id === "summary") window.summary.render();
  if (id === "ranking") window.ranking.render();
  if (id === "notice")  { window.notice.render(); window.notice.initDate(); }
  if (id === "newcomer") { window.newcomer.render?.(); window.newcomer.populateGuideSelect?.(); }
  if (id === "attend")  { window.attendance.render(); window.attendance.renderPersonSearch(); }

  // 스크롤 맨 위로
  window.scrollTo({ top: 0, behavior: "instant" });
  requestAnimationFrame(()=>{if(request===navigation)finish();});
}

function recentSunday() {
  const date = kstToday();
  date.setDate(date.getDate() - date.getDay());
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2,"0"), String(date.getDate()).padStart(2,"0")].join("-");
}

let rosterReady=false, recordsReady=false, selectedSunday="";
const homeDate=()=>selectedSunday || recentSunday();
function selectSunday(date) {
  if (!validDate(date) || date<"1900-01-07" || new Date(date+"T12:00:00").getDay()!==0) {
    alert("오늘까지의 일요일을 선택해주세요.");
  } else selectedSunday=date===recentSunday()?"":date;
  if(selectedSunday && !window.records.hasRecords(selectedSunday))window.records.ensureHistory();
  renderHome();
}
function shiftSunday(days) {
  const sunday=new Date(homeDate()+"T00:00:00Z");
  sunday.setUTCDate(sunday.getUTCDate()+days);
  selectSunday(sunday.toISOString().slice(0,10));
}
function renderHome() {
  const date = homeDate();
  const picker=document.getElementById("roll-date");
  picker.max=recentSunday();
  picker.value=date;
  document.getElementById("roll-label").textContent=date.replaceAll("-",".")+" (일)";
  document.getElementById("roll-next").disabled=date>=picker.max;
  document.getElementById("roll-prev").disabled=date<=picker.min;
  const {isManager,isAdmin,teacher}=window.authState;
  const all=isManager || isAdmin;
  const roster=studentList.filter(s=>!s.mileageStartDate || s.mileageStartDate<=date);
  const attendance = attendanceRecords(window.records.recordList).filter(row => row.date === date);
  const early = attendance.filter(row => row.earlybird).length;
  const [, month, day] = date.split("-");
  document.getElementById("sunday-title").textContent = Number(month) + "월 " + Number(day) + "일 주일 출석";
  document.getElementById("sunday-count").textContent = attendance.length + "명";
  document.getElementById("sunday-detail").textContent = "얼리버드 " + early + "명   ·   일반 " + (attendance.length - early) + "명";
  const roll=document.getElementById("roll-body");
  const loading=!queueReady || !rosterReady || !recordsReady || !window.records.hasRecords(date);
  roll.classList.toggle("skeleton",loading);
  roll.setAttribute("aria-busy",String(loading));
  if (loading) {
    document.getElementById("sunday-count").textContent="확인 중";
    document.getElementById("sunday-detail").textContent="";
    roll.textContent="반별 출석 정보를 확인하고 있어요.";
    return;
  }
  const present=new Map(attendance.map(r=>[r.name,r]));
  const awaiting=pendingNames(date);
  const pending=new Map(approvalQueue().filter(r=>r.date===date && !present.has(r.name)).map(r=>[r.name,r]));
  const qr=document.getElementById("qr-open");
  qr.textContent="QR 출석"+(pending.size ? " · "+pending.size : "");
  qr.setAttribute("aria-label","QR 출석 · "+date+" 승인 대기 "+pending.size+"명");
  roll.replaceChildren();
  function add(parent,tag,text,cls="") {
    const el=document.createElement(tag);
    el.className=cls;
    el.textContent=text;
    parent.append(el);
    return el;
  }
  if (pending.size) {
    const batch=add(roll,"button",(all?"전체":"우리 반")+" 대기 "+pending.size+"명 일괄처리","roll-batch");
    batch.type="button";
    batch.setAttribute("aria-haspopup","dialog");
    batch.onclick=()=>openBatch([...pending.values()]);
  }
  const head=add(roll,"div","","roll-head");
  if (selectedSunday) add(head,"button","최근 주일","roll-today").onclick=()=>selectSunday(recentSunday());
  const groups=new Map();
  const labels={present:"출석",pending:"승인 대기",absent:"미출석"};
  const counts={present:0,pending:0,absent:0};
  for (const s of roster) {
    const key=s.teacher || "반 미지정";
    if (!groups.has(key)) groups.set(key,[]);
    const status=present.has(s.name)?"present":awaiting.has(s.name)?"pending":"absent";
    groups.get(key).push({name:s.name,status,interactive:canApprove(s)});
    counts[status]++;
  }
  for (const [key,label] of Object.entries(labels)) add(head,"span",label+" "+counts[key],key);
  if (!groups.size) add(roll,"div","등록된 학생이 없어요.");
  const own=key=>!all && key===teacher;
  for (const [key,members] of [...groups].sort(([a],[b])=>Number(own(b))-Number(own(a)) || a.localeCompare(b,"ko"))) {
    const row=add(roll,"div","",own(key)?"roll-row my-class":"roll-row");
    const title=add(row,"strong",key);
    if (own(key)) add(title,"small","우리 반");
    const list=add(row,"div","");
    for (const {name,status,interactive} of members) {
      const chip=add(list,interactive?"button":"span",name,status);
      if (!interactive) chip.setAttribute("role","img");
      else {
        chip.type="button";
        chip.setAttribute("aria-haspopup","dialog");
        if (status==="pending") add(chip,"b","승인");
        chip.onclick=()=>openQuick(name,date,pending.get(name),present.get(name));
      }
      chip.setAttribute("aria-label",name+" "+(interactive?({absent:"출석 등록",present:"출석 유형 변경",pending:"QR 출석 승인"})[status]:labels[status]));
    }
  }
  if(document.body.dataset.view==="staff")ready("staff_login");
}

function openAttendance() {
  const activity = document.getElementById("in-activity");
  const date = document.getElementById("in-date");
  if (activity.disabled) return showTab("record");
  if (activity.value !== "주일예배 출석" || date.value !== homeDate()) {
    const selected = document.querySelector('#tab-record input[type="checkbox"]:checked');
    if (selected && !confirm("선택한 학생을 초기화하고 "+homeDate()+" 출석을 열까요?")) return;
    document.querySelectorAll('#tab-record input[type="checkbox"]').forEach(input => input.checked = false);
    date.value = homeDate();
    activity.value = "주일예배 출석";
    window.records.onActivityChange();
  }
  showTab("record");
}

// ── 필터 접기/펼치기 ─────────────────────────────────────
function toggleFilter(targetId) {
  const el  = document.getElementById(targetId);
  const btn = el?.previousElementSibling;
  if (!el) return;
  const collapsed = el.classList.toggle("collapsed");
  if (btn && btn.classList.contains("filter-toggle-btn")) {
    btn.textContent = collapsed ? "상세 필터" : "필터 닫기";
  }
}

// ── 초기화 ────────────────────────────────────────────────
export function init() {
  document.getElementById("roll-date").onchange=e=>selectSunday(e.target.value);
  document.getElementById("roll-prev").onclick=()=>shiftSunday(-7);
  document.getElementById("roll-next").onclick=()=>shiftSunday(7);
  document.querySelectorAll("[data-tab]").forEach(button => {
    button.onclick = () => showTab(button.dataset.tab);
  });
  document.getElementById("quick-attend").onclick = openAttendance;
  document.getElementById("quick-accounts").onclick = () => {
    if (!window.authState.isAdmin) return;
    document.getElementById("accounts").open = true;
    showTab("students");
  };
  document.getElementById("in-date").defaultValue = recentSunday();
  const now       = kstToday();
  const thisMonth = now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0");
  document.getElementById("sel-month").value = thisMonth;

  window.addEventListener("students-updated",()=>{rosterReady=true; renderHome();});
  window.addEventListener("queue-updated",renderHome);
  document.addEventListener("visibilitychange",()=>{if(!document.hidden)renderHome();});
  startRecords(() => {
    recordsReady=true;
    renderHome();
    if (document.getElementById("tab-summary").classList.contains("active"))
      window.summary.render();
    if (document.getElementById("tab-ranking").classList.contains("active"))
      window.ranking.render();
    if (document.getElementById("tab-notice").classList.contains("active"))
      window.notice.render();
    if (document.getElementById("tab-attend")?.classList.contains("active"))
      window.attendance.render();
    // records 업데이트 시 학생 칩 미출석 상태 갱신
    if (window.students && window.students.rerender)
      window.students.rerender();
  },recentSunday());
  renderHome();
  startStudents();
  startNotices();
  startNewcomers();


}

window.app = { showTab, toggleFilter };
