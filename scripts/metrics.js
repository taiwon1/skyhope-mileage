import { app } from "./firebase.js?v=20261228-12";

// Only fixed operation names and numeric measurements enter storage.
const tasks={
  staff_login:["교직원 로그인 → 반별 출석",1000],
  student_login:["학생 로그인 → QR 버튼",1000],
  restore:["로그인 유지 → 홈 준비",800],
  scan:["QR 인식 → 접수 응답",1000],
  batch:["출석 일괄 승인",1500],
  single:["개별 출석 처리",1000],
  save:["마일리지 등록",1000],
  tab:["메뉴 전환",300],
  auth_error:["인증 요청 실패",0]
};
const $=id=>document.getElementById("speed-"+id);
const key="skyhope-speed-v1", sharing=key+"-share", day=86400000;
const production=()=>location.origin==="https://taiwon1.github.io" &&
  /^\/skyhope-mileage\/(index\.html)?$/.test(location.pathname) && !location.search && !location.hash;
let sdk, perf, generation=0, memory={}, temporary=false;
document.addEventListener("visibilitychange",()=>generation++);
function read(){
  let all=memory;
  if(!temporary){
    try{all=JSON.parse(localStorage.getItem(key)||"{}")||{};}
    catch{temporary=true;}
  }
  const cutoff=Math.floor(Date.now()/day)-27;
  return Object.fromEntries(Object.keys(tasks).map(id=>[id,Array.isArray(all[id])?
    all[id].filter(r=>Array.isArray(r)&&r.length===5&&r.every(Number.isFinite)&&r[0]>=cutoff).slice(-200):[]]));
}
function store(all){
  memory=all;
  if(!temporary)try{localStorage.setItem(key,JSON.stringify(all));}catch{temporary=true;}
}
let sessionChoice;
function sharingEnabled(){
  if(sessionChoice!==undefined)return sessionChoice;
  try{return localStorage.getItem(sharing)!=="0";}catch{return false;}
}
function syncSharing(){
  const enabled=sharingEnabled();
  if(perf)perf.dataCollectionEnabled=enabled;
  // Keep the saved choice visible after the login form resets.
  $("login").defaultChecked=enabled;
  $("share").checked=$("login").checked=enabled;
}
async function share(id,start,ms,failed,count,retry){
  if(!production()||!sharingEnabled())return;
  try{
    const api=await (sdk??=import("https://www.gstatic.com/firebasejs/10.12.0/firebase-performance.js"));
    if(!production()||!sharingEnabled())return;
    perf??=api.initializePerformance(app,{instrumentationEnabled:false,dataCollectionEnabled:true});
    if(!perf)return;
    api.trace(perf,"sky_"+id).record(start,ms,{metrics:{failed,count,retry}});
  }catch{
    sdk=null;
    $("status").textContent="공유에 연결하지 못했어요. 기기 기록은 계속 측정해요.";
  }
}

export function measure(task,count=1,retry=false,tick=performance.now()){
  const start=Math.round((performance.timeOrigin||Date.now()-performance.now())+tick), epoch=generation;
  let done=document.hidden;
  return (ok=true,id=task)=>{
    if(done||epoch!==generation||!Object.prototype.hasOwnProperty.call(tasks,id))return;
    done=true;
    const ms=Math.max(1,Math.round(performance.now()-tick));
    const sample=[Math.floor(start/day),ms,Number(!ok),count,Number(retry)];
    const all=read();
    all[id]=[...all[id].slice(-199),sample];
    store(all);
    void share(id,start,...sample.slice(1));
  };
}

// Explicit login starts at submit. Session restoration includes navigation time.
let login;
const restored=measure("restore",1,false,0);
export function startLogin(){login=measure("staff_login");}
export function loginError(){login?.(false,"auth_error");login=null;}
let homeReady=false;
export function ready(type){
  if(homeReady)return;
  homeReady=true;
  if(login)login(true,type);
  else restored();
  login=null;
}

function render(){
  const all=read(), list=$("list");
  list.replaceChildren();
  for(const [id,[title,goal]] of Object.entries(tasks)){
    const rows=all[id];
    if(!rows.length)continue;
    const sorted=rows.filter(r=>!r[2]).map(r=>r[1]).sort((a,b)=>a-b);
    const n=sorted.length, fail=rows.length-n, attempts=rows.filter(r=>r[4]).length;
    const card=document.createElement("section");
    const heading=document.createElement("strong");
    heading.textContent=title;
    card.append(heading);
    function line(t){const el=document.createElement("div");el.textContent=t;card.append(el);}
    if(n){
      const median=Math.round((sorted[Math.floor((n-1)/2)]+sorted[Math.floor(n/2)])/2);
      const slow=n>=20?sorted[Math.ceil(n*.95)-1]+"ms":"표본 부족";
      line("중앙값 "+median+"ms · P95 "+slow);
      if(goal)line("목표 "+goal+"ms"+(median>goal?" 초과":" 이내"));
      card.classList.toggle("over",median>goal);
    }
    if(id==="auth_error")line(rows.length+"회 · 비밀번호 오류 포함");
    else {
      line("총 "+rows.length+"회 · 실패 "+fail+"회 ("+Number((100*fail/rows.length).toFixed(1))+"%)");
      if(id==="batch"||id==="save")
        line("평균 "+(rows.reduce((s,r)=>s+r[3],0)/rows.length).toFixed(1)+"건씩 · 재시도 "+attempts+"회 ("+Number((100*attempts/rows.length).toFixed(1))+"%)");
    }
    list.append(card);
  }
  if(!list.children.length)list.textContent="아직 측정한 작업이 없어요.";
  syncSharing();
  if(temporary)$("status").textContent="브라우저 저장소를 사용할 수 없어 이 화면에서만 기록해요.";
}
for(const button of document.querySelectorAll(".speed-open"))button.onclick=()=>{
  render();
  $("panel").showModal();
};
$("close").onclick=()=>$("panel").close();
window.addEventListener("storage",event=>{
  if(event.key!==sharing && event.key!==null)return;
  sessionChoice=undefined;
  syncSharing();
  $("status").textContent="";
});
$("reset").onclick=()=>{
  if(!confirm("이 브라우저의 성능 기록만 지울까요? 출석과 마일리지는 유지돼요."))return;
  store({});
  render();
};
syncSharing();
$("login").onchange=$("share").onchange=event=>{
  const enable=event.currentTarget.checked;
  try{
    localStorage.setItem(sharing,enable?"1":"0");
    sessionChoice=undefined;
    $("status").textContent=enable?(production()?"다음 측정부터 공유해요.":"운영 사이트의 기본 주소에서만 공유해요."):"공유를 껐어요.";
  }catch{
    sessionChoice=false;
    $("status").textContent="설정을 저장할 수 없어 이 화면에서는 공유하지 않아요.";
  }
  syncSharing();
};
