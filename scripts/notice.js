/**
 * notice.js
 * 공지사항 + 새친구 환영 게시판
 *
 * notices 컬렉션 문서 구조:
 *   type: "notice" | "newface"
 *   title, content, createdAt (공통)
 *   newcomerName (새친구 전용)
 *   recordDate   (새친구 — 활동기록 날짜, "YYYY-MM-DD")
 */

import { db } from "./firebase.js?v=20261228-11";
import {
  collection, addDoc, deleteDoc, doc,
  onSnapshot, orderBy, query, serverTimestamp,
  setDoc,
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import { showAlert, escapeHTML, validName, validDate, toLocalDate, listenerError } from "./utils.js?v=20261228-11";

function noticeText(value) {
  return escapeHTML(value).replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\uFE0F\u200D]/gu, "").trim();
}
import { recordList } from "./records.js?v=20261228-11";
import { studentList } from "./students.js?v=20261228-11";

let noticeList = null;
let newcomerPage = 1;
let noticePage   = 1;
const NEWCOMER_PAGE_SIZE = 10;
const NOTICE_PAGE_SIZE   = 3;
let hiddenNewcomers = new Set(); // records에서 숨긴 환영카드 _id 목록
let hiddenLoaded = false;
let saving = false;
async function saveOnce(action) {
  if (saving) return;
  saving = true;
  try { await action(); } finally { saving = false; }
}

// ── 날짜 포맷 헬퍼 ────────────────────────────────────────
function fmtDate(ts) {
  if (!ts) return "";
  const d = ts.toDate ? ts.toDate() : new Date(ts);
  return d.toLocaleDateString("ko-KR", { year: "numeric", month: "2-digit", day: "2-digit" });
}

// ── 일반 공지 등록 ────────────────────────────────────────
async function add() {
  if (!window.authState?.isAdmin && !window.authState?.isManager) {
    showAlert("notice", "관리자 모드에서만 가능합니다", "error"); return;
  }
  const title   = document.getElementById("notice-title").value.trim();
  const content = document.getElementById("notice-content").value.trim();
  if (!title)   { showAlert("notice", "제목을 입력해주세요", "error"); return; }
  if (!content) { showAlert("notice", "내용을 입력해주세요", "error"); return; }

  try {
    await addDoc(collection(db, "notices"), {
      type: "notice", title, content, studentVisible:document.getElementById("notice-public").checked, createdAt: serverTimestamp(),
    });
    document.getElementById("notice-title").value   = "";
    document.getElementById("notice-public").checked=false;
    document.getElementById("notice-content").value = "";
    showAlert("notice", "공지가 등록되었습니다!", "success");
  } catch (e) {
    showAlert("notice", "등록 실패: " + e.message, "error");
  }
}

// ── 새친구 등록 ───────────────────────────────────────────
async function addNewcomer() {
  if (!window.authState?.isAdmin) {
    showAlert("notice", "관리자 모드에서만 가능합니다", "error"); return;
  }
  const name = document.getElementById("newcomer-name").value.trim();
  const date = document.getElementById("newcomer-date").value;
  if (!validName(name)) { showAlert("notice", "올바른 새친구 이름을 입력해주세요", "error"); return; }
  if (!validDate(date)) { showAlert("notice", "오늘까지의 등록 날짜를 선택해주세요", "error"); return; }

  const content = `${name} 친구가 고등부 가족이 되었습니다! 따뜻하게 맞이해주세요 `;

  try {
    await addDoc(collection(db, "notices"), {
      type: "newface",
      title: `새친구 ${name}`,
      content,
      newcomerName: name,
      recordDate: date,
      createdAt: serverTimestamp(),
    });
    document.getElementById("newcomer-name").value = "";
    document.getElementById("newcomer-date").value = "";
    showAlert("notice", `${name} 새친구 환영 게시물이 등록되었습니다! `, "success");
  } catch (e) {
    showAlert("notice", "등록 실패: " + e.message, "error");
  }
}

// ── 삭제 ─────────────────────────────────────────────────
async function remove(id, source) {
  const general=source!=="record" && noticeList?.some(n=>n._id===id && n.type==="notice");
  if (!window.authState?.isAdmin && !(window.authState?.isManager && general)) return;
  if (!confirm(general ? "이 공지를 삭제할까요?" : "이 환영 게시물을 숨길까요?\n(활동기록은 유지됩니다)")) return;
  try {
    if (source === "record") {
      // records는 숨김 목록에 추가 (실제 삭제 안 함)
      await setDoc(doc(db, "hiddenNewcomers", id), { hiddenAt: serverTimestamp() });
      hiddenNewcomers.add(id);
    } else {
      await deleteDoc(doc(db, "notices", id));
    }
    render();
  } catch (e) {
    alert("처리 실패: " + e.message);
  }
}

// ── 렌더링 ───────────────────────────────────────────────
function render() {
  if (noticeList === null || !hiddenLoaded) return;
  const isAdmin  = window.authState?.isAdmin;
  const notices  = noticeList.filter(n => n.type !== "newface");

  // Legacy rewards predate isNewcomer. Infer using attendance known at reward creation,
  // so later attendance backfills cannot erase an existing welcome card.
  function isNewcomerReward(r) {
    if (r.isNewcomer === true) return true;
    if (r.isNewcomer === false) return false;
    return !recordList.some(a => a.activity === '주일예배 출석' && a.name === r.name && a.date < r.date
      && !(Number(a.createdAt) > Number(r.createdAt)));
  }
  // Explicit graduation notices take precedence over automatic legacy cards.
  const fromRecords = recordList
    .filter(r => r.activity === "새친구 전도" && isNewcomerReward(r) && !r.graduationId && !hiddenNewcomers.has(r._id))
    .map(r => ({
      _id: r._id, source: "record",
      newcomerName: r.newcomerName || r.name,
      recordDate: r.date,
      pts: r.pts,
    }));

  // notices 컬렉션의 newface
  const fromNotices = noticeList
    .filter(n => n.type === "newface")
    .map(n => ({ ...n, source: "notice" }));

  // 합산 후 날짜 내림차순
  const explicitNames = new Set(fromNotices.map(n => n.newcomerName || n.title));
  const seenNames = new Set();
  const legacyCards = fromRecords.sort((a,b) => a.recordDate.localeCompare(b.recordDate)).filter(n => {
    if (explicitNames.has(n.newcomerName) || seenNames.has(n.newcomerName)) return false;
    seenNames.add(n.newcomerName); return true;
  });
  const allNewfaces = [...legacyCards, ...fromNotices]
    .sort((a, b) => (b.recordDate || "").localeCompare(a.recordDate || ""));

  // 새친구 섹션
  const nfWrap  = document.getElementById("newface-list");
  const nfEmpty = document.getElementById("newface-empty");
  if (!nfWrap) return;

  if (!allNewfaces.length) {
    document.getElementById('newface-pagination').innerHTML = '';
    nfWrap.innerHTML  = "";
    nfEmpty.style.display = "block";
  } else {
    nfEmpty.style.display = "none";
    const GREETINGS = [
      (name) => `${name} 친구, 하늘소망 고등부에 온 걸 진심으로 환영해! 함께해서 정말 기뻐!`,
      (name) => `와! ${name} 친구가 왔다! 우리 고등부가 더 빛날 것 같아. 잘 왔어!`,
      (name) => `${name} 친구, 이제 우리 가족이 됐어! 편하게 지내고 좋은 추억 많이 만들자!`,
      (name) => `${name} 친구를 기다리고 있었어! 하늘소망 고등부와 함께 멋진 시간 보내자!`,
    ];

    const PALETTES = [
      { bg: "linear-gradient(135deg,#fdf4ff,#fce7f3)", border: "#f9a8d4", nameColor: "#be185d", dateColor: "#9d174d", msgColor: "#831843" },
      { bg: "linear-gradient(135deg,#eff6ff,#dbeafe)", border: "#93c5fd", nameColor: "#1d4ed8", dateColor: "#1e40af", msgColor: "#1e3a8a" },
      { bg: "linear-gradient(135deg,#f0fdf4,#dcfce7)", border: "#86efac", nameColor: "#15803d", dateColor: "#166534", msgColor: "#14532d" },
      { bg: "linear-gradient(135deg,#fffbeb,#fef3c7)", border: "#fcd34d", nameColor: "#b45309", dateColor: "#92400e", msgColor: "#78350f" },
      { bg: "linear-gradient(135deg,#fff1f2,#ffe4e6)", border: "#fca5a5", nameColor: "#dc2626", dateColor: "#b91c1c", msgColor: "#991b1b" },
      { bg: "linear-gradient(135deg,#f5f3ff,#ede9fe)", border: "#c4b5fd", nameColor: "#7c3aed", dateColor: "#6d28d9", msgColor: "#5b21b6" },
    ];

    // 페이지네이션
    const nfTotal = allNewfaces.length;
    const nfTotalPages = Math.max(1, Math.ceil(nfTotal / NEWCOMER_PAGE_SIZE));
    if (newcomerPage > nfTotalPages) newcomerPage = nfTotalPages;
    const nfSlice = allNewfaces.slice(
      (newcomerPage - 1) * NEWCOMER_PAGE_SIZE,
      newcomerPage * NEWCOMER_PAGE_SIZE
    );

    nfWrap.innerHTML = nfSlice.map((n, i) => {
      const idx = (newcomerPage - 1) * NEWCOMER_PAGE_SIZE + i;
      const name    = n.newcomerName || n.title || "";
      const date    = n.recordDate || fmtDate(n.createdAt) || "";
      const stu     = studentList.find(s => s.name === name) || {};
      const gradeTag = stu.grade
        ? `<span class="newface-grade">${stu.grade}</span>`
        : "";
      const teacherTag = stu.teacher
        ? `<span class="newface-grade">${stu.teacher}</span>`
        : "";
      const palette = PALETTES[idx % PALETTES.length];
      const seed    = parseInt(date.replace(/-/g, ""), 10) + name.length;
      const greet   = GREETINGS[(Number.isFinite(seed) ? seed : 0) % GREETINGS.length](escapeHTML(name));
      const canDel  = isAdmin && n._id;

      return `
      <div class="newface-card" style="
        background:${palette.bg};
        border-color:${palette.border};
      ">
        <div class="newface-info">
          <div class="newface-name" style="color:${palette.nameColor}">${noticeText(name)} ${gradeTag}${teacherTag}</div>
          <div class="newface-date" style="color:${palette.dateColor}">${date} 등록</div>
          <div class="newface-msg"  style="color:${palette.msgColor}">${n.content ? noticeText(n.content) : greet}</div>
        </div>
        ${canDel ? `<button class="btn btn-danger btn-sm admin-only"
          onclick="window.notice.remove('${n._id}','${n.source || "notice"}')">숨기기</button>` : ""}
      </div>`;
    }).join("");

    // 새친구 페이지네이션
    const nfPagEl = document.getElementById("newface-pagination");
    if (nfPagEl) {
      nfPagEl.innerHTML = nfTotalPages > 1 ? renderPagination(newcomerPage, nfTotalPages, "newcomer") : "";
    }
  }

  // 일반 공지 섹션
  const ntWrap  = document.getElementById("notice-list");
  const ntEmpty = document.getElementById("notice-empty");
  if (!ntWrap) return;

  if (!notices.length) {
    document.getElementById('notice-pagination').innerHTML = '';
    ntWrap.innerHTML = "";
    ntEmpty.style.display = "block";
  } else {
    ntEmpty.style.display = "none";
    const ntTotal = notices.length;
    const ntTotalPages = Math.max(1, Math.ceil(ntTotal / NOTICE_PAGE_SIZE));
    if (noticePage > ntTotalPages) noticePage = ntTotalPages;
    document.getElementById('notice-pagination').innerHTML = ntTotalPages > 1 ? renderPagination(noticePage, ntTotalPages, 'notice') : '';
    const ntSlice = notices.slice(
      (noticePage - 1) * NOTICE_PAGE_SIZE,
      noticePage * NOTICE_PAGE_SIZE
    );

    ntWrap.innerHTML = ntSlice.map(n => `
      <div class="notice-card">
        <div class="notice-card-header">
          <div class="notice-card-title">${n.studentVisible ? "[학생 공개] " : ""}${noticeText(n.title)}</div>
          <div style="display:flex;align-items:center;gap:8px">
            <span class="notice-date">${fmtDate(n.createdAt)}</span>
            ${isAdmin || (window.authState?.isManager && n.type==="notice") ? `<button class="btn btn-danger btn-sm"
              onclick="window.notice.remove('${n._id}')">삭제</button>` : ""}
          </div>
        </div>
        <div class="notice-card-content">${noticeText(n.content).replace(/\n/g, "<br>")}</div>
      </div>`).join("");
  }
}

// ── Firestore 리스너 ──────────────────────────────────────
export function startListener() {
  // hiddenNewcomers 리스너 — 에러 시 무시하고 계속 진행
  try {
    onSnapshot(collection(db, "hiddenNewcomers"), snap => {
      hiddenNewcomers = new Set(snap.docs.map(d => d.id));
      hiddenLoaded = true;
      // notices도 이미 로드됐으면 함께 렌더
      if (noticeList !== null) render();
    }, listenerError('환영 게시물 숨김 목록'));
  } catch(e) { listenerError('환영 게시물 숨김 목록')(); }

  const q = query(collection(db, "notices"), orderBy("createdAt", "desc"));
  onSnapshot(q, snap => {
    noticeList = snap.docs.map(d => ({ _id: d.id, ...d.data() }));
    render();
  }, listenerError('공지사항'));
}

// ── 페이지네이션 HTML 생성 ───────────────────────────────────
function renderPagination(cur, total, type) {
  let html = `<button class="page-btn btn-sm" ${cur === 1 ? "disabled" : ""}
    onclick="window.notice.goPage('${type}', ${cur - 1})">‹</button>`;
  for (let p = 1; p <= total; p++) {
    html += `<button class="page-btn btn-sm ${p === cur ? "active" : ""}"
      onclick="window.notice.goPage('${type}', ${p})">${p}</button>`;
  }
  html += `<button class="page-btn btn-sm" ${cur === total ? "disabled" : ""}
    onclick="window.notice.goPage('${type}', ${cur + 1})">›</button>`;
  return html;
}

// ── 페이지 이동 ───────────────────────────────────────────
function goPage(type, p) {
  if (type === "newcomer") newcomerPage = p;
  else noticePage = p;
  render();
}

// ── 입력 탭 전환 ─────────────────────────────────────────
function switchInputTab(tab) {
  const isNewface = tab === "newface";
  document.getElementById("input-newface").style.display  = isNewface ? "block" : "none";
  document.getElementById("input-general").style.display  = isNewface ? "none"  : "block";
  document.getElementById("tab-btn-newface").className =
    "notice-input-tab" + (isNewface ? " active" : "");
  document.getElementById("tab-btn-general").className =
    "notice-input-tab" + (!isNewface ? " active" : "");
}

// ── 탭 열릴 때 날짜 초기화 ───────────────────────────────
function initDate() {
  const el = document.getElementById("newcomer-date");
  if (el && !el.value) el.value = el.defaultValue = toLocalDate();
}

window.notice = { get saving(){return saving;}, add: () => saveOnce(add), addNewcomer: () => saveOnce(addNewcomer), remove, render, switchInputTab, initDate, goPage };
