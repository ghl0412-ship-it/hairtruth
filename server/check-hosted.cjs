'use strict';
// 운영 후보용 코드를 가상 주소와 격리된 PostgreSQL로 검사한다. 실제 서버나 키는 사용하지 않는다.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),path=require('node:path'),os=require('node:os');
const {schema,memberPage,readiness}=require('./prepare-release.cjs');
const {hosted}=require('./hosted-member.mjs');
const {pgTest}=require('./pg-test.cjs');
const {sample,careText}=require('./care-samples.mjs');
const {otp,decode}=require('./care-otp-test.cjs');
const runtime=path.join(os.homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','node');
const {chromium}=require(require.resolve('playwright',{paths:[__dirname,runtime]}));
const fresh=()=>crypto.randomBytes(32).toString('hex');
const digest=s=>crypto.createHash('sha256').update(s).digest('hex');
const key='sb_secret_'+fresh(),project='aaaaaaaaaaaaaaaaaaaa',base='https://'+project+'.supabase.co';
const url=base+'/functions/v1/ht-member?forceFunctionRegion=ap-northeast-2',origin='https://hairtruth.kr';
const env={HT_PROJECT:project,SB_REGION:'ap-northeast-2',SUPABASE_URL:base,
  SUPABASE_SECRET_KEYS:JSON.stringify({default:key}),HT_SCOPE_KEY:fresh(),HT_TRUSTED_IP_HEADER:'x-verified-ip'};
const scope=digest(env.HT_SCOPE_KEY);
const db=pgTest();
let phase='전용 DB 설치',browser,requests=0;
const param=value=>"convert_from(decode('"+Buffer.from(value).toString('hex')+"','hex'),'UTF8')";
function query(sql){
  const raw=db.exec("set role service_role;select encode(convert_to(("+sql+")::text,'UTF8'),'hex') as answer;");
  return JSON.parse(Buffer.from(raw.match(/answer = "([a-f0-9]+)"/)[1],'hex').toString());
}
const handler=hosted(name=>env[name],async (target,init)=>{
  // 인터넷으로 나가지 않고 서버가 만든 DB 요청만 로컬에서 그대로 처리한다.
  assert.equal(target,base+'/rest/v1/rpc/ht_member_request');
  assert.equal(init.headers.apikey,key);
  const {op,args,source}=JSON.parse(init.body);
  requests++;
  return Response.json(query('public.ht_member_request('+param(op)+','+param(JSON.stringify(args))+'::jsonb,'+param(source)+')'));
});
async function request(data,status,headers={}){
  const reply=await handler(new Request(url,{method:'POST',headers:{origin,'content-type':'application/json',
    'x-verified-ip':'192.0.2.21',...headers},body:JSON.stringify(data)}));
  assert.equal(reply.status,status);
  assert.equal(reply.headers.get('access-control-allow-origin'),origin);
  return reply.json();
}
async function check(){
  db.exec("create schema extensions;create extension pgcrypto with schema extensions;create schema vault;"+
    "create table vault.decrypted_secrets(decrypted_secret text,name text unique);"+
    "create function vault.create_secret(text,text) returns void language sql as $$insert into vault.decrypted_secrets values($1,$2);$$;");
  assert.throws(()=>db.exec(schema()));
  const install="set ht.install_target='fresh-member-v1';"+schema('individual');
  db.exec(install);
  assert.throws(()=>db.exec(install));
  db.exec("select ht_care_ops.initialize('"+scope+"');");
  assert.throws(()=>db.exec("set role anon;select public.ht_health();"));
  assert.throws(()=>db.exec("set role service_role;select public.ht_care_call('status','{}');"));
  const health=()=>query('public.ht_health()');
  assert.equal(health().expiredPhotos,0);
  console.log('PASS 빈 전용 DB 설치, 무승인·재설치·이전 호출 거부, 비공개 상태 점검');
  phase='운영 설정 차단';
  const signup={action:'signup',username:'tester_one',password:fresh(),terms:true,privacy:true,
    ageBand:'adult',guardianDeclared:false,notice:'member-2'};
  assert.equal((await request(signup,503)).code,undefined);
  env.HT_RELEASE='approved-v1';
  // 같은 503이라도 운영 설정 오류와 의도적인 접수 중단을 구분해야 한다.
  assert.equal((await request(signup,503)).code,'intake_paused');
  env.HT_INTAKE='open';
  await request(signup,403,{origin:'https://example.org'});
  // 만 14세 미만, 보호자 동의 미확인, 예전 가입 양식은 서버와 DB 모두 거절해야 한다.
  for(const age of [
    {ageBand:'under14',guardianDeclared:true},{ageBand:'teen',guardianDeclared:false},
    {ageBand:'teen',guardianDeclared:'true'},{ageBand:'adult',guardianDeclared:true},
    {ageBand:null,guardianDeclared:false},{ageBand:'adult',guardianDeclared:undefined},
    {ageBand:undefined,guardianDeclared:undefined,ageConfirmed:true,notice:'member-1'}
  ]){
    await request({...signup,...age},403);
    const input=param(JSON.stringify({notice:'member-2',...age}));
    assert.equal(query("public.ht_member_request('signup',"+input+"::jsonb,'192.0.2.21')").error,'forbidden');
  }
  await request({...signup,lab:fresh()},403);
  await request(signup,503,{'x-verified-ip':''});
  // 전달받은 접속지가 한 사람의 유효한 주소가 아니면 DB에 보내지 않는다.
  for(const value of ['999.1.1.1','abcd','192.0.2.1,192.0.2.2',':::','1.2.3','0192.0.2.4'])
    await request(signup,503,{'x-verified-ip':value});
  const ipHeader=env.HT_TRUSTED_IP_HEADER;
  delete env.HT_TRUSTED_IP_HEADER;
  await request(signup,503,{undefined:'192.0.2.24'});
  env.HT_TRUSTED_IP_HEADER=ipHeader;
  env.SB_REGION='us-east-1';await request(signup,503);env.SB_REGION='ap-northeast-2';
  env.HT_PROJECT='czvwbhureqzcdbobtmfz';await request(signup,503);env.HT_PROJECT=project;
  assert.equal(requests,0);
  assert.equal((await handler(new Request(url,{method:'OPTIONS',headers:{origin}}))).status,204);
  // 운영자가 나중에 설정을 채워도 이 미승인 예시는 계속 차단돼야 한다.
  assert.ok(readiness({verified:{}}).length);
  assert.equal(query("public.ht_member_request('signup','{}','192.0.2.21')").error,'forbidden');
  console.log('PASS 운영 미승인, 접수 중단, 타 도메인·지역·시험 서버, 연령·접속지 미확인 차단');
  phase='운영 후보 브라우저와 DB';
  const html=memberPage(project,14,'individual');
  assert.match(html,/첫 사례부터 표시되며 결제 월과 금액으로 나를 알아볼 수 있습니다/);
  assert.match(html,/script-src 'sha256-/);
  assert.doesNotMatch(html.split('<script>')[0],/PC 미리보기|이 PC의 임시 저장소|시험 종료 시까지/);
  for(const secret of [key,env.HT_SCOPE_KEY,'czvwbhureqzcdbobtmfz'])assert.ok(!html.includes(secret));
  browser=await chromium.launch({channel:'chrome'});
  const page=await browser.newPage({viewport:{width:390,height:860}});
  page.setDefaultTimeout(18000);
  const errors=[];
  // 응답 유실 시험에서는 실제 임시 DB 처리가 끝난 다음에만 브라우저 연결을 한 번 끊는다.
  let disconnect='';
  const dropped=[];
  page.on('pageerror',e=>errors.push(e.name));
  await page.route('**/*',async route=>{
    const req=route.request();
    if(req.url()===origin+'/account.html')return route.fulfill({contentType:'text/html; charset=utf-8',body:html});
    if(req.url()!==url){errors.push('unknown');return route.abort()}
    const reply=await handler(new Request(url,{method:req.method(),headers:{...req.headers(),'x-verified-ip':'192.0.2.22'},
      body:req.postDataBuffer()}));
    if(disconnect&&req.method()==='POST'&&req.postDataJSON().action===disconnect){
      dropped.push([disconnect,reply.status]);
      disconnect='';
      return route.abort('connectionreset');
    }
    await route.fulfill({status:reply.status,headers:Object.fromEntries(reply.headers),body:Buffer.from(await reply.arrayBuffer())});
  });
  await page.goto(origin+'/account.html');
  // 서버 주소는 가짜 주소로 가로챈 상태에서 가입 전에 보이는 설명도 확인한다.
  assert.doesNotMatch(await page.locator('body').innerText(),/PC 미리보기|가상 자료|시험 가입|시험용 비밀번호|개발판/);
  const ageBand=page.locator('#ageBand'),guardian=page.locator('#guardianDeclared');
  assert.equal(await ageBand.evaluate(el=>el.required),true);
  await ageBand.selectOption('teen');await guardian.check();
  await page.click('#login');
  assert.equal(await ageBand.evaluate(el=>el.required),false);
  assert.equal(await guardian.evaluate(el=>el.required||el.checked),false);
  await page.click('#reset');
  assert.equal(await ageBand.evaluate(el=>el.required),false);
  await page.click('#signup');
  assert.equal(await ageBand.inputValue(),'');
  await page.fill('#username','portal_example');await page.fill('#password',signup.password);
  await page.fill('#confirm',signup.password);
  for(const id of ['terms','privacy'])await page.check('#'+id);
  // 가입 정보가 모두 채워진 상태에서도 연령 기준을 통과하기 전에는 전송하지 않는다.
  for(const choice of ['under14','teen']){
    await ageBand.selectOption(choice);
    await page.click('#submit');
    assert.equal(await page.locator('#auth').evaluate(form=>form.checkValidity()),false);
    assert.equal(requests,0);
  }
  await guardian.check();await ageBand.selectOption('adult');
  assert.equal(await guardian.isVisible(),false);
  await ageBand.selectOption('teen');
  assert.equal(await guardian.isChecked(),false);
  await guardian.check();
  // 점검 중에는 가입 요청이 DB에 닿지 않으며 기존 아이디로 로그인하라는 안내도 나오면 안 된다.
  env.HT_INTAKE='paused';
  await page.click('#submit');
  await page.waitForSelector('#message.error');
  assert.match(await page.textContent('#message'),/점검 중/);
  assert.doesNotMatch(await page.textContent('#message'),/먼저 로그인/);
  assert.equal(requests,0);
  env.HT_INTAKE='open';
  await page.fill('#password',signup.password);await page.fill('#confirm',signup.password);
  await page.click('#submit');await page.click('#saved');
  // 실제로 비교 메뉴를 열어야 병원 목록이 보인다.
  await page.click('#toCompare');await page.waitForSelector('#comparison [data-compare-id]');
  assert.equal(await page.isVisible('#sample'),false);
  assert.doesNotMatch(await page.locator('body').innerText(),/가상 자료|가상 후기|가상 영수증|시험 계정|이 PC에/);
  // 새 전용 DB 설치 파일로 만든 임시 DB에도 전국 19곳과 기존 목포 6곳이 모두 있어야 한다.
  assert.equal(await page.locator('[data-compare-id]').count(),25);
  assert.deepEqual(errors,[]);
  console.log('PASS 비공개 Chrome에서 점검 안내, 접수 재개 후 가입 및 병원 25곳 조회, 브라우저에 서버 비밀값 없음');
  // 브라우저로 가입한 가상 계정에 승인 건을 만들어 철회 취소와 실행을 차례로 확인한다.
  phase='개인 내역 유지와 공개 철회 화면';
  const itemId=crypto.randomUUID();
  db.exec("insert into ht_care.receipts(id,owner,expires,fingerprint,consent,state,choice,shared_at,decided_at) "+
    "select '"+itemId+"',id,now(),'"+fresh()+"','private-sensitive-mask-1','approved',2,now(),now() "+
    "from ht_care.members where handle='"+digest('id:portal_example')+"';"+
    "insert into ht_care.receipt_prices(receipt_id,clinic,consented_at,costs,total,paid_month,visibility) "+
    "values('"+itemId+"',1,now(),jsonb_build_object('visit',17500,'test',null,'other',null,'drug',null),17500,'2026-01','individual');");
  await page.click('#toHistory');
  const stop=page.locator('#items .unshare');
  await stop.waitFor();
  await page.click('#toCompare');
  await page.waitForSelector('#controls:not([inert])');
  assert.match(await page.locator('#comparison').innerText(),/17,500원/);
  await page.click('#toHistory');
  page.once('dialog',dialog=>dialog.dismiss());
  await stop.click();
  assert.equal(await stop.count(),1);
  page.once('dialog',dialog=>dialog.accept());
  await stop.click();
  await page.waitForFunction(()=>document.getElementById('message').textContent.includes('공개를 철회했어요'));
  assert.equal(await stop.count(),0);
  assert.match(await page.locator('#items').innerText(),/17,500원/);
  await page.click('#toCompare');
  await page.waitForSelector('#controls:not([inert])');
  assert.doesNotMatch(await page.locator('#comparison').innerText(),/17,500원/);
  await page.click('#toHistory');
  assert.deepEqual(errors,[]);
  console.log('PASS 모바일에서 철회 취소 시 유지, 철회 실행 후 본인 기록만 유지');
  phase='접수와 검수';
  const {token}=await request(signup,201);
  assert.match(db.exec("select count(*) as agreed from ht_care.members where notices='member-2' and policy_version=3 and age_confirmed_at is not null;"),/agreed = "2"/);
  assert.match(db.exec("select count(*) as teens from ht_care.members where guardian_declared and handle='"+digest('id:portal_example')+"';"),/teens = "1"/);
  assert.match(db.exec("select count(*) as adults from ht_care.members where not guardian_declared and handle='"+digest('id:tester_one')+"';"),/adults = "1"/);
  console.log('PASS 만 14세 미만·동의 미확인 차단, 연령 전환 시 초기화, 청소년과 성인 응답 구분');
  phase='인증 앱 등록과 탈퇴 성공 직후 연결 끊김';
  // 설정 키를 받지 못했어도 서버의 일회용 코드는 소모됐다. 새로고침하면 인증 단계에 머물러야 한다.
  const lostProof=fresh(),browserHandle=digest('id:portal_example');
  db.exec("select ht_care.nominate('"+scope+"',id,'"+digest(lostProof)+"') from ht_care.members where handle='"+browserHandle+"';");
  await page.click('#refresh');await page.fill('#enrollProof',lostProof);
  disconnect='claim';
  await page.click('#enroll');await page.waitForSelector('#message.error');
  assert.match(await page.textContent('#message'),/인증 앱 재등록/);
  assert.equal(await page.textContent('#setupKey'),'');
  assert.equal(await page.isVisible('#enrollForm'),false);
  await page.click('#refresh');await page.waitForSelector('#verifyForm');
  assert.equal(await page.isVisible('#review'),false);
  // 비밀번호가 틀렸을 때는 로그인 상태를 유지하고, 탈퇴 성공 뒤 응답이 끊기면 개인 내역을 즉시 지운다.
  // 등록을 마치지 않아도 회원 내역과 계정 관리는 계속 이용할 수 있다.
  await page.click('#toHistory');
  await page.click('#manage');
  for(const password of [fresh(),signup.password]){
    if(password===signup.password)disconnect='withdraw';
    await page.fill('#current',password);
    page.once('dialog',dialog=>dialog.accept());
    await page.click('#withdraw');await page.waitForSelector('#controls[aria-busy="false"]');
    if(password!==signup.password){
      assert.match(await page.textContent('#message'),/현재 비밀번호/);
      assert.equal(await page.isVisible('#member'),true);
    }
  }
  assert.deepEqual(dropped,[['claim',200],['withdraw',200]]);
  assert.equal(await page.isVisible('#guest'),true);
  assert.equal(await page.textContent('#items'),'');
  assert.match(await page.textContent('#message'),/탈퇴 결과를 확인하지 못해/);
  assert.match(db.exec("select count(*) as left_count from ht_care.members where handle='"+browserHandle+"';"),/left_count = "0"/);
  assert.deepEqual(errors,[]);
  console.log('PASS 등록 응답 유실 후 재등록 안내, 잘못된 비밀번호 처리, 탈퇴 응답 유실 후 화면 정리와 실제 삭제');
  phase='접수와 검수';
  const staff=await request({...signup,username:'tester_two'},201);
  const proof=fresh();
  db.exec("select ht_care.nominate('"+scope+"',id,'"+digest(proof)+"') from ht_care.members where handle='"+digest('id:tester_two')+"';");
  const {setupKey}=await request({action:'claim',token:staff.token,proof},200);
  const reviewer=(await request({action:'verify',token:staff.token,otp:otp(decode(setupKey))},200)).token;
  const s=sample(0);
  const fields={action:'upload',token,masked:true,consent:true,sensitive:true,clinic:1};
  const rejected=await request({...fields,width:s.width,height:s.height,pixels:Buffer.from(s.pixels).toString('base64')},400);
  assert.match(rejected.error,/연습용/);
  // 공개 예시와 독립된 가상 검사표를 만들어 접수한다. 사람의 정보나 실제 영수증은 쓰지 않는다.
  const width=540,height=450,paper=Buffer.alloc(width*height,255);
  for(const [line,text] of ['가상 자료','진료비 영수증','결제일 2026-01-15','결제금액 10,000원'].entries()){
    const glyph=careText(text,24,.08);
    for(let y=0;y<glyph.height;y++)for(let x=0;x<glyph.width;x++)
      paper[(line*90+y+40)*width+40+x]=255-glyph.pixels[y*glyph.width+x];
  }
  const upload={...fields,width,height,pixels:paper.toString('base64')};
  const {id}=await request(upload,201);
  // 동의한 범위를 바꾸거나 누락한 요청을 먼저 거절한 뒤 정상 동의를 검사한다.
  const feedback={action:'feedback',token,id,choice:2,clinic:1,share:true,priceConsent:true};
  await request(feedback,400);
  await request({...feedback,visibility:'grouped'},400);
  await request({...feedback,visibility:'individual'},200);
  // 승인 전에는 공개 철회 대신 검수 요청 취소를 사용한다.
  await request({action:'unshare',token,id},404);
  assert.equal(health().pending,1);
  const {ticket}=await request({action:'inspect',token:reviewer,id},200);
  await request({action:'decide',token:reviewer,id,ticket,state:'approved',checked:true,reason:null,
    clinic:1,month:'2026-01',total:10000,costs:{visit:10000,test:null,drug:null,other:null}},200);
  assert.equal((await request({action:'catalog',token},200)).clinics[0].entries[0].total,10000);
  // 과거에 동의한 범위가 없거나 통계만 허용한 자료는 개별 목록에서 사라져야 한다.
  for(const value of ['null',"'grouped'","'private'"]){
    db.exec("update ht_care.receipt_prices set visibility="+value+" where receipt_id='"+id+"';");
    assert.deepEqual((await request({action:'catalog',token},200)).clinics[0].entries,[]);
  }
  db.exec("update ht_care.receipt_prices set visibility='individual' where receipt_id='"+id+"';");
  console.log('PASS 개별 공개에 동의하지 않은 과거 자료 제외');
  assert.match(db.exec("select count(*)>0 as logged from ht_care_ops.history where source='192.0.2.21' and action='approved';"),/logged = "t"/);
  env.HT_INTAKE='paused';
  // 접수 중단 중에도 본인이 공개만 중지할 수 있어야 한다. 기존 신고도 목록에서 사라진다.
  const ref=(await request({action:'catalog',token:reviewer},200)).clinics[0].entries[0].ref;
  await request({action:'report',token:reviewer,id:ref,reason:1},200);
  assert.equal((await request({action:'issues',token:reviewer},200)).issues.length,1);
  await request({action:'unshare',token:reviewer,id},404);
  assert.equal((await request({action:'status',token},200)).items[0].displaying,true);
  await request({action:'unshare',token,id},200);
  await request({action:'unshare',token,id},404);
  const own=(await request({action:'status',token},200)).items[0];
  assert.equal(own.displaying,false);assert.equal(own.total,10000);
  assert.equal((await request({action:'catalog',token:reviewer},200)).clinics[0].entries.length,0);
  assert.equal((await request({action:'issues',token:reviewer},200)).issues.length,0);
  await request({action:'report',token:reviewer,id:ref,reason:1},404);
  assert.throws(()=>db.exec("update ht_care.receipt_prices set visibility='individual' where receipt_id='"+id+"';"),/23514/);
  console.log('PASS 남의 공개 철회 차단, 접수 중단 중 본인 철회와 개인 내역 보존, 금액·신고 제외와 재공개 차단');
  // 다른 회원의 조회가 많아도 본인 삭제와 탈퇴 요청이 함께 막히지 않아야 한다.
  db.exec("update ht_care.runs set win=now(),requests=155;");
  await request(upload,503);await request({action:'remove',token,id},200);
  await request({action:'withdraw',token,password:signup.password},200);
  assert.equal((await request({action:'catalog',token:reviewer},200)).clinics[0].entries.length,0);
  db.exec('select ht_care_ops.cleanup();');
  assert.equal(health().pending,0);
  console.log('PASS 가상 영수증 접수·검수·승인, 접속지 기록, 긴급 중단 후 사용자 삭제·탈퇴, 정리 확인');
}
check().catch(e=>{
  console.error('운영 후보 검사 실패',phase,e.name,e.code||'',e.name==='AssertionError'?'결과 불일치':e.message.split('\n')[0].slice(0,96),
    String(e.stack).match(/check-hosted\.cjs:\d+/g));
  process.exitCode=1;
}).finally(async()=>{try{await browser?.close()}finally{db.close()}});
