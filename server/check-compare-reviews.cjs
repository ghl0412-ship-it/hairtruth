'use strict';
// 공개 허용한 예시만 넣어 두 병원의 비용과 본문이 같은 화면에 나오는지 본다.
const path=require('node:path'),assert=require('node:assert/strict');
const runtime=path.join(require('node:os').homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','node');
const {chromium}=require(require.resolve('playwright',{paths:[__dirname,runtime]}));
async function check(){
  const {memberPage}=require('./prepare-release.cjs');
  const html=memberPage('a'.repeat(20),14,'individual');
  const browser=await chromium.launch({channel:'chrome'});
  try{
    const page=await browser.newPage({offline:true});
    const errors=[];
    page.on('pageerror',error=>errors.push(error.stack));
    page.setDefaultTimeout(10000);
    await page.setContent(html);
    await page.evaluate(()=>{
      // 네트워크와 로그인 없이 회원 창의 비교 영역만 보이게 한다.
      const panel=document.getElementById('comparison'),member=document.getElementById('member');
      for(let current=panel;current!==document.body;current=current.parentElement){
        current.hidden=false;
        for(const sibling of current.parentElement.children)if(current!==sibling)sibling.hidden=true;
      }
      member.dataset.panel='comparison';
    });
    assert.deepEqual(errors,[]);
    const entry=(total,reviewText)=>({month:'2026-01',visitType:'consult',total,costs:{visit:0,test:null,drug:null,other:null},reviewText,ref:'test'});
    const data=['가상피부과의원','가상병원한의원','다른의원'].map((name,i)=>({id:i+1,name,address:'연습시 연습구 연습로 123길',entries:[]}));
    const draw=()=>page.evaluate(rows=>{
      renderComparison(document.getElementById('comparison'),rows,[]);
    },data);
    const second='[data-compare-id="2"]';
    // 공개 자료가 없을 때와 한 건뿐일 때는 불필요한 비교 표를 보이지 않는다.
    await draw();
    assert.match(await page.innerText('.cp-result'),/아직 공개된 후기가 없어요/);
    data[0].entries.push(entry(12000,'결제하기 전에 비용을 안내받았어요.'));
    data[1].entries.push(entry(9800,'추가 검사 비용을 따로 알려주셨어요.'));
    await draw();
    assert.ok(await page.isHidden('.cp-table'));
    await page.click(second);
    // 짧은 후기 두 건과 금액을 옆으로도, 아래로도 더 넘기지 않고 볼 수 있어야 한다.
    assert.deepEqual(await page.locator('.cp-pair .cp-entry strong').allTextContents(),['12,000원','9,800원']);
    for(const width of [320,390,768,901,1366]){
      const height=width===320?640:844;
      await page.setViewportSize({width,height});
      if(width<=900)await page.click('.cp-jump');
      const positions=await page.locator('.cp-pair .reviewCopy').evaluateAll(items=>items.map(node=>node.getBoundingClientRect().toJSON()));
      assert.equal(positions.length,2);
      assert.ok(positions[0].right<positions[1].left);
      assert.ok(positions.every(r=>r.top>0&&r.bottom<=height),JSON.stringify(positions));
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      const prices=await page.locator('.cp-pair .cp-entry strong').evaluateAll(items=>items.map(node=>node.getBoundingClientRect().top));
      assert.ok(prices.every(top=>top>0&&top<height));
    }
    console.log('PASS 두 병원의 금액과 첫 후기 나란히 표시, 320·390·768·901·1366px 화면');
    // 작은 화면에서 확인된 0원과 미입력 항목을 구별한다. 실제 신고는 전송하지 않는다.
    await page.setViewportSize({width:320,height:640});
    await page.click('.cp-jump');
    await page.click('.cp-costs summary');
    assert.match(await page.innerText('.cp-costs'),/진찰비 0원/);
    assert.doesNotMatch(await page.innerText('.cp-costs'),/검사비/);
    await page.getByText('오류 신고·정정 요청',{exact:true}).first().click();
    assert.ok(await page.isVisible('.issueReason'));
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.click('.cp-back');
    assert.ok(await page.evaluate(()=>document.activeElement.id==='clinicSearch'));

    // 검색 밖으로 밀려난 병원도 교체할 수 있고, 새로고침 후 철회된 본문과 금액은 없어야 한다.
    await page.fill('#clinicSearch','다른');
    await page.click('.cp-outside button');
    await page.click('[data-compare-id="3"]');
    assert.equal(await page.locator('#comparison [aria-pressed="true"]').count(),2);
    data[1].entries=[];
    await draw();
    assert.doesNotMatch(await page.innerText('#comparison'),/9,800원|추가 검사 비용/);
    console.log('PASS 확인된 0원, 미확인 세부 비용, 신고 진입, 검색 밖의 선택 교체, 공개 철회 반영');
    // 공개 범위가 좁아지면 개별 금액과 신고 버튼도 함께 사라져야 한다.
    for(const row of data)Object.assign(row,{visibility:'grouped',entries:[],summary:null});
    data[1].summary={costs:{consultTotal:12000},choices:[]};
    await draw();
    assert.match(await page.innerText('.cp-result'),/약 12,000원/);
    assert.equal(await page.locator('.cp-entry,.issueReason').count(),0);
    for(const row of data)row.visibility='private';
    await draw();
    assert.equal(await page.locator('.cp-table,.cp-entry,.issueReason').count(),0);
    assert.deepEqual(errors,[]);
    console.log('PASS 공개 범위 변경 시 개인별 비용과 후기 표시 중단');
  }finally{await browser.close()}
}
check().catch(error=>{console.error(error);process.exitCode=1});
