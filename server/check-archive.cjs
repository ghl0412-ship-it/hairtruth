'use strict';
// 이번 훈련에서 만든 임시 DB와 임시 폴더만 쓴다. 실제 PC 개발판, 클라우드, 외부 연락처는 사용하지 않는다.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {randomBytes,randomUUID}=require('node:crypto');
const {spawnSync}=require('node:child_process');
const {beginArchive,loadArchive,eventName}=require('./archive-rehearsal.cjs');
const code=()=>randomBytes(32).toString('hex');
const day=86400000;
function freshDB(){
  const store=require('./care-db.cjs')({operations:true,service:true,moderation:true});
  try{
    const sql=fs.readFileSync(path.join(__dirname,'restore-rehearsal.sql'),'utf8');
    store.db.exec("set hairtruth.temporary_rehearsal='yes';"+sql);
    return store;
  }catch(error){store.db.close();throw error}
}
// 쿼리 결과를 한 줄로 읽고, DB에 보낼 자료는 문자열 바깥으로 벗어나지 않게 변환한다.
function read(db,sql){
  const output=db.exec("select encode(convert_to(("+sql+")::text,'UTF8'),'hex') as result;");
  const hex=output.match(/result = "([0-9a-f]+)"/)?.[1];
  if(!hex)throw Error('가상 자료 확인 필요');
  return JSON.parse(Buffer.from(hex,'hex').toString('utf8'));
}
const arg=row=>"convert_from(decode('"+Buffer.from(JSON.stringify(row)).toString('hex')+"','hex'),'UTF8')::jsonb";

// 승인 네 건 중 한 건만 남겨 두고, 나머지 세 건을 각각 삭제·게시 중단·탈퇴로 내린다.
function exportAndLoseSource(storage,now){
  const {db,rpc}=freshDB(),scope=code();
  const [author,staff,leaver]=Array.from({length:3},()=>({id:randomUUID(),handle:code(),session:code(),verifier:code()}));
  const [keep,remove,hide,withdraw]=Array.from({length:4},()=>randomUUID());
  try{
    db.exec("insert into ht_care.runs(scope,service,until_at) values('"+scope+"',true,'infinity');"+
      [author,staff,leaver].map(u=>"insert into ht_care.members(id,scope,handle,salt,verifier,recovery,notices,session_hash,session_until) "+
        "values('"+u.id+"','"+scope+"','"+u.handle+"','"+code().slice(0,32)+"','"+u.verifier+"','"+code()+"','care-1','"+u.session+"',now()+interval '1 hour');").join('')+
      "insert into ht_care.factors(member,sealed,last_step) values('"+staff.id+"',ht_care.seal(extensions.gen_random_bytes(20)),1);"+
      "update ht_care.members set review_seen=now(),review_until=now()+interval '5 minutes' where id='"+staff.id+"';"+
      [keep,remove,hide,withdraw].map((id,i)=>
        "insert into ht_care.receipts(id,owner,expires,fingerprint,consent,state,choice,shared_at,decided_at) values"+
        "('"+id+"','"+(id===withdraw?leaver.id:author.id)+"',now(),'"+code()+"','private-sensitive-mask-1','approved',2,now(),now());"+
        "insert into ht_care.receipt_prices(receipt_id,clinic,consented_at,costs,total,paid_month) values"+
        "('"+id+"',1,now(),'"+JSON.stringify({visit:12000+i,test:null,drug:null,other:null})+"',"+(12000+i)+",'2026-01');").join(''));
    const snapshot=read(db,'select ht_dr.snapshot()');
    assert.equal(snapshot.reviews.length,4);
    // 원본에 예상 외 항목이 섞여도 사본에는 허용한 항목만 들어가는지 확인한다.
    const marker=code();
    snapshot.members[0].session=marker;
    snapshot.reviews[0].sealed=marker;
    const writer=beginArchive(storage,snapshot,now,now+day);
    const operation=(op,user,args)=>rpc(op,{scope,session:user.session,...args});
    let offset=0;
    function sync(){
      const changes=read(db,'select jsonb_agg(to_jsonb(j) order by seq) from ht_dr.journal j where seq>'+offset);
      for(const change of changes){writer.append(change);offset++}
    }
    assert.ok(operation('remove',author,{id:remove}).ok);sync();
    const ref=read(db,"select to_jsonb(public_ref) from ht_care.receipt_prices where receipt_id='"+hide+"'");
    assert.ok(operation('report',author,{id:ref,reason:1}).ok);
    assert.ok(operation('resolve',staff,{id:ref,decision:'hide',checked:true}).ok);sync();
    assert.ok(operation('prepare',leaver,{purpose:'withdraw'}).salt);
    assert.ok(operation('withdraw',leaver,{purpose:'withdraw',verifier:leaver.verifier}).ok);sync();
    const expected=read(db,'select to_jsonb(count(*)) from ht_dr.journal');
    assert.equal(expected,4);
    const history=read(db,'select jsonb_agg(to_jsonb(h) order by happened) from ht_care_ops.history h');
    assert.ok(history.some(item=>item.action==='issue_hide'&&item.actor===staff.id&&item.subject===author.id));
    assert.throws(()=>writer.finish(expected-1,history),/복원 보류/);
    assert.throws(()=>loadArchive(storage,now),/복원 보류/);
    writer.finish(expected,history);
    const data=JSON.stringify(loadArchive(storage,now));
    for(const secret of [scope,marker,keep,remove,hide,withdraw,...[author,staff,leaver].flatMap(u=>Object.values(u))])
      assert.ok(!data.includes(secret));
    assert.ok(!/session|sealed|verifier|recovery|fingerprint|password|pixels|pattern|ticket/.test(data));
  }finally{
    // 기존 pgTest가 이번 작업에서 만든 일회용 DB 폴더를 지운다. 이후 원본에 다시 접근할 수 없다.
    db.close();
  }
}

// 독립된 새 프로그램은 원본 DB 없이 보관 파일과 별도 경로로 전달된 임시 키만 읽는다.
function restoreInChild(){
  const {storage,now}=JSON.parse(fs.readFileSync(0,'utf8'));
  storage.key=Buffer.from(storage.key,'hex');
  const {snapshot,ledger,count,audit}=loadArchive(storage,now);
  // 검수 이력은 사본과 따로 대조한다. 예전 이력으로 검수 권한을 복구하지 않는다.
  const hidden=audit.find(row=>row.action==='issue_hide');
  const event=ledger.events.find(row=>row.kind==='hide');
  assert.ok(hidden&&event&&hidden.subject===snapshot.reviews.find(r=>r.id===event.target)?.owner);
  assert.ok(hidden.actor!==hidden.subject&&hidden.source==='local-pc');
  storage.key.fill(0);
  const {db}=freshDB();
  try{
    db.exec('select ht_dr.rebuild('+arg(snapshot)+','+arg(ledger)+','+count+');');
    const ok=read(db,"select to_jsonb((select count(*)=2 and bool_and(session_hash is null and review_until is null) from ht_care.members) "+
      "and (select count(*)=1 and bool_and(total=12000 and pattern is null) from ht_care.receipt_prices) "+
      "and (select count(*)=1 and bool_and(state='approved' and sealed is null and fingerprint is null) from ht_care.receipts) "+
      "and not exists(select 1 from ht_care.factors))");
    assert.equal(ok,true);
  }finally{db.close()}
}

function drill(){
  const now=Date.now(),tmp=path.resolve(os.tmpdir());
  const dirs=[];
  function freshDir(){
    const folder=fs.mkdtempSync(path.join(tmp,'ht-archive-'));
    dirs.push(folder);
    return folder;
  }
  const key=randomBytes(32);
  try{
    const storage={key,batch:randomUUID(),copyDir:freshDir(),logDir:freshDir(),controlDir:freshDir()};
    exportAndLoseSource(storage,now);
    console.log('PASS 사본·변경 기록·검수 이력과 완료표 분리, 원래 회원 번호와 인증 정보 제외, 임시 원본 DB 제거');
    const reject=()=>assert.throws(()=>loadArchive(storage,now+1),/복원 보류/);
    const auditFile=path.join(storage.controlDir,'audit.bin'),auditBytes=fs.readFileSync(auditFile);
    fs.unlinkSync(auditFile);reject();fs.writeFileSync(auditFile,auditBytes);
    const first=path.join(storage.logDir,eventName(1)),last=path.join(storage.logDir,eventName(4));
    const oldFirst=fs.readFileSync(first),oldLast=fs.readFileSync(last);
    // 파일 끝이 잘리거나 마지막 한 건이 통째로 빠져도 조용히 복구하지 않아야 한다.
    fs.unlinkSync(last);reject();
    fs.writeFileSync(last,oldLast.subarray(0,-1));reject();
    fs.writeFileSync(first,oldLast);fs.writeFileSync(last,oldFirst);reject();
    fs.writeFileSync(first,oldFirst);reject();
    fs.writeFileSync(last,oldLast);
    assert.throws(()=>loadArchive({...storage,key:randomBytes(32)},now),/복원 보류/);
    assert.throws(()=>loadArchive({...storage,batch:randomUUID()},now),/복원 보류/);
    console.log('PASS 완료표 누락·건수 불일치·잘린 기록·순서 변경·중복·다른 훈련 자료와 키 거부');
    // 비밀값을 명령행·환경 변수나 파일에 넣지 않고 부모와 자식 사이의 임시 통신으로만 넘긴다.
    const child=spawnSync(process.execPath,[__filename,'--read-rehearsal'],{
      input:JSON.stringify({storage:{...storage,key:key.toString('hex')},now:now+day-1}),
      timeout:120000,windowsHide:true
    });
    assert.equal(child.status,0);
    console.log('PASS 새 프로세스의 새 DB에서 삭제·게시 중단·탈퇴 재반영, 4건 중 12,000원 1건만 유지, 과거 로그인과 검수 권한 없음');
    // 실제로 하루를 기다리는 대신 24시간 경계의 시각을 입력해 만료 전후를 비교한다.
    assert.throws(()=>loadArchive(storage,now+day),/복원 보류/);
    for(const dir of dirs)for(const name of fs.readdirSync(dir)){
      assert.ok(/^(?:copy|complete|audit|change-[1-4])\.bin$/.test(name));
      fs.unlinkSync(path.join(dir,name));
    }
    assert.ok(dirs.every(dir=>fs.readdirSync(dir).length===0));
    reject();
    console.log('PASS 연습용 24시간 경계에서 열람 거부, 저장 사본 및 변경 기록 삭제 후 이전 시각을 넣어도 복구 불가');
  }finally{
    key.fill(0);
    // 새로 만든 임시 폴더인지 확인하고 그 안의 연습 파일만 정리한다.
    for(const dir of dirs)if(path.dirname(dir)===tmp&&/^ht-archive-[a-z0-9]{6}$/i.test(path.basename(dir)))
      fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
  }
}
try{
  if(process.argv[2]==='--read-rehearsal')restoreInChild();
  else drill();
}catch(error){
  // 오류 메시지에는 DB 자료나 파일 내용 대신 종류와 발생 위치만 표시한다.
  console.error('복구 사본 연습 실패',error.name,error.code||'',String(error.stack).match(/(?:check-archive|archive-rehearsal)\.cjs:\d+/g));
  process.exitCode=1;
}
