'use strict';
// 가상 영수증만 메모리에서 만들어 두 사람의 입력을 차례로 흉내 낸다. 사진 파일을 저장하지 않는다.
const assert=require('node:assert/strict');
const {openLab}=require('./receipt-lab.cjs');
const {sample}=require('./care-samples.mjs');
const {sharp}=require('./app.cjs');
async function fixture(index){
  const {pixels,width,height}=sample(index);
  const buffer=await sharp(Buffer.from(pixels),{raw:{width,height,channels:1}}).png().toBuffer();
  return {name:'example-only.png',mimeType:'image/png',buffer};
}
async function test(){
  const bill=await fixture(0),another=await fixture(1);
  const {page,browser,attempted}=await openLab({viewport:{width:320,height:850}});
  const problems=[];
  try{
    page.setDefaultTimeout(8500);
    for(const event of ['pageerror','request','popup','download','console'])page.on(event,()=>problems.push(event));
    assert.ok(await page.evaluate(()=>!navigator.onLine));
    assert.ok(!await page.isChecked('#paired'));
    // 첫 입력부터 가상 시계로 재야 새로 만들어지는 5분 타이머도 함께 시험할 수 있다.
    await page.clock.install();
    await page.check('#paired');
    const state=async(count,second)=>{
      // 첫 답, 파일 이름, 사진이나 예전 입력칸이 화면에 남지 않았는지도 검사한다.
      await page.waitForSelector('#entry:enabled');
      assert.equal(await page.textContent('#count'),count+'장');
      assert.equal(await page.textContent('#prompt'),second?'두 번째 확인자':'첫 번째 확인자');
      assert.equal(await page.isDisabled('#paired'),second||count>0);
      for(const id of ['#kind','#day','#won','#file'])assert.equal(await page.inputValue(id),'');
      assert.equal(await page.isChecked('#clean'),false);
      assert.equal(await page.locator('canvas,img').count(),0);
      assert.doesNotMatch(await page.locator('body').innerText(),/example-only|other-name|2026-01-15|10,000|10000/);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    };
    const enter=async({kind='clinic',day='2026-01-15',amount='10,000'}={})=>{
      await page.selectOption('#kind',kind);
      await page.fill('#day',day);
      await page.fill('#won',amount);
      await page.check('#clean');
    };
    const send=async(file=bill,values)=>{
      await enter(values);
      const pending=page.waitForEvent('filechooser');
      await page.click('#choose');
      await (await pending).setFiles(file);
      await page.waitForSelector('#entry:enabled');
    };
    await state(0,false);
    await send();await state(0,true);
    await page.focus('#won');await page.keyboard.press('Control+z');
    await state(0,true);
    assert.doesNotMatch(await page.textContent('#status'),/일치|보류|판독 결과/);
    await page.click('#clear');await state(0,false);
    console.log('PASS 기본 모드 유지, 320px 두 번째 입력 전 첫 답과 실행 취소 이력 비움, 도중 취소');

    // 사람이 서로 다르게 읽은 값은 자동 판독의 틀린 답이나 판독 보류로 세지 않는다.
    for(const wrong of [{kind:'card'},{day:'2025-12-01'},{amount:'9900'}]){
      await send();await state(0,true);
      await send(bill,wrong);await state(0,false);
      assert.match(await page.textContent('#status'),/입력이 달라요/);
    }
    await send();await send(another);await state(0,false);
    assert.match(await page.textContent('#status'),/사본이 달라요/);
    await send();await send({...bill,buffer:Buffer.alloc(50)});await state(0,false);
    assert.match(await page.textContent('#status'),/읽지 못해/);
    assert.ok((await page.locator('td').allTextContents()).every(value=>value==='0'));
    console.log('PASS 종류·결제일·실납부액 불일치, 다른 사본과 깨진 사진은 집계에서 제외');

    // 이름만 바꾼 동일 사본은 재집계하지 않는다. 쉼표는 숫자 표기의 차이로 본다.
    await page.setViewportSize({width:1440,height:900});
    await send();await send({...bill,name:'other-name.png'},{amount:'10000'});await state(1,false);
    assert.deepEqual(await page.locator('#all td').allTextContents(),['1','0','0']);
    await page.click('#clear');await send(bill);await state(1,false);
    assert.match(await page.textContent('#status'),/이미 집계/);
    const otherValues={kind:'pharmacy',day:'2026-02-28',amount:'24500'};
    await send(another,otherValues);await state(1,true);
    await send(another,otherValues);await state(2,false);
    assert.deepEqual(await page.locator('#all td').allTextContents(),['2','0','0']);
    console.log('PASS 1440px 두 답이 같을 때만 1건씩 집계, 이름이 다른 중복 사본 차단');

    // 대조가 끝나기 전에 5분이 지나거나 창을 벗어나면 대기 중인 첫 답과 중복 확인값도 버린다.
    await page.clock.fastForward(300001);
    await state(0,false);
    await send();await state(0,true);
    await page.clock.fastForward(300001);
    await state(0,false);
    await send();await state(0,true);
    await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
    await state(0,false);
    await send();await state(0,true);
    await page.click('#wipe');await state(0,false);
    await page.uncheck('#paired');
    assert.equal(await page.textContent('#prompt'),'영수증에 적힌 정보');
    assert.equal(attempted(),0);
    assert.deepEqual(problems,[]);
    console.log('PASS 5분 만료·화면 이탈·전체 초기화 후 첫 사람부터 다시 확인, 외부 요청 0건');
  }finally{await browser.close()}
}
test().catch(error=>{
  // 실제 값을 담을 수 있는 오류 원문을 출력하지 않고 검사 파일의 줄 번호만 표시한다.
  console.error('두 사람 대조 검사 실패',error.name,String(error.stack).match(/check-field-lab\.cjs:\d+/g));
  process.exitCode=1;
});
