'use strict';
// 창을 띄우지 않고 회원과 검수자 양쪽에서 크롬이 그리는 글자색과 배경색을 대조한다.
// 글 내용이나 접수 번호는 기록하지 않는다. 사진, 그림, 그라데이션은 사람이 따로 확인해야 한다.
const assert=require('node:assert/strict');
const contrast=require('./contrast-ratio.cjs');
const {practice}=require('./user-test.cjs');

function readStyles(){
  // 투명한 배경은 부모의 색이 비쳐 보인다. 바깥쪽부터 안쪽 순서로 합친다.
  function channels(css){
    if(!/^rgba?\(/.test(css))return null;
    const values=css.match(/[\d.]+/g).map(Number);
    return values.length===3?[...values,1]:values;
  }
  const blend=(front,back)=>back.map((v,i)=>front[i]*front[3]+v*(1-front[3]));
  const records=[],unlabelled=[];
  const name=el=>el.tagName.toLowerCase()+(el.id&&!/\d{3}/.test(el.id)?'#'+el.id:el.classList.length?'.'+el.classList[0]:'');
  function add(el,style,suffix){
    const ink=channels(style.color);
    if(!ink)return;
    const layers=[];
    for(let p=el;p;p=p.parentElement){
      const layer=getComputedStyle(p);
      if(layer.backgroundImage!=='none'||layer.opacity!=='1'||layer.clipPath!=='none')return;
      const color=channels(layer.backgroundColor);
      if(!color)return;
      layers.push(color);
      if(color[3]===1)break;
    }
    const bg=layers.reverse().reduce((base,color)=>blend(color,base),[255,255,255]);
    const px=parseFloat(style.fontSize);
    const large=px>=24||(parseInt(style.fontWeight,10)>=700&&px>=56/3);
    records.push({name:name(el)+suffix,ink:blend(ink,bg),bg,large});
  }
  for(const el of document.querySelectorAll('body *')){
    if(!el.getClientRects().length||el.matches(':disabled,option,script,style,canvas')||!el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))continue;
    // 이름이 없는 버튼이나 입력은 키보드나 읽기 도구로 구별하기 어렵다.
    if(el.matches('input,select,textarea,button')&&!el.labels?.length&&!el.getAttribute('aria-label')&&!el.getAttribute('aria-labelledby')&&!(el.matches('button')&&el.textContent.trim()))unlabelled.push(name(el));
    if(el.matches('select,input:not([type=checkbox],[type=radio],[type=file]),textarea')||
       Array.from(el.childNodes).some(n=>n.nodeType===Node.TEXT_NODE&&n.textContent.trim()))add(el,getComputedStyle(el),'');
    if(el.matches(':placeholder-shown')&&el.placeholder)add(el,getComputedStyle(el,'::placeholder'),'::placeholder');
  }
  return {records,unlabelled,overflow:document.documentElement.scrollWidth-innerWidth};
}

async function check(){
  // 한계값을 반올림해 통과시키지 않는다. 검정과 흰색, 같은 색으로 계산기도 먼저 시험한다.
  assert.equal(contrast([0,0,0],[255,255,255]),21);
  assert.equal(contrast([42,42,42],[42,42,42]),1);
  const t=await practice({headless:true,viewport:{width:390,height:860}});
  const {member:m,staff:s}=t;
  let samples=0,states=0;
  const issues=new Set();
  const press=async(page,selector)=>{
    await page.click(selector);
    await page.waitForSelector('#controls:not([inert])');
    assert.equal(await page.isVisible('#message.error'),false,selector);
  };
  async function inspect(page,screen){
    await page.waitForTimeout(240); // 화면 전환 색이 정착한 뒤 검사한다.
    for(const width of [320,390,1366]){
      await page.setViewportSize({width,height:860});
      const {records,unlabelled,overflow}=await page.evaluate(readStyles);
      assert.ok(records.length>0);
      samples+=records.length;
      states++;
      if(overflow>0)issues.add(screen+' '+width+'px 가로 넘침');
      for(const field of unlabelled)issues.add(screen+' 이름 누락 '+field);
      for(const {name,ink,bg,large} of records){
        const ratio=contrast(ink,bg);
        if(ratio<(large?3:4.5))issues.add(screen+' '+name+' '+ratio.toFixed(2)+' '+ink.map(Math.round)+' / '+bg.map(Math.round));
      }
    }
  }
  try{
    await inspect(m,'가입');
    await press(m,'#login');
    await inspect(m,'로그인');
    await press(m,'#signup');
    await press(m,'#practiceFill');
    await m.selectOption('#ageBand','adult');
    for(const id of ['terms','privacy'])await m.check('#'+id);
    await press(m,'#submit');await press(m,'#saved');
    await press(m,'#toUpload');
    await inspect(m,'접수');
    await press(m,'#practiceSample');
    await m.waitForSelector('#upload');
    await m.selectOption('#clinic','2');
    await inspect(m,'가리기');
    await m.fill('#uploadReview','검사하기 전에 금액을 알려 주셨어요.');
    for(const id of ['masked','consent','sensitive'])await m.check('#'+id);
    await press(m,'#send');await inspect(m,'내역');
    await m.check('#items .share');await m.check('#items .priceConsent');
    await press(m,'#items .feedback');await press(m,'#switchRole');
    await s.bringToFront();await press(s,'#queueRefresh');await inspect(s,'검수목록');
    // 대기 목록에는 글의 종류만, 해당 건을 열었을 때에는 직접 쓴 내용이 표시된다.
    assert.doesNotMatch(await s.innerText('#queue'),/검사하기 전에/);
    await press(s,'#queue .inspect');await inspect(s,'검수');
    assert.match(await s.innerText('#selected'),/검사하기 전에/);
    await press(s,'#reject');await inspect(s,'반려');
    await press(s,'.cancelReject');await s.selectOption('#visitType','consult');
    await s.check('#checked');await press(s,'#approve');
    await press(s,'#toCompare');await inspect(s,'비교');
    assert.deepEqual(t.errors,[]);
    console.log('화면과 너비 조합',states,'글자색 대조',samples,'개');
    for(const issue of issues)console.log('확인 필요',issue);
    assert.equal(issues.size,0);
    console.log('PASS 글자 대비·입력 이름·가로 넘침');
  }finally{await t.close()}
}
check().catch(error=>{
  console.error('검사 중단',error.name,error.stack?.match(/check-reading\.cjs:\d+/)?.[0]||'화면 준비');
  process.exitCode=1;
});
