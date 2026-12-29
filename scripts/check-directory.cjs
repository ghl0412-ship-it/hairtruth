'use strict';
// 실제 주소로 전송하지 않고, Chrome이 필요로 하는 파일만 PC에서 읽어 제공한다.
const assert=require('node:assert/strict');
const path=require('node:path'),os=require('node:os');
const runtime=path.join(os.homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','node');
const {chromium}=require(require.resolve('playwright',{paths:[__dirname,runtime]}));
const local=new Set(['index.html','hospitals.html','price.html','shared.js','analytics-events.js','price-data-status.js','site.css']);
async function check(){
  const browser=await chromium.launch({channel:'chrome'});
  try{
    const page=await browser.newPage({serviceWorkers:'block'});
    page.setDefaultTimeout(6000);
    const problems=[];
    const origin='https://hairtruth.kr';
    page.on('pageerror',e=>problems.push(e.name));
    await page.route('**/*',async route=>{
      const u=new URL(route.request().url()),file=u.pathname.slice(1);
      if(u.origin!==origin||!local.has(file)){
        problems.push('허용하지 않은 파일 또는 통신');
        return route.abort();
      }
      return route.fulfill({path:path.resolve(__dirname,'..',file)});
    });
    const el=s=>page.locator(s);
    const hit=()=>el('[data-clinic]:visible').count();
    const fits=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    const pageOpen=async filename=>{
      await page.goto(origin+'/'+filename+'.html');
      await el('[data-count-status]').waitFor({state:'attached'});
      await page.waitForFunction(()=>document.querySelector('[data-count-status]').textContent.length>0);
    };
    for(const width of [320,390,800,1440]){
      await page.setViewportSize({width,height:850});
      await pageOpen('hospitals');
      await fits();
      assert.ok(await el('[data-member-link]').isHidden());
      assert.equal(await page.evaluate(()=>localStorage.length+sessionStorage.length),0);
      await el('[data-area="상동"]').click();
      assert.equal(await hit(),3);
      await el('[data-area="대안동"]').click();
      assert.equal(await hit(),1);
      await el('[data-clinic]:visible summary').click();
      assert.match(await el('.clinic-profile:visible').innerText(),/확인되지 않았어요/);
      await el('[data-clinic]:visible [data-save]').click();
      await el('[data-all]').click();
      assert.equal(await hit(),6);
      await el('[data-saved-only]').click();
      assert.equal(await hit(),1);
      await fits();
      await pageOpen('index');
      assert.equal(await el('[data-save][aria-pressed="true"]').count(),1);
      await el('[data-forget]').click();
      await el('[data-saved-only]').click();
      assert.equal(await hit(),0);
      assert.match(await el('[data-no-hits]').innerText(),/아직 찜한 곳이 없어요/);
      await el('[data-all]').click();
      // 동 이름과 병원명은 초성으로도 찾고, 공백으로 나눈 두 조건은 모두 맞아야 한다.
      await el('#local-area').fill('ㅎㄷㅁㅇ ㅅㄷ');
      assert.equal(await hit(),1);
      assert.equal(await el('[data-clinic]:visible h2').innerText(),'하당맑은피부과의원');
      await el('#local-area').fill('ㄷㅇㄷ');
      assert.equal(await hit(),1);
      await el('#local-area').fill('서울'.normalize('NFD'));
      assert.equal(await hit(),1);
      await el('#local-area').fill('ㅎㄷㅁㅇ 대안동');
      assert.equal(await hit(),0);
      await el('#local-area').fill('061-243-2074');
      assert.equal(await hit(),1);
      await el('[data-clinic]:visible [data-select]').click();
      await el('[data-area="상동"]').click();
      await el('[data-clinic]:visible [data-select]').first().click();
      await fits();
      assert.ok(await el('[data-pair]').isEnabled());
      await el('[data-chosen] button').first().click();
      assert.ok(await el('[data-pair]').isDisabled());
      await fits();
      assert.equal(await page.evaluate(()=>localStorage.length+sessionStorage.length),0);
      console.log('PASS',width,'동별 필터, 초성·복합 검색, 병원 상세·찜 유지·삭제, 비교 선택 해제');
    }
    // 계측을 직접 켜고, 항목별 숫자 외에는 아무것도 기록하지 않는지 검사한다.
    await pageOpen('hospitals');
    await el('[data-region="광주광역시"]').click();
    assert.equal(await el('#area').inputValue(),'광주광역시 피부과');
    assert.equal(page.url(),origin+'/hospitals.html');
    await el('.diagnostics summary').click();
    await el('[data-count-toggle]').click();
    await el('[data-clinic] summary').first().click();
    await el('[data-select]').first().click();
    await el('[data-select]').last().click();
    await el('[data-pair]').click();
    await el('#compare').waitFor();
    for(const field of await el('[data-cost]').all())await field.fill('172900');
    const counts=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('ht.usage.tab.v1')));
    assert.equal(counts.detail_open,1);
    assert.equal(counts.pair_open,1);
    assert.equal(counts.page_open,2);
    assert.equal(counts.compare_complete,1);
    assert.ok(Object.values(counts).every(n=>Number.isInteger(n)&&n>=0&&n<=2));
    await el('.diagnostics summary').click();
    await el('[data-count-toggle]').click();
    assert.equal(await page.evaluate(()=>sessionStorage.length+localStorage.length),0);
    assert.deepEqual(problems,[]);
    console.log('PASS 지역 수동 연결, 기본 기록 꺼짐, 탭 내 숫자만 기록·삭제, 외부 웹 요청 없음');
  }finally{await browser.close()}
}
check().catch(e=>{console.error(e);process.exitCode=1});
