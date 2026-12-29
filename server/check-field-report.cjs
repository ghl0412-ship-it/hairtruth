'use strict';
// 오프라인 Chrome에서 프로그램이 만든 가상 자료만 대조한다. 파일 저장, 프린터 출력, 실제 영수증 사용은 없다.
const assert=require('node:assert/strict');
const {openLab}=require('./receipt-lab.cjs');
const {sample}=require('./care-samples.mjs');
const {render,cases}=require('./check-care-print.cjs');
const {sharp}=require('./app.cjs');
const answers=[
  ['clinic','2026-01-15','10000'],['pharmacy','2026-02-28','24500']
];

// 같은 가상 도안 두 개를 손전화로 찍어 다시 전송한 상황을 흉내 낸다.
// 조명 줄무늬와 모서리 그늘, 빛 반사, 여러 번 압축할 때의 글자 손실을 각각 추가한다.
async function fixture(index,condition='base'){
  const {pixels,width,height}=sample(index);
  const raw={width,height,channels:1},gray=Buffer.from(pixels);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const i=y*width+x;
    if(condition==='flicker'){
      const corner=(x/width-.5)**2+(y/height-.5)**2;
      gray[i]=Math.round(gray[i]*(.91-.27*corner+.075*Math.cos(y/6)));
    }
    if(condition==='glare'){
      const light=.84*Math.exp(-(((x-.33*y-200)/34)**2));
      gray[i]=Math.round(gray[i]+light*(255-gray[i]));
    }
    if(condition==='blank')gray[i]=255;
  }
  let image=sharp(gray,{raw});
  if(condition==='relay'){
    const reduced=await image.resize(284).jpeg({quality:45}).toBuffer();
    image=sharp(reduced).resize(400);
  }
  const buffer=await image.jpeg({quality:condition==='relay'?50:88}).toBuffer();
  return {name:'dummy-sensitive-label.jpg',mimeType:'image/jpeg',buffer};
}

async function test(){
  const {browser,page,attempted}=await openLab({viewport:{width:320,height:880}});
  const problems=[];
  try{
    page.setDefaultTimeout(14000);
    for(const event of ['pageerror','request','popup','download','console'])page.on(event,()=>problems.push(event));
    assert.equal(await page.evaluate(()=>navigator.onLine),false);
    await page.clock.install();
    // 인쇄 창 열기 요청만 세고 프린터와 운영체제에는 문서를 보내지 않는다.
    await page.evaluate(()=>{window.printCount=0;window.print=()=>{window.printCount++}});
    const send=async(file,[kind,day,won]=answers[0])=>{
      await page.selectOption('#kind',kind);
      await page.fill('#day',day);
      await page.fill('#won',won);
      await page.check('#clean');
      await page.setInputFiles('#file',file);
      await page.waitForSelector('#entry:enabled');
    };
    const fits=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    const counts=async selector=>(await page.locator(selector+' td').allTextContents()).map(Number);
    const copy=await fixture(0),other=await fixture(1);
    await page.emulateMedia({media:'print'});
    assert.equal((await page.locator('body').innerText()).trim(),'');
    await page.emulateMedia({media:'screen'});
    assert.ok(!await page.isVisible('#report')&&!await page.isVisible('#skip'));
    await page.check('#paired');
    await page.selectOption('#collection','redacted');
    await page.click('#skip');
    assert.match(await page.textContent('#source'),/비식별 사본/);
    assert.ok(await page.isDisabled('#collection'));
    await page.click('#wipe');
    assert.equal(await page.inputValue('#collection'),'practice');
    assert.ok(!await page.isVisible('#report'));
    // 각 제외 이유를 한 번씩 만들고 서로 다른 이유가 중복 계산되지 않는지 확인한다.
    await page.click('#skip');
    await send(copy);
    assert.ok(await page.isDisabled('#print'));
    await page.click('#clear');
    await send(copy);await send(copy,['clinic','2026-01-15','792604']);
    await send(copy);await send(other,answers[1]);
    await send({...copy,buffer:Buffer.alloc(9)});
    await send(copy);await send(copy);
    await send({...copy,name:'duplicate.jpg'});
    // 두 사람이 같은 오답을 입력한 경우와 자동 판독이 값을 내지 못한 경우는 별도로 집계한다.
    // 이 두 가지는 화면 검증용이며 아래의 촬영 조건별 성능에는 섞지 않는다.
    const wrong=['pharmacy','2026-02-28','792604'];
    await send(other,wrong);await send(other,wrong);
    const blank=await fixture(0,'blank');
    await send(blank);await send(blank);
    assert.deepEqual(await counts('#all'),[1,1,1]);
    assert.deepEqual(await page.locator('#reportList dd').allTextContents(),Array(6).fill('1회'));
    assert.equal(await page.textContent('#totals'),'종료한 시도 9회 · 제외 6회 · 비교 3장');
    assert.match(await page.textContent('#results'),/영수증 전체 — 일치 1장 · 불일치 1장 · 보류 1장/);
    await fits();
    // 새 사본의 입력이 도중에 남아 있더라도 인쇄 화면에는 건수와 고정 안내만 나타나야 한다.
    await page.fill('#won','792604');await page.fill('#day','2026-02-28');
    await page.click('#print');
    assert.equal(await page.evaluate(()=>window.printCount),1);
    await page.emulateMedia({media:'print'});
    assert.ok(!await page.isVisible('#compare')&&!await page.isVisible('#status'));
    const paper=await page.locator('body').innerText();
    assert.equal(paper.trim(),(await page.locator('#report').innerText()).trim());
    assert.doesNotMatch(paper,/dummy-sensitive|duplicate|792604|10000|24500|2026|clinic|pharmacy|비식별 사본/);
    assert.match(paper,/가상 자료 · 연습용 결과/);
    assert.match(paper,/제외 6회 · 비교 3장/);
    assert.equal(await page.locator('#report :is(input,canvas,img,select,textarea)').count(),0);
    await page.emulateMedia({media:'screen'});
    await page.clock.fastForward(300001);
    assert.ok(!await page.isVisible('#report'));
    assert.deepEqual(await page.locator('#reportList dd').allTextContents(),Array(6).fill('0회'));
    console.log('PASS 두 사람 전용 집계표, 제외 사유 6종, 일치·불일치·보류 구분, 320px 인쇄 화면에 개별 정보 없음, 5분 후 초기화');

    // 실제 입력과 동일한 브라우저 경로를 거친다. 모두 기존 가상 도안의 변형이므로 실물 정확도로 해석하지 않는다.
    await page.setViewportSize({width:1440,height:900});
    for(const condition of ['flicker','glare','relay']){
      for(const index of [0,1]){
        const file=await fixture(index,condition);
        await send(file,answers[index]);await send(file,answers[index]);
      }
    }
    await fits();
    const result=await counts('#all'),fields=await counts('#stats');
    const sums=[0,1,2].map(i=>fields[i]+fields[i+3]+fields[i+6]);
    console.log('가상 도안 2종 × 조명 줄무늬·빛 반사·이중 압축 / 한 장 기준 일치·불일치·보류',result,'항목 기준',sums);
    assert.equal(result.reduce((a,b)=>a+b,0),6);
    assert.equal(sums.reduce((a,b)=>a+b,0),18);
    assert.equal(sums[1],0);
    assert.ok(result[0]>0);
    // 앞에서는 자료 구분을 고른 뒤 제외 동작만 시험했다. 이번에는 가상 인쇄물로 실제 판독 경로를 확인한다.
    // 두 사람이 똑같이 잘못 적어도 진료일·조제일을 결제일의 정답으로 세면 안 된다.
    await page.click('#wipe');
    await page.selectOption('#collection','redacted');
    for(const day of ['수납일','조제일','진료일']){
      const item=cases.find(row=>row.day===day);
      const {image}=await render(item,'print');
      const file={name:'synthetic-date.png',mimeType:'image/png',buffer:image};
      const sameAnswer=[item.kind,item.date.replaceAll('.','-'),item.value.replace(/\D/g,'')];
      await send(file,sameAnswer);
      await send(file,sameAnswer);
      // 수납일은 하나만 읽고, 다른 두 날짜는 판독 보류로 남겨 두어야 한다.
      assert.match(await page.textContent('#status'),day==='수납일'?/결제일 일치/:/결제일 보류/);
    }
    assert.deepEqual((await counts('#stats')).slice(3,6),[1,0,2]);
    // 설정만 바꾼 합성 시험 기록은 실물 검증 점수에 넣지 않고 곧바로 비운다.
    await page.click('#wipe');
    assert.ok(!await page.isVisible('#report'));
    assert.equal(await page.inputValue('#collection'),'practice');
    console.log('PASS 가상 인쇄물 3장으로 비식별 사본 설정 검사, 수납일 일치, 진료일·조제일 보류');
    assert.equal(attempted(),0);
    assert.deepEqual(problems,[]);
    console.log('PASS 1440px 가상 촬영 대조, 외부 요청·파일 내려받기·새 창 0건');
  }finally{await browser.close()}
}
// 실패 시 사용자 입력이나 파일명이 오류 메시지에 남지 않도록 검사 위치만 보고한다.
test().catch(error=>{
  console.error('익명 집계 검사 실패',error.name,String(error.stack).match(/check-field-report\.cjs:\d+/g));
  process.exitCode=1;
});
