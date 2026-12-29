'use strict';
// 운영자의 권한 변경과 보관 기한을 임시 DB로 재현한다. 실제 관리자나 접속 기록은 읽지 않는다.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {randomBytes}=require('node:crypto');
const {otp}=require('./care-otp-test.cjs');
const code=()=>randomBytes(32).toString('hex');
const {db,rpc}=require('./care-db.cjs')({operations:true});
try{
  const scope=code(),other=code(),handle=code(),password=code();
  const yes=q=>assert.match(db.exec('select ('+q+') as pass;'),/pass = "t"/);
  const blocked=q=>assert.throws(()=>db.exec(q+';'),/42501/);
  db.exec("insert into ht_care.runs(scope) values('"+scope+"'),('"+other+"');");
  const ok=r=>assert.deepEqual(r,{ok:true});
  function signup(group,name){
    const next=code();
    ok(rpc('signup',{scope:group,purpose:'signup',handle:name,salt:code().slice(0,32),verifier:password,
      agreed:true,next,newRecovery:code()}));
    return next;
  }
  function nominate(group,proof,expected=true){
    const target="(select id from ht_care.members where scope='"+group+"' and handle='"+handle+"')";
    yes("ht_care.nominate('"+group+"',"+target+",'"+proof+"') is "+expected);
  }
  function enroll(group,session,proof){
    const key=Buffer.from(rpc('claim',{scope:group,session,proof}).setup,'hex');
    const next=code();
    ok(rpc('verify',{scope:group,session,next,otp:otp(key)}));
    key.fill(0);
    return next;
  }
  for(const role of ['anon','authenticated','service_role']){
    for(const q of ['select * from ht_care_ops.history','select ht_care_ops.prune()',
      'select ht_care.nominate(null,null,null)','select ht_care.revoke_reviewer(null)']){
      blocked('set role '+role+'; '+q);
    }
  }
  let session=signup(scope,handle);
  const old=code();
  nominate(scope,old);
  nominate(scope,code(),false);
  ok(rpc('logout',{scope,session}));
  const login={scope,handle,purpose:'login'};
  assert.ok(rpc('prepare',login).salt);
  session=code();
  ok(rpc('login',{...login,verifier:password,next:session}));
  assert.equal(rpc('claim',{scope,session,proof:old}).error,'forbidden');
  const proof=code();
  nominate(scope,proof);
  const leave={scope,session,purpose:'withdraw'};
  assert.ok(rpc('prepare',leave).salt);
  ok(rpc('withdraw',{...leave,verifier:password}));
  session=signup(scope,handle);
  assert.equal(rpc('status',{scope,session}).canEnroll,false);
  assert.equal(rpc('claim',{scope,session,proof}).error,'forbidden');
  console.log('PASS 일반 계정의 권한 지정·기록 접근 차단, 재로그인·탈퇴 후 같은 아이디 재가입 시 등록 코드 폐기');
  const second=signup(other,handle),p2=code(),p1=code();
  nominate(other,p2);
  const independent=enroll(other,second,p2);
  nominate(scope,p1);
  const staff=enroll(scope,session,p1);
  const author=signup(scope,code());
  const {id}=rpc('upload',{scope,session:author,agreed:true,pixels:Buffer.alloc(40000,57).toString('base64'),width:200,height:200});
  assert.ok(id);
  ok(rpc('feedback',{scope,session:author,id,choice:1,share:true}));
  assert.equal(rpc('queue',{scope,session:staff}).items.length,1);
  const ticket=code();
  assert.ok(rpc('inspect',{scope,session:staff,id,ticket}).pixels);
  ok(rpc('decide',{scope,session:staff,id,ticket,state:'approved',checked:true}));
  yes("ht_care.revoke_reviewer('"+scope+"')");
  assert.equal(rpc('queue',{scope,session:staff}).error,'forbidden');
  assert.equal(rpc('status',{scope:other,session:independent}).reviewer,true);
  yes("select count(*)=3 and bool_and(h.subject=m.id and h.actor<>m.id) from ht_care_ops.history h "+
    "cross join ht_care.members m where m.session_hash='"+author+"' and h.action in ('queue','inspect','approved')");
  console.log('PASS 검수 대상·작업 기록 및 해당 그룹만 권한 회수, 별도 그룹의 인증 앱 유지');
  db.exec("delete from ht_care.runs where scope='"+scope+"';");
  yes("select count(*)=3 and bool_and(discard_after=happened+interval '2 years') from ht_care_ops.history where subject is not null");
  yes("select count(*)>0 and bool_and(discard_after=happened+interval '3 years') from ht_care_ops.history where action in ('grant','revoke')");
  blocked('update ht_care_ops.history set actor=gen_random_uuid()');
  blocked('delete from ht_care_ops.history');
  blocked('truncate ht_care_ops.history');
  db.exec("insert into ht_care_ops.history(happened,actor,action) values(now()-interval '25 months',gen_random_uuid(),'inspect'),"+
    "(now()-interval '25 months',gen_random_uuid(),'grant'),(now()-interval '37 months',gen_random_uuid(),'revoke');select ht_care_ops.prune();");
  yes("select count(*)=1 and bool_and(action='grant') from ht_care_ops.history where happened<now()-interval '2 years'");
  console.log('PASS 회원·그룹 삭제 후 별도 이력 유지, 수정·조기 삭제 차단, 2년·3년 기한별 정리 연습');
  const drill=fs.readFileSync(path.join(__dirname,'check-care-rollback.sql'),'utf8');
  assert.match(db.exec(drill),/sandbox_flow_rolled_back = "t"/);
  yes("select count(*)=1 and bool_and(scope='"+other+"') from ht_care.runs");
  console.log('PASS 서울 연동용 검수 검사 종료 후 시험 행만 되돌림');
}finally{db.close()}
