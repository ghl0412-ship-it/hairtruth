'use strict';
// 외부 주소나 운영 키 없이 일회용 PostgreSQL과 가상 픽셀만 사용한다.
const assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
const {otp,invalid}=require('./care-otp-test.cjs');
const code=()=>randomBytes(32).toString('hex');
const {db,rpc}=require('./care-db.cjs')();

try{
  // 비밀값과 사진은 출력하지 않는다. SQL에서 참·거짓으로 판정한 결과만 읽는다.
  const check=sql=>assert.match(db.exec('select ('+sql+') as passed;'),/passed = "t"/);
  const blocked=(role,query)=>assert.throws(()=>db.exec('set role '+role+'; '+query+';'),/42501/);
  for(const role of ['anon','authenticated']){
    for(const q of ["select public.ht_care_call('status','{}')",
      'select count(*) from ht_care.runs','select count(*) from ht_care.members',
      'select count(*) from ht_care.receipts','update ht_care.members set review_until=now()',
      "select ht_care.open_photo(''::bytea)",'select ht_care.purge()'])blocked(role,q);
  }
  for(const role of ['anon','authenticated','service_role']){
    blocked(role,'select length(decrypted_secret) from vault.decrypted_secrets');
  }
  blocked('service_role','insert into ht_care.runs default values');
  check("select count(*)>=4 and bool_and(relrowsecurity) from pg_class where relnamespace='ht_care'::regnamespace and relkind='r'");
  for(const role of ['anon','authenticated','service_role']){
    blocked(role,'select count(*) from ht_care.audit');
    blocked(role,'delete from ht_care.audit');
    blocked(role,'select count(*) from ht_care.receipts');
    blocked(role,'select count(*) from ht_care.factors');
    blocked(role,"select ht_care.core_v1('status','{}')");
  }
  console.log('PASS 회원·비회원의 내부 테이블과 검수 권한 접근 거부, 암호화 키 직접 조회 거부');

  const scope=code(),other=code(),proof=code(),alice=code(),outside=code();
  let staff=code();
  const staffHandle=code();
  db.exec(`insert into ht_care.runs(scope,reviewer_proof,reviewer_handle,until_at)
    values('${scope}','${proof}','${staffHandle}',now()+interval '3 days'),('${other}',null,null,now()+interval '1 day');`);
  const call=(op,session,fields={})=>rpc(op,{scope,session,...fields});
  const denied=(response,error)=>assert.deepEqual(response,{error});
  const ok=response=>assert.deepEqual(response,{ok:true});
  for(const session of [alice,staff,outside]){
    const location=session===outside?other:scope;
    ok(rpc('signup',{scope:location,purpose:'signup',handle:session===staff?staffHandle:code(),salt:code().slice(0,32),
      verifier:code(),newRecovery:code(),next:session,agreed:true}));
  }
  denied(call('status',outside),'denied');
  denied(call('claim',alice,{proof:code()}),'forbidden');
  denied(call('claim',alice,{proof}),'forbidden');
  db.exec(`update ht_care.runs set proof_until=now() where scope='${scope}';`);
  denied(call('claim',staff,{proof}),'forbidden');
  db.exec(`update ht_care.runs set proof_until=now()+interval '10 minutes' where scope='${scope}';`);
  denied(call('queue',alice,{reviewer:true}),'forbidden');
  check("ht_care.otp(convert_to(repeat('1234567890',2),'UTF8'),1)='287082'");
  const secret=Buffer.from(call('claim',staff,{proof}).setup,'hex');
  assert.ok(secret.length===20);
  assert.equal(call('status',staff).reviewer,false);
  denied(call('claim',staff,{proof}),'forbidden');
  denied(call('queue',staff),'forbidden');
  denied(call('verify',alice,{otp:otp(secret),next:code()}),'forbidden');
  for(let i=1;i<=5;i++){
    denied(call('verify',staff,{otp:invalid(secret),next:code()}),i===5?'slow':'forbidden');
  }
  denied(call('verify',staff,{otp:otp(secret),next:code()}),'slow');
  db.exec("update ht_care.factors set blocked_until=now()-interval '1 second';");
  const old=staff,used=otp(secret);
  staff=code();
  ok(call('verify',old,{otp:used,next:staff}));
  denied(call('queue',old),'denied');
  denied(call('verify',staff,{otp:used,next:code()}),'forbidden');
  console.log('PASS 등록만으로 검수 불가, 인증 앱 표준 번호, 5회 오류 잠금, 세션 교체와 인증번호 재사용 차단');
  denied(call('claim',alice,{proof}),'forbidden');
  assert.equal(call('status',staff).reviewer,true);
  console.log('PASS 별도 검사 계정 격리, 임의 검수자 지정과 일회용 권한 재사용 거부');

  function upload(session,gray){
    const pixels=Buffer.alloc(40000,gray).toString('base64');
    const args={pixels,width:200,height:200};
    denied(call('upload',session,args),'invalid');
    const {id}=call('upload',session,{...args,agreed:true});
    assert.match(id,/^[a-f0-9-]{36}$/);
    const result=call('photo',session,{id});
    assert.ok(result.pixels===pixels,'본인의 사진만 복호화할 수 있어야 합니다.');
    return id;
  }
  const id=upload(alice,37),own=upload(staff,51);
  check(`select octet_length(sealed)>40000 and sealed<>ht_care.open_photo(sealed)
    and expires<=created+interval '24 hours' and expires>created+interval '23 hours 59 minutes 59 seconds'
    from ht_care.receipts where id='${id}'`);
  db.exec(`update ht_care.receipts set expires=expires+interval '12 hours' where id='${id}';`);
  check(`select expires<=created+interval '24 hours' from ht_care.receipts where id='${id}'`);
  denied(call('photo',staff,{id}),'missing');
  denied(call('remove',staff,{id}),'missing');
  denied(call('inspect',staff,{id,ticket:code()}),'missing');
  denied(call('feedback',alice,{id,choice:1,share:false}),'invalid');
  ok(call('feedback',alice,{id,choice:1,share:true}));
  ok(call('feedback',staff,{id:own,choice:2,share:true}));
  const waiting=call('queue',staff);
  assert.deepEqual(waiting.items.map(x=>x.id),[id]);
  assert.ok(waiting.reviewUntil>waiting.serverTime&&waiting.reviewUntil-waiting.serverTime<=300000);
  assert.ok(waiting.items[0].expires>waiting.serverTime&&waiting.items[0].expires-waiting.serverTime<=86400000);
  const ticket=code(),decision={id,ticket,checked:true,state:'approved'};
  denied(call('inspect',staff,{id:own,ticket}),'missing');
  denied(call('decide',staff,{...decision,id:own}),'missing');
  denied(call('decide',alice,decision),'forbidden');
  denied(call('decide',staff,decision),'forbidden');
  assert.deepEqual(call('feed',alice),{choices:[]});
  console.log('PASS 비공개 저장·본인 복호화, 동의 누락·타인 사진 삭제·자체 승인·열람 전 승인 차단');

  // 시계를 바꾸지 않고 임시 데이터의 시각만 조정하여 만료 직후와 정리 직후를 따로 검사한다.
  assert.ok(call('inspect',staff,{id,ticket}).pixels);
  denied(call('decide',staff,{...decision,checked:false}),'forbidden');
  db.exec(`update ht_care.receipts set inspected_at=now()-interval '4 minutes' where id='${id}';`);
  denied(call('decide',staff,decision),'forbidden');
  db.exec('select ht_care.purge();');
  check(`select ticket_hash is null and ticket_session is null and sealed is not null
    from ht_care.receipts where id='${id}'`);
  const next=code();
  assert.ok(call('inspect',staff,{id,ticket:next}).pixels);
  denied(call('decide',staff,decision),'forbidden');
  ok(call('decide',staff,{...decision,ticket:next}));
  denied(call('photo',alice,{id}),'missing');
  check(`select sealed is null and ticket_hash is null and ticket_session is null from ht_care.receipts where id='${id}'`);
  assert.deepEqual(call('feed',alice),{choices:[1]});
  assert.deepEqual(call('feed',outside,{scope:other}),{choices:[]});
  ok(call('remove',alice,{id}));
  assert.deepEqual(call('feed',alice),{choices:[]});
  check(`select count(*)>=3 and bool_or(event='approved') from ht_care.audit where target='${id}'`);
  console.log('PASS 검수표 만료·교체, 승인 즉시 사진 파기, 다른 검사 묶음과 공개 문장 분리 및 철회');

  const late=upload(alice,81);
  ok(call('feedback',alice,{id:late,choice:3,share:true}));
  assert.ok(call('inspect',staff,{id:late,ticket}).pixels);
  db.exec(`update ht_care.receipts set expires=now()-interval '1 minute' where id='${late}';`);
  denied(call('photo',alice,{id:late}),'missing');
  denied(call('inspect',staff,{id:late,ticket}),'missing');
  denied(call('decide',staff,{...decision,id:late}),'missing');
  assert.deepEqual(call('queue',staff).items,[]);
  const item=call('status',alice).items[0];
  assert.equal(item.state,'expired');
  assert.equal(item.hasPhoto,false);
  const retry=upload(alice,81);
  assert.notEqual(retry,late);
  db.exec(`update ht_care.members set review_seen=now()-interval '5 minutes' where session_hash='${staff}';`);
  denied(call('queue',staff),'forbidden');
  assert.equal(call('status',staff).reviewer,false);
  db.exec('select ht_care.purge();');
  check(`select state='expired' and sealed is null and width is null and height is null and fingerprint is null and ticket_hash is null and ticket_session is null
    from ht_care.receipts where id='${late}'`);
  check(`select count(*)=1 from ht_care.audit where event='revoke' and scope='${scope}'`);
  console.log('PASS 사진 보관 24시간 상한·연장 거절·만료 후 재접수, 5분 미사용 잠금, 감사 이력 분리');
  check(`select review_until is null from ht_care.members where session_hash='${staff}'`);
  db.exec(`update ht_care.members set session_until=now()-interval '1 minute' where session_hash='${staff}';`);
  denied(call('status',staff),'denied');
  db.exec('select ht_care.purge();');
  check(`not exists(select 1 from ht_care.members where session_hash='${staff}')`);
  db.exec(`update ht_care.runs set until_at=now()-interval '1 minute' where scope='${scope}';`);
  denied(call('status',alice),'denied');
  db.exec('select ht_care.purge();');
  check('not exists(select 1 from ht_care.receipts) and (select count(*)=1 from ht_care.members)');
  check('not exists(select 1 from ht_care.audit)');
  assert.deepEqual(call('status',outside,{scope:other}).items,[]);
  console.log('PASS 정리 전 만료 사진·권한·세션·계정 차단, 정리 후 만료 데이터만 제거');
}finally{
  db.close();
}
