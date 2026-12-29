import { addClassOption, kstToday } from "./utils.js?v=20261228-12";
/**
 * students.js
 * 학생 명단 CRUD + 정보 수정 (학년·담임)
 */

import { db } from "./firebase.js?v=20261228-12";
import { logChange } from "./history.js?v=20261228-12";
import {
  collection,
  doc,
  updateDoc,
  onSnapshot,
  query,
  where,
  getDocs,
  writeBatch,
  runTransaction,
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

import { showAlert, toLocalDate, validName, listenerError } from "./utils.js?v=20261228-12";

/** 전체 학생 목록 (실시간) — [{ name, grade, teacher }] */
export let studentList = [];

let filterTeacher = "";
let filterGrade = "";

// ── 학생 추가 ─────────────────────────────────────────────
async function add() {
  if (!window.authState.isAdmin) {
    showAlert("student", "관리자 모드에서만 가능합니다", "error");
    return;
  }
  const name    = document.getElementById("in-student").value.trim();
  const gender  = document.getElementById("in-gender").value;
  const grade   = document.getElementById("in-grade").value;
  const teacher = document.getElementById("in-teacher").value;

  if (!validName(name)) {
    showAlert("student", "이름을 입력해주세요", "error");
    return;
  }
  if (!gender) {
    showAlert("student", "성별을 선택해주세요", "error");
    return;
  }
  if (!grade) {
    showAlert("student", "학년을 선택해주세요", "error");
    return;
  }
  if (!teacher) {
    showAlert("student", "담임선생님을 선택해주세요", "error");
    return;
  }

  if (studentList.find((s) => s.name === name)) {
    showAlert("student", "이미 있는 학생입니다", "error");
    return;
  }

  try {
    await runTransaction(db, async tx => {
      const ref = doc(db, 'students', name);
      if ((await tx.get(ref)).exists()) throw Error('이미 있는 학생입니다');
      if (!window.authState.isAdmin) throw Error('관리자 모드에서만 가능합니다');
      tx.set(ref, {
      qrToken:null, name,
      gender,
      grade,
      teacher,
      createdAt: Date.now(),
      });
    });
    document.getElementById("in-student").value = "";
    document.getElementById("in-gender").value = "";
    document.getElementById("in-grade").value = "";
    document.getElementById("in-teacher").value = "";
    showAlert("student", name+" 학생을 추가했어요.", "success");
    const invite=document.getElementById("invite-added");
    invite.hidden=false;
    invite.textContent=name+" 계정 초대";
    invite.onclick=async()=>{const {inviteNew}=await import("./recovery.js?v=20261228-12");inviteNew(name);};
    invite.dataset.name=name;
  } catch (e) {
    showAlert("student", "저장 실패: " + e.message, "error");
  }
}

// ── 학생 삭제 (관련 활동기록 일괄 삭제) ────────────────────
async function remove(name) {
  if (!window.authState.isAdmin) return;
  if (getStudent(name).accountUid) {
    alert("학생 계정 관리에서 연결을 먼저 해제해주세요.");
    return;
  }
  try {
  // 해당 학생의 기록 수 먼저 조회
  const recSnap = await getDocs(
    query(collection(db, "records"), where("name", "==", name)),
  );
  const recCount = recSnap.size;

  const msg =
    recCount > 0
      ? `${name} 학생을 삭제할까요?\n관련 활동기록 ${recCount}건도 함께 삭제됩니다.`
      : `${name} 학생을 삭제할까요?`;
  if (!confirm(msg)) return;

    if (!window.authState.isAdmin) return;
    // Keep the student until all activity batches have succeeded, so failed deletion can be retried.
    const docs = [...recSnap.docs];
    const erase = (batch,d)=>{batch.delete(d.ref); logChange(batch,d.ref,d.data(),null);};
    while (docs.length > 100) {
      const chunk = writeBatch(db);
      docs.splice(0,100).forEach(d=>erase(chunk,d));
      await chunk.commit();
      if (!window.authState.isAdmin) return;
    }
    const batch = writeBatch(db);
    batch.delete(doc(db, "students", name));
    batch.delete(doc(db, "qrSecrets", name));
    docs.forEach((d) => erase(batch,d));
    await batch.commit();
    return true;
  } catch (e) {
    alert("삭제 실패: " + e.message);
  }
}

// ── 학생 수정 모달 열기 ───────────────────────────────────
function openEditModal(name) {
  if (!window.authState?.isAdmin) return;
  const stu = studentList.find((s) => s.name === name);
  if (!stu) return;

  document.getElementById("edit-student-name").value = name;
  document.getElementById("edit-modal-name").textContent = `${name}`;
  document.getElementById("edit-gender").value = stu.gender || "";
  document.getElementById("edit-grade").value = stu.grade || "";
  document.getElementById("edit-teacher").value = stu.teacher || "";
  document.getElementById("edit-attendance-label").value=stu.attendanceLabel||"auto";
  document.getElementById("edit-error").style.display = "none";
  const modal=document.getElementById("edit-modal");
  const del=document.getElementById("edit-delete");
  del.onclick=async()=>{
    if (modal.dataset.busy) return;
    modal.dataset.busy="true";
    const controls=modal.querySelectorAll("button,select");
    controls.forEach(el=>el.disabled=true);
    try {
      if (await remove(name)) closeEditModal();
    } finally {
      controls.forEach(el=>el.disabled=false);
      delete modal.dataset.busy;
    }
  };
  modal.oncancel=e=>{if(modal.dataset.busy)e.preventDefault();};
  modal.showModal();
  modal.scrollTop=0;
}

// ── 수정 모달 닫기 ────────────────────────────────────────
function closeEditModal() {
  document.getElementById("edit-modal").close();
}

// ── 수정 저장 ─────────────────────────────────────────────
async function saveEdit() {
  if (!window.authState?.isAdmin) return;
  const name    = document.getElementById("edit-student-name").value;
  const gender  = document.getElementById("edit-gender").value;
  const grade   = document.getElementById("edit-grade").value;
  const teacher = document.getElementById("edit-teacher").value;

  if (!gender || !grade || !teacher) {
    document.getElementById("edit-error").style.display = "block";
    return;
  }
  document.getElementById("edit-error").style.display = "none";

  try {
    const attendanceLabel=document.getElementById("edit-attendance-label").value;
    await updateDoc(doc(db, "students", name), { gender, grade, teacher, attendanceLabel });
    closeEditModal();
  } catch (e) {
    alert("수정 실패: " + e.message);
  }
}

// ── 필터 ─────────────────────────────────────────────────
function applyFilter() {
  filterTeacher = document.getElementById("stu-filter-teacher").value;
  filterGrade = document.getElementById("stu-filter-grade").value;
  render();
}

// ── 학생 목록 렌더링 ──────────────────────────────────────
function render() {
  const list = document.getElementById("student-list");
  const empty = document.getElementById("student-empty");

  let filtered = studentList;
  if (filterTeacher)
    filtered = filtered.filter((s) => s.teacher === filterTeacher);
  if (filterGrade) filtered = filtered.filter((s) => s.grade === filterGrade);

  if (!filtered.length) {
    empty.style.display = "block";
    list.innerHTML = "";
    return;
  }
  empty.style.display = "none";

  // 담임별 그룹
  const grouped = {};
  filtered.forEach((s) => {
    const key = s.teacher || "미지정";
    if (!grouped[key]) grouped[key] = [];
    grouped[key].push(s);
  });

  // 한 달 미출석 판단
  const oneMonthAgo = kstToday();
  oneMonthAgo.setMonth(oneMonthAgo.getMonth() - 1);
  const oneMonthAgoStr = toLocalDate(oneMonthAgo);

  const lastAttendMap = {};
  (window.records?.recordList || [])
    .filter(r => r.activity === "주일예배 출석")
    .forEach(r => {
      if (!lastAttendMap[r.name] || r.date > lastAttendMap[r.name])
        lastAttendMap[r.name] = r.date;
    });

  const absent = s => {
    if(s.attendanceLabel==="absent")return true;
    if(s.attendanceLabel==="active")return false;
    if(lastAttendMap[s.name])return lastAttendMap[s.name]<oneMonthAgoStr;
    const created=s.createdAt?.toMillis?.() ?? s.createdAt;
    return !Number.isFinite(created) || created<oneMonthAgo.getTime();
  };
  list.replaceChildren();
  for (const [teacher, students] of Object.entries(grouped)) {
    students.sort((a,b)=>Number(absent(a))-Number(absent(b)) || a.name.localeCompare(b.name,"ko"));
    const group=document.createElement("section");
    const title=document.createElement("h3");
    title.textContent=teacher+" · "+students.length+"명";
    const grid=document.createElement("div");
    grid.className="class-students";
    for (const s of students) {
      const button=document.createElement("button");
      button.type="button";
      button.className="student-chip";
      button.setAttribute("aria-haspopup","dialog");
      if (["남","여"].includes(s.gender)) button.classList.add("chip-"+s.gender);
      const name=document.createElement("span");
      name.className="student-chip-name";
      name.textContent=s.name;
      const meta=document.createElement("span");
      meta.className="student-chip-meta";
      meta.textContent=s.grade || "학년 미지정";
      if (absent(s)) {
        button.classList.add("chip-absent");
        const badge=document.createElement("span");
        badge.className="absent-badge";
        badge.textContent="장기 미출석";
        badge.title=lastAttendMap[s.name] ? lastAttendMap[s.name]+" 마지막 출석" : "출석 기록 없음";
        meta.append(badge);
      }
      button.append(name,meta);
      button.onclick=()=>window.profile.open(s.name);
      grid.append(button);
    }
    group.append(title,grid);
    list.append(group);
  }
}

// ── 이름 드롭다운 업데이트 ───────────────────────────────
export function updateNameSelect() {
  // 단일 입력 드롭다운
  const sel = document.getElementById("in-name");
  if (sel) {
    sel.innerHTML =
      '<option value="">-- 학생 선택 --</option>' +
      studentList
        .map((s) => `<option value="${s.name}">${s.name}</option>`)
        .join("");
  }
  // 기록 필터 이름 드롭다운
  const recSel = document.getElementById("rec-filter-name");
  if (recSel) {
    const selected = recSel.value;
    recSel.innerHTML =
      '<option value="">전체</option>' +
      studentList
        .map((s) => `<option value="${s.name}">${s.name}</option>`)
        .join("");
    recSel.value = selected;
  }
  // 입력폼 학생 체크박스 재렌더 (현재 필터 유지)
  if (window.records && window.records.refreshCheckboxes) {
    window.records.refreshCheckboxes();
  }
}

/** 이름으로 학생 정보 조회 */
export function getStudent(name) {
  return studentList.find((s) => s.name === name) || {};
}

// ── Firestore 실시간 리스너 ───────────────────────────────
export function startListener() {
  const students=collection(db,"students");
  onSnapshot(window.authState.isAdmin?students:query(students,where("qrToken","==",null)), (snap) => {
    studentList = snap.docs
      .map((d) => d.data())
      .sort((a, b) => a.name.localeCompare(b.name, "ko"));
    new Set(studentList.map(s=>s.teacher)).forEach(addClassOption);
    const invite=document.getElementById("invite-added");
    if(invite && !studentList.some(s=>s.name===invite.dataset.name && !s.accountUid))invite.hidden=true;
    window.dispatchEvent(new Event("students-updated"));
    render();
    updateNameSelect();
    window.newcomer?.populateGuideSelect();
    window.records?.resetToPage1();
    if (document.getElementById('tab-attend').classList.contains('active')) window.attendance?.render();
    if (document.getElementById('tab-summary').classList.contains('active')) window.summary?.render();
    if (document.getElementById('tab-ranking').classList.contains('active')) window.ranking?.render();
    window.notice?.render();
  }, listenerError('학생'));
}

// 전역 노출
// 외부에서 재렌더 트리거 (records 업데이트 시)
function rerender() { render(); }

window.students = {
  add,
  remove,
  applyFilter,
  openEditModal,
  closeEditModal,
  saveEdit,
  rerender,
};
