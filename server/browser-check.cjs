// Chrome은 임시 서버에만 요청한다. --seoul을 명시할 때만 서버가 서울 시험 DB를 사용한다.
const path=require('node:path');
const runtime=path.join(require('node:os').homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','node');
const {chromium}=require(require.resolve('playwright',{paths:[__dirname,runtime]}));
const {connect,verifyEmpty}=require('./seoul.cjs');
const {trialRun}=require('./trial-run.cjs');
const {fixture}=require('./fixture.cjs');
const {HOST}=require('./app.cjs');
const {randomUUID}=require('node:crypto');
const assert=require('node:assert/strict');
const seoul=process.argv.includes('--seoul');
let phase='PC 시험 서버 준비';
(async()=>{
  if(seoul&&process.argv.some(v=>v==='--pg'||v==='--stage'))throw Error('시험 환경은 한 곳만 선택하세요.');
  const pg=process.argv.includes('--pg')?require('./pg-test.cjs').pgTest():null;
  const password=randomUUID();
  let test,rpc,trial,passed=false;
  try{
    if(pg)pg.exec(require('node:fs').readFileSync(require('node:path').join(__dirname,'free-preview.sql'),'utf8'));
    // 인증서·가상 영수증·Chrome을 먼저 준비한다. 연결과 기존 계정 확인 전에는 DB 사용을 막는다.
    const useDb=seoul||!!pg;
    const guardedCall=(op,args)=>{
      if(!trial)throw Error('아직 시험 DB를 열지 않았습니다.');
      return trial.rpc(op,args);
    };
    test=await fixture(useDb||process.argv.includes('--stage'),useDb?guardedCall:undefined,seoul);
  }catch(e){pg?.close();throw e}
  let browser,interrupted=false;
  const stop=()=>{
    interrupted=true;
    browser?.close().catch(()=>{});
  };
  process.once('SIGINT',stop);
  process.once('SIGTERM',stop);
  try{
    phase='Chrome 시작';
    browser=await chromium.launch({channel:'chrome',handleSIGINT:false,handleSIGTERM:false});
    if(interrupted)throw Error('검사를 중단했습니다.');
    if(seoul||pg){
      phase='PC 시험 서버와 보안 연결';
      assert.equal((await test.request('/account')).status,200);
      if(seoul)console.log('PC 준비 완료 · 임시 인증서, 시험 화면, Chrome 확인');
      phase='서울 시험 서버 인증';
      rpc=seoul?await connect():pg.rpc;
      phase='기존 시험 계정 확인';
      await verifyEmpty(rpc);
      trial=trialRun(rpc);
      if(seoul)console.log('기존 시험 계정 없음 · 자동 검사를 시작합니다.');
    }
    phase='메뉴와 검색·비교';
    const context=await browser.newContext({viewport:{width:390,height:844}});
    const page=await context.newPage();
    const errors=[];
    const wait=async (txt,p=page)=>p.getByText(txt,{exact:false}).first().waitFor();
    page.on('pageerror',e=>errors.push(e.message));
    page.on('dialog',dialog=>dialog.accept());
    page.setDefaultTimeout(18000);
    const base=test.url||'http://'+HOST;
    let loseReceiptReply=false,receiptPosts=0;
    const handleLocal=async route=>{
      const req=route.request(),url=new URL(req.url());
      if(url.origin!==base)return route.abort();
      const headers=await req.allHeaders();
      const response=await test.request(url.pathname,req.method(),req.postDataBuffer(),headers.cookie||'',{
        'x-viewer':headers['x-viewer']||'','x-consent':headers['x-consent']||'','x-hairtruth':headers['x-hairtruth']||'',
        'content-type':headers['content-type']||'',origin:headers.origin||''});
      if(url.pathname==='/api/receipts'&&req.method()==='POST'){
        receiptPosts++;
        // 일회용 로컬 DB에서만 저장 성공 후 응답이 유실된 상황을 만든다.
        if(!seoul&&loseReceiptReply&&response.status===201){
          loseReceiptReply=false;
          return route.abort('connectionreset');
        }
      }
      const out={...response.headers};
      if(out['set-cookie'])out['set-cookie']=out['set-cookie'][0];
      delete out['transfer-encoding'];
      delete out.connection;
      await route.fulfill({status:response.status,headers:out,body:response.bytes});
    };
    await context.route('**/*',handleLocal);
    await page.goto(base+'/');
    await page.click('.toggle');
    await page.locator('#menu a[href="guide.html"]').first().click();
    await page.fill('#find-guide','약값');
    await wait('관련 항목 1개');
    await page.click('#reset-guide');
    await page.click('[href="#gi-stem"]');
    assert.ok(await page.isVisible('#gi-stem'));
    for(const width of [320,390,1440]){
      await page.setViewportSize({width,height:844});
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
    }
    await page.setViewportSize({width:390,height:844});
    await page.goto(base+'/hospitals.html');
    await page.fill('#local-area','신흥로');
    await wait('검색 결과 1곳');
    const firstClinic=page.locator('[data-clinic]:visible').first();
    const name=await firstClinic.locator('h2').innerText();
    for(const action of ['비교 선택','선택 해제','비교 선택']){
      await firstClinic.getByRole('button',{name:name+' '+action,exact:true}).click();
    }
    // 같은 병원 카드에 비교와 찜이 따로 있다. 비교를 눌러도 찜은 바뀌지 않아야 한다.
    assert.equal(await firstClinic.locator('button[data-select]').getAttribute('aria-pressed'),'true');
    assert.equal(await firstClinic.locator('button[data-save]').getAttribute('aria-pressed'),'false');
    await page.fill('#local-area','없는동');
    // 검색에 맞는 곳이 없을 때도 이전에 고른 한 곳은 비교 목록에 남아 있어야 한다.
    await page.locator('[data-no-hits]').waitFor({state:'visible'});
    // 현재 안내 문장 전체와 검색을 다시 시작할 두 경로를 확인한다.
    assert.equal(await page.locator('[data-no-hits] p').innerText(),'조건에 맞는 병원이 없어요. 동네나 병원 이름을 바꿔 보세요.');
    const nationwide=page.locator('[data-no-hits]').getByRole('link',{name:'다른 지역 검색',exact:true});
    assert.equal(await nationwide.getAttribute('href'),'hospitals.html#nationwide');
    assert.match(await page.locator('#matches').innerText(),/검색 결과 0곳 · 비교 1\/2 · 선택 1곳 추가 표시/);
    assert.equal(await page.locator('[data-clinic]:visible h2').innerText(),name);
    // 검색을 초기화해도 미리 비교할 병원은 사라지지 않아야 한다.
    await page.locator('[data-no-hits]').getByRole('button',{name:'전체 병원 보기',exact:true}).click();
    assert.equal(await page.inputValue('#local-area'),'');
    assert.equal(await page.locator('#local-area:focus').count(),1);
    assert.equal(await page.locator('[data-clinic]:visible').count(),6);
    assert.equal(await page.locator('[data-clinic]:has([data-select][aria-pressed="true"]) h2').innerText(),name);
    await page.fill('#local-area','옥암동');
    await page.locator('[data-clinic]:visible button[data-select][aria-pressed=false]').first().click();
    await page.click('[data-pair]');
    await page.waitForSelector('.cost-grid');
    for(const input of await page.locator('[data-cost]').all())await input.fill((await input.getAttribute('data-cost'))==='A'?'1000':'2000');
    await wait('4,000원 더 낮습니다');
    console.log('PASS 모바일 메뉴, 가이드 검색, 병원 검색과 두 곳 비교, 차액');
    phase='가입과 로그인';
    await page.goto(base+'/');

    await page.locator('a[href="/account"]').click();
    const other=await page.context().newPage();
    other.setDefaultTimeout(18000);
    other.on('pageerror',e=>errors.push(e.message));
    const submit=async (name,join=false,pw=password)=>{
      if(join)await page.click('#signup');
      await page.fill('#username',name);
      await page.fill('#password',pw);
      if(join)await page.fill('#confirm',pw);
      await page.click('#submit');
    };
    const upload=async()=>{
      await page.click('#sample');
      await page.waitForSelector('#preview img');
      assert.ok(await page.isDisabled('#send'));
      await page.check('#consent');
      await page.click('#send');
    };
    const signout=async()=>{
      await page.click('#logout');
      await wait('로그아웃했습니다.');
    };
    const verifyCleared=async p=>{
      await p.waitForSelector('#guest');
      assert.equal(await p.locator('article, img[src]').count(),0);
      assert.equal(await p.inputValue('#photo'),'');
      assert.equal(await p.isChecked('#consent'),false);
      assert.equal(await p.isVisible('dialog'),false);
    };
    const removeUser=async (p=page)=>{
      await p.click('#manage');
      await p.click('summary');
      await p.fill('#current',password);
      await p.click('#withdraw button');
      await wait('계정과 접수 내역을 삭제했습니다.',p);
    };
    const view=async p=>{
      await p.getByText('사진 보기').click();
      await p.waitForFunction(()=>document.querySelector('article img')?.naturalWidth>0);
    };
    await page.click('#signup');
    await page.fill('#password','short');
    await wait('15자 이상');
    await page.click('#showPass');
    assert.equal(await page.getAttribute('#password','type'),'text');
    await page.click('#showPass');
    await submit('qa_one',true);
    await wait('가입이 완료');
    await page.reload();
    await wait('qa_one 님');
    await signout();
    await submit('qa_one',true);
    await wait('이미 사용 중');
    await page.click('#login');
    await submit('qa_one',false,randomUUID());
    await wait('맞지 않습니다');
    await submit('qa_one');
    await wait('qa_one 님');
    console.log('PASS 회원가입, 비밀번호 안내와 표시, 자동 로그인, 새로고침, 중복 아이디, 오입력');
    phase='가상 영수증 접수와 계정 전환';
    if(!test.url){
      // 로그인 확인을 잠시 지연시켜 전송 직전에 사진과 동의를 취소하는 동작을 재현한다.
      const resume=Promise.withResolvers();
      await page.route('**/api/me',async route=>{await resume.promise;await route.fallback()});
      try{
        const pending=page.waitForRequest('**/api/me');
        await upload();
        await pending;
        await page.click('#clear');
      }finally{resume.resolve()}
      await page.waitForFunction(()=>document.querySelector('#upload').dataset.busy==='no');
      await page.unroute('**/api/me');
      assert.equal(receiptPosts,0);
      assert.equal(await page.isChecked('#consent'),false);
      console.log('PASS 로그인 확인 도중 선택 취소 시 영수증 전송 차단');
    }
    await upload();
    await wait('검수 미진행');
    await wait('보관 만료까지');
    await view(page);
    await upload();
    await wait('이미 접수한 사진');
    assert.equal(await page.inputValue('#photo'),'');
    assert.equal(await page.isChecked('#consent'),false);
    assert.equal(await page.locator('article').count(),1);
    await other.goto(base+'/account');
    await view(other);
    await other.click('#sample');
    await other.waitForSelector('#preview img');
    await other.check('#consent');
    await signout();
    await verifyCleared(other);
    await submit('qa_two',true);
    await wait('qa_two 님',other);
    await wait('접수한 영수증이 없습니다.',other);
    await wait('접수한 영수증이 없습니다.');
    await signout();
    await submit('qa_one');
    await view(other);
    await view(page);
    console.log('PASS 미리보기, 동의, 중복 접수 초기화, 다른 탭 로그아웃과 계정 전환, 재로그인');
    phase='검수 계정과 화면 크기 확인';
    for(const width of [320,390,1440]){
      await page.setViewportSize({width,height:844});
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
    }
    // 분리된 브라우저 세션에서 검수한다. 운영 계정 및 실영수증은 사용하지 않는다.
    const reviewContext=await browser.newContext({viewport:{width:390,height:844}});
    await reviewContext.route('**/*',handleLocal);
    const staff=await reviewContext.newPage();
    staff.on('pageerror',e=>errors.push(e.message));
    staff.setDefaultTimeout(18000);
    await staff.goto(base+'/account');
    await staff.click('#signup');
    await staff.fill('#username','qa_staff');
    await staff.fill('#password',password);
    await staff.fill('#confirm',password);
    await staff.click('#submit');
    await wait('qa_staff 님',staff);
    assert.ok(await staff.isHidden('#desk'));
    assert.ok(await test.authorize('qa_staff'));
    const feed=await context.newPage();
    feed.setDefaultTimeout(18000);
    feed.on('pageerror',e=>errors.push(e.message));
    const moderate=async approve=>{
      phase='후기 접수와 승인 전 비공개 확인';
      await page.getByText('후기 작성',{exact:true}).click();
      await page.selectOption('article select',{index:1});
      const checks=page.locator('article input[type=checkbox]');
      await checks.first().check();
      await page.getByText('검수 요청',{exact:true}).click();
      await wait('두 동의');
      await checks.last().check();
      await page.getByText('검수 요청',{exact:true}).click();
      await wait('검수 대기');
      await feed.goto(base+'/reviews.html');
      await wait('승인된 시험 후기가 없습니다.',feed);
      phase='검수 사진 열람과 문자 판독';
      await staff.reload();
      await staff.getByText('검수 사진 열기').click();
      await wait('자동 판독 후보',staff);
      const result=await staff.locator('#queue p').last().innerText();
      if(!seoul)console.log('OCR',result);
      if(process.platform==='win32')assert.match(result,/가상 영수증.*10,?000원/);
      assert.ok(await staff.locator('#queue img').evaluate(i=>i.naturalWidth>0));
      phase=approve?'승인과 시험판 표시':'반려와 비공개 확인';
      await staff.check('#queue input');
      if(!approve)await staff.selectOption('#queue select',{index:1});
      await staff.getByText(approve?'시험판 표시 승인':'반려',{exact:true}).click();
      await wait(approve?'표시를 승인했습니다.':'반려했습니다.',staff);
      await page.click('#refreshList');
      await wait(approve?'승인 · 시험판 표시 중':'영수증을 읽기 어려움');
      await feed.reload();
      await wait(approve?'진찰료와 약값을 나눠':'승인된 시험 후기가 없습니다.',feed);
      assert.equal(await feed.locator('#experiences img').count(),0);
      assert.ok(!(await feed.locator('#experiences').innerText()).includes('qa_one'));
    };
    await moderate(true);
    console.log('PASS 별도 검수 계정, 동의, 판독, 승인 전 비공개 및 승인 후 시험판 표시');
    phase='영수증 삭제와 공개 중단';
    const remove=()=>page.getByRole('button',{name:'삭제',exact:true}).click();
    await remove();
    await page.waitForFunction(()=>document.querySelector('dialog img').naturalWidth>0);
    await page.click('#cancel');
    await remove();
    await page.click('#remove');
    await wait('영수증을 삭제했습니다.');
    await wait('접수한 영수증이 없습니다.',other);
    assert.equal(await other.locator('img[src]').count(),0);
    await wait('승인된 시험 후기가 없습니다.',feed);
    const before=receiptPosts;
    loseReceiptReply=!seoul;
    // PC 시험 DB는 요청마다 별도 프로그램으로 실행된다. 저장 대기와 응답 유실 뒤의 화면 반응을 구분한다.
    phase='접수 저장과 응답 유실';
    const started=performance.now();
    const lostReply=!seoul?page.waitForEvent('requestfailed',{
      predicate:req=>req.method()==='POST'&&req.url()===base+'/api/receipts'&&!loseReceiptReply,
      timeout:pg?60000:18000
    }):null;
    // 클릭이 먼저 실패하더라도 대기 작업에서 예외가 따로 발생하지 않게 한다.
    lostReply?.catch(()=>{});
    await upload();
    if(!seoul){
      await lostReply;
      const failedAt=performance.now();
      assert.equal(loseReceiptReply,false);
      console.log('저장 후 응답 차단까지',Math.round(failedAt-started),'ms');
      phase='응답을 못 받은 회원에게 접수 내역 다시 표시';
      await wait('접수 응답을 받지 못했어요.');
      console.log('응답 차단 후 회원 내역 표시까지',Math.round(performance.now()-failedAt),'ms');
      assert.equal(receiptPosts,before+1);
      assert.equal(await page.locator('#list article').count(),1);
      assert.equal(await page.isDisabled('#send'),true);
      assert.equal(await page.isChecked('#consent'),false);
      assert.equal(await page.inputValue('#photo'),'');
      console.log('PASS 저장 후 응답 유실 시 자동 재전송 없이 내역 확인');
    }
    await moderate(false);
    console.log('PASS 삭제 시 공개 중단, 반려 사유 및 비공개');
    if(!seoul){
      // 내역 갱신 실패 시 이전 사진과 상태를 숨긴 뒤 복구된 목록을 다시 표시한다.
      await view(page);
      await page.route('**/api/inbox',route=>route.fulfill({status:503,json:{error:'시험 연결 중단'}}),{times:1});
      await page.click('#refreshList');
      await wait('접수 내역을 불러오지 못했어요.');
      assert.equal(await page.locator('#list article, #list img, #queue img').count(),0);
      await page.click('#refreshList');
      await wait('영수증을 읽기 어려움');
      assert.equal(await page.locator('#message').innerText(),'');
      console.log('PASS 연결 중단 시 이전 사진·상태 숨김과 내역 복구');
    }
    phase='탈퇴와 남은 자료 확인';
    await view(other);
    await other.getByRole('button',{name:'삭제',exact:true}).click();
    await other.waitForSelector('dialog[open] img');
    await removeUser();
    await verifyCleared(other);
    await submit('qa_one');
    await wait('맞지 않습니다');
    await submit('qa_two');
    await wait('qa_two 님');
    await removeUser();
    staff.on('dialog',dialog=>dialog.accept());
    await removeUser(staff);
    await verifyCleared(staff);
    assert.deepEqual((await test.request('/api/experiences')).json,[]);
    if(rpc)await verifyEmpty(rpc);
    assert.deepEqual(errors,[]);
    passed=true;
    phase='임시 환경 정리';
    console.log('PASS 사진 삭제 확인·취소·동기화, 잔여 사진과 탈퇴 창 초기화, 탈퇴 후 로그인 차단');
  }finally{
    try{await browser?.close()}finally{
      try{
        if(!passed&&trial){
          const clean=await trial.cleanup(test,password);
          console.log(clean?'이번 검사에서 만든 계정 정리 완료':'일부 시험 계정 정리 미확인 · DB가 연결되면 만료 후 정리됩니다.');
        }
      }finally{
        process.off('SIGINT',stop);
        process.off('SIGTERM',stop);
        try{await test.close()}finally{pg?.close()}
      }
    }
  }
})().catch(e=>{
  // 서울 시험에서는 요청, 사용자 식별값, 서버 응답 본문을 오류 기록에 남기지 않는다.
  if(!seoul)console.error(e);
  else{
    console.error('서울 연결 시험 중단 · '+phase);
    if(['HT_NO_PWSH','HT_CERT'].includes(e.code)||/^(서울 시험|사용 중인 시험|직접 연 터미널|키 입력을|시험 전용 프로젝트|시험 서버에 연결)/.test(e.message))
      console.error(e.message);
    else if(e.name==='TimeoutError')console.error('예상한 화면이 제한 시간 안에 나타나지 않았습니다.');
    else if(e.code==='ERR_ASSERTION')console.error('예상한 시험 결과와 다릅니다.');
  }
  process.exitCode=1;
});
