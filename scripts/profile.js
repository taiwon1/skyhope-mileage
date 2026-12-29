/**
 * profile.js
 * 학생 프로필 모달 — 월별 추이 그래프 + 활동 이력
 */

import { recordList } from "./records.js?v=20261228-11";
import { studentList } from "./students.js?v=20261228-11";
import {renderStats} from "./student-stats.js?v=20261228-11";
import { escapeHTML, toLocalDate } from "./utils.js?v=20261228-11";

const ACTIVITY_COLOR = {
  "주일예배 출석": "#3457f5",
  "금요기도회 참석": "#2563EB",
  "주일예배 찬양팀 섬김": "#059669",
  "주일예배 안내팀 섬김": "#D97706",
  대표기도: "#DC2626",
  "새친구 전도": "#DB2777",
  "기타 활동": "#6B7280",
};

// ── 프로필 모달 열기 ─────────────────────────────────────
function open(name) {
  const stu = studentList.find((s) => s.name === name) || {};
  const today=toLocalDate();
  const recs = recordList
    .filter((r) => r.name === name && r.date <= today && r.date.startsWith(today.slice(0,5)))
    .sort((a, b) => b.date.localeCompare(a.date));

  const totalPts = recs.reduce((s, r) => s + r.pts, 0);

  // 활동별 합산
  const byActivity = Object.create(null);
  recs.forEach((r) => {
    byActivity[r.activity] = (byActivity[r.activity] || 0) + r.pts;
  });
  const actSorted = Object.entries(byActivity).sort((a, b) => b[1] - a[1]);

  const GRADE_COLOR = {
    "1학년": "#16a34a",
    "2학년": "#ca8a04",
    "3학년": "#dc2626",
  };
  const gradeColor = GRADE_COLOR[stu.grade] || "#3457f5";

  const modal=document.getElementById("profile-modal");
  modal.innerHTML = `
    <div class="profile-top"><strong id="profile-title">학생 상세</strong><button type="button" class="profile-close" aria-label="닫기" autofocus>×</button></div>
    <div class="profile-box" tabindex="0">
      <!-- 헤더 -->
      <div class="profile-header">
        <div class="profile-avatar">${escapeHTML(name[0])}</div>
        <div>
          <div class="profile-name">${escapeHTML(name)}</div>
          <div class="profile-meta" style="gap:6px;flex-wrap:wrap">
            ${["남","여"].includes(stu.gender) ? `<span class="gender-badge gender-${stu.gender}">${stu.gender}</span>` : ""}
            <span class="badge" style="background:${gradeColor};color:#fff;font-size:11px">${escapeHTML(stu.grade || "학년 미지정")}</span>
            <span style="color:var(--gray);font-size:13px">${escapeHTML(stu.teacher || "")}</span>
          </div>
        </div>
        <div class="profile-total">
          <div style="font-size:22px;font-weight:900;color:var(--purple)">${totalPts.toLocaleString()}P</div>
          <div style="font-size:11px;color:var(--gray)">올해 누적 마일리지</div>
        </div>
      </div>
      <div class="profile-attend-wrap"></div>
      <!-- 활동별 요약 -->
      <div class="profile-section-title">활동별 마일리지</div>
      <div class="profile-activity-bars">
        ${actSorted
          .map(([act, pts]) => {
            const pct = totalPts ? Math.round((pts / totalPts) * 100) : 0;
            const color = ACTIVITY_COLOR[act] || "#3457f5";
            return `<div class="profile-bar-row">
            <div class="profile-bar-label">${escapeHTML(act)}</div>
            <div class="profile-bar-wrap">
              <div class="profile-bar-fill" style="width:${pct}%;background:${color}"></div>
            </div>
            <div class="profile-bar-pts">${pts.toLocaleString()}P</div>
          </div>`;
          })
          .join("")}
      </div>

      <div class="profile-chart-wrap"></div>
      <!-- 활동 이력 -->
      <div class="profile-section-title">활동 이력 (${recs.length}건)</div>
      <div class="profile-history">
        ${
          recs.length === 0
            ? '<div style="text-align:center;color:var(--gray);padding:20px">활동 기록이 없습니다</div>'
            : recs
                .map((r) => {
                  const color = ACTIVITY_COLOR[r.activity] || "#3457f5";
                  return `<div class="profile-history-row">
                <div class="profile-history-date">${escapeHTML(r.date)}</div>
                <div class="profile-history-act">
                  <span style="display:inline-block;width:8px;height:8px;border-radius:50%;
                    background:${color};margin-right:6px"></span>${escapeHTML(r.activity)}
                  ${r.earlybird ? '<span style="font-size:10px;color:#ca8a04">얼리버드</span>' : ""}
                  ${r.etcName ? `<span style="font-size:11px;color:var(--gray)"> · ${escapeHTML(r.etcName)}</span>` : ""}
                </div>
                <div class="profile-history-pts" style="color:${color}">+${Number(r.pts).toLocaleString("ko-KR")}P</div>
              </div>`;
                })
                .join("")
        }
      </div>
    </div>
  `;

  renderStats(modal.querySelector(".profile-attend-wrap"),modal.querySelector(".profile-chart-wrap"),recs);
  if (!window.authState?.isAdmin && !window.authState?.isTeacher) {
    modal.querySelector(".profile-total").remove();
    modal.querySelector(".profile-activity-bars").remove();
    modal.querySelector(".profile-section-title").remove();
    modal.querySelector(".profile-chart-wrap").remove();
  }
  const dismiss=modal.querySelector(".profile-close");
  dismiss.onclick=close;
  if (window.authState?.isAdmin && stu.name) {
    const edit=document.createElement("button");
    edit.type="button";
    edit.className="profile-edit";
    edit.textContent="수정";
    edit.onclick=()=>{close();window.students.openEditModal(name);};
    dismiss.before(edit);
  }
  modal.onclick=e=>{
    if(e.target!==modal)return;
    const box=modal.getBoundingClientRect();
    if(e.clientX<box.left||e.clientX>box.right||e.clientY<box.top||e.clientY>box.bottom)close();
  };
  modal.onclose=()=>{if(!modal.open)modal.replaceChildren()};
  modal.showModal();
}

function close() {
  document.getElementById("profile-modal").close();
}

window.profile = { open, close };
