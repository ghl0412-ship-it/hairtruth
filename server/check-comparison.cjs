'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const assert=require('node:assert/strict');
const runtime=path.join(os.homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','node');
const {chromium}=require(require.resolve('playwright',{paths:[__dirname,runtime]}));

// 인터넷 연결 없이 실제 화면의 스타일과 가상 결제 내역으로 비용 비교를 확인한다.
async function check(){
  const {clinics}=await import('../scripts/clinic-data.mjs');
  const {renderComparison}=await import('./care-comparison.mjs');
  // 운영 후보 화면도 이 PC 안에서만 조립한다. 초성 검색과 이용 조건이 모두 포함돼야 한다.
  const {memberPage}=require('./prepare-release.cjs');
  const html=memberPage('b'.repeat(20),14,'individual');
  assert.ok(html.includes('function getChoseong(')&&html.includes('Copyright (c) 2024 Viva Republica, Inc'));
  assert.ok(html.includes('MIT License')&&html.includes('copies or substantial portions of the Software.'));
  const css=fs.readFileSync(path.join(__dirname,'care-page.html'),'utf8').match(/<style>[\s\S]*?<\/style>/)[0];
  const browser=await chromium.launch({channel:'chrome'});
  try{
    const page=await browser.newPage({offline:true});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.setContent('<html class="service" lang="ko"><head>'+css+
      '</head><body><main><section id="comparison" class="sheet"></section></main></body></html>');
    await page.addScriptTag({content:renderComparison.toString()});
    const rows=clinics.map(([name,address,phone],i)=>({id:i+1,name,address,phone,entries:[]}));
    // 태그처럼 보이는 이름도 글자로만 표시한다.
    rows[5].name='<b>가상 병원</b>';
    // 하당동은 실제 병원에 임의로 붙이지 않고 이 시험에서만 만든 주소로 확인한다.
    rows[5].address='연습시 하당동 42';
    const draw=()=>page.evaluate(data=>{
      window.refreshComparison=()=>renderComparison(document.querySelector('#comparison'),data,['가상 후기']);
      refreshComparison();
    },rows);
    const el=selector=>page.locator(selector);
    const first='[data-compare-id="1"]',second='[data-compare-id="2"]';
    const visit='[data-price-row="visit"] [data-clinic-id="1"]';
    await draw();
    assert.equal(await el('#comparison b').count(),0);
    assert.equal(await el('[data-entry]').count(),0);
    // 일반 글자·띄어쓰기·자음 입력·기기마다 다른 한글 조합을 같은 검색창에서 확인한다.
    async function matches(text,ids){
      await el('#clinicSearch').fill(text);
      const visible=await el('[data-compare-id]:visible').evaluateAll(items=>items.map(item=>Number(item.dataset.compareId)));
      assert.deepEqual(visible,ids,text);
    }
    for(const query of ['ㅅㅇㅍㅂㄱ','ㅅ ㅇ ㅍㅂㄱ','서울피부과의원','서 울 피부과','서울'.normalize('NFD'),
      '\u1109\u110b\u1111\u1107\u1100','ㅇㅇㄷ','백년대로 391'])await matches(query,[2]);
    await matches('ㅎㄷㅁㅇ',[5]);
    await matches('ㅎㄷㄷ',[6]);
    await matches('하 당 동',[6]);
    await matches('사월피부과',[]);
    await matches('   ',[1,2,3,4,5,6]);
    console.log('PASS 병원명·동네 초성, 띄어쓰기, 분리된 한글, 일반 검색, 배포용 저작권 표시');
    await el('#clinicSearch').fill('목포시 신흥로');
    assert.equal(await el('[data-compare-id]:visible').count(),1);
    await el(first).click();
    assert.equal(await el(visit).textContent(),'자료 없음');
    // 0원과 누락을 구분하고, 세 장 중 진찰료가 있는 두 장만 평균에 반영한다.
    const entry=(month,visit,drug)=>({month,choice:1,total:visit+drug,costs:{visit,test:null,drug,other:null}});
    rows[0].entries=[entry('2026-09',0,null),entry('2026-11',10001,null),entry('2026-10',null,9800)];
    rows[1].entries=[entry('2026-01',999999999,null)];
    await draw();
    assert.equal(await el('#clinicSearch').inputValue(),'목포시 신흥로');
    assert.equal(await el(first).getAttribute('aria-pressed'),'true');
    assert.equal(await el(visit).textContent(),'5,001원2건');
    assert.match(await el('[data-entry]').first().textContent(),/2026년 11월/);
    await el('#clinicSearch').fill('');
    await el('#onlyApproved').check();
    assert.equal(await el('[data-compare-id]:visible').count(),2);
    // 초성 검색으로 목록을 좁혀도 후기 필터와 먼저 선택한 병원은 유지한다.
    await matches('ㅎㄷㄷ',[]);
    await matches('ㅅㅇㅍㅂㄱ',[2]);
    await el('#catalogRefresh').click();
    assert.equal(await el('#clinicSearch').inputValue(),'ㅅㅇㅍㅂㄱ');
    assert.equal(await el(first).getAttribute('aria-pressed'),'true');
    await el(second).click();
    await matches('',[1,2]);
    await el('#catalogRefresh').click();
    assert.ok(await el('#onlyApproved').isChecked());
    assert.equal(await el('[data-compare-id][aria-pressed="true"]').count(),2);
    assert.equal(await el('[data-approved-count]').textContent(),'승인 후기 4건');
    console.log('PASS 병원 검색·비교 선택 유지, 미입력과 0원 구분, 항목별 평균 및 최신순 정렬');
    // 좁은 휴대폰에서 두 병원의 비용을 보더라도 가로 스크롤이 생기지 않아야 한다.
    for(const width of [320,390,902,1440]){
      await page.setViewportSize({width,height:850});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth===innerWidth));
      assert.equal(await el('[data-entry]').count(),4);
    }
    rows[0].entries=[entry('2026-01',0,null)];
    await draw();
    assert.equal(await el(visit).textContent(),'0원1건');
    rows[0].entries=[];
    await draw();
    assert.equal(await el(visit).textContent(),'자료 없음');
    assert.equal(await el('[data-entry]').count(),1);
    assert.equal(await el('[data-approved-count]').textContent(),'승인 후기 1건');
    // 여러 건의 후기는 한 번에 조금씩 열고, 목록을 지우면 이전 금액도 같이 사라진다.
    rows[1].entries=Array.from({length:6},()=>entry('2026-01',10000,null));
    await draw();
    assert.equal(await el('[data-entry]').count(),5);
    await page.getByRole('button',{name:'후기 더 보기'}).click();
    assert.equal(await el('[data-entry]').count(),6);
    await el('#comparisonClear').click();
    assert.equal(await el('[data-entry]').count(),0);
    assert.deepEqual(errors,[]);
    console.log('PASS 320·390·902·1440px 화면, 후기 철회 후 재집계와 여러 건 표시');

    // 회원용의 실제 글꼴·여백과 같은 설정에서 새 영수증과 예전 자료가 섞여도 계산이 독립적인지 확인한다.
    for(const file of ['member-account.css','member-panels.css']){
      await page.addStyleTag({path:path.join(__dirname,file)});
    }
    await page.evaluate(()=>{
      document.documentElement.classList.add('branded');
      const member=document.createElement('div');
      member.id='member';
      member.dataset.panel='comparison';
      const panel=document.getElementById('comparison');
      panel.before(member);
      member.append(panel);
    });
    const receipt=(visitType,total,detail={})=>({
      month:'2026-11',choice:1,visitType,total,costs:{visit:null,test:null,drug:null,other:null,...detail}
    });
    rows[0].entries=[
      receipt('consult',0),receipt('consult',20001,{visit:1000}),receipt('exam',90000,{visit:8000,test:20000}),
      receipt('partial',23720),receipt('procedure',150000),receipt('pharmacy',89300),receipt('unknown',100000)
    ];
    rows[1].entries=[receipt('pharmacy',999999999)];
    await draw();
    await el(first).click();
    await el(second).click();
    const consult=id=>el('[data-price-row="consultTotal"] [data-clinic-id="'+id+'"]');
    assert.equal(await consult(1).textContent(),'10,001원2건');
    assert.equal(await consult(2).textContent(),'자료 없음');
    assert.equal(await el('[data-price-row]').count(),1);
    assert.doesNotMatch(await el('.cp-table').textContent(),/기타|진찰비|검사비|약제비/);
    await page.getByRole('button',{name:'후기 더 보기'}).click();
    const cases=el('[data-reviews-for="1"]');
    assert.match(await cases.locator('[data-visit-type="exam"]').textContent(),/검사 포함.*90,000원.*진찰비 8,000원.*검사비 20,000원/);
    assert.match(await cases.locator('[data-visit-type="partial"]').textContent(),/일부 수납.*23,720원/);
    assert.match(await cases.locator('[data-visit-type="procedure"]').textContent(),/시술 포함.*150,000원/);
    assert.match(await cases.locator('[data-visit-type="pharmacy"]').textContent(),/약국 결제.*89,300원/);
    assert.match(await cases.locator('[data-visit-type="unknown"]').textContent(),/유형 미확인.*100,000원/);
    for(const width of [320,390,902,1440]){
      await page.setViewportSize({width,height:850});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      assert.equal(await el('.cp-table thead th').count(),3);
    }
    // 예전 항목은 분리하고, 유형이 확인되지 않은 수납만 남으면 평균을 지운다.
    rows[0].entries.unshift(entry('2026-01',13000,null));
    await draw();
    assert.equal(await el(visit).textContent(),'13,000원1건');
    assert.equal(await consult(1).textContent(),'10,001원2건');
    rows[0].entries=[receipt('partial',23720)];
    await draw();
    assert.equal(await consult(1).textContent(),'자료 없음');
    assert.equal(await el('[data-price-row]').count(),1);
    assert.match(await el('.cp-result').innerText(),/일부 수납/);
    console.log('PASS 진료·처방 평균 분리, 일부 수납·약국·검사·시술·유형 미확인 사례 표시와 이전 항목 분리');

    // 묶음 공개는 서버에서 이미 반올림한 값만 보여 주고, 개인별 자료와 작성자 수는 표시하지 않는다.
    for(const row of rows)Object.assign(row,{visibility:'grouped',entries:[],summary:null});
    rows[0].summary={costs:{consultTotal:14000,visit:8000},choices:[1]};
    await draw();
    assert.equal(await consult(1).textContent(),'약 14,000원');
    assert.equal(await consult(2).textContent(),'집계 대기');
    assert.equal(await el(visit).textContent(),'약 8,000원');
    assert.equal(await el('[data-entry]').count(),0);
    assert.doesNotMatch(await el('.cp-result').innerText(),/23,720원|일부 수납|2026년|약국 결제/);
    assert.deepEqual(errors,[]);
    console.log('PASS 묶음 공개의 진료·처방 평균과 이전 자료 구분, 개별 수납 내역 숨김');
  }finally{await browser.close()}
}
check().catch(error=>{console.error(error);process.exitCode=1});
