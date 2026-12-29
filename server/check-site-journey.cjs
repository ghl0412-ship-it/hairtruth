'use strict';
// 외부 사이트를 열지 않고 PC 전용 서버와 임시 DB로 실제 화면 사이의 이동을 검사한다.
const assert=require('node:assert/strict');
const {start}=require('./care-preview.cjs');
const {desktopServer,openWindow}=require('./care-local-window.cjs');
const {sitePages}=require('./care-site.cjs');
const pages=['index','hospitals','guide','price','reviews','qa','ranking'];
const widths=[320,390,902,1440];
const issues=[];
let site,desktop,stage='PC 서버 준비';
function monitor(context){
  context.setDefaultTimeout(7000);
  function listen(page){page.on('pageerror',e=>issues.push('화면 오류 '+e.name))}
  for(const page of context.pages())listen(page);
  context.on('page',listen);
  context.on('requestfailed',()=>issues.push('통신 실패'));
  context.on('response',r=>{if(!r.ok())issues.push('응답 오류 '+r.status())});
}
async function fits(page){
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'화면 가로 넘침');
}
async function account(page){
  await page.waitForSelector('#guest');
  assert.equal(page.url(),site.origin+'/account');
  assert.ok(await page.isVisible('[data-service] a[href="/index.html"]'));
  assert.ok(await page.isVisible('#signup'));
  await page.click('#login');
  assert.equal(await page.getAttribute('#login','aria-pressed'),'true');
  await page.click('#signup');
  await fits(page);
}
// 회원 화면에서 약관, 처리방침, 홈페이지를 열면 새 창도 같은 PC 전용 경로로 연결되어야 한다.
async function openLink(page,file){
  const locator=page.locator('[data-service] a[href="/'+file+'.html"]');
  const [next]=await Promise.all([page.context().waitForEvent('page'),locator.click()]);
  await next.waitForLoadState('load');
  assert.equal(next.url(),site.origin+'/'+file+'.html');
  assert.ok(await next.isVisible('main h1'));
  await fits(next);
  return next;
}
async function localJourney(width){
  stage=width+' 회원 화면';
  const first=await desktop.openTab(width);
  monitor(first.context());
  await account(first);
  for(const [file,title] of [['privacy','개인정보 처리방침'],['terms','이용약관']]){
    stage=width+' '+file;
    const policy=await openLink(first,file);
    assert.ok((await policy.textContent('h1')).includes(title));
    await policy.click('a[href="index.html"]');
    await policy.waitForSelector('[data-member-link]');
    assert.equal(policy.url(),site.origin+'/index.html');
    await policy.close();
  }
  const home=await openLink(first,'index');
  // 브라우저에서 로드한 실제 문서와 스타일을 확인한다. 별도 가짜 API 응답을 만들지 않는다.
  for(const file of pages){
    stage=width+' '+file+' 회원 서비스 연결';
    if(file!=='index'){
      await home.goto(site.origin+'/index.html');
      if(width<=1000)await home.click('header .toggle');
      await home.click('#menu a[href="'+file+'.html"]');
    }
    await home.waitForLoadState('load');
    assert.equal(home.url(),site.origin+'/'+file+'.html');
    const link=home.locator('.notice-bar [data-member-link]');
    assert.equal(await link.getAttribute('href'),'/account');
    assert.ok(await link.isVisible());
    assert.ok(await home.evaluate(()=>{
      // CSS가 실제로 적용되고, 스크립트 세 개가 모두 내부 주소에서 읽혔는지 확인한다.
      const hdr=document.querySelector('header');
      const urls=[...document.scripts].map(s=>s.src);
      return getComputedStyle(hdr).position==='sticky'&&
        ['analytics-events.js','price-data-status.js','shared.js'].every(f=>urls.includes(location.origin+'/'+f));
    }));
    await home.waitForFunction(()=>document.querySelector('[data-count-status]')?.textContent.length>0);
    if(file==='hospitals'){
      await home.click('[data-area="상동"]');
      assert.equal(await home.locator('[data-clinic]:visible').count(),3);
    }
    if(file==='price')assert.equal(await home.locator('[data-prices] .price-data-status').count(),1);
    if(file==='guide'){
      await home.click('[data-guide] a[href="#gi-meds"]');
      assert.equal(await home.innerText('.method:visible h2'),'약물치료');
    }
    await fits(home);
    await link.click();
    await account(home);
  }
  // 주소를 직접 열 때도 첫 화면이 홈페이지인지 확인한다.
  await home.goto(site.origin+'/');
  assert.ok(await home.isVisible('main.home'));
  assert.ok(await home.isVisible('[data-member-link]'));
  await first.context().close();
  console.log('PASS',width,'회원 화면 ↔ 홈페이지 7개, 약관·처리방침, 병원 검색·가이드·스타일');
}
async function closedJourney(){
  // 같은 파일의 공개용 사본은 회원 버튼이 숨겨져 있고 연결 주소도 없어야 한다.
  stage='정적 홈페이지 접수 차단';
  const files=sitePages('closed');
  const context=await desktop.browser.newContext({serviceWorkers:'block'});
  monitor(context);
  await context.route('**/*',async route=>{
    const url=new URL(route.request().url());
    const file=url.origin===site.origin&&files.get(url.pathname.slice(1));
    if(!file){issues.push('공개용 페이지의 예기치 않은 요청');return route.abort()}
    await route.fulfill({status:200,contentType:file.type,body:file.body});
  });
  const page=await context.newPage();
  for(const file of pages){
    await page.goto(site.origin+'/'+file+'.html');
    const hook=page.locator('[data-member-link]');
    assert.equal(await hook.count(),1);
    assert.ok(await hook.isHidden());
    assert.equal(await hook.getAttribute('href'),null);
    assert.match(await page.textContent('.notice-bar'),/접수 준비 중/);
    assert.equal(await page.locator('a[href="/account"],a[href="/account.html"]').count(),0);
    // 접수·내역으로 바로 가는 주소도 공개 전에는 열어 두지 않는다.
    assert.equal(await page.locator('a[href^="/account.html#"]').count(),0);
  }
  await context.close();
  console.log('PASS 공개용 정적 페이지 7개에서 회원 링크·접수 비활성화 유지');
}
async function test(){
  site=await desktopServer(start,undefined,'pipe');
  desktop=await openWindow(site,{headless:true,onExternal:()=>issues.push('외부 통신 시도')});
  for(const width of widths)await localJourney(width);
  await closedJourney();
  assert.deepEqual(issues,[]);
  console.log('PASS 화면·HTTP 오류 및 외부 요청 0건');
}
test().catch(e=>{
  console.error('통합 화면 검사 실패',stage,e.name,e.message.slice(0,260),String(e.stack).match(/check-site-journey\.cjs:\d+/g));
  process.exitCode=1;
}).finally(async()=>{
  try{await desktop?.browser.close()}finally{site?.stop()}
});
