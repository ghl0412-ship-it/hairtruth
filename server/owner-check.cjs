'use strict';
// 운영자 연습 전용이다. 외부로 통신하지 않는 기존 회원·검수자 창에 안내 탭 하나를 더한다.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {practice}=require('./user-test.cjs');
const {releaseSettings,readiness}=require('./prepare-release.cjs');
const {documents}=require('./member-notices.cjs');
const start='https://hairtruth.invalid/owner/index.html';

// 미확인 항목의 정확한 이름은 실제 준비 검사에서 받는다. 설명은 쉬운 말로 덧붙인다.
function explain(label){
  const steps=[
    ['시행일·담당자','서비스 시작일과 문의 메일 수신을 확인하고 두 문서에 같은 내용을 반영하세요.'],
    ['최종 약관','업체별로 어떤 자료를 어디에서 얼마나 보관하고 어떻게 지우는지 대조하세요.'],
    ['의료광고','치료 경험과 결제 정보를 공개하는 범위, 광고성 글을 반려하는 기준을 검토하세요.'],
    ['본인 확인','실제 운영 환경에서 지정된 사람만 검수하고 권한을 거둘 수 있는지 확인하세요.'],
    ['재삭제','별도 보관한 사본을 복구해도 지운 글과 사진이 살아나지 않아야 해요.'],
    ['긴급 중단','알림을 직접 받고, 새 접수를 멈춘 동안에도 기존 내역을 지울 수 있어야 해요.'],
    ['실물 자료','사용 허락을 받고 개인정보를 가린 사본에서 두 사람이 결제일과 금액을 각각 대조하세요.']
  ];
  return steps.find(([keyword])=>label.includes(keyword))?.[1]||'현재 운영 설정과 확인 기록을 검토하세요.';
}
async function addGuide(test){
  const settings=releaseSettings(),docs=documents(settings),missing=readiness(settings,docs);
  const page=await test.member.context().newPage();
  // 검토안은 이 탭의 메모리에서만 제공한다. 회원과 검수자 연습에는 기존 가상 담당자가 유지된다.
  const local=new Map([
    [start,fs.readFileSync(path.join(__dirname,'owner-check.html'),'utf8')],
    [new URL('terms.html',start).href,docs[0]],[new URL('privacy.html',start).href,docs[1]]
  ]);
  await page.route('**/*',route=>{
    const req=route.request(),body=local.get(req.url());
    if(!body||req.method()!=='GET'||req.resourceType()!=='document')return route.abort();
    return route.fulfill({body,contentType:'text/html; charset=utf-8',headers:{
      'Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"
    }});
  });
  // 두 버튼 모두 이미 열린 연습 탭에 초점을 줄 뿐 로그인·등록·배포를 대신하지 않는다.
  await page.exposeFunction('openPractice',async name=>{
    if(page.url()!==start)return false;
    const target=name==='member'?test.member:name==='staff'?test.staff:null;
    if(!target||target.isClosed())return false;
    await target.bringToFront();
    return true;
  });
  // 뒤로 가기와 새로고침으로 되돌아와도 같은 안내와 버튼을 쓸 수 있게 한다.
  await page.addInitScript(({start,checks})=>{
    if(window!==top)return;
    addEventListener('DOMContentLoaded',()=>{
      if(location.href!==start){
        const main=document.querySelector('main');
        if(main){
          const back=document.createElement('a');
          back.href=start;
          back.textContent='← 배포 전 확인으로 돌아가기';
          main.prepend(back);
        }
        return;
      }
      const list=document.getElementById('checks');
      document.getElementById('count').textContent='· 미확인 '+checks.length+'개';
      for(const [label,tip] of checks){
        const title=document.createElement('dt'),description=document.createElement('dd');
        title.textContent=label;
        description.textContent=tip;
        list.append(title,description);
      }
      for(const button of document.querySelectorAll('[data-go]')){
        button.addEventListener('click',async()=>{
          const alert=document.getElementById('problem');
          alert.textContent='';
          if(!await window.openPractice(button.dataset.go)){
            alert.textContent='연습 탭을 닫았어요. 창 전체를 닫고 다시 시작하세요.';
            alert.scrollIntoView({block:'nearest'});
          }
        });
      }
    },{once:true});
  },{start,checks:missing.map(label=>[label,explain(label)])});
  await page.goto(start);
  await page.waitForSelector('#count:not(:empty)');
  await page.bringToFront();
  return {page,missing};
}

async function main(){
  const checking=process.argv.includes('--check');
  const test=await practice({headless:checking,startHome:true});
  try{
    const {page,missing}=await addGuide(test);
    if(checking){
      // 실제 연락처와 비밀번호는 출력하지 않고 화면 배치, 문서 종류, 탭 이동만 확인한다.
      await page.click('summary');
      assert.deepEqual(await page.locator('dt').allTextContents(),missing);
      for(const width of [320,390,1366]){
        await page.setViewportSize({width,height:800});
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      }
      for(const name of ['terms','privacy']){
        await page.click('footer a[href="'+name+'.html"]');
        await page.waitForSelector('main[data-notice]');
        assert.ok(page.url().endsWith('/owner/'+name+'.html'));
        await page.click('main a:first-child');
        await page.waitForSelector('#count:not(:empty)');
      }
      await page.reload();
      for(const [i,target] of [test.member,test.staff,test.member].entries()){
        await page.locator('[data-go]').nth(i).click();
        await target.waitForFunction(()=>document.visibilityState==='visible');
        await page.bringToFront();
      }
      assert.equal(await page.evaluate(()=>window.openPractice('other')),false);
      await test.staff.close();
      await page.click('[data-go="staff"]');
      await page.waitForSelector('#problem:not(:empty)');
      assert.deepEqual(test.errors,[]);
      console.log('PASS 운영자 안내 3가지 너비, 미확인 목록, 약관·처리방침 복귀, 탭 전환과 닫힌 창 안내');
      return;
    }
    console.log('배포 전 확인 창 준비 완료 · 남은 항목',missing.length);
    // 연습 창을 닫으면 가상 자료를 지운다. 사용자가 따로 열어 둔 다른 창은 건드리지 않는다.
    if(test.browser.isConnected())await new Promise(resolve=>test.browser.once('disconnected',resolve));
  }finally{await test.close()}
}
main().catch(error=>{
  console.error('연습 창 확인 필요',error.name,error.stack?.match(/owner-check\.cjs:\d+/)?.[0]);
  process.exitCode=1;
});
