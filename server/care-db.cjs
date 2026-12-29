'use strict';
const fs=require('node:fs'),path=require('node:path');
const {pgTest}=require('./pg-test.cjs');
// 예전 PC 시험판에서 승인했던 영수증도 보존한다. 새 DB와 같은 검사식을 읽어 이중 관리를 피한다.
function upgradePrices(db,hasReports){
  if(db.exec("select exists(select 1 from information_schema.columns where table_schema='ht_care' "+
    "and table_name='receipt_prices' and column_name='visit_type') as ready;").includes('ready = "t"'))return;
  // 이전 검사식이 확실히 맞는 경우에만 교체한다. 다른 구조의 데이터는 변경하지 않는다.
  if(!db.exec("select 1 as previous from pg_constraint where conrelid='ht_care.receipt_prices'::regclass "+
    "and conname='receipt_prices_check' and contype='c' and pg_get_constraintdef(oid) like '%valid_costs%';")
    .includes('previous = "1"'))throw Error('이전 가격표 확인 필요');
  const read=file=>fs.readFileSync(path.join(__dirname,file),'utf8');
  const service=read('care-service.sql');
  // 지정한 구간만 쓴다. 예전 권한이나 병원·신고 표를 재생성하지 않는다.
  function part(sql,start,end){
    const a=sql.indexOf(start),b=sql.indexOf(end,a+start.length);
    if(a<0||b<0)throw Error('간편 검수 설치 정의 확인 필요');
    return sql.slice(a,b);
  }
  // 하나라도 실패하면 이전 상태 그대로 남도록 한 번에 반영한다.
  db.exec([
    'begin;',
    part(service,'-- 간편 검수 금액 검사 시작','-- 간편 검수 금액 검사 끝'),
    'alter table ht_care.receipt_prices drop constraint receipt_prices_check;',
    part(service,'-- 간편 검수 가격표 시작','-- 간편 검수 가격표 끝'),
    part(service,'create or replace function ht_care.service_dispatch(','-- 예전 함수를 직접 호출해'),
    hasReports?part(read('care-moderation.sql'),'create or replace function ht_care.member_call(','-- 신고 목록을 열고 조치한 기록'):'',
    'commit;'
  ].join('\n'));
}
// 표 순서가 바뀌어도 이미 승인한 가격이 다른 병원으로 옮겨 가지 않게 번호를 고정한다.
function seedClinics(db){
  const {clinics}=require('../scripts/clinic-data.mjs');
  const ids=new Map(['061-283-7675','061-243-0096','061-279-3355','061-282-6855',
    '061-285-2000','061-243-2074'].map((phone,i)=>[phone,i+1]));
  const rows=clinics.map(([name,address,phone])=>({id:ids.get(phone),name,address,phone}));
  if(rows.some(r=>!r.id)||new Set(rows.map(r=>r.id)).size!==ids.size)throw Error('병원 목록 확인 필요');
  // 이름과 주소에 따옴표가 들어가도 SQL 문장과 섞이지 않도록 JSON을 바이트로 전달한다.
  const hex=Buffer.from(JSON.stringify(rows)).toString('hex');
  db.exec("insert into ht_care.clinics(id,name,address,phone) select id,name,address,phone from "+
    "jsonb_to_recordset(convert_from(decode('"+hex+"','hex'),'UTF8')::jsonb) as c(id int,name text,address text,phone text);");
}
module.exports=({operations=false,service=false,storage,moderation=false}={})=>{
  if(storage&&(!service||!operations))throw Error('개발판 전용 저장 위치입니다.');
  const db=pgTest({storage});
  try{
    const store={db,rpc:(op,args)=>db.rpc(op,args,'care')};
    // 기존 STEP 3 자료는 유지하고 새 검수 기능에 필요한 표만 한 번 추가한다.
    function extend(){
      const hasReports=(moderation||db.reopened)&&db.exec("select to_regclass('ht_care.reports') is not null as installed;").includes('installed = "t"');
      // 기존 저장소는 연결값 검증이 끝난 뒤에만 여기에 도착한다.
      if(service&&db.reopened)upgradePrices(db,hasReports);
      if(moderation&&!hasReports)
        db.exec(fs.readFileSync(path.join(__dirname,'care-moderation.sql'),'utf8'));
      return store;
    }
    // 이전 폴더는 연결값이 맞는지 먼저 검사한다. 다른 저장소라면 표를 하나도 추가하지 않는다.
    if(db.reopened)return {...store,extend};
    // 로컬 DB에서는 키도 같은 PC에 저장된다. 가상 자료 전용이며 운영용 키 저장소와 다르다.
    db.exec(`create schema extensions;
      create extension pgcrypto with schema extensions;
      create schema vault;
      create table vault.decrypted_secrets(decrypted_secret text,name text unique);
      create function vault.create_secret(text,text) returns void language sql as $v$
        insert into vault.decrypted_secrets values($1,$2);
      $v$;`);
    db.exec(fs.readFileSync(path.join(__dirname,'care-schema.sql'),'utf8'));
    db.exec(fs.readFileSync(path.join(__dirname,'care-privacy.sql'),'utf8'));
    db.exec(fs.readFileSync(path.join(__dirname,'care-nomination.sql'),'utf8'));
    db.exec("alter table ht_care.audit alter column channel set default 'local';");
    if(operations)db.exec(fs.readFileSync(path.join(__dirname,'care-operations.sql'),'utf8'));
    if(service){
      db.exec(fs.readFileSync(path.join(__dirname,'care-service.sql'),'utf8'));
      seedClinics(db);
    }
    return extend();
  }catch(e){db.close();throw e}
};
