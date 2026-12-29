'use strict';
// 복원할 DB는 매번 새로 만든다. 경로·서버·계정 정보를 입력받지 않고 PC에 있는 자료는 읽지 않는다.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {randomBytes,randomUUID}=require('node:crypto');
const build=require('./care-db.cjs');
const code=()=>randomBytes(32).toString('hex');
const group=code(),makeUser=()=>({id:randomUUID(),session:code(),handle:code(),verifier:code()});
const author=makeUser(),leaver=makeUser(),reviewer=makeUser();
const [keep,remove,hide,withdraw,old,waiting]=Array.from({length:6},()=>randomUUID());
const setup=fs.readFileSync(path.join(__dirname,'restore-rehearsal.sql'),'utf8');
// 출력에는 가상 인증값이나 중간 사본도 표시하지 않는다. 임시 사본은 메모리에만 둔다.
function json(db,sql){
  const output=db.exec("select encode(convert_to(("+sql+")::text,'UTF8'),'hex') as packet;");
  const packet=output.match(/packet = "([0-9a-f]+)"/)?.[1];
  if(!packet)throw Error('복원 연습 자료 확인 필요');
  return JSON.parse(Buffer.from(packet,'hex').toString('utf8'));
}
const asSql=data=>"convert_from(decode('"+Buffer.from(JSON.stringify(data)).toString('hex')+"','hex'),'UTF8')::jsonb";
const check=(db,sql)=>assert.ok(db.exec('select ('+sql+') as passed;').includes('passed = "t"'));
let original,restored;
try{
  const config={operations:true,service:true,moderation:true};
  original=build(config);
  restored=build(config);
  const source=original.db,dest=restored.db;
  for(const db of [source,dest])db.exec("set hairtruth.temporary_rehearsal='yes';"+setup);
  // 승인 4건, 만료 1건, 검수 대기 1건, 로그인·인증 앱과 등록 대기 코드가 있는 상태를 만든다.
  source.exec(`insert into ht_care.runs(scope,service,until_at,reviewer_handle,reviewer_proof)
    values('${group}',true,'infinity','${author.handle}','${code()}');`);
  for(const u of [author,leaver,reviewer])source.exec(`
    insert into ht_care.members(id,handle,scope,salt,verifier,recovery,notices,session_hash,session_until)
      values('${u.id}','${u.handle}','${group}','${code().slice(0,32)}','${u.verifier}','${code()}',
        'care-1','${u.session}',now()+interval '1 hour');`);
  source.exec(`
    insert into ht_care.factors(member,sealed,last_step) values('${reviewer.id}',ht_care.seal(extensions.gen_random_bytes(20)),1);
    update ht_care.members set review_seen=now(),review_until=now()+interval '5 minutes' where id='${reviewer.id}';`);
  for(const [i,id] of [keep,remove,hide,withdraw].entries()){
    source.exec(`insert into ht_care.receipts(id,owner,expires,fingerprint,consent,state,choice,shared_at,decided_at)
       values('${id}','${id===withdraw?leaver.id:author.id}',now(),'${code()}','private-sensitive-mask-1','approved',2,now(),now());
       insert into ht_care.receipt_prices(receipt_id,clinic,consented_at,costs,total,paid_month,pattern)
       values('${id}',1,now(),'{"visit":${12000+i},"test":null,"drug":null,"other":null}',${12000+i},'2026-01',repeat('10',128)::bit(256));`);
  }
  for(const id of [old,waiting])source.exec(`
    insert into ht_care.receipts(id,owner,expires,width,height,sealed,fingerprint,consent,state,choice,shared_at,ticket_hash)
    values('${id}','${author.id}',now()+interval '${id===old?'-1 minute':'1 hour'}',200,200,
      ht_care.seal(extensions.gen_random_bytes(48)),'${code()}','private-sensitive-mask-1','pending',1,now(),'${code()}');
    insert into ht_care.receipt_prices(receipt_id,clinic,consented_at) values('${id}',1,now());`);
  const snapshot=json(source,'select ht_dr.snapshot()');
  assert.equal(snapshot.members.length,3);
  assert.equal(snapshot.reviews.length,4);
  assert.ok(!/sealed|fingerprint|pattern|ticket|reviewer|session|recovery|verifier|salt|password|pixels/i.test(JSON.stringify(snapshot)));
  console.log('PASS 독립된 임시 DB 두 개 준비, 승인 4건만 복사, 사진·인증값·미검수 건 제외');
  // 사본을 뜬 후 삭제·게시 중단·탈퇴가 생긴 상황을 실제 처리 함수로 재현한다.
  const call=(op,user,args)=>original.rpc(op,{scope:group,session:user.session,...args});
  assert.ok(call('remove',author,{id:remove}).ok);
  const ref=json(source,`select to_jsonb(public_ref) from ht_care.receipt_prices where receipt_id='${hide}'`);
  assert.ok(call('report',author,{id:ref,reason:1}).ok);
  assert.ok(call('resolve',reviewer,{id:ref,decision:'hide',checked:true}).ok);
  assert.ok(call('prepare',leaver,{purpose:'withdraw'}).salt);
  assert.ok(call('withdraw',leaver,{purpose:'withdraw',verifier:leaver.verifier}).ok);
  source.exec('select ht_care.purge();');
  check(source,`select sealed is null and state='expired' from ht_care.receipts where id='${old}'`);
  const events=json(source,'select jsonb_agg(to_jsonb(j) order by seq) from ht_dr.journal j');
  const expected=json(source,'select to_jsonb(count(*)) from ht_dr.journal');
  assert.equal(expected,4);
  const replay=(entries,scope=group,copy=snapshot)=>dest.exec('select ht_dr.rebuild('+asSql(copy)+','+
    asSql({scope,events:entries})+','+expected+');');
  // 누락되거나 순서가 뒤집힌 삭제 기록과 다른 그룹의 기록은 쓰지 않는다.
  for(const bad of [events.slice(1),[...events].reverse(),[events[0],...events.slice(0,3)]]){
    assert.throws(()=>replay(bad),/P0001/);
  }
  assert.throws(()=>replay(events,code()),/P0001/);
  // 이미 회원을 복구한 상태에서 비용 검증이 실패해도 중간 자료는 남지 않아야 한다.
  const faulty=structuredClone(snapshot);
  faulty.reviews.find(r=>r.id===keep).total++;
  assert.throws(()=>replay(events,group,faulty),/23514/);
  check(dest,'select count(*)=0 from ht_care.members');
  check(dest,'select count(*)=0 from ht_care.runs');
  console.log('PASS 삭제 기록 누락·중복·순서 오류·그룹 불일치 차단, 금액 불일치 시 전체 작업 취소');
  replay(events);
  assert.throws(()=>replay(events),/P0001/);
  check(dest,`select count(*)=2 and bool_and(id<>'${leaver.id}') from ht_care.members`);
  check(dest,`select count(*)=1 and bool_and(id='${keep}' and sealed is null and fingerprint is null)
    from ht_care.receipts`);
  check(dest,`select count(*)=1 and bool_and(total=12000 and pattern is null) from ht_care.receipt_prices`);
  check(dest,'select count(*)=0 from ht_care.factors');
  check(dest,'select count(*)=0 from ht_care.runs where reviewer_proof is not null or reviewer_handle is not null');
  for(const u of [author,leaver,reviewer]){
    for(const op of ['catalog','queue'])assert.equal(restored.rpc(op,{scope:group,session:u.session}).error,'denied');
  }
  console.log('PASS 탈퇴·삭제·숨김 재적용, 승인 1건 12,000원만 유지, 이전 세션·검수 권한 무효화');
  // 연습용 계정 하나를 관리자 확인 후 재등록했다고 가정하고, 새 인증값으로 조회를 점검한다.
  const verifier=code(),session=code();
  dest.exec(`update ht_care.members set verifier='${verifier}' where id='${author.id}';`);
  const login={scope:group,handle:author.handle,purpose:'login'};
  restored.rpc('prepare',login);
  assert.ok(restored.rpc('login',{...login,next:session,verifier}).ok);
  const entries=restored.rpc('catalog',{scope:group,session}).clinics.flatMap(c=>c.entries);
  assert.deepEqual(entries.map(e=>e.total),[12000]);
  assert.equal(restored.rpc('queue',{scope:group,session}).error,'forbidden');
  console.log('PASS 새 인증값 재발급 모의 절차 후 일반 회원 가격 조회 성공, 검수 재등록 전 접근 차단');
}finally{
  try{original?.db.close()}finally{restored?.db.close()}
}
