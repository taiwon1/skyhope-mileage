import { getAuth, onAuthStateChanged, signInWithEmailAndPassword,
  EmailAuthProvider, reauthenticateWithCredential, updatePassword, sendPasswordResetEmail,
  setPersistence, browserLocalPersistence, browserSessionPersistence, signOut }
  from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { collection, doc, onSnapshot, query, where, runTransaction, deleteDoc }
  from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import { startLogin, loginError, ready } from "./metrics.js?v=20261228-11";
import { db } from "./firebase.js?v=20261228-11";
import { addClassOption, attendanceRecords, toLocalDate, kstToday } from "./utils.js?v=20261228-11";
import { init } from "./app.js?v=20261228-11";
import { renderStats } from "./student-stats.js?v=20261228-11";
import { setupStation } from "./station.js?v=20261228-11";
import { setupIllustrations } from "./illustration.js?v=20261228-11";
import { initDesk, setPass, newToken } from "./qr.js?v=20261228-11";
import { initYears } from "./history.js?v=20261228-11";
import { watchSettings } from "./settings.js?v=20261228-11";
import { initSunday, stopAlerts } from "./sunday.js?v=20261228-11";
import { studentList } from "./students.js?v=20261228-11";
import { inviteNew, cancelInvitation, configureNewPassword, initInvites, inviteButton, openInvitation, resetButton, redeemTemporary, isTemporary } from "./recovery.js?v=20261228-11";

const activityIcon = setupIllustrations();
const auth = getAuth();
const byId = id => document.getElementById(id);
const form = byId("account-form");

let currentUid;
let staffRole;
let stopRecords;
let stopNotices;
let linkedName;

function show(view) {
  document.body.dataset.view = view;
  byId("loading-overlay").style.display = "none";
}

byId("reset-email").onclick = async event => {
  const email = byId("account-id").value.trim();
  const error = byId("entry-error");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || /\.example$/i.test(email)) {
    error.textContent = "아이디 칸에 가입한 이메일 주소를 입력하세요.";
    return;
  }
  event.target.disabled = true;
  try {
    await sendPasswordResetEmail(auth, email);
    error.textContent = "가입된 이메일의 받은편지함과 스팸함을 확인하세요.";
  } catch {
    error.textContent = "메일을 요청하지 못했습니다. 잠시 후 다시 시도하세요.";
  } finally { event.target.disabled = false; }
};

const dialog = byId("password-dialog");
const passwordForm = byId("password-form");
const passwordStatus = byId("password-status");
document.querySelectorAll(".change-password").forEach(button => {
  button.onclick = () => {
    passwordStatus.textContent = "";
    configureNewPassword(passwordForm,!window.authState?.isAdmin);
    dialog.showModal();
  };
});
dialog.onclose = () => passwordForm.reset();
dialog.oncancel = event => { if (passwordForm.querySelector(":disabled")) event.preventDefault(); };
byId("password-close").onclick = () => dialog.close();
passwordForm.onsubmit = async event => {
  event.preventDefault();
  const [old, next, repeat] = [...passwordForm.querySelectorAll("input")].map(input => input.value);
  if (!window.authState?.isAdmin && !/^[0-9]{6,128}$/.test(next)) { passwordStatus.textContent="숫자 6자리 이상 입력해주세요.";return; }
  if (isTemporary(next.trim())) { passwordStatus.textContent="임시 비밀번호 형식은 사용할 수 없습니다.";return; }
  if (next !== repeat || old === next) {
    passwordStatus.textContent = next !== repeat ? "새 비밀번호가 일치하지 않습니다." : "다른 비밀번호를 입력하세요.";
    return;
  }
  const user = auth.currentUser;
  const controls = passwordForm.querySelectorAll("button,input");
  controls.forEach(control => control.disabled = true);
  passwordStatus.textContent = "변경 중…";
  try {
    await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, old));
    await updatePassword(user, next);
    passwordForm.reset();
    passwordStatus.textContent = "비밀번호를 변경했습니다.";
  } catch {
    passwordStatus.textContent = "변경하지 못했습니다. 현재 비밀번호와 인터넷 연결을 확인하세요.";
  } finally { controls.forEach(control => control.disabled = false); }
};

form.onsubmit = async event => {
  event.preventDefault();
  const id = byId("account-id").value.trim().toLowerCase();
  const password = byId("admin-pw-input").value;
  const error = byId("entry-error");
  if (!/^[a-z0-9]{4,24}$/.test(id) && !id.includes("@")) {
    error.textContent = "아이디는 영문과 숫자로 4~24자까지 입력하세요.";
    return;
  }
  if (isTemporary(password.trim())) {
    byId("admin-pw-input").value="";
    error.textContent="";
    redeemTemporary(id.includes("@")?id:id+"@students.skyhope.example",password.trim());
    return;
  }
  const submit = byId("login-submit");
  if (submit.disabled) return;
  submit.disabled = true;
  startLogin();
  submit.textContent="로그인 중…";
  submit.setAttribute("aria-busy","true");
  const waiting=setTimeout(()=>submit.textContent="연결을 기다리고 있어요…",4000);
  error.textContent = "";
  try {
    await setPersistence(auth, byId("remember-login").checked ? browserLocalPersistence : browserSessionPersistence);
    const authenticate = signInWithEmailAndPassword;
    await authenticate(auth, id.includes("@") ? id : id + "@students.skyhope.example", password);
    form.reset();
    error.textContent = "";
  } catch (cause) {
    loginError();
    error.textContent = ({
      "auth/email-already-in-use": "이미 사용 중인 아이디입니다.",
      "auth/too-many-requests": "잠시 후 다시 시도하세요.",
      "auth/network-request-failed": "인터넷 연결을 확인해주세요.",
      "auth/operation-not-allowed": "관리자가 로그인 설정을 확인해야 합니다."
    })[cause.code] || "아이디와 비밀번호를 확인해주세요.";
  } finally {
    clearTimeout(waiting);
    submit.disabled = false;
    submit.textContent="로그인";
    submit.removeAttribute("aria-busy");
  }
};

for (const button of document.querySelectorAll(".logout")) {
  button.onclick = async () => { if (staffRole && staffRole!=="student") await stopAlerts().catch(()=>{}); await signOut(auth); };
}

function failClosed() {
  loginError();
  byId("slow-reload").hidden=true;
  document.body.dataset.view = "error";
  const overlay = byId("loading-overlay");
  overlay.style.display = "flex";
  overlay.querySelector(".spinner").hidden = true;
  overlay.querySelector("p").textContent = "계정을 확인하지 못했어요.";
  const retry = document.createElement("button");
  retry.textContent = "다시 확인";
  retry.onclick = () => location.reload();
  overlay.append(retry, document.querySelector(".logout").cloneNode(true));
  overlay.lastChild.onclick = () => signOut(auth);
}

onAuthStateChanged(auth, user => {
  if (currentUid && user?.uid !== currentUid) {
    window.authState = { isAdmin: false, isTeacher: false };
    document.body.dataset.view = "error";
    location.reload();
    return;
  }
  if (!user) { show("login"); openInvitation(); return; }
  currentUid = user.uid;
  const overlay=byId("loading-overlay");
  window.watchLoginDelay();
  overlay.style.display="flex";
  overlay.querySelector("p").textContent="계정과 권한을 확인하고 있어요.";
  // Start both reads now. Only apply policy after the server has confirmed the role.
  const applySettings=watchSettings(failClosed);
  onSnapshot(doc(db, "staff", user.uid), {includeMetadataChanges:true}, snapshot => {
    if (snapshot.metadata?.hasPendingWrites || snapshot.metadata?.fromCache) return;
    const role = snapshot.data()?.role || "student";
    const assigned = ["manager","teacher"].includes(role) ? snapshot.data().teacher || "" : "";
    if (staffRole && (staffRole !== role || assigned !== (window.authState?.teacher || ""))) return location.reload();
    if (staffRole) {
      if (role==="admin" && snapshot.data()?.name) {
        window.authState.name=snapshot.data().name;
        byId("staff-name").textContent=window.authState.name;
        byId("name-setup").hidden=true;
      }
      return;
    }
    staffRole = role;
    if (!["teacher","manager","admin"].includes(role)) {
      applySettings(()=>watchAccount(user.uid));
      return;
    }
    window.authState = { isAdmin: role === "admin", isTeacher: role !== "admin", isManager:role==="manager", teacher: assigned,
      uid:user.uid, name:snapshot.data().name || (role === "admin" ? "최고관리자" : role==="manager" ? "교역자" : "교사") };
    if (assigned) {
      addClassOption(assigned);
      for (const id of ["stu-filter-teacher", "rec-filter-teacher"]) {
        byId(id).value = assigned;
      }
      window.students.applyFilter();
    }
    applySettings(()=>{
      document.body.className = role === "manager" ? "teacher-mode manager-mode" : role + "-mode";
      byId("staff-level").textContent = ({admin:"최고관리자",manager:"교역자",teacher:"교사"})[role];
      byId("staff-name").textContent=snapshot.data()?.name || user.displayName || (role==="admin"?"관리자님":role==="manager"?"교역자님":"선생님");
      if (role==="admin" && !snapshot.data()?.name) {
        byId("name-setup").hidden=false;
        byId("name-setup").onclick=()=>{byId("settings-open").click();byId("settings-display").focus();};
      }
      byId("mode-btn").textContent="로그아웃";
      if (role==="manager") {
        byId("compose-shortcut").hidden=false;
        byId("compose-shortcut").onclick=()=>{
          window.app.showTab("notice");
          window.notice.switchInputTab("general");
          byId("notice-title").focus();
        };
        byId("notice-compose").classList.remove("admin-only");
        byId("tab-btn-newface").hidden=true;
        window.notice.switchInputTab("general");
      }
      setupStation(show,async password=>{
        if (auth.currentUser?.uid!==user.uid) throw Error();
        await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email,password));
        if (auth.currentUser?.uid!==user.uid) throw Error();
      },()=>{
        init();
        initDesk();
        initSunday(role==="admin");
        if (role === "admin") { watchRequests(); initYears(); initInvites(); }
      });
    },failClosed);
  }, failClosed);
}, failClosed);

function watchAccount(uid) {
  const account = doc(db, "accounts", uid);
  byId("withdraw").onclick = async () => {
    try { await deleteDoc(account); }
    catch { byId("request-error").textContent = "취소하지 못했어요. 연결 상태를 확인해주세요."; }
  };
  onSnapshot(account, { includeMetadataChanges: true }, snapshot => {
    if (snapshot.metadata?.hasPendingWrites) return;
    const request = snapshot.data();
    const approved = request?.status === "approved";
    byId("link-panel").hidden = approved;
    byId("my-activity").hidden = !approved;
    byId("unlinked").hidden = !!request;
    byId("waiting").hidden = request?.status!=="pending";
    byId("graduated").hidden = request?.status!=="graduated";
    byId("request-error").textContent = "";
    byId("check-code").textContent = request ? (request.kind === "teacher" ? "교사 " : "") + request.name + " · " + uid.slice(-6) : "";
    show("personal");
    const name = approved ? request.name : null;
    setPass(name, request?.qrToken);
    if(approved)ready("student_login");
    if (linkedName === name) return;
    linkedName = name;
    stopRecords?.();
    stopNotices?.();
    byId("my-class").open=false;
    byId("my-class-body").replaceChildren();
    byId("my-attendance").replaceChildren();
    byId("my-trend").replaceChildren();
    const notices=byId("my-notices").querySelector("div");
    notices.replaceChildren();
    byId("my-list").replaceChildren();
    byId("my-name").textContent = "";
    byId("my-total").textContent = "";
    byId("my-sundays").replaceChildren();
    byId("my-count").textContent = "출석 확인 중…";
    if (!approved) return;
    stopNotices=onSnapshot(query(collection(db,"notices"),where("type","==","notice"),where("studentVisible","==",true)),snap=>{
      if (linkedName!==name) return;
      const items=snap.docs.map(d=>d.data()).sort((a,b)=>Number(b.createdAt)-Number(a.createdAt));
      notices.replaceChildren();
      byId("my-notices").querySelector("summary").textContent="공지사항 "+items.length+"건";
      if (!items.length) notices.textContent="등록된 공지가 없습니다.";
      for (const item of items) {
        const article=element("article","");
        article.append(element("strong",item.title),element("p",item.content));
        notices.append(article);
      }
    },()=>{notices.textContent="공지사항을 불러오지 못했습니다.";});
    byId("my-name").textContent = name;
    byId("my-total").classList.add("skeleton");
    byId("my-total").textContent="조회 중";
    stopRecords = onSnapshot(query(collection(db, "records"), where("name", "==", name)), records => {
      if (linkedName !== name) return;
      byId("my-total").classList.remove("skeleton");
      renderActivity(records.docs.map(item => item.data()));
    }, () => { if (linkedName === name) failClosed(); });
  }, failClosed);
}

function element(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

let classRequest=0;
byId("my-class").ontoggle=async event=>{
  const panel=event.currentTarget;
  const target=byId("my-class-body");
  const request=++classRequest, student=linkedName;
  target.replaceChildren();
  if(!panel.open || !student)return;
  target.textContent="우리 반을 확인하고 있어요.";
  const current=()=>panel.open && request===classRequest && linkedName===student;
  try {
    const {getFunctions,httpsCallable}=await import("https://www.gstatic.com/firebasejs/10.12.0/firebase-functions.js");
    const {data}=await httpsCallable(getFunctions(undefined,"asia-northeast3"),"getMyClass")({});
    if(!current())return;
    target.replaceChildren(element("strong",[data.grade,data.teacher?"담임 "+data.teacher:"반 배정 전"].filter(Boolean).join(" · ")));
    if(!data.teacher)return;
    const list=element("ul","");
    for(const name of data.friends)list.append(element("li",name));
    target.append(element("p",data.friends.length?"반 친구 "+data.friends.length+"명":"아직 등록된 반 친구가 없어요."),list);
  }catch{
    if(current())target.textContent="반 정보를 불러오지 못했어요. 닫았다가 다시 열어 주세요.";
  }
};

function renderActivity(records) {
  const today = toLocalDate();
  const year = today.slice(0, 4);
  const current = records.filter(row => row.date.startsWith(year + "-") && row.date <= today)
    .sort((first, second) => second.date.localeCompare(first.date));
  const dates = new Set(attendanceRecords(current).map(record => record.date));
  const total = current.reduce((sum, row) => sum + Number(row.pts || 0), 0);
  byId("my-total").textContent = total.toLocaleString("ko-KR") + "P";
  renderStats(byId("my-attendance"),byId("my-trend"),current);
  const sunday = kstToday();
  sunday.setDate(1);
  sunday.setDate(1 + (7 - sunday.getDay()) % 7);
  const month = sunday.getMonth();
  const days = byId("my-sundays");
  days.replaceChildren();
  while (sunday.getMonth() === month) {
    const date = today.slice(0, 8) + String(sunday.getDate()).padStart(2, "0");
    const attended = dates.has(date);
    const day = element("span", sunday.getDate() + "일");
    day.append(element("small", attended ? "출석" : date > today ? "예정" : "미기록"));
    if (attended) day.className = "attended";
    days.append(day);
    sunday.setDate(sunday.getDate() + 7);
  }
  byId("my-count").textContent = (month + 1) + "월 주일 출석 " + days.querySelectorAll(".attended").length + "회";
  const list = byId("my-list");
  const more=byId("more-activity");
  more.hidden=current.length<=5;
  function expand(open) {
    list.classList.toggle("recent-only",!open);
    more.setAttribute("aria-expanded",String(open));
    more.textContent=open ? "최근 5건만 보기" : "전체 "+current.length+"건 보기";
  }
  expand(more.getAttribute("aria-expanded")==="true");
  more.onclick=()=>{
    const open=list.classList.contains("recent-only");
    expand(open);
    if (!open) list.scrollIntoView({block:"start"});
  };
  list.replaceChildren();
  if (!current.length) list.append(element("p", "올해 기록이 아직 없어요."));
  for (const record of current) {
    const row = element("div", "");
    row.append(activityIcon(record), element("time", record.date.slice(5).replace("-", ".")),
      element("span", record.earlybird ? "얼리버드 출석" : record.etcName || record.activity),
      element("strong", Number(record.pts || 0).toLocaleString("ko-KR") + "P"));
    list.append(row);
  }
}

function classSelect(value = "") {
  addClassOption(value);
  const select = byId("in-filter-teacher").cloneNode(true);
  select.removeAttribute("id");
  select.removeAttribute("onchange");
  select.disabled=false;
  select.setAttribute("aria-label", "담당 반");
  select.options[0].text = "담당 반 없음";
  select.value = value;
  return select;
}

const roleNames={student:"학생",teacher:"교사",manager:"교역자"};
function roleSelect(role) {
  const select=element("select","");
  select.setAttribute("aria-label","계정 권한");
  for (const [id,name] of Object.entries(roleNames)) select.add(new Option(name,id));
  select.value=role;
  return select;
}

const invitedAccounts=new Map();
let staffView=false;
let expandedUid=null;
function filterAccounts(){
  const term=byId("account-search").value.trim().toLowerCase();
  const state=byId("invite-filter").value;
  let count=0;
  for(const row of byId("accounts").querySelectorAll("[data-account-name]")){
    const login=invitedAccounts.get(row.dataset.uid)?.login || "";
    row.hidden=!!(state && row.dataset.state!==state) || (!!term && ![row.dataset.accountName,login].some(v=>v.toLowerCase().includes(term)));
    if(!row.hidden && !!row.closest("#teacher-list")===staffView)count++;
  }
  byId("account-matches").textContent=(term||state) && !count?"검색 결과가 없습니다.":"";
}
function switchAccounts(staff){
  staffView=staff;
  byId("account-list").hidden=staff;
  byId("unlinked-list").hidden=staff;
  byId("teacher-list").hidden=!staff;
  byId("add-pupil").hidden=staff;
  byId("invite-open").textContent=staff?"교직원 초대":"학생 계정 초대";
  byId("show-students").setAttribute("aria-pressed",String(!staff));
  byId("show-staff").setAttribute("aria-pressed",String(staff));
  byId("account-search").value="";
  byId("invite-filter").value="";
  for(const option of byId("invite-filter").options)option.hidden=staff && ["pending","missing"].includes(option.value);
  byId("account-error").textContent="";
  toggleAccount(null);
  filterAccounts();
}
function toggleAccount(uid){
  expandedUid=uid;
  for(const row of byId("accounts").querySelectorAll("[data-account-name]")){
    const open=row.dataset.uid===uid;
    row.querySelector(".account-options").hidden=!open;
    row.querySelector(".account-name").setAttribute("aria-expanded",String(open));
  }
}
function accountRow(uid,name,kind){
  const row=element("div","");
  row.dataset.uid=uid;
  row.dataset.accountName=name||"";
  const button=element("button",name||"이름 미등록");
  button.type="button";
  button.className="account-name";
  const status=element("span","");
  status.className="invitation-state";
  button.append(status);
  button.setAttribute("aria-expanded",String(uid===expandedUid));
  button.onclick=()=>toggleAccount(expandedUid===uid?null:uid);
  const badge=element("span",kind);
  badge.className="account-kind";
  const slot=element("span","");
  slot.className="account-action";
  const options=element("div","");
  options.className="account-options";
  options.hidden=uid!==expandedUid;
  const info=element("small","");
  options.append(info);
  row.append(button,badge,slot,options);
  return {row,options,slot};
}
function remaining(ms){
  if(ms>=86400000)return Math.floor(ms/86400000)+"일 남음";
  if(ms>=3600000)return Math.ceil(ms/3600000)+"시간 남음";
  return Math.ceil(ms/60000)+"분 남음";
}
function renderInvite(row,account,role){
  const uid=row.dataset.uid,slot=row.querySelector(".account-action");
  const info=row.querySelector("small"),status=row.querySelector(".invitation-state");
  info.textContent=account?.login?"아이디 "+account.login:"확인 번호 "+uid.slice(-6);
  row.querySelector(".cancel-invite")?.remove();
  slot.replaceChildren();
  status.textContent="";
  row.dataset.state=role?"done":"pending";
  if(!role)return;
  if(!account?.invited){
    if(account?.login)slot.textContent="설정 완료";
    return;
  }
  const expiry=account.inviteExpiresAt;
  const left=expiry-Date.now();
  const changed=account.inviteRole && account.inviteRole!==role;
  const active=left>0 && !changed;
  row.dataset.state=active?"active":expiry==null?"none":"expired";
  status.textContent=active?"발급 · "+remaining(left):expiry==null?"미발급":!expiry?"회수됨":changed?"권한 변경":"기간 만료";
  slot.append(inviteButton(uid,account.login,account.name,role,expiry!=null));
  if(expiry>0){
    info.textContent+=" · "+new Intl.DateTimeFormat("ko-KR",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Seoul"}).format(expiry)+" 만료 (한국 시간)";
  }
  if(left>0){
    const cancel=element("button","링크 회수");
    cancel.className="cancel-invite";
    cancel.onclick=async()=>{
      if(!confirm(account.name+"님의 현재 초대 링크를 회수할까요?"))return;
      cancel.disabled=true;
      try{await cancelInvitation(uid,account,role);}
      catch(e){alert(e.code==="functions/failed-precondition"?e.message:"회수하지 못했어요. 연결과 권한을 확인해주세요.");}
      finally{cancel.disabled=false;}
    };
    info.after(cancel);
  }
}
function refreshInvitations(){
  if(!window.authState?.isAdmin || !byId("accounts").open)return;
  for(const row of byId("accounts").querySelectorAll('[data-state="active"]')){
    const account=invitedAccounts.get(row.dataset.uid);
    if(!account)continue;
    const left=account.inviteExpiresAt-Date.now();
    if(left<=0)renderInvite(row,account,row.dataset.role||"student");
    else row.querySelector(".invitation-state").textContent="발급 · "+remaining(left);
  }
  filterAccounts();
}
function editStudentButton(name){
  const button=element("button","학생 정보 수정");
  button.className="edit-pupil";
  button.onclick=()=>window.students.openEditModal(name);
  return button;
}
function renderUnlinked(){
  const list=byId("unlinked-list");
  list.replaceChildren();
  const waiting=new Set([...invitedAccounts.values()].filter(a=>["pending","approved"].includes(a.status)).map(a=>a.name));
  for(const student of studentList){
    if(student.accountUid || waiting.has(student.name))continue;
    const {row,options,slot}=accountRow("missing:"+student.name,student.name,"학생");
    row.dataset.state="missing";
    row.querySelector(".invitation-state").textContent="계정 없음";
    row.querySelector("small").textContent=[student.grade,student.teacher].filter(Boolean).join(" · ");
    options.append(editStudentButton(student.name));
    const create=element("button","계정 초대");
    create.className="make-invite";
    create.onclick=()=>inviteNew(student.name);
    slot.append(create);
    list.append(row);
  }
  filterAccounts();
}
function updateStaffInvites(){
  for(const row of byId("teacher-list").querySelectorAll("[data-uid]")){
    const account=invitedAccounts.get(row.dataset.uid);
    const duty=row.querySelector('[aria-label="교사 구분"]');
    const value=!duty.dataset.assigned?"general":account?.duty==="assistant"?"assistant":"lead";
    duty.dataset.savedValue=value;
    if(!duty.dataset.edited) duty.value=value;
    row.querySelector(".account-kind").textContent=row.dataset.role==="manager"?"교역자":duty.querySelector('[value="'+value+'"]').text;
    row.querySelector(".staff-reset").hidden=!!account?.invited;
    renderInvite(row,account,row.dataset.role);
  }
}
function watchTeachers() {
  byId("add-class-option").onclick=()=>{
    const value=prompt("반 이름을 입력하세요. 예) 하늘반")?.trim();
    if (value) byId("account-error").textContent=addClassOption(value) ? "" : "한글, 영문, 숫자, 공백, 밑줄, 하이픈으로 40자까지 입력하세요.";
  };
  onSnapshot(collection(db, "staff"), snapshot => {
    const list = byId("teacher-list");
    list.replaceChildren();
    for (const item of [...snapshot.docs].sort((a,b)=>(a.data().name||"").localeCompare(b.data().name||"","ko"))) {
      const { role, name, teacher = "" } = item.data();
      if (!["teacher","manager"].includes(role)) continue;
      const label = roleNames[role]+" · "+ (name || "이름 미등록") + " · " + item.id.slice(-6);
      const {row,options}=accountRow(item.id,name,roleNames[role]);
      row.dataset.role=role;
      const select = classSelect(teacher);
      const level=roleSelect(role);
      const duty=element("select","");
      duty.setAttribute("aria-label","교사 구분");
      duty.dataset.assigned=teacher;
      duty.add(new Option("일반교사","general"));
      duty.add(new Option("담임교사","lead"));
      duty.add(new Option("보조교사","assistant"));
      level.onchange=()=>{duty.hidden=level.value!=="teacher";};
      select.onchange=()=>{
        if (!select.value) duty.value="general";
        else if (duty.value==="general") duty.value="lead";
        duty.dataset.edited="true";
      };
      duty.onchange=()=>{
        duty.dataset.edited="true";
        if(duty.value==="general") select.value="";
      };
      level.onchange();
      options.append(level,duty,select);
      for(const field of [level,duty,select]) field.dataset.savedValue=field.value;
      for (const action of ["변경 저장"]) {
        const button = element("button", action);
        button.onclick = async () => {
          const target=level.value;
          const revoke = target==="student";
          const next = select.value;
          const previousDuty=invitedAccounts.get(item.id)?.duty || "lead";
          const nextDuty=invitedAccounts.has(item.id) && target==="teacher"?duty.value:"lead";
          if(target==="teacher" && duty.value!=="general" && !next) {
            byId("account-error").textContent="담임 또는 보조교사의 담당 반을 선택하세요.";
            return;
          }
          if (target===role && next === teacher && previousDuty===nextDuty) return;
          if (!confirm(label+"\n"+(revoke ? "교직원 권한을 회수하고 학생으로 전환할까요?" : (target==="teacher"?duty.selectedOptions[0].text:roleNames[target])+" · "+(next||"담당 반 없음")+"으로 변경할까요?"))) return;
          byId("account-error").textContent = "";
          button.disabled = true;
          try {
            await runTransaction(db, async tx => {
              const user = (await tx.get(item.ref)).data();
              if (user?.role !== role || (user.teacher || "") !== teacher || user.name !== name)
                throw Error("교사 정보가 변경됐습니다. 다시 확인하세요.");
              if (revoke || nextDuty!==previousDuty) {
                const account=doc(db,"accounts",item.id);
                const linked=(await tx.get(account)).data();
                if ((!linked && !revoke) || (linked?.duty||"lead")!==previousDuty) throw Error("계정 정보를 다시 확인하세요.");
                if (nextDuty!==previousDuty) tx.update(account,{duty:nextDuty});
                if (revoke) {
                  if (linked?.status==="staff") tx.update(account,{status:["approved","graduated"].includes(linked.previousStatus)?linked.previousStatus:"pending"});
                  tx.delete(item.ref);
                  return;
                }
              }
              tx.update(item.ref, { role:target,teacher:next });
            });
          } catch (error) { byId("account-error").textContent = error.message; }
          finally { button.disabled = false; }
        };
        options.append(button);
      }
      const reset=resetButton(item.id,name,role,label);
      reset.classList.add("staff-reset");
      options.append(reset);
      list.append(row);
    }
    updateStaffInvites();
    filterAccounts();
    if (!list.childElementCount) list.append(element("p", "등록된 교사가 없습니다."));
  }, () => { byId("teacher-list").textContent = "교사 목록을 불러오지 못했어요."; });
}

function watchRequests() {
  byId("show-students").onclick=()=>switchAccounts(false);
  byId("show-staff").onclick=()=>switchAccounts(true);
  byId("account-search").oninput=filterAccounts;
  byId("invite-filter").onchange=filterAccounts;
  byId("add-pupil").onclick=()=>{byId("in-student").scrollIntoView({block:"center"});byId("in-student").focus();};
  window.addEventListener("students-updated",renderUnlinked);
  byId("accounts").addEventListener("toggle",refreshInvitations);
  document.addEventListener("visibilitychange",refreshInvitations);
  setInterval(refreshInvitations,60000);
  watchTeachers();
  onSnapshot(collection(db, "accounts"), snapshot => {
    invitedAccounts.clear();
    for(const item of snapshot.docs) invitedAccounts.set(item.id,item.data());
    updateStaffInvites();
    const list = byId("account-list");
    list.replaceChildren();
    const pending = snapshot.docs.filter(item => item.data().status === "pending").length;
    byId("pending-count").hidden = pending === 0;
    byId("pending-count").textContent = pending + "건";
    byId("accounts").querySelector("summary").textContent = pending?"계정 관리 · 승인 대기 " + pending + "명":"계정 관리";
    const items = snapshot.docs.filter(item=>["approved","pending"].includes(item.data().status)).sort((a,b) => Number(b.data().status === "pending") - Number(a.data().status === "pending") || (a.data().name||"").localeCompare(b.data().name||"","ko"));
    filterAccounts();
    renderUnlinked();
    const linked = new Map(items.filter(item => item.data().status === "approved").map(item => [item.data().name, item]));
    for (const item of items) {
      const { name, status, kind } = item.data();
      const label = (status==="pending" ? "대기 · " : "학생 · ") + name + " · " + item.id.slice(-6);
      const {row,options}=accountRow(item.id,name,status==="pending"?"승인 대기":"학생");
      const select=classSelect(),level=roleSelect("student");
      select.hidden=true;
      if(status==="approved")options.append(editStudentButton(name));
      options.append(level,select);
      for(const field of [level,select]) field.dataset.savedValue=field.value;
      const previous = status === "pending" && linked.get(name);
      const actions = status === "pending" ? [previous ? "계정 교체" : "승인", "거절"] : ["권한 변경","연결 해제"];
      for (const action of actions) {
        const button = element("button", action);
        if(action==="연결 해제" || action==="거절") button.className="unlink-account";
        if (action===actions[0]) {
          level.onchange=()=>{
            select.hidden=level.value==="student";
            button.textContent=select.hidden ? action : roleNames[level.value]+" 지정";
            button.disabled=select.hidden && status==="approved";
          };
          level.onchange();
        }
        button.onclick = async () => {
          const target=level.value,assigned=select.value;
          const promote=action===actions[0] && ["teacher","manager"].includes(target);
          const prompt = promote ? "본인과 확인 번호를 대조하세요. "+roleNames[target]+" 권한으로 전체 학생 조회와 활동 등록이 가능합니다."+(target==="manager"?" 모든 일반 활동 수정·삭제와 공지 관리도 가능합니다.":"") :
            action === "계정 교체" ? "학생 본인과 새 확인 번호를 직접 확인하세요. 기존 계정(" + previous.id.slice(-6) + ")의 조회 권한이 사라지고 모든 기록이 새 계정에 연결됩니다." :
            action === "연결 해제" ? "학생 기록은 유지되고 이 계정의 조회 권한만 사라집니다." : "본인과 확인 번호를 대조하세요.";
          if (!confirm(label + "\n" + prompt + "\n" + button.textContent + "하시겠어요?")) return;
          button.disabled = true;
          byId("account-error").textContent = "";
          try {
            await runTransaction(db, async transaction => {
              const fresh = (await transaction.get(item.ref)).data();
              if (fresh?.status !== status || fresh.name !== name || fresh.kind !== kind) throw Error("요청이 변경됐어요.");
              if (promote) {
                const staff = doc(db, "staff", item.id);
                if ((await transaction.get(staff)).exists()) throw Error("이미 권한이 있는 계정입니다.");
                transaction.set(staff, { role:target, name, teacher:assigned });
                transaction.update(item.ref,{status:"staff",previousStatus:status});
                return;
              }
              const student = doc(db, "students", name);
              if (action === "승인" || action === "계정 교체") {
                const profile = (await transaction.get(student)).data();
                if (!profile) throw Error("명단에 없는 이름입니다. 먼저 학생을 등록하세요.");
                const secret=doc(db,"qrSecrets",name);
                const card=(await transaction.get(secret)).data();
                if (previous) {
                  const old = (await transaction.get(previous.ref)).data();
                  if (profile.accountUid !== previous.id || old?.name !== name || old.status !== "approved")
                    throw Error("기존 연결이 변경됐습니다. 다시 확인하세요.");
                  transaction.delete(previous.ref);
                } else if (profile.accountUid) throw Error("이미 연결된 학생입니다.");
                const keep=!previous && card?.token && card.version===profile.qrVersion;
                const qrToken=keep?card.token:newToken(),version=keep?card.version:newToken();
                transaction.set(secret,{token:qrToken,version});
                transaction.update(student, { accountUid: item.id, qrToken:null,qrVersion:version });
                transaction.update(item.ref, { status: "approved", qrToken });
              } else {
                if (status === "approved" && (await transaction.get(student)).data()?.accountUid === item.id) {
                  transaction.delete(doc(db,"qrSecrets",name));
                  transaction.update(student, { accountUid: null, qrToken: null, qrVersion:null });
                }
                transaction.delete(item.ref);
              }
            });
          } catch (error) { byId("account-error").textContent = error.message; }
          finally { button.disabled = false; }
        };
        options.append(button);
      }
      if(!item.data().invited) options.append(resetButton(item.id,name,status,label));
      renderInvite(row,item.data(),status==="approved"?"student":null);
      list.append(row);
    }
    filterAccounts();
  }, () => { byId("account-error").textContent = "계정 목록을 열지 못했어요."; });
}
