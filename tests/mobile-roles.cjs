// Runs against the browser suite's offline Firebase fixtures.
const assert=require('node:assert/strict');
const path=require('node:path');
module.exports=async(page,base,seed)=>{
  const failures=new Set();
  let count=0;
  const sizes=[[320,568],[375,667],[393,852],[430,932]];
  for(const role of ['student','teacher','manager','admin']){
    const data=structuredClone(seed);
    data.staff['test-teacher']={role,teacher:role==='teacher'?'박태원T':'',name:'김선생'};
    data.staff['test-admin'].name='최고관리자';
    data.students.가학생.accountUid='test-student';
    data.accounts={'test-student':{name:'가학생',status:'approved',login:'student1',qrToken:'a'.repeat(32)}};
    for(const [i,name] of ['다학생','라학생','마학생','바학생','사학생','아학생','자학생','차학생'].entries()){
      data.students[name]={name,teacher:i<5?'박태원T':'김하늘T',grade:'2학년',gender:'여'};
      data.records['r'+i]={name,activity:'주일예배 찬양팀 섬김',date:'2026-09-13',pts:50,createdAt:i+10,authorName:'김선생'};
    }
    await page.evaluate(data=>{localStorage.clear();sessionStorage.clear();sessionStorage.setItem('mock-data',JSON.stringify(data))},data);
    await page.goto(base+'/index.html');
    const [login,pw]=role==='student'?['student1','student-test']:role==='admin'?['sky@skyhope.example','sky-test-fixture']:['tc@skyhope.example','tc-test-fixture'];
    await page.setViewportSize({width:393,height:852});
    await page.fill('#account-id',login);
    await page.fill('#admin-pw-input',pw);
    await page.click('#login-submit');
    await page.waitForSelector(role==='student'?'#my-list > div':'#staff-name');
    if(role!=='student')assert.equal(await page.evaluate(()=>window.authState.isManager),role==='manager');
    const refresh=page.locator('.refresh-icon:visible');
    for(const [width,height] of sizes){
      await page.setViewportSize({width,height});
      const icon=await refresh.boundingBox(),brand=await page.locator('.brand:visible').boundingBox();
      const logout=await page.locator('.logout:visible').boundingBox();
      assert(icon.width>=44 && icon.height>=44 && brand.x+brand.width<=icon.x && icon.x+icon.width<=logout.x && logout.x+logout.width<=width);
    }
    await page.evaluate(()=>{window.confirm=()=>false;});
    await Promise.all([page.waitForEvent('load'),refresh.click()]);
    await page.waitForSelector(role==='student'?'#my-list > div':'#staff-name');
    async function check(name,selector){
      const root=page.locator(selector).first();
      await root.waitFor({state:'visible'});
      for(const [width,height] of sizes){
        await page.setViewportSize({width,height});
        const issues=await root.evaluate(node=>{
          const problems=[];
          const nav=document.querySelector('.bottom-nav');
          if(node.matches('dialog')){
            const rect=node.getBoundingClientRect();
            if(rect.top<0||rect.bottom>innerHeight+1)problems.push('dialog height');
          }else if(nav?.getClientRects().length){
            const end=node.getBoundingClientRect().bottom+scrollY;
            const maxScroll=document.scrollingElement.scrollHeight-innerHeight;
            if(end-maxScroll>nav.getBoundingClientRect().top+1)problems.push('covered by navigation');
          }
          const points=node.querySelectorAll('#settings-points input');
          for(let i=1;i<points.length;i+=2){
            if(points[i].offsetTop!==points[i-1].offsetTop)problems.push('unaligned scores');
          }
          if(document.documentElement.scrollWidth>innerWidth+1)problems.push('page');
          for(const el of [node,...node.querySelectorAll('button,select,input,.card,.form-group,.filter-group,summary,h2,h3,.sky-card,.roll-row,.menu-list,.identity,.month-bar,.student-chip,.qr-line')]){
            const r=el.getBoundingClientRect();
            if(!r.width||!r.height||!el.getClientRects().length)continue;
            const key=el.id||el.className||el.tagName;
            if(r.left< -1||r.right>innerWidth+1)problems.push(key+' outside');
            if(el.clientWidth && el.scrollWidth>el.clientWidth+2 && !el.matches('input,select'))problems.push(key+' overflow '+(el.scrollWidth-el.clientWidth));
          }
          return [...new Set(problems)];
        });
        if(issues.length)failures.add([role,name,width,issues.join(',')].join(' '));
        count++;
        if(process.env.ROLE_PREVIEW && (width===393||width===320) && (role==='admin'||role==='student'||name==='home'||name==='notice')){
          await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));
          await page.screenshot({path:path.join(__dirname,'.runtime',role+'-'+name+'-'+width+'.png')});
        }
      }
    }
    async function modal(name,button,selector){
      await page.locator(button).first().click();
      await check(name,selector+'[open]');
      await page.locator(selector).evaluate(el=>el.close());
    }
    await modal('speed','.speed-open:visible','#speed-panel');
    if(role==='student'){
      await page.click('#my-class summary');
      await check('personal','#personal');
      await modal('pass','#qr-mine','#qr-pass');
      await modal('password','#personal .change-password','#password-dialog');
    }else{
      await check('home','#tab-home');
      await modal('qr','#qr-open','#qr-desk');
      await modal('sunday','#sun-open','#sun-dialog');
      if(role==='admin'){
        await modal('settings','#settings-open','#settings-panel');
        await modal('year','#year-open','#year-desk');
      }
      for(const name of ['record','attend','students','notice','newcomer','summary','ranking']){
        await page.evaluate(name=>window.app.showTab(name),name);
        await check(name,'#tab-'+name);
        if(name==='students'){
          await modal('profile','#student-list .student-chip','#profile-modal');
          if(role==='admin'){
            await page.click('#accounts summary');
            await check('accounts','#accounts');
            await modal('invite','#invite-open','#invite');
          }
        }
      }
    }
    console.log(role,count,[...failures].filter(x=>x.startsWith(role)).slice(0,16));
  }
  assert.equal(failures.size,0);
};
