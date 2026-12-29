'use strict';
// 한 번 실행할 때마다 새 연습 계정과 임시 DB를 쓴다. 실제 사이트 주소나 파일 경로를 받지 않는다.
const assert=require('node:assert/strict');
const {practice}=require('./user-test.cjs');
const local='https://hairtruth.invalid/account.html';
const pending='#items article[data-state="pending"]';

// 연습 전용 주소, 화면 표시, 역할 전환 차단을 함께 확인하고 나서만 단추를 누른다.
async function guard(page){
  assert.equal(page.url(),local);
  assert.equal(await page.locator('html.practice').count(),1);
  assert.equal(await page.locator('#switchRole').count(),0);
}
async function press(page,selector){
  await guard(page);
  await page.click(selector);
  await page.waitForSelector('#controls:not([inert])');
  assert.equal(await page.isVisible('#message.error'),false);
}

// 임의로 만든 연습 계정으로 가입하고 다시 로그인한다. 암호·복구 코드는 읽거나 출력하지 않는다.
async function join(member){
  await guard(member);
  // 자동 가입에 걸리는 동안 복구 코드나 가입 양식이 잠깐씩 보이지 않게 한다.
  await member.evaluate(()=>{
    const cover=document.createElement('div');
    cover.id='preparingTry';
    cover.setAttribute('role','status');
    cover.textContent='헤어트루스 회원 체험을 준비하고 있어요.';
    Object.assign(cover.style,{position:'fixed',inset:'0',zIndex:'9999',display:'grid',placeItems:'center',
      background:'var(--cream)',color:'var(--ink)',pointerEvents:'none'});
    document.body.append(cover);
  });
  await press(member,'#practiceFill');
  await member.selectOption('#ageBand','adult');
  for(const id of ['terms','privacy'])await member.check('#'+id);
  await press(member,'#submit');
  await press(member,'#saved');
  await press(member,'#logout');
  await press(member,'#login');
  await press(member,'#practiceFill');
  await press(member,'#submit');
  await member.waitForSelector('#member');
  await press(member,'#toUpload');
}

// 임시 검수자는 같은 연습 자료에 대기 중인 한 건만 확인한다. 회원에게 검수 권한은 주지 않는다.
async function approve(member,staff){
  await guard(member);
  await guard(staff);
  assert.equal(await member.locator(pending+':visible').count(),1);
  const id=await member.getAttribute(pending,'data-id');
  assert.ok(id);
  if(await staff.isVisible('#verifyForm')){
    // 오래 고민하는 동안 검수 화면이 잠겼다면 연습용 인증을 다시 거친다.
    assert.ok(await staff.evaluate(()=>window.verifyPracticeStaff()));
  }
  await press(staff,'#queueRefresh');
  assert.equal(await staff.locator('#queue .inspect').count(),1);
  assert.equal(await staff.getAttribute('#queue article','data-id'),id);
  await press(staff,'#queue .inspect');
  const clinic=await staff.inputValue('#reviewClinic');
  try{
    // 금액과 월은 프로그램이 그린 진찰비 견본에만 해당한다. 지워진 칸도 견본 기준으로 채운다.
    assert.match(clinic,/^\d+$/);
    for(const [field,value] of [['#reviewMonth','2026-01'],['#total','10000']]){
      if(!await staff.inputValue(field))await staff.fill(field,value);
      assert.equal((await staff.inputValue(field)).replaceAll(',',''),value);
    }
    await staff.selectOption('#visitType','consult');
    await staff.check('#checked');
    await press(staff,'#approve');
  }finally{
    if(await staff.isVisible('#case'))await staff.click('#closeCase');
  }
  await press(member,'#toHistory');
  assert.equal(await member.getAttribute('#items article[data-state="approved"]','data-id'),id);
  await press(member,'#toCompare');
  // 체험 전에 다른 병원을 검색해 두었어도 방금 승인한 한 건의 결과가 바로 보이게 한다.
  const search=member.locator('#clinicSearch');
  if(await search.inputValue())await search.fill('');
  const chosen=member.locator('[data-compare-id="'+clinic+'"]');
  if(await chosen.getAttribute('aria-pressed')!=='true'){
    if(await member.isEnabled('#comparisonClear'))await press(member,'#comparisonClear');
    await chosen.click();
  }
  await member.waitForSelector('#comparison [data-entry]');
  // 휴대폰에서는 병원 여섯 곳 아래로 내려가지 않아도 금액과 후기를 볼 수 있다.
  if(await member.isVisible('#comparison .cp-jump'))await member.click('#comparison .cp-jump');
}

// 연습용 화면의 기존 문구와 버튼만 이용한다. 실제 서비스의 접수·동의·공개 방식은 바꾸지 않는다.
function decorate(){
  if(location.href!=='https://hairtruth.invalid/account.html'||window.top!==window)return;
  function setup(){
    const get=id=>document.getElementById(id);
    if(!document.querySelector('html.practice #practiceSample')||get('switchRole'))return;
    document.title='헤어트루스 · 회원 혼자 체험';
    document.querySelector('.bar [data-service]').textContent='체험용 · 실제 정보 입력 금지';
    // 한 건만 연습하므로 같은 주의 문구와 후기 본문을 두 곳에 반복하지 않는다.
    document.querySelector('.bar span:not([data-service])')?.remove();
    document.querySelector('.moreReviews').hidden=true;
    const lead=document.querySelector('.receiptLead .introText');
    const hint=document.querySelector('.receiptLead .fileHint');
    hint.textContent='회원 탭을 닫으면 체험 기록이 지워져요.';
    hint.style.display='block';
    // 견본에는 이름이나 연락처가 없다. 빈 곳을 억지로 가리지 않아도 된다는 점을 알려 준다.
    get('maskHelp').textContent='가릴 개인정보가 없는 견본이에요. 병원은 한 곳을 골라 주세요.';
    get('maskAdvice').textContent='결제일과 결제금액은 가리지 마세요.';
    get('masked').nextElementSibling.textContent='개인정보가 없는지 확인했습니다.';
    get('uploadReview').placeholder='예시) 진료 전에 비용을 설명해 주셨어요.';
    const sample=get('practiceSample');
    const choose=sample.onclick;
    // 한 장을 이미 접수했다면 같은 사진을 중복 접수하는 대신 기존 건으로 돌아간다.
    function guide(){
      const row=get('items').querySelector('article');
      lead.textContent=row?'내역에서 후기와 검수 상태를 확인해 보세요.':'가상 영수증 한 장으로 후기 작성부터 병원별 비교까지 해 보세요.';
      sample.textContent=row?'내 접수 내역 보기':'가상 영수증 불러오기';
      // 다른 상태만 보도록 골라 둔 경우에도 기본 내역으로 돌아간다.
      sample.onclick=row?()=>get('showAllReceipts').click():choose;
      const editor=row?.querySelector('.reviewDraft');
      if(editor)editor.open=true;
      if(row?.dataset.state!=='pending'||get('tryApproval'))return;
      const button=document.createElement('button');
      button.type='button';
      button.className='primary';
      button.id='tryApproval';
      button.textContent='연습 승인 후 비교 보기';
      button.onclick=async()=>{
        button.disabled=true;
        button.textContent='연습 영수증 확인 중…';
        try{
          if(await window.approvePracticeReceipt())return;
        }catch{/* 연습 창이 닫혔거나 연결이 끊긴 경우 아래의 안내로 돌아간다. */}
        button.disabled=false;
        button.textContent='잠시 후 연습 승인 다시 시도';
      };
      row.append(button);
    }
    new MutationObserver(guide).observe(get('items'),{childList:true});
    guide();
    get('preparingTry')?.remove();
    // 새로고침으로 로그인 상태가 끝났을 때는 처음 사용한 연습 계정으로 돌아가게 한다.
    if(get('member').hidden)get('login').click();
  }
  // 새로고침 후에도 연습 계정으로 다시 로그인하면 같은 단추를 쓸 수 있다.
  if(document.readyState==='loading')addEventListener('load',setup,{once:true});
  else setup();
}

// 검수자로 넘기는 정보는 없다. 사용자가 버튼을 연달아 눌러도 한 번만 처리한다.
async function enable(test,checking){
  const {member,staff}=test;
  assert.notEqual(member.context().browser(),staff.context().browser());
  let busy=false;
  await member.exposeFunction('approvePracticeReceipt',async()=>{
    if(busy)return false;
    busy=true;
    try{await approve(member,staff);return true}
    catch(error){
      // 자동 검사에서만 중단된 위치를 남긴다. 폼의 값이나 화면 내용은 출력하지 않는다.
      if(checking&&await member.isVisible(pending).catch(()=>false))
        console.error('연습 검수 중단',error.name,error.stack?.match(/try-member\.cjs:\d+/g));
      return false;
    }
    finally{busy=false}
  });
  await member.addInitScript(decorate);
  await member.evaluate(decorate);
}

// 숨김 창에서도 사람이 보는 순서대로 입력하고, 동의 전·검수 후의 공개 상태를 확인한다.
async function check({member:m,errors}){
  const review='진찰 전에 비용을 안내받았어요.';
  assert.equal(m.context().pages().length,1);
  assert.equal(await m.evaluate(()=>typeof window.practiceSwitch),'undefined');
  assert.equal(await m.isVisible('#file'),false);
  assert.equal(await m.isVisible('#review'),false);
  assert.equal(await m.locator('#preparingTry').count(),0);
  assert.ok(await m.isVisible('.receiptLead .fileHint'));
  assert.equal(await m.locator('#items article').count(),0);
  assert.equal(await m.evaluate(()=>window.approvePracticeReceipt()),false);
  for(const width of [1366,320,390]){
    await m.setViewportSize({width,height:850});
    assert.ok(await m.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
  await press(m,'#practiceSample');
  await m.waitForSelector('#upload');
  await m.selectOption('#clinic','2');
  await m.fill('#uploadReview',review);
  for(const id of ['masked','consent','sensitive'])await m.check('#'+id);
  await press(m,'#send');
  assert.ok(await m.isVisible('#items .reviewText'));
  assert.equal(await m.inputValue('#items .reviewText'),review);
  assert.equal(await m.isChecked('#items .share'),false);
  assert.equal(await m.locator('#tryApproval').count(),0);
  for(const field of ['.share','.priceConsent'])await m.check('#items '+field);
  await press(m,'#items .feedback');
  await m.waitForSelector('#tryApproval');
  // 대기 건이 보이지 않게 필터를 바꾼 뒤 체험 시작 버튼으로 다시 찾을 수 있는지 확인한다.
  await m.selectOption('#historyFilter','approved');
  assert.equal(await m.isVisible('#tryApproval'),false);
  await press(m,'#toUpload');
  await press(m,'#practiceSample');
  await m.waitForSelector('#tryApproval');
  assert.ok(await m.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await press(m,'#toCompare');
  assert.ok(!(await m.innerText('#comparison')).includes(review));
  // 다른 병원 두 곳을 고르고 검색 결과가 없는 상태로 나간 회원도 자기 결과를 찾을 수 있어야 한다.
  for(const clinic of [1,3])await press(m,'[data-compare-id="'+clinic+'"]');
  await m.fill('#clinicSearch','검색에없는곳');
  await press(m,'#toHistory');
  await m.click('#tryApproval');
  // 화면 이동 직후에도 비용 목록을 불러오는 중일 수 있어 새 항목이 표시될 때까지 기다린다.
  await m.waitForSelector('#comparison [data-entry], #tryApproval:enabled',{timeout:90000});
  assert.ok(await m.isVisible('#comparison [data-entry]'));
  await m.waitForFunction(()=>{
    const entry=document.querySelector('#comparison [data-entry]');
    return entry&&entry.getBoundingClientRect().top>=0&&entry.getBoundingClientRect().bottom<=innerHeight;
  });
  assert.equal(await m.inputValue('#clinicSearch'),'');
  assert.equal(await m.isVisible('.moreReviews'),false);
  const text=await m.innerText('#comparison');
  assert.ok(text.includes('10,000원')&&text.includes(review));
  await press(m,'#toHistory');
  assert.equal(await m.locator('#items article[data-state="approved"]').count(),1);
  assert.equal(await m.locator('#tryApproval,.showPhoto').count(),0);
  // 같은 탭의 새로고침은 새 체험이 아니다. 다시 로그인해 중복 접수 안내와 공개 철회까지 확인한다.
  await m.reload();
  await press(m,'#practiceFill');
  await press(m,'#submit');
  assert.equal(await m.innerText('#practiceSample'),'내 접수 내역 보기');
  await press(m,'#practiceSample');
  m.once('dialog',dialog=>dialog.accept());
  await press(m,'#items .unshare');
  await press(m,'#toCompare');
  assert.equal(await m.locator('#comparison [data-entry]').count(),0);
  assert.ok(!(await m.innerText('#comparison')).includes(review));
  assert.equal(errors.length,0);
}

async function main(){
  const headless=process.argv[2]==='--check';
  if(process.argv.length>(headless?3:2))throw Error('실행 옵션을 확인해 주세요.');
  console.log('회원 체험을 준비하고 있어요. 실제 정보를 입력하지 마세요.');
  const test=await practice({solo:true,headless});
  try{
    await join(test.member);
    await enable(test,headless);
    if(headless){
      await check(test);
      console.log('PASS 회원 전용 창, 가입·로그인, 가상 영수증과 후기, 비공개 접수, 연습 승인, 병원별 비교');
    }else{
      console.log('가상 영수증을 불러와 시작하세요. 회원 탭을 닫으면 연습 기록이 지워져요.');
      if(!test.member.isClosed())await new Promise(resolve=>test.member.once('close',resolve));
    }
  }finally{await test.close()}
}
// 계정·후기 내용은 출력하지 않고, 개발자가 확인할 줄 번호만 남긴다.
if(require.main===module)main().catch(error=>{
  const line=error.stack?.match(/try-member\.cjs:\d+/)?.[0];
  console.error('회원 체험을 마치지 못했어요. 연습 창을 닫고 다시 실행하세요.',line,error.name);
  process.exitCode=1;
});
