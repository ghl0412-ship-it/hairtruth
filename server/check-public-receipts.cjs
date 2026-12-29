'use strict';
// 선택 검사다. 사용자가 고른 사적 영수증을 읽지 않고, 원본 확인값이 맞는 공개 비용표만 사용한다.
// 좌표는 사람이 합계 줄을 찾아 드래그하는 동작만 재현한다. 인식기와 실제 회원 화면에는 들어가지 않는다.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {openReal}=require('./real-receipt.cjs');
const {previewReviewer}=require('./preview-reviewer.cjs');
const rows=[
  {name:'피부과',w:828,h:363,area:[740,293,82,26],value:'23,720'},
  {name:'약국',w:288,h:224,area:[185,199,66,16],value:'89,300'},
  {name:'병원',w:217,h:260,area:[146,222,66,15],value:'896,860'}
];
// 프로그램에는 합계 위치를 알려 주지 않는다. 확대 후 숫자가 화면 안에 들어왔는지만 대조한다.
async function checkColumn(page,item){
  const original=page.viewportSize();
  // 두 화면에 공통으로 있는 사진창을 기준으로 확대 버튼을 찾는다. 선택 방법과 화면 종류는 무관하다.
  const button='#zoom, .evidenceTitle button[aria-controls="receiptViewer"]';
  assert.equal(await page.locator(button).count(),1);
  try{
    for(const width of [390,1380]){
      await page.setViewportSize({width,height:width===390?844:980});
      await page.click(button);
      const shown=await page.locator('#evidence').evaluate((canvas,{w,h,area})=>{
        const frame=canvas.closest('.evidenceBox').getBoundingClientRect();
        const image=canvas.getBoundingClientRect(),[x,y,a,b]=area;
        const left=image.left+image.width*x/w,top=image.top+image.height*y/h;
        return left>=frame.left&&top>=frame.top&&left+image.width*a/w<=frame.right&&top+image.height*b/h<=frame.bottom;
      },item);
      assert.ok(shown,item.name+' '+width+'px에서 합계가 잘렸습니다.');
      assert.equal(await page.inputValue('#total'),'');
      assert.equal(await page.inputValue('#reviewMonth'),'');
      assert.equal(await page.isChecked('#checked'),false);
      await page.click(button);
    }
    console.log('PASS',item.name,'확대 후 합계 전체 표시, 임의 입력 없음 (390·1380px)');
  }finally{await page.setViewportSize(original)}
}
async function readArea(page,item,day=false,tap=false){
  await page.click('#selectReading');
  if(day)await page.click('#pickReadDay');
  const [x,y,w,h]=item.area;
  // 확대된 화면에서도 같은 납부액이 보이도록 사진창을 이동한다.
  await page.locator('.evidenceBox').evaluate((view,[left,top])=>{
    view.scrollLeft=view.scrollWidth*left-view.clientWidth/2;
    view.scrollTop=view.scrollHeight*top-view.clientHeight/2;
    view.scrollIntoView({block:'center'});
  },[(x+w/2)/item.w,(y+h/2)/item.h]);
  const rect=await page.locator('#evidence').boundingBox();
  const sx=rect.width/item.w,sy=rect.height/item.h;
  if(tap){
    // 금액이 어디에 인쇄됐는지만 알려 준다. 줄의 양 끝은 검수 화면에서 찾는다.
    await page.mouse.click(rect.x+(x+w/2)*sx,rect.y+(y+h/2)*sy);
  }else{
    await page.mouse.move(rect.x+x*sx,rect.y+y*sy);
    await page.mouse.down();
    await page.mouse.move(rect.x+(x+w)*sx,rect.y+(y+h)*sy,{steps:5});
    await page.mouse.up();
  }
  await page.waitForSelector('#readKorean:enabled',{timeout:37000});
  return page.innerText('.readTools span');
}
async function checkTable(page,item,tap){
  await page.waitForSelector('#readKorean:visible');
  await checkColumn(page,item);
  assert.equal(await page.inputValue('#reviewMonth'),'');
  assert.equal(await page.inputValue('#total'),'');
  await page.click('#readKorean');
  await page.waitForSelector('#readKorean:enabled',{timeout:37000});
  const text=await page.innerText('.readTools span');
  // 시간 초과나 실행 오류는 정상적인 판독 보류로 세지 않는다.
  if(text.includes('후보'))assert.equal(text,'후보 '+item.value+'원');
  else assert.match(text,/^읽기 어려워요/);
  console.log(item.name,'전체 읽기',text.includes('후보')?'일치':'보류');
  const reading=await readArea(page,item,false,tap);
  assert.equal(reading,'선택한 숫자 '+item.value+'원');
  assert.ok(await page.isVisible('.readSnippet'));
  assert.equal(await page.inputValue('#total'),'');
  await page.click('#applyKorean');
  assert.equal(await page.isVisible('.readSnippet'),false);
  assert.equal(await page.inputValue('#total'),item.value);
  assert.equal(await page.inputValue('#reviewMonth'),'');
  assert.equal(await page.isChecked('#checked'),false);
  console.log('PASS',item.name,'구역 선택 후 합계 일치, 결제 월 추정 없음, 자동 확인 없음');
}
async function offline(){
  const {sample,compact}=require('./review-references.cjs').prepareExamples({exec:()=>{}});
  // 질병관리청 공개 안내문의 10쪽 비용표. 홈페이지나 Git에는 이미지를 넣지 않는다.
  const third=fs.readFileSync(path.join(__dirname,'..','..','work','ht-field-sources','kdca-bill.png'));
  assert.equal(crypto.createHash('sha256').update(third).digest('hex'),'873331cbe3cf6842c17c619bb96829920a10d5c441935c2fd6c3d71acbad2554');
  // 숭실대 안내서 8쪽에서 수납 날짜와 시각만 떼어 낸 사본이다. 원본 페이지와 회원 자료는 읽지 않는다.
  const stamp=fs.readFileSync(path.join(__dirname,'..','..','work','ht-field-sources','paid-day.png'));
  assert.equal(crypto.createHash('sha256').update(stamp).digest('hex'),'10ffe4922a2e3d94cd7bb44a060167757dda42ebd26e8630b9f4cd5b71d7f5f1');
  const t=await openReal({viewport:{width:1380,height:980}});
  const p=t.page;
  try{
    for(const [i,buffer] of [sample,compact,third].entries()){
      await p.setInputFiles('#file',{name:'reference.png',mimeType:'image/png',buffer});
      await p.waitForSelector('#work:visible');
      await checkTable(p,rows[i],true);
      assert.equal(await p.isEnabled('#complete'),false);
      await p.click('#discard');
      assert.equal(await p.inputValue('#total'),'');
    }
    // 낮은 해상도에서는 보류를 허용한다. 다른 날짜나 임의의 금액이 나오면 실패다.
    await p.setInputFiles('#file',{name:'reference.png',mimeType:'image/png',buffer:stamp});
    await p.waitForSelector('#work:visible');
    const reading=await readArea(p,{w:200,h:200,area:[30,92,107,15]},true);
    assert.ok(await p.isVisible('.readSnippet'));
    assert.ok(['선택한 숫자 2019-02-15','숫자가 불분명해요. 직접 입력해 주세요.'].includes(reading));
    assert.equal(await p.inputValue('#reviewMonth'),'');
    assert.equal(await p.inputValue('#total'),'');
    console.log('공개 수납시간 날짜만 선택',reading.startsWith('선택한')?'일치':'보류');
    await p.click('#discard');
    assert.equal(t.attempted(),0);
    console.log('PASS 오프라인 창에 외부 요청 없음');
  }finally{await t.browser.close()}
}
async function review(){
  // 숭실대학교 공개 비용표를 가상 회원이 접수한다. 기존 연습용 정답과 위치 표시를 끈다.
  const t=await previewReviewer({viewport:{width:1380,height:980},reference:true,blind:true});
  const s=t.staff;
  const press=async selector=>{
    await s.click(selector);
    await s.waitForSelector('#controls:not([inert])');
  };
  try{
    for(const [i,item] of rows.slice(0,2).entries()){
      await press('#queue .inspect');
      assert.equal(await s.isVisible('.paidMark'),false);
      assert.match(await s.innerText('#selected'),/예시/);
      await checkTable(s,item);
      await s.check('#checked');
      await press('#approve');
      assert.equal(await s.isVisible('#case'),true);
      assert.match(await s.innerText('#costSummary'),/결제 월/);
      if(!i){
        // 이 날짜는 안내서 하단을 별도로 확인한 사람이 입력한다. 자동 인식 실적으로 세지 않는다.
        await s.fill('#reviewMonth','2019-02');
        await s.selectOption('#visitType','partial');
        await s.check('#checked');
        await press('#approve');
      }else{
        // 약국 비용표에 수납일과 처방 병원이 보이지 않는다. 금액만으로 승인할 수 없다.
        await press('#reject');
        await s.selectOption('#reason','4');
        await s.check('#checked');
        await press('#reject');
      }
      assert.equal(await s.locator('#queue .inspect:visible').count(),1-i);
    }
    assert.deepEqual(t.errors,[]);
    console.log('PASS 정답 미제공, 예시 후기, 결제 월 누락 차단, 수동 확인 후 일부 수납 승인과 확인 불가 반려');
  }finally{await t.close()}
}
module.exports={readArea,checkColumn};
if(require.main===module)offline().then(review).catch(error=>{
  console.error('공개 비용표 검사 실패',error.name,error.stack?.match(/check-public-receipts\.cjs:\d+/)?.[0]);
  if(error.name==='AssertionError'&&typeof error.actual==='string')console.error(error.actual.slice(0,100));
  process.exitCode=1;
});
