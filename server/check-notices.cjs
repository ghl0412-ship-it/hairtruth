'use strict';
// 약관과 처리방침을 실제 회원 화면에서 연결하는 방식으로 검사한다.
// 브라우저가 보내는 요청을 모두 이 PC에서 처리한다. 운영 서버와 메일로는 보내지 않는다.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {releaseSettings,memberPage,readiness,reviewForm}=require('./prepare-release.cjs');
const {documents,contactOK,display}=require('./member-notices.cjs');
const runtime=path.join(os.homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','node');
const {chromium}=require(require.resolve('playwright',{paths:[__dirname,runtime]}));
const origin='https://hairtruth.kr';
const names=['terms.html','privacy.html'];
let phase='문서 준비';
async function test(){
  const settings=releaseSettings(),docs=documents(settings);
  const mode=settings.visibility??'private';
  const html=memberPage('a'.repeat(20),14,mode);
  const files=new Map([['/account.html',html],['/terms.html',docs[0]],['/privacy.html',docs[1]]]);
  const browser=await chromium.launch({channel:'chrome'});
  try{
    const ctx=await browser.newContext({serviceWorkers:'block',viewport:{width:320,height:850}});
    let unexpected=0;
    await ctx.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin===origin&&files.has(url.pathname)&&!url.search&&route.request().method()==='GET')
        return route.fulfill({body:files.get(url.pathname),contentType:'text/html; charset=utf-8'});
      unexpected++;return route.abort();
    });
    const home=await ctx.newPage();
    await home.goto(origin+'/account.html');
    // 가입하지 않고도 조립된 동의문을 읽어 검사한다. 숨겨진 양식을 열거나 사진을 보내지 않는다.
    phase='사진 열람 기한과 검수 내역 보관 기간 구분';
    const photo=home.locator('.photoAgreements label:has(#consent)');
    const health=home.locator('.photoAgreements label:has(#sensitive)');
    await home.waitForFunction(()=>document.getElementById('hours').textContent==='24');
    assert.match(await photo.textContent(),/승인·반려 시 즉시 삭제.*접수 24시간 후 열람을 막고 정리/);
    assert.match(await health.textContent(),/병원과 검수 결과, 승인된 결제 월·구분·금액은 내역 삭제 또는 탈퇴까지/);
    assert.doesNotMatch(await health.textContent(),/24시간 후 처리를 끝냅니다/);
    assert.match(await home.locator('#photoChoiceHint').textContent(),/거부하면 사진을 접수할 수 없습니다.*가입과 로그인은 가능합니다/);
    for(const id of ['consent','sensitive']){
      const input=home.locator('#'+id);
      assert.equal(await input.getAttribute('aria-describedby'),'photoChoiceHint');
      assert.equal(await input.isChecked(),false);
    }
    console.log('PASS 사진과 건강정보 동의 분리, 사진 24시간 열람 제한과 승인 내역 보관, 거부 시 영향 안내');
    for(const [i,name] of names.entries()){
      phase='문서 연결 '+name;
      const [page]=await Promise.all([ctx.waitForEvent('page'),home.locator('nav.memberLinks a[href="/'+name+'"]').click()]);
      await page.waitForSelector('main[data-notice="member-2"]');
      assert.equal(page.url(),origin+'/'+name);
      assert.equal(await page.evaluate(()=>window.opener===null),true);
      for(const width of [320,390,1440]){
        await page.setViewportSize({width,height:850});
        const body=await page.locator('main').innerText();
        // 실제 이메일과 이름은 메모리에서 대조하고 검사 결과에는 절대 쓰지 않는다.
        const fields=['만 14세','법정대리인',display(mode).notice,'시행일'];
        if(contactOK(settings))fields.push(settings.operator,settings.privacyOfficer,settings.contact);
        if(settings.effectiveDate)fields.push(settings.effectiveDate);
        if(mode!=='private')fields.push('후기·비용 공개 철회');
        if(mode==='individual')fields.push('결제 월','결제 구분','첫 사례부터','사진과 아이디','후기를 직접','최대 300자');
        for(const value of fields)assert.ok(body.includes(value));
        if(!i)assert.ok(body.includes('대가성 후기'));
        if(i)assert.ok(body.includes('건강정보')&&body.includes('국외 처리')&&body.includes('24시간'));
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      }
      await page.locator('a[href="'+names[1-i]+'"]').click();
      await page.waitForURL(origin+'/'+names[1-i]);
      await page.close();
    }
    assert.equal(unexpected,0);
    console.log('PASS 가입 화면에서 두 문서 열기·상호 이동, 연락처·연령·표시 범위 일치, 320·390·1440px, 외부 요청 없음');
  }finally{await browser.close()}
  phase='시행일과 공개 범위 대조';
  // 가상 날짜와 운영 조건으로만 확인하고 실제 설정 파일이나 검토 결과를 바꾸지 않는다.
  const fixture={...settings,operator:'가상 운영자',privacyOfficer:'가상 담당자',contact:'test@example.invalid',
    effectiveDate:'2028-02-29',processingPartners:'가상 업체',transfers:'모의 이전 절차',backupPolicy:'모의 보관 절차',
    project:'a'.repeat(20),visibility:'individual',verified:{policy:true,intake:true,infrastructure:true,recovery:true,operations:true,field:true}};
  const final=documents(fixture);
  // 직접 작성이 가능한 화면에만 전송 시점, 검수 승인과 원문 삭제에 관한 안내를 넣는다.
  for(const body of final){
    assert.match(body,/직접 작성은 선택이며 최대 300자/);
    assert.match(body,/후기와 비용 공개에 각각 동의하고 검수자가 승인하면/);
  }
  assert.match(final[0],/다시 검수를 요청할 때 동의가 필요합니다/);
  assert.match(final[1],/검수 요청 시 전송됩니다/);
  assert.match(final[1],/검수 반려·기한 만료·신고에 따른 게시 중단·내역 삭제·탈퇴 시 직접 쓴 글은 삭제합니다/);
  // 회원에게 공개되는 기간과 작성자 본인의 내역 보관 기간을 혼동하지 않게 한다.
  assert.match(final[0],/치료 효과를 단정하는 글은 반려/);
  assert.match(final[1],/표시되는 동안만 병원별 비용·안내 경험 비교/);
  assert.match(final[1],/신고로 게시가 중단되면 결제 월·구분·금액도 지웁니다/);
  // 확인되지 않은 업체나 보관 방법이 적힌 문서는 날짜가 있어도 최종본으로 쓰지 않는다.
  for(const [key,value] of [['processingPartners','회원 화면 제공 업체 미확정'],['transfers','국외 처리 경로 미확인'],['backupPolicy','삭제 절차 확인 중']]){
    const pending={...fixture,[key]:value};
    assert.ok(documents(pending).every(body=>body.includes('비공개 검토안')));
    assert.ok(reviewForm(pending).length>0);
  }
  const draftPrivacy=documents({...fixture,processingPartners:null})[1];
  assert.match(draftPrivacy,/회원 화면 제공 업체/);
  assert.match(draftPrivacy,/문의 메일의 보관 기간과 휴지통/);
  for(const visibility of ['individual','grouped','private']){
    const [terms,privacy]=documents({...fixture,visibility});
    assert.match(privacy,/병원과 검수 결과, 승인된 결제 월·구분·금액은 내역 삭제 또는 탈퇴까지/);
    assert.match(privacy,/거부하면 사진을 접수할 수 없습니다/);
    if(visibility==='private'){
      for(const doc of [terms,privacy])assert.doesNotMatch(doc,/표시되는 동안만|공개에 동의하지 않으면/);
    }else{
      for(const doc of [terms,privacy])assert.match(doc,/표시되는 동안만/);
    }
  }
  for(const visibility of ['grouped','private']){
    for(const body of documents({...fixture,visibility}))assert.doesNotMatch(body,/후기를 직접|직접 쓴 글|최대 300자/);
  }
  console.log('PASS 개별 후기 작성 한도와 공개 동의·원문 삭제 안내, 다른 표시 방식과 구분');
  // 문서끼리 일치해도 가상 사용자와 시험용 주소는 공개 승인이 아니다.
  assert.deepEqual(reviewForm(fixture,final),[]);
  assert.ok(readiness(fixture,final).length);
  for(const change of [{effectiveDate:'2027-02-29'},{effectiveDate:'2028-03-01'},{visibility:'private'},
      {privacyOfficer:'다른 담당자'},{backupPolicy:'다른 보관 절차'},{transfers:null}]){
    assert.ok(reviewForm({...fixture,...change},final).length>0);
  }
  console.log('PASS 잘못된 날짜와 시행일·개인정보 담당·보관·국외 처리·공개 범위 불일치 차단');
  // 검토자가 따로 요청할 때만 이 PC의 비공개 폴더에 복사한다. 기존 사본은 덮어쓰지 않는다.
  if(process.argv.includes('--save-private')){
    phase='비공개 검토안 저장';
    const root=path.join(__dirname,'..','.hairtruth-local');
    if(!contactOK(settings)||!docs.every(doc=>doc.includes('비공개 검토안'))||fs.lstatSync(root).isSymbolicLink())
      throw Error('검토안 조건 확인 필요');
    const folder=fs.mkdtempSync(path.join(root,'review-'));
    names.forEach((name,i)=>fs.writeFileSync(path.join(folder,name),docs[i],{flag:'wx',mode:0o600}));
    console.log('비공개 검토안',folder);
  }
}
test().catch(e=>{
  console.error('안내문 검사 실패',phase,e.name,String(e.stack).match(/check-notices\.cjs:\d+/g));
  process.exitCode=1;
});
