'use strict';
// 운영 후보의 실제 표·조회 함수를 독립된 임시 DB 두 개에서 사용한다. 기존 DB 주소는 받지 않는다.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {randomBytes,randomUUID,createHash,createCipheriv,createDecipheriv}=require('node:crypto');
const {pgTest}=require('./pg-test.cjs');
const {schema}=require('./prepare-release.cjs');
const code=()=>randomBytes(32).toString('hex');
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const layout=schema('individual');
const rehearsal=fs.readFileSync(path.join(__dirname,'hosted-restore.sql'),'utf8');
let phase='임시 원본 준비';
function isolated(){
  const db=pgTest();
  try{
    db.exec(`create schema extensions;create extension pgcrypto with schema extensions;
      create schema vault;create table vault.decrypted_secrets(decrypted_secret text,name text unique);
      create function vault.create_secret(text,text) returns void language sql as $$
        insert into vault.decrypted_secrets values($1,$2); $$;`);
    db.exec("set ht.install_target='fresh-member-v1';"+layout);
    db.exec("set hairtruth.temporary_rehearsal='yes';"+rehearsal);
    return db;
  }catch(error){db.close();throw error}
}
// SQL 명령과 입력값을 구분한다. 가입자 입장에서의 확인은 서버 역할에 허용한 호출만 쓴다.
const param=value=>"convert_from(decode('"+Buffer.from(value).toString('hex')+"','hex'),'UTF8')";
function read(db,sql,server=false){
  const raw=db.exec((server?'set role service_role;':'')+
    "select encode(convert_to(("+sql+")::text,'UTF8'),'hex') as answer;");
  return JSON.parse(Buffer.from(raw.match(/answer = "([0-9a-f]+)"/)[1],'hex').toString());
}
function request(db,scope,user,op,body={}){
  const fields=param(JSON.stringify({scope,session:user.session,...body}));
  return read(db,"public.ht_member_request("+param(op)+","+fields+"::jsonb,'192.0.2.74')",true);
}

// 승인 사본·접근 이력·최종 확인표를 별도 경로에 넣는다. 각 파일은 표 구조와 훈련 번호까지 맞아야 읽힌다.
// 이전 연습용 보관기는 청소년 동의와 공개 범위를 저장하지 않으므로 이 연습의 형식을 따로 구분한다.
function archive(dirs,key){
  const batch=randomUUID();
  // 선택한 문장만 있던 예전 사본을 새 형식으로 착각하지 않도록 훈련 SQL까지 구분한다.
  const context=kind=>Buffer.from('ht-hosted-restore-v2/'+hash([layout,rehearsal])+'/'+batch+'/'+kind);
  const file=kind=>path.join(dirs[kind],'data.bin');
  const save=(kind,data)=>{
    const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);
    cipher.setAAD(context(kind));
    const encrypted=Buffer.concat([iv,cipher.update(JSON.stringify(data),'utf8'),cipher.final(),cipher.getAuthTag()]);
    fs.writeFileSync(file(kind),encrypted,{flag:'wx',flush:true,mode:0o600});
  };
  const load=kind=>{
    const bytes=fs.readFileSync(file(kind));
    const cipher=createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));
    cipher.setAAD(context(kind));cipher.setAuthTag(bytes.subarray(-16));
    const plain=Buffer.concat([cipher.update(bytes.subarray(12,-16)),cipher.final()]);
    try{return JSON.parse(plain.toString())}finally{plain.fill(0)}
  };
  return {file,save,load};
}

// 직접 쓴 글은 연습 SQL에 지정한 두 가상 문구만 사용한다. 사용자 입력과 파일은 받지 않는다.
const examples=db=>read(db,'select jsonb_object_agg(kind,body) from ht_dr.examples');
const outside='[제외 확인] 이 문구는 연습 사본에 들어가지 않습니다.';
// 가상 계정과 금액으로 승인 14건 및 별도 대기 사진 1건을 준비한다.
function backup(store,now,people){
  const source=isolated(),scope=code(),[writer,staff,leaver]=people;
  const slips=Array.from({length:14},()=>({id:randomUUID(),ref:randomUUID()}));
  const ids=new Map();
  // 같은 회원과 접수 건에는 훈련 안에서만 같은 대체 번호를 부여한다.
  function alias(id){
    if(id===null)return null;
    if(!ids.has(id))ids.set(id,randomUUID());
    return ids.get(id);
  }
  function eligible(){
    const rows=read(source,"select coalesce(jsonb_agg(to_jsonb(v) order by id),'[]') from ht_dr.eligible v");
    return rows.map(r=>({...r,id:alias(r.id),owner:alias(r.owner)}));
  }
  const call=(user,op,args)=>request(source,scope,user,op,args);
  try{
    source.exec("select ht_care_ops.initialize('"+scope+"');");
    for(const p of people)source.exec(`insert into ht_care.members
      (id,scope,handle,salt,verifier,recovery,notices,session_hash,session_until,guardian_declared)
      values('${p.id}','${scope}','${code()}','${code().slice(0,32)}','${p.verifier}','${code()}',
      'member-2','${p.session}',now()+interval '1 hour',${p===writer});`);
    source.exec(`insert into ht_care.factors(member,sealed,last_step)
        values('${staff.id}',ht_care.seal(extensions.gen_random_bytes(20)),1);
      update ht_care.members set review_seen=now(),review_until=now()+interval '5 minutes' where id='${staff.id}';
      insert into ht_care.receipts(owner,expires,width,height,sealed,fingerprint,consent,state,choice,shared_at)
        values('${writer.id}',now()+interval '1 hour',200,200,ht_care.seal(extensions.gen_random_bytes(512)),
          '${code()}','private-sensitive-mask-1','pending',1,now());`);
    const {written,combined}=examples(source);
    // 0번은 선택 문장만 있다. 1~5번은 이후 철회·삭제 등을 거치고 6~8번은 공개 범위가 다르다.
    // 9~10번은 보존, 11번은 동의 누락, 12번은 허용 목록 밖, 13번은 사본 작성 뒤 교체할 글이다.
    source.exec(slips.map(({id,ref},i)=>{
      const visibility=["'grouped'","'private'","null"][i-6]??"'individual'";
      const kind=i===9?"'partial'":i===10?"'consult'":"null";
      const costs=i===9||i===10?{visit:null,test:null,drug:null,other:null}:{visit:12000+i,test:0,drug:null,other:null};
      const text=i===0?'null':param(i===12?outside:i===10?combined:written);
      const consent=i===0||i===11?'null':'now()';
      const choice=i===0||i===10||i===11?2:5;
      return `insert into ht_care.receipts(id,owner,expires,fingerprint,consent,state,choice,shared_at,decided_at,
                   review_sealed,review_consent_at)
        values('${id}','${i===3?leaver.id:writer.id}',now(),'${code()}','private-sensitive-mask-1','approved',${choice},
          now(),now(),ht_care.seal(convert_to(${text},'UTF8')),${consent});
        insert into ht_care.receipt_prices(receipt_id,clinic,public_ref,consented_at,costs,total,paid_month,visibility,visit_type)
          values('${id}',1,'${ref}',now(),'${JSON.stringify(costs)}',${12000+i},'2026-01',${visibility},${kind});`;
    }).join('\n'));
    const saved=eligible();
    assert.deepEqual(saved.map(row=>row.total).sort(),[12000,12001,12002,12003,12004,12005,12009,12010,12013]);
    assert.ok(!JSON.stringify(saved).includes(outside));
    store.save('copy',saved);
    phase='원본에서 동의와 게시 상태 변경';
    // 실제 운영 후보의 회원 요청 경로로 삭제, 신고 처리, 탈퇴를 진행한다.
    assert.ok(call(writer,'remove',{id:slips[1].id}).ok);
    assert.ok(call(writer,'report',{id:slips[2].ref,reason:1}).ok);
    assert.ok(call(staff,'resolve',{id:slips[2].ref,decision:'hide',checked:true}).ok);
    assert.ok(call(leaver,'prepare',{purpose:'withdraw'}).salt);
    assert.ok(call(leaver,'withdraw',{purpose:'withdraw',verifier:leaver.verifier}).ok);
    assert.ok(call(writer,'report',{id:slips[4].ref,reason:2}).ok);
    // 본인 기록은 남기고 공개만 철회해도 과거 사본에서 다시 게시되면 안 된다.
    assert.ok(call(writer,'unshare',{id:slips[5].id}).ok);
    const withdrawn=call(writer,'status').items.find(row=>row.id===slips[5].id);
    assert.equal(withdrawn.state,'approved');
    assert.equal(withdrawn.displaying,false);
    assert.equal(withdrawn.reviewText,written);
    // 사본 작성 후 글이 달라졌다면 변경 전의 글로 되돌리거나, 낡은 사본에서 비용만 살리지 않는다.
    source.exec("update ht_care.receipts set review_sealed=ht_care.seal(convert_to("+param(outside)+",'UTF8')) where id='"+
      slips[13].id+"';");
    const final=eligible();
    assert.deepEqual(final.map(row=>row.total).sort(),[12000,12009,12010]);
    const audit=read(source,`select jsonb_agg(to_jsonb(h) order by happened) from ht_care_ops.history h`)
      .map(({happened,actor,subject,action,source,discard_after})=>({
        happened,actor:alias(actor),subject:alias(subject),action,source,discard_after
      }));
    assert.ok(audit.some(h=>h.action==='issue_hide'&&h.actor===alias(staff.id)&&h.subject===alias(writer.id)&&h.source==='192.0.2.74'));
    store.save('audit',audit);
    // 원본 쓰기가 끝난 시점의 확인값과 일치하는 행만 복구할 수 있다. 오래된 사본만으로는 열 수 없다.
    const allow=final.map(hash);
    // 허용된 다른 문구로 바뀌어도 원래 사본의 확인값과 달라야 한다.
    const sample=final.find(row=>row.choice===5);
    assert.equal(sample.review_body,written);
    assert.ok(!allow.includes(hash({...sample,review_body:combined})));
    assert.ok(!allow.includes(hash({...sample,review_consent_at:null})));
    store.save('seal',{created:now,expires:now+86400000,copy:hash(saved),audit:hash(audit),allow});
    const data=JSON.stringify([saved,audit]);
    for(const message of [written,combined]){
      assert.ok(!JSON.stringify(audit).includes(message));
      for(const kind of ['copy','audit','seal'])assert.ok(!fs.readFileSync(store.file(kind)).includes(Buffer.from(message)));
    }
    for(const secret of [scope,...people.flatMap(Object.values),...slips.flatMap(Object.values)])assert.ok(!data.includes(secret));
    assert.doesNotMatch(data,/session|credential|password|handle|sealed|ticket|fingerprint|pixels|verifier|recovery|pattern/);
  }finally{ids.clear();source.close()}
}

// 사본과 이력이 온전해도 마지막 확인표가 빠졌거나 상태가 달라졌다면 중단한다.
function recoverable(store,now){
  const seal=store.load('seal'),copy=store.load('copy'),audit=store.load('audit');
  assert.ok(now>=seal.created&&now<seal.expires);
  assert.ok(hash(copy)===seal.copy&&hash(audit)===seal.audit);
  const eligible=copy.filter(r=>seal.allow.includes(hash(r)));
  assert.equal(eligible.length,seal.allow.length);
  return eligible;
}
function restore(store,now,people){
  const dest=isolated(),scope=code();
  const commit=rows=>dest.exec("select ht_dr.recover('"+scope+"',"+param(JSON.stringify(rows))+"::jsonb);");
  try{
    phase='중단 조건과 전체 취소';
    const rows=recoverable(store,now);
    assert.equal(rows.length,3);
    const original=rows.find(row=>row.total===12000);
    const textOnly=rows.find(row=>row.total===12009);
    const mixed=rows.find(row=>row.total===12010);
    const {written,combined}=examples(dest);
    // 두 번째 행에서 오류가 나도 이미 쓴 첫 번째 회원과 비용 모두 지워져야 한다.
    for(const conflict of [{visibility:'private'},{clinic_name:'잘못된 병원'},{guardian_declared:null},{total:1}]){
      assert.throws(()=>commit([original,{...original,id:randomUUID(),...conflict}]));
      assert.ok(read(dest,'select to_jsonb(not exists(select 1 from ht_care.runs))'));
    }
    // 직접 쓴 글의 내용과 동의 중 하나라도 맞지 않으면 멀쩡한 앞 행까지 함께 취소한다.
    for(const conflict of [{review_body:outside},{review_consent_at:null},
      {review_body:null,review_consent_at:null},{review_consent_at:'2000-01-01T00:00:00+00:00'}]){
      assert.throws(()=>commit([original,{...textOnly,...conflict}]));
      assert.ok(read(dest,'select to_jsonb(not exists(select 1 from ht_care.runs))'));
    }
    phase='새 임시 DB 복구';
    commit(rows);
    assert.throws(()=>commit(rows));
    assert.ok(read(dest,`select to_jsonb(
      (select count(*)=1 and bool_and(session_hash is null and review_until is null and guardian_declared) from ht_care.members)
      and (select count(*)=3 and count(review_sealed)=2 and count(review_consent_at)=2
        and bool_and(sealed is null and ticket_hash is null and fingerprint is null) from ht_care.receipts)
      and (select count(*)=3 and bool_and(visibility='individual' and pattern is null) from ht_care.receipt_prices)
      and not exists(select 1 from ht_care.factors) and not exists(select 1 from ht_care_ops.history))`));
    for(const user of people)assert.equal(request(dest,scope,user,'status').error,'denied');
    console.log('PASS 공개 범위·병원·동의·금액 불일치 시 전체 취소, 기존 DB 덮어쓰기 차단, 사진·이전 로그인·검수 권한 미복원');
    phase='복구된 회원 화면 조회';
    // 본인 확인이 끝난 상황을 가정해 일반 회원에게만 새로운 가상 세션을 준다.
    const member={session:code()};
    dest.exec("update ht_care.members set session_hash='"+member.session+"',session_until=now()+interval '1 hour';");
    const {clinics}=request(dest,scope,member,'catalog');
    const entries=clinics.flatMap(c=>c.entries);
    assert.equal(entries.length,3);
    assert.equal(entries[0].total,12000);
    assert.deepEqual(entries[0].costs,{visit:12000,test:0,drug:null,other:null});
    assert.equal(entries[0].reviewText,undefined);
    // 선택 문장과 결합한 후기, 글만 쓴 후기, 항목별 금액이 없는 일부 수납을 구분해야 한다.
    assert.equal(entries[1].reviewText,written);
    assert.equal(entries[1].visitType,'partial');
    assert.equal(entries[2].choice,2);
    assert.equal(entries[2].reviewText,combined);
    assert.equal(entries[2].visitType,'consult');
    assert.equal(request(dest,scope,member,'queue').error,'forbidden');
    assert.ok(request(dest,scope,member,'unshare',{id:textOnly.id}).ok);
    const personal=request(dest,scope,member,'status').items.find(row=>row.id===textOnly.id);
    assert.equal(personal.displaying,false);
    assert.equal(personal.reviewText,written);
    assert.ok(request(dest,scope,member,'remove',{id:mixed.id}).ok);
    assert.deepEqual(request(dest,scope,member,'catalog').clinics.flatMap(c=>c.entries.map(e=>e.total)),[12000]);
    assert.ok(request(dest,scope,member,'remove',{id:textOnly.id}).ok);
    assert.ok(request(dest,scope,member,'remove',{id:original.id}).ok);
    assert.ok(request(dest,scope,member,'catalog').clinics.every(c=>!c.entries.length));
    assert.ok(read(dest,'select to_jsonb(not exists(select 1 from ht_care.receipts))'));
    console.log('PASS 승인 14건 중 연습 사본 9건, 변경·삭제·숨김·탈퇴·신고·철회 제외 후 3건 복구');
    console.log('PASS 선택 문장·직접 쓴 글·두 가지를 합친 글, 결제 구분 유지, 복구 후 철회와 재삭제 0건');
  }finally{dest.close()}
}

function exercise(){
  const tmp=path.resolve(os.tmpdir()),key=randomBytes(32),dirs={};
  const people=Array.from({length:3},()=>({id:randomUUID(),verifier:code(),session:code()}));
  try{
    for(const name of ['copy','audit','seal'])dirs[name]=fs.mkdtempSync(path.join(tmp,'ht-hosted-restore-'));
    const store=archive(dirs,key),now=Date.now();
    backup(store,now,people);
    phase='분리 보관 자료 검증';
    assert.throws(()=>recoverable(store,now+86400000));
    // 어느 폴더든 한 곳만 없어져도 복구를 막는다. 파일은 이 연습에서 만든 가상 자료만 다룬다.
    for(const name of Object.keys(dirs)){
      const file=store.file(name),bytes=fs.readFileSync(file);
      fs.unlinkSync(file);
      assert.throws(()=>recoverable(store,now));
      fs.writeFileSync(file,bytes.subarray(0,-1),{flag:'wx'});
      assert.throws(()=>recoverable(store,now));
      fs.writeFileSync(file,bytes);
    }
    console.log('PASS 임시 원본 제거, 암호화한 승인 사본·검수 접근 이력·최종 확인표의 누락과 손상·연습 기한 만료 차단');
    restore(store,now+1000,people);
    for(const name of Object.keys(dirs))fs.unlinkSync(store.file(name));
    assert.throws(()=>recoverable(store,now));
    console.log('PASS 연습 자료 정리 후 복구 불가');
  }finally{
    key.fill(0);
    // 이번 실행에서 만든 폴더와 파일 하나만 지운다. 알 수 없는 파일은 건드리지 않는다.
    for(const dir of Object.values(dirs))if(path.dirname(dir)===tmp&&/^ht-hosted-restore-[a-z0-9]{6}$/i.test(path.basename(dir))){
      fs.rmSync(path.join(dir,'data.bin'),{force:true});
      fs.rmdirSync(dir);
    }
  }
}
try{exercise()}catch(error){
  // 데이터와 인증값을 출력하지 않고 실패한 단계와 줄 번호만 알린다.
  console.error('운영 후보 복구 연습 실패',phase,error.name,error.code||'',error.message.match(/시험 DB 실행 실패 \([^)]*\)/)?.[0]||'',
    String(error.stack).match(/check-hosted-restore\.cjs:\d+/g));
  process.exitCode=1;
}
