/**
 * records.js
 * 활동 기록 CRUD
 * [신규] 반별 학생 필터 입력폼 + 여러 명 한번에 등록 (체크박스)
 */

import { measure } from "./metrics.js?v=20261228-12";
import { rememberActivity } from "./refresh.js?v=20261228-12";
import { db } from "./firebase.js?v=20261228-12";
import {
  collection,
  doc,
  getDocsFromServer,
  where,
  onSnapshot,
  query,
  runTransaction,
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

import { showAlert, validDate, activityId, escapeHTML, csvCell, listenerError, toLocalDate } from "./utils.js?v=20261228-12";
import { studentList } from "./students.js?v=20261228-12";
import { canAttend, canManage, createRecord, logChange } from "./history.js?v=20261228-12";

import {points as POINTS} from "./settings.js?v=20261228-12";

const BADGE = {
  "금요기도회 참석": "badge-purple",
  "주일예배 찬양팀 섬김": "badge-green",
  "주일예배 안내팀 섬김": "badge-green",
  "주일예배 출석": "badge-blue",
  대표기도: "badge-gold",
  "새친구 전도": "badge-red",
  "기타 활동": "badge-teal",
};

const PAGE_SIZE = 20;

export let recordList = [];
let currentPage = 1;
let filteredCache = [];

// ══════════════════════════════════════════════════════════
//  입력 폼 UI
// ══════════════════════════════════════════════════════════

// ── 활동 선택 변경 ────────────────────────────────────────
function onActivityChange() {
  const v = document.getElementById("in-activity").value;
  const isAttend    = v === "주일예배 출석";
  const isEtc       = v === "기타 활동";
  const isNewcomer  = v === "새친구 전도";

  // 기타 활동
  document.getElementById("extra-row").style.display = isEtc ? "flex" : "none";

  // 새친구 전도
  document.getElementById("newcomer-row").style.display = isNewcomer ? "block" : "none";
  if (isNewcomer) {
    populateNewcomerSelects();
  } else {
    document.getElementById("in-newcomer-select").value = "";
    document.getElementById("in-referrer-select").value = "";
  }

  // 주일예배 출석 — 분리 UI 전환
  document.getElementById("student-checkbox-wrap").style.display = isAttend ? "none" : "block";
  document.getElementById("attend-split-wrap").style.display     = isAttend ? "block" : "none";

  const filter=document.getElementById("in-filter-teacher");
  if(isAttend) renderAttendSplit();
  else if(filter.disabled) {
    filter.disabled=false;
    filter.value="";
    onInputClassChange();
  }
}

// ── 주일예배 출석 분리 렌더 ─────────────────────────────────
function renderAttendSplit() {
  const filter=document.getElementById("in-filter-teacher");
  const user=window.authState;
  filter.disabled=!!(user.isTeacher && !user.isManager && !user.isAdmin);
  if(filter.disabled) filter.value=user.teacher||"";
  const teacher=filter.value;
  const grade   = document.getElementById("in-filter-grade").value;

  let filtered = studentList.filter(canAttend);
  if (teacher) filtered = filtered.filter(s => s.teacher === teacher);
  if (grade)   filtered = filtered.filter(s => s.grade   === grade);

  const makeChips = (wrapId, name_prefix) => {
    const wrap = document.getElementById(wrapId);
    if (!filtered.length) {
      wrap.textContent=filter.disabled && !user.teacher?"담당 반이 없는 교사는 출석을 조회하고 일반 활동을 등록할 수 있어요.":"해당 조건의 학생이 없습니다";
      return;
    }
    wrap.innerHTML = `
      <div class="student-chip-grid">
        <label class="stu-check-all">
          <input type="checkbox" id="cb-all-${name_prefix}"
            onchange="window.records.toggleAttendGroup('${name_prefix}', this.checked)" />
          <span>전체 선택</span>
        </label>
        ${filtered.map(s => `
          <label class="stu-check-item" id="chip-${name_prefix}-${s.name}">
            <input type="checkbox" name="cb-${name_prefix}" value="${s.name}"
              onchange="window.records.onAttendChipChange('${name_prefix}', '${s.name}', this.checked)" />
            <span>${s.name}</span>
          </label>`).join("")}
      </div>`;
  };

  makeChips("earlybird-checkbox-wrap", "early");
  makeChips("normal-checkbox-wrap",    "normal");
}

// ── 얼리버드 선택 시 일반에서 제외 (중복 방지) ───────────────
function onAttendChipChange(group, name, checked) {
  if (group === "early" && checked) {
    // 얼리버드 체크 → 일반에서 같은 사람 체크 해제
    const normalCb = document.querySelector(`input[name="cb-normal"][value="${name}"]`);
    if (normalCb) normalCb.checked = false;
  } else if (group === "normal" && checked) {
    // 일반 체크 → 얼리버드에서 같은 사람 체크 해제
    const earlyCb = document.querySelector(`input[name="cb-early"][value="${name}"]`);
    if (earlyCb) earlyCb.checked = false;
  }
}

function toggleAttendGroup(prefix, checked) {
  document.querySelectorAll(`input[name="cb-${prefix}"]`).forEach(cb => {
    cb.checked = checked;
    onAttendChipChange(prefix, cb.value, checked);
  });
}

// ── 새친구/전도자 드롭다운 채우기 ──────────────────────────
function populateNewcomerSelects() {
  const newcomerSel  = document.getElementById("in-newcomer-select");
  const referrerSel  = document.getElementById("in-referrer-select");
  if (!newcomerSel || !referrerSel) return;

  const opts = studentList.map(s => `<option value="${s.name}">${s.name} (${s.grade || "학년미지정"})</option>`).join("");
  newcomerSel.innerHTML = '<option value="">-- 새친구 선택 --</option>' + opts;
  referrerSel.innerHTML = '<option value="">-- 전도한 친구 선택 (선택사항) --</option>' + opts;
}

// ── 새친구 선택 시 전도자 드롭다운에서 같은 사람 제외 ──────
function onNewcomerChange() {
  const newcomerName = document.getElementById("in-newcomer-select").value;
  const referrerSel  = document.getElementById("in-referrer-select");
  if (!referrerSel) return;

  const opts = studentList
    .filter(s => s.name !== newcomerName)
    .map(s => `<option value="${s.name}">${s.name} (${s.grade || "학년미지정"})</option>`).join("");
  referrerSel.innerHTML = '<option value="">-- 전도한 친구 선택 (선택사항) --</option>' + opts;
}

// ── 입력폼 반 필터 변경 → 학생 체크박스 목록 갱신 ──────────
function onInputClassChange() {
  const teacher = document.getElementById("in-filter-teacher").value;
  const grade   = document.getElementById("in-filter-grade").value;
  const v = document.getElementById("in-activity").value;
  if (v === "주일예배 출석") {
    renderAttendSplit();
  } else {
    renderStudentCheckboxes(teacher, grade);
  }
}

// ── 학생 체크박스 목록 렌더 ───────────────────────────────
function renderStudentCheckboxes(teacher, grade) {
  const wrap = document.getElementById("student-checkbox-wrap");

  let filtered = studentList;
  if (teacher) filtered = filtered.filter((s) => s.teacher === teacher);
  if (grade) filtered = filtered.filter((s) => s.grade === grade);

  if (!filtered.length) {
    wrap.innerHTML = `<span style="color:var(--gray);font-size:12px">해당 조건의 학생이 없습니다</span>`;
    return;
  }

  wrap.innerHTML = `
    <div class="student-chip-grid">
      <label class="stu-check-all">
        <input type="checkbox" id="cb-check-all" onchange="window.records.toggleAll(this.checked)" />
        <span>전체 선택</span>
      </label>
      ${filtered
        .map(
          (s) => `
        <label class="stu-check-item">
          <input type="checkbox" name="stu-cb" value="${s.name}" />
          <span>${s.name}</span>
        </label>
      `,
        )
        .join("")}
    </div>`;
}

// ── 전체 선택/해제 ────────────────────────────────────────
function toggleAll(checked) {
  document.querySelectorAll('input[name="stu-cb"]').forEach((cb) => {
    cb.checked = checked;
  });
}

// ── 기록 추가 (단일 or 다중) ─────────────────────────────
let saving = false;
window.addEventListener('beforeunload', event => {
  if (!saving) return;
  event.preventDefault();
  event.returnValue = '';
});
async function add() {
  if (!window.authState?.isAdmin && !window.authState?.isTeacher) return;
  if (saving) return;
  const date = document.getElementById('in-date').value;
  const activity = document.getElementById('in-activity').value;
  if (!validDate(date) || (!POINTS[activity] && activity !== '기타 활동')) {
    showAlert('record', '오늘까지의 올바른 날짜와 활동을 입력해주세요', 'error'); return;
  }
  if (activity === '새친구 전도' || activity === '얼리버드') {
    showAlert('record', '새친구 전도 마일리지는 4주 출석 후 등반할 때 한 번만 자동 지급됩니다.', 'error'); return;
  }
  if (activity === '주일예배 출석' && new Date(date + 'T12:00:00+09:00').getUTCDay() !== 0) {
    showAlert('record', '주일예배 출석은 일요일 날짜를 선택해주세요', 'error'); return;
  }
  let pts = POINTS[activity], etcName = '';
  if (activity === '기타 활동') {
    etcName = document.getElementById('in-etc-name').value.trim();
    pts = Number(document.getElementById('in-etc-pts').value);
    if (!etcName || etcName.length > 100 || !Number.isSafeInteger(pts) || pts <= 0) {
      showAlert('record', '기타 활동명(100자 이내)과 양의 정수 점수를 입력해주세요', 'error'); return;
    }
  }
  const selected = selector => [...document.querySelectorAll(selector)].map(c=>c.value);
  let entries;
  if (activity === '주일예배 출석') {
    const early = new Set(selected('input[name="cb-early"]:checked'));
    const normal = selected('input[name="cb-normal"]:checked').filter(name=>!early.has(name));
    entries = [...early].map(name=>({name, pts:POINTS["얼리버드"], earlybird:true}))
      .concat(normal.map(name=>({name,pts,earlybird:false})));
  } else entries = selected('input[name="stu-cb"]:checked').map(name=>({name,pts,earlybird:false}));
  if (!entries.length) { showAlert('record', '학생을 한 명 이상 선택해주세요', 'error'); return; }
  entries = entries.map(r=>({...r,date,activity,etcName,createdAt:Date.now()}));
  saving = true;
  const button = document.getElementById('record-save-button');
  const status = document.getElementById('record-save-status');
  const finish=measure("save",entries.length,status.classList.contains("error"));
  const originalLabel = button.textContent;
  const controls = [...document.querySelectorAll('.record-input-card input, .record-input-card select, .record-input-card button')];
  const wasDisabled = controls.map(el => el.disabled);
  controls.forEach(el => el.disabled = true);
  button.textContent = '저장 중…';
  button.setAttribute('aria-busy', 'true');
  status.className = 'save-status pending';
  status.textContent = entries.length + '건을 저장하고 있어요. 다시 누르지 않아도 됩니다.';
  const slow=setTimeout(()=>{status.textContent='연결이 느려요. 저장 결과를 확인하고 있으니 이 화면을 유지해 주세요.';},4000);
  try {
    const count = await runTransaction(db, async tx => {
      // Deterministic IDs prevent duplicate writes across tabs; legacy records are also checked.
      const refs = entries.map(r=>doc(db,'records',activityId(r)));
      const [saved,students] = await Promise.all([
        Promise.all(refs.map(ref=>tx.get(ref))),
        Promise.all(entries.map(r=>tx.get(doc(db,'students',r.name))))
      ]);
      if (!window.authState?.isAdmin && !window.authState?.isTeacher) throw Error('로그인 후 다시 시도해주세요');
      let count = 0;
      entries.forEach((r,i)=>{
        if (!students[i].exists()) throw Error(r.name + ' 학생 정보를 새로고침해주세요');
        if (activity==="주일예배 출석" && !canAttend(students[i].data())) throw Error("담당 반만 출석을 등록할 수 있습니다.");
        const start = students[i].data().mileageStartDate;
        if (start && r.date < start) throw Error(r.name + ' 학생은 등반일(' + start + ')부터 적립할 수 있습니다');
        const duplicate = saved[i].exists() || recordList.some(old=>old.name===r.name && old.date===r.date && old.activity===r.activity && (old.etcName||'')===r.etcName);
        if (!duplicate) { createRecord(tx,refs[i],r); count++; }
      });
      return count;
    });
    status.className = 'save-status success';
    rememberActivity();
    finish();
    status.textContent = count + '건 저장 완료' + (entries.length > count ? ' · 기존 기록은 중복 적립하지 않았습니다.' : '');
    showAlert('record', count + '건 적립 완료! 이미 등록된 활동은 중복 적립하지 않았습니다.', 'success');
    document.querySelectorAll('#tab-record input[type="checkbox"]').forEach(cb=>cb.checked=false);
  } catch(e) {
    status.className = 'save-status error';
    finish(false);
    status.textContent = '저장하지 못했습니다. 입력은 유지되어 있으니 연결 확인 후 다시 눌러주세요.';
    showAlert('record', '저장 실패: ' + e.message, 'error');
  } finally {
    clearTimeout(slow);
    saving = false;
    controls.forEach((el, i) => el.disabled = wasDisabled[i]);
    button.textContent = originalLabel;
    button.removeAttribute('aria-busy');
  }
}

// ══════════════════════════════════════════════════════════
//  기록 목록 CRUD
// ══════════════════════════════════════════════════════════

async function remove(id,original=recordList.find(r=>r._id===id)) {
  if (!canManage(original)) return;
  if (saving) { alert('등록을 저장 중입니다. 완료 후 삭제해주세요.'); return; }
  if (!confirm([original.name,original.date,original.activity,original.pts+"P"].join(" · ")+"\n이 기록을 삭제할까요?")) return;
  try {
    await runTransaction(db,async tx=>{
      const ref=doc(db,"records",id);
      const current=(await tx.get(ref)).data();
      verifyCurrent(original,current);
      tx.delete(ref);
      logChange(tx,ref,current,null);
    });
    return true;
  } catch (e) {
    alert("삭제 실패: " + e.message);
  }
}

function verifyCurrent(original,current) {
  if (!canManage(current) || ["name","date","activity","pts","etcName","earlybird","createdAt","authorUid","revision"]
    .some(key=>original[key]!==current[key])) throw Error("기록이나 권한이 변경됐습니다. 최신 내용을 확인해주세요.");
}

const field = id => document.getElementById("change-"+id);
const editor = document.getElementById("record-editor");
const editForm = document.getElementById("record-changes");
let editing;
function showFields() {
  const activity=field("activity").value;
  const selected=field("name").value;
  const choices=activity==="주일예배 출석"?studentList.filter(canAttend):studentList;
  field("name").replaceChildren(...choices.map(s=>new Option(s.name,s.name)));
  field("name").value=selected;
  if(!field("name").value)field("name").insertBefore(new Option("학생 선택","",true,true),field("name").firstChild);
  field("type").hidden=activity!=="주일예배 출석";
  field("other").hidden=activity!=="기타 활동";
  field("points").disabled=field("other").hidden;
}
function edit(row) {
  if (!canManage(row) || saving || row.activity==="새친구 전도") return;
  editing=row;
  const names=[...new Set([row.name,...studentList.map(s=>s.name)])];
  field("name").replaceChildren(...names.map(n=>new Option(n,n)));
  field("date").value=row.date;
  field("date").max=toLocalDate();
  const activities=Object.keys(POINTS).filter(a=>!["새친구 전도","얼리버드"].includes(a)).concat("기타 활동");
  field("activity").replaceChildren(...activities.map(a=>new Option(a,a)));
  field("activity").value=row.activity;
  field("early").value=row.earlybird ? "early" : "normal";
  field("detail").value=row.etcName || "";
  field("points").value=row.pts;
  field("status").textContent="";
  showFields();
  editor.showModal();
}
field("activity").onchange=showFields;
field("cancel").onclick=()=>editor.close();
editor.oncancel=e=>{if(saving)e.preventDefault();};
editForm.onsubmit=async event=>{
  event.preventDefault();
  if (saving || !canManage(editing)) return;
  const old=editing;
  const name=field("name").value, date=field("date").value, activity=field("activity").value;
  const attend=activity==="주일예배 출석";
  const earlybird=attend && field("early").value==="early";
  const other=activity==="기타 활동";
  const etcName=other ? field("detail").value.trim() : "";
  const same=old.activity===activity && !!old.earlybird===earlybird;
  const pts=other ? Number(field("points").value) : same ? old.pts : earlybird ? POINTS["얼리버드"] : POINTS[activity];
  const status=field("status");
  if (!validDate(date) || (attend && new Date(date+"T12:00:00").getDay()!==0)) {
    status.textContent="날짜를 확인하세요. 주일 출석은 일요일만 가능합니다."; return;
  }
  if (!name || activity==="새친구 전도" || !Number.isSafeInteger(pts) || pts<=0 || (other && (!etcName || etcName.length>100))) {
    status.textContent="활동과 점수를 확인하세요."; return;
  }
  const changes={name,date,activity,earlybird,pts,etcName};
  const oldRef=doc(db,"records",old._id);
  const target=activityId(old)===activityId(changes) ? oldRef : doc(db,"records",activityId(changes));
  saving=true;
  const controls=[...editForm.querySelectorAll("input,button,select")];
  controls.forEach(c=>c.disabled=true);
  status.textContent="저장 중…";
  try {
    const rows=await getDocsFromServer(query(collection(db,"records"),where("date","==",date)));
    if (rows.docs.some(d=>d.id!==old._id && activityId(d.data())===activityId(changes))) throw Error("이미 같은 활동이 등록되어 있습니다.");
    await runTransaction(db,async tx=>{
      const current=(await tx.get(oldRef)).data();
      verifyCurrent(old,current);
      const student=(await tx.get(doc(db,"students",name))).data();
      if (attend && !canAttend(student)) throw Error("담당 반만 출석을 변경할 수 있습니다.");
      if (!student || student.mileageStartDate>date) throw Error("학생 명단과 등반일을 확인하세요.");
      if (target!==oldRef && (await tx.get(target)).exists()) throw Error("이미 등록된 활동입니다.");
      const next={...current,...changes,revision:(current.revision||0)+1};
      if (target!==oldRef) tx.delete(oldRef);
      tx.set(target,next);
      logChange(tx,target,current,next,target!==oldRef ? oldRef.id : "");
    });
    editor.close();
  } catch(error) { status.textContent="수정 실패 · "+error.message; }
  finally { saving=false; controls.forEach(c=>c.disabled=false); showFields(); }
};

// ── 필터 & 정렬 ───────────────────────────────────────────
function applyFilter() {
  currentPage = 1;
  render();
}

function resetFilter() {
  [
    "rec-filter-month",
    "rec-filter-teacher",
    "rec-filter-grade",
    "rec-filter-name",
    "rec-filter-activity",
  ].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });
  document.getElementById("rec-sort").value = "date-desc";
  currentPage = 1;
  render();
}

function getNameSetByClass(fTeacher, fGrade) {
  if (!fTeacher && !fGrade) return null;
  // studentList가 아직 로드 안 됐으면 필터 적용 안 함
  if (!studentList.length) return null;
  return new Set(
    studentList
      .filter(s => (!fTeacher || s.teacher === fTeacher) && (!fGrade || s.grade === fGrade))
      .map(s => s.name),
  );
}

function render() {
  const fMonth = document.getElementById("rec-filter-month")?.value || "";
  const fTeacher = document.getElementById("rec-filter-teacher")?.value || "";
  const fGrade = document.getElementById("rec-filter-grade")?.value || "";
  const fName = document.getElementById("rec-filter-name")?.value || "";
  const fActivity = document.getElementById("rec-filter-activity")?.value || "";
  const sortKey = document.getElementById("rec-sort")?.value || "date-desc";

  const nameSet = getNameSetByClass(fTeacher, fGrade);

  let list = recordList.filter((r) => {
    if (fMonth && !r.date.startsWith(fMonth)) return false;
    if (nameSet && !nameSet.has(r.name)) return false;
    if (fName && !r.name.includes(fName)) return false;
    if (fActivity && r.activity !== fActivity) return false;
    return true;
  });

  list.sort((a, b) => {
    switch (sortKey) {
      case "date-desc":
        return b.date.localeCompare(a.date) || b.createdAt - a.createdAt;
      case "date-asc":
        return a.date.localeCompare(b.date) || a.createdAt - b.createdAt;
      case "pts-desc":
        return b.pts - a.pts;
      case "pts-asc":
        return a.pts - b.pts;
      case "name-asc":
        return a.name.localeCompare(b.name, "ko");
      default:
        return 0;
    }
  });

  filteredCache = list;

  const countEl = document.getElementById("rec-count");
  if (countEl) countEl.textContent = `총 ${list.length.toLocaleString()}건`;

  const totalPages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
  if (currentPage > totalPages) currentPage = totalPages;
  const pageData = list.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE,
  );

  renderTable(pageData);
  renderPagination(totalPages);
}

const detailDialog=document.getElementById("record-detail");
function openRecord(row) {
  const actions=detailDialog.querySelector(".record-actions");
  const student=detailDialog.querySelector(".record-student");
  const close=detailDialog.querySelector(".record-close");
  const fields=detailDialog.querySelector("dl");
  close.onclick=()=>detailDialog.close();
  student.textContent=row.name+" ›";
  student.onclick=()=>{detailDialog.close();window.profile.open(row.name);};
  detailDialog.querySelector(".record-score").textContent=Number(row.pts).toLocaleString("ko-KR")+"P";
  fields.replaceChildren();
  function add(label,value) {
    if (!value) return;
    const key=document.createElement("dt"), text=document.createElement("dd");
    key.textContent=label;
    text.textContent=value;
    fields.append(key,text);
  }
  add("활동일",row.date);
  add("활동",row.activity);
  if (row.activity==="주일예배 출석") add("출석 유형",row.earlybird?"얼리버드":"일반 출석");
  add("QR 스캔",row.scanTime);
  add("세부 내용",row.etcName);
  add("새친구",row.newcomerName);
  add("작성자",row.authorName || "기존 기록");
  if (Number.isFinite(row.createdAt) && row.createdAt>1e12)
    add("등록 일시",new Date(row.createdAt).toLocaleString("ko-KR",{timeZone:"Asia/Seoul",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"}));
  if (row.revision) add("수정 횟수",row.revision+"회");
  actions.replaceChildren();
  if (canManage(row)) {
    const del=document.createElement("button");
    del.className="btn record-delete";
    del.textContent="삭제";
    del.onclick=async()=>{
      const controls=detailDialog.querySelectorAll("button");
      controls.forEach(b=>b.disabled=true);
      detailDialog.oncancel=e=>e.preventDefault();
      try {
        if (await remove(row._id,row)) detailDialog.close();
      } finally {
        controls.forEach(b=>b.disabled=false);
        detailDialog.oncancel=null;
      }
    };
    actions.append(del);
    if (row.activity!=="새친구 전도") {
      const change=document.createElement("button");
      change.className="btn btn-primary";
      change.textContent="수정";
      change.onclick=()=>{
        if (saving) return alert("저장이 끝난 뒤 수정해주세요.");
        detailDialog.close();
        edit(row);
      };
      actions.append(change);
    }
  }
  detailDialog.showModal();
  detailDialog.scrollTop=0;
}

function renderTable(pageData) {
  const tbody = document.getElementById("record-tbody");
  const empty = document.getElementById("record-empty");
  tbody.innerHTML = "";
  empty.style.display = pageData.length ? "none" : "block";

  pageData.forEach((r) => {
    let detail = "-";
    if (r.activity === "기타 활동") detail = escapeHTML(r.etcName);
    else if (r.activity === "주일예배 출석" && r.earlybird)
      detail = "얼리버드";

    const stu = studentList.find((s) => s.name === r.name) || {};
    const nameColor = stu.gender === "남" ? "#2563eb" : stu.gender === "여" ? "#db2777" : "var(--purple)";

    tbody.insertAdjacentHTML("beforeend",`
      <tr>
        <td class="date-cell"><span class="date-full">${r.date}</span><span class="date-short">${r.date.slice(5)}</span></td>
        <td>
          <strong style="color:${nameColor}">${escapeHTML(r.name)}</strong>
        </td>
        <td><span class="badge ${BADGE[r.activity] || "badge-purple"}">${escapeHTML(r.activity)}${r.earlybird?'<span class="early-mark"> · 얼리버드</span>':""}</span>
          <small class="record-author">작성 · ${escapeHTML(r.authorName || "기존 기록")}</small></td>
        <td class="${detail==="-"&&!r.scanTime?"blank-detail":""}">${detail}${r.scanTime ? '<small class="record-author">QR '+escapeHTML(r.scanTime)+'</small>' : ""}</td>
        <td><button type="button" class="record-open" aria-haspopup="dialog">${r.pts}P</button></td>
      </tr>`);
    const tr=tbody.lastElementChild;
    tr.querySelector(".record-open").setAttribute("aria-label",[r.name,r.date,r.activity,r.pts+"P","상세 보기"].join(" "));
    tr.onclick=()=>openRecord(r);
  });
}

function renderPagination(totalPages) {
  const el = document.getElementById("rec-pagination");
  if (!el) return;
  if (totalPages <= 1) {
    el.innerHTML = "";
    return;
  }

  let html = `<button class="page-btn" ${currentPage === 1 ? "disabled" : ""}
    onclick="window.records.goPage(${currentPage - 1})">‹</button>`;

  const pages = new Set([1, totalPages]);
  for (
    let i = Math.max(1, currentPage - 2);
    i <= Math.min(totalPages, currentPage + 2);
    i++
  )
    pages.add(i);

  let prev = 0;
  [...pages]
    .sort((a, b) => a - b)
    .forEach((p) => {
      if (prev && p - prev > 1) html += `<span class="page-ellipsis">…</span>`;
      html += `<button class="page-btn ${p === currentPage ? "active" : ""}"
      onclick="window.records.goPage(${p})">${p}</button>`;
      prev = p;
    });

  html += `<button class="page-btn" ${currentPage === totalPages ? "disabled" : ""}
    onclick="window.records.goPage(${currentPage + 1})">›</button>`;

  el.innerHTML = html;
}

function goPage(p) {
  currentPage = p;
  render();
  document
    .getElementById("tab-record")
    .scrollIntoView({ behavior: "smooth", block: "start" });
}

function exportCSV(year) {
  if (!window.authState?.isAdmin) return;
  const annual = /^\d{4}$/.test(year);
  const data = annual ? recordList.filter(r=>r.date.startsWith(year+"-")) : filteredCache;
  if (!data.length) {
    alert("내보낼 기록이 없습니다");
    return;
  }

  const rows = [
    [
      "날짜",
      "이름",
      annual ? "현재 학년" : "학년",
      annual ? "현재 담임" : "담임",
      "활동",
      "세부내용",
      "얼리버드",
      "마일리지(P)",
      "작성자",
    ],
  ];
  [...data]
    .sort((a, b) => a.date.localeCompare(b.date))
    .forEach((r) => {
      const stu = studentList.find((s) => s.name === r.name) || {};
      rows.push([
        r.date,
        r.name,
        stu.grade || "",
        stu.teacher || "",
        r.activity,
        r.etcName || "",
        r.earlybird ? "O" : "",
        r.pts,
        r.authorName || "기존 기록",
      ]);
    });

  const csv = rows.map((r) => r.map(csvCell).join(",")).join("\n");
  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "고등부_마일리지"+(annual?"_"+year:"")+".csv";
  a.click();
}

// ── Firestore 실시간 리스너 ───────────────────────────────
// Keep the boundary fixed for this session, including when the next Sunday starts.
let boundary, recent, older, startOlder, pendingHistory;
export function hasRecords(date) {
  return !!recent && (date >= boundary || !!older);
}
export function ensureHistory() {
  if (!pendingHistory) pendingHistory=startOlder();
  return pendingHistory;
}
export function startListener(onUpdate,sunday) {
  boundary=sunday;
  const receive=(op,assign)=>new Promise(resolve=>{
    const q=query(collection(db,"records"),where("date",op,boundary));
    onSnapshot(q,{includeMetadataChanges:true},snap=>{
      if (snap.metadata?.fromCache || snap.metadata?.hasPendingWrites) return;
      assign(snap.docs.map(d=>({_id:d.id,...d.data()})));
      if (recent) {
        // A date edit may move a record between the two live queries.
        const byId=new Map();
        for(const r of [...(older||[]),...recent])byId.set(r._id,r);
        recordList=[...byId.values()].sort((a,b)=>b.createdAt-a.createdAt);
        window.dispatchEvent(new Event("records-updated"));
        render();
        onUpdate();
      }
      resolve(true);
    },err=>{
      listenerError("활동 기록")(err);
      resolve(false);
    });
  });
  const current=receive(">=",rows=>recent=rows);
  startOlder=()=>Promise.all([current,receive("<",rows=>older=rows)]).then(results=>results.every(Boolean));
}

// ── 체크박스 새로고침 (학생 목록 변경 시 외부에서 호출) ──
function refreshCheckboxes() {
  const checked = [...document.querySelectorAll('#tab-record input[type="checkbox"]:checked')].map(c=>[c.name,c.value]);
  onInputClassChange();
  document.querySelectorAll('#tab-record input[type="checkbox"]').forEach(c=>{ c.checked = checked.some(([name,value])=>c.name===name&&c.value===value); });
}

// ── 권한 변경 시 1페이지로 리셋 후 재렌더 (auth.js에서 호출) ──
function resetToPage1() {
  currentPage = 1;
  render();
}

// 전역 노출
window.records = {
  ensureHistory,
  hasRecords,
  add,
  remove,
  onActivityChange,
  onNewcomerChange,
  onAttendChipChange,
  toggleAttendGroup,
  exportCSV,
  applyFilter,
  resetFilter,
  goPage,
  onInputClassChange,
  toggleAll,
  refreshCheckboxes,
  resetToPage1,
  get recordList() { return recordList; },
};
