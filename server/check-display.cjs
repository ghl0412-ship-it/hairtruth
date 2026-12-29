'use strict';
// 인터넷 연결 없이 실제 회원 화면, 서버 코드, 임시 DB를 함께 검사한다.
// 이 검사에서 만든 가상 회원과 금액은 운영 서버나 PC 개발판과 공유하지 않는다.
const path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {pgTest}=require('./pg-test.cjs');
const {schema,memberPage,readiness}=require('./prepare-release.cjs');
const {documents,display}=require('./member-notices.cjs');
const {hosted}=require('./hosted-member.mjs');
const {sitePages}=require('./care-site.cjs');
const {catalogRows}=require('./care-handler.mjs');
const runtime=path.join(os.homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','node');
const {chromium}=require(require.resolve('playwright',{paths:[__dirname,runtime]}));
const fresh=()=>crypto.randomBytes(32).toString('hex');
const digest=text=>crypto.createHash('sha256').update(text).digest('hex');
const project='aaaaaaaaaaaaaaaaaaaa',origin='https://hairtruth.kr',url='https://'+project+'.supabase.co';
const conf={HT_RELEASE:'approved-v1',HT_INTAKE:'open',HT_SCOPE_KEY:fresh(),HT_PROJECT:project,
  SUPABASE_URL:url,SUPABASE_SECRET_KEYS:JSON.stringify({default:'sb_secret_'+fresh()}),
  HT_TRUSTED_IP_HEADER:'x-test-ip',SB_REGION:'ap-northeast-2'};
const scope=digest(conf.HT_SCOPE_KEY);
const param=x=>"convert_from(decode('"+Buffer.from(x).toString('hex')+"','hex'),'UTF8')";
let phase='시작',browser;
async function check(mode){
  phase=mode+' 설치';
  const db=pgTest();
  let page;
  try{
    db.exec("create schema extensions;create extension pgcrypto with schema extensions;create schema vault;"+
      "create table vault.decrypted_secrets(decrypted_secret text,name text unique);"+
      "create function vault.create_secret(text,text) returns void language sql as $$insert into vault.decrypted_secrets values($1,$2);$$;");
    db.exec("set ht.install_target='fresh-member-v1';"+schema(mode));
    db.exec("select ht_care_ops.initialize('"+scope+"');");
    const accounts=Array.from({length:4},()=>({id:crypto.randomUUID(),session:fresh()}));
    for(const a of accounts)db.exec("insert into ht_care.members(id,scope,handle,salt,verifier,recovery,notices,session_hash,session_until) values"+
      "('"+a.id+"','"+scope+"','"+fresh()+"','"+fresh().slice(0,32)+"','"+fresh()+"','"+fresh()+"','member-2','"+a.session+"',now()+interval '1 hour');");
    // 같은 사람이 제출한 여러 장과 별도 작성자의 자료를 구분한다. 검사비는 한 명만 입력한다.
    function receipt(i,visit){
      const id=crypto.randomUUID(),test=i===0?2145:null;
      const costs=JSON.stringify({visit,test,drug:null,other:null});
      db.exec("insert into ht_care.receipts(id,owner,expires,fingerprint,consent,state,choice,shared_at,decided_at) values"+
        "('"+id+"','"+accounts[i].id+"',now(),'"+fresh()+"','private-sensitive-mask-1','approved',2,now(),now());"+
        "insert into ht_care.receipt_prices(receipt_id,clinic,consented_at,costs,total,paid_month,visibility) values"+
        "('"+id+"',1,now(),'"+costs+"',"+(visit+(test??0))+",'2025-02','"+mode+"');");
      return id;
    }
    function rpc(op,args){
      const sql="set role service_role; select encode(convert_to(public.ht_member_request("+param(op)+","+
        param(JSON.stringify(args))+"::jsonb,'192.0.2.5')::text,'UTF8'),'hex') as answer;";
      return JSON.parse(Buffer.from(db.exec(sql).match(/answer = "([a-f0-9]+)"/)[1],'hex').toString());
    }
    const arg={scope,session:accounts[3].session},rows=()=>rpc('catalog',arg).clinics;
    assert.equal(rpc('feed',arg).error,'forbidden');
    assert.equal(rpc('catalog',{scope,session:fresh()}).error,'denied');
    assert.throws(()=>db.exec("set role service_role;select ht_care_ops.group_catalog('"+scope+"',true);"),/42501/);
    receipt(0,10121);receipt(0,10121);receipt(1,13982);
    const two=rows();
    assert.equal(two[0].summary,null);
    assert.deepEqual(two[0].entries,[]);
    const last=receipt(2,13118),three=rows();
    assert.deepEqual(three[0].entries,[]);
    if(mode==='grouped')assert.deepEqual(three[0].summary,{costs:{visit:12000},choices:[2]});
    else assert.equal(three[0].summary,null);
    for(const field of ['2025-02','10121','2145','13982','13118',last,accounts[0].id,'public_ref','receipt_id'])
      assert.ok(!JSON.stringify(three).includes(field));
    // 단일 영수증 목록이 잘못 붙은 응답을 전달하는 대신 중지한다.
    assert.throws(()=>catalogRows([{...three[0],entries:[{choice:1}]}]));
    console.log('PASS',mode,'작성자 2명·영수증 3장 미표시, 3명 도달 시 범위별 통계, 소수 비용·월·원본 제외');
    phase=mode+' 회원 화면';
    const html=memberPage(project,14,mode),app=sitePages('member',mode);
    const message=mode==='grouped'?'작성자 3명 이상':'작성자와 지정 검수자만';
    assert.ok(app.get('reviews.html').body.includes(message));
    assert.ok(html.includes(display(mode).text)&&html.includes(display(mode).costs));
    assert.ok(html.includes('검수를 요청하지 않으면 본인만 볼 수 있어요.'));
    if(mode==='private')assert.doesNotMatch(html,/병원별 금액 집계에서도|병원별 비용 집계에서도/);
    const handler=hosted(k=>conf[k],async(target,init)=>{
      assert.equal(target,url+'/rest/v1/rpc/ht_member_request');
      const {op,args}=JSON.parse(init.body);
      return Response.json(rpc(op,args));
    });
    const errors=[];
    page=await browser.newPage({viewport:{width:320,height:880},serviceWorkers:'block'});
    page.setDefaultTimeout(15000);
    page.on('pageerror',e=>errors.push(e.name));
    await page.route('**/*',async route=>{
      const req=route.request();
      if(req.url()===origin+'/account.html')return route.fulfill({body:html,contentType:'text/html; charset=utf-8'});
      if(req.url()!==url+'/functions/v1/ht-member?forceFunctionRegion=ap-northeast-2'){
        errors.push('외부 요청');return route.abort();
      }
      const response=await handler(new Request(req.url(),{method:req.method(),headers:{...req.headers(),'x-test-ip':'192.0.2.5'},body:req.postDataBuffer()}));
      await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())});
    });
    await page.goto(origin+'/account.html');
    const pwd=fresh();
    await page.fill('#username','viewer_person');await page.fill('#password',pwd);await page.fill('#confirm',pwd);
    await page.selectOption('#ageBand','adult');
    for(const id of ['terms','privacy'])await page.check('#'+id);
    await page.click('#submit');await page.click('#saved');
    // 실제 회원 메뉴를 통해 비교 화면을 연 뒤 공개 범위를 검사한다.
    await page.click('#toCompare');
    await page.waitForSelector('#comparison .cp-note');
    // 통계 화면은 개별 신고에 필요한 접수 번호 대신 문의처를 안내한다.
    if(mode==='grouped'){
      assert.equal(await page.locator('#comparison .cp-note a').getAttribute('href'),'/privacy.html');
      assert.match(await page.locator('#comparison .cp-note').innerText(),/회원 계정/);
    }
    for(const width of [320,390,1440]){
      await page.setViewportSize({width,height:880});
      const text=await page.locator('#comparison').innerText();
      assert.ok(text.includes(message));
      assert.equal(text.includes('12,000원'),mode==='grouped');
      assert.doesNotMatch(text,/2025년|2,145원|10,121원/);
      assert.equal(await page.locator('[data-entry]').count(),0);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    }
    phase=mode+' 삭제 후 재집계';
    assert.equal(rpc('remove',{scope,session:accounts[2].session,id:last}).ok,true);
    assert.equal(rows()[0].summary,null);
    // 삭제하지 않고 공개만 철회해도 최소 작성자 수를 다시 계산한다.
    const replacement=receipt(2,13118);
    if(mode==='grouped'){
      assert.equal(rows()[0].summary.costs.visit,12000);
      assert.equal(rpc('unshare',{scope,session:accounts[2].session,id:replacement}).ok,true);
    }else{
      assert.equal(rpc('unshare',{scope,session:accounts[2].session,id:replacement}).error,'missing');
    }
    assert.equal(rows()[0].summary,null);
    await page.click('#catalogRefresh');
    await page.waitForFunction(()=>!document.getElementById('comparison').innerText.includes('12,000원'));
    assert.deepEqual(errors,[]);
    console.log('PASS',mode,'320·390·1440px 회원 화면과 공개 안내 일치, 내역 삭제 후 다시 숨김');
  }finally{try{await page?.close()}finally{db.close()}}
}
(async()=>{
  browser=await chromium.launch({channel:'chrome'});
  for(const mode of ['grouped','private'])await check(mode);
  phase='두 안내문';
  const s={operator:'가상 운영자',privacyOfficer:'가상 담당자',contact:'example@example.invalid',age:14,
    visibility:'grouped',effectiveDate:'2026-12-27',project};
  assert.ok(readiness(s).length);
  const page=await browser.newPage({offline:true,viewport:{width:320,height:900}});
  const external=[];
  page.on('request',()=>external.push('요청'));
  for(const html of documents(s)){
    await page.setContent(html);
    const text=await page.locator('main').innerText();
    for(const value of [s.operator,s.privacyOfficer,s.contact,s.effectiveDate,'비공개 검토안','만 14세','법정대리인','작성자 3명'])assert.ok(text.includes(value));
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
  assert.deepEqual(external,[]);
  assert.ok(!documents({...s,operator:'<b>이름</b>'})[0].includes('<b>이름</b>'));
  console.log('PASS 약관·처리방침의 고지 일치, 임시 문구와 미승인 차단, 외부 요청 0건');
})().catch(e=>{
  console.error('공개 범위 검사 실패',phase,e.name,e.code||'',String(e.stack).match(/check-display\.cjs:\d+/g));
  process.exitCode=1;
}).finally(()=>browser?.close());
