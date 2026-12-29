'use strict';
// 운영 후보 DB의 실제 상태 조회 결과를 감시기에 넣어 검수·정리·알림이 함께 작동하는지 확인한다.
// 매번 빈 임시 PostgreSQL을 만들며 운영 DB, 실제 사용자 정보와 외부 수신처는 전혀 사용하지 않는다.
const assert=require('node:assert/strict');
const {randomBytes,randomUUID,createHash}=require('node:crypto');
const {schema}=require('./prepare-release.cjs');
const {pgTest}=require('./pg-test.cjs');
const {otp}=require('./care-otp-test.cjs');
const code=()=>randomBytes(32).toString('hex');
const account=ip=>({id:randomUUID(),session:code(),ip});
const first=account('192.0.2.11'),second=account('192.0.2.12');
const writer=account('192.0.2.13'),other=account('192.0.2.14');
// 회원 서버는 접속 토큰 자체를 DB에 넘기지 않는다. 연습 회원도 같은 방법으로 대조한다.
const digest=value=>createHash('sha256').update(value).digest('hex');
const scopeKey=code(),scope=digest(scopeKey),memberToken=code(),key='sb_secret_'+code(),project='b'.repeat(20);
writer.session=digest(memberToken);
const host='https://'+project+'.supabase.co',sink='https://alerts.example.invalid/demo';
const env={HT_PROJECT:project,SUPABASE_URL:host,SUPABASE_SECRET_KEYS:JSON.stringify({default:key}),
  HT_RELEASE:'approved-v1',HT_MONITOR:'enabled-v1',HT_ALERTS:'enabled-v1',
  HT_ALERT_HOST:new URL(sink).hostname,HT_ALERT_URL:sink};
const db=pgTest();
let phase='임시 DB 준비';

// SQL 구문과 입력값을 분리한다. 응답과 인증 정보는 콘솔에 기록하지 않는다.
const quote=value=>"convert_from(decode('"+Buffer.from(value).toString('hex')+"','hex'),'UTF8')";
function query(sql){
  const result=db.exec("set role service_role; select encode(convert_to(("+sql+")::text,'UTF8'),'hex') as answer;");
  const encoded=result.match(/answer = "([a-f0-9]+)"/)?.[1];
  assert.ok(encoded);
  return JSON.parse(Buffer.from(encoded,'hex').toString());
}
function call(who,op,fields={}){
  const input=quote(JSON.stringify({scope,session:who.session,...fields}));
  return query("public.ht_member_request("+quote(op)+","+input+"::jsonb,"+quote(who.ip)+")");
}
const yes=sql=>assert.match(db.exec('select ('+sql+') as passed;'),/passed = "t"/);
const denied=sql=>assert.throws(()=>db.exec(sql),/42501/);

// 가상 주소 두 개만 받는다. 감시기가 실수로 외부 전송을 시도하면 검사에 실패하게 한다.
let unexpected=0;
const alerts=[],readings=[];
async function localRequest(url,options){
  assert.equal(options.method,'POST');
  if(url===host+'/rest/v1/rpc/ht_health'){
    assert.equal(options.headers.apikey,key);
    assert.equal(options.body,'{}');
    const health=query('public.ht_health()');
    readings.push(health);
    return Response.json(health);
  }
  if(url!==sink){unexpected++;throw Error('허용하지 않은 대상')}
  assert.deepEqual(options.headers,{'content-type':'application/json'});
  const message=JSON.parse(options.body);
  assert.deepEqual(Object.keys(message),['text']);
  // 알림에는 문제 종류만 담는다. 가상 계정·주소·본문·서버 키가 들어가면 검사 실패다.
  assert.doesNotMatch(message.text,/192\.0\.2\.|sb_secret_|https?:|[a-f0-9]{8}|pixels|setup/i);
  alerts.push(message.text);
  return new Response(null,{status:204});
}
let check;
async function expect(status,reasons,alert){
  const before=readings.length;
  assert.deepEqual(await check(),{status,reasons,alert});
  assert.equal(readings.length,before+1);
  return readings.at(-1);
}

// 사진 보관용 열쇠도 매번 이 임시 DB에서만 만든다. 운영 환경의 설치 결과는 변경하지 않는다.
function setup(){
  db.exec(`create schema extensions;create extension pgcrypto with schema extensions;
    create schema vault;create table vault.decrypted_secrets(decrypted_secret text,name text unique);
    create function vault.create_secret(text,text) returns void language sql as $$
      insert into vault.decrypted_secrets values($1,$2);
    $$;`);
  db.exec("set ht.install_target='fresh-member-v1';"+schema());
  db.exec("select ht_care_ops.initialize('"+scope+"');");
  for(const person of [writer,other,first,second]){
    db.exec(`insert into ht_care.members(id,scope,handle,salt,verifier,recovery,notices,session_hash,session_until)
      values('${person.id}','${scope}','${code()}','${code().slice(0,32)}','${code()}','${code()}',
        'member-2','${person.session}',now()+interval '1 hour');`);
  }
  for(const role of ['anon','authenticated'])denied('set role '+role+';select public.ht_health();');
  // 상태를 읽는 서버 계정으로 관리자 지정·해제, 이력 열람, 정리 작업을 직접 수행할 수 없어야 한다.
  for(const action of ['select * from ht_care_ops.history','select ht_care_ops.cleanup()',
      'select ht_care.nominate(null,null,null)','select ht_care.revoke_reviewer(null)']){
    denied('set role service_role;'+action+';');
  }
  console.log('PASS 임시 운영 구조의 상태 조회·정리·검수 권한 분리');
}

// 두 회원이 10장씩 제출한 상황이다. 읽을 수 있는 개인정보 대신 같은 색의 가상 사진을 쓴다.
function addPending(){
  for(const who of [writer,other]){
    db.exec(`with added as (
      insert into ht_care.receipts(owner,expires,width,height,sealed,fingerprint,consent,state,choice,shared_at)
      select '${who.id}',now()+interval '6 hours',200,200,
        ht_care.seal(decode(repeat(lpad(to_hex(n),2,'0'),40000),'hex')),
        encode(extensions.gen_random_bytes(32),'hex'),'private-sensitive-mask-1','pending',1,now()
        from generate_series(1,10) n returning id)
      insert into ht_care.receipt_prices(receipt_id,clinic,consented_at) select id,1,now() from added;`);
  }
  const id=db.exec("select id as chosen from ht_care.receipts where owner='"+writer.id+"' limit 1;")
    .match(/chosen = "([0-9a-f-]+)"/)?.[1];
  assert.ok(id);
  return id;
}
function checkBoundaries(id,evaluateHealth){
  phase='정리 시각과 검수 마감 경계';
  // 한 번의 거래 안에서는 now()가 고정된다. PC 시간을 바꾸지 않고 매번 시험값을 되돌린다.
  // 사진 보관 기한은 늘릴 수 없다. 두 시간보다 1초 더 남은 시점부터 순서대로 짧게 만든다.
  const results=db.exec(`begin;
    update ht_care.receipts set expires=now()+interval '2 hours 1 second' where id='${id}';
    update ht_care_ops.pulse set refreshed=now()-interval '5 minutes';
    select public.ht_health() as snapshot;
    update ht_care.receipts set expires=now()+interval '2 hours' where id='${id}';
    update ht_care_ops.pulse set refreshed=now()-interval '5 minutes 1 second';
    select public.ht_health() as snapshot;
    update ht_care_ops.pulse set refreshed=now()+interval '1 hour';
    select public.ht_health() as snapshot;
    delete from ht_care_ops.pulse;
    select public.ht_health() as snapshot;
    rollback;`);
  const samples=Array.from(results.matchAll(/snapshot = "(\{[^\r\n]*\})"/g),match=>JSON.parse(match[1]));
  assert.equal(samples.length,4);
  assert.equal(samples[0].cleanupMinutes,5);
  assert.deepEqual(evaluateHealth(samples[0]).reasons,['backlog']);
  assert.equal(samples[1].cleanupMinutes,6);
  assert.deepEqual(evaluateHealth(samples[1]).reasons,['cleanup','urgent','backlog']);
  for(const invalid of samples.slice(2))assert.deepEqual(evaluateHealth(invalid),{status:'critical',reasons:['invalid']});
  console.log('PASS 5분 1초 정리 지연과 만료 2시간 경계, 미래·누락된 정리 시각은 긴급 처리');
}
async function monitorLoop(evaluateHealth,intake){
  phase='대기·정리 지연·복구';
  await expect('healthy',[],'quiet');
  const id=addPending();
  checkBoundaries(id,evaluateHealth);
  phase='대기·정리 지연·복구';
  db.exec("update ht_care.receipts set expires=now()+interval '1 hour' where id='"+id+"';");
  const backlog=await expect('warning',['urgent','backlog'],'sent');
  assert.equal(backlog.pending,20);
  assert.equal(backlog.urgent,1);
  await expect('warning',['urgent','backlog'],'quiet');
  assert.equal(alerts.length,1);
  assert.match(alerts[0],/주의.*두 시간.*검수 대기가 많아요/);

  // 만료 시각과 정리 시각만 앞당긴다. 실제 PC 시계와 스케줄러는 변경하지 않는다.
  db.exec("update ht_care.receipts set expires=now()-interval '1 minute' where id='"+id+"';"+
    "update ht_care_ops.pulse set refreshed=now()-interval '7 minutes';");
  const delayed=await expect('critical',['expired','cleanup'],'sent');
  assert.equal(delayed.expiredPhotos,1);
  assert.equal(delayed.pending,19);
  assert.ok(delayed.cleanupMinutes>=7);
  assert.deepEqual(call(writer,'photo',{id}),{error:'missing'});
  assert.match(alerts[1],/긴급.*보관 기한.*정리 작업/);

  // 긴급 알림을 받고 운영자가 새 접수만 막은 상황이다. 회원 서버와 감시기는 같은 연습 설정을 읽는다.
  intake.settings.HT_INTAKE='paused';
  const beforePause=intake.count();
  assert.equal((await intake.request('upload',503)).code,'intake_paused');
  assert.equal(intake.count(),beforePause);

  // 운영용 정리 함수를 직접 실행하면 만료된 사진만 지워지고 복구 알림을 한 번만 보내야 한다.
  db.exec('select ht_care_ops.cleanup();');
  const recovered=await expect('healthy',[],'sent');
  assert.equal(recovered.expiredPhotos,0);
  assert.equal(recovered.pending,19);
  yes("select state='expired' and sealed is null and fingerprint is null from ht_care.receipts where id='"+id+"'");
  assert.match(alerts[2],/복구/);
  await expect('healthy',[],'quiet');
  assert.equal(alerts.length,3);
  console.log('PASS 대기 20건·임박 1건 주의, 7분 정리 지연 긴급, 만료 전송 차단·정리 후 19건 유지와 복구 통지');
  // 복구 통지는 점검 결과다. 담당자가 재개하기 전까지는 서버가 사진을 받거나 검수를 처리하면 안 된다.
  assert.equal(intake.settings.HT_INTAKE,'paused');
  for(const action of ['signup','upload','feedback','decide']){
    assert.equal((await intake.request(action,503)).code,'intake_paused');
  }
  assert.equal(intake.count(),beforePause);
  const own=await intake.request('status',200);
  assert.equal(own.items.find(row=>row.id===id).state,'expired');
  assert.equal(own.items.filter(row=>row.state==='pending').length,9);
  console.log('PASS 긴급 중단 후 복구 알림이 와도 접수는 닫힌 채 유지, 본인 만료 1건과 대기 9건 조회 가능');
}

// 관리자 지정은 소유자만 수행한다. 할당된 계정이 직접 앱으로 번호를 확인해야 열람할 수 있다.
function appoint(who){
  const proof=code(),next=code();
  yes("ht_care.nominate('"+scope+"','"+who.id+"','"+proof+"')");
  const {setup}=call(who,'claim',{proof});
  assert.ok(setup);
  assert.deepEqual(call(who,'verify',{otp:otp(Buffer.from(setup,'hex')),next}),{ok:true});
  who.session=next;
}
async function reviewLoop(){
  phase='검수자 교체와 접근 이력';
  appoint(first);
  yes("not ht_care.nominate('"+scope+"','"+second.id+"','"+code()+"')");
  const {items}=call(first,'queue');
  assert.equal(items.length,19);
  const id=items[0].id,ticket=code();
  assert.ok(call(first,'inspect',{id,ticket}).pixels);
  yes("ht_care.revoke_reviewer('"+scope+"')");
  yes("select ticket_hash is null and ticket_session is null from ht_care.receipts where id='"+id+"'");
  assert.deepEqual(call(first,'queue'),{error:'forbidden'});
  assert.deepEqual(call(first,'inspect',{id,ticket:code()}),{error:'forbidden'});
  const deniedAccess=await expect('warning',['access'],'sent');
  assert.equal(deniedAccess.failedChecks,2);
  assert.match(alerts[3],/주의.*권한 거절/);
  appoint(second);
  assert.equal(call(second,'queue').items.length,19);
  // 후임 검수자도 이전 검수자가 열어 둔 표를 사용할 수 없다. 새로 열어 직접 확인해야 한다.
  const reject={id,ticket,checked:true,state:'rejected',reason:1};
  assert.deepEqual(call(second,'decide',reject),{error:'forbidden'});
  const replacement=code();
  assert.ok(call(second,'inspect',{id,ticket:replacement}).pixels);
  assert.deepEqual(call(second,'decide',{...reject,ticket:replacement}),{ok:true});
  yes("ht_care.revoke_reviewer('"+scope+"')");
  yes('not exists(select 1 from ht_care.factors)');
  for(const who of [first,second]){
    // 한 목록에 회원 두 명의 접수가 있으므로 목록 열람 이력만 두 건 남아야 한다.
    yes(`select count(*)=5 and count(distinct action)=4
      and count(distinct subject) filter(where action='queue')=2
      from ht_care_ops.history where actor='${who.id}' and source='${who.ip}'
      and action in ('enroll','grant','queue','inspect')`);
    yes(`select count(*)=3 and count(distinct action)=3 from ht_care_ops.history
      where actor='${who.id}' and source='maintenance' and action in ('nominate','revoke','unenroll')`);
  }
  yes("select count(*)=1 from ht_care_ops.history where action='rejected' and actor='"+second.id+"' and source='"+second.ip+"'");
  yes("select count(*)=3 from ht_care_ops.history where action='denied'");
  await expect('warning',['access'],'quiet');
  assert.equal(alerts.length,4);
  console.log('PASS 검수자 교체·등록 회수, 기존 검수표 거부, 후임 검수 및 계정별 접근 이력·권한 거절 경보');
}

// 장애가 발생하기 전부터 수동으로 다시 열 때까지 같은 임시 서버를 써서 중단 상태를 이어서 확인한다.
async function makeIntake(){
  const {hosted}=await import('./hosted-member.mjs');
  const settings={...env,HT_SCOPE_KEY:scopeKey,SB_REGION:'ap-northeast-2',HT_TRUSTED_IP_HEADER:'x-verified-ip'};
  let calls=0;
  const serve=hosted(name=>settings[name],async(url,init)=>{
    if(url!==host+'/rest/v1/rpc/ht_member_request'){unexpected++;throw Error()}
    const {op,args,source}=JSON.parse(init.body);
    assert.equal(source,writer.ip);
    calls++;
    return Response.json(query('public.ht_member_request('+quote(op)+','+quote(JSON.stringify(args))+'::jsonb,'+quote(source)+')'));
  });
  async function request(action,status,fields={}){
    const response=await serve(new Request(host+'/functions/v1/ht-member',{
      method:'POST',headers:{origin:'https://hairtruth.kr','content-type':'application/json','x-verified-ip':writer.ip},
      body:JSON.stringify({action,token:memberToken,...fields})
    }));
    assert.equal(response.status,status);
    return response.json();
  }
  return {settings,request,count:()=>calls};
}

// 실제 운영자 설정은 건드리지 않는다. 임시 설정이 바뀔 때마다 회원이 할 수 있는 일을 확인한다.
async function intakeLoop({settings,request,count}){
  phase='접수 중단과 수동 재개';
  // 미설정과 오타도 중단으로 처리한다. 본인 내역 조회와 검수 취소는 그대로 가능하다.
  const pending=(await request('status',200)).items.find(item=>item.state==='pending');
  assert.ok(pending);
  const id=pending.id;
  await request('revise',200,{id});
  const submit={id,clinic:1,choice:1,share:true,priceConsent:true,visibility:'private'};
  const before=count();
  for(const mode of [undefined,'OPEN','paused']){
    settings.HT_INTAKE=mode;
    for(const action of ['signup','upload','feedback','decide']){
      assert.equal((await request(action,503,action==='feedback'?submit:{})).code,'intake_paused');
    }
  }
  assert.equal(count(),before);
  assert.equal((await request('status',200)).items.find(row=>row.id===id).state,'private');
  // 운영자가 직접 열었을 때만 동일한 요청이 등록된다. 재중단해도 본인 삭제는 허용한다.
  settings.HT_INTAKE='open';
  await request('feedback',200,submit);
  settings.HT_INTAKE='paused';
  assert.equal((await request('status',200)).items.find(row=>row.id===id).state,'pending');
  await request('remove',200,{id});
  assert.ok(!(await request('status',200)).items.some(row=>row.id===id));
  console.log('PASS 미설정·오타·중단 중 신규 요청 차단, 본인 조회·검수 취소·삭제 허용, 수동 재개 후 등록');
}

async function run(){
  // 감시기는 비동기 모듈이다. 실제 환경변수 대신 이 파일 안의 가상 설정만 건넨다.
  const {createMonitor,evaluateHealth}=await import('./monitor.mjs');
  const intake=await makeIntake();
  check=createMonitor({env:intake.settings,transport:localRequest,now:()=>0});
  setup();
  await monitorLoop(evaluateHealth,intake);
  await reviewLoop();
  await intakeLoop(intake);
  assert.equal(unexpected,0);
  console.log('PASS 가상 수신처에만 알림 4건, 외부 요청 없음');
}
run().catch(error=>{
  // 실패한 경우에도 인증값이나 사진 본문을 출력하지 않는다.
  console.error('운영 흐름 검사 실패',phase,error.name,error.code||'',String(error.stack).match(/check-ops-loop\.cjs:\d+/g));
  process.exitCode=1;
}).finally(()=>db.close());
