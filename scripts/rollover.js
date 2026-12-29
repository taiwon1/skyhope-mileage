import {db} from "./firebase.js?v=20261228-11";
import {doc,onSnapshot} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import {studentList} from "./students.js?v=20261228-11";
import {toLocalDate,csvCell} from "./utils.js?v=20261228-11";

const el=id=>document.getElementById("year-"+id);
const groups=[["1학년","2학년"],["2학년","3학년"],["3학년","졸업"],["","확인 필요"]];
const nextGrade=grade=>groups.find(([from])=>from===grade)?.[1]||"확인 필요";
const roster=()=>studentList.map(s=>[s.name,s.grade||"",s.teacher||"",s.accountUid||""])
  .sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0);

export function initRollover(){
  let stop,active,plan,busy=false,last,unavailable=false;
  const status=text=>el("status").textContent=text;
  function cancel(){
    plan=null;
    el("code").value="";
    el("approve").disabled=true;
    el("confirm").hidden=true;
    el("review").hidden=false;
  }
  function render(){
    if (!el("desk").open || !window.authState?.isAdmin) return;
    const rows=roster(),year=active?.year+1;
    const signature=JSON.stringify([active,rows,unavailable]);
    if (last===signature) return;
    last=signature;
    const changed=!!plan && !busy;
    if (!busy) cancel();
    const ready=!!active && !unavailable && year<=Number(toLocalDate().slice(0,4))+1;
    el("title").textContent=unavailable?"학년도 재확인 필요":ready?active.year+" → "+year+"학년도":active?active.year+"학년도 전환 완료":"학년도 확인 중";
    const counts=groups.map(([,target])=>rows.filter(row=>nextGrade(row[1])===target).length);
    const totals="진급 "+(counts[0]+counts[1])+"명 · 졸업 "+counts[2]+"명";
    el("count").textContent=ready?"총 "+rows.length+"명  /  "+totals+(counts[3]?" · 확인 필요 "+counts[3]+"명":""):"";
    el("roster").replaceChildren();
    el("review").disabled=busy || !ready || !rows.length || !!counts[3];
    el("roster-save").disabled=!ready || !rows.length;
    if (!busy) status(unavailable?"학년도를 불러오지 못했어요. 닫고 다시 열어주세요.":
      !active?"":!ready?"진급 "+active.promoted+"명 · 졸업 "+active.graduates+"명. 다음 전환은 "+active.year+"년부터 가능해요.":
      !rows.length?"등록된 학생이 없어요.":counts[3]?"학생 관리에서 누락된 학년을 먼저 수정해주세요.":
      changed?"명단이 변경됐어요. 다시 확인해주세요.":"");
    if (!ready) return;
    for(const [from,target] of groups){
      const members=rows.filter(row=>nextGrade(row[1])===target).sort((a,b)=>a[0].localeCompare(b[0],"ko"));
      if (!members.length) continue;
      const section=document.createElement("section"),heading=document.createElement("strong");
      heading.textContent=(from?from+" → ":"")+target+" · "+members.length+"명";
      section.append(heading);
      for(const [name,,teacher] of members){
        const cell=document.createElement("div"),sub=document.createElement("small");
        cell.textContent=name;
        sub.textContent=teacher||"담임 미지정";
        cell.append(sub);
        section.append(cell);
      }
      el("roster").append(section);
    }
    el("summary").textContent=year+"학년도 · "+totals;
    el("prompt").textContent="승인하려면 "+year+"을 입력하세요";
  }
  el("roster-save").onclick=()=>{
    if(!window.authState?.isAdmin || !active || el("roster-save").disabled) return;
    const lines=[["이름","현재 학년","진급 예정","현재 담임"],...roster().map(([n,g,t])=>[n,g||"미지정",nextGrade(g),t||"미지정"])];
    const a=document.createElement("a");
    a.href=URL.createObjectURL(new Blob(["\uFEFF"+lines.map(line=>line.map(csvCell).join(",")).join("\r\n")],{type:"text/csv;charset=utf-8"}));
    a.download="고등부_진급예정_"+(active.year+1)+".csv";
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  };
  el("review").onclick=()=>{
    if (!window.authState?.isAdmin || busy || el("review").disabled) return;
    plan={year:active.year+1,rows:roster()};
    status("");
    el("confirm").hidden=false;
    el("review").hidden=true;
    el("code").focus();
  };
  el("cancel").onclick=()=>{if(!busy)cancel()};
  el("code").oninput=()=>el("approve").disabled=busy || !plan || el("code").value!==String(plan.year);
  el("approve").onclick=async()=>{
    if (!window.authState?.isAdmin || busy || !plan || el("code").value!==String(plan.year)) return;
    busy=true;
    for(const id of ["close","approve","cancel","code","review"]) el(id).disabled=true;
    status("최신 명단을 대조하고 있어요…");
    try {
      const {getFunctions,httpsCallable}=await import("https://www.gstatic.com/firebasejs/10.12.0/firebase-functions.js");
      const {data}=await httpsCallable(getFunctions(undefined,"asia-northeast3"),"startAcademicYear")(plan);
      active=data;
      status(data.year+"학년도 전환 완료 · 진급 "+data.promoted+"명 · 졸업 "+data.graduates+"명");
    } catch(e){
      status(e.code==="functions/failed-precondition"?e.message+" 연도별 관리를 닫고 다시 열어주세요.":"처리 결과를 확인할 수 없어요. 다시 열어 학년도와 명단을 확인해주세요.");
      unavailable=true;
    } finally {
      busy=false;
      for(const id of ["close","cancel","code"]) el(id).disabled=false;
      cancel();
      const message=el("status").textContent;
      last=null;
      render();
      status(message);
    }
  };
  el("desk").oncancel=e=>{if(busy)e.preventDefault()};
  window.addEventListener("students-updated",render);
  return {
    open(){
      active=null;last=null;unavailable=false;
      render();
      stop=onSnapshot(doc(db,"system","academicYear"),{includeMetadataChanges:true},snap=>{
        if(snap.metadata?.fromCache || snap.metadata?.hasPendingWrites) return;
        active=snap.data()||{year:2026};
        render();
      },()=>{unavailable=true;render()});
    },
    close(){
      stop?.();cancel();
      el("preview").open=false;
      el("roster").replaceChildren();
    }
  };
}
