import {attendanceRecords, kstToday, toLocalDate} from "./utils.js?v=20261228-10";

// Both views count elapsed Sundays, including today in Korea.
export function renderStats(attendance,trend,records) {
  const now=kstToday(), today=toLocalDate();
  const rows=records.filter(r=>r.date.startsWith(today.slice(0,5)) && r.date<=today);
  const attended=attendanceRecords(rows).length;
  const day=new Date(now.getFullYear(),0,1);
  day.setDate(1+(7-day.getDay())%7);
  let weeks=0;
  for(;day<=now;day.setDate(day.getDate()+7))weeks++;
  const rate=weeks?Math.round(100*attended/weeks):0;
  attendance.classList.add("profile-attend-wrap");
  attendance.innerHTML=`
    <div class="profile-attend-label">올해 주일 출석률</div>
    <div class="profile-attend-bar-wrap"><div class="profile-attend-bar" style="width:${rate}%"></div></div>
    <div class="profile-attend-meta"><span class="profile-attend-pct">${weeks?rate+"%":"—"}</span>
    <span class="profile-attend-sub">${weeks?attended+"회 / "+weeks+"주":"첫 주일 전입니다"}</span></div>`;

  const month=now.getMonth();
  const totals=Array(12).fill(0);
  for(const r of rows)totals[Number(r.date.slice(5,7))-1]+=Number(r.pts)||0;
  const peak=Math.max(1,...totals);
  let selected=month;
  trend.classList.add("point-trend");
  trend.innerHTML=`
    <div class="trend-heading"><strong>월별 마일리지</strong>
      <output aria-live="polite"></output></div>
    <div class="trend-plot" role="group" aria-label="월별 적립 점수"></div>
    <div class="trend-nav"><button type="button">이전 달 보기</button>
      <button type="button">최근 6개월</button></div>`;
  const plot=trend.querySelector(".trend-plot");
  const nav=trend.querySelector(".trend-nav");
  nav.hidden=month<6;
  function select(i) {
    selected=i;
    trend.querySelector("output").textContent=(i+1)+"월 · "+totals[i].toLocaleString("ko-KR")+"P";
    for(const button of plot.children)button.setAttribute("aria-pressed",String(Number(button.value)===i));
  }
  function draw(start) {
    plot.replaceChildren();
    for(let i=start;i<start+6;i++){
      const button=document.createElement("button");
      button.type="button";
      button.value=String(i);
      button.disabled=i>month;
      button.setAttribute("aria-label",(i+1)+"월 "+(button.disabled?"예정":totals[i]+"점"));
      button.innerHTML=`<span><i style="height:${100*totals[i]/peak}%"></i></span>${i+1}월`;
      button.onclick=()=>select(i);
      plot.append(button);
    }
    nav.firstElementChild.disabled=start===0;
    nav.lastElementChild.disabled=start!==0;
    select(selected);
  }
  nav.firstElementChild.onclick=()=>{selected=5;draw(0)};
  nav.lastElementChild.onclick=()=>{selected=month;draw(month-5)};
  draw(Math.max(0,month-5));
}
