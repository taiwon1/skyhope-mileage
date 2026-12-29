import {studentList} from "./students.js?v=20261228-11";
import {getAuth, EmailAuthProvider, reauthenticateWithCredential} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";

const byId=id=>document.getElementById(id);
const issue=byId("issue-password"), redeem=byId("redeem-password");
export const isTemporary=value=>/^SH-[A-Za-z0-9_-]{24}$/.test(value);

async function call(name,data) {
  const {getFunctions,httpsCallable}=await import("https://www.gstatic.com/firebasejs/10.12.0/firebase-functions.js");
  const fn=httpsCallable(getFunctions(undefined,"asia-northeast3"),name);
  return (await fn(data)).data;
}

function open(dialog,submit) {
  const form=dialog.querySelector("form"), status=dialog.querySelector("[role=status]");
  const close=dialog.querySelector(".recovery-close");
  let busy=false;
  status.textContent="";
  close.onclick=()=>dialog.close();
  dialog.oncancel=e=>{if(busy)e.preventDefault()};
  dialog.onclose=()=>{
    form.reset();
    form.onsubmit=null;
    dialog.querySelectorAll("input").forEach(input=>input.value="");
    status.textContent="";
  };
  form.onsubmit=async e=>{
    e.preventDefault();
    if(busy) return;
    busy=close.disabled=true;
    for (const el of form.elements) el.disabled=true;
    status.textContent="처리 중…";
    try {
      await submit(form,status);
    } catch(error) {
      status.textContent=error.code==="auth/network-request-failed" ? "인터넷 연결을 확인하고 다시 시도해주세요." :
        error.code?.startsWith("auth/") ? "최고관리자 비밀번호를 확인해주세요." :
        error.code==="functions/permission-denied" ? "계정 연결이나 권한이 변경됐을 수 있어요. 최고관리자에게 계정 확인을 요청해주세요." :
        ["functions/already-exists","functions/failed-precondition","functions/invalid-argument","functions/unavailable","functions/aborted"].includes(error.code) ? error.message :
        "처리하지 못했어요. 서버 연결과 계정 권한을 확인해주세요.";
    } finally {
      busy=close.disabled=false;
      for (const el of form.elements) el.disabled=false;
    }
  };
  dialog.showModal();
}

export function resetButton(uid,name,role,label) {
  const button=document.createElement("button");
  button.type="button";
  button.textContent="비밀번호 초기화";
  button.onclick=()=>{
    const user=getAuth().currentUser;
    if (!window.authState?.isAdmin || !user || user.uid===uid) return;
    byId("issue-account").textContent=label;
    const form=issue.querySelector("form"), output=issue.querySelector("div");
    form.hidden=false;
    output.hidden=true;
    open(issue,async (_,status)=>{
      const input=form.querySelector("input");
      const credential=EmailAuthProvider.credential(user.email,input.value);
      input.value="";
      await reauthenticateWithCredential(user,credential);
      const {temporary,expires}=await call("issueTemporaryPassword",{uid,name,role});
      const end=new Intl.DateTimeFormat("ko-KR",{timeZone:"Asia/Seoul",month:"long",day:"numeric",
        hour:"numeric",minute:"2-digit"}).format(expires);
      byId("issue-expiry").textContent=end+"(한국 시간)까지";
      form.hidden=true;
      output.hidden=false;
      output.querySelector("input").value=temporary;
      status.textContent="";
      byId("copy-password").focus();
    });
  };
  return button;
}

byId("copy-password").onclick=async()=>{
  const field=issue.querySelector("input[readonly]"), status=issue.querySelector("[role=status]");
  try {
    await navigator.clipboard.writeText(field.value);
    status.textContent="복사했어요. 전달 후 클립보드를 비워주세요.";
  } catch {
    field.focus();field.select();
    status.textContent="선택한 임시 비밀번호를 직접 복사해주세요.";
  }
};

export function configureNewPassword(form,numeric=true) {
  for(const field of form.querySelectorAll('input[autocomplete="new-password"]')){
    field.minLength=numeric?6:8;
    field.maxLength=128;
    field.inputMode=numeric?"numeric":"text";
    field.placeholder=numeric?"숫자 6자리 이상":"8자 이상";
    field.oninput=numeric?()=>{field.value=field.value.replace(/[^0-9]/g,"");}:null;
    if(numeric)field.pattern="[0-9]{6,128}";
    else field.removeAttribute("pattern");
  }
}
export function redeemTemporary(email,temporary,login) {
  configureNewPassword(redeem);
  redeem.querySelector("h2").textContent=login?"첫 비밀번호 설정":"새 비밀번호 설정";
  redeem.querySelector("p").textContent=login?"로그인 아이디는 "+login+"입니다. 아이디를 기억하고 본인만의 비밀번호를 정해주세요.":"임시 비밀번호를 새 비밀번호로 바꾼 후 로그인해주세요.";
  open(redeem,async (form,status)=>{
    const [password,repeat]=[...form.querySelectorAll("input")].map(el=>el.value);
    if (password!==repeat || isTemporary(password.trim())) {
      status.textContent="임시 비밀번호와 다른 새 비밀번호를 두 번 똑같이 입력해주세요.";
      return;
    }
    try { await call("changeTemporaryPassword",{email,temporary,password}); }
    catch(e){
      if(login && e.code==="functions/failed-precondition"){
        status.textContent="이미 사용했거나 만료된 링크예요. 관리자에게 새 링크를 요청해주세요.";return;
      }
      throw e;
    }
    redeem.close();
    byId("entry-error").textContent="변경했어요. 새 비밀번호로 로그인해주세요.";
    byId("admin-pw-input").focus();
  });
}

const invite=byId("invite");
function showInvite(existing,defaultRole="student",reissue=false){
  if(!window.authState?.isAdmin)return;
  const form=invite.querySelector("form"),result=invite.querySelector("div");
  form.hidden=false;result.hidden=true;
  const role=byId("invite-role"),student=byId("invite-student"),name=byId("invite-name"),teacher=byId("invite-class"),login=byId("invite-login");
  const duty=byId("invite-duty");
  role.value=existing?.role||defaultRole;
  duty.value="general";
  login.value=existing?.login||"";
  login.readOnly=!!existing;
  invite.querySelector("h2").textContent=existing?existing.name+(reissue?" · 링크 재발급":" · 링크 만들기"):"계정 초대";
  form.querySelector("[type=submit]").textContent=existing?(reissue?"새 링크 만들기 (이전 링크 만료)":"링크 만들기"):"계정 생성 및 링크 만들기";
  role.onchange=()=>{
    role.parentElement.hidden=!!existing;
    student.parentElement.hidden=!!existing || role.value!=="student";
    name.parentElement.hidden=!!existing || role.value==="student";
    duty.parentElement.hidden=!!existing || role.value!=="teacher";
    teacher.parentElement.hidden=duty.parentElement.hidden || duty.value==="general";
    teacher.required=!teacher.parentElement.hidden;
    student.required=!student.parentElement.hidden;
    name.required=!name.parentElement.hidden;
  };
  duty.onchange=role.onchange;
  role.onchange();
  open(invite,async (_,status)=>{
    if (!window.authState?.isAdmin || !getAuth().currentUser) throw Error("로그인이 필요합니다.");
    const chosen=student.selectedOptions[0];
    const data=existing||{login:login.value,role:role.value,
      name:role.value==="student"?student.value:name.value.trim(),
      duty:duty.value,
      teacher:role.value==="student"?chosen.dataset.teacher:role.value==="teacher" && duty.value!=="general"?teacher.value:""};
    const response=await call("issueInvitation",data);
    const link=new URL(location.hostname==="127.0.0.1" || location.hostname==="localhost"
      ? "https://taiwon1.github.io/skyhope-mileage/" : location.pathname,location.origin);
    link.hash="invite="+response.login+"."+response.temporary;
    byId("invite-url").value=link.href;
    byId("invite-info").textContent=data.name+" · 아이디 "+response.login;
    const deadline=new Intl.DateTimeFormat("ko-KR",{timeZone:"Asia/Seoul",dateStyle:"medium",timeStyle:"short"}).format(response.expires);
    byId("invite-expiry").textContent=deadline+"까지 (한국 시간)";
    form.hidden=true;result.hidden=false;status.textContent="";
    const share=byId("invite-share");
    share.hidden=typeof navigator.share!=="function";
    (share.hidden?byId("invite-copy"):share).focus();
  });
}
export function initInvites(){
  bindSharing();
  const teacher=byId("invite-class");
  teacher.innerHTML=byId("in-filter-teacher").innerHTML;
  teacher.options[0].text="담당 반 선택";
  byId("invite-open").onclick=()=>inviteNew();
}
export function inviteNew(selected=""){
    if (!window.authState?.isAdmin)return;
    const defaultRole=!selected && byId("show-staff").getAttribute("aria-pressed")==="true"?"teacher":"student";
    if(invite.open)return;
    const select=byId("invite-student");
    select.replaceChildren(new Option("학생 선택",""));
    for(const s of studentList.filter(s=>!s.accountUid)){
      const option=new Option(s.name+" · "+(s.teacher||"미배정"),s.name);
      option.dataset.teacher=s.teacher||"";
      select.add(option);
    }
    if(selected)select.value=selected;
    if(selected && !select.value){alert("이미 연결되었거나 명단이 변경됐어요.");return;}
    showInvite(null,defaultRole);
}
function bindSharing(){
  byId("invite-share").onclick=async()=>{
    const url=byId("invite-url").value,status=invite.querySelector("[role=status]");
    if(!window.authState?.isAdmin || !invite.open || !url)return;
    status.textContent="";
    try {
      await navigator.share({title:"하늘소망 고등부 마일리지",text:"고등부 마일리지 첫 로그인 안내입니다. "+byId("invite-expiry").textContent+" 아래 링크에서 비밀번호를 설정해 주세요. 본인만 사용할 수 있는 링크입니다.",url});
    } catch(error) {
      if(error.name!=="AbortError") status.textContent="공유 메뉴를 열지 못했어요. 링크를 복사해서 전달해주세요.";
    }
  };
  byId("invite-copy").onclick=async()=>{
    const field=byId("invite-url"),status=invite.querySelector("[role=status]");
    try{await navigator.clipboard.writeText(field.value);status.textContent="복사했어요. 개인 메시지로만 전달해주세요."}
    catch{field.select();status.textContent="선택한 링크를 직접 복사해주세요."}
  };
}
export function cancelInvitation(uid,account,role){
  return call("issueInvitation",{uid,name:account.name,role,login:account.login,cancel:true,expires:account.inviteExpiresAt});
}
export function inviteButton(uid,login,name,role,reissue=false){
  const button=document.createElement("button");
  button.textContent=reissue?"재발급":"링크 만들기";
  button.setAttribute("aria-label",name+" "+button.textContent);
  button.type="button";
  button.className="make-invite";
  button.onclick=()=>showInvite({uid,login,name,role},role,reissue);
  return button;
}
export function openInvitation(){
  if(!location.hash.startsWith("#invite="))return;
  const params=/^#invite=([a-z0-9]{4,24})\.(SH-[A-Za-z0-9_-]{24})$/.exec(location.hash);
  history.replaceState(null,"",location.pathname+location.search);
  if(!params){byId("entry-error").textContent="초대 링크를 다시 확인해주세요.";return}
  const [,login,temporary]=params;
  byId("account-id").value=login;
  redeemTemporary(login+"@students.skyhope.example",temporary,login);
}
