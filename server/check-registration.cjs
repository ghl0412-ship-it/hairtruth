'use strict';
// 작성자, 검수자, 다른 회원이 같은 후기 한 건을 각자 어떤 상태로 보는지 확인한다.
// 연습 자료와 임시 DB만 쓴다. 로그인 정보, 사진, 후기 본문은 검사 로그에 남기지 않는다.
const assert=require('node:assert/strict');
const {practice}=require('./user-test.cjs');

async function press(page,selector,error=false){
  await page.click(selector);
  await page.waitForSelector('#controls:not([inert])');
  assert.equal(await page.isVisible('#message.error'),error,selector);
}
async function fit(page){
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
}
async function join(page,goal){
  await page.waitForSelector('#practiceFill');
  assert.equal(await page.getAttribute('#login','aria-pressed'),'true');
  assert.ok(await page.isVisible('.entryGoal'));
  await page.click('#signup');
  await page.click('#practiceFill');
  await page.selectOption('#ageBand','adult');
  await page.check('#terms');
  await page.check('#privacy');
  await press(page,'#submit');
  await press(page,'#saved');
  assert.equal(await page.getAttribute('#member','data-panel'),goal);
  assert.ok(await page.isHidden('#toReview'));
  await fit(page);
}
async function check(){
  let stage='준비',cut=false,requests=0,decisions=0,uploads=0;
  const test=await practice({
    startHome:true,checkReader:true,viewport:{width:390,height:844},
    afterReply:({action,reply})=>{
      if(!reply.ok)return false;
      if(action==='upload')uploads++;
      if(action==='decide')decisions++;
      if(action==='feedback'){requests++;cut=true}
      // 검수 요청이 저장됐다는 답은 받았다. 다음 내역 조회만 한 번 끊어 본다.
      if(action==='status'&&cut){cut=false;return true}
      return false;
    }
  });
  const {member,staff,reader}=test;
  try{
    // 세 화면이 쿠키와 로그인 상태를 공유하면 실제로 다른 회원이 본 결과인지 알 수 없다.
    assert.equal(new Set([member.context(),reader.context(),staff.context()]).size,3);
    stage='후기에서 가입한 다른 회원';
    await reader.bringToFront();
    await reader.click('header .toggle');
    await reader.click('#menu a[href="reviews.html"]');
    await reader.click('main a[href$="#reviews"]');
    await join(reader,'comparison');
    assert.equal(await reader.locator('[data-entry]').count(),0);
    stage='홈에서 접수할 회원';
    await member.bringToFront();
    await member.click('.receipt-start');
    await join(member,'submission');
    assert.notEqual(await member.innerText('#account'),await reader.innerText('#account'));
    console.log('PASS 홈의 접수와 후기 화면에서 가입 후 각각 선택했던 메뉴 도착');

    stage='영수증과 직접 작성한 후기';
    const text='결제하기 전에 비용을 항목별로 설명해 주셨어요.';
    // 새 회원에게 빈 목록을 보여 주지 않는다. 기한과 거부 안내는 전송 전에 열 수 있어야 한다.
    assert.ok(await member.isHidden('#submission .recentList'));
    await member.click('#practiceSample');
    await member.waitForSelector('#upload:visible');
    assert.equal(await member.innerText('#send'),'비공개로 접수');
    assert.equal(await member.locator('#upload input:checked').count(),0);
    assert.ok(await member.isVisible('#upload .photoAudience'));
    assert.match(await member.innerText('#upload .photoAgreements'),/24시간/);
    await member.click('#upload .storage summary');
    assert.match(await member.innerText('#photoChoiceHint'),/철회/);
    await member.keyboard.press('Enter');
    assert.ok(await member.isHidden('#photoChoiceHint'));
    // 사진 가림과 동의를 마쳐도 병원을 빼먹으면 빠진 칸에서 멈춘다.
    for(const name of ['masked','consent','sensitive'])await member.check('#'+name);
    await member.click('#send');
    assert.equal(await member.locator('#clinic:invalid').count(),1);
    assert.equal(uploads,0);
    // 대표전화가 같은 광주점과 울산점도 접수부터 검수, 승인까지 다른 병원으로 처리해야 한다.
    assert.equal(await member.locator('#clinic optgroup option').count(),25);
    await member.selectOption('#clinic','111');
    assert.match(await member.textContent('#clinicAddress'),/상무중앙로 103/);
    await member.fill('#uploadReview',text);
    assert.equal(await member.innerText('#send'),'비공개 접수 후 후기 확인');
    // 390px 연습 화면에서 글을 입력한 뒤에도 접수 버튼까지 두 화면을 넘기지 않는다.
    const bottom=el=>el.getBoundingClientRect().bottom+window.scrollY;
    assert.ok(await member.locator('#send').evaluate(bottom)<=2*844);
    for(const name of ['masked','consent','sensitive'])await member.check('#'+name);
    await press(member,'#send');
    assert.ok(await member.isVisible('#items [data-state="private"] .reviewText'));
    assert.equal(await member.inputValue('#items .reviewText'),text);
    // 글을 다시 쓰거나 병원을 다시 고르지 않아도 된다. 공개 동의는 반드시 새로 확인한다.
    assert.equal(await member.inputValue('#items .correctClinic'),'111');
    assert.equal(requests,0);
    const scope='#items .scopeDetails';
    // 세부 안내를 펼치지 않아도 공개하지 않을 선택이 있음을 첫 화면에서 알려야 한다.
    assert.ok(await member.isVisible('#items .reviewNext'));
    assert.match(await member.innerText('#items .reviewNext'),/동의하지 않으면 비공개/);
    assert.match(await member.innerText('#items .reviewAudience'),/승인 후 회원/);
    await member.click(scope+' summary');
    assert.match(await member.innerText(scope),/직접 쓴 후기/);
    assert.match(await member.innerText(scope),/세부 금액 포함/);
    await member.click(scope+' summary');
    assert.equal(await member.locator('#items .agree input:checked').count(),0);
    assert.equal(requests,0);
    console.log('PASS 사진만 접수와 후기 확인 버튼 구분, 누락 병원 안내, 공개 범위 확인 전후 자동 동의·검수 요청 없음');
    await member.selectOption('#items .correctClinic','116');
    await member.check('#items .share');
    await member.check('#items .priceConsent');
    await press(member,'#refresh');
    assert.equal(await member.inputValue('#items .correctClinic'),'116');
    assert.equal(await member.inputValue('#items .reviewText'),text);
    assert.equal(await member.locator('#items .agree input:checked').count(),0);
    await fit(member);
    stage='검수 요청 뒤 조회 끊김';
    await member.check('#items .share');
    await member.check('#items .priceConsent');
    await press(member,'#items .feedback',true);
    assert.match(await member.innerText('#message'),/검수 요청이 접수됐어요.*새로고침/);
    await press(member,'#refresh');
    assert.equal(await member.locator('#items [data-state="pending"]').count(),1);
    assert.equal(await member.locator('#items .feedback').count(),0);
    assert.equal(uploads,1);
    assert.equal(requests,1);
    await reader.bringToFront();
    await press(reader,'#catalogRefresh');
    assert.equal(await reader.locator('[data-entry]').count(),0);
    assert.ok(await reader.isHidden('.moreReviews'));
    assert.ok(!(await reader.innerText('#feed')).includes(text));
    console.log('PASS 병원 정정 및 재동의, 조회 실패 복구 후 검수 요청 1건, 승인 전 다른 회원에게 미노출');

    stage='정정한 병원의 후기 승인';
    await staff.bringToFront();
    await press(staff,'#queueRefresh');
    assert.equal(await staff.locator('#queue .inspect').count(),1);
    await press(staff,'#queue .inspect');
    assert.equal(await staff.inputValue('#reviewClinic'),'116');
    assert.match(await staff.textContent('#reviewAddress'),/번영로 174/);
    assert.ok((await staff.innerText('#selected')).includes(text));
    assert.equal(await staff.inputValue('#reviewMonth'),'2026-01');
    assert.equal(await staff.inputValue('#total'),'10000');
    await staff.selectOption('#visitType','consult');
    await staff.check('#checked');
    await press(staff,'#approve');
    assert.equal(decisions,1);
    assert.equal(await staff.locator('#queue .inspect').count(),0);
    await fit(staff);
    stage='승인 후 비교 화면';
    await reader.bringToFront();
    await press(reader,'#catalogRefresh');
    const result='[data-reviews-for="116"] [data-entry]';
    assert.ok((await reader.innerText('[data-reviews-for="116"]')).includes('울산점'));
    assert.equal(await reader.locator('[data-entry]').count(),1);
    assert.equal(await reader.locator(result+' .reviewCopy').textContent(),text);
    assert.match(await reader.innerText(result),/10,000원/);
    assert.match(await reader.innerText(result),/2026년 1월/);
    assert.match(await reader.innerText(result),/진료·처방만/);
    assert.equal(await reader.locator('#comparison img,#comparison canvas').count(),0);
    assert.ok(!(await reader.innerText('#comparison')).includes(await member.innerText('#account')));
    await reader.click('.cp-jump');
    await fit(reader);
    // 첫 화면에서는 등록한 글이 한 번만 보이고, 전체 후기를 펼쳐야 같은 글이 다시 보인다.
    assert.equal(await reader.locator('.reviewCopy:visible').count(),1);
    await reader.click('.moreReviews summary');
    assert.ok(await reader.isVisible('#feed .reviewCopy'));
    assert.ok((await reader.innerText('#feed')).includes(text));
    // 동의한 후기와 결제 정보 외에 글쓴이 아이디가 전체 목록에 따라오지 않는지 확인한다.
    assert.ok(!(await reader.innerText('#feed')).includes(await member.innerText('#account')));
    await reader.click('.moreReviews summary');
    assert.ok(await reader.isHidden('#feed'));
    console.log('PASS 등록 1건을 별도 회원 계정에서 대조, 정정된 병원·결제 월·금액·본문 일치, 사진과 아이디 미표시');

    // 두 곳을 고른 뒤 다른 병원을 검색하면 가려진 선택을 한 곳씩 뺄 수 있어야 한다.
    stage='비교 중 검색과 선택 교체';
    await reader.click('[data-compare-id="1"]');
    await reader.fill('#clinicSearch','우리고운');
    assert.equal(await reader.locator('.cp-outside button').count(),2);
    await reader.locator('.cp-outside button').first().click();
    await reader.click('[data-compare-id="3"]');
    assert.equal(await reader.getAttribute('[data-compare-id="3"]','aria-pressed'),'true');
    await reader.fill('#clinicSearch','검색결과없음');
    await reader.click('.cp-empty button');
    assert.equal(await reader.locator('[data-compare-id]:visible').count(),25);
    // 시·도 이름의 짧은 표기와 정식 표기를 모두 지원하는지 확인한다.
    for(const key of ['경북 구미','경상북도 구미','ㄱㅂ ㄱㅁ']){
      await reader.fill('#clinicSearch',key);
      assert.equal(await reader.locator('[data-compare-id]:visible').count(),1);
      assert.ok(await reader.isVisible('[data-compare-id="117"]'));
    }
    await reader.fill('#clinicSearch','');
    await reader.setViewportSize({width:320,height:640});
    await fit(reader);
    console.log('PASS 검색으로 가려진 선택 개별 해제와 교체, 결과 없음에서 전체 목록 복구');

    stage='내역 재로그인과 해당 병원 찾기';
    await member.bringToFront();
    await press(member,'#logout');
    await member.click('#closeAccount');
    await member.click('header .toggle');
    await member.click('#menu a[href="reviews.html"]');
    await member.click('main a[href$="#records"]');
    await member.click('#practiceFill');
    await press(member,'#submit');
    assert.ok(await member.isVisible('#items [data-state="approved"] .viewClinic'));
    assert.equal(await member.locator('#items .showPhoto').count(),0);
    await press(member,'#toCompare');
    await member.click('#comparisonClear');
    await member.click('[data-compare-id="1"]');
    await member.fill('#clinicSearch','우리고운');
    await press(member,'#toHistory');
    await press(member,'#items .viewClinic');
    assert.equal(await member.inputValue('#clinicSearch'),'');
    assert.equal(await member.locator('[data-compare-id][aria-pressed=true]').count(),1);
    assert.equal(await member.locator(result+' .reviewCopy').textContent(),text);
    await fit(member);
    stage='철회 후 양쪽 회원 확인';
    await press(member,'#toHistory');
    member.once('dialog',dialog=>dialog.accept());
    await press(member,'#items .unshare');
    assert.equal(await member.locator('#items .viewClinic').count(),0);
    await reader.bringToFront();
    await press(reader,'#catalogRefresh');
    assert.equal(await reader.textContent('[data-approved-count]'),'승인 후기 0건');
    assert.equal(await reader.locator('[data-entry]').count(),0);
    assert.ok(await reader.isHidden('.moreReviews'));
    assert.ok(!(await reader.innerText('#feed')).includes(text));
    assert.deepEqual(test.errors,[]);
    console.log('PASS 다시 로그인해 내역에서 해당 병원 확인, 공개 철회 뒤 다른 계정에서도 후기와 금액 제거');
  }catch(error){
    console.error('등록 흐름 검사 중단',stage,error.name,error.stack?.match(/check-registration\.cjs:\d+/)?.[0]);
    throw error;
  }finally{await test.close()}
}
check().catch(()=>{process.exitCode=1});
