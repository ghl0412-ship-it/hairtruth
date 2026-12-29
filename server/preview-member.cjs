'use strict';
// 이 파일은 연습 창에서만 쓴다. 실제 회원·검수자 계정이나 운영 서버 주소를 받지 않는다.
const {practice}=require('./user-test.cjs');
const {careText}=require('./care-samples.mjs');
const path=require('node:path'),os=require('node:os');
const paths=[__dirname,path.join(os.homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','node')];
const sharp=require(require.resolve('sharp',{paths}));

// 실제 주소로 바뀌었거나 연습 단추가 없으면 작업을 멈춘다.
async function checkPage(page){
  if(page.url()!=='https://hairtruth.invalid/account.html'||!await page.locator('html.practice #switchRole').count())
    throw Error('연습 창 확인 필요');
}
async function ready(page){
  await page.waitForSelector('#controls:not([inert])');
  if(await page.isVisible('#message.error'))throw Error('연습 처리 확인 필요');
}
async function press(page,selector){
  await checkPage(page);
  await page.click(selector);
  try{await ready(page)}catch(error){stage+=' '+selector;throw error}
}

// 한 번 쓰고 지울 연습 계정이다. 암호와 복구 코드는 읽거나 출력하지 않는다.
async function join(member){
  await press(member,'#practiceFill');
  await member.selectOption('#ageBand','adult');
  for(const id of ['terms','privacy'])await member.check('#'+id);
  await press(member,'#submit');
  await press(member,'#saved');
  await member.waitForSelector('#member');
}

// 기존 시험판의 고정 사진은 회원 서버에서 거부한다. 연습판과 같은 글자 도구로
// 다른 달의 약제비 예시를 메모리에만 만든다. PC에서 실제 영수증을 읽지 않는다.
async function pharmacyExample(){
  const width=540,height=480,paper=Buffer.alloc(width*height,255);
  const lines=['가상 자료','약제비 영수증','결제일        2026-02-28','약제비        24,500원','결제금액        24,500원'];
  for(const [i,line] of lines.entries()){
    const row=careText(line,24,.08);
    for(let y=0;y<row.height;y++){
      paper.set(row.pixels.subarray(y*row.width,(y+1)*row.width),(i*90+y+40)*width+40);
    }
  }
  return sharp(paper,{raw:{width,height,channels:1}}).png().toBuffer();
}

// 사용자가 누르는 것과 같은 접수 화면에서 병원과 동의를 선택한다.
async function submit(member,clinic,pharmacy=false){
  await press(member,'#toUpload');
  if(pharmacy){
    const buffer=await pharmacyExample();
    await member.setInputFiles('#file',{name:'practice-pharmacy.png',mimeType:'image/png',buffer});
  }else{
    await member.click('#practiceSample');
  }
  await member.waitForSelector('#upload');
  await ready(member);
  await member.selectOption('#clinic',clinic);
  for(const id of ['masked','consent','sensitive'])await member.check('#'+id);
  await press(member,'#send');
  await press(member,'#toHistory');
}

// 첫 예시만 공개 동의와 검수를 차례로 거친다. 실제 자료가 섞이거나 대기 건수가 다르면 진행하지 않는다.
async function approveExample(member,staff){
  const row='#items [data-state="private"] ';
  // 후기 입력란이 접혀 있으면 사용자가 하는 것처럼 먼저 펼친다.
  const toggle=member.locator(row+'details.reviewDraft:not([open]) summary');
  if(await toggle.count())await toggle.first().click();
  await member.selectOption(row+'.choice','1');
  await member.check(row+'.share');
  await member.check(row+'.priceConsent');
  await press(member,row+'.feedback');
  await press(member,'#switchRole');
  await press(staff,'#queueRefresh');
  if(await staff.locator('#queue .inspect').count()!==1)throw Error('대기 목록 확인 필요');
  await press(staff,'#queue .inspect');
  // 글씨가 붙어 있는 테스트 이미지의 날짜와 금액은 연습용 사진을 만든 값과 대조한다.
  if(await staff.inputValue('#reviewClinic')!=='2')throw Error('예시 병원 확인 필요');
  for(const [field,expected] of [['#reviewMonth','2026-01'],['#total','10000']]){
    if(!await staff.inputValue(field))await staff.fill(field,expected);
    if(await staff.inputValue(field)!==expected)throw Error('예시 금액 확인 필요');
  }
  // 진찰만 받은 견본이므로 이번 결제액만으로 등록한다.
  await staff.selectOption('#visitType','consult');
  await staff.check('#checked');
  await press(staff,'#approve');
  await press(staff,'#switchRole');
  await member.bringToFront();
}

// 가입 직후 화면에만 남은 값이 아닌지 확인하려고 로그아웃한 뒤 다시 로그인한다.
async function verifyMember(member){
  await press(member,'#logout');
  await press(member,'#login');
  await press(member,'#practiceFill');
  await press(member,'#submit');
  await member.waitForSelector('#member');
  if(await member.isVisible('#review')||await member.locator('html.staffPractice').count())throw Error('회원 구분 확인 필요');
  await press(member,'#toHistory');
  for(const state of ['approved','private']){
    const rows=member.locator('#items [data-state="'+state+'"]');
    if(await rows.count()!==1||!await rows.isVisible())throw Error('예시 접수 내역 확인 필요');
  }
  await press(member,'#toCompare');
  if(!(await member.innerText('#comparison')).includes('10,000원'))throw Error('비교 화면 확인 필요');
  await press(member,'#toUpload');
  await member.waitForSelector('#practiceSample');
  await member.bringToFront();
  // 창이 여러 개 열려 있어도 최신 연습 창을 바로 찾을 수 있도록 이름을 다르게 붙인다.
  await member.evaluate(()=>{
    document.title='헤어트루스 · 내 영수증 연습';
    window.scrollTo(0,0);
  });
}

// 자동 화면 검사도 같은 연습 계정과 견본을 쓰도록 준비 과정을 한곳에 모은다.
// 호출하는 곳은 확인을 마친 뒤 반드시 test.close()로 창과 임시 DB를 정리한다.
let stage='준비';
async function previewMember({headless=true,viewport=null}={}){
  // 첫 접수에는 글자 간격이 좁은 예시를 쓴다. 기본 견본은 사용자가 직접 접수할 수 있도록 남긴다.
  let first=true;
  const test=await practice({headless,viewport,compactSample:()=>{const compact=first;first=false;return compact},
    // 오류가 나면 입력값 대신 현재 요청의 이름과 상태만 알려준다.
    afterReply:({reply,action})=>{if(!reply.ok)console.log(action,reply.status);return false}
  });
  const {member,staff}=test;
  try{
    stage='회원가입';
    await checkPage(staff);
    await join(member);
    stage='예시 진료비 접수';
    await submit(member,'2');
    stage='연습 검수';
    await approveExample(member,staff);
    stage='비공개 약제비 접수';
    await submit(member,'1',true);
    stage='재로그인과 세 화면 확인';
    await verifyMember(member);
    if(test.errors.length)throw Error('연습 화면 확인 필요');
    return test;
  }catch(error){await test.close();throw error}
}
module.exports={previewMember};

// --check로 실행하면 보이지 않는 창에서 같은 순서를 검사한 뒤 임시 자료를 바로 지운다.
async function main(){
  const headless=process.argv[2]==='--check';
  if(process.argv.length>(headless?3:2))throw Error('연습 옵션 확인 필요');
  const test=await previewMember({headless});
  const {browser}=test;
  try{
    console.log('PASS 회원 재로그인, 승인 1건과 비공개 1건, 병원별 비교 및 영수증 접수 화면 확인');
    if(headless){
      // 화면 검사에서만 기본 견본을 한 번 더 접수한다. 사용자가 볼 때는 직접 해 볼 수 있게 남긴다.
      stage='기본 견본 추가 접수';
      await submit(test.member,'3');
      if(await test.member.locator('#items article[data-state="private"]').count()!==2||test.errors.length)
        throw Error('추가 접수 내역 확인 필요');
      console.log('PASS 기본 가상 영수증 한 건을 더 접수할 수 있음을 확인');
    }
    if(!headless&&browser.isConnected()){
      console.log('헤어트루스 · 내 영수증 연습 창을 열었어요. 연습 창 전체를 닫으면 임시 자료가 정리돼요.');
      await new Promise(resolve=>browser.once('disconnected',resolve));
    }
  }finally{await test.close()}
}
// 오류가 나더라도 계정이나 요청 본문을 콘솔에 남기지 않는다.
if(require.main===module)main().catch(error=>{
  const line=error.stack?.match(/preview-member\.cjs:\d+/)?.[0];
  console.error('연습 화면 준비 실패',stage,line,error.name);
  process.exitCode=1;
});
