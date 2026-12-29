'use strict';
// 검수 전에는 모델을 요청하지 않는다. 가상 영수증을 사용해 실제 Chrome에서 한 번 읽고 종료한다.
const assert=require('node:assert/strict');
const {previewReviewer}=require('./preview-reviewer.cjs');
const {render,cases}=require('./check-care-print.cjs');
async function testReader(){
  const t=await previewReviewer({viewport:{width:390,height:844}});
  const s=t.staff;
  let workers=0,outside=0;
  s.context().on('request',req=>{
    const url=new URL(req.url());
    if(url.pathname==='/receipt-korean-v1.js')workers++;
    if(!['hairtruth.invalid','aaaaaaaaaaaaaaaaaaaa.supabase.co'].includes(url.hostname)&&url.protocol==='https:')outside++;
  });
  try{
    await s.click('#queue .inspect');
    await s.waitForSelector('#readKorean');
    assert.equal(workers,0);
    // 첫 판독이 비어 있는 상황을 만들고, 수납금액과 진료비 총액을 혼동하지 않는지 점검한다.
    const {image}=await render(cases[0],'print');
    await s.evaluate(async bytes=>{
      const c=document.getElementById('evidence'),pic=await createImageBitmap(new Blob([new Uint8Array(bytes)],{type:'image/png'}));
      c.width=pic.width;c.height=pic.height;
      c.getContext('2d').drawImage(pic,0,0);
      pic.close();
    },Array.from(image));
    await s.fill('#total','');
    await s.fill('#reviewMonth','');
    await s.check('#checked');
    await s.click('#readKorean');
    await s.waitForSelector('#readKorean:enabled');
    assert.equal(workers,1);
    assert.match(await s.innerText('.readTools'),/23,400원.*2025-12-31/);
    assert.equal(await s.inputValue('#total'),'');
    await s.click('#applyKorean');
    assert.equal(await s.inputValue('#total'),'23,400');
    assert.equal(await s.inputValue('#reviewMonth'),'2025-12');
    assert.equal(await s.isChecked('#checked'),false);
    console.log('PASS 한국어 모델 요청 1회, 수납액·결제일 후보 분리, 빈칸만 적용, 확인란 초기화');
    // 이미 직접 바꾼 금액이 다르면 후보를 다시 읽어도 덮어쓰지 않는다.
    await s.fill('#total','50000');
    await s.check('#checked');
    await s.click('#readKorean');
    await s.waitForSelector('#readKorean:enabled');
    // 금액이 다르다는 안내를 본 다음 직접 확인하기 전에는 승인할 수 없어야 한다.
    assert.equal(await s.isChecked('#checked'),false);
    assert.equal(await s.isEnabled('#checked'),true);
    assert.match(await s.innerText('.readTools'),/달라요/);
    assert.equal(await s.inputValue('#total'),'50,000');
    assert.equal(await s.isVisible('#applyKorean'),false);
    for(const width of [320,390,1366]){
      await s.setViewportSize({width,height:850});
      assert.ok(await s.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    }
    await s.click('#readKorean');
    await s.click('#closeCase');
    await s.waitForTimeout(550);
    assert.equal(await s.textContent('.readTools span'),'');
    assert.equal(await s.inputValue('#total'),'');
    assert.equal(outside,0);
    assert.deepEqual(t.errors,[]);
    console.log('PASS 금액 충돌 시 덮어쓰기 차단, 사진 닫은 뒤 입력·후보 삭제, 외부 인식 요청 없음');
  }finally{await t.close()}
}
testReader().catch(error=>{
  console.error('검수 보조 확인 실패',error.name,error.stack?.match(/check-reader-ui\.cjs:\d+/)?.[0]||'화면 준비');
  if(error.name==='AssertionError'&&typeof error.actual==='string')console.error(error.actual.slice(0,100));
  process.exitCode=1;
});
