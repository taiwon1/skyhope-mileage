const field=id=>document.getElementById(id);
const activityFields=["in-date","in-activity","in-etc-name","in-etc-pts","in-newcomer-select","in-referrer-select"];
const otherFields=["in-student","in-gender","in-grade","in-teacher","nc-name","nc-guide",
  "nc-week1","nc-grade","nc-gender","notice-title","notice-content","newcomer-name"];

// Successful saves clear the student checks but retain the last activity details.
let savedActivity;
export function rememberActivity(){
  savedActivity=activityFields.map(id=>field(id).value);
}

function hasDraft(){
  if(document.body.dataset.view!=="staff")return false;
  if(document.querySelector('#tab-record input[type="checkbox"]:checked, #notice-public:checked'))return true;
  if(otherFields.some(id=>field(id).value.trim()))return true;
  const date=field("newcomer-date");
  if(date.value && date.value!==date.defaultValue)return true;
  if(activityFields.some((id,i)=>{
    const input=field(id);
    return input.value!==(savedActivity?.[i]??input.defaultValue??"");
  }))return true;
  return [...document.querySelectorAll("select[data-saved-value]")].some(el=>el.value!==el.dataset.savedValue);
}

const buttons=document.querySelectorAll("[data-refresh]");
function refresh(){
  if(field("record-save-button").getAttribute("aria-busy")==="true" || window.notice?.saving){
    alert("저장 중이에요. 완료된 뒤 새로고침해 주세요.");
    return;
  }
  if(hasDraft() && !confirm("저장하지 않은 내용이 있어요. 새로고침하면 입력한 내용이 사라집니다.\n새로고침할까요?"))return;
  buttons.forEach(button=>button.disabled=true);
  const reduced=matchMedia("(prefers-reduced-motion: reduce)").matches;
  setTimeout(()=>location.reload(),reduced?0:220);
}
buttons.forEach(button=>button.addEventListener("click",refresh));
