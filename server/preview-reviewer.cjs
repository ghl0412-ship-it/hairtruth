'use strict';
// 회원과 검수자는 창을 닫으면 정리되는 연습용 계정이다. 운영 주소나 실제 자료를 받지 않는다.
const {practice}=require('./user-test.cjs');
const assert=require('node:assert/strict');

// 연습 주소와 연습 버튼을 확인하고 나서만 가입과 접수를 진행한다.
async function checkPage(page){
  assert.equal(page.url(),'https://hairtruth.invalid/account.html');
  assert.equal(await page.locator('html.practice #switchRole').count(),1);
}
async function ready(page){
  await page.waitForSelector('#controls:not([inert])');
  assert.equal(await page.isVisible('#message.error'),false);
}
async function press(page,selector){
  await checkPage(page);
  await page.click(selector);
  await ready(page);
}

// 자동 생성된 아이디를 사용한다. 암호나 복구 코드는 저장하거나 출력하지 않는다.
async function join(member){
  await press(member,'#practiceFill');
  await member.selectOption('#ageBand','adult');
  for(const id of ['terms','privacy'])await member.check('#'+id);
  await press(member,'#submit');
  await press(member,'#saved');
  await member.waitForSelector('#member');
}

// 회원 화면에서 먼저 비공개로 접수한 뒤, 후기와 금액에 각각 동의하고 검수를 요청한다.
async function submit(member,clinic,choice,review=''){
  await press(member,'#toUpload');
  await press(member,'#practiceSample');
  await member.waitForSelector('#upload');
  await ready(member);
  await member.selectOption('#clinic',clinic);
  // 실제 회원이 사진 옆에 후기를 쓴 다음 공개 범위를 확인하는 순서로 진행한다.
  if(review)await member.fill('#uploadReview',review);
  for(const id of ['masked','consent','sensitive'])await member.check('#'+id);
  await press(member,'#send');
  if(!review)await press(member,'#toHistory');
  const row='#items article[data-state="private"] ';
  assert.equal(await member.locator(row).count(),1);
  const receipt=await member.getAttribute(row,'data-id');
  if(review){
    assert.equal(await member.inputValue(row+'.reviewText'),review);
    assert.equal(await member.isChecked(row+'.share'),false);
  }else{
    await press(member,row+'.reviewDraft summary');
    await member.selectOption(row+'.choice',choice);
  }
  for(const field of ['.share','.priceConsent'])await member.check(row+field);
  await press(member,row+'.feedback');
  return receipt;
}

// 익명 비용표에는 원래 후기가 없다. 실환자 경험으로 오인하지 않도록 모든 화면에 예시라고 적는다.
const sampleReviews=[
  '[예시] 지난번에 미리 낸 진찰비가 있어서 오늘은 재료비만 냈어요. 수납할 때 두 금액을 나눠 설명해 주셨어요.',
  '[예시] 약을 받을 때 보험이 적용되는 금액과 따로 내는 금액을 구분해서 알려 주셨어요.'
];

// 두 가상 영수증의 글자 간격과 선택 병원을 다르게 한다. 두 번째 사진은 날짜와 총액이 잘 안 읽히는 예다.
async function previewReviewer({headless=true,viewport=null,reference=false,afterReply,blind=false}={}){
  let shown=0;
  // 자동 검사에서만 답을 끊어서 처리 결과가 도착하지 않은 상황을 재현할 수 있다.
  const test=await practice({headless,viewport,reference,afterReply:headless?afterReply:undefined,compactSample:()=>++shown===2});
  const {member,staff}=test;
  try{
    await checkPage(staff);
    await join(member);
    // 공개 비용표는 임시 DB의 별도 항목을 사용해 다른 병원의 비용에 섞이지 않게 한다.
    const first=await submit(member,reference?'901':'2','1',reference?sampleReviews[0]:'');
    const second=await submit(member,reference?'902':'1','2',reference?sampleReviews[1]:'');
    // 사진 판독 시험에서는 예시의 정답과 강조 위치를 검수 화면에 넘기지 않는다.
    if(reference&&!(headless&&blind))await staff.evaluate(require('./review-references.cjs').connectExamples,[first,second]);
    assert.equal(await member.locator('#items article[data-state="pending"]').count(),2);
    await press(member,'#switchRole');
    await staff.bringToFront();
    await staff.waitForSelector('html.staffPractice #review');
    await press(staff,'#queueRefresh');
    assert.equal(await staff.locator('#queue .inspect:visible').count(),2);
    assert.equal(await staff.isVisible('#case'),false);
    // 사진을 미리 열어 두지 않는다. 검수자가 원하는 항목을 열어야 사진 열람 시간이 시작된다.
    await staff.evaluate(useExamples=>{
      document.title=useExamples?'헤어트루스 · 공개 영수증 검수 연습':'헤어트루스 · 영수증 검수 연습';
      window.scrollTo(0,0);
    },reference);
    assert.equal(test.errors.length,0);
    return test;
  }catch(error){
    await test.close();
    throw error;
  }
}
module.exports={previewReviewer};

// 금액을 접은 채 결제 구분을 바꿔도 지금 확인한 값만 남아야 한다.
async function checkOptionalCosts(staff){
  await staff.selectOption('#visitType','exam');
  await press(staff,'#extraCosts summary');
  await staff.fill('#visit','8000');
  await staff.fill('#test','1500');
  await press(staff,'#extraCosts summary');
  await staff.waitForFunction(()=>document.querySelector('#extraCosts summary').textContent.includes('검사비 1,500원'));
  await staff.check('#checked');
  await staff.selectOption('#visitType','consult');
  assert.equal(await staff.isChecked('#checked'),false);
  assert.equal(await staff.inputValue('#test'),'');
  assert.match(await staff.innerText('#extraCosts summary'),/진찰비 8,000원/);
  // 반려를 중간에 취소하면 선택한 사유만 지우고 입력하던 진찰비는 유지한다.
  await press(staff,'#reject');
  await staff.selectOption('#reason','2');
  await press(staff,'.cancelReject');
  assert.equal(await staff.inputValue('#reason'),'');
  assert.equal(await staff.inputValue('#visit'),'8,000');
  await staff.selectOption('#visitType','pharmacy');
  assert.equal(await staff.isVisible('#extraCosts'),false);
  await staff.selectOption('#visitType','exam');
  for(const key of ['visit','test'])assert.equal(await staff.inputValue('#'+key),'');
  assert.equal(await staff.innerText('#extraCosts summary'),'세부 금액 (선택)');
  console.log('PASS 반려 취소 시 사유만 해제, 유형을 바꿨다가 돌아와도 숨겨진 금액 없음');
}

// 휴대폰을 돌리거나 화면을 줄여도 합계가 확대된 사진의 보이는 범위에 있어야 한다.
async function checkZoom(staff){
  await staff.setViewportSize({width:320,height:610});
  await press(staff,'.evidenceTitle button');
  for(const size of [{width:320,height:610},{width:1024,height:550}]){
    await staff.setViewportSize(size);
    await staff.waitForFunction(()=>{
      const view=document.querySelector('.evidenceBox').getBoundingClientRect();
      const mark=document.querySelector('.paidMark').getBoundingClientRect();
      return mark.width>0&&mark.left>=Math.max(0,view.left)&&mark.right<=Math.min(innerWidth,view.right)+1&&
        mark.top>=Math.max(0,view.top)&&mark.bottom<=Math.min(innerHeight,view.bottom)+1;
    },null,{timeout:3500});
    assert.ok(await staff.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
  await press(staff,'.evidenceTitle button');
  await staff.setViewportSize({width:1366,height:850});
  console.log('PASS 320px 화면과 가로 전환 후에도 확대 사진의 납부액 표시 유지');
}

// 보이지 않는 자동 검사에서만 두 건을 처리한다. 사용자가 보는 창에는 대기 상태로 남긴다.
async function checkDecisions({member,staff,errors},reference){
  // 접수 날짜와 결제 날짜를 혼동하지 않도록 연습 화면의 두 행을 모두 확인한다.
  if(reference){
    assert.match(await staff.innerText('.queueColumns'),/결제일/);
    assert.match(await staff.innerText('#queue article:first-child'),/2019년 2월 15일/);
    assert.match(await staff.innerText('#queue article:last-child'),/미확인/);
  }
  // 1건을 열어 확대하고 신고 메뉴로 이동한다. 사진과 입력값은 사라지고 대기 건수는 그대로여야 한다.
  await press(staff,'#queue .inspect');
  await staff.waitForSelector('#closeCase:focus',{timeout:3500});
  await checkOptionalCosts(staff);
  await press(staff,'.evidenceTitle button');
  assert.equal(await staff.getAttribute('.evidenceTitle button','aria-pressed'),'true');
  assert.equal(await staff.isVisible('#visit'),false);
  await press(staff,'#extraCosts summary');
  await staff.fill('#visit','10000');
  await staff.check('#checked');
  await press(staff,'#issuesRefresh');
  assert.equal(await staff.isVisible('#case'),false);
  assert.equal(await staff.inputValue('#visit'),'');
  assert.equal(await staff.isChecked('#checked'),false);
  assert.equal(await staff.isVisible('#queue'),false);
  assert.match(await staff.innerText('#issues .opsStats'),/검수 대기\s*2건/);
  await press(staff,'#toReview');
  await press(staff,'#queue .inspect');
  assert.equal(await staff.getAttribute('.evidenceTitle button','aria-pressed'),'false');
  await press(staff,'#closeCase');
  assert.equal(await staff.locator('#queue article:first-child .inspect:focus').count(),1);
  assert.equal(await staff.locator('#queue .inspect:visible').count(),2);
  // 회원 탭을 열고 돌아온 뒤에는 이전 영수증이 다시 보이면 안 된다.
  await press(staff,'#queue .inspect');
  await press(staff,'#switchRole');
  await member.bringToFront();
  await staff.bringToFront();
  assert.equal(await staff.isVisible('#case'),false);
  assert.equal(await staff.inputValue('#total'),'');
  console.log('PASS 사진 확대, 신고 관리·목록·회원 탭으로 이동 시 사진과 입력값 정리');
  await press(staff,'#queue .inspect');
  await staff.waitForSelector('#case');
  assert.equal(await staff.inputValue('#reviewClinic'),reference?'901':'2');
  // 금액 입력은 한 칸으로 충분해야 한다. 선택 내역과 반려 사유는 닫힌 채로 시작한다.
  const paid=reference?23720:10000;
  for(const field of ['#visit','#test','#drug','#other','#reason'])assert.equal(await staff.isVisible(field),false);
  if(reference){
    assert.equal(await staff.innerText('#selected'),sampleReviews[0]);
    assert.equal(await staff.isVisible('#reviewAddress'),false);
    assert.equal(await staff.isVisible('#case details p'),false);
    assert.match(await staff.innerText('.receiptDate'),/결제일\s*2019년 2월 15일/);
    assert.equal(await staff.inputValue('#reviewMonth'),'2019-02');
    assert.equal(await staff.inputValue('#total'),'23,720');
    assert.equal(await staff.inputValue('#visitType'),'partial');
    assert.ok(await staff.isVisible('.paidMark'));
    await press(staff,'#case .reviewGuide summary');
    assert.match(await staff.innerText('#case .reviewGuide'),/23,720원/);
    await press(staff,'#case .reviewGuide summary');
    // 확인된 원본과 다른 금액을 입력한 경우에만 연습 창에서 정답을 대조한다.
    await staff.fill('#total',String(paid-1));
  }else{
    assert.equal(await staff.inputValue('#reviewMonth'),'2026-01');
    assert.equal(await staff.inputValue('#total'),'10000');
    assert.equal(await staff.inputValue('#visitType'),'unknown');
    assert.equal(await staff.isVisible('.paidMark'),false);
    await staff.selectOption('#visitType','consult');
    await press(staff,'#extraCosts summary');
    assert.equal(await staff.isVisible('#test'),false);
    await staff.fill('#visit',String(paid+1));
  }
  // 잘못된 값으로는 승인을 막고 사진을 그대로 둔다.
  await staff.check('#checked');
  await staff.click('#approve');
  assert.equal(await staff.isVisible('#case'),true);
  assert.match(await staff.innerText('#costSummary'),/1원/);
  assert.equal(await staff.locator('#queue .inspect').count(),2);
  if(reference)await staff.fill('#total',String(paid));
  else await staff.fill('#visit','');
  assert.equal(await staff.isChecked('#checked'),false);
  assert.equal(await staff.inputValue('#visit'),'');
  await staff.check('#checked');
  // 손이 미끄러져 버튼을 두 번 눌러도 서버로 가는 승인 요청은 한 번뿐이어야 한다.
  let decisions=0;
  const countDecision=req=>{
    if(req.method()==='POST'&&req.postDataJSON()?.action==='decide')decisions++;
  };
  staff.on('request',countDecision);
  await staff.dblclick('#approve');
  await ready(staff);
  staff.off('request',countDecision);
  assert.equal(decisions,1);
  assert.equal(await staff.locator('#queue .inspect:visible').count(),1);
  assert.equal(await staff.isVisible('#case'),false);
  console.log('PASS 잘못된 금액 차단, 세부 내역 없이 승인 연속 클릭 시 한 번만 등록');

  // 두 번째 건은 반려 사유가 없으면 막혀야 한다. 사유를 선택한 뒤에만 처리한다.
  await press(staff,'#queue .inspect');
  await staff.waitForSelector('#case');
  assert.equal(await staff.inputValue('#reviewClinic'),reference?'902':'1');
  // 글자 간격이 좁은 견본에서 읽히지 않은 값은 추측해 채우지 말고 안내로 남긴다.
  if(!reference){
    const hint=await staff.innerText('#amountHint');
    if(!await staff.inputValue('#total'))assert.match(hint,/납부한 금액.*반려/);
    if(!await staff.inputValue('#reviewMonth'))assert.match(hint,/결제 월.*반려/);
  }
  if(reference){
    assert.equal(await staff.innerText('#selected'),sampleReviews[1]);
    // 처방 병원이 없는 약국 건은 잘못된 병원명과 빈 달력 대신 반려 이유를 보여 준다.
    assert.equal(await staff.isVisible('#reviewClinic'),false);
    assert.equal(await staff.isVisible('#reviewMonth'),false);
    assert.match(await staff.innerText('#amountHint'),/처방 병원과 결제일/);
    assert.match(await staff.innerText('.receiptDate'),/조제일\s*2019년 2월 15일\s*결제일 미확인/);
    assert.equal(await staff.inputValue('#reviewMonth'),'');
    assert.equal(await staff.isVisible('#case details p'),false);
    assert.equal(await staff.inputValue('#total'),'89,300');
    assert.equal(await staff.inputValue('#visitType'),'pharmacy');
    assert.equal(await staff.isVisible('#extraCosts'),false);
    assert.equal(await staff.isEnabled('#approve'),false);
    await checkZoom(staff);
    await press(staff,'#case .reviewGuide summary');
    assert.match(await staff.innerText('#case .reviewGuide'),/89,300원/);
  }
  await staff.check('#checked');
  // 반려를 한 번 눌러도 접수가 남고, 취소하면 사유가 초기화된다.
  await press(staff,'#reject');
  assert.equal(await staff.isVisible('#approve'),false);
  assert.equal(await staff.isVisible('#priceReview'),false);
  assert.equal(await staff.inputValue('#reason'),reference?'4':'');
  await press(staff,'.cancelReject');
  assert.equal(await staff.isVisible('#priceReview'),true);
  assert.equal(await staff.inputValue('#reason'),'');
  await press(staff,'#reject');
  await staff.selectOption('#reason','');
  await staff.click('#reject');
  assert.equal(await staff.isVisible('#case'),true);
  assert.match(await staff.innerText('#decisionError'),/사유/);
  await staff.selectOption('#reason',reference?'4':'1');
  await staff.check('#checked');
  await press(staff,'#reject');
  assert.equal(await staff.isVisible('#case'),false);
  await press(staff,'#queueRefresh');
  assert.equal(await staff.locator('#queue .inspect').count(),0);
  console.log('PASS 반려 사유 누락 차단, 사유 입력 후 반려, 대기 목록 정리');

  // 수동으로 잠그면 인증 전까지 검수 내용과 신고 메뉴를 볼 수 없다.
  await press(staff,'#lockReview');
  assert.equal(await staff.isVisible('#practiceVerify'),true);
  assert.equal(await staff.isVisible('#review'),false);
  assert.equal(await staff.isVisible('#issuesRefresh'),false);
  console.log('PASS 검수 잠금 후 재인증 화면 전환');

  // 검수자 화면뿐 아니라 회원에게 실제로 표시된 처리 상태, 사진 정리, 공개 건수도 대조한다.
  await press(staff,'#switchRole');
  await member.bringToFront();
  await press(member,'#toHistory');
  for(const state of ['approved','rejected']){
    assert.equal(await member.locator('#items article[data-state="'+state+'"]:visible').count(),1);
  }
  assert.equal(await member.locator('#items .showPhoto').count(),0);
  assert.match(await member.innerText('#items .bill'),reference?/일부 수납/:/진료·처방만/);
  assert.doesNotMatch(await member.innerText('#items .bill'),/기타|미확인/);
  await press(member,'#toCompare');
  assert.equal(await member.locator('#comparison [data-entry]').count(),1);
  const prices=await member.innerText('#comparison');
  assert.match(prices,reference?/23,720원/:/10,000원/);
  if(reference){
    assert.doesNotMatch(prices,/45,840원|89,300원/);
    assert.doesNotMatch(await member.innerText('#comparison .cp-table'),/23,720원/);
    assert.ok(prices.includes(sampleReviews[0])&&!prices.includes(sampleReviews[1]));
  }
  assert.equal(errors.length,0);
  console.log('PASS 회원 내역에 승인과 반려 반영, 사진 정리, 승인 한 건만 공개');
}

// 직접 실행할 때는 크롬 창을 남기고, --check를 주면 검사 뒤 임시 연습 자료를 즉시 정리한다.
async function main(){
  // 참고 자료는 직접 선택했을 때만 열고, 준비되지 않으면 가상 자료로 바꾸지 않고 멈춘다.
  const flags=process.argv.slice(2);
  if(flags.some(flag=>!['--check','--reference'].includes(flag)))throw Error('연습 옵션 확인 필요');
  const headless=flags.includes('--check'),reference=flags.includes('--reference');
  console.log(reference?'공개 안내서의 피부과와 약국 비용표를 준비하고 있어요.':'가상 영수증을 접수하는 중이에요.');
  const test=await previewReviewer({headless,reference});
  try{
    if(headless)return await checkDecisions(test,reference);
    console.log(await test.staff.title(),'대기 2건을 확인하세요. 창 전체를 닫으면 연습 내역이 정리돼요.');
    if(test.browser.isConnected())await new Promise(resolve=>test.browser.once('disconnected',resolve));
  }finally{await test.close()}
}
// 실패한 위치만 출력한다. 회원 정보나 화면 내용을 오류 기록에 남기지 않는다.
if(require.main===module)main().catch(error=>{
  const line=error.stack?.match(/preview-reviewer\.cjs:\d+/)?.[0];
  console.error('검수 창 준비 또는 검사 실패',line,error.name);
  process.exitCode=1;
});
