'use strict';
// 아래 검사는 개인 파일을 읽지 않는다. 공개 비용표 실측은 별도 명령으로 실행한다.
const assert=require('node:assert/strict');
const {openReal}=require('./real-receipt.cjs');
const {readArea}=require('./check-public-receipts.cjs');
const {render,cases}=require('./check-care-print.cjs');
let stage='실행';
async function check(){
  const t=await openReal({viewport:{width:1366,height:880}});
  const p=t.page;
  const problems=[];
  try{
    for(const event of ['pageerror','request','popup','download','console'])p.on(event,()=>problems.push(event));
    assert.equal(await p.evaluate(()=>navigator.onLine),false);
    const {image}=await render(cases[0],'print');
    const load=async()=>{
      await p.setInputFiles('#file',{name:'private-test-only.png',mimeType:'image/png',buffer:image});
      await p.waitForSelector('#work:visible');
      assert.equal(await p.inputValue('#file'),'');
      assert.doesNotMatch(await p.innerText('body'),/private-test-only/);
    };
    const empty=async()=>{
      assert.ok(await p.isVisible('#start'));
      assert.equal(await p.inputValue('#file'),'');
      for(const id of ['#total','#reviewMonth'])assert.equal(await p.inputValue(id),'');
      assert.equal(await p.isChecked('#checked'),false);
      assert.equal(await p.innerText('.readTools span'),'');
      assert.ok(await p.evaluate(()=>[...document.querySelectorAll('canvas')].every(c=>c.width===1&&c.height===1)));
    };
    stage='파일 형식';
    await p.setInputFiles('#file',{name:'private-test-only.pdf',mimeType:'application/pdf',buffer:Buffer.from('blank')});
    await p.waitForFunction(()=>document.getElementById('message').textContent.includes('PNG'));
    await empty();
    stage='결제일';
    await load();
    const date=await readArea(p,{w:620,h:470,area:[307,175,204,44]},true);
    assert.equal(date,'선택한 숫자 2025-12-31');
    // 확대본을 옮겨 적기 시작하면 적용 버튼만 사라져야 한다.
    await p.fill('#reviewMonth','2025-12');
    assert.ok(await p.isVisible('.readSnippet'));
    assert.ok(await p.isHidden('#applyKorean'));
    await p.fill('#reviewMonth','');
    assert.equal(await readArea(p,{w:620,h:470,area:[307,175,204,44]},true),'선택한 숫자 2025-12-31');
    await p.click('#applyKorean');
    assert.equal(await p.inputValue('#reviewMonth'),'2025-12');
    assert.equal(await p.inputValue('#total'),'');
    stage='손으로 확인';
    await p.fill('#total','23400');
    await p.check('#checked');
    assert.ok(await p.isEnabled('#complete'));
    // 확인을 끝낸 뒤 다시 읽기를 시작하면 새 결과를 보고 다시 확인해야 한다.
    await p.click('#readKorean');
    await p.waitForSelector('#readKorean:enabled',{timeout:37000});
    assert.equal(await p.isChecked('#checked'),false);
    assert.ok(await p.isDisabled('#complete'));
    await p.check('#checked');
    await p.fill('#total','23401');
    assert.equal(await p.isChecked('#checked'),false);
    await p.fill('#total','23400');
    await p.check('#checked');
    await p.click('#complete');
    await empty();
    console.log('PASS 숫자 선택 후 결제 월만 적용, 재입력 시 확인 취소, 완료 후 사본·입력·체크 초기화');
    stage='화면 폭과 편집';
    await load();
    for(const width of [320,390,1366]){
      await p.setViewportSize({width,height:900});
      await p.click('#selectReading');
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await p.keyboard.press('Escape');
      assert.equal(await p.isVisible('#chooseReading'),false);
    }
    await p.click('#cover');
    assert.equal(await p.isVisible('#readKorean'),false);
    const area=await p.locator('#evidence').boundingBox();
    await p.mouse.move(area.x+25,area.y+25);
    await p.mouse.down();
    await p.mouse.move(area.x+160,area.y+62);
    await p.mouse.up();
    await p.click('#cover');
    await p.click('#rotate');
    assert.equal(await p.locator('#evidence').evaluate(c=>c.width),470);
    await p.click('#discard');
    await empty();
    // 인식 도중 화면을 떠나면 결과가 다시 나타나거나 다른 사진에 적용되지 않아야 한다.
    stage='인식 도중 닫기';
    await load();
    await p.click('#readKorean');
    await p.click('#discard');
    await p.waitForTimeout(500);
    await empty();
    stage='탭 이동';
    await load();
    await p.fill('#total','12730');
    await p.evaluate(()=>{
      Object.defineProperty(document,'hidden',{value:true,configurable:true});
      document.dispatchEvent(new Event('visibilitychange'));
      delete document.hidden;
    });
    await empty();
    stage='시간 초과';
    await p.clock.install();
    await load();
    await p.clock.fastForward(300100);
    await empty();
    assert.deepEqual(problems,[]);
    assert.equal(t.attempted(),0);
    assert.equal(p.context().pages().length,1);
    console.log('PASS 형식 거절, 3가지 화면 폭, 가리기·회전, 읽는 도중 폐기·탭 숨김·5분 초기화, 외부 요청 0건');
  }finally{await t.browser.close()}
}
check().catch(e=>{
  console.error('PC 확인창 검사 실패',stage,e.name,e.stack?.match(/check-real-receipt\.cjs:\d+/)?.[0]);
  if(e.name==='AssertionError'&&typeof e.actual==='string')console.error(e.actual.slice(0,85));
  process.exitCode=1;
});
