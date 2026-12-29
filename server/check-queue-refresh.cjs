'use strict';
// 연습용 두 계정으로 실제 버튼을 누른다. 대기 중 취소와 처리 후 통신 실패를 한 번씩 재현한다.
const assert=require('node:assert/strict');
const {previewReviewer}=require('./preview-reviewer.cjs');

async function press(page,selector){
  await page.click(selector);
  await page.waitForSelector('#controls:not([inert])');
  assert.equal(await page.isVisible('#message.error'),false);
}

async function check(){
  let decisions=0;
  const t=await previewReviewer({
    viewport:{width:390,height:850},
    afterReply:({action,isStaff,reply})=>{
      if(!isStaff||action!=='decide')return false;
      // 실제로 저장한 뒤 첫 번째 응답만 차단한다. 같은 요청이 반복되면 검사에 실패한다.
      decisions++;
      return decisions===1&&reply.ok;
    }
  });
  const {member:m,staff:s}=t;
  try{
    const id=await s.getAttribute('#queue article:first-child','data-id');
    assert.ok(id);
    await press(s,'#switchRole');
    await m.bringToFront();
    await press(m,'#toHistory');
    await press(m,'#items article[data-id="'+id+'"] .revise');
    await press(m,'#switchRole');
    await s.bringToFront();
    // 오래 열어 둔 목록으로 취소된 건을 열려고 해도 사진과 내용이 남지 않아야 한다.
    await press(s,'#queue article[data-id="'+id+'"] .inspect');
    assert.equal(await s.isVisible('#case'),false);
    assert.equal(await s.textContent('#selected'),'');
    assert.equal(await s.locator('#queue .inspect').count(),1);
    assert.notEqual(await s.getAttribute('#queue article','data-id'),id);
    assert.match(await s.textContent('#message'),/대기 목록/);
    console.log('PASS 회원이 취소한 건은 열리지 않고 남은 한 건만 표시');

    // 반려는 저장됐지만 브라우저가 답을 받지 못했다. 다시 확인해도 결정은 반복되지 않는다.
    await press(s,'#queue .inspect');
    await s.check('#checked');
    await press(s,'#reject');
    await s.selectOption('#reason','1');
    await s.click('#reject');
    await s.waitForSelector('.reviewRetry button:visible');
    assert.match(await s.textContent('#message'),/다시 확인/);
    assert.equal(await s.isVisible('#case'),false);
    await press(s,'.reviewRetry button');
    assert.equal(await s.locator('#queue article').count(),0);
    assert.match(await s.innerText('#queue'),/없어요/);
    assert.equal(decisions,1);
    await press(s,'#switchRole');
    await m.bringToFront();
    await press(m,'#toHistory');
    for(const state of ['private','rejected'])assert.equal(await m.locator('#items article[data-state="'+state+'"]').count(),1);
    assert.deepEqual(t.errors,[]);
    console.log('PASS 반려 저장 직후 응답 유실, 다시 확인 후 결정 요청 1회, 회원 내역 일치');
  }finally{await t.close()}
}
// 실패하더라도 계정과 영수증 번호, 사진은 기록하지 않는다.
check().catch(error=>{
  console.error('검수 화면 확인 실패',error.name,error.stack?.match(/check-queue-refresh\.cjs:\d+/)?.[0]||'화면 준비');
  process.exitCode=1;
});
