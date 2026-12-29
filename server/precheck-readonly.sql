-- 배포 전 준비 상태만 읽는다. 사용자 자료·비밀값은 조회하지 않고 서버 설정도 바꾸지 않는다.
select current_setting('server_version_num')::integer / 10000 as postgres_major,
  -- 기존 서비스 표가 하나라도 있으면 새 설치를 시작하지 않는다.
  not exists(select 1 from pg_namespace where nspname in ('ht_care','ht_care_ops','ht_cloud','ht_sandbox'))
    and not exists(select 1 from pg_tables where schemaname='public') as app_space_empty,
  -- 아래 역할은 접근 권한을 분리할 때 필요하다. 계정 목록 자체는 출력하지 않는다.
  (select count(*)=3 from pg_roles where rolname in ('anon','authenticated','service_role')) as expected_roles,
  to_regprocedure('extensions.gen_random_bytes(integer)') is not null
    and to_regprocedure('extensions.pgp_sym_encrypt_bytea(bytea,text,text)') is not null
    and to_regprocedure('extensions.pgp_sym_decrypt_bytea(bytea,text)') is not null
    and to_regprocedure('extensions.hmac(bytea,bytea,text)') is not null as photo_and_otp_support,
  -- 금고의 저장 기능과 읽기용 구조가 있는지만 검사한다. 금고를 열지 않는다.
  to_regclass('vault.decrypted_secrets') is not null and exists(
    select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='vault' and p.proname='create_secret' and p.pronargs-p.pronargdefaults<=2
      and p.proargtypes[0]='text'::regtype and p.proargtypes[1]='text'::regtype
  ) as vault_support,
  -- 사용할 수 있는 기능과 이미 켜진 기능을 구분한다.
  exists(select 1 from pg_available_extensions where name='pg_cron') as cron_available,
  exists(select 1 from pg_extension where extname='pg_cron') as cron_enabled;
