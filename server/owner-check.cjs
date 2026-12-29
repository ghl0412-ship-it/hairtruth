'use strict';
// 운영자 연습 전용이다. 외부로 통신하지 않는 기존 회원·검수자 창에 안내 탭 하나를 더한다.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {practice}=require('./user-test.cjs');
const {releaseSettings,readiness,memberPage}=require('./prepare-release.cjs');
const {renderComparison}=require('./care-comparison.mjs');
const {documents}=require('./member-notices.cjs');
const start='https://hairtruth.invalid/owner/index.html';
const compare=new URL('compare.html',start).href;

// 회원용 화면에서 꾸밈만 가져온다. 가입·사진·신고·서버 연결 코드는 넣지 않는다.
function exampleHTML(){
  const css=memberPage('a'.repeat(20),14,'individual').match(/<style>[\s\S]*?<\/style>/)[0];
  return `<!doctype html><html lang="ko" class="service branded"><head>
    <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>헤어트루스 · 병원 후기 비교 예시</title>${css}
    <style>
      /* 긴 목록을 보다가도 안내 탭으로 돌아갈 수 있도록 위에 고정한다. */
      main>a:first-child{display:block;position:sticky;top:0;z-index:3;background:var(--ink);color:var(--cream);padding:11px 5%;font-size:.9rem}
      .branded #member #comparison .cp-result,.branded #member #comparison .cp-picker{scroll-margin-top:56px}
      /* 병원이 세 곳뿐인 예시에서는 이동 버튼을 고정하지 않아 첫 병원 이름을 가리지 않는다. */
      .branded #member #comparison .cp-jump{position:static}
    </style></head><body><main><section id="member" data-panel="comparison">
      <section class="sheet" id="comparison"></section></section></main></body></html>`;
}

// 신고용 번호가 없는 예시를 메모리에서만 읽는다. 연습 계정이나 접수 목록은 그대로 둔다.
function showExamples(renderComparison){
  const entry=(total,reviewText)=>({month:'2026-01',visitType:'consult',total,reviewText,costs:{}});
  const rows=[
    {id:1,name:'가상 A의원',address:'예시동 1길',entries:[entry(10000,'진료 전에 비용을 알려주셨어요.')]},
    {id:2,name:'가상 B의원',address:'예시동 2길',entries:[entry(15000,'결제할 때 처방 비용을 설명해 주셨어요.')]},
    {id:3,name:'가상 C의원',address:'예시동 3길',entries:[entry(12000,'접수할 때 대기 시간을 알려주셨어요.')]}
  ];
  // 첫 병원은 자동으로 선택된다. 두 번째도 미리 골라 바로 비교하고, 세 번째로 바꿔 볼 수 있다.
  const panel=document.getElementById('comparison');
  renderComparison(panel,rows,[]);
  panel.querySelector('[data-compare-id="2"]').click();
  // 작은 화면에서는 비교 결과까지 내려가되 버튼을 대신 누르거나 키보드 초점을 옮기지 않는다.
  if(matchMedia('(max-width:900px)').matches)panel.querySelector('.cp-result').scrollIntoView({block:'start'});
}

// 같은 메일 확인이나 본인 인증을 기술 항목마다 반복해서 부탁하지 않는다.
// 이 목록을 열거나 연습을 해도 서버 설정과 실제 확인 상태는 변하지 않는다.
function ownerSteps(missing){
  const pending=pattern=>missing.some(label=>pattern.test(label));
  const steps=[];
  if(pending(/실물 자료/))steps.push(['지금 준비','두 사람이 봐도 되는 사본에서 개인 정보·결제 번호·바코드·QR·병명·약 이름을 완전히 지우세요. 두 사람이 종류·결제일·실납부액을 따로 읽어요. 원본은 보내지 마세요.']);
  if(pending(/본인 확인|긴급 중단|시행일·담당자/))steps.push(['연결 후','관리자 인증은 본인 기기에서 하고, 문의 메일과 장애 알림이 실제로 오는지 확인하세요. 인증번호는 공유하지 마세요.']);
  if(pending(/최종 약관|의료광고|시행일·담당자/))steps.push(['공개 직전','검토가 끝난 약관과 후기 공개 범위를 확인하고 시작일을 정하세요. 실제 공개는 별도 승인 후 진행해요.']);
  return steps;
}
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
    [compare,exampleHTML()],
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
  await page.addInitScript(({start,checks,steps})=>{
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
      // 설명만 보여 준다. 실물 자료나 인증번호를 이 화면으로 받지 않는다.
      document.getElementById('ownerCount').textContent='· '+steps.length+'가지';
      for(const [when,task] of steps){
        const line=document.createElement('p'),time=document.createElement('strong');
        time.textContent=when+'  ';
        line.append(time,task);
        document.getElementById('ownerSteps').append(line);
      }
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
  },{start,checks:missing.map(label=>[label,explain(label)]),steps:ownerSteps(missing)});
  // 이 탭의 비교 예시에만 회원 화면과 같은 함수를 연결한다. 외부 스크립트와 통신 차단은 계속 유지한다.
  await page.addInitScript({content:`if(window===top&&location.href===${JSON.stringify(compare)}){
    addEventListener('DOMContentLoaded',()=>{(${showExamples})(${renderComparison})},{once:true});
  }`});
  await page.goto(start);
  // 전체 항목 수는 접혀 있다. 처음부터 보이는 운영자 항목 수로 준비 여부를 판단한다.
  await page.waitForSelector('#ownerCount:not(:empty)');
  await page.bringToFront();
  // 창을 만든 것만으로 준비 완료라고 하지 않는다. 안내 탭에 비교 버튼이 보이는지도 확인한다.
  await page.waitForFunction(()=>document.visibilityState==='visible'&&
    document.querySelector('a[href="compare.html"]')?.getBoundingClientRect().height>0);
  return {page,missing};
}

async function main(){
  const checking=process.argv.includes('--check');
  const test=await practice({headless:checking,startHome:true});
  try{
    const {page,missing}=await addGuide(test);
    if(checking){
      // 실제 연락처와 비밀번호는 출력하지 않고 화면 배치, 문서 종류, 탭 이동만 확인한다.
      await page.click('details:has(> #ownerSteps)>summary');
      assert.deepEqual(await page.locator('#ownerSteps strong').allTextContents().then(rows=>rows.map(v=>v.trim())),ownerSteps(missing).map(([label])=>label));
      // 기술 확인만 남은 경우와 여러 항목이 같은 본인 확인을 요구하는 경우를 검사한다.
      assert.deepEqual(ownerSteps(['독립된 기록 보관 및 실제 복원·재삭제 검증']),[]);
      assert.equal(ownerSteps(['본인 확인','긴급 중단']).length,1);
      assert.equal(ownerSteps(['실물 자료','최종 약관','본인 확인']).length,3);
      await page.click('details:has(> #checks)>summary');
      assert.equal(await page.innerText('#count'),'· 미확인 '+missing.length+'개');
      assert.deepEqual(await page.locator('dt').allTextContents(),missing);
      // 예시에서 나가는 요청은 현재 탭의 페이지 이동 한 건뿐이어야 한다.
      const traffic=[];
      const record=request=>traffic.push([request.method(),request.url()]);
      for(const width of [320,390,1366]){
        await page.setViewportSize({width,height:800});
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
        const tabs=page.context().pages().length;
        traffic.length=0;
        page.on('request',record);
        await page.click('a[href="compare.html"]');
        await page.waitForSelector('.cp-pair .reviewCopy');
        assert.equal(page.url(),compare);
        const visible=await page.locator('.cp-pair .reviewCopy').evaluateAll(items=>items.every(item=>{
          const rect=item.getBoundingClientRect();
          return rect.top>0&&rect.bottom<=innerHeight;
        }));
        assert.ok(visible,'첫 화면에서 두 후기 모두 읽을 수 있어야 해요.');
        assert.deepEqual(await page.locator('.cp-entry strong').allTextContents(),['10,000원','15,000원']);
        assert.equal(await page.locator('form,img,canvas,input[type=file],.reportButton,#catalogRefresh').count(),0);
        assert.equal(await page.evaluate(()=>window.openPractice('member')),false);
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
        // 비교할 병원을 바꿔도 다른 화면에 저장되지 않는다.
        await page.click('[data-compare-id="1"]');
        await page.click('[data-compare-id="3"]');
        assert.deepEqual(await page.locator('.cp-entry strong').allTextContents(),['15,000원','12,000원']);
        page.off('request',record);
        assert.deepEqual(traffic,[['GET',compare]]);
        assert.equal(page.context().pages().length,tabs);
        await page.click('main a:first-child');
        await page.waitForSelector('#ownerCount:not(:empty)');
        assert.equal(page.url(),start);
      }
      console.log('PASS 가입 없이 두 병원 비교, 병원 교체, 같은 탭 복귀, 외부 요청·신고·사진 없음');
      for(const name of ['terms','privacy']){
        await page.click('footer a[href="'+name+'.html"]');
        await page.waitForSelector('main[data-notice]');
        assert.ok(page.url().endsWith('/owner/'+name+'.html'));
        await page.click('main a:first-child');
        await page.waitForSelector('#ownerCount:not(:empty)');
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
