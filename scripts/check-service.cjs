// 로컬 Chrome과 Playwright가 있는 개발 환경에서만 실행한다. 외부 요청은 차단한다.
const assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const path=require('node:path');
// 프로젝트에 Playwright가 없으면 이 PC에 설치된 개발 도구의 사본을 사용한다.
const runtime=path.join(require('node:os').homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','node');
const {chromium}=require(require.resolve('playwright',{paths:[__dirname,runtime]}));
(async()=>{
  const browser=await chromium.launch({channel:'chrome'});
  try{
    const page=await browser.newPage();
    page.setDefaultTimeout(3500);
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.route(/^https?:/,route=>route.abort());
    const open=name=>page.goto(pathToFileURL(path.resolve(__dirname,'..',name+'.html')).href);
    const el=selector=>page.locator(selector);
    const fits=async()=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
    for(const width of [320,390,902,1001,1440]){
      await page.setViewportSize({width,height:844});
      for(const name of ['index','hospitals','price','guide','reviews','qa','ranking','terms','privacy']){
        await open(name);
        await fits();
        if(width<=1000&&await el('.toggle').count()){
          await el('.toggle').click();
          const header=await el('header').boundingBox();
          assert.ok((await el('#menu a').first().boundingBox()).y>=header.y+header.height-1);
          await page.keyboard.press('Escape');
          assert.equal(await el('#menu').isVisible(),false);
        }
      }
      await open('guide');
      for(const link of await el('[data-guide] a').all()){
        await link.click();
        assert.equal(await el('.method:visible h2').innerText(),await link.innerText());
      }
      await open('hospitals');
      const search=el('#local-area');
      // 아무 조건도 없으면 지울 것도 없다. 결과가 없을 때만 목록 복귀 버튼을 제공한다.
      assert.ok(await el('[data-all]').isHidden());
      await search.fill('목록에없는기관');
      assert.equal(await el('[data-clinic]:visible').count(),0);
      await el('[data-again]').click();
      assert.equal(await el('[data-clinic]:visible').count(),6);
      assert.ok(await el('#local-area:focus').count());
      await search.fill('목포 상동');
      assert.equal(await el('[data-clinic]:visible').count(),3);
      await el('[data-clinic]:visible [data-select]').first().click();
      await search.fill('옥암동');
      assert.equal(await el('[data-clinic]:visible').count(),2);
      await el('[data-clinic]:visible [data-select]').last().click();
      await el('[data-all]').click();
      assert.equal(await el('[data-clinic] button:disabled').count(),4);
      await el('[data-pair]').click();
      await el('.cost-grid').waitFor();
      assert.deepEqual(await el('[data-name]').allInnerTexts(),['미세상피부과의원','서울피부과의원']);
      const input=el('[data-cost]');
      for(let i=0;i<8;i++)await input.nth(i).fill(i===0?'15,000':'0');
      assert.match(await el('#difference').innerText(),/서울피부과의원.*15,000원/);
      assert.equal(await el('#per-item li').count(),4);
      await el('#quote-unit').selectOption({label:'1개월'});
      assert.match(await el('#difference').innerText(),/1개월.*15,000원/);
      for(const value of ['-1','3,30','1.5','천원','1000000000']){
        await input.first().fill(value);
        // 틀린 값이 있는 열에서 바로 고칠 수 있어야 한다.
        assert.equal(await input.first().getAttribute('aria-describedby'),'amount-help-0');
        assert.ok(await el('#amount-help-0').isVisible());
        assert.equal(await el('[data-total]').first().innerText(),'입력 확인');
        assert.ok(await el('#per-item').isHidden());
      }
      await input.first().fill('');
      assert.ok(await el('#amount-help-0').isHidden());
      assert.equal(await input.first().getAttribute('aria-describedby'),'cost-help');
      assert.equal(await el('[data-total]').first().innerText(),'미확인');
      await input.first().fill('0');
      assert.match(await el('#difference').innerText(),/같습니다/);
      await fits();
      await el('[data-clear]').click();
      assert.equal(await input.last().inputValue(),'');
      console.log('PASS',width);
    }
    assert.deepEqual(errors,[]);
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
