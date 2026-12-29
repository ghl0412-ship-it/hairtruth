'use strict';
// 기본값은 일회용 로컬 PostgreSQL이다. 외부 검사는 별도 명령으로만 시작한다.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {pathToFileURL}=require('node:url');
const {randomBytes,createHash}=require('node:crypto');
const assert=require('node:assert/strict');
const {setTimeout:delay}=require('node:timers/promises');
const remote=process.argv.includes('--seoul');
const endpoint='https://czvwbhureqzcdbobtmfz.supabase.co/functions/v1/ht-invite?forceFunctionRegion=ap-northeast-2';
const random=()=>randomBytes(32).toString('hex');
const hash=text=>createHash('sha256').update(text).digest('hex');
const filename=path.join(__dirname,'cloud-preview.html');
const headers={'content-type':'application/json','x-region':'ap-northeast-2'};
let stage='초기화',db,browser,onFailure;
const report=message=>{stage=message;console.log(message)};
const openAccount=()=>({invite:random(),password:random()});
const primary=openAccount(),other=openAccount();
const approved=data=>data.status>=200&&data.status<300;
const code=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);

async function main(){
  const {cloudHandler}=await import('./cloud-handler.mjs');
  const runtime=path.join(os.homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','node');
  const {chromium}=require(require.resolve('playwright',{paths:[__dirname,runtime]}));
  let rpc;
  if(!remote){
    db=require('./pg-test.cjs').pgTest();
    db.exec(fs.readFileSync(path.join(__dirname,'cloud-schema.sql'),'utf8'));
    rpc=(op,args)=>db.rpc(op,args,true);
    for(const role of ['anon','authenticated']){
      for(const query of ["select public.ht_cloud_call('status','{}')","select count(*) from ht_cloud.passes","select ht_cloud.invite()"]){
        assert.throws(()=>db.exec('set role '+role+'; '+query+';'),/42501/);
      }
    }
    assert.throws(()=>db.exec('set role service_role; select ht_cloud.invite();'),/42501/);
    report('PASS 일반 사용자 DB 직접 접근 및 서버의 자체 초대 발급 차단');
  }
  const api=async (action,params={},region='ap-northeast-2',origin='null')=>{
    const req=new Request(endpoint,{method:'POST',headers:{...headers,origin},redirect:'error',
      signal:AbortSignal.timeout(16000),body:JSON.stringify({action,...params})});
    const response=remote?await fetch(req):await cloudHandler(region,rpc)(req);
    if(remote&&response.headers.get('x-sb-edge-region')!=='ap-northeast-2'){
      console.error('서울 실행 지역 확인 실패');
      throw Object.assign(Error('region'),{status:response.status});
    }
    const data=await response.json();
    assert.ok(!Object.keys(data).some(k=>/password|invite|salt|verifier|hash|session/i.test(k)));
    return {status:response.status,data};
  };
  browser=await chromium.launch({channel:'chrome'});
  const context=await browser.newContext({viewport:{width:375,height:812}});
  const page=await context.newPage(),errors=[];
  page.setDefaultTimeout(20000);
  page.on('pageerror',()=>errors.push('JS'));
  page.on('dialog',dialog=>dialog.accept());
  // 실제 연결 때는 라우팅 대체 없이 파일을 그대로 사용한다.
  let dropSavedReply=false,submits=0;
  if(!remote)await context.route('https://**/*',async route=>{
    const req=route.request();
    if(req.url()!==endpoint)return route.abort();
    const res=await cloudHandler('ap-northeast-2',rpc)(new Request(req.url(),{
      method:req.method(),headers:await req.allHeaders(),body:req.postDataBuffer()}));
    // DB 저장 직후 연결이 끊긴 경우, 화면이 중복 전송을 막고 조회로 복구되는지 본다.
    if(req.method()==='POST'&&req.postDataJSON().action==='submit'){
      submits++;
      if(dropSavedReply&&res.status===201){dropSavedReply=false;return route.abort()}
    }
    await route.fulfill({status:res.status,headers:Object.fromEntries(res.headers),body:await res.text()});
  });
  await page.goto(pathToFileURL(filename).href);
  const signup={...primary,agreed:true};
  if(!remote){
    assert.equal((await api('signup',signup,'us-east-1')).status,503);
    assert.equal((await api('signup',signup,undefined,'https://example.org')).status,403);
    assert.equal((await api('signup',{...signup,agreed:false})).status,400);
    assert.equal((await api('signup',{...signup,photo:'forbidden'})).status,400);
    assert.equal((await api('signup',{...signup,password:'a'.repeat(2500)})).status,400);
  }
  report('초대 없는 가입 차단 확인 중');
  const unknown=await api('signup',{...openAccount(),agreed:true});
  if(unknown.status!==401||!unknown.data.error)throw Object.assign(Error('denied'),{status:unknown.status});
  report('PASS 초대 없는 가입 차단');
  if(remote){
    // 시험 초대의 확인값만 PC 임시 폴더로 전달한다. 원문은 프로세스 메모리에서만 사용한다.
    const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'ht-cloud-qa-'));
    const requestFile=path.join(scratch,'request.json');
    try{
      fs.writeFileSync(requestFile,JSON.stringify([hash(primary.invite),hash(other.invite)]),{flag:'wx',mode:0o600});
      report('시험 계정 2건 준비 중 · '+path.basename(scratch)+' · 키 입력은 필요 없어요.');
      const end=Date.now()+300000;
      while(!fs.existsSync(path.join(scratch,'approved'))){
        if(Date.now()>end)throw Error('approval timeout');
        await delay(1000);
      }
    }finally{
      fs.rmSync(requestFile,{force:true});
      fs.rmSync(path.join(scratch,'approved'),{force:true});
      fs.rmdirSync(scratch);
    }
  }else{
    for(const who of [primary,other])db.exec("insert into ht_cloud.passes(invitation) values('"+hash(who.invite)+"');");
  }
  // 가입 후 검사가 중단되면 이번에 생성한 임의 코드와 비밀번호로 다시 인증된 계정만 지운다.
  // 가입하지 않은 코드와 연결 실패 건은 DB 만료 작업이 정리한다.
  if(remote)onFailure=async()=>{
    const outcomes=await Promise.allSettled([primary,other].map(async who=>{
      const login=await api('login',who);
      if(!approved(login)||!code(login.data.token))return false;
      const out=await api('withdraw',{token:login.data.token,password:who.password});
      return approved(out)&&out.data.ok===true;
    }));
    console.log('검사 중단 후 탈퇴 확인',outcomes.filter(r=>r.value===true).length,'건 · 남은 자료는 서버에서 확인하세요.');
  };
  const fits=async()=>{
    for(const width of [320,390,1440]){
      await page.setViewportSize({width,height:844});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    }
    await page.setViewportSize({width:390,height:844});
  };
  const check=async (button,target)=>{
    const pending=page.waitForResponse(r=>r.url()===endpoint&&r.request().method()==='POST');
    await page.click(button);
    const response=await pending;
    if(!response.ok())throw Object.assign(Error('HTTP'),{status:response.status()});
    if(remote)assert.equal(await response.headerValue('x-sb-edge-region'),'ap-northeast-2');
    await page.waitForSelector(target);
  };
  const auth=async joining=>{
    await page.click(joining?'#signup':'#login');
    await page.fill('#invite',primary.invite);
    await page.fill('#password',primary.password);
    if(joining){await page.fill('#confirm',primary.password);await page.check('#agreed')}
    await check('#submit','#member');
    assert.equal(await page.inputValue('#invite'),'');
    assert.equal(await page.inputValue('#password'),'');
  };
  report('크롬 가입 검사 중');
  await fits();
  await auth(true);
  await fits();
  assert.equal((await api('signup',signup)).status,409);
  assert.equal((await api('login',{...primary,password:random()})).status,401);
  report('PASS 크롬 가입, 중복 ID·비밀번호 오류 및 모바일/PC 화면');
  assert.equal(await page.isChecked('#consent'),false);
  await page.click('#send');
  assert.equal(await page.isVisible('#receipt'),false);
  await page.check('#consent');
  if(remote)await check('#send','#receipt');
  else{
    dropSavedReply=true;
    await page.click('#send');
    await page.waitForSelector('#message.error');
    assert.equal(await page.isVisible('#sampleForm'),false);
    assert.equal(await page.isVisible('#receipt'),false);
    await check('#refresh','#receipt');
    assert.equal(submits,1);
    report('PASS 접수 응답 유실 후 조회로 복구, 재전송 없음');
  }
  await check('#refresh','#receipt');
  await fits();
  await check('#logout','#guest');
  await page.reload();
  await auth(false);
  await page.waitForSelector('#receipt');
  report('PASS 가상 접수·로그아웃·화면 재시작 후 재로그인과 접수 보존');
  const first=await api('login',primary);
  assert.ok(approved(first)&&code(first.data.token)&&first.data.receipt);
  const token=first.data.token,receipt=first.data.receipt;
  // 다른 창에서 로그인한 직후 이전 화면의 탈퇴 버튼은 접수나 계정을 변경할 수 없어야 한다.
  await page.click('#manage');
  await page.fill('#current',primary.password);
  await page.click('#withdraw');
  await page.waitForSelector('#guest');
  assert.equal(await page.textContent('#account'),'');
  assert.equal(await page.textContent('#created'),'');
  assert.equal(await page.inputValue('#current'),'');
  assert.match(await page.textContent('#message'),/만료/);
  report('PASS 이전 로그인에서 탈퇴 차단 및 계정·접수 표시 초기화');
  const second=await api('signup',{...other,agreed:true});
  const b=second.data.token;
  assert.ok(approved(second)&&code(b)&&second.data.receipt===null);
  assert.equal((await api('remove',{id:receipt.id,token:b})).status,401);
  assert.equal((await api('status',{token:b,id:receipt.id})).status,400);
  assert.equal((await api('submit',{token:b,consent:false,sample:'demo-10000-v1'})).status,400);
  assert.equal((await api('submit',{token:b,consent:true,sample:'other'})).status,400);
  assert.equal((await api('submit',{token,consent:true,sample:'demo-10000-v1'})).status,409);
  assert.equal((await api('status',{token})).data.receipt.id,receipt.id);
  assert.equal((await api('withdraw',{token:b,password:other.password})).data.ok,true);
  assert.equal((await api('status',{token:b})).status,401);
  report('PASS 본인 격리, 동의 누락·임의 자료·중복 접수 차단');
  await page.reload();
  await auth(false);
  assert.equal((await api('status',{token})).status,401);
  await check('#remove','#sampleForm');
  await page.check('#consent');
  await check('#send','#receipt');
  await page.click('#manage');
  report('탈퇴 비밀번호 오입력 뒤 접수 보존 확인 중');
  await page.fill('#current',random());
  await page.click('#withdraw');
  await page.waitForSelector('#message.error');
  assert.equal(await page.isVisible('#member'),true);
  assert.equal(await page.isVisible('#receipt'),true);
  assert.equal(await page.inputValue('#current'),'');
  assert.match(await page.textContent('#message'),/현재 비밀번호/);
  await check('#refresh','#receipt');
  report('PASS 잘못된 탈퇴 비밀번호 거절 및 기존 로그인과 접수 보존');
  await page.fill('#current',primary.password);
  await check('#withdraw','#guest');
  assert.equal((await api('login',primary)).status,401);
  assert.deepEqual(errors,[]);
  report('PASS 이전 로그인 무효화·삭제·재접수·탈퇴와 재로그인 차단');
  if(!remote){
    const output=db.exec("select ht_cloud.invite() as issued;");
    const invite=output.match(/issued = "([0-9a-f]{64})"/)?.[1];
    assert.ok(code(invite));
    db.exec("update ht_cloud.passes set attempts=10;");
    assert.equal((await api('signup',{...signup,invite})).status,429);
    db.exec("update ht_cloud.passes set window_start=now()-interval '11 minutes';");
    const expires=await api('signup',{...signup,invite});
    assert.equal(expires.status,201);
    db.exec("update ht_cloud.passes set session_until=now()-interval '1 minute';");
    assert.equal((await api('status',{token:expires.data.token})).status,401);
    db.exec("select ht_cloud.expire();");
    assert.equal((await api('login',{...primary,invite})).status,200);
    db.exec("update ht_cloud.passes set expires=now()-interval '1 minute';");
    assert.equal((await api('signup',{...signup,invite})).status,401);
    db.exec('select ht_cloud.expire();');
    assert.match(db.exec('select count(*) as remaining from ht_cloud.passes;'),/remaining = "0"/);
    report('PASS 초대 발급·인증 시도 제한·세션과 계정 만료·자동 정리');
  }
  report(remote?'서울 초대 시험 전체 통과':'로컬 초대 시험 전체 통과');
}
main().catch(async e=>{
  // 오류 메시지에 초대 코드, 세션, 비밀번호가 포함될 수 있어 단계와 숫자만 표시한다.
  const line=String(e.stack).match(/check-cloud\.cjs:(\d+)/)?.[1];
  console.error('실패 단계',stage,'위치',line||'-','상태',Number(e.status)||'-',e.name);
  process.exitCode=1;
  if(onFailure)await onFailure();
}).finally(async()=>{try{await browser?.close()}finally{db?.close()}});
