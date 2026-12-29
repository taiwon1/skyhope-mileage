import {db} from "./firebase.js?v=20261228-10";
import {doc,onSnapshot} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import {toLocalDate} from "./utils.js?v=20261228-10";

const $=id=>document.getElementById("sun-"+id);
const dialog=$("dialog");
const supported=()=>window.isSecureContext && "Notification" in window && "serviceWorker" in navigator && "PushManager" in window;
async function call(action,subscription){
  const {getFunctions,httpsCallable}=await import("https://www.gstatic.com/firebasejs/10.12.0/firebase-functions.js");
  return (await httpsCallable(getFunctions(undefined,"asia-northeast3"),"staffPush")({action,subscription:subscription?.toJSON()||null})).data;
}
async function current(){
  const reg=await navigator.serviceWorker.getRegistration("./");
  return reg?.pushManager.getSubscription();
}
export async function stopAlerts(){
  if(!supported())return;
  const sub=await current();
  if(sub){
    await sub.unsubscribe();
    await call("off",sub);
  }
}
function paint(report,pending){
  const box=$("result");
  box.replaceChildren();
  if(!report){
    box.textContent=pending?"오후 6시 기준 승인 대기 "+pending.pending+"건 · 출석을 모두 처리하면 요약이 발송됩니다.":"아직 확정된 요약이 없습니다.";
    return;
  }
  const line=(tag,text)=>{
    const el=document.createElement(tag);el.textContent=text;box.append(el);
  };
  line("strong",report.total+"명 중 "+report.count+"명 출석"+(report.total?" · "+Math.round(100*report.count/report.total)+"%":""));
  line("p","얼리버드 "+report.early+"명 · 일반 "+report.regular+"명 · 미출석 "+report.absent.length+"명");
  const groups=new Map();
  for(const {name,teacher} of report.absent){
    if(!groups.has(teacher))groups.set(teacher,[]);
    groups.get(teacher).push(name);
  }
  if(groups.size)line("b","반별 미출석");
  for(const [teacher,names] of groups)line("p",teacher+" · "+names.join(", "));
  line("p","새친구 첫 방문 "+report.visitors+"명 · 등반 "+report.joined+"명");
}
export function initSunday(admin){
  let enabled=false,off=[],busy=false;
  const toggle=$("toggle"),msg=$("status");
  const update=value=>{enabled=value;toggle.textContent=value?"이 기기 알림 끄기":"이 기기 알림 켜기"};
  $("close").onclick=()=>dialog.close();
  dialog.onclose=()=>{off.forEach(stop=>stop());off=[];$("result").replaceChildren()};
  $("open").onclick=async()=>{
    if(dialog.open)return;
    dialog.showModal();
    const day=new Date(toLocalDate()+"T00:00:00Z");
    day.setUTCDate(day.getUTCDate()-day.getUTCDay());
    const date=day.toISOString().slice(0,10);
    $("date").textContent=date+" 주일";
    let report,pending;
    paint();
    for(const key of admin?["sundayReports","sundayPending"]:["sundayReports"]){
      off.push(onSnapshot(doc(db,key,date),snap=>{
        if(key==="sundayReports")report=snap.data();else pending=snap.data();
        paint(report,pending);
      },()=>{$("result").textContent="출석 요약을 불러올 수 없어요."}));
    }
    toggle.disabled=true;
    msg.textContent="";
    if(!supported()){
      msg.textContent="알림 지원 브라우저가 필요해요. 아이폰은 홈 화면에 추가한 뒤 아이콘으로 열어주세요.";
      return;
    }
    try{
      const sub=await current();
      update(!!sub && (await call("status",sub)).enabled);
    }catch{update(false);msg.textContent="수신 상태를 확인하지 못했어요."}
    toggle.disabled=busy;
  };
  toggle.onclick=async()=>{
    if(busy)return;
    busy=toggle.disabled=true;
    msg.textContent="설정 중…";
    try{
      if(enabled){
        await stopAlerts();update(false);
      }else{
        if(await Notification.requestPermission()!=="granted"){
          msg.textContent="브라우저 설정에서 알림을 허용해주세요.";return;
        }
        const {key}=await call("key");
        await navigator.serviceWorker.register("./sunday-worker.js",{scope:"./"});
        const reg=await navigator.serviceWorker.ready;
        const sub=await reg.pushManager.getSubscription() || await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
        update((await call("on",sub)).enabled);
      }
      msg.textContent=enabled?"이 기기에서 주일 알림을 받아요.":"이 기기의 알림을 껐어요.";
    }catch{msg.textContent="설정에 실패했어요. 네트워크와 알림 권한을 확인해주세요."}
    finally{busy=toggle.disabled=false}
  };
  if(location.hash==="#sunday"){
    history.replaceState(null,"",location.pathname+location.search);
    $("open").click();
  }
}
