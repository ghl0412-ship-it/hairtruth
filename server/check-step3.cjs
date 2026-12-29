'use strict';
// 가상 회원 두 명이 각자의 Chrome 창에서 접수와 검수를 맡는다.
// 운영 서버나 사용자의 개발판 저장소에 연결하지 않고 새 폴더를 만들어 쓴다.
const assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
const path=require('node:path'),os=require('node:os'),fs=require('node:fs');
const {start}=require('./care-preview.cjs');
const {desktopServer,openWindow}=require('./care-local-window.cjs');
const {otp,decode}=require('./care-otp-test.cjs');
const fresh=()=>randomBytes(32).toString('hex');
const storage=fs.mkdtempSync(path.join(os.tmpdir(),'ht-step3-'));
const mode=process.argv.includes('--tcp')?'tcp':process.argv.includes('--pipe')?'pipe':'auto';
const account=()=>({name:'user_'+fresh().slice(0,8),password:fresh()});
const author=account(),staff=account();
let preview,desktop,phase='시작';
const issues=[];
// 직접 실행과 똑같이 PC의 연결 상태를 검사하고, 창만 보이지 않게 연다.
async function launch(){
  preview=await desktopServer(start,storage,mode);
  desktop=await openWindow(preview,{headless:true,onExternal:()=>issues.push('외부 요청')});
  console.log('PC 개발판 연결',preview.pipe?'전용 Chrome 통신':'로컬 웹 주소');
}
async function screen(width){
  const page=await desktop.openTab(width);
  page.on('pageerror',e=>issues.push('화면 오류 '+e.name));
  page.on('dialog',d=>d.accept());
  return page;
}
// 한 번 누른 뒤 서버 처리와 목록 갱신이 모두 끝나기를 기다린다.
async function press(page,selector){
  await page.click(selector);
  await page.waitForSelector('#controls:not([inert])');
  if(await page.isVisible('#message.error'))throw Error(selector+' 처리 실패');
}
async function join(person,width){
  const page=await screen(width);
  await page.fill('#username',person.name);
  await page.fill('#password',person.password);
  await page.fill('#confirm',person.password);
  await page.check('#terms');
  await page.check('#privacy');
  await press(page,'#submit');
  person.recovery=await page.textContent('#savedCode');
  assert.equal(person.recovery.length,64);
  await press(page,'#saved');
  assert.ok(await page.isVisible('#member'));
  // 신규 시험판은 기존 6곳과 지도 19곳을 함께 보여 준다.
  assert.equal(await page.locator('[data-compare-id]').count(),25);
  assert.equal(await page.evaluate(()=>localStorage.length+sessionStorage.length),0);
  return page;
}
async function login(page,person){
  await page.click('#login');
  await page.fill('#username',person.name);
  await page.fill('#password',person.password);
  await press(page,'#submit');
  assert.ok(await page.isVisible('#member'));
}
async function grant(page){
  const proof=preview.review(staff.name);
  assert.ok(proof);
  await press(page,'#refresh');
  await page.fill('#enrollProof',proof);
  await press(page,'#enroll');
  const secret=decode((await page.textContent('#setupKey')).replace(/\s/g,''));
  await page.fill('#otp',otp(secret));
  await press(page,'#verify');
  assert.ok(await page.isVisible('#review'));
}
async function fits(page){
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
}
// 가격 동의를 따로 받기 전에는 검수를 요청할 수 없어야 한다.
async function submit(page,button,clinic){
  await press(page,button);
  await page.selectOption('#clinic',String(clinic));
  for(const id of ['masked','consent','sensitive'])await page.check('#'+id);
  await press(page,'#send');
  const row='#items [data-state="private"] ';
  await page.selectOption(row+'.choice','1');
  await page.check(row+'.share');
  if(await page.isEnabled(row+'.feedback')){
    await page.click(row+'.feedback');
    await page.waitForSelector('#controls:not([inert])');
    assert.ok(await page.isVisible(row+'.priceConsent'));
  }
  await page.check(row+'.priceConsent');
  await press(page,row+'.feedback');
  assert.ok(await page.isVisible('#items [data-state="pending"]'));
}
async function inspect(page){
  await press(page,'#queueRefresh');
  await press(page,'#queue .inspect');
  await fits(page);
}
const count=async(page,n)=>assert.equal(await page.textContent('[data-approved-count]'),'승인 후기 '+n+'건');
const rowFor=category=>'[data-price-row="'+category+'"] [data-clinic-id="2"]';
async function choose(page){
  const selector='[data-compare-id="2"]';
  if(await page.getAttribute(selector,'aria-pressed')!=='true')await press(page,selector);
}
async function run(){
  await launch();
  // 같은 자료를 두 서버가 동시에 쓰지 못하도록 잠금이 걸렸는지 확인한다.
  await assert.rejects(start(null,{service:true,storage}),e=>e.code==='EADDRINUSE');
  phase='회원가입과 검수 권한';
  const user=await join(author,390),reviewer=await join(staff,1440);
  await grant(reviewer);
  await count(user,0);
  assert.ok(!await user.isVisible('#review'));
  console.log('PASS 회원 2명 가입, 계정별 접근 분리, 검수자 2단계 인증, 병원 25곳');

  phase='비공개 접수와 승인';
  await submit(user,'#sample',1);
  await count(user,0);
  await inspect(reviewer);
  assert.match(await reviewer.textContent('#summary'),/10,000원/);
  assert.equal(await reviewer.inputValue('#reviewClinic'),'1');
  // 잘못 선택한 병원을 고치고 진찰료와 검사비로 나눈다. 불일치 상태에서는 승인이 불가능하다.
  await reviewer.selectOption('#reviewClinic','2');
  await reviewer.fill('#visit','8000');
  await reviewer.fill('#test','1999');
  if(await reviewer.isEnabled('#checked'))await reviewer.check('#checked');
  if(await reviewer.isEnabled('#approve'))await reviewer.click('#approve');
  await reviewer.waitForSelector('#controls:not([inert])');
  assert.ok(await reviewer.isVisible('#case'));
  await reviewer.fill('#test','2000');
  await reviewer.check('#checked');
  await press(reviewer,'#approve');
  // 다른 창으로 돌아올 때 새로고침 버튼을 누르지 않아도 승인 건수가 갱신된다.
  await user.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  await user.waitForFunction(()=>document.querySelector('[data-approved-count]')?.textContent==='승인 후기 1건');
  await press(user,'#refresh');
  await count(user,1);
  await choose(user);
  assert.equal(await user.textContent(rowFor('visit')),'8,000원1건');
  assert.equal(await user.textContent(rowFor('test')),'2,000원1건');
  assert.equal(await user.textContent(rowFor('other')),'자료 없음');
  assert.equal(await user.locator('#items .showPhoto').count(),0);
  await user.selectOption('#historyFilter','pending');
  assert.equal(await user.locator('#items [data-state]:visible').count(),0);
  await user.selectOption('#historyFilter','all');
  assert.ok(await user.isVisible('#items [data-state="approved"]'));
  console.log('PASS 가격 동의, 병원 정정, 합계 불일치 차단, 8,000원+2,000원 승인, 사진 삭제와 내역 필터');

  phase='반려와 재접수';
  await submit(user,'#pharmacy',2);
  await inspect(reviewer);
  await reviewer.selectOption('#reason','1');
  await reviewer.check('#checked');
  await press(reviewer,'#reject');
  await press(user,'#refresh');
  await count(user,1);
  assert.match(await user.textContent('#items [data-state="rejected"]'),/반려 사유/);
  await submit(user,'#pharmacy',2);
  await inspect(reviewer);
  await reviewer.fill('#drug','24500');
  await reviewer.fill('#visit','0');
  await reviewer.check('#checked');
  await press(reviewer,'#approve');
  await press(user,'#catalogRefresh');
  await count(user,2);
  await choose(user);
  assert.equal(await user.textContent(rowFor('visit')),'4,000원2건');
  assert.equal(await user.textContent(rowFor('drug')),'24,500원1건');
  for(const width of [320,390,902,1440]){
    await user.setViewportSize({width,height:900});
    await fits(user);
  }
  assert.equal((await user.locator('[data-entry]').count()),2);
  console.log('PASS 반려 제외와 재접수, 2건 평균 4,000원, 0원·미확인 구분, 모바일과 PC 4개 폭');

  phase='서버 재시작과 재로그인';
  // 실제로 서버를 닫았다가 같은 시험 폴더로 다시 연다. 브라우저 메모리와 무관하게 DB에서 복구돼야 한다.
  await desktop.browser.close();
  preview.stop();
  await launch();
  const restored=await screen(320),observer=await screen(1440);
  await login(restored,author);await login(observer,staff);
  assert.ok(!await observer.isVisible('#review'));
  await count(restored,2);
  assert.equal(await restored.locator('#items [data-state="approved"]').count(),2);
  // 서버가 재시작된 후에도 일회용 코드로 복구할 수 있어야 한다. 이전 코드는 즉시 폐기한다.
  await press(restored,'#logout');
  await restored.click('#reset');
  await restored.fill('#username',author.name);
  await restored.fill('#recovery',author.recovery);
  author.password=fresh();
  await restored.fill('#password',author.password);
  await restored.fill('#confirm',author.password);
  await press(restored,'#submit');
  assert.notEqual(await restored.textContent('#savedCode'),author.recovery);
  await press(restored,'#saved');
  await login(restored,author);
  await count(restored,2);
  console.log('PASS 재시작 후 다시 로그인, 계정·승인 2건 유지 및 이전 검수 권한 잠금');

  phase='내역 삭제와 탈퇴';
  // 최신 건을 지우면 한 건만 남고 탈퇴하면 다른 계정이 다시 조회해도 자료가 남지 않는다.
  await press(restored,'#items [data-state="approved"] .remove');
  await count(restored,1);
  await observer.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  await observer.waitForFunction(()=>document.querySelector('[data-approved-count]')?.textContent==='승인 후기 1건');
  await count(observer,1);
  await choose(observer);
  assert.equal(await observer.textContent(rowFor('visit')),'8,000원1건');
  await restored.click('#manage');
  await restored.fill('#current',author.password);
  await press(restored,'#withdraw');
  assert.ok(await restored.isVisible('#guest'));
  assert.equal(await restored.locator('[data-entry]').count(),0);
  await observer.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  await observer.waitForFunction(()=>document.querySelector('[data-approved-count]')?.textContent==='승인 후기 0건');
  await count(observer,0);
  assert.equal(await observer.locator('[data-entry]').count(),0);
  assert.equal(await observer.textContent(rowFor('visit')),'자료 없음');
  assert.deepEqual(issues,[]);
  console.log('PASS 내역 삭제 후 1건·8,000원, 탈퇴 후 다른 회원도 0건 확인, 외부 요청 0건');
}
run().catch(e=>{
  // 실패 위치만 표시하고 비밀번호, 검수자 코드, 사진 내용은 출력하지 않는다.
  console.error('STEP 3 검사 실패',phase,e.name,e.code||'',String(e.stack).match(/check-step3\.cjs:\d+/g));
  process.exitCode=1;
}).finally(async()=>{
  try{await desktop?.browser.close()}finally{
    preview?.stop();
    // 직접 만든 임시 시험 폴더인지 다시 확인한다. 개인 개발판 저장소는 지우지 않는다.
    if(path.dirname(storage)===path.resolve(os.tmpdir())&&/^ht-step3-[a-z0-9]+$/i.test(path.basename(storage)))
      fs.rmSync(storage,{recursive:true,force:true,maxRetries:3});
  }
});
