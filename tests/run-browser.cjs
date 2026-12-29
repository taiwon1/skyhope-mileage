// Run: node tests/run-browser.cjs (requires playwright and Edge/Chromium).
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
let playwright;
try { playwright = require('playwright'); } catch {
  playwright = require(path.join(process.env.USERPROFILE, '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'));
}
const root = path.resolve(__dirname, '..');
const seed = {
  staff: {'test-admin':{role:'admin'},'test-teacher':{role:'teacher',teacher:'박태원T'}},
  students: { '가학생': { name:'가학생',gender:'남',grade:'1학년',teacher:'박태원T' }, '나학생': { name:'나학생',gender:'여',grade:'2학년',teacher:'김하늘T' } },
  records: { old:{name:'가학생',date:'2025-12-28',activity:'대표기도',pts:300,createdAt:1}, current:{name:'가학생',date:'2026-09-06',activity:'주일예배 출석',pts:100,createdAt:2} },
  newcomers: { visitor:{name:'새학생',grade:'1학년',gender:'남',guide:'가학생',week1:'2026-08-09',week2:'2026-08-23',week3:null,week4:null,graduated:false,createdAt:1} },
  notices: Object.fromEntries([1,2,3,4].map(i=>['notice'+i,{type:'notice',title:'공지 '+i,content:'내용 '+i,createdAt:i}])), hiddenNewcomers:{}
};
const cases = [];
const test = (name, fn) => cases.push({name,fn});
let page;
async function tab(name) { await page.evaluate(n=>window.app.showTab(n),name); }
async function role(name) {
  if (await page.evaluate(()=>window.__testAuth.currentUser)) {
    await page.evaluate(()=>{
      sessionStorage.setItem('mock-data',JSON.stringify(window.__db.state));
      sessionStorage.setItem('mock-writes',String(window.__writeCount));
    });
    await Promise.all([page.waitForEvent('load'),page.locator('.logout:visible').dispatchEvent('click')]);
    await page.waitForFunction(()=>window.__testAuth && !window.__testAuth.currentUser);
  }
  if (name === 'readonly') return;
  const admin = name === 'admin';
  await page.fill('#account-id',admin ? 'sky@skyhope.example' : 'tc@skyhope.example');
  await page.fill('#admin-pw-input',admin ? 'sky-test-fixture' : 'tc-test-fixture');
  await page.click('#login-submit');
  await page.waitForFunction(()=>document.body.dataset.view==='staff' && document.querySelector('#roll-body[aria-busy=false]'));
  await page.waitForTimeout(60);
}
async function fill(values) { await page.evaluate(values=>{for(const [id,v] of Object.entries(values))document.getElementById(id).value=v},values); }
async function state(name) { return page.evaluate(n=>window.__db.state[n]||{},name); }
async function writes() { return page.evaluate(()=>window.__writeCount||0); }
test('기존 test.html 전체',async()=>{const p=await page.context().newPage();await p.goto(base+'/test.html');await p.evaluate(()=>runAll());assert.equal(await p.locator('#s-fail').innerText(),'실패 0');console.log('  '+await p.locator('#s-pass').innerText());await p.close()});
test('로그인 전 명단 미조회 및 잘못된 비밀번호',async()=>{
  await page.setViewportSize({width:390,height:844});
  if (process.env.TEST_ARTIFACT_DIR) await page.screenshot({path:path.join(process.env.TEST_ARTIFACT_DIR,'login.png')});
  assert.equal(await page.locator('#record-tbody tr').count(),0);
  await page.fill('#account-id','wrong');
  await page.fill('#admin-pw-input','wrong');
  await page.click('#login-submit');
  assert.match(await page.innerText('#entry-error'),/확인/);
});
test('초대 전용 로그인, 기존 대기 계정 승인, 본인만 조회 및 연결 해제',async()=>{
  assert.equal(await page.locator('#switch-entry').count(),0);
  await page.evaluate(()=>window.__db.replace('accounts',{'test-student':{name:'가학생',status:'pending'}}));
  await page.fill('#account-id','student1');
  await page.fill('#admin-pw-input','student-test');
  await page.click('#login-submit');
  await page.waitForSelector('#check-code');
  assert.equal(await page.locator('#my-list > div').count(),0);
  await role('admin');
  await tab('students');
  await page.click('#accounts summary');
  await page.locator('#account-list .account-name').first().click();
  await page.click('#account-list button:text("승인")');
  assert.equal((await state('students'))['가학생'].accountUid,'test-student');
  await role('readonly');
  await page.evaluate(()=>window.__db.state.records.private={name:'나학생',date:'2026-09-06',activity:'대표기도',pts:300});
  await page.fill('#account-id','student1');
  await page.fill('#admin-pw-input','student-test');
  await page.click('#login-submit');
  await page.waitForSelector('#my-list > div');
  assert.equal(await page.locator('#my-list > div').count(),1);
  assert.match(await page.innerText('#my-count'),/1회/);
  assert.match(await page.innerText('#my-total'),/100P/);
  if (process.env.TEST_ARTIFACT_DIR) await page.screenshot({path:path.join(process.env.TEST_ARTIFACT_DIR,'personal.png')});
  await page.evaluate(()=>delete window.__db.state.records.private);
  await role('admin');
  await tab('students');
  await page.click('#accounts summary');
  await page.evaluate(()=>window.__db.replace('accounts',{...window.__db.state.accounts,'replacement':{name:'가학생',status:'pending'}}));
  await page.locator('#account-list .account-name').first().click();
  await page.click('#account-list button:text("계정 교체")');
  assert.equal((await state('students'))['가학생'].accountUid,'replacement');
  assert.equal((await state('accounts'))['test-student'],undefined);
  assert.equal((await state('accounts')).replacement.status,'approved');
  await page.click('#account-list button:text("연결 해제")');
  assert.equal((await state('students'))['가학생'].accountUid,null);
  await page.evaluate(()=>window.__db.replace('accounts',{newstaff:{name:'시험교사',status:'pending'}}));
  await page.click('#account-list .account-name');
  await page.selectOption('#account-list [aria-label="계정 권한"]','teacher');
  await page.selectOption('#account-list [aria-label="담당 반"]','박태원T');
  await page.click('#account-list button:text("교사 지정")');
  assert.equal((await state('staff')).newstaff.teacher,'박태원T');
  await page.click('#show-staff');
  const teacherRow=page.locator('#teacher-list > div').filter({hasText:'시험교사'});
  await teacherRow.locator('.account-name').click();
  await page.evaluate(()=>{window.prompt=()=>'새반T'});
  await page.click('#add-class-option');
  await teacherRow.getByLabel('담당 반').selectOption('새반T');
  await teacherRow.getByLabel('담당 반').selectOption('박태원T');
  await teacherRow.getByLabel('교사 구분').selectOption('assistant');
  await teacherRow.getByText('변경 저장').click();
  assert.equal((await state('accounts')).newstaff.duty,'assistant');
  assert.equal((await state('staff')).newstaff.role,'teacher');
  assert.equal((await state('staff')).newstaff.teacher,'박태원T');
  await teacherRow.getByLabel('교사 구분').selectOption('general');
  await teacherRow.getByText('변경 저장').click();
  assert.equal((await state('staff')).newstaff.teacher,'');
  await teacherRow.getByLabel('담당 반').selectOption('새반T');
  await teacherRow.getByLabel('계정 권한').selectOption('manager');
  await teacherRow.getByText('변경 저장').click();
  assert.equal((await state('staff')).newstaff.role,'manager');
  assert.equal((await state('staff')).newstaff.teacher,'새반T');
  await teacherRow.getByLabel('계정 권한').selectOption('student');
  await teacherRow.getByText('변경 저장').click();
  assert.equal((await state('staff')).newstaff,undefined);
  await role('readonly');
  await page.setViewportSize({width:1280,height:800});
});
test('모바일 홈 권한별 메뉴와 주일 출석 바로가기', async()=>{
  await page.setViewportSize({width:390,height:844});
  for (const permission of ['teacher','admin']) {
    await role(permission);
    assert.equal(await page.locator('#tab-home').isVisible(),true);
    assert.equal(await page.locator('.home-action:visible').count(), permission==='admin'?8:7);
    assert.equal(await page.locator('.bottom-tab:visible').count(),5);
    await page.click('#quick-attend');
    assert.equal(await page.inputValue('#in-activity'),'주일예배 출석');
    assert.equal(await page.inputValue('#in-date'),'2026-09-13');
    await page.click('.bottom-tab[data-tab="home"]');
    await page.click('.home-action[data-tab="newcomer"]');
    assert.ok(await page.isVisible('#tab-newcomer'));
    if (permission==='admin') {
      await page.click('.bottom-tab[data-tab="home"]');
      await page.click('#quick-accounts');
      assert.ok(await page.isVisible('#account-list'));
    }
  }
  await page.setViewportSize({width:1280,height:800});
});
for(const r of ['readonly','teacher','admin']) {
  test(r+' 모든 탭 조회 및 입력 화면 권한',async()=>{await role(r);if(r==='readonly'){assert.equal(await page.locator('main').isVisible(),false);return;}for(const t of ['newcomer','record','summary','attend','ranking','students','notice']){await tab(t);assert.equal(await page.locator('#tab-'+t).isVisible(),(t==='attend'&&r==='readonly')?false:true);for(const e of await page.locator('#tab-'+t+' .admin-only').all())assert.equal(await e.isVisible(),r==='admin');}await tab('record');assert.equal(await page.locator('.record-input-card').isVisible(),r!=='readonly');await tab('ranking');await page.evaluate(()=>window.profile.open('가학생'));assert.equal(await page.locator('#profile-modal').isVisible(),true);assert.equal(await page.locator('.profile-edit').count(),r==='admin'?1:0);await page.evaluate(()=>window.profile.close())});
  if(r!=='admin') test(r+' 관리자 저장 함수 직접 호출 차단',async()=>{await role(r);const before=await writes();await fill({'edit-student-name':'가학생','edit-gender':'여','edit-grade':'3학년','edit-teacher':'김하늘T','stamp-date-input':'2026-08-30'});await page.evaluate(async()=>{const m=document.getElementById('stamp-modal');m.dataset.id='visitor';m.dataset.week='3';await window.students.saveEdit();await window.newcomer.saveStamp();await window.students.add();await window.students.remove('가학생');await window.newcomer.add();await window.newcomer.remove('visitor');await window.newcomer.confirmGraduate();await window.notice.add();await window.notice.addNewcomer();await window.notice.remove('notice1');await window.records.remove('current');if(!window.authState.isTeacher)await window.records.add()});assert.equal(await writes(),before)});
}
test('등반 카드 로그인/로그아웃 즉시 권한 갱신',async()=>{await role('readonly');await tab('newcomer');assert.equal(await page.locator('.stamp-open').count(),0);await role('admin');await tab('newcomer');assert.equal(await page.locator('.stamp-open').count(),1);await role('readonly');assert.equal(await page.locator('.nc-delete-btn').count(),0)});
test('공지 4개 페이지 이동 및 권한 전환',async()=>{await role('admin');await tab('notice');assert.equal(await page.locator('#notice-list .notice-card').count(),3);await page.locator('#notice-pagination button').filter({hasText:/^2$/}).click();assert.equal(await page.locator('#notice-list .notice-card').count(),1)});
test('연간 초기화: 랭킹·프로필·월별 누적에서 전년도 제외',async()=>{await tab('ranking');await page.evaluate(()=>window.ranking.setAll());assert.match(await page.locator('#ranking-list').innerText(),/100P/);assert.doesNotMatch(await page.locator('#ranking-list').innerText(),/400P/);await page.evaluate(()=>window.profile.open('가학생'));assert.match(await page.locator('.profile-total').innerText(),/100P/);await page.evaluate(()=>window.profile.close());await tab('summary');await fill({'sel-month':'2026-09'});await page.evaluate(()=>window.summary.render());assert.doesNotMatch(await page.locator('#summary-tbody').innerText(),/400P/)});
test('교사 얼리버드/일반 전체선택 상호 배제',async()=>{await role('teacher');await tab('record');await fill({'in-activity':'주일예배 출석'});await page.evaluate(()=>{window.records.onActivityChange();window.records.toggleAttendGroup('early',true);window.records.toggleAttendGroup('normal',true)});assert.equal(await page.locator('input[name="cb-early"]:checked').count(),0)});
test('교사·관리자 일반/얼리버드 출석은 월~토 수동 날짜 입력 차단',async()=>{
  for(const permission of ['teacher','admin']) {
    await role(permission);await tab('record');
    await fill({'in-activity':'주일예배 출석'});
    await page.evaluate(()=>window.records.onActivityChange());
    for(const group of ['normal','early']) {
      await page.evaluate(g=>window.records.toggleAttendGroup(g,true),group);
      const before=await writes();
      for(const date of ['2026-09-07','2026-09-08','2026-09-09','2026-09-10','2026-09-11','2026-09-12']) {
        await fill({'in-date':date});await page.evaluate(()=>window.records.add());
        assert.equal(await writes(),before);
        assert.match(await page.locator('#alert-record').innerText(),/일요일 날짜/);
      }
    }
  }
});

test('교사 출석 저장 및 재등록 중복 방지',async()=>{await role('teacher');await tab('record');await fill({'in-date':'2026-09-13','in-activity':'주일예배 출석'});await page.evaluate(()=>{window.records.onActivityChange();window.records.toggleAttendGroup('normal',true)});await page.evaluate(()=>Promise.all([window.records.add(),window.records.add()]));let rec=Object.values(await state('records')).filter(r=>r.date==='2026-09-13');assert.equal(rec.length,1);assert.equal(rec.reduce((s,r)=>s+r.pts,0),100);await page.evaluate(()=>{window.records.toggleAttendGroup('normal',true)});await page.evaluate(()=>window.records.add());assert.equal(Object.values(await state('records')).filter(r=>r.date==='2026-09-13').length,1)});
test('출석 실패는 전체 롤백, 재시도 성공',async()=>{await role('teacher');await tab('record');await fill({'in-date':'2026-08-30','in-activity':'주일예배 출석'});await page.evaluate(()=>{window.records.onActivityChange();window.records.toggleAttendGroup('normal',true);window.__failNextWrite=true});const before=await state('records');await page.evaluate(()=>window.records.add());assert.deepEqual(await state('records'),before);await page.evaluate(()=>window.records.add());assert.equal(Object.values(await state('records')).filter(r=>r.date==='2026-08-30').length,1)});
test('기타 활동 정수 검증 및 교사 등록',async()=>{await role('teacher');await tab('record');await fill({'in-date':'2026-09-13','in-activity':'기타 활동','in-etc-name':'봉사, 준비','in-etc-pts':'1.5'});await page.evaluate(()=>{window.records.onActivityChange();window.records.toggleAll(true)});const before=await writes();await page.evaluate(()=>window.records.add());assert.equal(await writes(),before);await fill({'in-etc-pts':'20'});await page.evaluate(()=>window.records.add());assert.equal(Object.values(await state('records')).filter(r=>r.activity==='기타 활동').length,2)});
test('수동 새친구 전도 지급 차단',async()=>{await role('teacher');await tab('record');await page.evaluate(()=>{const s=document.getElementById('in-activity');if(![...s.options].some(o=>o.value==='새친구 전도'))s.add(new Option('새친구 전도','새친구 전도'));s.value='새친구 전도';window.records.onActivityChange()});await fill({'in-newcomer-select':'가학생','in-referrer-select':'나학생'});const before=await writes();await page.evaluate(()=>window.records.add());assert.equal(await writes(),before)});
test('학생 수정, 신규 등록, 중복 등록, 삭제',async()=>{await role('admin');await tab('students');await page.locator('#student-list .student-chip').filter({hasText:'가학생'}).click();
  await page.click('#profile-modal .profile-edit');
  await page.waitForSelector('#edit-modal[open]');
  assert.equal(await page.inputValue('#edit-student-name'),'가학생');await fill({'edit-grade':'3학년','edit-attendance-label':'absent'});await page.evaluate(()=>window.students.saveEdit());
  assert.equal((await state('students'))['가학생'].attendanceLabel,'absent');
  assert.equal((await state('students'))['가학생'].grade,'3학년');await fill({'in-student':'다학생','in-gender':'남','in-grade':'1학년','in-teacher':'박태원T'});await page.evaluate(()=>window.students.add());assert.ok((await state('students'))['다학생']);
  await page.click('#invite-added');
  await page.waitForSelector('#invite[open]');
  assert.equal(await page.inputValue('#invite-student'),'다학생');
  await page.click('#invite .recovery-close');
  await fill({'in-student':'다학생','in-gender':'남','in-grade':'1학년','in-teacher':'박태원T'});const before=await writes();await page.evaluate(()=>window.students.add());assert.equal(await writes(),before);await page.locator('#student-list .student-chip').filter({hasText:'다학생'}).click();
  await page.click('.profile-edit');
  await page.click('#edit-delete');
  await page.waitForSelector('#edit-modal',{state:'hidden'});assert.equal((await state('students'))['다학생'],undefined)});
test('스탬프 중복 날짜 거부 및 순서 잠금',async()=>{await role('admin');await tab('newcomer');await page.evaluate(()=>window.newcomer.openStampModal('visitor',4));assert.equal(await page.locator('#stamp-modal').isVisible(),false);await page.evaluate(()=>window.newcomer.openStampModal('visitor',3));await fill({'stamp-date-input':'2026-08-23'});await page.evaluate(()=>window.newcomer.saveStamp());assert.equal((await state('newcomers')).visitor.week3,null);await fill({'stamp-date-input':'2026-08-30'});await page.evaluate(()=>window.newcomer.saveStamp());assert.equal((await state('newcomers')).visitor.week3,'2026-08-30');await page.evaluate(()=>window.newcomer.openStampModal('visitor',4));await fill({'stamp-date-input':'2026-09-06'});await page.evaluate(()=>window.newcomer.saveStamp())});
test('등반 실패 롤백·재시도·중복 방지·4주차 출석',async()=>{await role('admin');await tab('newcomer');await page.evaluate(()=>window.newcomer.openGraduateModal('visitor'));await fill({'grad-teacher-select':'박태원T'});await page.evaluate(()=>window.__failNextWrite=true);await page.evaluate(()=>window.newcomer.confirmGraduate());assert.equal((await state('newcomers')).visitor.graduated,false);assert.equal((await state('students'))['새학생'],undefined);await page.evaluate(()=>Promise.all([window.newcomer.confirmGraduate(),window.newcomer.confirmGraduate()]));assert.equal((await state('newcomers')).visitor.graduated,true);let rec=Object.values(await state('records'));assert.equal(rec.filter(r=>r.newcomerName==='새학생'&&r.pts===1000).length,2);assert.equal(rec.filter(r=>r.name==='새학생'&&r.activity==='주일예배 출석'&&r.date==='2026-09-06').length,1);await page.evaluate(()=>window.newcomer.confirmGraduate());assert.equal(Object.values(await state('records')).filter(r=>r.newcomerName==='새학생'&&r.pts===1000).length,2);await tab('notice');assert.equal(await page.locator('#newface-list .newface-card').count(),1)});
test('필터 결과가 없으면 CSV 전체 유출 없음',async()=>{await role('admin');await tab('record');await fill({'rec-filter-month':'2020-01'});await page.evaluate(()=>window.records.applyFilter());const downloads=[];page.on('download',d=>downloads.push(d));await page.evaluate(()=>window.records.exportCSV());await page.waitForTimeout(50);assert.equal(downloads.length,0);await page.evaluate(()=>window.records.resetFilter())});
test('모바일 320/375/390/768, 데스크톱 1024: 탭·월 선택·스탬프',async()=>{await role('teacher');await page.evaluate(()=>window.__db.replace('newcomers',{visitor:{name:'새학생',grade:'1학년',gender:'남',guide:'없음',week1:'2026-08-09',week2:'2026-08-23',graduated:false,createdAt:1}}));for(const width of [320,375,390,768,1024]){await page.setViewportSize({width,height:850});await tab('newcomer');const boxes=await page.locator('.nc-stamps .stamp').evaluateAll(es=>es.map(e=>{const r=e.getBoundingClientRect();return {y:r.y,right:r.right}}));assert.equal(boxes.length,4);assert.equal(new Set(boxes.map(b=>b.y)).size,1);assert.ok(boxes.every(b=>b.right<=width));await tab('attend');await page.evaluate(()=>window.attendance.clickMonth(null));await page.locator('.att-month-button').filter({hasText:/^1월/}).click();assert.equal(await page.locator('.att-month-button').filter({hasText:/^1월/}).getAttribute('aria-pressed'),'true');assert.ok(await page.locator('.att-month-button').evaluateAll(es=>es.every(e=>e.getBoundingClientRect().height>=44)));await page.locator('.att-month-button').filter({hasText:'올해 전체'}).click();assert.equal(await page.locator('.att-month-button').filter({hasText:'올해 전체'}).getAttribute('aria-pressed'),'true');for(const t of ['record','summary','ranking','students','notice']){await tab(t);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),t+' overflow '+width)}}});
let base;
test('각 일반 활동 포인트, 필터, 정산 펼침, 기록 삭제',async()=>{await role('teacher');await tab('record');for(const [activity,pts] of [['금요기도회 참석',50],['주일예배 찬양팀 섬김',50],['주일예배 안내팀 섬김',30],['대표기도',300]]){await fill({'in-date':'2026-09-13','in-activity':activity});await page.evaluate(()=>{window.records.onActivityChange();window.records.toggleAll(true)});await page.evaluate(()=>window.records.add());const rec=Object.values(await state('records')).filter(r=>r.activity===activity&&r.date==='2026-09-13');assert.equal(rec.length,3);assert.ok(rec.every(r=>r.pts===pts))}await fill({'rec-filter-teacher':'','rec-filter-activity':'대표기도','rec-filter-month':'2026-09'});await page.evaluate(()=>window.records.applyFilter());assert.equal(await page.locator('#record-tbody tr').count(),3);await page.evaluate(()=>window.records.resetFilter());await role('admin');await tab('summary');await page.evaluate(()=>window.summary.toggleRow('가학생'));assert.equal(await page.locator('.sum-detail-row').count(),1);await role('admin');await tab('record');const before=Object.keys(await state('records')).length;await page.evaluate(()=>window.records.remove('current'));assert.equal(Object.keys(await state('records')).length,before-1)});
test('공지 작성·문자열 안전 표시·삭제·빈 페이지',async()=>{await role('admin');await tab('notice');await fill({'notice-title':'<b>공지</b>','notice-content':'<img src=x onerror="window.injected=true">\n둘째 줄'});await page.evaluate(()=>window.notice.add());await page.evaluate(()=>window.notice.goPage('notice',1));assert.equal(await page.locator('#notice-list img').count(),0);assert.ok((await page.locator('#notice-list').innerText()).includes('<img'));const notices=await state('notices');const id=Object.keys(notices).find(k=>notices[k].title==='<b>공지</b>');assert.ok(id);await page.evaluate(id=>window.notice.remove(id),id);assert.equal((await state('notices'))[id],undefined);await page.evaluate(()=>window.__db.replace('notices',{}));assert.equal(await page.locator('#notice-pagination button').count(),0)});
test('환영 게시물 작성·숨김 실패 후 유지·성공 시 활동 유지',async()=>{await role('admin');await tab('notice');await fill({'newcomer-name':'환영학생','newcomer-date':'2026-09-13'});await page.evaluate(()=>window.notice.addNewcomer());assert.equal(await page.locator('#newface-list .newface-card').count(),1);await page.evaluate(()=>{window.__db.state.records.welcome={name:'환영친구',newcomerName:'환영친구',isNewcomer:true,activity:'새친구 전도',date:'2026-09-13',pts:1000,createdAt:1};window.__db.state.records.guide={name:'가학생',newcomerName:'환영친구',isNewcomer:false,activity:'새친구 전도',date:'2026-09-13',pts:1000,createdAt:1};window.__db.emit()});assert.equal(await page.locator('#newface-list .newface-card').count(),2);await page.evaluate(()=>window.__failNextWrite=true);await page.evaluate(()=>window.notice.remove('welcome','record'));assert.equal(await page.locator('#newface-list .newface-card').count(),2);await page.evaluate(()=>window.notice.remove('welcome','record'));assert.equal(await page.locator('#newface-list .newface-card').count(),1);assert.ok((await state('records')).welcome)});
test('새친구 신규·중복·삭제 및 인도자 없는 등반',async()=>{await role('admin');await tab('newcomer');await fill({'nc-name':'혼자학생','nc-grade':'1학년','nc-gender':'여','nc-guide':'없음','nc-week1':'2026-08-09'});await page.evaluate(()=>Promise.all([window.newcomer.add(),window.newcomer.add()]));assert.equal(Object.values(await state('newcomers')).filter(n=>n.name==='혼자학생').length,1);const nc=await state('newcomers');const id=Object.keys(nc).find(k=>nc[k].name==='혼자학생');await page.evaluate(id=>{Object.assign(window.__db.state.newcomers[id],{week2:'2026-08-16',week3:'2026-08-23',week4:'2026-08-30'});window.__db.emit();window.newcomer.openGraduateModal(id)},id);await fill({'grad-teacher-select':'박태원T'});await page.evaluate(()=>window.newcomer.confirmGraduate());const rewards=Object.values(await state('records')).filter(r=>r.newcomerName==='혼자학생');assert.equal(rewards.length,1);assert.equal(rewards[0].pts,1000);await page.evaluate(()=>window.newcomer.remove('visitor'));assert.equal((await state('newcomers')).visitor,undefined)});
test('등반 전 출석 적립 거부',async()=>{await role('teacher');await tab('record');await fill({'in-date':'2026-08-23','in-activity':'주일예배 출석'});await page.evaluate(()=>{window.records.onActivityChange();document.querySelector('input[name="cb-normal"][value="혼자학생"]').checked=true});const before=await state('records');await page.evaluate(()=>window.records.add());assert.deepEqual(await state('records'),before)});
test('기존 중복·미래·평일 출석이 출석률을 부풀리지 않음',async()=>{await page.evaluate(()=>{window.__db.replace('students',{'가학생':{name:'가학생',grade:'1학년',teacher:'박태원T'}});window.__db.replace('records',{a:{name:'가학생',activity:'주일예배 출석',date:'2026-09-06',pts:100,createdAt:1},b:{name:'가학생',activity:'주일예배 출석',date:'2026-09-06',pts:100,createdAt:2},c:{name:'가학생',activity:'주일예배 출석',date:'2026-09-20',pts:100,createdAt:3},d:{name:'가학생',activity:'주일예배 출석',date:'2026-09-07',pts:100,createdAt:4}})});await tab('attend');await page.evaluate(()=>{window.attendance.clickMonth(null);window.attendance.clickMonth('2026-09')});assert.match(await page.locator('.att-big-count').innerText(),/50\.0/);await page.evaluate(()=>window.attendance.openModal('all','전체'));assert.match(await page.locator('#att-modal-body').innerText(),/1\/2주/);await page.evaluate(()=>window.attendance.closeModal())});
test('DB 읽기 실패 시 빈 화면 대신 오류 표시',async()=>{await page.evaluate(()=>window.__db.failListener('students'));assert.equal(await page.locator('#connection-error').isVisible(),true);assert.match(await page.locator('#connection-error').innerText(),/학생/) });
test('공지 연속 탭 중복 방지',async()=>{await role('admin');await fill({'notice-title':'연속 등록','notice-content':'한 번만 저장'});await page.evaluate(()=>Promise.all([window.notice.add(),window.notice.add()]));assert.equal(Object.values(await state('notices')).filter(n=>n.title==='연속 등록').length,1)});
test('학생 501개 활동 일괄 삭제 및 실패 재시도',async()=>{await role('admin');await page.evaluate(()=>{window.__db.state.students['많은학생']={name:'많은학생',gender:'남',grade:'1학년',teacher:'박태원T'};for(let i=0;i<501;i++)window.__db.state.records['bulk-'+i]={name:'많은학생',date:'2026-09-06',activity:'기타 활동',etcName:String(i),pts:1,createdAt:i};window.__db.emit();window.__failNextWrite=true});await page.evaluate(()=>window.students.remove('많은학생'));assert.ok((await state('students'))['많은학생']);assert.equal(Object.values(await state('records')).filter(r=>r.name==='많은학생').length,501);await page.evaluate(()=>window.students.remove('많은학생'));assert.equal((await state('students'))['많은학생'],undefined);assert.equal(Object.values(await state('records')).filter(r=>r.name==='많은학생').length,0)});
test('CSV 쉼표·따옴표·수식 문자열 처리',async()=>{await role('admin');await page.evaluate(()=>{window.__db.state.records.csv={name:'가학생',date:'2026-09-13',activity:'기타 활동',etcName:'=HYPERLINK("x"),내용',pts:20,createdAt:99};window.__db.emit()});await page.evaluate(()=>window.records.resetFilter());const downloadPromise=page.waitForEvent('download');await page.evaluate(()=>window.records.exportCSV());const download=await downloadPromise;const file=await download.path();const csv=fs.readFileSync(file,'utf8');assert.ok(csv.includes('"\'=HYPERLINK(""x""),내용"'))});
test('해외 기기 시간대에서도 KST 연초 날짜와 올해 집계',async()=>{const context=await page.context().browser().newContext({timezoneId:'America/Los_Angeles'});try{await context.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());const p=await context.newPage();await p.clock.install({time:new Date('2025-12-31T15:05:00Z')});await p.goto(base+'/test.html');const result=await p.evaluate(async()=>{const u=await import('/scripts/utils.js?v=20261228-11');return {today:u.toLocalDate(),year:u.kstToday().getFullYear(),month:u.kstToday().getMonth(),future:u.validDate('2026-01-02'),invalid:u.validDate('2026-02-30')}});assert.deepEqual(result,{today:'2026-01-01',year:2026,month:0,future:false,invalid:false})}finally{await context.close()}});

test('월별 그래프·상단 카드 평균 일치 및 중복·평일·미래 제외', async()=>{
  const original = await state('records');
  const originalStudents = await state('students');
  try {
    await page.evaluate(s=>window.__db.replace('students',s),seed.students);
    await page.evaluate(()=>window.__db.replace('records',{
      a:{name:'가학생',date:'2026-09-06',activity:'주일예배 출석',pts:100},
      b:{name:'나학생',date:'2026-09-06',activity:'주일예배 출석',pts:150,earlybird:true},
      duplicate:{name:'가학생',date:'2026-09-06',activity:'주일예배 출석',pts:150,earlybird:true},
      weekday:{name:'가학생',date:'2026-09-07',activity:'주일예배 출석',pts:100},
      future:{name:'가학생',date:'2026-09-20',activity:'주일예배 출석',pts:100},
      other:{name:'가학생',date:'2026-09-13',activity:'대표기도',pts:300},
    }));
    await tab('attend');
    const month=page.locator('.att-month-button').filter({hasText:/^9월/});
    assert.match(await month.innerText(),/1\.0명/);
    if(await month.getAttribute('aria-pressed')!=='true') await month.click();
    assert.match(await page.locator('.att-big-nums').innerText(),/1\.0명/);
    assert.match(await page.locator('#att-chart').innerText(),/주일당 평균/);
    const july=page.locator('.att-month-button').filter({hasText:/^7월/});
    assert.match(await july.innerText(),/0\.0명/);
    await july.click();
    assert.match(await page.locator('.att-big-nums').innerText(),/0\.0명/);
  } finally {await page.evaluate(r=>window.__db.replace('records',r),original);await page.evaluate(s=>window.__db.replace('students',s),originalStudents);}
});

test('학생 출석 현황 접근 차단 및 로그아웃 즉시 숨김',async()=>{
  await role('readonly');await tab('record');await tab('attend');
  assert.equal(await page.locator('#tab-attend').isVisible(),false);
  assert.equal(await page.locator('nav.top-nav .staff-only').isVisible(),false);
  await page.evaluate(()=>window.attendance.openModal('all','전체'));
  assert.equal(await page.locator('#att-modal').isVisible(),false);
  for(const permission of ['teacher','admin']) {
    await role(permission);await tab('attend');assert.equal(await page.locator('#tab-attend').isVisible(),true);
    await page.evaluate(()=>window.attendance.openModal('all','전체'));
    await role('readonly');assert.equal(await page.locator('#tab-attend').isVisible(),false);
    assert.equal(await page.locator('#att-modal').isVisible(),false);
    assert.equal(await page.locator('#tab-record').isVisible(),false);
  }
});
test('기기별 로그인 유지·새 탭 복원·로그아웃 동기화',async()=>{
  for(const permission of ['teacher','admin']) {
    await role('readonly');await page.evaluate(()=>document.getElementById('remember-login').checked=true);
    await role(permission);
    assert.ok(await page.evaluate(()=>localStorage.getItem('test-user')));
    const other=await page.context().newPage();
    await other.goto(base+'/index.html');
    await other.waitForFunction(p=>window.authState?.[p],permission==='admin'?'isAdmin':'isTeacher');
    await other.reload();await other.waitForFunction(p=>window.authState?.[p],permission==='admin'?'isAdmin':'isTeacher');
    await role('readonly');
    await other.waitForFunction(()=>!window.authState.isAdmin&&!window.authState.isTeacher);
    await other.close();
    assert.equal(await page.evaluate(()=>localStorage.getItem('test-user')),null);
  }
});
test('로그인 유지 미선택은 현재 탭에서만 복원',async()=>{
  await role('readonly');await page.evaluate(()=>document.getElementById('remember-login').checked=false);await role('teacher');
  assert.equal(await page.evaluate(()=>localStorage.getItem('test-user')),null);
  assert.ok(await page.evaluate(()=>sessionStorage.getItem('test-user')));
  const other=await page.context().newPage();await other.goto(base+'/index.html');
  await other.waitForFunction(()=>window.authState);assert.equal(await other.evaluate(()=>window.authState.isTeacher),false);await other.close();
  await role('readonly');
});

test('구형 새친구 자동 환영 복구: 인도자 제외·소급 출석 보완·명시 기록 우선',async()=>{
  await role('admin');const original=await state('records'), notices=await state('notices');
  try {
    await page.evaluate(()=>{
      window.__db.replace('notices',{});
      window.__db.replace('records',{
        newcomer:{name:'예전새친구',activity:'새친구 전도',date:'2026-06-14',pts:1000,createdAt:100},
        backfill:{name:'예전새친구',activity:'주일예배 출석',date:'2026-06-07',pts:100,createdAt:200},
        guide:{name:'기존인도자',activity:'새친구 전도',date:'2026-06-14',pts:1000,createdAt:100},
        prior:{name:'기존인도자',activity:'주일예배 출석',date:'2026-06-07',pts:100,createdAt:50},
        explicit:{name:'명시새친구',activity:'새친구 전도',date:'2026-06-14',pts:1000,createdAt:100,isNewcomer:true},
        falseFlag:{name:'인도자표시',activity:'새친구 전도',date:'2026-06-14',pts:1000,createdAt:100,isNewcomer:false}
      });
    });await tab('notice');
    assert.equal(await page.locator('#newface-list .newface-card').count(),2);
    assert.match(await page.locator('#newface-list').innerText(),/예전새친구/);
    assert.doesNotMatch(await page.locator('#newface-list').innerText(),/기존인도자|인도자표시/);
    await page.evaluate(()=>window.__db.replace('notices',{welcome:{type:'newface',newcomerName:'예전새친구',recordDate:'2026-06-14',createdAt:100}}));
    assert.equal(await page.locator('#newface-list .newface-card').count(),2);
  } finally {await page.evaluate(r=>window.__db.replace('records',r),original);await page.evaluate(n=>window.__db.replace('notices',n),notices);}
});

test('최종 정산: 학생 합계 차단·교사 조회 및 CSV 차단, 관리자 조회 후 로그아웃 정리',async()=>{
  for(const permission of ['readonly','teacher','admin']) {
    await role(permission);await tab('record');
    for(const target of ['summary','ranking']) {await tab(target);assert.equal(await page.locator('#tab-'+target).isVisible(),permission!=='readonly');}
    await page.evaluate(()=>window.profile.open('가학생'));
    assert.equal(await page.locator('.profile-total').count(),permission!=='readonly'?1:0);
    assert.equal(await page.locator('.profile-activity-bars').count(),permission!=='readonly'?1:0);
    await page.evaluate(()=>window.profile.close());
    if(permission!=='admin') {
      const dialogs=[];const handler=d=>dialogs.push(d.message());page.on('dialog',handler);
      let downloaded=false;const onDownload=()=>downloaded=true;page.on('download',onDownload);
      await page.evaluate(()=>window.records.exportCSV());await page.waitForTimeout(50);
      page.off('download',onDownload);page.off('dialog',handler);assert.equal(downloaded,false);assert.equal(dialogs.length,0);
    }
  }
  await tab('summary');await page.evaluate(()=>window.profile.open('가학생'));await role('readonly');
  assert.equal(await page.locator('#tab-summary').isVisible(),false);
  assert.equal(await page.locator('#profile-modal').innerHTML(),'');
  assert.equal(await page.locator('#ranking-list').innerHTML(),'');
});
test('느린 저장 즉시 표시·중복 클릭 방지·실패 입력 유지와 재시도',async()=>{
  await role('teacher');await tab('record');
  await fill({'in-date':'2026-09-13','in-activity':'기타 활동','in-etc-name':'지연 저장 검증','in-etc-pts':'20'});
  await page.evaluate(()=>{window.records.onActivityChange();document.querySelector('input[name="stu-cb"]').checked=true;window.__transactionGate=new Promise(resolve=>window.__releaseTransaction=resolve);window.__pendingSave=window.records.add()});
  assert.equal(await page.locator('#record-save-button').isDisabled(),true);
  assert.match(await page.locator('#record-save-status').innerText(),/저장하고/);
  await page.evaluate(()=>{window.alert=msg=>window.blockedRefresh=msg;window.confirm=()=>false;});
  await page.locator('.refresh-icon:visible').click();
  assert.match(await page.evaluate(()=>window.blockedRefresh),/저장 중/);
  const before=await writes();await page.evaluate(()=>window.records.add());assert.equal(await writes(),before);
  await page.evaluate(async()=>{window.__failNextWrite=true;window.__releaseTransaction();await window.__pendingSave;window.__transactionGate=null});
  assert.equal(await page.locator('#record-save-button').isEnabled(),true);
  assert.equal(await page.locator('input[name="stu-cb"]:checked').count(),1);
  assert.match(await page.locator('#record-save-status').innerText(),/저장하지 못/);
  await page.evaluate(()=>window.records.add());assert.match(await page.locator('#record-save-status').innerText(),/1건 저장 완료/);
  const [animation]=await Promise.all([
    page.evaluate(()=>{
      document.querySelector('.header-refresh').click();
      return getComputedStyle(document.querySelector('header .refresh-icon'),'::before').animationName;
    }),
    page.waitForEvent('load')
  ]);
  assert.equal(animation,'busy-spin');
});

test('저장 중 관리자 삭제 차단·로그아웃 시 미확정 저장 거부 및 버튼 복구',async()=>{
  await role('admin');await tab('record');
  await fill({'in-date':'2026-09-13','in-activity':'기타 활동','in-etc-name':'로그아웃 검증','in-etc-pts':'20'});
  await page.evaluate(()=>{window.records.onActivityChange();document.querySelector('input[name="stu-cb"]').checked=true;window.__transactionGate=new Promise(resolve=>window.__releaseTransaction=resolve);window.__pendingSave=window.records.add()});
  const before=await writes();const id=Object.keys(await state('records'))[0];
  await page.evaluate(id=>window.records.remove(id),id);assert.equal(await writes(),before);
  await role('readonly');
  assert.equal(await page.locator('main').isVisible(),false);
  assert.equal(await writes(),before);assert.equal(await page.locator('#record-save-button').isEnabled(),true);
  await role('teacher');assert.equal(await page.locator('input[name="stu-cb"]:checked').count(),0);
});
test('모바일 교사 정산 메뉴·체크박스 크기·관리자 재로그인 조회 복구',async()=>{
  for(const width of [320,375,390,768,1024]) {
    await page.setViewportSize({width,height:850});await role('teacher');await tab('home');
    for(const name of ['summary','ranking'])assert.equal(await page.locator('.home-action[data-tab="'+name+'"]').isVisible(),true);
    await role('readonly');
    for(const id of ['#remember-login','#speed-login']){
      const box=await page.locator(id).boundingBox();assert.equal(box.width,20);assert.equal(box.height,20);
    }
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
  await role('admin');await tab('summary');assert.ok(await page.locator('#summary-tbody .sum-row').count()>0);
  await tab('ranking');assert.ok((await page.locator('#ranking-list').innerText()).length>0);
});

test('성능 기록 · 기기 통계, P95, 저장 한도, 초기화와 공유 기본값',async()=>{
  await role('admin');
  await page.click('.speed-open:visible');
  assert.equal(await page.isChecked('#speed-share'),true);
  assert.match(await page.innerText('#speed-list'),/교직원 로그인/);
  await page.click('#speed-close');
  await page.evaluate(async()=>{
    const {measure}=await import('./scripts/metrics.js?v=20261228-11');
    for(let i=1;i<=205;i++)measure('batch',7,i===205)(i!==204);
  });
  await page.click('.speed-open:visible');
  const card=page.locator('#speed-list section').filter({hasText:'출석 일괄 승인'});
  assert.match(await card.innerText(),/P95 \d+ms/);
  assert.match(await card.innerText(),/총 200회 · 실패 1회/);
  assert.match(await card.innerText(),/재시도 1회/);
  await page.click('#speed-reset');
  assert.match(await page.innerText('#speed-list'),/아직 측정/);
  await page.click('#speed-close');
});
test('로고·새로고침 버튼은 필터를 무시하고 다른 탭의 작성 내용도 보호',async()=>{
  await role('admin');
  await tab('record');
  await page.evaluate(()=>{
    window.prompts=[];
    window.confirm=msg=>{window.prompts.push(msg);return false};
    document.getElementById('rec-filter-name').value='검색';
    document.getElementById('notice-title').value='작성한 공지';
  });
  const refresh=page.locator('.refresh-icon:visible');
  await refresh.click();
  assert.equal(await page.inputValue('#notice-title'),'작성한 공지');
  await fill({'notice-title':'','in-student':'새학생'});
  await page.locator('.header-refresh').click();
  await fill({'in-student':'','in-etc-name':'봉사'});
  await refresh.click();
  assert.equal(await page.evaluate(()=>window.prompts.length),3);
  await fill({'in-etc-name':''});
  await Promise.all([page.waitForEvent('load'),refresh.click()]);
  await page.waitForSelector('#staff-name');
});
test('모바일 학생 선택 3열·전체 선택 동일 크기 및 제목 새로고침',async()=>{
 await role('teacher');await tab('record');
 await page.evaluate(students=>window.__db.replace('students',students),seed.students);
 for(const activity of ['대표기도','주일예배 출석']) {
  await fill({'in-activity':activity});await page.evaluate(()=>window.records.onActivityChange());
  for(const width of [320,375,390,430]) {
   await page.setViewportSize({width,height:850});
   for(const grid of await page.locator('.student-chip-grid:visible').all()) {
    const sizes=await grid.locator('label').evaluateAll(es=>es.slice(0,3).map(e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}}));
    assert.equal(sizes.length,activity==='주일예배 출석'?2:3);assert.equal(new Set(sizes.map(r=>r.y)).size,1);
    assert.ok(sizes.every(r=>Math.abs(r.w-sizes[0].w)<1&&r.h===44));
   }
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
 }
 await Promise.all([page.waitForEvent('load'),page.locator('.header-refresh').click()]);
 assert.ok(await page.locator('.header-refresh').count());
});

test('QR 발급·재발급·중복 스캔·승인·수동 출석 충돌·제외',async()=>{
  await role('admin');
  await page.evaluate(seed=>{
    window.__db.replace('activityLog',{});
    window.__db.replace('students',seed.students);
    window.__db.replace('records',seed.records);
  },seed);
  await page.click('#qr-open');
  await page.click('#qr-issue summary');
  await page.selectOption('#qr-roster','가학생');
  async function pass(button){
    await page.click(button);
    await page.waitForSelector('#qr-image');
    const bytes=Buffer.from((await page.getAttribute('#qr-download','href')).split(',')[1],'base64');
    await page.click('#qr-hide');
    return {name:'card.png',mimeType:'image/png',buffer:bytes};
  }
  async function scan(file,expected){
    await page.setInputFiles('#qr-file',file);
    await page.waitForFunction(text=>document.querySelector('#qr-feedback').textContent.includes(text),expected);
  }
  const old=await pass('#qr-show');
  const card=await pass('#qr-renew');
  await scan(old,'만료');
  await page.clock.setFixedTime(new Date('2026-09-14T00:59:59.999Z'));
  await scan(card,'추가');
  await page.clock.setFixedTime(new Date('2026-09-14T01:00:00.000Z'));
  await scan(card,'이미 승인 대기');
  assert.equal(Object.keys(await state('attendanceQueue')).length,1);
  assert.equal(Object.keys(await state('records')).length,2);
  await page.click('#qr-close');
  await page.evaluate(()=>{window.__db.state.staff['test-teacher'].teacher='박태원T'});
  await role('teacher');
  await page.evaluate(()=>{
    const db=window.__db;
    db.state.attendanceQueue.other={...Object.values(db.state.attendanceQueue)[0],name:'나학생'};
    db.emit();
  });
  await page.locator('.my-class button.pending').waitFor();
  assert.match(await page.innerText('.roll-head + .my-class button.pending'),/가학생.*승인/s);
  assert.equal(await page.innerText('.roll-row span.pending'),'나학생');
  assert.match(await page.innerText('.roll-head'),/승인 대기 2/);
  assert.match(await page.innerText('#qr-open'),/1/);
  await page.click('.roll-row span.pending');
  assert.equal(await page.isVisible('#qr-quick'),false);
  await page.click('#qr-open');
  assert.doesNotMatch(await page.innerText('#qr-queue'),/나학생/);
  assert.equal(await page.isVisible('#qr-issue'),false);
  assert.match(await page.innerText('#qr-queue'),/09:59:59/);
  assert.match(await page.innerText('#qr-queue'),/얼리버드 150P/);
  await page.evaluate(()=>window.__failNextWrite=true);
  await page.click('#qr-all');
  assert.doesNotMatch(await page.innerText('#qr-batch-list'),/나학생/);
  assert.equal(await page.inputValue('#qr-batch-list select'),'early');
  await page.click('#qr-batch-save');
  await page.locator('#qr-batch-status').filter({hasText:'1명 실패'}).waitFor();
  assert.equal(Object.keys(await state('attendanceQueue')).length,2);
  await page.click('#qr-batch-save');
  await page.waitForSelector('#qr-batch',{state:'hidden'});
  assert.deepEqual(Object.keys(await state('attendanceQueue')),['other']);
  assert.equal(await page.innerText('#class-roll .roll-row .present'),'가학생');
  await page.evaluate(()=>window.__db.replace('attendanceQueue',{}));
  assert.equal(Object.keys(await state('attendanceQueue')).length,0);
  assert.equal(Object.values(await state('records')).filter(r=>r.date==='2026-09-13'&&r.earlybird&&r.pts===150).length,1);
  await scan(card,'이미 출석');
  await page.fill('#qr-date','2026-09-06');
  await scan(card,'이미 출석');
  await page.fill('#qr-date','2026-08-30');
  await scan(card,'추가');
  await page.evaluate(()=>{window.__db.state.records.manual={date:'2026-08-30',name:'가학생',activity:'주일예배 출석',pts:100,createdAt:1};window.__db.emit();});
  await page.click('#qr-all');
  await page.click('#qr-batch-save');
  await page.locator('#qr-batch-status').filter({hasText:'건너뜀'}).waitFor();
  await page.click('#qr-batch-close');
  assert.equal(Object.values(await state('records')).filter(r=>r.date==='2026-08-30').length,1);
  await page.fill('#qr-date','2026-08-23');
  await scan(card,'추가');
  assert.match(await page.innerText('#qr-queue'),/10:00:00/);
  assert.match(await page.innerText('#qr-queue'),/일반 100P/);
  await page.getByText('제외',{exact:true}).click();
  assert.equal(Object.keys(await state('attendanceQueue')).length,0);
  await page.fill('#qr-date','2026-08-24');
  await scan(card,'출석할 주일');
  assert.equal(Object.keys(await state('attendanceQueue')).length,0);
  await page.fill('#qr-date','2026-08-23');
  await scan(card,'추가');
  await page.click('#qr-queue article .btn-primary');
  assert.equal(Object.values(await state('records')).filter(r=>r.date==='2026-08-23'&&!r.earlybird&&r.pts===100).length,1);
  await page.click('#qr-close');
  await page.evaluate(()=>{delete window.__db.state.staff['test-teacher'].teacher});
  await role('teacher');
  assert.equal(await page.locator('.roll-row').count(),2);
  assert.equal(await page.locator('.roll-row button').count(),0);
  await page.click('.roll-row span.absent');
  assert.equal(await page.isVisible('#qr-quick'),false);
  await page.click('#qr-open');
  assert.equal(await page.isDisabled('#qr-all'),true);
  await page.click('#qr-close');
  await page.evaluate(()=>{window.__db.state.staff['test-teacher'].teacher='박태원T'}); await role('teacher');
});

test('교사 본인 작성 기록만 변경, 관리자 연도별 활동 이력',async()=>{
  assert.equal(await page.isVisible('#year-open'),false);
  await tab('record');
  const mine=page.locator('#record-tbody tr').filter({hasText:'09-13'});
  assert.match(await mine.innerText(),/작성 · 교사/);
  await page.locator('#record-tbody tr').filter({hasText:'09-06'}).first().click();
  assert.equal(await page.locator('#record-detail .record-actions button').count(),0);
  await page.click('.record-close');
  await mine.locator('.record-open').click();
  assert.match(await page.innerText('#record-detail'),/09:59:59/);
  await page.click('#record-detail .btn-primary');
  await page.fill('#change-date','2026-09-06');
  await page.click('#record-changes [type=submit]');
  assert.match(await page.innerText('#change-status'),/이미/);
  await page.fill('#change-date','2026-09-13');
  await page.selectOption('#change-early','normal');
  await page.click('#record-changes [type=submit]');
  assert.match(await mine.innerText(),/100P/);
  await mine.click();
  await page.click('#record-detail .record-delete');
  await page.waitForSelector('#record-detail',{state:'hidden'});
  assert.equal(await mine.count(),0);
  await role('admin');
  await page.click('#year-open');
  await page.waitForSelector('#year-log article');
  assert.match(await page.innerText('#year-log'),/교사 · 수정/);
  assert.match(await page.innerText('#year-log'),/교사 · 삭제/);
  await page.selectOption('#year-select','2025');
  assert.match(await page.innerText('#year-stats'),/300P/);
  await page.click('#year-close');
});

test('운영 설정과 교사 배점, 교직원 전용 정산 및 과거 점수 유지',async()=>{
  await role('admin');
  const previous=await state('records');
  await page.click('#settings-open');
  await page.fill('#settings-cutoff','09:45');
  await page.fill('#settings-points input[name="수련회 참여"]','550');
  await page.fill('#settings-points input[name="얼리버드"]','190');
  assert.equal(await page.locator('#settings-ranking').count(),0);
  await page.click('#settings-save');
  await page.getByText('저장했습니다. 기존 기록의 점수는 유지됩니다.').waitFor();
  await page.click('#settings-close');
  assert.deepEqual(await state('records'),previous);
  await role('teacher');
  assert.equal(await page.isVisible('#settings-open'),false);
  assert.equal(await page.isVisible('.home-action[data-tab=ranking]'),true);
  assert.equal(await page.isVisible('.home-action[data-tab=summary]'),true);
  await page.click('#qr-open');
  assert.match(await page.innerText('#qr-policy'),/09:45.*190P/);
  await page.click('#qr-close');
  await tab('record');
  await fill({'in-date':'2026-09-12','in-activity':'수련회 참여'});
  await page.evaluate(()=>{window.records.onActivityChange();window.records.toggleAll(true)});
  await page.evaluate(()=>window.records.add());
  const added=Object.values(await state('records')).filter(r=>r.activity==='수련회 참여');
  assert.equal(added.length,2);
  assert.ok(added.every(r=>r.pts===550));
  assert.deepEqual(await state('boards'),{});
  await page.evaluate(()=>window.__db.replace('system',{settings:{...window.__db.state.system.settings,revision:2,ranking:false,summary:true}}));
  await tab('home');
  assert.equal(await page.isVisible('.home-action[data-tab=ranking]'),true);
  assert.equal(await page.isVisible('.home-action[data-tab=summary]'),true);
});

test('홈 이름으로 수동 출석, QR 승인, 동시 스캔 및 실패 재시도',async()=>{
  await role('admin');
  await page.evaluate(()=>{
    const db=window.__db;
    db.state.staff['test-teacher'].teacher='박태원T';
    db.replace('records',{old:db.state.records.old});
    db.replace('attendanceQueue',{});
  });
  await role('teacher');
  const red=page.locator('.roll-row button.absent').first();
  const buttons=page.locator('#qr-quick-actions button');
  await red.click();
  await page.click('#qr-quick-close');
  await red.click();
  await page.evaluate(()=>window.__failNextWrite=true);
  await buttons.last().click();
  await page.waitForFunction(()=>!document.querySelector('#qr-quick-close').disabled);
  assert.equal(await red.count(),1);
  await buttons.last().click();
  await page.waitForSelector('.roll-row .present');
  const record=async()=>Object.values(await state('records')).filter(r=>r.date==='2026-09-13');
  assert.equal((await record()).length,1);
  assert.equal((await record())[0].pts,100);
  assert.equal((await record())[0].authorUid,'test-teacher');
  const reset=()=>page.evaluate(()=>window.__db.replace('records',{old:window.__db.state.records.old}));
  await reset();
  await red.click();
  await buttons.first().click();
  await page.waitForSelector('.roll-row .present');
  assert.equal((await record())[0].pts,190);
  await reset();
  await red.click();
  await page.evaluate(()=>{
    const name='가학생',date='2026-09-13';
    const key='activity-'+encodeURIComponent(JSON.stringify([name,date,'주일예배 출석','']));
    window.__db.replace('attendanceQueue',{[key]:{name,date,token:null,qrVersion:window.__db.state.students[name].qrVersion,scanId:'test',localTime:'09:55:00',cutoff:'09:45'}});
  });
  await buttons.first().click();
  await page.locator('#qr-quick-status').filter({hasText:'QR이 접수'}).waitFor();
  assert.equal((await record()).length,0);
  await page.click('#qr-quick-close');
  await page.click('.roll-row button.pending');
  assert.match(await buttons.first().innerText(),/일반 출석/);
  await buttons.last().click();
  await page.waitForSelector('.roll-row .present');
  assert.equal((await record())[0].scanTime,'09:55:00');
  assert.equal((await record())[0].pts,190);
  await page.click('.my-class button.present');
  await buttons.first().click();
  await page.waitForSelector('#qr-quick',{state:'hidden'});
  assert.equal((await record()).length,1);
  assert.equal((await record())[0].pts,100);
  assert.equal((await record())[0].scanTime,'09:55:00');
  await page.click('#roll-prev');
  assert.equal(await page.inputValue('#roll-date'),'2026-09-06');
  await page.waitForSelector('#roll-body[aria-busy=false]');
  assert.equal(await page.innerText('#sunday-count'),'0명');
  await page.click('#qr-open');
  assert.equal(await page.inputValue('#qr-date'),'2026-09-06');
  await page.click('#qr-close');
  await page.click('.roll-today');
  assert.equal(await page.innerText('#sunday-count'),'1명');
  assert.deepEqual(await state('attendanceQueue'),{});
});

test('홈 일괄처리 · 유형 수정, 보류, 추가 접수, 여러 명 승인',async()=>{
  const before=await state('records'), students=await state('students'), viewport=page.viewportSize();
  await role('admin');
  try {
    await page.setViewportSize({width:320,height:568});
    await page.evaluate(()=>{
      const db=window.__db,date='2026-09-13',queue={};
      db.replace('records',{});
      for (const [i,name] of ['가학생','나학생','다학생'].entries()) {
        db.state.students[name]={...db.state.students['가학생'],name,qrVersion:'test'};
        const key='activity-'+encodeURIComponent(JSON.stringify([name,date,'주일예배 출석','']));
        queue[key]={name,date,token:null,qrVersion:'test',scanId:name,localTime:i?'10:01:00':'09:40:00',cutoff:'09:45'};
      }
      db.replace('attendanceQueue',queue);
    });
    await page.click('.roll-batch');
    const first=page.getByLabel('가학생 출석 유형'),second=page.getByLabel('나학생 출석 유형');
    assert.equal(await first.inputValue(),'early');
    assert.equal(await second.inputValue(),'regular');
    await first.selectOption('regular');
    await page.click('#qr-batch-close');
    assert.equal(Object.keys(await state('records')).length,0);
    await page.click('.roll-batch');
    assert.equal(await first.inputValue(),'early');
    await second.selectOption('early');
    await page.getByLabel('다학생 출석 유형').selectOption('hold');
    assert.equal(await page.innerText('#qr-batch-save'),'2명 승인');
    assert.ok(await page.locator('#qr-batch').evaluate(e=>e.scrollWidth<=e.clientWidth && e.scrollHeight<=e.clientHeight+1));
    await page.evaluate(()=>{
      const db=window.__db;
      db.state.students['라학생']={...db.state.students['가학생'],name:'라학생'};
      db.state.attendanceQueue.late={...Object.values(db.state.attendanceQueue)[0],name:'라학생',scanId:'late'};
      db.emit();
    });
    assert.equal(await page.locator('#qr-batch-list select').count(),3);
    await page.click('#qr-batch-save');
    await page.locator('#qr-batch-status').filter({hasText:'2명 승인 완료'}).waitFor();
    const rows=Object.values(await state('records'));
    assert.equal(rows.length,2);
    assert.ok(rows.every(r=>r.earlybird && r.pts===190));
    assert.equal(rows.find(r=>r.name==='나학생').scanTime,'10:01:00');
    assert.deepEqual(Object.values(await state('attendanceQueue')).map(r=>r.name).sort(),['다학생','라학생']);
  } finally {
    await page.evaluate(({students,before})=>{
      document.querySelector('#qr-batch').close();
      window.__db.replace('attendanceQueue',{});
      window.__db.replace('students',students);
      window.__db.replace('records',before);
    },{students,before});
    await page.setViewportSize(viewport);
    await role('teacher');
  }
});

test('태블릿 잠금, QR 연속 인식, 새로고침 유지와 교사 재인증',async()=>{
  await page.setViewportSize({width:820,height:1180});
  await page.evaluate(async()=>{
    const {default:generate}=await import('/scripts/qr-generator.js');
    const canvas=document.createElement('canvas');
    const ctx=canvas.getContext('2d');
    canvas.width=canvas.height=500;
    let cameraTrack;
    window.displayCard=token=>{
      const qr=generate(0,'M');
      qr.addData('skyhope:1:'+token);qr.make();
      const size=qr.getModuleCount();
      ctx.fillStyle='white';ctx.fillRect(0,0,500,500);
      ctx.fillStyle='black';
      for(let i=0;i<size;i++)for(let j=0;j<size;j++)
        if(qr.isDark(i,j))ctx.fillRect(250-size*5+j*10,250-size*5+i*10,10,10);
      // Unlike a physical camera, a static canvas may emit no more frames after a fast card change.
      cameraTrack?.requestFrame();
    };
    navigator.mediaDevices.getUserMedia=async()=>{
      const stream=canvas.captureStream(10);
      cameraTrack=stream.getVideoTracks()[0];
      window.displayCard('a'.repeat(32));
      return stream;
    };
    window.__db.replace('records',{});
    window.__db.replace('students',{'가학생':{name:'가학생',qrToken:null,qrVersion:'a'},'나학생':{name:'나학생',qrToken:null,qrVersion:'b'}}); window.__db.replace('qrSecrets',{'가학생':{token:'a'.repeat(32),version:'a'},'나학생':{token:'b'.repeat(32),version:'b'}});
  });
  await page.click('#qr-open');
  await page.evaluate(()=>localStorage.removeItem("skyhope-speed-v1"));
  await page.click('#station-start');
  await page.locator('#station-result').filter({hasText:'가학생'}).waitFor();
  assert.equal(await page.getAttribute('#station','data-scan'),'received');
  assert.equal(await page.isVisible('.scan-check'),true);
  if(process.env.SCAN_PREVIEW) await page.screenshot({path:'tests/.runtime/scan-result.png'});
  assert.equal(await page.isVisible('main'),false);
  assert.equal(await page.isVisible('#qr-desk'),false);
  await page.keyboard.press('Escape');
  await page.waitForSelector('#station-result.compact');
  assert.equal(await page.isVisible('#station-result strong'),true);
  await page.waitForSelector('#station-result',{state:'hidden'});
  assert.equal(await page.getAttribute('#station','data-scan'),null);
  await page.waitForTimeout(500);
  assert.equal(await page.isVisible('#station-result'),false);
  await page.evaluate(()=>window.displayCard('b'.repeat(32)));
  await page.locator('#station-result').filter({hasText:'나학생'}).waitFor();
  assert.equal(Object.keys(await state('attendanceQueue')).length,2);
  assert.equal(Object.keys(await state('records')).length,0);
  await page.setViewportSize({width:1180,height:820});
  const started=Date.now();
  await page.evaluate(()=>window.displayCard('a'.repeat(32)));
  await page.waitForFunction(()=>document.querySelector('#station').dataset.scan==='duplicate',null,{polling:20});
  assert.equal(await page.isVisible('#station-result .scan-clock'),true);
  const elapsed=Date.now()-started;
  console.log('QR next card (ms)',elapsed);
  assert(elapsed<1500);
  assert.equal(await page.isVisible('.scan-check'),false);
  await page.evaluate(()=>window.displayCard('d'.repeat(32)));
  await page.waitForSelector('#station[data-scan=error]');
  assert.equal(await page.isVisible('#station-result'),false);
  const scans=await page.evaluate(()=>JSON.parse(localStorage.getItem('skyhope-speed-v1')).scan);
  assert.deepEqual(scans.map(row=>row[2]),[0,0,0,1]);
  assert.equal(Object.keys(await state('attendanceQueue')).length,2);
  await page.reload();
  await page.waitForSelector('#station');
  assert.equal(await page.isVisible('main'),false);
  await page.click('#station-exit');
  await page.fill('#station-form input','wrong');
  await page.click('#station-form [type=submit]');
  await page.locator('#station-form p').filter({hasText:'못했어요'}).waitFor();
  assert.equal(await page.isVisible('main'),false);
  await page.fill('#station-form input','student-test');
  await page.click('#station-form [type=submit]');
  await page.waitForSelector('main');
  assert.equal(await page.isVisible('#station'),false);
});

test('관리자 재인증 후 임시 비밀번호 발급, 닫기와 변경 전용 로그인',async()=>{
  await page.setViewportSize({width:360,height:780});
  await role('admin');
  await page.evaluate(()=>window.__db.replace('accounts',{testing:{name:'가학생',status:'approved'}}));
  await page.click('#quick-accounts');
  await page.locator('#account-list .account-name').first().click();
  await page.click('#account-list button:text("비밀번호 초기화")');
  await page.fill('#issue-password form input','wrong');
  await page.click('#issue-password [type=submit]');
  await page.waitForSelector('#issue-password [role=status]:not(:empty)');
  assert.equal(await page.isVisible('#issue-password input[readonly]'),false);
  await page.fill('#issue-password form input','student-test');
  await page.click('#issue-password [type=submit]');
  await page.waitForSelector('#issue-password input[readonly]');
  assert.match(await page.inputValue('#issue-password input[readonly]'),/^SH-.{24}$/);
  assert.match(await page.innerText('#issue-expiry'),/한국 시간/);
  await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async v=>{window.__copy=v}}}));
  await page.click('#copy-password');
  assert.equal(await page.evaluate(()=>window.__copy),await page.inputValue('#issue-password input[readonly]'));
  await page.click('#issue-password .recovery-close');
  await page.waitForFunction(()=>!document.querySelector('#issue-password input[readonly]').value);
  await role('readonly');
  await page.fill('#account-id','teststudent');
  await page.fill('#admin-pw-input',' SH-'+'x'.repeat(24)+' ');
  await page.click('#login-submit');
  const numeric=page.locator('#redeem-password input').first();
  await numeric.fill('01Ab345');
  assert.equal(await numeric.inputValue(),'01345');
  assert.equal(await numeric.evaluate(el=>el.validity.patternMismatch),true);
  await numeric.fill('026713');
  await page.locator('#redeem-password input').last().fill('623471');
  await page.click('#redeem-password [type=submit]');
  await page.locator('#redeem-password [role=status]').filter({hasText:'똑같이'}).waitFor();
  await page.locator('#redeem-password input').last().fill('026713');
  await page.click('#redeem-password [type=submit]');
  await page.locator('#entry-error').filter({hasText:'새 비밀번호로'}).waitFor();
  assert.equal(await page.isVisible('main'),false);
  assert.equal(await page.inputValue('#admin-pw-input'),'');
});

test('학년도 전환 미리보기, 취소, 명단 변경, 졸업과 재승인 차단',async()=>{
  await role('admin');
  await page.evaluate(()=>{
    window.__db.replace('students',{가람:{name:'가람',grade:'1학년'},나래:{name:'나래',grade:'2학년'},다온:{name:'다온',grade:'3학년'},라온:{name:'라온'}});
    window.__db.replace('attendanceQueue',{});
  });
  const before=await writes(),records=await state('records');
  await page.click('#year-open');
  await page.click('#year-preview summary');
  await page.locator('#year-count').filter({hasText:'확인 필요'}).waitFor();
  assert.ok(await page.isDisabled('#year-review'));
  await page.evaluate(()=>{delete window.__db.state.students.라온;window.__db.emit()});
  await page.click('#year-review');
  await page.fill('#year-code','2026');
  assert.ok(await page.isDisabled('#year-approve'));
  await page.click('#year-cancel');
  await page.click('#year-review');
  await page.fill('#year-code','2027');
  await page.evaluate(()=>{window.__db.state.students.나래.teacher='김담임';window.__db.emit()});
  assert.ok(await page.isHidden('#year-confirm'));
  assert.equal(await writes(),before);
  assert.equal((await state('students')).다온.grade,'3학년');
  await page.click('#year-review');
  await page.fill('#year-code','2027');
  await page.click('#year-approve');
  await page.locator('#year-status').filter({hasText:'전환 완료'}).waitFor();
  assert.deepEqual(await state('students'),{가람:{name:'가람',grade:'2학년',qrToken:null},나래:{name:'나래',grade:'3학년',teacher:'김담임',qrToken:null}});
  assert.deepEqual(await state('records'),records);
  assert.ok(await page.isDisabled('#year-review'));
  await page.click('#year-close');
});

test('모바일 계정 목록 분리 및 교직원 구분, 상세 접기',async()=>{
  await role('admin');
  await page.evaluate(()=>{
    window.__db.replace('staff',{'test-admin':{role:'admin'},helper:{name:'김보조',role:'teacher',teacher:'나래반'},lead:{name:'이담임',role:'teacher',teacher:'나래반'},minister:{name:'강교역',role:'manager'},general:{name:'문교사',role:'teacher'}});
    window.__db.replace('accounts',Object.fromEntries(['helper','lead','minister','general'].map(id=>[id,{status:'staff',name:window.__db.state.staff[id].name,login:id,inviteExpiresAt:id==='lead'?Date.now()-1000:id==='helper'?Date.now()+86400000*9+3600000:undefined,duty:id==='helper'?'assistant':'lead',invited:id!=='general'}])));
  });
  await page.click('#quick-accounts');
  await page.click('#show-staff');
  const list=page.locator('#teacher-list');
  assert.deepEqual(await list.locator('.account-kind').allTextContents(),['교역자','보조교사','일반교사','담임교사']);
  assert.equal(await list.locator('.make-invite:visible').count(),3);
  assert.equal(await list.locator('[data-state=active]').count(),1);
  assert.equal(await list.locator('[data-state=expired]').count(),1);
  assert.equal(await list.locator('[data-state=none]').count(),1);
  await page.selectOption('#invite-filter','active');
  assert.equal(await list.locator('[data-uid]:visible').count(),1);
  assert.match(await list.locator('[data-uid]:visible').innerText(),/일 남음/);
  await page.selectOption('#invite-filter','');
  await page.click('#invite-open');
  await page.waitForSelector('#invite[open]');
  assert.equal(await page.inputValue('#invite-role'),'teacher');
  await page.selectOption('#invite-duty','assistant');
  assert.equal(await page.isVisible('#invite-class'),true);
  assert.equal(await page.locator('#invite-class').evaluate(x=>x.required),true);
  await page.click('#invite .recovery-close');
  for(const width of [320,390,768]){
    await page.setViewportSize({width,height:844});
    assert.ok(await list.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    if(process.env.ACCOUNT_PREVIEW) await page.locator('#accounts').screenshot({path:path.join(__dirname,'.runtime','accounts-'+width+'.png')});
    await list.locator('[data-uid=helper] .account-name').click();
    assert.equal(await list.locator('.account-options:visible').count(),1);
    assert.ok(await list.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await list.locator('[data-uid=helper] .account-name').click();
  }
  await page.setViewportSize({width:390,height:844});
  await page.click('#show-students');
});
test('주일 요약 표시, 최고관리자 초대 링크와 첫 비밀번호',async()=>{
  await role('admin');
  await page.evaluate(()=>window.__db.replace('sundayReports',{'2026-09-13':{count:1,total:2,early:1,regular:0,absent:[{teacher:'담임',name:'나래'}],visitors:1,joined:0}}));
  await page.click('#sun-open');
  await page.locator('#sun-result').filter({hasText:'담임 · 나래'}).waitFor();
  await page.click('#sun-close');
  await page.click('#quick-accounts');
  await page.evaluate(()=>{
    Object.defineProperty(navigator,'share',{configurable:true,value:async data=>{window.sharedInvite=data}});
    window.__db.replace('accounts',{waiting:{name:'초대학생',login:'s2701',status:'approved',invited:true}});
  });
  await page.selectOption('#invite-filter','missing');
  await page.locator('#unlinked-list .make-invite').first().click();
  await page.waitForSelector('#invite[open]');
  assert.ok(await page.inputValue('#invite-student'));
  await page.click('#invite .recovery-close');
  await page.selectOption('#invite-filter','');
  await page.fill('#account-search','s2701');
  assert.equal(await page.isVisible('#teacher-list'),false);
  assert.equal(await page.isVisible('#account-list .account-options'),false);
  await page.click('#show-staff');
  assert.equal(await page.isVisible('#account-list'),false);
  assert.equal(await page.inputValue('#account-search'),'');
  await page.click('#show-students');
  await page.click('#account-list .make-invite');
  assert.equal(await page.locator('#invite input[type=password]').count(),0);
  await page.click('#invite [type=submit]');
  await page.click('#invite-share');
  assert.match(await page.evaluate(()=>window.sharedInvite.text),/한국 시간/);
  assert.match(await page.evaluate(()=>window.sharedInvite.url),/#invite=s2701\./);
  await page.click('#invite .recovery-close');
  await page.waitForFunction(()=>!document.querySelector('#invite-url').value);
  await page.fill('#account-search','');
  await page.evaluate(()=>{delete navigator.share});
  await page.click('#invite-open');
  await page.selectOption('#invite-student','가람');
  await page.fill('#invite-login','newstudent');
  assert.equal(await page.locator('#invite input[type=password]').count(),0);
  await page.click('#invite [type=submit]');
  await page.waitForSelector('#invite-url');
  const link=await page.inputValue('#invite-url');
  assert.ok(link.includes('#invite=newstudent.'));
  await page.click('#invite .recovery-close');
  await role('readonly');
  await page.goto(base+'/test.html');
  await page.goto(base+'/index.html'+new URL(link).hash);
  await page.waitForSelector('#redeem-password[open]');
  assert.equal(new URL(page.url()).hash,'');
  assert.equal(await page.inputValue('#account-id'),'newstudent');
  await page.locator('#redeem-password input').first().fill('026713');
  await page.locator('#redeem-password input').last().fill('026713');
  await page.click('#redeem-password [type=submit]');
  await page.waitForSelector('#redeem-password',{state:'hidden'});
  assert.equal(await page.isVisible('main'),false);
});
test('모바일 날짜와 기간 입력 폭 및 학생·교직원 이름 정렬',async()=>{
  await role('admin');
  await page.evaluate(()=>{
    window.__db.replace('accounts',{pupil:{status:'approved',name:'가학생',login:'student1',invited:true}});
    window.__db.replace('staff',{'test-admin':{role:'admin'},teacher:{name:'가교사',role:'teacher',teacher:'가반'}});
  });
  for(const width of [320,375,393,430,768]){
    await page.setViewportSize({width,height:852});
    for(const [section,id] of [['newcomer','nc-week1'],['record','in-date'],['record','rec-filter-month'],['notice','newcomer-date'],['summary','sel-month'],['ranking','rank-month']]){
      await tab(section);
      if(section==='notice')await page.evaluate(()=>window.notice.switchInputTab('newface'));
      const valid=await page.locator('#'+id).evaluate(input=>{
        const original=input.value;
        const parent=input.parentElement.getBoundingClientRect();
        const fits=['',input.type==='month'?'2026-12':'2026-12-27'].every(value=>{
          input.value=value;
          const rect=input.getBoundingClientRect();
          return rect.width>0 && rect.left>=parent.left-1 && rect.right<=parent.right+1 &&
            rect.right<=innerWidth && (input.id==='rank-month'||Math.abs(rect.width-parent.width)<=1);
        });
        input.value=original;
        return fits;
      });
      assert.ok(valid,width+'px '+id);
    }
    await tab('students');
    await page.evaluate(()=>document.querySelector('#accounts').open=true);
    const positions=[];
    for(const [toggle,list] of [['students','account-list'],['staff','teacher-list']]){
      await page.click('#show-'+toggle);
      const row=page.locator('#'+list+' .account-name').first();
      positions.push(await row.evaluate(button=>{
        const range=document.createRange();
        range.selectNodeContents(button.firstChild);
        return range.getBoundingClientRect().left-button.parentElement.getBoundingClientRect().left;
      }));
    }
    assert.ok(positions[0]<=6 && Math.abs(positions[0]-positions[1])<=1,width+'px '+positions);
  }
});
(async()=>{
 const server=http.createServer((req,res)=>{const file=path.join(root,decodeURIComponent(new URL(req.url,'http://localhost').pathname));if(!file.startsWith(root+path.sep)){res.writeHead(403).end();return}try{res.setHeader('Content-Type',file.endsWith('.js')?'application/javascript':file.endsWith('.css')?'text/css':'text/html');let body=fs.readFileSync(file);res.end(body)}catch{res.writeHead(404).end()}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+server.address().port;
 let browser;let failed=0;const errors=[];
 try {
  const mobileWebkit=process.env.TEST_BROWSER_CHANNEL==='webkit';
  browser=mobileWebkit?await playwright.webkit.launch():await playwright.chromium.launch({headless:true,channel:process.env.TEST_BROWSER_CHANNEL||'msedge'});
  const context=await browser.newContext({timezoneId:'Asia/Seoul',isMobile:mobileWebkit,hasTouch:mobileWebkit});
  context.setDefaultTimeout(5000);
  await context.route('**/firebase-functions.js',route=>route.fulfill({contentType:'application/javascript',body:fs.readFileSync(path.join(__dirname,'functions-mock.js'),'utf8')}));
  await context.route('**/*',async route=>{const url=route.request().url();if(url.startsWith(base))return route.continue();if(url.includes("firebase-functions.js"))return route.fallback();if(url.includes('firebase-firestore.js'))return route.fulfill({contentType:'application/javascript',body:fs.readFileSync(path.join(__dirname,'firestore-mock.js'),'utf8')});if(url.includes('firebase-auth.js'))return route.fulfill({contentType:'application/javascript',body:fs.readFileSync(path.join(__dirname,'auth-mock.js'),'utf8')});if(url.includes('firebase-app.js'))return route.fulfill({contentType:'application/javascript',body:'export const initializeApp=()=>({});'});return route.abort()});
  await context.addInitScript(s=>{window.__seed=JSON.parse(sessionStorage.getItem('mock-data'))||s;window.__writeCount=Number(sessionStorage.getItem('mock-writes'))},seed);
  page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
  await page.clock.install({time:new Date('2026-09-14T03:00:00Z')});
  await page.goto(base+'/index.html');await page.waitForFunction(()=>window.__db&&window.__testAuth);await page.waitForTimeout(1400);
  if(process.env.ROLE_LAYOUT) cases.splice(0,cases.length,{name:'모바일 권한별 화면',fn:()=>require('./mobile-roles.cjs')(page,base,seed)});
  else if(process.env.DATE_LAYOUT_ONLY) cases.splice(0,cases.length-1);
  for(const c of cases){try{await c.fn();console.log('PASS '+c.name)}catch(e){failed++;console.log('FAIL '+c.name+'\n  '+e.message)}finally{await page.evaluate(()=>document.querySelectorAll('#stamp-modal,#grad-modal,#edit-modal,#profile-modal,#login-modal,#att-modal').forEach(e=>e.classList.remove('show')))}}
  if(errors.length){failed++;console.log('PAGE ERRORS '+JSON.stringify(errors))}
  if(process.env.TEST_ARTIFACT_DIR){fs.mkdirSync(process.env.TEST_ARTIFACT_DIR,{recursive:true});const p=await context.newPage();await p.clock.install({time:new Date('2026-09-14T03:00:00Z')});await p.goto(base+'/index.html');await p.waitForTimeout(1500);await p.setViewportSize({width:390,height:850});for(const t of ['newcomer','attend']){await p.evaluate(t=>window.app.showTab(t),t);await p.screenshot({path:path.join(process.env.TEST_ARTIFACT_DIR,t+'-verified.png'),fullPage:true})}await p.close()}
  console.log(JSON.stringify({cases:cases.length,passed:cases.length-failed,failed,pageErrors:errors.length}));
 } finally {await browser?.close();await new Promise(r=>server.close(r));}
 process.exitCode=failed?1:0;
})().catch(e=>{console.error(e);process.exitCode=1});
