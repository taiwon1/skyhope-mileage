// Offline benchmark: no production requests. Run with node tests/performance.cjs [source directory].
const path=require('path'),fs=require('fs'),assert=require('assert/strict');
const root=path.resolve(process.argv[2]||'.'),read=f=>fs.readFileSync(path.join(root,f),'utf8');
let pw;try{pw=require('playwright')}catch{pw=require(path.join(process.env.USERPROFILE,'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'))}
const names=Array.from('가나다라마바사').map(x=>x+'학생'),date='2026-09-13',teacher='가교사T';
const data={staff:{'test-teacher':{role:'teacher',teacher,name:'가교사'}},records:{},students:{},attendanceQueue:{},accounts:{'test-student':{status:'approved',name:names[0],login:'student1',qrToken:'a'.repeat(32)}}};
for(const name of names){
 data.students[name]={name,teacher,grade:'2학년',gender:'여',qrVersion:'v1'};
 const key='activity-'+encodeURIComponent(JSON.stringify([name,date,'주일예배 출석','']));
 data.attendanceQueue[key]={name,date,qrVersion:'v1',scanId:name,localTime:'09:40:00',cutoff:'10:00',token:null};
}
data.students[names[0]].accountUid='test-student';
for(let i=0;i<1000;i++)data.records['old'+i]={date:'2025-11-02',createdAt:i,name:names[i%7],activity:'기타 활동',etcName:String(i),pts:20};
const mocks={
 'firebase-app.js':'export const initializeApp=()=>({});',
 'firebase-functions.js':read('tests/functions-mock.js'),
 'firebase-auth.js':read('tests/auth-mock.js').replace('window.__signInCalls =','await window.delay();window.__signInCalls ='),
 'firebase-firestore.js':read('tests/firestore-mock.js')
 .replace('return { docs,','if(ref.name==="records")window.firstRead??=docs.length;return { docs,')
 .replace('export const getDocsFromServer = getDocs;', 'export const getDocsFromServer = async r=>{await window.delay();return getDocs(r)};')
 .replace('get: async ref => {','get: async ref => {await window.delay();')
 .replace('commit: async () => {','commit: async () => {await window.delay();')
};
(async()=>{
 const browser=await pw.chromium.launch({channel:'msedge'});
 const results=[];
 try{
 for(let i=0;i<5;i++){
  const page=await browser.newPage({viewport:{width:390,height:844},timezoneId:'Asia/Seoul'});
  page.setDefaultTimeout(10000);
  await page.clock.setFixedTime(new Date('2026-09-14T03:00:00Z'));
  await page.addInitScript(seed=>{
   window.__seed=seed;window.delay=()=>new Promise(r=>setTimeout(r,100));
   window.__listenerDelay=Object.fromEntries(['staff','accounts','system','students','records','attendanceQueue'].map(n=>[n,100]));
  },data);
  await page.route('**/*',r=>{
   const u=new URL(r.request().url()),f=u.pathname.split('/').pop();
   if(mocks[f])return r.fulfill({contentType:'application/javascript',body:mocks[f]});
   if(u.hostname==='offline.invalid')return r.fulfill({path:path.join(root,u.pathname)});
   return r.abort();
  });
  const res={};
  async function time(key,action,until){
   await page.evaluate(action);await page.waitForFunction(until,null,{polling:5});
   res[key]=await page.evaluate(()=>Math.round(performance.now()-window.start));
  }
  async function login(student){
   await page.goto('https://offline.invalid/index.html');
   await page.fill('#account-id',student?'student1':'tc@skyhope.example');
   await page.fill('#admin-pw-input',student?'student-test':'tc-test-fixture');
   await time(student?'studentQR':'teacherHome',()=>{window.start=performance.now();document.querySelector('#login-submit').click()},student?()=>!!document.querySelector('#qr-mine')?.offsetWidth:()=>!!document.querySelector('.roll-batch')?.offsetWidth);
  }
  await login(false);res.homeDocs=await page.evaluate(()=>window.firstRead);
  await page.click('.roll-batch');assert.equal(await page.locator('#qr-batch-list select').count(),7);
  await time('approve7',()=>{window.start=performance.now();document.querySelector('#qr-batch-save').click()},()=>document.querySelector('#qr-batch-status').textContent.includes('7명 승인 완료'));
  await page.evaluate(()=>{document.querySelector('#qr-batch').close();window.app.showTab('record')});
  await page.waitForFunction(()=>document.querySelector('#rec-count').textContent.replaceAll(',','').includes('1007'));
  await page.evaluate(()=>{
   const field=id=>document.getElementById(id);
   field('in-date').value='2026-09-13';field('in-activity').value='기타 활동';window.records.onActivityChange();
   field('in-etc-name').value='테스트';field('in-etc-pts').value='20';
   document.querySelectorAll('input[name="stu-cb"]').forEach(c=>c.checked=true);
  });
  await time('save7',()=>{window.start=performance.now();document.querySelector('#record-save-button').click()},()=>document.querySelector('#record-save-status').textContent.includes('7건 저장 완료'));
  await page.evaluate(()=>{sessionStorage.clear();localStorage.clear()});
  await login(true);
  results.push(res);console.log(JSON.stringify(res));await page.close();
 }
 console.log('median',JSON.stringify(Object.fromEntries(Object.keys(results[0]).map(k=>[k,results.map(r=>r[k]).sort((a,b)=>a-b)[2]]))));
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
