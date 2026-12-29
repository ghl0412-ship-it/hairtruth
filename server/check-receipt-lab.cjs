'use strict';
const assert=require('node:assert/strict');
const {openLab}=require('./receipt-lab.cjs');
const {sharp}=require('./app.cjs');

// 설치된 Chrome에서 프로그램이 만든 사본만 검사한다. 파일 저장·화면 캡처·외부 호출이 없다.
(async()=>{
  const {sample}=await import('./care-samples.mjs');
  async function fake(index,format){
    const {pixels,width,height}=sample(index);
    const buffer=await sharp(Buffer.from(pixels),{raw:{width,height,channels:1}})[format]().toBuffer();
    return {name:'fixture-only.'+format,mimeType:'image/'+format,buffer};
  }
  const png=await fake(0,'png'),jpeg=await fake(1,'jpeg');
  const blank={...png,buffer:await sharp({create:{width:400,height:400,channels:3,background:'#fff'}}).png().toBuffer()};
  const {browser,page,attempted}=await openLab({viewport:{width:320,height:780}});
  const problems=[];
  try{
    page.setDefaultTimeout(7000);
    for(const event of ['pageerror','request','popup','download','console'])page.on(event,()=>problems.push(event));
    assert.equal(page.url(),'about:blank');
    assert.ok(await page.evaluate(()=>!navigator.onLine));
    const source=await page.locator('meta[http-equiv]').getAttribute('content');
    assert.match(source,/connect-src 'none'/);
    assert.match(source,/script-src 'sha256-/);
    const fits=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    const empty=async()=>{
      for(const field of ['#kind','#day','#won','#file'])assert.ok(await page.inputValue(field)==='');
      assert.ok(!await page.isChecked('#clean'));
      assert.equal(await page.locator('canvas,img').count(),0);
      assert.ok(await page.evaluate(()=>!document.body.innerText.includes('fixture-only')));
    };
    const enter=async(kind='clinic',date='2026-01-15',amount='10,000')=>{
      await page.selectOption('#kind',kind);
      await page.fill('#day',date);
      await page.fill('#won',amount);
    };
    const send=async file=>{
      await page.check('#clean');
      const pending=page.waitForEvent('filechooser');
      await page.click('#choose');
      await (await pending).setFiles(file);
      await page.waitForSelector('#entry:enabled');
      await empty();await fits();
    };
    const check=async(expected)=>{
      const actual=await page.locator('#all td').allTextContents();
      assert.deepEqual(actual.map(Number),expected);
      assert.equal(await page.textContent('#count'),expected.reduce((a,b)=>a+b,0)+'장');
    };
    await fits();await check([0,0,0]);
    await enter();
    await page.setInputFiles('#file',png);
    await check([0,0,0]);
    assert.equal(await page.inputValue('#file'),'');
    await page.check('#clean');
    await page.fill('#won','1,01');
    assert.ok(await page.locator('#won').evaluate(el=>!el.validity.valid));
    await page.click('#clear');await empty();
    await enter();await send(png);await check([1,0,0]);
    await page.setViewportSize({width:1440,height:900});
    await enter('pharmacy','2026-02-28','24500');await send(jpeg);await check([2,0,0]);
    console.log('PASS 개인정보 가림 확인·정답 입력 필수, 320px·1440px 가상 PNG와 JPG 비교 후 입력·파일 비움');
    await enter('clinic','2026-01-15','20000');await send(png);await check([2,1,0]);
    await enter();await send(blank);await check([2,1,1]);
    assert.deepEqual((await page.locator('#stats td').allTextContents()).map(Number),[3,0,1,3,0,1,2,1,1]);
    await enter();await send({...png,buffer:Buffer.alloc(50)});await check([2,1,1]);
    assert.ok(await page.isVisible('#status.error'));
    console.log('PASS 여러 건 집계, 불일치·보류 구분, 깨진 파일 제외');
    // 디코딩 도중에 전부 지우면 뒤늦게 성공한 결과도 버려야 한다.
    await page.evaluate(()=>{
      const original=File.prototype.arrayBuffer;
      File.prototype.arrayBuffer=async function(){
        await new Promise(resolve=>{window.releaseRead=resolve});
        return original.call(this);
      };
    });
    await enter();await page.check('#clean');await page.setInputFiles('#file',png);
    await page.waitForSelector('#entry:disabled');
    await page.click('#wipe');await page.evaluate(()=>window.releaseRead());
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    await empty();await check([0,0,0]);
    await page.clock.install();
    await enter();await page.clock.fastForward(300001);await empty();
    assert.match(await page.textContent('#status'),/5분/);
    assert.equal(attempted(),0);
    assert.deepEqual(problems,[]);
    console.log('PASS 인터넷 차단·요청 0건, 도중 초기화와 5분 미사용 시 지우기');
  }finally{await browser.close()}
})().catch(e=>{
  console.error('오프라인 검사 실패',e.name,String(e.stack).match(/(?:check-)?receipt-lab\.cjs:\d+/g));
  process.exitCode=1;
});
