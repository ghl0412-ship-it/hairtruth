'use strict';
// 실행 방법은 node server/check-questions.cjs 입니다.
// 회원 두 명은 서로 로그인 상태를 공유하지 않습니다. 새로 만든 연습 DB는 검사가 끝나면 정리합니다.
const assert=require('node:assert/strict');
const {practice}=require('./user-test.cjs');
const dialog='#questionsDialog[open]';
const target='a[href="/account.html#questions"]';
const question='진료비와 검사비는 방문 전에 따로 확인할 수 있나요?';
const other='모발이식 상담 전에 어떤 자료를 준비하셨나요?';
const answer='저는 방문 전에 접수 창구에 항목별 안내를 요청했어요.';
const byText=(page,text)=>page.locator('#questionsList article[data-question]').filter({hasText:text});
let stage='연습 회원 준비';

async function ready(page){
  await page.waitForSelector('#controls:not([inert])');
  assert.ok(await page.isHidden('#message.error'));
}
async function layout(page){
  assert.ok(await page.locator(dialog).evaluate(el=>
    document.documentElement.scrollWidth<=innerWidth&&el.scrollWidth<=el.clientWidth));
}
async function enter(page,join){
  await page.bringToFront();
  if(await page.isVisible('header .toggle'))await page.click('header .toggle');
  await page.click('#menu a[href="qa.html"]');
  await page.locator('main '+target).first().click();
  await page.waitForSelector('#practiceFill');
  assert.equal(await page.getAttribute('#login','aria-pressed'),'true');
  assert.ok(await page.isHidden('#toQuestions'));
  assert.ok(await page.isHidden(dialog));
  // 연습용 버튼으로만 계정을 채웁니다. 검사 결과에는 아이디나 복구 코드를 남기지 않습니다.
  if(join)await page.click('#signup');
  await page.click('#practiceFill');
  if(join){
    await page.selectOption('#ageBand','adult');
    for(const id of ['terms','privacy'])await page.check('#'+id);
  }
  await page.click('#submit');
  await ready(page);
  if(join)await page.click('#saved');
  await page.waitForSelector(dialog);
  await page.waitForSelector(dialog+' [aria-busy]',{state:'detached'});
  await layout(page);
}

// 탭 전환 전에 목록 갱신이 끝나도록 실제 서버 응답과 화면을 모두 확인합니다.
async function refresh(page){
  await page.bringToFront();
  const [res]=await Promise.all([
    page.waitForResponse(r=>r.request().method()==='POST'&&r.request().postDataJSON().action==='questions'),
    page.click('#questionsRefresh')
  ]);
  assert.equal(res.status(),200);
  const {items}=await res.json();
  await page.waitForSelector(dialog+' [aria-busy]',{state:'detached'});
  return items;
}
async function ask(page,topic,text){
  await page.selectOption('#questionTopic',topic);
  await page.fill('#questionText',text);
  await page.check('#questionConsent');
  await page.click('#questionSubmit');
  await byText(page,text).waitFor();
  assert.ok(!await page.isChecked('#questionConsent'));
  assert.equal(await page.inputValue('#questionText'),'');
  await layout(page);
}
async function remove(page,control,accept=true){
  page.once('dialog',confirmation=>accept?confirmation.accept():confirmation.dismiss());
  await control.click();
  if(accept)await control.waitFor({state:'detached'});
}

// 별도의 연습 회원이 다른 사람 질문을 지우려고 해도 임시 DB에서 거절해야 합니다.
// 실제 사이트에 전송하는 대신 연습판이 이미 가로채는 삭제 요청 한 번에만 다른 연습 글 번호를 넣습니다.
async function checkOwner(page,ownButton,otherId){
  assert.equal(new URL(page.url()).origin,'https://hairtruth.invalid');
  const endpoint=/\/functions\/v1\/ht-member\?/;
  const substitute=async route=>{
    const request=route.request();
    if(request.method()!=='POST')return route.fallback();
    const body=request.postDataJSON();
    if(body.action!=='removePost')return route.fallback();
    return route.fallback({postData:JSON.stringify({...body,id:otherId})});
  };
  await page.route(endpoint,substitute);
  try{
    page.once('dialog',confirmation=>confirmation.accept());
    const [result]=await Promise.all([
      page.waitForResponse(r=>r.request().method()==='POST'&&r.request().postDataJSON().action==='removePost'),
      ownButton.click()
    ]);
    assert.equal(result.status(),403);
    await page.waitForSelector('#questionsStatus.danger');
  }finally{await page.unroute(endpoint,substitute)}
  assert.equal((await refresh(page)).length,2);
}

async function check(){
  const writes=[];
  const test=await practice({
    startHome:true,checkReader:true,viewport:{width:390,height:844},
    afterReply:({action,reply})=>{
      // 무엇을 몇 번 보냈는지만 기록합니다. 글이나 인증 정보는 출력하지 않습니다.
      if(['ask','answer','removePost'].includes(action))writes.push([action,reply.status]);
      return false;
    }
  });
  const {member,reader}=test;
  try{
    assert.notEqual(member.context(),reader.context());
    stage='홈에서 질문 메뉴를 열고 가입';
    await enter(member,true);
    assert.equal((await refresh(member)).length,0);
    stage='공개 동의와 개인정보 입력 보호';
    await member.selectOption('#questionTopic','비용·가격');
    await member.fill('#questionText',question);
    assert.ok(!await member.isChecked('#questionConsent'));
    await member.click('#questionSubmit');
    assert.match(await member.innerText('#questionsStatus'),/동의/);
    await member.fill('#questionText','답변은 qa@example.invalid 로 받을 수 있을까요?');
    await member.check('#questionConsent');
    await member.click('#questionSubmit');
    assert.match(await member.innerText('#questionsStatus'),/연락처|개인정보/);
    await member.fill('#questionText','가'.repeat(301));
    await member.click('#questionSubmit');
    assert.match(await member.innerText('#questionsStatus'),/300/);
    assert.equal(writes.length,0);
    assert.equal((await refresh(member)).length,0);
    await ask(member,'비용·가격',question);
    assert.ok(await byText(member,question).locator('[data-remove-question]').isVisible());
    console.log('PASS 가입 후 Q&A 자동 열기, 동의 누락·이메일·301자 차단, 질문 작성');

    stage='다른 회원에게 보이는 글과 주제 필터';
    await reader.setViewportSize({width:1440,height:900});
    await enter(reader,true);
    const first=byText(reader,question);
    await first.waitFor();
    assert.equal(await first.locator('[data-remove-question]').count(),0);
    await ask(reader,'모발이식',other);
    await reader.selectOption('#questionsFilter','비용·가격');
    assert.ok(await first.isVisible());
    assert.ok(await byText(reader,other).isHidden());
    await reader.selectOption('#questionsFilter','모발이식');
    assert.ok(await first.isHidden());
    assert.ok(await byText(reader,other).isVisible());
    await reader.selectOption('#questionsFilter','');
    const rows=await refresh(reader);
    assert.equal(rows.length,2);
    const foreign=rows.find(row=>row.text===question);
    assert.equal(foreign.mine,false);
    assert.equal(rows.find(row=>row.text===other).mine,true);
    // 서버 응답에도 아이디나 영수증 내용이 따라오지 않도록 허용한 항목만 있는지 봅니다.
    assert.deepEqual(Object.keys(foreign).sort(),['answers','id','mine','text','topic']);
    stage='다른 회원의 질문 삭제 거절';
    await checkOwner(reader,byText(reader,other).locator('[data-remove-question]'),foreign.id);
    assert.ok(await first.isVisible());
    console.log('PASS 주제 필터, 본인 글만 삭제 버튼 표시, 다른 회원의 질문 삭제는 서버에서도 거절');

    stage='답변의 동의 및 연락처 보호';
    await first.locator('[data-reply]').click();
    await reader.fill('#answerText',answer);
    assert.ok(!await reader.isChecked('#answerConsent'));
    await reader.click('#answerSubmit');
    assert.match(await reader.innerText('#questionsStatus'),/동의/);
    await reader.fill('#answerText','연락처는 010-0000-0000입니다.');
    await reader.check('#answerConsent');
    await reader.click('#answerSubmit');
    assert.match(await reader.innerText('#questionsStatus'),/연락처|개인정보/);
    assert.ok(!writes.some(([action])=>action==='answer'));
    await reader.fill('#answerText',answer);
    await reader.check('#answerConsent');
    await reader.click('#answerSubmit');
    const reply=first.locator('[data-answer]').filter({hasText:answer});
    await reply.waitFor();
    assert.ok(await reply.locator('[data-remove-answer]').isVisible());
    stage='글쓴이에게도 다른 회원의 답변 삭제 권한 없음';
    const authorRows=await refresh(member);
    const answers=authorRows.find(row=>row.text===question).answers;
    assert.equal(answers.length,1);
    assert.equal(answers[0].mine,false);
    assert.deepEqual(Object.keys(answers[0]).sort(),['id','mine','text']);
    const incoming=byText(member,question).locator('[data-answer]').filter({hasText:answer});
    await incoming.waitFor();
    assert.equal(await incoming.locator('[data-remove-answer]').count(),0);
    assert.equal(await byText(member,other).locator('[data-remove-question]').count(),0);
    await member.setViewportSize({width:320,height:660});
    await layout(member);
    console.log('PASS 답변 동의·전화번호 차단, 작성자별 답변 권한, 320·390·1440px 가로 넘침 없음');

    stage='답변 삭제 취소와 확정';
    await reader.bringToFront();
    const deleteReply=reply.locator('[data-remove-answer]');
    await remove(reader,deleteReply,false);
    assert.ok(await reply.isVisible());
    await remove(reader,deleteReply);
    assert.equal((await refresh(member)).find(row=>row.text===question).answers.length,0);
    await incoming.waitFor({state:'hidden'});
    stage='작성한 질문만 삭제';
    await remove(member,byText(member,question).locator('[data-remove-question]'));
    const remaining=await refresh(reader);
    assert.equal(remaining.length,1);
    assert.equal(remaining[0].text,other);
    await first.waitFor({state:'hidden'});
    console.log('PASS 답변 삭제 취소·확정, 자기 질문 삭제, 다른 회원에게 변경 반영');

    // 닫을 때 비공개 초안은 사라지고, 같은 로그인으로 다시 열어도 복원되지 않아야 합니다.
    stage='창 닫기와 재진입';
    await reader.fill('#questionText','공개하지 않고 닫을 임시 메모');
    await reader.keyboard.press('Escape');
    await reader.waitForSelector('#questionsDialog',{state:'detached'});
    await reader.click('#toQuestions');
    await byText(reader,other).waitFor();
    assert.equal(await reader.inputValue('#questionText'),'');
    await reader.click('#questionsClose');
    await reader.waitForSelector('#questionsDialog',{state:'detached'});
    stage='로그아웃 후 다시 로그인';
    await reader.click('#logout');
    await ready(reader);
    assert.ok(await reader.isHidden('#toQuestions'));
    await reader.click('#closeAccount');
    await enter(reader,false);
    await byText(reader,other).waitFor();
    await remove(reader,byText(reader,other).locator('[data-remove-question]'));
    assert.equal((await refresh(member)).length,0);
    assert.deepEqual(writes.filter(([,status])=>status>=400),[['removePost',403]]);
    const saved=writes.filter(([,status])=>status>=200&&status<300);
    assert.deepEqual(saved.map(([action])=>action),['ask','ask','answer','removePost','removePost','removePost']);
    assert.deepEqual(test.errors,[]);
    console.log('PASS 닫은 초안 제거, 회원 화면에서 다시 열기, 재로그인 후 질문 관리');
  }finally{await test.close()}
}
check().catch(error=>{
  // 로그에 게시물이나 계정 정보를 남기지 않고 멈춘 단계와 코드 위치만 기록합니다.
  console.error('Q&A 검사 중단',stage,error.name,error.stack?.match(/check-questions\.cjs:\d+/)?.[0]);
  process.exitCode=1;
});
