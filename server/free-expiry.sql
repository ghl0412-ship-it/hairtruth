-- 서울 가상 자료 DB 전용. 로컬 초기화나 운영 서비스에서 실행하지 않는다.
-- DB 내부에서 만료된 시험 자료만 지운다. 외부 호출이나 로그인 유지 작업은 없다.
do $guard$
begin
  if public.ht_trial('ready','{}'::jsonb) is distinct from to_jsonb('ht-synthetic-2'::text) then
    raise exception '시험 DB 확인 실패';
  end if;
end
$guard$;
create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;
select cron.schedule('ht_sandbox_expire_v2','*/5 * * * *','select ht_sandbox.expire();');
