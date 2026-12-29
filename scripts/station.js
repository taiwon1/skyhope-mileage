import { decode, enqueue } from "./qr.js?v=20261228-10";
import { toLocalDate, validDate } from "./utils.js?v=20261228-10";

const key="skyhope-station-v1";
const el=id=>document.getElementById("station-"+id);
const video=el("video"), hint=el("hint"), result=el("result"), lock=el("lock");
const form=el("form"), password=form.querySelector("input");
const prompt="카메라에 QR을 비추면 자동으로 접수돼요.";
const [scanTitle,doneTitle]=document.querySelectorAll(".station-copy h1 span");
const station=document.getElementById("station"), student=result.querySelector("strong");
let session, generation=0, timer, resultTimer, wake, verifying=false;
const active=()=>document.body.dataset.view==="station";
function clearResult() {
  clearTimeout(resultTimer);
  result.classList.remove("compact");
  scanTitle.hidden=false;
  doneTitle.hidden=true;
  result.hidden=true;
  student.textContent=result.lastElementChild.textContent="";
  delete station.dataset.scan;
}
function stop() {
  generation++;
  clearTimeout(timer);
  clearResult();
  video.srcObject?.getTracks().forEach(t=>t.stop());
  video.srcObject=null;
  wake?.release().catch(()=>{});
  wake=null;
}
function paused(text,retry=true) {
  stop();
  hint.textContent=text;
  el("retry").hidden=!retry;
}
async function startCamera(){
  stop();
  if (!active() || document.hidden || lock.open) return;
  const id=generation;
  const valid=()=>id===generation && active() && !document.hidden && !lock.open;
  const sameDay=()=>session.day===toLocalDate();
  if (!sameDay()) return paused("날짜가 바뀌었어요. 선생님이 종료 후 출석 주일을 다시 선택해주세요.",false);
  if (!navigator.mediaDevices?.getUserMedia) return paused("카메라를 사용하려면 HTTPS 또는 이 기기의 로컬 주소로 접속해주세요.",false);
  el("retry").hidden=true;
  hint.textContent="카메라를 준비하고 있어요.";
  try {
    await import("./qr-reader.js?v=20261228-10");
    if (!valid()) return;
    const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:"user"}},audio:false});
    if (!valid()) { stream.getTracks().forEach(t=>t.stop()); return; }
    video.srcObject=stream;
    stream.getVideoTracks()[0].onended=()=>{if(valid()) paused("카메라 연결이 끊겼어요.")};
    await video.play();
    if (!valid()) return;
    navigator.wakeLock?.request("screen").then(w=>{if(valid()) wake=w; else w.release()}).catch(()=>{});
    hint.textContent=prompt;
    let last="",blank=0;
    async function scan(){
      if (!valid()) return;
      if (!sameDay()) return paused("날짜가 바뀌었어요. 출석 주일을 다시 선택해주세요.",false);
      try {
        const code=decode(video,video.videoWidth,video.videoHeight);
        if (!code) {
          if (++blank>=3) last="";
        } else {
          blank=0;
          if (code!==last) {
            clearResult();
            last=code;
            station.dataset.scan="checking";
            hint.textContent="출석 확인 중…";
            const {name,added}=await enqueue(code,session.date,new Date(),()=>valid() && sameDay());
            if (!valid()) return;
            station.dataset.scan=added?"received":"duplicate";
            student.textContent=name+" 학생";
            result.lastElementChild.textContent=added?"출석이 접수됐어요":"이미 접수됐어요";
            scanTitle.hidden=true;
            doneTitle.hidden=false;
            result.hidden=false;
            hint.textContent="선생님이 승인하면 마일리지가 적립돼요.";
            // Keep feedback visible while the camera looks for the next card.
            resultTimer=setTimeout(()=>{
              if (!valid()) return;
              clearResult();
              hint.textContent=prompt;
            },1500);
            timer=setTimeout(()=>{
              if (!valid()) return;
              result.classList.add("compact");
              scanTitle.hidden=false;
              doneTitle.hidden=true;
              hint.textContent="다음 학생도 QR을 비춰 주세요.";
              scan();
            },600);
            return;
          }
        }
      } catch(error) {
        if (!valid()) return;
        clearResult();
        station.dataset.scan="error";
        hint.textContent=error.code || !(error instanceof Error) ? "접수하지 못했어요. 인터넷 연결을 확인하고 다시 비춰주세요." : error.message;
        resultTimer=setTimeout(()=>{
          if (!valid()) return;
          clearResult();
          hint.textContent=prompt;
        },2400);
        timer=setTimeout(scan,600);
        return;
      }
      timer=setTimeout(scan,220);
    }
    scan();
  } catch {
    if(valid()) paused("카메라 사용 권한을 허용하고 다시 시작해주세요.");
  }
}

export function setupStation(show,verify,initStaff){
  let initialized=false;
  function staff(){
    show("staff");
    if (!initialized) { initialized=true; initStaff(); }
  }
  function enter(value){
    session=value;
    document.querySelectorAll("dialog[open]").forEach(dialog=>dialog.close());
    show("station");
    el("date").textContent=value.date+" 주일";
    startCamera();
  }
  function restore(){
    const saved=localStorage.getItem(key);
    if (!saved) return staff();
    const value=JSON.parse(saved);
    if (!validDate(value.date) || new Date(value.date+"T12:00:00").getDay()!==0) value.day="";
    enter(value);
  }
  window.addEventListener("station-start",event=>{
    const value={date:event.detail,day:toLocalDate()};
    try { localStorage.setItem(key,JSON.stringify(value)); }
    catch { alert("브라우저 저장소를 허용한 뒤 다시 시도해주세요."); return; }
    enter(value);
    document.documentElement.requestFullscreen?.().catch(()=>{});
  });
  window.addEventListener("storage",e=>{
    if (e.key===key && e.newValue) location.reload();
  });
  window.addEventListener("pagehide",stop);
  window.addEventListener("pageshow",e=>{if(e.persisted) location.reload()});
  document.addEventListener("visibilitychange",()=>{
    if (!active()) return;
    if (document.hidden) { stop();password.value=""; }
    else if (!lock.open) startCamera();
  });
  el("retry").onclick=startCamera;
  let exitTimer;
  function delayClose(){
    clearTimeout(exitTimer);
    exitTimer=setTimeout(()=>{if(lock.open && !verifying) lock.close()},20000);
  }
  password.oninput=delayClose;
  el("exit").onclick=()=>{
    stop();
    hint.textContent="스캔 일시 정지";
    form.querySelector("p").textContent="";
    lock.showModal();
    delayClose();
    password.focus();
  };
  lock.oncancel=e=>{if(verifying)e.preventDefault()};
  form.querySelector("button").onclick=()=>lock.close();
  lock.onclose=()=>{clearTimeout(exitTimer);form.reset();if(active()) startCamera()};
  form.onsubmit=async e=>{
    e.preventDefault();
    if(verifying) return;
    verifying=true;
    const status=form.querySelector("p");
    status.textContent="확인 중…";
    for(const control of form.elements) control.disabled=true;
    try {
      await verify(password.value);
      localStorage.removeItem(key);
      lock.close();
      if(document.fullscreenElement) document.exitFullscreen().catch(()=>{});
      staff();
    } catch {
      status.textContent="종료하지 못했어요. 비밀번호와 인터넷 연결을 확인해주세요.";
      delayClose();
    } finally {
      password.value="";
      verifying=false;
      for(const control of form.elements) control.disabled=false;
    }
  };
  restore();
}
