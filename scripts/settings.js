import {db} from "./firebase.js?v=20261228-10";
import {doc,onSnapshot,runTransaction} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import {toLocalDate} from "./utils.js?v=20261228-10";

const defaults = {
  "주일예배 출석":100, "얼리버드":150, "금요기도회 참석":50, "대표기도":300,
  "주일예배 찬양팀 섬김":50, "주일예배 안내팀 섬김":30, "수련회 참여":500, "새친구 전도":1000
};
const $ = id => document.getElementById(id);
const currentYear = () => toLocalDate().slice(0,4);
const config = doc(db,"system","settings");
const clock = doc(db,"system","activityClock");
const kinds = ["ranking","summary"];
export const points = {...defaults};
export let policy = {cutoff:"10:00",revision:0};
export const mayView = () => !!(window.authState?.isAdmin || window.authState?.isTeacher);
function updateLabels() {
  const normal=points["주일예배 출석"],early=points["얼리버드"];
  for (const option of $("in-activity").options) {
    if (Object.hasOwn(points,option.value)) option.textContent=option.value+" ("+points[option.value]+"P"+(option.value==="주일예배 출석"?" / "+early+"P":"")+")";
  }
  document.querySelectorAll(".attend-pts").forEach((el,i)=>el.textContent=(i ? normal : early)+"P");
  $("change-early").options[0].text="일반 "+normal+"P";
  $("change-early").options[1].text="얼리버드 "+early+"P";
  $("qr-policy").textContent="태블릿 첫 인식 시각 기준 · "+policy.cutoff+" 전 얼리버드 "+early+"P / 이후 일반 "+normal+"P";
  document.querySelectorAll("#newcomer-row label span").forEach(el=>{
    el.textContent=el.textContent.replace(/\d+P/,points["새친구 전도"]+"P");
  });
  for (const kind of kinds) {
    const allowed=!!mayView(kind);
    document.querySelectorAll('[data-tab="'+kind+'"],#tab-'+kind).forEach(el=>{
      el.classList.toggle("admin-only",!allowed);
      el.hidden=!allowed;
    });
    if (!allowed && $("tab-"+kind).classList.contains("active")) window.app.showTab("home");
  }
  window.dispatchEvent(new Event("policy-changed"));
}

export function watchSettings(failed) {
  let started=false, ready, latest, stopped=false;
  function apply(){
    if (!ready || !latest || stopped) return;
    const data=latest;
    if (started && policy.revision===(data.revision||0)) return;
    policy={cutoff:"10:00",revision:0,...data};
    Object.assign(points,defaults,data.points);
    updateLabels();
    if (!started) {
      started=true;
      if (window.authState?.isAdmin) initSettings();
      ready();
    }
  }
  onSnapshot(config,{includeMetadataChanges:true},snap=>{
    if (snap.metadata?.hasPendingWrites || snap.metadata?.fromCache) return;
    latest=snap.data() || {};
    apply();
  },()=>{stopped=true;failed();});
  return callback=>{ready=callback;apply();};
}

export function markMove(tx,movedFrom,movedTo) {
  if(movedFrom)tx.set(clock,{revision:policy.revision,stamp:crypto.randomUUID(),movedFrom,movedTo});
}

function initSettings() {
  const panel=$("settings-panel"), form=$("settings-form"), status=$("settings-message");
  const inputs=new Map();
  let editingRevision;
  for (const name of Object.keys(defaults)) {
    const label=document.createElement("label");
    const input=document.createElement("input");
    label.textContent=name+(name==="수련회 참여"?" (하루)":"");
    input.type="number"; input.min=1; input.max=1000000; input.required=true;
    input.name=name; input.inputMode="numeric";
    label.append(input);
    $("settings-points").append(label);
    inputs.set(name,input);
  }
  $("settings-open").onclick=()=>{
    if (!window.authState.isAdmin) return;
    for (const [name,input] of inputs) input.value=points[name];
    editingRevision=policy.revision;
    $("settings-display").value=window.authState.name==="최고관리자" ? "" : window.authState.name;
    $("settings-cutoff").value=policy.cutoff;
    status.textContent="";
    panel.showModal();
  };
  $("settings-close").onclick=()=>panel.close();
  panel.oncancel=e=>{if ($("settings-save").disabled) e.preventDefault();};
  form.onsubmit=async event=>{
    event.preventDefault();
    if (!window.authState.isAdmin || $("settings-save").disabled) return;
    const values=Object.fromEntries([...inputs].map(([name,input])=>[name,Number(input.value)]));
    const display=$("settings-display").value.trim();
    const next={points:values,cutoff:$("settings-cutoff").value,year:currentYear(),revision:editingRevision+1,
      ranking:false,summary:false};
    if (Object.values(values).some(n=>!Number.isSafeInteger(n)||n<1||n>1000000) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(next.cutoff)) {
      status.textContent="점수는 1~1,000,000 사이 정수로 입력하고 시각을 확인하세요."; return;
    }
    const controls=[...form.elements];
    controls.forEach(c=>c.disabled=true);
    status.textContent="저장 중…";
    try {
      await runTransaction(db,async tx=>{
        const saved=(await tx.get(config)).data();
        if ((saved?.revision||0)!==editingRevision) throw Error("다른 기기에서 설정을 변경했습니다. 다시 열어 확인하세요.");
        tx.set(config,next);
        if (display && display!==window.authState.name) tx.update(doc(db,"staff",window.authState.uid),{name:display});
      });
      editingRevision=next.revision;
      status.textContent="저장했습니다. 기존 기록의 점수는 유지됩니다.";
    } catch(error) {status.textContent="저장 실패 · "+error.message;}
    finally {controls.forEach(c=>c.disabled=false);}
  };
}
