// Tests run exclusively on fresh local demo-permissions emulators.
// The browser receives a synthetic bootstrap instead of scripts/firebase.js.
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const root=path.resolve(__dirname,'..');
const project='demo-permissions', host='127.0.0.1', authHost=host+':9294', storeHost=host+':8294';
Object.assign(process.env,{GCLOUD_PROJECT:project,FIRESTORE_EMULATOR_HOST:storeHost,FIREBASE_AUTH_EMULATOR_HOST:authHost});
const api=require('../functions');
const load=require('node:module').createRequire(require.resolve('../functions'));
const auth=load('firebase-admin/auth').getAuth(),db=load('firebase-admin/firestore').getFirestore();
const roles=['guest','unlinked','student','teacher','manager','admin'];
const results=[], tokens={}, password=randomUUID()+'Ab3!';
const admin=['admin'],staff=['teacher','manager','admin'],linked=['student',...staff];
const date=new Date(Date.now()+9*3600000);
date.setUTCDate(date.getUTCDate()-date.getUTCDay());
const sunday=date.toISOString().slice(0,10),year=sunday.slice(0,4);
const name='가학생',other='나학생',people={teacher:'가교사',manager:'가관리',admin:'총괄'};
const record=(n,uid='teacher')=>({name:n,date:sunday,activity:'대표기도',pts:300,earlybird:false,etcName:'',createdAt:1,authorUid:uid,authorName:people[uid]});
const attendance=(n,uid)=>({...record(n,uid),activity:'주일예배 출석',pts:100});
const report=(label,actual,expected)=>{
  const ok=JSON.stringify(actual)===JSON.stringify(expected);
  results.push({label,ok,actual,expected});
  if(!ok) console.log('CHECK',label,JSON.stringify(actual),'expected',JSON.stringify(expected));
};
async function seed(){
  assert.deepEqual(fs.readFileSync('firestore.rules'),fs.readFileSync('tests/.runtime/audit.rules'));
  for(const role of roles.slice(1)){
    const email=role+'@students.skyhope.example';
    try{await auth.createUser({uid:role,email,password})}catch(e){
      if(!['auth/uid-already-exists','auth/email-already-exists'].includes(e.code))throw e;
      await auth.updateUser(role,{password});
    }
    const r=await fetch('http://'+authHost+'/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password,returnSecureToken:true})});
    const u=await r.json();assert.equal(u.localId,role);tokens[role]=u.idToken;
  }
  const fixture={
    'staff/teacher':{role:'teacher',name:people.teacher,teacher:'박태원T'},
    'staff/manager':{role:'manager',name:people.manager,teacher:''},
    'staff/admin':{role:'admin',name:people.admin},
    'students/가학생':{name,teacher:'박태원T',accountUid:'student',qrToken:null,qrVersion:'v1',grade:'1학년'},
    'students/나학생':{name:other,teacher:'김하늘T',accountUid:'another',qrToken:null,qrVersion:'v2',grade:'2학년'},
    'qrSecrets/나학생':{token:'b'.repeat(32),version:'v2'},
    'qrSecrets/가학생':{token:'a'.repeat(32),version:'v1'},
    'accounts/student':{name,status:'approved',qrToken:'a'.repeat(32)},
    'accounts/another':{name:other,status:'approved'},
    'records/own':record(name),'records/other':record(other,'manager'),
    'notices/public':{type:'notice',studentVisible:true,createdAt:1,title:'공개공지',content:'공개'},
    'notices/private':{type:'notice',studentVisible:false,createdAt:2,title:'내부공지',content:'비공개'},
    'system/settings':{year,revision:1,cutoff:'10:00',points:{'대표기도':300,'주일예배 출석':100,'얼리버드':150},ranking:false,summary:false},
    'system/activityClock':{revision:1,stamp:'seed'},
    'system/academicYear':{year:2026},'yearArchives/2025':{year:2026},'activityLog/test':{actor:'총괄'},
    'boards/ranking':{year,scores:{'all|가학생':300}},'boards/summary':{year,scores:{}},
    ['sundayReports/'+sunday]:{date:sunday,total:2,count:0,absent:[],early:0,regular:0,visitors:0,joined:0},
    ['sundayPending/'+sunday]:{pending:2},'system/webPushKeys':{fixture:true},'pushDevices/device':{fixture:true},
    'passwordRecovery/another':{phase:'ready'},'newcomers/test':{name:'새학생',week1:sunday,grade:'1학년'},
    'attendanceQueue/own':{name,date:sunday,token:null,qrVersion:'v1',scanId:'1'.repeat(32),localTime:'09:45:00',cutoff:'10:00'},
    'attendanceQueue/other':{name:other,date:sunday,token:null,qrVersion:'v2',scanId:'2'.repeat(32),localTime:'10:05:00',cutoff:'10:00'}
  };
  const b=db.batch();
  b.delete(db.doc('records/adjust-own'));
  b.delete(db.doc('records/adjust-other'));
  for(const n of [name,other]) b.delete(db.doc('records/'+qid(n)));
  for(const id of ['points-m','points','owner-m','otherclass','qr-other'])b.delete(db.doc('records/'+id));
  for(const role of roles){
    b.delete(db.doc('notices/added-'+role));
    b.delete(db.doc('notices/newface-'+role));
    b.delete(db.doc('records/weekday-'+role));
    b.delete(db.doc('records/base-'+role));
    b.delete(db.doc('records/special-'+role));
  }
  for(const d of (await db.collection('notices').where('title','==','관리자 테스트').get()).docs)b.delete(d.ref);
  for(const [p,v] of Object.entries(fixture))b.set(db.doc(p),v);
  await b.commit();
}
async function check(role,p,allowed,body,method=body?'PATCH':'GET',label=p){
  const headers={'Content-Type':'application/json'};
  if(tokens[role])headers.Authorization='Bearer '+tokens[role];
  const fields=body&&Object.fromEntries(Object.entries(body).map(([k,v])=>[k,v===null?{nullValue:null}:typeof v==='number'?{integerValue:String(v)}:typeof v==='boolean'?{booleanValue:v}:{stringValue:v}]));
  const res=await fetch('http://'+storeHost+'/v1/projects/'+project+'/databases/(default)/documents/'+p,{method,headers,body:body?JSON.stringify({fields}):undefined});
  report(role+' '+method+' '+label,res.status,allowed?200:403);
  return res.json();
}
async function matrix(){
  const reads={
    'accounts/student':['student','admin'],'accounts/another':admin,'staff/admin':admin,'staff/teacher':['teacher','admin'],
    'records/own':linked,'records/other':staff,'students/가학생':staff,'students/나학생':staff,
    'attendanceQueue/other':staff,'newcomers/test':staff,'notices/private':staff,'notices/public':linked,
    'system/settings':roles.slice(1),'system/academicYear':admin,'yearArchives/2025':admin,'activityLog/test':admin,
    ['sundayReports/'+sunday]:staff,['sundayPending/'+sunday]:admin,'system/webPushKeys':[],'pushDevices/device':[],
    'passwordRecovery/another':[],'boards/summary':[],'boards/ranking':[],
    'accounts':admin,'staff':admin,'records':staff,'students':admin,'activityLog':admin,'attendanceQueue':admin,'qrSecrets/나학생':admin,'qrSecrets/가학생':admin
  };
  for(const role of roles){
    for(const [p,allowed] of Object.entries(reads)){
      const response=await check(role,p,allowed.includes(role));
      if(p==='students/나학생' && ['teacher','manager'].includes(role))
        report(role+' 타 학생 QR 원본 비공개',!!response.fields?.qrToken?.stringValue,false);
    }
    if(role!=='admin'){
      await check(role,'staff/'+role,false,{role:'admin'});
      await check(role,'accounts/'+role,false,{name,status:'approved'});
      await check(role,'students/추가학생',false,{name:'추가학생'});
      await check(role,'newcomers/add',false,{name:'추가친구'});
      await check(role,'system/academicYear',false,{year:2027});
      await check(role,'activityLog/test',false,null,'DELETE');
    }
    await check(role,'system/webPushKeys',false,{fixture:true});
    await check(role,'sundayReports/'+sunday,false,{count:15});
    await check(role,'notices/added-'+role,['admin','manager'].includes(role),{type:'notice',title:'일반',studentVisible:false});
    await check(role,'notices/newface-'+role,role==='admin',{type:'newface',title:'환영'});
    await check(role,'records/base-'+role,staff.includes(role),record(name,role in people?role:'teacher'));
    await check(role,'records/special-'+role,role==='admin',{...record(name,'admin'),activity:'새친구 전도',pts:1000});
    if(staff.includes(role))await check(role,'records/weekday-'+role,false,{...attendance(name,role),date:'2026-09-14'},'PATCH','평일 주일출석');
    if(role!=='admin'){
      for(const fn of ['issueInvitation','issueTemporaryPassword','startAcademicYear','preparePrivateQr']){
        const req={auth:role==='guest'?undefined:{uid:role,token:{auth_time:Math.floor(Date.now()/1000)}},data:{name,uid:'another',role:'student',login:'testuser',year:2027}};
        let code;
        try{await api[fn].run(req);code='allowed'}catch(e){code=e.code}
        report(role+' '+fn,code,'permission-denied');
      }
    }
  }
  await db.doc('system/settings').update({ranking:true});
  for(const role of roles){
    await check(role,'boards/ranking',false,null,'GET','ranking ON');
    await check(role,'boards/summary',false,null,'GET','summary OFF');
  }
  await db.doc('system/settings').update({ranking:false,summary:true});
  for(const role of roles){
    await check(role,'boards/summary',false,null,'GET','summary ON');
    await check(role,'boards/ranking',false,null,'GET','ranking OFF');
    if(role!=='admin')await check(role,'system/settings',false,{year,cutoff:'10:00',revision:2,ranking:true,summary:true});
    await check(role,'pushDevices/device',false,{fixture:true});
    await check(role,'passwordRecovery/another',false,{phase:'ready'});
    await check(role,'yearArchives/2025',false,{year:2026});
  }
  await db.doc('system/settings').update({summary:false});
  const correction=n=>({...attendance(n,'manager'),revision:1,earlybird:true,pts:150});
  await db.doc('records/adjust-own').set(attendance(name,'manager'));
  await db.doc('records/adjust-other').set(attendance(other,'manager'));
  await check('teacher','records/adjust-own',true,correction(name));
  await check('teacher','records/adjust-other',false,correction(other));
  await check('teacher','records/other',false,{...record(other,'manager'),revision:1});
  await check('manager','records/other',false,record(other,'admin'));
  await check('manager','records/own',true,{...record(name),revision:1});
  await check('teacher','attendanceQueue/other',false,null,'DELETE');
  await check('teacher','records/other',false,null,'DELETE');
  await check('teacher','records/otherclass-activity',true,record(other),'PATCH','타 반 일반 활동');
  await check('teacher','records/otherclass',false,attendance(other,'teacher'),'PATCH','타 반 수동 출석');
  await check('teacher','records/qr-other',false,{...attendance(other,'teacher'),scanTime:'09:20:00'});
  await check('teacher','records/points',false,{...record(name),pts:777});
  await check('manager','records/points-m',false,{...record(name,'manager'),pts:777},'PATCH','고정 배점 불일치');
  await check('manager','records/owner-m',false,record(name,'admin'),'PATCH','새 기록 작성자 불일치');
  await check('manager','records/special-admin',false,null,'DELETE');
  for(const role of staff){
    const p='attendanceQueue/'+role;
    await db.doc(p).set({name:role==='teacher'?name:other,date:sunday});
    await check(role,p,true,null,'DELETE');
  }
  await db.doc('staff/teacher').update({teacher:''});
  await check('teacher','students/가학생',true);
  await check('teacher','attendanceQueue/own',true);
  await check('teacher','attendanceQueue/own',false,null,'DELETE');
  await check('teacher','records/general-manual',false,attendance(name,'teacher'));
  await check('teacher','records/general-qr',false,{...attendance(name,'teacher'),scanTime:'09:30:00'});
  await check('teacher','records/adjust-other',false,correction(other));
  await check('teacher','records/general-activity',true,record(name));
  await check('teacher','records/general-activity',true,null,'DELETE');
  await db.doc('staff/teacher').update({teacher:'박태원T'});
  await check('teacher','records/base-teacher',true,null,'DELETE');
  await check('manager','records/own',true,null,'DELETE');
  await db.doc('students/'+name).update({accountUid:'replacement'});
  await check('student','records/base-admin',false);
  await check('student','notices/public',false,null,'GET','연결 불일치 상태의 학생 공지');
  await db.doc('students/'+name).update({accountUid:'student'});
  await db.doc('passwordRecovery/student').set({phase:'ready'});
  await check('student','accounts/student',false,null,'GET','초기화된 세션');
  await db.doc('passwordRecovery/student').delete();
  for(const status of ['graduated','pending']){
    await db.doc('accounts/student').update({status});
    await check('student','records/base-admin',false,null,'GET',status+' records');
    await check('student','notices/public',false,null,'GET',status+' notices');
    await check('student','sundayReports/'+sunday,false,null,'GET',status+' staff report');
  }
  await db.doc('accounts/student').update({status:'approved'});
  await db.doc('staff/teacher').delete();
  await check('teacher','records',false,null,'GET','권한 회수 직후 기존 로그인');
  await check('teacher','students',false,null,'GET','권한 회수 후 명단');
}
const qid=n=>'activity-'+encodeURIComponent(JSON.stringify([n,sunday,'주일예배 출석','']));
async function browserCheck(){
  let pw;
  try{pw=require('playwright')}catch{pw=require(path.join(process.env.USERPROFILE,'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'))}
  const browser=await pw.chromium.launch({channel:'msedge',headless:true});
  const server=require('node:http').createServer((req,res)=>{
    if(req.url!=='/index.html')return res.writeHead(404).end();
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
    res.end(fs.readFileSync(path.join(root,'index.html')));
  });
  await new Promise(resolve=>server.listen(0,host,resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  const sdk='https://www.gstatic.com/firebasejs/10.12.0/';
  const bootstrap=`
    import {initializeApp} from "${sdk}firebase-app.js";
    import {getAuth,connectAuthEmulator} from "${sdk}firebase-auth.js";
    import {getFirestore,connectFirestoreEmulator} from "${sdk}firebase-firestore.js";
    export const app=initializeApp({projectId:"demo-permissions",apiKey:"demo",appId:"1:123:web:demo"});
    connectAuthEmulator(getAuth(app),"http://127.0.0.1:9294",{disableWarnings:true});
    export const db=getFirestore(app);
    connectFirestoreEmulator(db,"127.0.0.1",8294);
  `;
  const files=new Set(['firebase-app.js','firebase-auth.js','firebase-firestore.js']);
  try{
    for(const role of ['student','unlinked','teacher','manager','admin']){
      const context=await browser.newContext({viewport:{width:390,height:844},timezoneId:'Asia/Seoul',serviceWorkers:'block'});
      const page=await context.newPage();
      page.setDefaultTimeout(8500);
      const errors=[];
      page.on('requestfailed',r=>{if(!r.isNavigationRequest()&&r.failure()?.errorText!=='net::ERR_ABORTED')console.log('Network',new URL(r.url()).origin,r.failure()?.errorText)});
      page.on('pageerror',e=>errors.push(e.message.slice(0,120)));
      page.on('console',msg=>{if(msg.text().includes('permission-denied'))errors.push('permission-denied')});
      await context.route('**/*',route=>{
        const url=new URL(route.request().url()),p=url.pathname;
        if(['http://'+storeHost,'http://'+authHost].includes(url.origin))return route.continue();
        if(url.origin===origin){
          if(p==='/index.html')return route.continue();
          if(p==='/scripts/firebase.js')return route.fulfill({contentType:'application/javascript',body:bootstrap});
          if(p==='/index.html'||p.startsWith('/scripts/')||p.startsWith('/styles/')||p==='/manifest.webmanifest')
            return route.fulfill({path:path.join(root,p)});
        }
        const file=path.basename(p);
        if(url.href.startsWith(sdk)&&files.has(file))return route.fulfill({path:path.join(__dirname,'.runtime',file),headers:{'access-control-allow-origin':'*'},contentType:'application/javascript'});
        return route.abort();
      });
      try{
        await page.goto(origin+'/index.html');
        await page.fill('#account-id',role);
        await page.fill('#admin-pw-input',password);
        await page.click('#login-submit');
        if(role==='student'||role==='unlinked'){
          await page.waitForSelector(role==='student'?'#my-list > div':'#unlinked');
          report(role+' staff hidden',await page.isVisible('main'),false);
          if(role==='student'){
            report('student total',await page.innerText('#my-total'),'300P');
            report('private board hidden',await page.isVisible('#public-ranking'),false);
            await page.locator('#my-notices').getByText('공개공지').waitFor({state:'attached'});
            report('no private notices',await page.locator('#my-notices').getByText('내부공지').count(),0);
            await db.doc('system/settings').update({ranking:true,revision:2});
            await page.waitForFunction(()=>document.querySelector('#my-total').textContent==='300P');
            report('public totals only',await page.isVisible('#public-summary'),false);
            await db.doc('system/settings').update({ranking:false,revision:3});
            await page.waitForSelector('#public-ranking',{state:'hidden'});
          }else report('unlinked no records',await page.isVisible('#my-activity'),false);
        }else{
          await page.waitForSelector('.roll-row');
          await page.click('.home-action[data-tab="summary"]');
          await page.waitForSelector('.sum-row');
          report(role+' 전체 학생 정산',await page.locator('.sum-row').count(),2);
          await page.click('.bottom-tab[data-tab="home"]');
          report(role+' class visibility',await page.locator('.roll-row').count(),2);
          report(role+' actionable classes',await page.locator('.roll-row button').count(),role==='teacher'?1:2);
          for(const id of ['quick-accounts','settings-open','year-open'])report(role+' '+id,await page.isVisible('#'+id),role==='admin');
          report(role+' compose shortcut',await page.isVisible('#compose-shortcut'),role==='manager');
          await page.click('#sun-open');
          await page.locator('#sun-result strong').waitFor();
          await page.click('#sun-close');
          if(role==='admin'){
            await page.click('#year-open');
            await page.click('#year-preview summary');
            await page.locator('#year-count').filter({hasText:'총 2명'}).waitFor();
            await page.click('#year-close');
          }
          if(role==='teacher'||role==='manager'){
            const target=role==='teacher'?name:other;
            await page.locator('.roll-row button').filter({hasText:target}).click();
            await page.locator('#qr-quick-actions button').first().click();
            await page.waitForSelector('#qr-quick',{state:'hidden'});
            report(role+' QR approval',(await db.doc('records/'+qid(target)).get()).get('authorUid'),role);
            report(role+' QR queue cleared',(await db.doc('attendanceQueue/'+qid(target)).get()).exists,false);
            if(role==='teacher'){
              const group=['다학생','라학생','마학생'];
              const setup=db.batch(),cleanup=db.batch();
              for(const n of group){
                const pupil=db.doc('students/'+n),queue=db.doc('attendanceQueue/'+qid(n));
                setup.set(pupil,{name:n,qrToken:null,teacher:'박태원T',qrVersion:'v1',grade:'1학년'});
                setup.set(queue,{name:n,date:sunday,token:null,qrVersion:'v1',scanId:'1'.repeat(32),localTime:'09:45:00',cutoff:'10:00'});
                cleanup.delete(pupil).delete(queue).delete(db.doc('records/'+qid(n)));
              }
              await setup.commit();
              try{
                await page.waitForFunction(()=>document.querySelectorAll('.roll-row button.pending').length===3);
                await page.click('.roll-batch');
                await page.click('#qr-batch-save');
                await page.waitForFunction(()=>!document.querySelector('#qr-batch-save').disabled || document.querySelector('#qr-batch-status').textContent.includes('3명 승인 완료'));
                for(const n of group){
                  report('일괄 승인 '+n,(await db.doc('records/'+qid(n)).get()).get('authorUid'),role);
                  report('대기 해제 '+n,(await db.doc('attendanceQueue/'+qid(n)).get()).exists,false);
                }
                await page.click('#qr-batch-close');
              }finally{await cleanup.commit()}
              await page.click('#quick-attend');
              report('teacher attendance filter locked',await page.isDisabled('#in-filter-teacher'),true);
              report('교사 수동 출석의 타 반 선택 제한',await page.locator('input[name="cb-normal"][value="나학생"]').count(),0);
            }
          }
          if(role==='manager'){
            await page.click('#compose-shortcut');
            await page.fill('#notice-title','관리자 테스트');
            await page.fill('#notice-content','교역자 공지');
            await page.evaluate(()=>window.notice.add());
            report('manager general notice',(await db.collection('notices').where('title','==','관리자 테스트').get()).size,1);
            await page.evaluate(()=>window.app.showTab('record'));
            report('manager CSV hidden',await page.getByText('CSV 내보내기',{exact:true}).isVisible(),false);
            await db.doc('staff/manager').delete();
            await page.waitForSelector('#unlinked');
            report('manager revoked',await page.isVisible('main'),false);
          }
        }
        report(role+' UI flow',true,true);
      } catch(e){
        console.log('UI errors',role,errors.slice(0,3),await page.locator('body').getAttribute('data-view'),await page.locator('#entry-error').textContent(),await page.locator('#qr-quick-status').textContent());
        report(role+' UI flow',e.message.slice(0,210),true);
        if(await page.locator('#entry-error').textContent())break;
      }finally{
        report(role+' browser errors',errors,[]);
        await context.close();
      }
    }
  }finally{await browser.close();server.close()}
}
(async()=>{
  await seed();
  const expiry=Date.now()+3600000;
  const invite={phase:'ready',invite:true,role:'approved',expires:expiry};
  const ref='classInvitations/fixture';
  const owner=db.doc('accounts/teacher'), recovery=db.doc('passwordRecovery/student');
  await owner.set({status:'staff',duty:'lead'});
  await recovery.set(invite);
  await db.doc(ref).set({name,teacher:'박태원T',studentUid:'student',expires:expiry});
  for(const role of roles)await check(role,ref,role==='teacher');
  await check('teacher','classInvitations',false);
  await check('teacher',ref,false,{name});
  await owner.update({duty:'assistant'});
  await check('teacher',ref,false);
  await owner.update({duty:'lead'});
  await db.doc('staff/teacher').update({teacher:'김하늘T'});
  await check('teacher',ref,false);
  await db.doc('staff/teacher').update({teacher:'박태원T'});
  await db.doc('students/'+name).update({teacher:'김하늘T'});
  await check('teacher',ref,false);
  await db.doc('students/'+name).update({teacher:'박태원T'});
  for(const change of [{phase:'done'},{expires:expiry+1000},{invite:false}]) {
    await recovery.set({...invite,...change});
    await check('teacher',ref,false);
  }
  await recovery.set({...invite,expires:1});
  await db.doc(ref).update({expires:1});
  await check('teacher',ref,false);
  await Promise.all([recovery.delete(),owner.delete(),db.doc(ref).delete()]);
  for(const [key,n] of [['own',name],['other',other]]){
    const ref=db.doc('attendanceQueue/'+key);
    await db.doc('attendanceQueue/'+qid(n)).set((await ref.get()).data());
    await ref.delete();
  }
  const scan=(uid,token,date=sunday)=>api.scanAttendance.run({auth:{uid,token:{auth_time:Math.floor(Date.now()/1000)}},data:{token,date,localTime:"09:59:59"}});
  for(const id of ['student','unlinked'])await assert.rejects(scan(id,'a'.repeat(32)),{code:'permission-denied'});
  await assert.rejects(scan('teacher','a'.repeat(32),'2026-09-14'),{code:'failed-precondition'});
  await assert.rejects(scan('teacher','c'.repeat(32)),{code:'failed-precondition'});
  await db.doc('attendanceQueue/'+qid(name)).delete();
  report('교사 스캔', (await scan('teacher','a'.repeat(32))).added,true);
  report('중복 스캔', (await scan('manager','a'.repeat(32))).added,false);
  report('대기열에 원본 없음',(await db.doc('attendanceQueue/'+qid(name)).get()).get('token'),null);
  await browserCheck();
  await seed();
  await matrix();
  const getClass=uid=>api.getMyClass.run({auth:uid?{uid,token:{auth_time:Math.floor(Date.now()/1000)}}:null,data:{teacher:'김하늘T',name:other}});
  for(const uid of [null,'unlinked','manager'])await assert.rejects(getClass(uid),{code:'permission-denied'});
  const peer=db.doc('students/같은반');
  await peer.set({name:'같은반',teacher:'박태원T',qrToken:null,accountUid:'hidden'});
  report('본인 반 친구 이름만 반환',await getClass('student'),{grade:'1학년',teacher:'박태원T',friends:['같은반']});
  await db.doc('students/'+name).update({teacher:''});
  report('반 미배정 명단 비공개',(await getClass('student')).friends,[]);
  await db.doc('students/'+name).update({teacher:'박태원T',accountUid:'different'});
  await assert.rejects(getClass('student'),{code:'permission-denied'});
  await db.doc('students/'+name).update({accountUid:'student'});
  await peer.delete();
  await db.doc("staff/teacher").set({role:"teacher",name:people.teacher,teacher:"박태원T"});
  await db.doc("staff/manager").set({role:"manager",name:people.manager,teacher:""});
  await db.doc('students/구학생').set({name:'구학생',qrToken:'c'.repeat(32),accountUid:'old'});
  await db.doc('accounts/old').set({name:'구학생',status:'approved',qrToken:'c'.repeat(32)});
  await db.doc('students/미발급').set({name:'미발급'});
  await db.doc('attendanceQueue/legacy').set({name:'구학생',token:'c'.repeat(32)});
  await check('teacher','students/구학생',false);
  await check('manager','attendanceQueue/legacy',false);
  const migrate=()=>api.preparePrivateQr.run({auth:{uid:'admin',token:{auth_time:Math.floor(Date.now()/1000)}}});
  const migrated=await migrate();
  report('기존 명단 분리',migrated.students,2);
  const card=(await db.doc('qrSecrets/구학생').get()).data();
  report('구버전 QR 교체',card.token!=='c'.repeat(32),true);
  report('계정 QR 일치',(await db.doc('accounts/old').get()).get('qrToken')===card.token,true);
  report('대기 QR 보존',(await db.doc('attendanceQueue/legacy').get()).get('qrVersion')===card.version,true);
  await check('teacher','students/구학생',true);
  await check('teacher','students/미발급',true);
  report('반복 전환',await migrate(),{students:0,rotated:0,pending:0});
  await check('teacher','records/manual-own',true,attendance(name,'teacher'));
  await check('teacher','records/manual-own',false,{...attendance(other,'teacher'),revision:1});
  await check('manager','records/manual-other',true,attendance(other,'manager'));
  await check('manager','records/manual-other',false,{...attendance(other,'manager'),pts:999});
  await check('teacher','attendanceQueue/unverified',false,{name,token:null,qrVersion:'v1',date:sunday});
  const failures=results.filter(r=>!r.ok);
  fs.writeFileSync('tests/.runtime/permissions.json',JSON.stringify(results,null,2));
  console.log('Checks',results.length,'passed',results.length-failures.length,'review',failures.length);
  if(failures.length)process.exitCode=1;
})().catch(e=>{console.error(e.message,e.stack.split('\n').slice(1,3));process.exitCode=2}).finally(()=>db.terminate());
