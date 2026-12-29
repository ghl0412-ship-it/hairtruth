'use strict';
// 실제 서버 연결 없이 예약 프로그램이 전달받은 작업과 승인 여부를 검사한다.
// 임시 PostgreSQL에는 예약 확장이 없어 이 검사 안에서만 같은 모양의 가짜 예약표를 만든다.
const assert=require('node:assert/strict');
const {pgTest}=require('./pg-test.cjs');
const {schema}=require('./prepare-release.cjs');
const db=pgTest();
try{
  const sql=schema('individual');
  const branch="if exists(select 1 from pg_extension where extname='pg_cron') then";
  assert.equal(sql.split(branch).length,2);
  // 예약 기능 유무 확인 한 줄만 대체한다. 작업 등록과 등록 후 대조까지는 설치 파일 그대로 실행한다.
  const candidate=sql.replace(branch,"if to_regclass('cron.job') is not null then");
  db.exec("create schema extensions;create extension pgcrypto with schema extensions;create schema vault;"+
    "create table vault.decrypted_secrets(decrypted_secret text,name text unique);"+
    "create function vault.create_secret(text,text) returns void language sql as $$insert into vault.decrypted_secrets values($1,$2);$$;");
  db.exec(`create schema cron;
    create table cron.job(jobname text primary key,schedule text,command text,active boolean,
      database text default current_database(),username text default current_user);
    create function cron.schedule(text,text,text) returns void language sql as $$
      insert into cron.job(jobname,schedule,command,active)
      values($1,$2,$3,current_setting('ht.simulated_scheduler')='active');
    $$;`);
  // 승인되지 않은 설치는 예약을 등록하지 않는다. 비활성 등록이 돌아오면 DB 변경도 함께 취소한다.
  assert.throws(()=>db.exec(candidate),/P0001/);
  const install="set ht.install_target='fresh-member-v1';";
  assert.throws(()=>db.exec(install+"set ht.simulated_scheduler='inactive';"+candidate),/P0001/);
  assert.match(db.exec("select to_regnamespace('ht_care') is null and not exists(select from cron.job) as clean;"),/clean = "t"/);
  console.log('PASS 승인 없는 예약과 비활성 등록 거부, 실패 후 임시 DB에 앱·예약 남지 않음');
  db.exec(install+"set ht.simulated_scheduler='active';"+candidate);
  const summary=db.exec("select count(*)=1 and bool_and(active and schedule='* * * * *' and command='select ht_care_ops.cleanup();') as good from cron.job;");
  assert.match(summary,/good = "t"/);
  // 대기하지 않고 실제 정리 함수를 호출한다. 자동 실행 시각까지 입증하는 검사는 아니다.
  db.exec("update ht_care_ops.pulse set refreshed=now()-interval '10 minutes';"+
    "insert into ht_care_ops.budget values('192.0.2.52',now()-interval '11 minutes',2,1);"+
    "select ht_care_ops.cleanup();");
  assert.match(db.exec("select not exists(select from ht_care_ops.budget) and refreshed>now()-interval '1 minute' as recent from ht_care_ops.pulse;"),/recent = "t"/);
  assert.throws(()=>db.exec("set role service_role;select ht_care_ops.cleanup();"),/42501/);
  console.log('PASS 정리 예약 1건과 1분 간격 대조, 만료된 접속 기록 삭제, 일반 서비스 권한 정리 차단');
}finally{
  db.close();
}
