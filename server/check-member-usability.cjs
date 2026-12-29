'use strict';
// 외부 접속 없이 연습 계정으로 사진 편집, 취소, 응답 유실, 임시 후기 복구를 검사한다.
const assert=require('node:assert/strict');
const {practice}=require('./user-test.cjs');
async function check(){
  let uploads=0,dropNext=true;
  const test=await practice({
    headless:true,solo:true,viewport:{width:390,height:844},
    // 저장은 됐지만 응답이 도착하지 않은 상황을 한 번만 만든다.
    afterReply:({action,reply})=>{
      if(action!=='upload')return false;
      uploads++;
      if(dropNext&&reply.ok){dropNext=false;return true}
      return false;
    }
  });
  const {member:m,staff:s}=test;
  const wait=()=>m.waitForSelector('#controls:not([inert])');
  async function press(selector){
    await m.click(selector);
    await wait();
  }
  async function sample(){
    await press('#practiceSample');
    await m.waitForSelector('#upload');
    await wait();
  }
  const agreements=['#masked','#consent','#sensitive'];
  async function agree(on=true){
    for(const id of agreements){
      if(on)await m.check(id);
      else assert.equal(await m.isChecked(id),false);
    }
  }
  async function fits(){
    for(const width of [320,390,850,1366]){
      await m.setViewportSize({width,height:844});
      assert.equal(await m.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    }
    await m.setViewportSize({width:390,height:844});
  }
  try{
    // 혼자 연습할 때 회원 화면에는 검수자로 들어가는 단추가 없어야 한다.
    assert.equal(await m.locator('#switchRole').count(),0);
    await press('#practiceFill');
    await m.selectOption('#ageBand','adult');
    for(const id of ['#terms','#privacy'])await m.check(id);
    await press('#submit');await press('#saved');
    await sample();
    await m.selectOption('#clinic','1');
    const draft='[연습] 결제하기 전에 비용을 확인했어요.';
    await m.fill('#uploadReview',draft);
    await agree();
    await press('#autoMask');
    await agree(false);
    assert.ok(await m.isEnabled('#undoMask'));
    m.once('dialog',d=>d.accept());
    await press('#undoMask');
    await agree();
    // 사진 취소를 거절했을 때는 적어 둔 후기와 사진이 그대로여야 한다.
    m.once('dialog',d=>d.dismiss());
    await press('#clear');
    assert.equal(await m.inputValue('#uploadReview'),draft);
    assert.ok(await m.isVisible('#upload'));
    await fits();
    console.log('PASS 가리기 후 동의 초기화, 되돌리기, 취소 거절 시 글과 사진 유지');
    // 자동 검사 환경에서는 실제 브라우저와 같은 숨김 이벤트를 한 번 전달한 뒤 즉시 원복한다.
    await m.evaluate(()=>{
      Object.defineProperty(document,'hidden',{configurable:true,value:true});
      document.dispatchEvent(new Event('visibilitychange'));
      delete document.hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    assert.equal(await m.isVisible('#upload'),false);
    assert.equal(await m.inputValue('#uploadReview'),'');
    await agree(false);
    await sample();
    await m.selectOption('#clinic','2');
    await press('#upload .restoreReview');
    assert.equal(await m.inputValue('#uploadReview'),'');
    await m.selectOption('#clinic','1');
    const later='[연습] 직접 입력한 다른 후기';
    await m.fill('#uploadReview',later);
    await agree();
    m.once('dialog',d=>d.dismiss());
    await press('#upload .restoreReview');
    assert.equal(await m.inputValue('#uploadReview'),later);
    for(const id of agreements)assert.ok(await m.isChecked(id));
    m.once('dialog',d=>d.accept());
    await press('#upload .restoreReview');
    assert.equal(await m.inputValue('#uploadReview'),draft);
    await agree(false);
    assert.equal(await s.locator('.restoreReview:visible').count(),0);
    console.log('PASS 탭 변경 시 사진과 동의 제거, 같은 병원에서만 임시 글 복구, 검수자에게 미노출');
    // 직접 입력하는 글이 금지된 정보나 300자 초과라면 사진도 서버에 보내기 전 수정이 가능해야 한다.
    await agree();
    for(const invalid of ['０１０－１２３４－５６７８','전송\u200b확인','가'.repeat(301)]){
      await m.fill('#uploadReview',invalid);
      await press('#send');
      assert.equal(uploads,0);
      assert.ok(await m.isVisible('#upload'));
    }
    await m.fill('#uploadReview','🙂'.repeat(300));
    assert.equal(await m.textContent('#upload .charCount'),'300 / 300');
    await m.fill('#uploadReview',draft);
    await press('#send');
    assert.equal(uploads,1);
    assert.ok(await m.isVisible('#history .draftNotice'));
    assert.equal((await m.innerText('body')).includes(draft),false);
    await press('#refresh');
    assert.equal(await m.locator('#items [data-state=private]').count(),1);
    assert.equal(await m.inputValue('#items .reviewText'),'');
    await fits();
    await m.click('#items .reviewDraft summary');
    await m.selectOption('#items .correctClinic','2');
    await press('#items .restoreReview');
    assert.equal(await m.inputValue('#items .reviewText'),'');
    await m.selectOption('#items .correctClinic','1');
    await press('#items .restoreReview');
    assert.equal(await m.inputValue('#items .reviewText'),draft);
    assert.ok(await m.isVisible('#items .reviewText'));
    assert.equal(await m.isVisible('#history .draftNotice'),false);
    assert.equal(await m.locator('#items .restoreReview').count(),0);
    // 문장을 직접 적은 채 내역만 새로 읽어도 작성 중인 칸이 접히지 않는다.
    await press('#refresh');
    assert.ok(await m.isVisible('#items .reviewText'));
    assert.equal(await m.inputValue('#items .reviewText'),draft);
    for(const id of ['.share','.priceConsent']){
      assert.equal(await m.isChecked('#items '+id),false);
      await m.check('#items '+id);
    }
    await press('#items .feedback');
    assert.equal(uploads,1);
    assert.equal(await m.textContent('#items [data-state=pending] .reviewCopy'),draft);
    console.log('PASS 전송 전 연락처와 숨은 문자 및 글자 수 검사, 응답 유실 후 재접수 없이 복구·동의·검수 요청');
    // 정정한 병원이나 선택한 문장만 사라져 원래 병원에 후기를 잘못 보내지 않도록 한다.
    await press('#items .revise');
    await m.selectOption('#items .correctClinic','2');
    await m.selectOption('#items .choice','2');
    await m.fill('#items .reviewText',later);
    const choice=await m.innerText('#items .selectedChoice');
    const clinic=await m.innerText('#items .correctClinic option:checked');
    assert.ok(choice&&clinic);
    async function checkCorrection(changed){
      assert.equal(await m.inputValue('#items .correctClinic'),'2');
      assert.equal(await m.inputValue('#items .choice'),'2');
      assert.ok(await m.isVisible('#items .reviewText'));
      assert.equal(await m.inputValue('#items .reviewText'),later);
      assert.equal(await m.innerText('#items .selectedChoice'),choice);
      assert.equal(await m.isVisible('#items .clinicCorrection'),changed);
      if(changed)assert.ok((await m.innerText('#items .clinicCorrection')).includes(clinic));
      for(const field of ['.share','.priceConsent']){
        assert.equal(await m.isChecked('#items '+field),false);
        await m.check('#items '+field);
      }
    }
    await checkCorrection(true);
    await press('#refresh');
    await checkCorrection(true);
    await fits();
    await press('#toUpload');
    await press('#recentReceipts .recentAmount button');
    await checkCorrection(true);
    await press('#items .feedback');
    assert.ok((await m.innerText('#items [data-state=pending] h3')).includes(clinic));
    // 요청 취소 시에도 이미 고른 한 줄 문장과 본문은 다시 읽을 수 있고, 동의는 새로 받아야 한다.
    await press('#items .revise');
    await checkCorrection(false);
    await press('#items .feedback');
    assert.equal(await m.textContent('#items [data-state=pending] .reviewCopy'),choice+'\n'+later);
    assert.equal(uploads,1);
    console.log('PASS 내역 새로고침·최근 접수·검수 요청 수정 후 병원과 한 줄 문장·본문 복구, 재동의 후 다시 요청');
    // 서버에 도착하기 전에 끊겼을 때도 사용자가 사진을 다시 고른 뒤에만 글을 복구해야 한다.
    await m.selectOption('#historyFilter','pending');
    await press('#toUpload');await sample();
    await m.selectOption('#clinic','1');
    await m.fill('#uploadReview',later);
    await agree();
    const endpoint='**/functions/v1/ht-member*';
    let cut=false;
    const disconnect=route=>{
      const req=route.request();
      if(req.method()==='POST'&&req.postDataJSON().action==='upload'){
        cut=true;
        return route.abort('failed');
      }
      return route.fallback();
    };
    await m.route(endpoint,disconnect);
    await press('#send');
    await m.unroute(endpoint,disconnect);
    assert.ok(cut);
    await press('#refresh');
    assert.equal(uploads,1);
    assert.equal(await m.inputValue('#historyFilter'),'all');
    assert.equal(await m.locator('#items .restoreReview').count(),0);
    assert.match(await m.innerText('.draftNotice'),/사진을 다시/);
    await press('#toUpload');await sample();
    await m.selectOption('#clinic','1');
    await press('#upload .restoreReview');
    assert.equal(await m.inputValue('#uploadReview'),later);
    await agree(false);
    m.once('dialog',d=>d.accept());await press('#clear');
    assert.equal(await m.isVisible('#upload'),false);
    assert.equal(await m.inputValue('#uploadReview'),'');
    console.log('PASS 전송 전 연결 끊김, 사진 다시 고른 뒤 후기 복구, 직접 취소 시 임시 글 삭제');
    // 메뉴 변경 중인 임시 글은 로그아웃하면 반드시 지운다.
    await press('#toUpload');await sample();
    await m.fill('#uploadReview',draft);
    m.once('dialog',d=>d.accept());await press('#toHistory');
    await press('#toUpload');await sample();
    assert.ok(await m.isVisible('#upload .restoreReview'));
    await press('#logout');await press('#login');await press('#practiceFill');await press('#submit');
    await sample();
    assert.equal(await m.isVisible('#upload .restoreReview'),false);
    assert.equal(await m.inputValue('#uploadReview'),'');
    assert.deepEqual(test.errors,[]);
    console.log('PASS 로그아웃 후 재로그인 시 임시 글 정리, 320~1366px 가로 넘침 없음');
  }finally{await test.close()}
}
if(require.main===module)check().catch(error=>{
  // 임시 회원의 입력 내용이나 계정 정보는 실패 기록에도 남기지 않는다.
  console.error('회원 화면 검증 실패',error.name,error.stack?.match(/check-member-usability\.cjs:\d+/)?.[0]);
  process.exitCode=1;
});
