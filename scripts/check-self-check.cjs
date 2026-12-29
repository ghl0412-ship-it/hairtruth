'use strict';
// 개발 중인 페이지를 PC에서만 열고, 자가진단이 서버에 답변을 보내면 실패로 처리한다.
const assert=require('node:assert/strict');
const path=require('node:path');
const {sitePages}=require('../server/care-site.cjs');
const runtime=path.join(require('node:os').homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','node');
const {chromium}=require(require.resolve('playwright',{paths:[__dirname,runtime]}));
async function check(){
  const pages=sitePages('member','individual');
  // 가입 링크가 켜져 있든 꺼져 있든 기존 7개 메뉴에서 같은 창에 접근할 수 있어야 한다.
  for(const set of [pages,sitePages('closed')]){
    for(const name of ['index','hospitals','ranking','price','guide','qa','reviews']){
      const body=set.get(name+'.html').body;
      assert.equal(body.split('id="selfTemplate"').length,2,name+' 자가진단 양식 확인');
      assert.ok(/<nav id="menu"[^>]*>[\s\S]*?data-self-open[\s\S]*?<\/nav>/.test(body),name+' 메뉴 확인');
    }
  }
  const browser=await chromium.launch({channel:'chrome'});
  try{
    const page=await browser.newPage({serviceWorkers:'block'});
    page.setDefaultTimeout(5000);
    const origin='https://hairtruth.invalid';
    const errors=[];
    let testingAnswers=false;
    page.on('pageerror',error=>errors.push(error.name));
    await page.route('**/*',route=>{
      const u=new URL(route.request().url());
      const file=pages.get(u.pathname.slice(1));
      if(!testingAnswers&&u.origin===origin&&file&&route.request().method()==='GET'&&(!u.search||u.search==='?open=diag')){
        return route.fulfill({body:file.body,contentType:file.type});
      }
      errors.push('예상 밖의 통신');
      return route.abort();
    });
    const el=s=>page.locator(s);
    const trigger=el('#menu [data-self-open]');
    const panel=el('#selfCheck');
    const next=panel.locator('.primary');
    const options=panel.locator('.selfOptions label');
    const stored=()=>page.evaluate(()=>JSON.stringify([localStorage,sessionStorage,document.cookie,location.href]));
    const open=async()=>{
      if(await el('header .toggle').isVisible())await el('header .toggle').click();
      await trigger.click();
      assert.equal(await panel.locator('.selfOrder').textContent(),'1 / 7');
      assert.ok(await next.isDisabled());
    };
    const widths=[320,390,901,1000,1001,1024,1100,1151,1366];
    await page.goto(origin+'/index.html');
    testingAnswers=true;
    const initial=await stored();
    // 휴대폰과 데스크톱의 경계에서 메뉴가 겹치거나 가로 스크롤이 생기지 않는지 확인한다.
    for(const width of widths){
      await page.setViewportSize({width,height:780});
      await open();
      assert.ok(await panel.evaluate(box=>box.scrollWidth<=box.clientWidth&&document.documentElement.scrollWidth<=innerWidth),width+'px 가로 넘침');
      await options.first().click();
      await page.keyboard.press('Escape');
      await panel.waitFor({state:'detached'});
      assert.ok(await page.evaluate(()=>document.activeElement.matches('header .toggle,[data-self-open]')),width+'px 초점 복귀');
      assert.ok(await page.evaluate(()=>{
        const items=[...document.querySelectorAll('header .logo,header #menu>*,header .toggle,header .accountActions a')];
        const rects=items.filter(el=>el.getClientRects().length).map(el=>el.getBoundingClientRect()).sort((a,b)=>a.left-b.left);
        const bar=document.querySelector('header .bar').getBoundingClientRect();
        return rects.every((r,i)=>r.left>=0&&r.right<=innerWidth&&r.top>=bar.top-1&&r.bottom<=bar.bottom+1&&(!i||r.left>=rects[i-1].right-1));
      }),width+'px 상단 메뉴 겹침');
    }
    // 키보드로 선택했다가 이전으로 돌아와 고친 답만 요약에 나와야 한다.
    await page.setViewportSize({width:320,height:568});
    await open();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Space');
    await next.click();
    await panel.locator('.selfPrev').click();
    assert.ok(await options.first().locator('input').isChecked());
    const labels=[];
    for(let i=0;i<7;i++){
      assert.equal(await panel.locator('.selfOrder').textContent(),(i+1)+' / 7');
      const choice=i===6?options.last():options.nth(1);
      if(i!==6)labels.push(await choice.textContent());
      await choice.click();
      await next.click();
    }
    assert.equal(await panel.locator('h3').textContent(),'내 답변 요약');
    assert.deepEqual(await panel.locator('dd').allTextContents(),labels);
    assert.match(await panel.locator('.selfLimit').textContent(),/의료진/);
    assert.doesNotMatch(await panel.innerText(),/\d+%|\d+점|추천/);
    assert.equal(await stored(),initial);
    // 결과에서 마지막 답을 바꾸면 이전에 건너뛴 비용 질문도 즉시 갱신된다.
    await panel.locator('.selfPrev').click();
    assert.ok(await options.last().locator('input').isChecked());
    await options.first().click();
    await next.click();
    assert.match(await panel.innerText(),/검사까지 받으면/);
    assert.equal(await panel.locator('dd').count(),7);
    await next.click();
    assert.ok(await next.isDisabled());
    // 전부 건너뛴 경우에는 앞선 입력과 관련된 정보가 남지 않아야 한다.
    for(let i=0;i<7;i++){
      await options.last().click();
      await next.click();
    }
    assert.equal(await panel.locator('dd').count(),0);
    assert.match(await panel.innerText(),/선택한 답변이 없어요/);
    await panel.locator('[data-self-close]').click();
    assert.equal(await panel.count(),0);
    assert.equal(await stored(),initial);
    testingAnswers=false;
    // 기존 상담 준비 창은 별개로 열리고, 종전 자가진단 주소에서는 자가진단만 열린다.
    await el('header .toggle').click();
    await el('header [data-check]').click();
    assert.ok(await el('#steps h3').isVisible());
    assert.equal(await panel.count(),0);
    await page.keyboard.press('Escape');
    await page.goto(origin+'/index.html?open=diag');
    assert.ok(await panel.isVisible());
    await options.first().click();
    await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
    assert.equal(await panel.count(),0);
    assert.deepEqual(errors,[]);
    console.log('자가진단 통과 · 메뉴 7개, 화면 너비 9개, 답변 수정·생략·삭제, 상담 창 분리, 외부 통신 없음');
  }finally{await browser.close()}
}
check().catch(error=>{console.error(error);process.exitCode=1});
