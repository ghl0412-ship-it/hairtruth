'use strict';
// 기존 형식에서 업그레이드할 때 실제 PC 계정은 건드리지 않고 새로 만든 임시 폴더만 쓴다.
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {randomBytes,randomUUID,createHash}=require('node:crypto');
const make=require('./care-db.cjs'),{openService}=require('./care-service-store.cjs');
const fresh=()=>randomBytes(32).toString('hex');
const folder=fs.mkdtempSync(path.join(os.tmpdir(),'ht-upgrade-'));
const file=path.join(folder,'scope.key');
const key=fresh(),scope=createHash('sha256').update(key).digest('hex');
const options={storage:folder,operations:true,service:true};
let old,active;
async function run(){
  const owner=randomUUID(),receipt=randomUUID(),pending=randomUUID(),session=fresh();
  old=make(options);
  // 이 검사에서 만든 빈 임시 DB만 이전 6곳과 전화번호 중복 금지 조건으로 돌려놓는다.
  old.db.exec('delete from ht_care.clinics where id>=101;alter table ht_care.clinics add unique(phone);');
  // 신고 기능을 넣기 전과 같은 상태로 승인 1건과 대기 1건, 옛 로그인 및 검수표를 준비한다.
  old.db.exec("insert into ht_care.runs(scope,service,until_at) values('"+scope+"',true,'infinity');"+
    "insert into ht_care.members(id,scope,handle,salt,verifier,recovery,notices,session_hash,session_until) "+
    "values('"+owner+"','"+scope+"','"+fresh()+"','"+fresh().slice(0,32)+"','"+fresh()+"','"+fresh()+"','care-1','"+session+"',now()+interval '1 hour');"+
    "insert into ht_care.receipts(id,owner,expires,fingerprint,consent,state,choice,shared_at,decided_at) values"+
    "('"+receipt+"','"+owner+"',now(),'"+fresh()+"','private-sensitive-mask-1','approved',2,now(),now());"+
    "insert into ht_care.receipts(id,owner,expires,width,height,sealed,fingerprint,consent,state,choice,shared_at,ticket_hash,inspected_at) values"+
    "('"+pending+"','"+owner+"',now()+interval '1 hour',200,200,ht_care.seal(extensions.gen_random_bytes(48)),'"+fresh()+"','private-sensitive-mask-1','pending',1,now(),'"+fresh()+"',now());"+
    "insert into ht_care.receipt_prices(receipt_id,clinic,consented_at,costs,total,paid_month) values"+
    "('"+receipt+"',1,now(),'"+JSON.stringify({visit:9500,test:0,drug:null,other:null})+"',9500,'2026-01'),"+
    "('"+pending+"',2,now(),null,null,null);");
  old.db.close();
  fs.writeFileSync(file,fresh(),{flag:'wx'});
  await assert.rejects(openService(folder),/기존 자료 연결 실패/);
  old=make(options);
  assert.match(old.db.exec("select to_regclass('ht_care.reports') is null as untouched;"),/untouched = "t"/);
  old.db.close();
  console.log('PASS 연결값이 다른 저장소에 새 표를 설치하지 않고 중지');
  fs.writeFileSync(file,key);
  let previous;
  for(let i=0;i<2;i++){
    active=await openService(folder);
    const {db,rpc}=active;
    assert.equal(rpc('status',{scope,session}).error,'denied');
    assert.match(db.exec("select count(*)=1 as valid from ht_care.receipts where state='pending' and sealed is not null and ticket_hash is null;"),/valid = "t"/);
    const current=fresh();
    db.exec("update ht_care.members set session_hash='"+current+"',session_until=now()+interval '1 hour';");
    // 이전 저장소를 다시 열 때는 새 병원 목록을 자동으로 덮어쓰지 않는다.
    const catalog=rpc('catalog',{scope,session:current}).clinics;
    assert.deepEqual(catalog.map(c=>c.id),[1,2,3,4,5,6]);
    assert.match(db.exec("select count(*)=1 as kept from pg_constraint where conrelid='ht_care.clinics'::regclass and conname='clinics_phone_key';"),/kept = "t"/);
    const rows=catalog.flatMap(c=>c.entries);
    assert.equal(rows.length,1);
    assert.equal(rows[0].total,9500);
    assert.ok(rows[0].ref&&rows[0].ref!==receipt);
    if(i)assert.equal(rows[0].ref,previous);
    previous=rows[0].ref;
    active.close();active=null;
  }
  console.log('PASS 기존 승인 9,500원과 대기 1건 보존, 예전 로그인·검수표 폐기, 재시작 시 번호 유지');
}
run().catch(e=>{console.error('기존 개발판 전환 검사 실패',e.name,e.code||'',String(e.stack).match(/check-upgrade.cjs:\d+/g));process.exitCode=1})
  .finally(()=>{
    old?.db.close();active?.close();
    // 이번 실행에서 임의로 생성한 임시 폴더가 맞을 때만 치운다.
    if(path.dirname(folder)===path.resolve(os.tmpdir())&&/^ht-upgrade-[A-Za-z0-9]{6}$/.test(path.basename(folder)))
      fs.rmSync(folder,{recursive:true,force:true,maxRetries:3});
  });
