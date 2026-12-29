'use strict';
// 실제 회원 자료를 열지 않는다. 가상 회원 두 건을 임시 DB에 접수한 다음 검수 창에서 확인한다.
const assert=require('node:assert/strict');
const {previewReviewer}=require('./preview-reviewer.cjs');

async function test(){
  // 반려 응답은 성공시키고 이어지는 조회 한 번만 끊어, 이미 등록한 처리를 반복하지 않는지 본다.
  let loseRefresh=false;
  const t=await previewReviewer({
    viewport:{width:390,height:844},
    afterReply:({action,isStaff,reply})=>{
      if(!loseRefresh||!isStaff||action!=='catalog'||!reply.ok)return false;
      loseRefresh=false;
      return true;
    }
  });
  const s=t.staff;
  // 승인 요청은 상태와 비용 두 칸만 검사한다. 사진, 로그인 값, 검수표는 기록하지 않는다.
  const decisions=[];
  s.on('request',request=>{
    if(request.method()!=='POST')return;
    const data=request.postDataJSON();
    if(data?.action==='decide')decisions.push([data.state,data.total,data.month,Object.hasOwn(data,'compared')]);
  });
  const press=async selector=>{
    await s.click(selector);
    await s.waitForSelector('#controls:not([inert])');
  };
  const empty=async()=>{
    assert.equal(await s.textContent('#differenceHint'),'');
    assert.equal(await s.textContent('#clinicChange'),'');
    assert.equal(await s.isChecked('#checked'),false);
    assert.doesNotMatch(await s.innerText('#checked + span'),/대조/);
  };
  try{
    await press('#queue .inspect');
    await empty();
    // 검수자가 회원 안내와 같은 기준으로 홍보성 글을 반려할 수 있는지 확인한다.
    assert.match(await s.textContent('.reviewGuide'),/치료 효과를 단정한 글/);
    assert.match(await s.textContent('#reason option[value="2"]'),/접수 대상과 다른 자료/);
    assert.equal(await s.inputValue('#total'),'10000');
    assert.equal(await s.inputValue('#reviewMonth'),'2026-01');
    // 브라우저가 입력 알림을 보내지 않은 상황을 한 항목씩 재현한다.
    // 금액이 원래 판독과 같더라도 병원·구분·세부 금액이 달라지면 승인 요청을 막아야 한다.
    async function changedWithoutInput(selector,value){
      const before=decisions.length;
      await s.check('#checked');
      await s.locator(selector).evaluate((el,next)=>{el.value=next},value);
      await press('#approve');
      assert.equal(decisions.length,before);
      assert.ok(await s.isVisible('#case'));
      assert.equal(await s.isChecked('#checked'),false);
      assert.match(await s.textContent('#decisionError'),/등록할 값/);
      assert.equal(await s.locator('#checked:focus').count(),1);
    }
    await changedWithoutInput('#reviewClinic','1');
    const clinicNames=await s.locator('#reviewClinic option:is([value="1"],[value="2"])').allTextContents();
    assert.equal(clinicNames.length,2);
    for(const name of clinicNames)assert.ok((await s.innerText('#clinicChange')).includes(name));
    for(const width of [320,390,1366]){
      await s.setViewportSize({width,height:844});
      assert.ok(await s.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    }
    await s.selectOption('#reviewClinic','2');
    await empty();
    await changedWithoutInput('#visitType','exam');
    await changedWithoutInput('#visit','0');
    await changedWithoutInput('#test','500');
    await press('#extraCosts summary');
    for(const field of ['#visit','#test'])await s.fill(field,'');
    await press('#extraCosts summary');
    assert.equal(decisions.length,0);
    console.log('PASS 판독 금액이 같아도 확인 후 병원·결제 구분·세부 금액이 바뀌면 재확인');
    await s.check('#checked');
    await s.fill('#total','12000');
    assert.equal(await s.isChecked('#checked'),false);
    assert.match(await s.textContent('#differenceHint'),/10,000원\n등록할 값\s+12,000원$/);
    await s.check('#checked');
    await s.fill('#reviewMonth','2025-12');
    assert.equal(await s.isChecked('#checked'),false);
    assert.match(await s.textContent('#differenceHint'),/첫 판독\s+10,000원 · 2026년 1월\n등록할 값\s+12,000원 · 2025년 12월/);
    assert.match(await s.innerText('#checked + span'),/영수증과 대조/);
    for(const width of [320,390,1366]){
      await s.setViewportSize({width,height:844});
      assert.ok(await s.isVisible('#differenceHint'));
      assert.ok(await s.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    }
    await press('#approve');
    assert.match(await s.innerText('#decisionError'),/등록할 값/);
    assert.equal(decisions.length,0);
    // 화면 표시 없이 값만 바뀌어도 확인한 금액과 다르면 서버에 승인 요청을 보내지 않는다.
    await s.check('#checked');
    await s.locator('#total').evaluate(input=>{input.value='13000'});
    await press('#approve');
    assert.equal(decisions.length,0);
    assert.equal(await s.isChecked('#checked'),false);
    assert.match(await s.textContent('#differenceHint'),/13,000원/);
    console.log('PASS 금액과 결제 월 비교, 3가지 화면 폭, 입력 알림이 빠진 변경도 승인 전 차단');
    // 반려 모드에서는 가격을 제외한다. 다시 승인하러 돌아오면 대조 표시가 풀려야 한다.
    await s.check('#checked');
    await press('#reject');
    assert.ok(await s.isHidden('#differenceHint'));
    assert.equal(await s.isChecked('#checked'),false);
    await s.check('#checked');
    await press('.cancelReject');
    assert.equal(await s.isChecked('#checked'),false);
    assert.match(await s.textContent('#differenceHint'),/13,000원/);
    await s.fill('#total','10000');
    assert.doesNotMatch(await s.textContent('#differenceHint'),/원/);
    await s.fill('#reviewMonth','2026-01');
    await empty();
    await s.fill('#total','9000');
    await s.check('#checked');
    await press('#closeCase');
    await empty();
    await press('#queue .inspect');
    await empty();
    console.log('PASS 반려 취소·원래 값 복원·사진 닫기 후 변경 안내와 확인 초기화');
    // 실제로 수정한 두 칸을 다시 확인한 경우에만 승인한다. 비교용 값은 서버로 보내지 않는다.
    await s.fill('#total','12000');
    await s.fill('#reviewMonth','2025-12');
    await s.check('#checked');
    await press('#approve');
    assert.deepEqual(decisions,[['approved',12000,'2025-12',false]]);
    await s.waitForSelector('.queueHead h3:focus',{timeout:3500});
    assert.match(await s.textContent('#message'),/승인 결과를 등록/);
    assert.equal(await s.locator('#queue .inspect').count(),1);
    await press('#queue .inspect');
    await empty();
    // 첫 판독에서 비워 둔 칸을 손으로 채웠을 때는 비교할 원래 값이 없다.
    if(!await s.inputValue('#total'))await s.fill('#total','10000');
    if(!await s.inputValue('#reviewMonth'))await s.fill('#reviewMonth','2026-01');
    await empty();
    // 첫 판독에서 비어 있었던 항목도 직접 확인한 값과 다르면 승인할 수 없다.
    await changedWithoutInput('#total','11000');
    await s.fill('#total','10000');
    await s.check('#checked');
    await press('#reject');
    await s.selectOption('#reason','1');
    loseRefresh=true;
    await press('#reject');
    assert.equal(loseRefresh,false);
    assert.match(await s.textContent('#message'),/반려했어요.*다시 확인/);
    assert.ok(await s.isHidden('#case'));
    await press('.reviewRetry button');
    assert.match(await s.innerText('#queue'),/없어요/);
    assert.deepEqual(decisions[1],['rejected',undefined,undefined,false]);
    assert.equal(decisions.length,2);
    assert.equal(await s.locator('#queue .inspect').count(),0);
    assert.deepEqual(t.errors,[]);
    console.log('PASS 승인 뒤 대기 건수로 이동, 반려 확정 후 목록 조회 실패 시 처리 결과 유지 및 조회만 재시도');
    console.log('PASS 확인한 변경값만 승인, 다음 건 수동 입력은 경고 없음, 반려 시 비용 제외');
  }finally{await t.close()}
}
test().catch(error=>{
  console.error('검수 입력값 대조 실패',error.name,error.stack?.match(/check-review-difference\.cjs:\d+/)?.[0]);
  process.exitCode=1;
});
