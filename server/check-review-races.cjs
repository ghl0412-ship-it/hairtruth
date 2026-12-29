'use strict';
// 같은 후기의 요청 두 개가 각각 먼저 끝나는 순서를 모두 시험한다.
// pgTest는 단일 사용자 모드다. 서로 다른 로그인으로 순서를 재현하며 실제 동시 접속 부하는 측정하지 않는다.
const assert=require('node:assert/strict');
const {randomBytes,randomUUID}=require('node:crypto');
const {pgTest}=require('./pg-test.cjs');
const {schema}=require('./prepare-release.cjs');
const {otp}=require('./care-otp-test.cjs');

const code=()=>randomBytes(32).toString('hex');
const account=ip=>({id:randomUUID(),session:code(),ip});
const writer=account('192.0.2.1'),other=account('192.0.2.2');
const reviewer=account('192.0.2.3'),viewer=account('192.0.2.4');
const db=pgTest(),scope=code();
let phase='임시 DB 준비',calls=0,approvals=0,sequence=0;

// 주소는 요청 횟수 구분용 가상 값이다. 서버에 연결하지 않고 매번 로컬 DB에서 한 요청을 끝낸다.
const quote=value=>"convert_from(decode('"+Buffer.from(value).toString('hex')+"','hex'),'UTF8')";
function call(who,op,fields={}){
  const input=quote(JSON.stringify({scope,session:who.session,...fields}));
  const sql="public.ht_member_request("+quote(op)+","+input+"::jsonb,"+quote(who.ip)+")";
  const result=db.exec("set role service_role;select encode(convert_to("+sql+"::text,'UTF8'),'hex') as answer;");
  const encoded=result.match(/answer = "([a-f0-9]+)"/)?.[1];
  assert.ok(encoded);
  calls++;
  return JSON.parse(Buffer.from(encoded,'hex').toString('utf8'));
}
const yes=sql=>assert.match(db.exec('select ('+sql+') as passed;'),/passed = "t"/);
const ok=result=>assert.deepEqual(result,{ok:true});
const denied=(result,error)=>assert.deepEqual(result,{error});

// 운영 후보의 개별 공개 설정을 사용한다. 열쇠 보관함과 회원은 이 임시 DB 안에만 만든다.
function setup(){
  db.exec('create schema extensions;create extension pgcrypto with schema extensions;'+
    'create schema vault;create table vault.decrypted_secrets(decrypted_secret text,name text unique);'+
    'create function vault.create_secret(text,text) returns void language sql as $$'+
    'insert into vault.decrypted_secrets values($1,$2);$$;');
  db.exec("set ht.install_target='fresh-member-v1';"+schema('individual'));
  db.exec("select ht_care_ops.initialize('"+scope+"');");
  for(const person of [writer,other,reviewer,viewer]){
    db.exec("insert into ht_care.members(id,scope,handle,salt,verifier,recovery,notices,session_hash,session_until) "+
      "values('"+person.id+"','"+scope+"','"+code()+"','"+code().slice(0,32)+"','"+code()+"','"+code()+
      "','member-2','"+person.session+"',now()+interval '1 hour');");
  }
}

// 검수자는 다시 지정될 때마다 새 인증 번호와 새 로그인으로 시작한다.
function appoint(){
  const proof=code(),next=code();
  yes("ht_care.nominate('"+scope+"','"+reviewer.id+"','"+proof+"')");
  const {setup}=call(reviewer,'claim',{proof});
  assert.ok(setup);
  ok(call(reviewer,'verify',{otp:otp(Buffer.from(setup,'hex')),next}));
  reviewer.session=next;
}
function revoke(){
  yes("ht_care.revoke_reviewer('"+scope+"')");
  denied(call(reviewer,'queue'),'forbidden');
}

// 영수증마다 다른 회색 사진과 금액을 쓴다. 중복 시험에만 같은 사진을 다시 사용한다.
function submit(row){
  ok(call(row.owner,'feedback',{id:row.id,share:true,priceConsent:true,clinic:1,choice:2,visibility:'individual'}));
}
function inspect(row){
  row.ticket=code();
  const result=call(reviewer,'inspect',{id:row.id,ticket:row.ticket});
  assert.ok(result.pixels===row.upload.pixels);
}
function pending(owner=writer,copy){
  const n=++sequence;
  const upload=copy?.upload||{agreed:true,clinic:1,width:200,height:200,pattern:'01'.repeat(128),
    pixels:Buffer.alloc(40000,n).toString('base64')};
  const {id}=call(owner,'upload',upload);
  assert.ok(id);
  const row={owner,id,upload,total:10000+n};
  submit(row);
  inspect(row);
  return row;
}
function decide({id,ticket,total}){
  return call(reviewer,'decide',{id,ticket,checked:true,state:'approved',reason:null,clinic:1,
    month:'2026-01',total,costs:{visit:total,test:null,drug:null,other:null}});
}
function approve(row){
  ok(decide(row));
  approvals++;
}
const remove=row=>ok(call(row.owner,'remove',{id:row.id}));

// 기존 승인 건을 매번 함께 비교해, 다른 후기가 잘못 지워지거나 금액이 바뀌는 문제도 잡는다.
let baseline;
function check(row,state){
  const visible=[baseline,...(state==='approved'?[row]:[])];
  const catalog=call(viewer,'catalog').clinics.flatMap(c=>c.entries);
  assert.deepEqual(catalog.map(e=>e.total).sort(),visible.map(r=>r.total).sort());
  assert.equal(new Set(catalog.map(e=>e.ref)).size,visible.length);
  const items=call(row.owner,'status').items;
  const own=items.find(item=>item.id===row.id);
  assert.equal(own?.state,state);
  if(own){
    assert.equal(own.hasPhoto,state!=='approved');
    assert.equal(own.total,state==='approved'?row.total:undefined);
    if(state==='approved')assert.equal(own.displaying,true);
  }
  if(row.owner===writer)assert.equal(items.find(item=>item.id===baseline.id)?.total,baseline.total);
  assert.deepEqual(call(reviewer,'queue').items.map(item=>item.id),state==='pending'?[row.id]:[]);
  // 승인 이력은 성공 횟수와 같아야 한다. 사진이나 금액 행이 삭제 후에 따로 남아서도 안 된다.
  const count=1+Number(Boolean(state));
  yes("select (select count(*) from ht_care_ops.history where action='approved')="+approvals+
    " and (select count(*) from ht_care.receipts)="+count+
    " and (select count(*) from ht_care.receipt_prices)="+count);
}

// 작성자가 먼저 취소하면 예전에 열어 둔 화면으로는 재접수 건도 승인할 수 없다.
function cancelRace(first){
  phase='검수 요청 취소와 승인 중 '+(first?'취소':'승인')+' 먼저';
  const row=pending();
  const revise=()=>call(writer,'revise',{id:row.id});
  if(first){
    ok(revise());
    denied(decide(row),'missing');
    check(row,'private');
    submit(row);
    denied(decide(row),'forbidden');
    inspect(row);
    approve(row);
  }else{
    approve(row);
    denied(revise(),'missing');
  }
  check(row,'approved');
  remove(row);
}

// 승인이 먼저 끝나서 잠깐 공개되더라도 삭제 뒤에는 목록과 개인 내역에서 모두 사라진다.
function deleteRace(first){
  phase='삭제와 승인 중 '+(first?'삭제':'승인')+' 먼저';
  const row=pending();
  if(first){
    remove(row);
    denied(decide(row),'missing');
  }else{
    approve(row);
    check(row,'approved');
    remove(row);
  }
  check(row,undefined);
}

// 권한을 회수하면 열어 둔 검수표도 폐기한다. 회수 전에 정상 승인한 건은 그대로 남겨 둔다.
function revokeRace(first){
  phase='검수 권한 회수와 승인 중 '+(first?'회수':'승인')+' 먼저';
  const row=pending();
  if(!first)approve(row);
  revoke();
  denied(decide(row),'forbidden');
  appoint();
  if(first){
    denied(decide(row),'forbidden');
    check(row,'pending');
    inspect(row);
    approve(row);
  }
  check(row,'approved');
  remove(row);
}

// 다른 계정에 같은 사진이 접수돼도 가장 먼저 승인한 한 건만 공개돼야 한다.
function duplicateRace(first){
  phase='같은 사진을 두 계정에 접수하고 '+(first?'첫':'두 번째')+' 계정 먼저 승인';
  const a=pending(),b=pending(other,a);
  const [winner,loser]=first?[a,b]:[b,a];
  approve(winner);
  denied(decide(loser),'conflict');
  assert.deepEqual(call(reviewer,'queue').items.map(item=>item.id),[loser.id]);
  const pendingItem=call(loser.owner,'status').items.find(item=>item.id===loser.id);
  assert.equal(pendingItem.state,'pending');
  assert.equal(pendingItem.hasPhoto,true);
  remove(loser);
  check(winner,'approved');
  remove(winner);
}

try{
  setup();
  appoint();
  baseline=pending();
  approve(baseline);
  for(const first of [true,false]){
    cancelRace(first);
    deleteRace(first);
    revokeRace(first);
    duplicateRace(first);
  }
  console.log('PASS 취소·삭제·권한 회수·다른 회원의 중복 사진 승인 순서 각 2가지, 총 8건');
  // 중복 클릭과 재전송을 반복한다. 뒤늦게 도착한 다른 금액으로 이미 승인된 값을 덮어쓸 수 없다.
  for(let i=1;i<=5;i++){
    phase='접수부터 삭제까지 반복 '+i+'회차';
    const row=pending();
    denied(call(writer,'upload',row.upload),'conflict');
    approve(row);
    denied(decide(row),'missing');
    denied(decide({...row,total:row.total+500}),'missing');
    check(row,'approved');
    remove(row);
    check(row,undefined);
  }
  console.log('PASS 중복 업로드·승인 재전송·금액 변경 거절 및 정상 접수부터 삭제까지 5회');
  console.log('PASS 임시 DB 회원 요청 '+calls+'회, 승인 이력 '+approvals+'건, 기준 후기 1건 유지');
}catch(error){
  // 실패해도 로그인 값·사진·검수표는 출력하지 않는다.
  const line=error.stack?.match(/check-review-races\.cjs:\d+/)?.[0];
  console.error('FAIL',phase,line,error.code||error.name,error.actual?.error||'');
  process.exitCode=1;
}finally{
  db.close();
}
