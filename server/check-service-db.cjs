'use strict';
// 실제 사용자·서버와 분리한 임시 DB로만 검사한다. 테스트마다 가상 계정과 영수증을 새로 만든다.
const assert=require('node:assert/strict');
const {randomBytes,randomUUID}=require('node:crypto');
const {otp}=require('./care-otp-test.cjs');
const {clinics}=require('../scripts/clinic-data.mjs');
const {national}=require('../scripts/national-data.mjs');
const {newClinicSQL}=require('./care-clinics.cjs');
const code=()=>randomBytes(32).toString('hex');
const {db,rpc}=require('./care-db.cjs')({operations:true,service:true});
const ok=value=>assert.deepEqual(value,{ok:true});
const denied=(value,error)=>assert.deepEqual(value,{error});
const scope=code(),other=code(),legacy=code(),staffHandle=code(),proof=code();
const call=(op,session,args={})=>rpc(op,{scope,session,...args});
const catalog=(session,group=scope)=>call('catalog',session,{scope:group}).clinics;
const entries=session=>catalog(session).flatMap(c=>c.entries);
try{
  // 로그인한 회원이어도 DB를 직접 조회하거나 예전 검수 경로로 동의를 건너뛸 수 없어야 한다.
  for(const role of ['anon','authenticated','service_role']){
    for(const sql of ['select * from ht_care.clinics','select * from ht_care.receipt_prices',
      "select ht_care.dispatch('status','{}')",'select ht_care.prune_service_audit()']){
      assert.throws(()=>db.exec('set role '+role+'; '+sql+';'),/42501/);
    }
  }
  db.exec(`insert into ht_care.runs(scope,service,until_at,reviewer_handle,reviewer_proof)
    values('${scope}',true,'infinity','${staffHandle}','${proof}'),
      ('${other}',true,'infinity',null,null),('${legacy}',false,now()+interval '1 day',null,null);`);
  function signup(group,handle=code()){
    const session=code(),verifier=code();
    ok(rpc('signup',{scope:group,purpose:'signup',handle,agreed:true,salt:code().slice(0,32),
      newRecovery:code(),verifier,next:session}));
    return {session,verifier};
  }
  const {session:author,verifier}=signup(scope);
  const {session:outside}=signup(other);
  const {session:unverified}=signup(scope,staffHandle);
  const {session:trial}=signup(legacy);
  // 목포 1~6번과 지도 101~119번을 모두 대조한다. 같은 번호를 쓰는 지점도 합쳐지면 안 된다.
  const expected=clinics.map(([name,address,phone],i)=>({id:i+1,name,address,phone,entries:[]}));
  expected.push(...national.map(({id,name,address,tel})=>({id,name,address,phone:tel,entries:[]})));
  expected.sort((a,b)=>a.id-b.id);
  assert.deepEqual(expected.map(c=>c.id),[1,2,3,4,5,6,...Array.from({length:19},(_,i)=>101+i)]);
  assert.deepEqual(expected.filter(c=>c.phone==='1661-8501').map(c=>c.id),[111,116,118]);
  // 이미 설치한 DB에 새 설치용 목록을 다시 넣으려 하면 표나 자료를 바꾸기 전에 멈춘다.
  assert.throws(()=>db.exec(newClinicSQL()),/P0001/);
  assert.deepEqual(catalog(author),expected);
  denied(call('catalog',outside),'denied');
  denied(call('catalog',code()),'denied');
  assert.ok(!call('catalog',trial,{scope:legacy}).clinics);
  // 이전 시험 그룹은 그대로 동작하고 서비스에서는 9번째 계정도 가입할 수 있다.
  for(let i=0;i<7;i++)signup(scope);
  const oldReceipt={width:200,height:200,pixels:Buffer.alloc(40000,53).toString('base64'),agreed:true};
  assert.ok(call('upload',trial,{...oldReceipt,scope:legacy}).id);
  denied(call('upload',author,oldReceipt),'invalid');
  denied(call('upload',author,{...oldReceipt,clinic:999}),'invalid');
  console.log('PASS 병원 목록, 회원 접근 범위, 기존 시험판 분리, 9명 가입 및 등록된 병원만 접수');

  // 사진은 검수자가 보더라도 승인 전에는 가격과 후기에 반영하지 않는다.
  const upload=n=>call('upload',author,{...oldReceipt,pixels:Buffer.alloc(40000,n).toString('base64'),clinic:1}).id;
  const feedback=id=>call('feedback',author,{id,choice:2,share:true,priceConsent:true});
  const id=upload(1);
  assert.equal(call('status',author).items[0].clinic,1);
  denied(call('feedback',author,{id,choice:2,share:true}),'invalid');
  denied(call('feedback',author,{id,choice:2,share:true,priceConsent:false}),'invalid');
  ok(feedback(id));
  denied(call('queue',unverified),'forbidden');
  const key=Buffer.from(call('claim',unverified,{proof}).setup,'hex'),staff=code();
  ok(call('verify',unverified,{otp:otp(key),next:staff}));
  assert.equal(call('queue',staff).items[0].clinic,1);
  const ticket=code();
  const costs={visit:15000,test:0,drug:37000,other:null};
  const decision={id,ticket,checked:true,state:'approved',reason:null,clinic:2,month:'2025-02',total:52000,costs};
  denied(call('decide',author,decision),'forbidden');
  denied(call('decide',staff,decision),'forbidden');
  assert.equal(call('inspect',staff,{id,ticket}).clinic,1);
  // 잘못된 입력으로 승인 요청을 반복해도 승인 표시나 사진 파기가 일어나면 안 된다.
  for(const bad of [
    {month:'1999-12'},{month:'2024-13'},{month:'2999-01'},{clinic:0},{clinic:88},{clinic:'2'},
    {total:52001},{total:'52000'},{costs:{...costs,test:-1},total:51999},
    {costs:{...costs,test:0.5}},{costs:{...costs,other:1000000000},total:1000052000},
    {costs:{...costs,unexpected:0}},{costs:{...costs,other:undefined}},
    {costs:{...costs,visit:'15000'}},{costs:{visit:null,test:null,drug:null,other:null},total:0}
  ])denied(call('decide',staff,{...decision,...bad}),'invalid');
  assert.deepEqual(entries(author),[]);
  assert.equal(call('status',author).items[0].hasPhoto,true);
  // 검수자가 병원을 정정하면 확인한 곳에만 나타나고, 원본·접수번호·계정 정보는 목록에 없다.
  ok(call('decide',staff,decision));
  const approved={month:decision.month,costs,total:52000,choice:2};
  expected[1].entries.push(approved);
  assert.deepEqual(catalog(staff),expected);
  assert.deepEqual(catalog(outside,other).flatMap(c=>c.entries),[]);
  assert.deepEqual(call('feed',author),{choices:[2]});
  const item=call('status',author).items[0];
  assert.equal(item.clinic,2);
  assert.equal(item.state,'approved');
  assert.equal(item.hasPhoto,false);
  assert.deepEqual(item.costs,costs);
  assert.equal(item.month,decision.month);
  assert.equal(item.total,52000);
  denied(call('decide',staff,decision),'missing');
  console.log('PASS 가격 동의·검수 권한·금액 합계·월 검증, 병원 정정, 승인 후 사진 파기와 공개 필드 제한');

  // 0원이 확인된 항목은 누락값과 다르다. 두 번째 승인 뒤 첫 번째만 철회해 본다.
  const another=upload(2),secondTicket=code();
  ok(feedback(another));
  assert.equal(call('inspect',staff,{id:another,ticket:secondTicket}).clinic,1);
  const free={costs:{visit:0,test:null,drug:null,other:null},total:0,month:'2025-01'};
  ok(call('decide',staff,{...decision,...free,id:another,ticket:secondTicket}));
  assert.deepEqual(entries(staff),[approved,{...free,choice:2}]);
  denied(call('remove',staff,{id}),'missing');
  ok(call('remove',author,{id}));
  assert.deepEqual(entries(staff),[{...free,choice:2}]);
  const rejected=upload(3),rejectTicket=code();
  ok(feedback(rejected));
  assert.equal(call('inspect',staff,{id:rejected,ticket:rejectTicket}).clinic,1);
  const reject={id:rejected,ticket:rejectTicket,state:'rejected',checked:true,reason:2};
  denied(call('decide',staff,{...reject,costs}),'invalid');
  ok(call('decide',staff,reject));
  assert.deepEqual(entries(staff),[{...free,choice:2}]);
  // 이미 처리된 2건과 별도로 사진 10장을 허용하되 11장째는 거부한다.
  for(let n=4;n<=13;n++)assert.ok(upload(n));
  denied(call('upload',author,{...oldReceipt,clinic:1}),'slow');
  rpc('prepare',{scope,session:author,purpose:'withdraw'});
  ok(call('withdraw',author,{purpose:'withdraw',verifier}));
  assert.deepEqual(entries(staff),[]);
  assert.deepEqual(call('feed',staff),{choices:[]});
  assert.match(db.exec('select count(*)=0 as empty from ht_care.receipt_prices;'),/empty = "t"/);
  denied(call('catalog',author),'denied');
  console.log('PASS 0원·미확인 구분, 2건→1건→0건 집계, 반려 제외, 사진 한도, 탈퇴 후 가격·후기 삭제');

  // 시계를 바꾸지 않고 과거 기록을 넣어 본다. 원본 정리와 별도 운영 기록 정리는 서로 독립적이다.
  const actor=randomUUID();
  db.exec(`insert into ht_care.audit(scope,happened,actor,event) values
    ('${scope}',now()-interval '23 months','${actor}','inspect'),
    ('${scope}',now()-interval '25 months','${actor}','approved'),
    ('${scope}',now()-interval '25 months','${actor}','grant'),
    ('${scope}',now()-interval '37 months','${actor}','revoke'),
    ('${scope}',now()-interval '35 months','${actor}','enroll'),
    ('${scope}',now()-interval '37 months','${actor}','unenroll'),
    ('${legacy}',now()-interval '37 months','${actor}','denied');
    select ht_care.prune_service_audit();`);
  const check=sql=>assert.match(db.exec('select ('+sql+') as passed;'),/passed = "t"/);
  check(`select count(*)=3 and bool_and(event in ('inspect','grant','enroll'))
    from ht_care.audit where scope='${scope}' and actor='${actor}'`);
  check(`select count(*)=1 from ht_care.audit where scope='${legacy}' and actor='${actor}'`);
  check(`select count(*)=7 from ht_care_ops.history where actor='${actor}'`);
  db.exec('select ht_care_ops.prune();select ht_care.prune_service_audit();');
  check(`select count(*)=3 and bool_and(action in ('inspect','grant','enroll'))
    from ht_care_ops.history where actor='${actor}'`);
  console.log('PASS 장기 그룹 감사 원본·운영 기록 2년/3년 정리, 단기 시험 원본 유지 및 정리 권한 제한');
}finally{
  // 도중에 실패해도 이 검사에서 만든 임시 폴더만 제거한다.
  db.close();
}
