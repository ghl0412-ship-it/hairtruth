'use strict';
// 전용 임시 DB에 가상 회원 3명을 만들어 작성·다른 회원의 신고·검수 과정을 각각 확인한다.
const assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
const {start}=require('./care-preview.cjs');
const {desktopServer,openWindow}=require('./care-local-window.cjs');
const {otp,decode}=require('./care-otp-test.cjs');
const random=()=>randomBytes(28).toString('hex');
let site,desktop,phase='준비';
const errors=[];
async function press(page,selector,allowError=false){
  await page.click(selector);
  await page.waitForSelector('#controls:not([inert])');
  if(!allowError&&await page.isVisible('#message.error'))throw Error(selector+' 처리 실패');
}
async function join(name,width){
  const page=await desktop.openTab(width);
  page.on('dialog',d=>d.accept());
  page.on('pageerror',e=>errors.push(e.name));
  const password=random();
  await page.fill('#username',name);
  await page.fill('#password',password);
  await page.fill('#confirm',password);
  await page.check('#terms');await page.check('#privacy');
  await press(page,'#submit');
  await press(page,'#saved');
  return page;
}
async function grant(page,name){
  const proof=site.review(name);
  assert.ok(proof);
  await press(page,'#refresh');
  await page.fill('#enrollProof',proof);
  await press(page,'#enroll');
  const secret=decode((await page.textContent('#setupKey')).replace(/\s/g,''));
  await page.fill('#otp',otp(secret));
  await press(page,'#verify');
}
async function submit(page,choice='1'){
  const row='#items [data-state="private"] ';
  await page.selectOption(row+'.choice',choice);
  await page.check(row+'.share');await page.check(row+'.priceConsent');
  await press(page,row+'.feedback');
}
async function upload(page){
  await press(page,'#sample');
  await page.selectOption('#clinic','1');
  for(const id of ['masked','sensitive','consent'])await page.check('#'+id);
  await press(page,'#send');
  await submit(page);
}
async function inspect(page){
  await press(page,'#queueRefresh');
  await press(page,'#queue .inspect');
  assert.ok(await page.isVisible('#case'));
}
async function approve(page,expectExpired=false){
  await page.fill('#visit','10000');
  await page.check('#checked');
  await press(page,'#approve',expectExpired);
  assert.equal(await page.isVisible('#message.error'),expectExpired);
}
async function count(page,value){
  await press(page,'#catalogRefresh');
  assert.equal(await page.textContent('[data-approved-count]'),'승인 후기 '+value+'건');
}
async function report(page,reason){
  const group='[data-reviews-for="2"] [data-entry] ';
  await page.click(group+'details summary');
  await page.selectOption(group+'.issueReason',reason);
  await press(page,group+'.reportButton');
}
async function run(){
  // 임시 저장소는 server.stop() 시 자동 삭제된다. 공개 주소 연결은 허용하지 않는다.
  site=await desktopServer(start,undefined,'pipe');
  desktop=await openWindow(site,{headless:true,onExternal:()=>errors.push('외부 통신')});
  const staffName='staff_'+random().slice(0,8);
  const author=await join('writer_'+random().slice(0,8),390);
  const user=await join('reader_'+random().slice(0,8),320);
  const admin=await join(staffName,1440);
  await grant(admin,staffName);
  phase='수정 전의 검수표 폐기';
  await upload(author);
  await inspect(admin);
  assert.equal(await admin.inputValue('#reviewClinic'),'1');
  await press(author,'#items .revise');
  assert.ok(await author.isVisible('#items .correctClinic'));
  assert.equal(await author.isChecked('#items .priceConsent'),false);
  // 다른 창에 남아 있던 검수표를 재사용할 수 없어야 한다.
  await approve(admin,true);
  await count(user,0);
  await author.selectOption('#items .correctClinic','2');
  await submit(author,'2');
  await inspect(admin);
  assert.equal(await admin.inputValue('#reviewClinic'),'2');
  assert.match(await admin.textContent('#selected'),/검사 전에/);
  await approve(admin);
  await count(user,1);
  await count(author,1);
  assert.equal(await user.locator('[data-reviews-for="2"] [data-entry]').count(),1);
  console.log('PASS 검수 요청 철회와 예전 검수표 거부, 병원·문장 수정 후 재동의, 정정한 병원으로 집계');
  phase='유사 자료 안내';
  // 다른 회원이 같은 양식을 접수하면 운영자에게 유사 가능성만 알리고 결정을 맡긴다.
  await upload(user);
  await inspect(admin);
  assert.match(await admin.textContent('#duplicateHint'),/비슷/);
  assert.ok(await admin.isVisible('#approve'));
  await admin.selectOption('#reason','4');await admin.check('#checked');
  await press(admin,'#reject');
  await count(user,1);
  console.log('PASS 유사한 승인 자료 안내와 검수자 판단 반려, 원래 가격 유지');
  phase='신고 처리';
  await report(user,'2');
  await count(user,1);
  await press(admin,'#issuesRefresh');
  assert.match(await admin.textContent('#issues .issue'),/비용 오류/);
  assert.equal(await admin.locator('#issues img, #issues canvas').count(),0);
  await press(admin,'#issues .keep');
  await count(author,1);
  assert.equal(await admin.locator('#issues .issue').count(),0);
  // 같은 신고가 아닌 다른 회원의 별도 정정 요청을 처리한다.
  await report(author,'1');
  await press(admin,'#issuesRefresh');
  assert.match(await admin.textContent('#issues .issue'),/결제 월 오류/);
  await press(admin,'#issues .hide');
  await count(user,0);
  await press(author,'#refresh');
  assert.ok(await author.isVisible('#items [data-state="rejected"]'));
  assert.equal(await user.locator('[data-entry]').count(),0);
  assert.equal(await user.textContent('[data-price-row="visit"] [data-clinic-id="2"]'),'자료 없음');
  assert.deepEqual(errors,[]);
  console.log('PASS 신고 시 기존 게시 유지, 별도 정정 요청 후 게시 중단·집계 제외·작성자 상태 변경, 외부 요청 없음');
}
run().catch(e=>{
  // 비밀번호나 인증 정보 없이 단계와 실패 위치만 출력한다.
  console.error('신고 검사 실패',phase,e.name,String(e.stack).match(/check-moderation\.cjs:\d+/g));
  process.exitCode=1;
}).finally(async()=>{try{await desktop?.browser.close()}finally{site?.stop()}});
