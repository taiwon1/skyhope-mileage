import {db} from "./firebase.js?v=20261228-12";
import {getAuth,onAuthStateChanged,signInWithEmailAndPassword,signOut,setPersistence,browserSessionPersistence} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import {doc,getDocFromServer} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

const auth=getAuth(), el=q=>document.querySelector(q);
const form=el("form"), main=el("main"), status=el("#status"), exit=el("#exit");
const route=/^#([a-f0-9]{32})\.([a-f0-9]{64})\.([1-7])$/.exec(location.hash);
let revision=0;
const bytes=hex=>Uint8Array.from(hex.match(/../g),h=>parseInt(h,16));
function clear(){
  revision++;
  main.replaceChildren();
  el("#title").textContent="우리 반 학생 초대";
}
exit.onclick=()=>{ clear(); signOut(auth); };
form.onsubmit=async e=>{
  e.preventDefault();
  const [id,pw,button]=form.elements;
  button.disabled=true;
  button.textContent="로그인 중…";
  try{
    await setPersistence(auth,browserSessionPersistence);
    const login=id.value.trim().toLowerCase();
    await signInWithEmailAndPassword(auth,login.includes("@")?login:login+"@students.skyhope.example",pw.value);
  }catch{status.textContent="아이디와 비밀번호를 확인해 주세요. 처음에는 개인 초대 링크에서 비밀번호를 먼저 설정하세요.";}
  finally{pw.value="";button.disabled=false;button.textContent="로그인";}
};
function message(data){
  const date=new Date(data.expires).toLocaleString("ko-KR",{timeZone:"Asia/Seoul"});
  return data.name+" 학생, 하늘소망 고등부 SkyHope 초대 링크예요.\n아이디는 "+data.login+"입니다. 아래 링크에서 숫자 6자리 이상으로 비밀번호를 설정한 뒤 로그인해 주세요.\n"+date+"(한국 시간)까지 한 번만 사용할 수 있어요. 다른 사람에게 공유하지 마세요.\nhttps://taiwon1.github.io/skyhope-mileage/#invite="+data.login+"."+data.secret;
}
async function load(user){
  clear();
  const rev=revision;
  exit.hidden=!user;
  form.hidden=true;
  if(!route){status.textContent="관리자에게 받은 반별 주소 전체를 열어 주세요.";return;}
  if(!user){form.hidden=false;status.textContent="담당 선생님의 SkyHope 계정으로 로그인하세요.";return;}
  status.textContent="사용 가능한 초대를 확인하고 있어요.";
  const [,group,hex,count]=route;
  const key=await crypto.subtle.importKey("raw",bytes(hex),"AES-GCM",false,["decrypt"]);
  async function read(i){
    const ref=doc(db,"classInvitations",group+"-"+i);
    const row=(await getDocFromServer(ref)).data();
    const raw=await crypto.subtle.decrypt({name:"AES-GCM",iv:bytes(row.iv),additionalData:new TextEncoder().encode(ref.id)},key,bytes(row.payload));
    const data=JSON.parse(new TextDecoder().decode(raw));
    if(data.name!==row.name||data.expires!==row.expires||data.teacher!==row.teacher)throw Error();
    return data;
  }
  let available=0;
  const slots=Array.from({length:Number(count)},()=>{
    const card=document.createElement("article");
    card.className="loading";
    main.append(card);
    return card;
  });
  const results=await Promise.allSettled(slots.map(async(card,i)=>{
    const row={...await read(i),i};
    if(rev!==revision)return;
    card.className="";
    el("#title").textContent=row.teacher.replace(/T$/,"")+" 선생님 반 · "+(++available)+"명";
    const info=document.createElement("div"),sub=document.createElement("small"),button=document.createElement("button");
    info.textContent=row.name+" · "+row.grade;
    sub.textContent=row.login;
    info.append(sub);
    button.textContent="개인톡 복사";
    button.onclick=async()=>{
      button.disabled=true;
      button.textContent="확인 중…";
      try{
        const data=await read(row.i);
        if(rev!==revision)return;
        if(data.name!==row.name||data.login!==row.login){
          button.textContent="정보 변경";
          status.textContent="초대 정보가 바뀌었어요. 새로고침 후 다시 확인하세요.";
          return;
        }
        const text=message(data);
        try{await navigator.clipboard.writeText(text);button.textContent="복사 완료";}
        catch{
          const area=document.createElement("textarea");area.readOnly=true;area.value=text;
          card.after(area);area.select();button.textContent="직접 복사";
          area.onblur=()=>area.remove();
        }
        button.disabled=false;
      }catch{button.disabled=false;button.textContent="다시 확인";status.textContent="연결을 확인하고 다시 시도해 주세요.";}
    };
    card.append(info,button);
  }));
  if(rev!==revision)return;
  slots.forEach(card=>{if(card.className==="loading")card.remove();});
  const interrupted=results.some(r=>r.status==="rejected" && r.reason?.code!=="permission-denied");
  status.textContent=interrupted?"일부 초대를 확인하지 못했어요. 연결을 확인하고 새로고침하세요.":
    available?"학생 본인에게만 개인톡으로 전달하세요. 이미 사용했거나 만료된 링크는 제외됩니다.":
    "표시할 초대가 없어요. 담당 반과 로그인 계정, 초대 사용 여부 및 인터넷 연결을 확인해 주세요.";
}
onAuthStateChanged(auth,user=>load(user).catch(()=>{clear();status.textContent="연결을 확인하고 다시 열어 주세요."}));
window.addEventListener("hashchange",()=>location.reload());
window.addEventListener("pagehide",clear);
window.addEventListener("pageshow",e=>{if(e.persisted)location.reload();});
