'use strict';
const fs=require('node:fs'),path=require('node:path');
const assert=require('node:assert/strict');
const {randomBytes,randomUUID}=require('node:crypto');
const {pgTest}=require('./pg-test.cjs');
const {freeStore,supabase,version}=require('./free-store.cjs');
const {choices}=require('./review.cjs');
const {trialRun}=require('./trial-run.cjs');

// 응답 유실과 동시 사용을 임시 DB에서 재현한다. 검사가 만든 자료만 정리되어야 한다.
async function checkInterrupted(db){
  const {fixture}=require('./fixture.cjs');
  let loseResponse=true;
  const run=trialRun((op,args)=>{
    const result=db.rpc(op,args);
    if(op==='signup'&&loseResponse){
      loseResponse=false;
      throw Object.assign(Error('가입 응답 유실'),{status:503});
    }
    return result;
  });
  const test=await fixture(true,run.rpc);
  const password=randomUUID();
  const post=(route,username,cookie)=>test.request('/api/'+route,'POST',{username,password},cookie);
  try{
    assert.equal((await post('signup','qa_one')).status,503);
    assert.equal((await post('signup','qa_one')).status,409);
    const previous=await post('signup','qa_two');
    assert.equal(previous.status,201);
    assert.equal((await post('withdraw','qa_two',previous.cookie)).status,200);
    // 같은 아이디의 새 사용자와 그 사용자의 영수증은 검수·삭제 대상이 아니다.
    const outside=freeStore(db.rpc,Buffer.from('test'));
    const token=await outside.signup('qa_two',randomBytes(16),randomBytes(32));
    const owner=(await outside.current(token)).id;
    const id=await outside.save(owner,Buffer.from('test'));
    await outside.submit(owner,id,choices[0]);
    const reviewer=(await outside.user('qa_one')).id;
    await assert.rejects(run.rpc('queue',{reviewer}),/다른 검수/);
    await assert.rejects(run.rpc('inspect',{reviewer,id}),/이번 검사/);
    await assert.rejects(run.rpc('decide',{reviewer,id,state:'approved'}),/이번 검사/);
    assert.equal(await run.cleanup(test,password),true);
    assert.equal(await outside.user('qa_one'),undefined);
    assert.equal((await outside.current(token)).id,owner);
    assert.equal((await outside.list(owner))[0].state,'pending');
    assert.equal(await outside.removeUser(owner,token),true);
    console.log('PASS 가입 응답 유실 후 정리, 동일 아이디 재가입 보호, 다른 검수 건 차단');
  }finally{await test.close()}
}

// 원격 응답이 늦어져도 동시에 두 건까지만 인증을 처리하고 오류 뒤에는 다시 접수한다.
async function checkBusy(){
  const {fixture}=require('./fixture.cjs');
  const full=Promise.withResolvers(),resume=Promise.withResolvers();
  let calls=0,timer;
  const test=await fixture(true,async op=>{
    if(op!=='user')throw Error('예상하지 못한 호출');
    if(++calls===2)full.resolve();
    if(calls<=2)await resume.promise;
    throw Object.assign(Error('시험용 지연'),{status:503});
  });
  const login=()=>test.request('/api/login','POST',{username:'qa_one',password:randomUUID()});
  const pair=[login(),login()];
  try{
    timer=setTimeout(()=>full.reject(Error('응답 지연')),5000);
    await full.promise;
    assert.equal((await login()).status,503);
    assert.equal(calls,2);
    resume.resolve();
    assert.deepEqual((await Promise.all(pair)).map(v=>v.status),[503,503]);
    await login();
    assert.equal(calls,3);
    console.log('PASS 지연 중 인증 2건 제한 및 연결 오류 뒤 재시도');
  }finally{
    clearTimeout(timer);
    resume.resolve();
    await test.close();
  }
}

// 외부 서버를 끊지 않고 DB 연결 오류를 재현한다. 응답에 내부 오류나 사진이 섞이지 않아야 한다.
async function checkUnavailable(){
  const {fixture}=require('./fixture.cjs');
  const {version}=require('./free-store.cjs');
  let available=false;
  const test=await fixture(true,async op=>{
    if(available&&op==='ready')return version;
    throw Object.assign(Error('시험 서버에 연결하지 못했습니다.'),{status:503,code:'NETWORK'});
  });
  try{
    const health=await test.request('/readyz');
    assert.equal(health.status,503);
    assert.deepEqual(health.json,{ready:false});
    for(const route of ['/api/inbox','/api/moderation','/api/experiences','/api/receipts/'+randomUUID()]){
      const result=await test.request(route,'GET',null,'__Host-ht_preview='+randomBytes(32).toString('hex'));
      assert.equal(result.status,503);
      assert.deepEqual(Object.keys(result.json),['error']);
      assert.equal(result.headers['cache-control'],'no-store');
    }
    available=true;
    const restored=await test.request('/readyz');
    assert.equal(restored.status,200);
    assert.deepEqual(restored.json,{ready:true});
    console.log('PASS DB 연결 중단 시 사진·검수·후기 응답 차단과 준비 상태 복구');
  }finally{await test.close()}
}

(async()=>{
  await checkUnavailable();
  await checkBusy();
  const db=pgTest();
  try{
    db.exec(fs.readFileSync(path.join(__dirname,'free-preview.sql'),'utf8'));
    await checkInterrupted(db);
    // 1회용 PostgreSQL에서만 권한을 검사한다. 실제 Supabase에는 요청을 보내지 않는다.
    for(const role of ['anon','authenticated']){
      assert.throws(()=>db.exec("set role "+role+"; select public.ht_trial('ready','{}');"),/42501/);
      assert.throws(()=>db.exec('set role '+role+'; select count(*) from ht_sandbox.trials;'),/42501/);
    }
    const {connect,ref,readSecret,verifyEmpty}=require('./seoul.cjs');
    const input=new (require('node:stream').PassThrough)();
    input.isTTY=true;
    input.setRawMode=raw=>{input.isRaw=raw};
    const notices=[];
    const secret=readSecret(input,(...args)=>notices.push(args));
    input.write('tem');
    input.write('porary\r');
    assert.equal(await secret,'temporary');
    assert.deepEqual(notices,[[]]); // 여러 조각으로 들어와도 내용 없이 한 번만 알린다.
    assert.equal(input.isRaw,false);
    const cancel=readSecret(input);
    input.write('\x03');
    await assert.rejects(cancel,/취소/);
    assert.equal(input.isRaw,false);
    input.destroy();
    let reads=0;
    const key=()=>{reads++;return 'sb_secret_'+randomUUID()};
    const noKey=()=>Response.json({message:'No API key found in request'},{status:401});
    await assert.rejects(connect(async()=>new Response(null,{status:200}),key));
    await assert.rejects(connect(async()=>new Response('Access denied',{status:403}),key));
    await assert.rejects(connect(async()=>Response.json({message:'Unauthorized'},{status:401}),key));
    await assert.rejects(connect(async()=>{throw new TypeError('lookup',{cause:{code:'ENOTFOUND'}})},key),/DNS/);
    assert.equal(reads,0);
    const link=await connect(async(url,req)=>{
      assert.ok(url.startsWith('https://'+ref+'.supabase.co/'));
      if(!req.headers.apikey)return noKey();
      const {op,args}=JSON.parse(req.body);
      return Response.json(db.rpc(op,args));
    },key);
    assert.equal(reads,1);
    assert.equal(await link('ready',{}),version);
    await verifyEmpty(link);
    console.log('PASS 가상 통신 환경에서 연결 전 점검과 키 입력 취소 확인');
    await assert.rejects(connect(noKey,()=>randomUUID()),/전송하지/);
    for(const [status,pattern] of [[403,/권한/],[404,/함수/],[429,/한도/]]){
      await assert.rejects(connect(async(url,req)=>req.headers.apikey?new Response(null,{status}):noKey(),key),pattern);
    }
    const env={HT_TRIAL_REF:ref,HT_TRIAL_SECRET:'sb_secret_'+randomUUID()};
    const image=randomBytes(64);
    assert.throws(()=>supabase({}));
    assert.throws(()=>supabase({...env,HT_TRIAL_REF:'localhost'}));
    assert.throws(()=>supabase({...env,HT_TRIAL_REF:randomBytes(10).toString('hex')}));
    const transport=supabase(env,async(url,req)=>{
      assert.equal(req.headers.apikey,env.HT_TRIAL_SECRET);
      assert.equal(req.redirect,'error');
      assert.equal(url,'https://'+env.HT_TRIAL_REF+'.supabase.co/rest/v1/rpc/ht_trial');
      assert.ok(!req.body.includes(image.toString('base64')));
      const {op,args}=JSON.parse(req.body);
      assert.ok(!Object.keys(args).some(k=>/photo|image|file|password|token|summary|text/.test(k)));
      return Response.json(db.rpc(op,args));
    });
    const store=freeStore(transport,image);
    assert.ok(await store.ready());
    await assert.rejects(supabase(env,async()=>new Response(null,{status:429}))('ready'),{status:503});
    console.log('PASS PostgreSQL 권한 분리, 키 누락, 대상 제한, 요청 한도 초과 처리');
    const register=(name,previous)=>store.signup(name,randomBytes(16),randomBytes(32),previous);
    assert.throws(()=>register('not_allowed'),{status:400});
    // 세션 발급에 실패하면 계정도 남지 않아야 한다.
    assert.throws(()=>db.rpc('signup',{name:'qa_one',salt:'a'.repeat(32),verifier:'a'.repeat(64),hash:'invalid'}),/23514/);
    assert.equal(await store.user('qa_one'),undefined);
    const first=await register('qa_one'),second=await register('qa_two');
    await assert.rejects(verifyEmpty(link),/사용 중인 시험 계정/);
    const a=(await store.current(first)).id,b=(await store.current(second)).id;
    assert.ok(a&&b&&a!==b);
    assert.equal(await register('qa_one',first),null);
    assert.equal(await store.session(randomUUID(),first),null);
    assert.equal((await store.current(first)).id,a);
    const token=await store.session(a,first);
    assert.equal(await store.current(first),null);
    assert.equal((await store.current(token)).id,a);
    assert.equal(await store.removeUser(b,token),false);
    assert.equal(await store.removeUser(a,first),false);
    console.log('PASS 가입 중단 시 원상복구, 로그인 교체, 타인·만료 세션의 계정 삭제 차단');
    assert.throws(()=>store.save(a,randomBytes(10)),{status:422});
    const id=await store.save(a,image);
    assert.equal(await store.save(a,image),null);
    assert.equal(await store.photo(b,id),null);
    assert.equal(await store.submit(b,id,choices[0]),false);
    assert.equal(await db.rpc('submit',{owner:a,id,choice:0,agreed:false}),false);
    assert.equal(await store.submit(a,id,choices[0]),true);
    assert.equal(await store.decide(b,id,'approved',null),false);
    assert.equal(await store.evidence(a,id),null);
    assert.deepEqual(await store.published(),[]);
    assert.deepEqual(await store.evidence(b,id),image);
    assert.equal(await store.decide(b,id,'approved',null),true);
    assert.equal(await store.decide(b,id,'approved',null),false);
    assert.deepEqual(await store.published(),[{choice:choices[0],reason:null}]);
    console.log('PASS 지정 계정, 가상 자료 제한, 중복·본인검수 차단, 승인 전후 표시');
    db.exec("update ht_sandbox.members set expires=now()-interval '1 minute' where username='qa_one';");
    assert.equal(await store.current(token),null);
    assert.deepEqual(await store.published(),[]);
    assert.equal(await store.user('qa_one'),undefined);
    assert.ok(await store.user('qa_two'));
    assert.equal(await store.removeUser(b,second),true);
    assert.equal(await store.user('qa_two'),undefined);
    console.log('PASS 계정 만료와 탈퇴 시 접수·세션·후기 정리');
  }finally{db.close()}
})().catch(error=>{console.error(error.name,error.code||error.status||'',error.stack.split('\n').find(line=>line.includes('check-free.cjs')));process.exitCode=1});
