'use strict';
// 실행 방법은 node scripts/check-national.cjs 입니다. 서버를 켜거나 위치 권한을 줄 필요가 없습니다.
const assert=require('node:assert/strict');
const path=require('node:path'),os=require('node:os');
const runtime=path.join(os.homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','node');
const {chromium}=require(require.resolve('playwright',{paths:[__dirname,runtime]}));
const origin='https://hairtruth.kr';
const files=new Set(['index.html','hospitals.html','price.html','shared.js','analytics-events.js','price-data-status.js','site.css']);

// 검사에 쓰는 고정 좌표와 각 병원 사이의 직선거리를 구해 반경별 결과와 대조합니다.
const point={latitude:37.498,longitude:127.028,accuracy:10};
function distanceKm({lat,lng}){
  const rad=Math.PI/180;
  const a=point.latitude*rad,b=lat*rad;
  return 6371*Math.acos(Math.sin(a)*Math.sin(b)+Math.cos(a)*Math.cos(b)*Math.cos((lng-point.longitude)*rad));
}

// 화면 전체의 가로 스크롤과 지도 위에서 서로를 가리는 지역 버튼을 따로 확인합니다.
async function checkLayout(page){
  const problems=await page.evaluate(()=>{
    const issues=[];
    if(document.documentElement.scrollWidth>innerWidth)issues.push('가로 넘침');
    const list=document.querySelector('#map-list');
    if(list&&list.scrollWidth>list.clientWidth)issues.push('병원 목록 안쪽 가로 넘침');
    const buttons=[...document.querySelectorAll('#nationwide [data-province]')];
    for(const [i,button] of buttons.entries()){
      const a=button.getBoundingClientRect();
      if(!a.width||!a.height||a.left<0||a.right>innerWidth)issues.push(button.dataset.province+' 위치');
      if(button.scrollWidth>button.clientWidth)issues.push(button.dataset.province+' 글자 넘침');
      for(const other of buttons.slice(i+1)){
        const b=other.getBoundingClientRect();
        if(a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top){
          issues.push(button.dataset.province+'·'+other.dataset.province+' 겹침');
        }
      }
    }
    return issues;
  });
  assert.deepEqual(problems,[],page.viewportSize().width+'px 화면 확인 '+problems.join(', '));
}

async function check(){
  const {national}=await import('./national-data.mjs');
  const regions=[...new Set(national.map(c=>c.region))];
  assert.equal(regions.length,17);
  assert.equal(national.length,19);
  const browser=await chromium.launch({channel:'chrome'});
  try{
    const context=await browser.newContext({serviceWorkers:'block'});
    const errors=[];
    // 실제 요청은 한 건도 전송하지 않습니다. 허용 목록에 없는 파일이나 외부 호출은 실패로 기록합니다.
    await context.route('**/*',async route=>{
      const url=new URL(route.request().url()),file=url.pathname.slice(1);
      if(url.origin!==origin||!files.has(file)||route.request().method()!=='GET'){
        errors.push('예상하지 않은 요청 '+url.origin+url.pathname);
        return route.abort();
      }
      return route.fulfill({path:path.resolve(__dirname,'..',file)});
    });
    // 실제 위치를 읽을 수 없도록 페이지 코드가 시작되기 전에 가짜 응답으로 교체합니다.
    await context.addInitScript(coords=>{
      window.locationCalls=0;
      Object.defineProperty(navigator,'geolocation',{value:{
        getCurrentPosition(success,failure){
          window.locationCalls++;
          if(window.pauseLocation)window.lateResult=()=>success({coords,timestamp:Date.now()});
          else if(window.denyLocation)setTimeout(()=>failure({code:1,message:'위치 권한 거부'}),0);
          else setTimeout(()=>success({coords,timestamp:Date.now()}),0);
        }
      }});
    },point);
    const page=await context.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror',e=>errors.push(e.message));
    const map=page.locator('#nationwide');
    const el=selector=>map.locator(selector);
    const query=el('#national-query');
    const cards=el('article[data-national-id]');
    const card=id=>el('article[data-national-id="'+id+'"]');
    const province=name=>el('[data-province="'+name+'"]');
    // 확인할 때는 정렬 순서와 관계없이 화면에 남은 병원 번호가 정확히 같은지 봅니다.
    const ids=()=>el('article[data-national-id]:visible').evaluateAll(rows=>rows.map(r=>Number(r.dataset.nationalId)));
    async function results(expected){
      assert.deepEqual((await ids()).sort(),expected.map(c=>c.id).sort(),'검색 결과가 예상과 다릅니다');
      assert.equal(await el('[data-none]').isVisible(),expected.length===0);
    }
    async function open(file){
      await page.goto(origin+'/'+file+'.html');
      await map.waitFor();
      assert.equal(await page.evaluate(()=>window.locationCalls),0,'위치 버튼을 누르기 전에 권한을 요청했습니다');
      assert.deepEqual(errors,[]);
      await results(national);
      await checkLayout(page);
    }

    for(const width of [320,390,1440]){
      await page.setViewportSize({width,height:850});
      await open('index');
      assert.equal(await el('button[data-province]').count(),17);
      // 약도에 17개 지역 경계와 병원마다 하나씩 위치 표시가 있는지 확인합니다.
      assert.equal(await el('svg [data-land]').count(),regions.length);
      const pins=await el('svg [data-pin]').evaluateAll(nodes=>nodes.map(n=>Number(n.dataset.pin)));
      assert.deepEqual(pins.sort(),national.map(c=>c.id).sort());
      // 전화, 카카오맵과 공식 사이트는 링크만 확인합니다. 실제 전화나 외부 이동은 하지 않습니다.
      const details=await cards.evaluateAll(rows=>rows.map(row=>({
        id:Number(row.dataset.nationalId),text:row.textContent,links:[...row.querySelectorAll('a')].map(a=>a.href),
        mark:!!row.querySelector('[data-mark]'),pick:!!row.querySelector('[data-pick]')
      })));
      for(const item of details){
        const c=national.find(c=>c.id===item.id);
        assert.ok(item.text.includes(c.name)&&item.text.includes(c.address)&&item.mark&&item.pick,c.name);
        assert.ok(item.links.some(url=>url.replaceAll('-','')==='tel:'+c.tel.replaceAll('-','')),c.name+' 전화');
        const kakao='https://map.kakao.com/link/map/'+encodeURIComponent(c.name)+','+c.lat+','+c.lng;
        assert.ok(item.links.includes(kakao),c.name+' 지도 좌표');
        assert.ok(item.links.includes(new URL(c.source).href),c.name+' 공식 안내');
      }
      // 17개 지역을 차례로 선택한 뒤 해제합니다. 반복 검사는 화면 안에서 처리하고
      // 아래 두 곳 비교 과정에서는 마우스로 충남과 서울 버튼을 직접 누릅니다.
      const selections=await el('button[data-province]').evaluateAll(buttons=>{
        const shown=()=>[...document.querySelectorAll('#map-list article:not([hidden])')].map(c=>Number(c.dataset.nationalId)).sort();
        return buttons.map(b=>{
          b.click();
          const ids=shown();
          b.click();
          return {region:b.dataset.province,ids,restored:shown().length};
        });
      });
      assert.deepEqual(selections.map(row=>row.region).sort(),[...regions].sort());
      for(const {region,ids,restored} of selections){
        assert.deepEqual(ids,national.filter(c=>c.region===region).map(c=>c.id).sort(),region+' 목록');
        assert.equal(restored,national.length,region+' 선택 해제');
      }
      for(const kind of ['clinic','oriental','transplant','']){
        await el('button[data-kind="'+kind+'"]').click();
        await results(national.filter(c=>!kind||c.kind===kind));
      }
      const moem=national.find(c=>c.id===102);
      // 이름에 서울이 들어간 타 지역 병원과 서울에 있는 병원을 구분합니다.
      await province('충북').click();
      await query.fill('서울');
      await results(national.filter(c=>c.region==='서울'));
      await query.fill('분당서울');
      await results(national.filter(c=>c.id===103));
      await query.fill('서울특별시 강남구');
      await results([moem]);
      for(const term of ['모엠','ㅁㅇㅇㅇ','테헤란로']){
        await query.fill(term);
        await results([moem]);
      }
      await query.fill('등록되지않은병원');
      await results([]);
      await el('[data-reset-map]').click();
      assert.equal(await query.inputValue(),'');
      await results(national);
      // 홈페이지에서 찜한 곳을 같은 탭의 병원 찾기에서도 확인하고 다시 해제합니다.
      await card(moem.id).locator('[data-mark]').click();
      await open('hospitals');
      await el('[data-faves]').click();
      await results([moem]);
      await card(moem.id).locator('[data-mark]').click();
      await results([]);
      await el('[data-reset-map]').click();
      await results(national);
      // 지역을 바꾸고 두 번째 병원을 골라도 비교 페이지에 두 이름이 선택 순서대로 나와야 합니다.
      const chosen=[national.find(c=>c.id===110),national.find(c=>c.id===101)];
      const compare=el('[data-go-compare]');
      for(const c of chosen){
        assert.ok(await compare.isDisabled());
        await province(c.region).click();
        await card(c.id).locator('[data-pick]').click();
      }
      assert.ok(await compare.isEnabled());
      await checkLayout(page);
      await compare.click();
      await page.locator('#compare').waitFor();
      const url=new URL(page.url());
      assert.equal(url.pathname,'/price.html');
      assert.equal(url.hash,'#compare');
      assert.deepEqual([...url.searchParams],[['pair',chosen.map(c=>c.id).join(',')]]);
      assert.deepEqual(await page.locator('#compare [data-name]').allTextContents(),chosen.map(c=>c.name));
      await checkLayout(page);
      console.log('PASS',width,'px 지도 배치, 병원 링크, 지역·분류·초성 검색, 찜, 두 병원 비교');
    }

    // 같은 지역에서도 점마다 다른 병원을 가리키는지 확인합니다.
    await open('hospitals');
    await el('[data-pin="102"]').click();
    assert.ok(await card(102).evaluate(node=>node.classList.contains('from-pin')));
    await results(national.filter(c=>c.region==='서울'));
    // 위치 권한을 묻는 도중 초기화하면 나중에 도착한 좌표를 사용하지 않습니다.
    await page.evaluate(()=>{window.pauseLocation=true});
    await el('[data-location]').click();
    await el('[data-reset-map]').click();
    await page.evaluate(()=>window.lateResult());
    assert.ok(await el('[data-km]').isHidden());
    assert.equal(await el('[data-distance]').allTextContents().then(values=>values.join('')),'');
    await results(national);
    // 거부해도 전체 목록에서 계속 찾을 수 있고, 허용한 경우에만 거리로 좁혀야 합니다.
    await open('hospitals');
    await page.evaluate(()=>{window.denyLocation=true});
    await el('[data-location]').click();
    await el('[data-map-note]').filter({hasText:/거부|허용|권한|위치.*없/}).waitFor();
    assert.equal(await page.evaluate(()=>window.locationCalls),1);
    await results(national);
    await open('hospitals');
    await el('[data-location]').click();
    const km=el('[data-km]');
    for(const radius of ['5','10','30','50','']){
      await km.selectOption(radius);
      const nearby=national.filter(c=>!radius||distanceKm(c)<=Number(radius));
      await results(nearby);
      assert.deepEqual(await ids(),nearby.sort((a,b)=>distanceKm(a)-distanceKm(b)).map(c=>c.id),'가까운 순서 확인');
    }
    await el('[data-location]').click();
    assert.ok(await km.isHidden());
    await results(national);
    assert.equal(await page.evaluate(()=>window.locationCalls),1);
    assert.equal(await page.evaluate(()=>sessionStorage.length+localStorage.length),0,'위치 사용 후 브라우저에 데이터가 남았습니다');
    assert.deepEqual(errors,[]);
    console.log('PASS 위치 거부·허용, 반경별 병원 목록, 외부 전송 및 위치 저장 없음');
  }finally{await browser.close()}
}
check().catch(e=>{console.error(e);process.exitCode=1});
