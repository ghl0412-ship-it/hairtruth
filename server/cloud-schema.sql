-- 서울 프로젝트의 초대 전용 실험. 기존 PC용 ht_sandbox와 계정·검수 권한을 공유하지 않는다.
create schema ht_cloud;
revoke all on schema ht_cloud from public, anon, authenticated;
grant usage on schema ht_cloud to service_role;

-- 한 초대에 계정 하나, 로그인 한 곳, 가상 영수증 한 장만 허용한다.
-- 사진, 의료기관, 이름, 연락처, 비밀번호 원문과 초대 코드 원문은 받지 않는다.
create table ht_cloud.passes (
  invitation text primary key check (invitation ~ '^[a-f0-9]{64}$'),
  account uuid unique not null default gen_random_uuid(),
  expires timestamptz not null default (now()+interval '30 minutes'),
  joined timestamptz,
  salt text check (salt ~ '^[a-f0-9]{32}$'),
  verifier text check (verifier ~ '^[a-f0-9]{64}$'),
  session_hash text unique check (session_hash ~ '^[a-f0-9]{64}$'),
  session_until timestamptz,
  attempts int not null default 0,
  window_start timestamptz not null default now(),
  receipt uuid,
  received timestamptz,
  consent text check(consent='demo-10000-v1'),
  check ((joined is null)=(salt is null) and (joined is null)=(verifier is null)),
  check ((session_hash is null)=(session_until is null) and (joined is not null or session_hash is null)),
  check ((receipt is null)=(received is null) and (receipt is null)=(consent is null) and (joined is not null or receipt is null))
);
create index passes_expiry on ht_cloud.passes(expires);
alter table ht_cloud.passes enable row level security;
revoke all on ht_cloud.passes from public,anon,authenticated,service_role;
grant select,update,delete on ht_cloud.passes to service_role;
create policy server_only on ht_cloud.passes to service_role using(true) with check(true);

-- 관리자 SQL 화면에서만 발급한다. 외부 API와 시험 화면에는 발급 기능이 없다.
create function ht_cloud.invite() returns text language plpgsql security invoker set search_path='' as $$
declare
  code text := replace(gen_random_uuid()::text || gen_random_uuid()::text,'-','');
begin
  insert into ht_cloud.passes(invitation) values(encode(sha256(convert_to(code,'UTF8')),'hex'));
  return code;
end $$;
revoke all on function ht_cloud.invite() from public,anon,authenticated,service_role;

-- 공개 스키마에 있는 유일한 진입점도 서버 권한으로만 호출한다.
-- 계정 번호를 인자로 받지 않고 초대 코드 또는 세션 확인값으로만 본인 행을 잠근다.
create function public.ht_cloud_call(op text, args jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
  m ht_cloud.passes%rowtype;
  purpose text:=args->>'purpose';
  refuse constant jsonb:='{"error":"denied"}';
begin
  if op in ('prepare','signup','login') and purpose in ('signup','login') then
    select * into m from ht_cloud.passes where invitation=args->>'invitation' for update;
  else
    select * into m from ht_cloud.passes where session_hash=args->>'session'
      and session_until>clock_timestamp() for update;
  end if;
  if not found or m.expires<=clock_timestamp() then return refuse; end if;
  if op='prepare' then
    -- 인증 연산 전에 서버 여러 대가 공통으로 쓰는 시도 횟수를 확인한다.
    if m.window_start<=now()-interval '10 minutes' then
      m.window_start:=now(); m.attempts:=0;
    end if;
    if m.attempts>=10 then return '{"error":"slow"}'; end if;
    update ht_cloud.passes set attempts=m.attempts+1,window_start=m.window_start
      where invitation=m.invitation;
    if purpose='signup' and m.joined is not null then return '{"error":"exists"}'; end if;
    if purpose in ('login','withdraw') and m.joined is null then return refuse; end if;
    return jsonb_build_object('salt',m.salt);
  end if;
  if op in ('signup','login','withdraw') then
    if op is distinct from purpose or m.attempts<1 or args->>'verifier' is null then return refuse; end if;
    if op='signup' then
      if m.joined is not null then return '{"error":"exists"}'; end if;
      if (args->'agreed') is distinct from 'true'::jsonb then return refuse; end if;
      m.joined:=now(); m.expires:=now()+interval '24 hours';
      m.salt:=args->>'salt'; m.verifier:=args->>'verifier';
    elsif m.verifier is distinct from (args->>'verifier') then return refuse;
    end if;
    if op='withdraw' then
      delete from ht_cloud.passes where invitation=m.invitation;
      return '{"ok":true}';
    end if;
    if args->>'next' is null then return refuse; end if;
    update ht_cloud.passes set joined=m.joined,expires=m.expires,salt=m.salt,verifier=m.verifier,
      session_hash=args->>'next',session_until=least(now()+interval '1 hour',m.expires)
      where invitation=m.invitation;
  elsif op='logout' then
    update ht_cloud.passes set session_hash=null,session_until=null where invitation=m.invitation;
    return '{"ok":true}';
  elsif op='submit' then
    if args->>'sample' is distinct from 'demo-10000-v1' or args->'consent' is distinct from 'true'::jsonb then return refuse; end if;
    if m.receipt is not null then return '{"error":"duplicate"}'; end if;
    update ht_cloud.passes set receipt=gen_random_uuid(),received=now(),consent='demo-10000-v1'
      where invitation=m.invitation returning * into m;
  elsif op='remove' then
    if m.receipt is null or m.receipt::text is distinct from (args->>'id') then return refuse; end if;
    update ht_cloud.passes set receipt=null,received=null,consent=null where invitation=m.invitation returning * into m;
  elsif op is distinct from 'status' then return refuse;
  end if;
  -- 화면에 필요한 가상 계정 번호, 만료 시각, 접수 상태만 보낸다.
  return jsonb_build_object('account','HT-'||upper(left(m.account::text,8)),
    'expires',floor(extract(epoch from m.expires)*1000),
    'receipt',case when m.receipt is null then null else jsonb_build_object('id',m.receipt,
      'created',floor(extract(epoch from m.received)*1000)) end);
end $$;
revoke all on function public.ht_cloud_call(text,jsonb) from public,anon,authenticated;
grant execute on function public.ht_cloud_call(text,jsonb) to service_role;

-- DB가 중지된 동안에는 작업을 실행할 수 없으므로 조회 시에도 항상 만료를 검사한다.
-- 기존 시험판의 예약 작업과 분리하고, 외부로 연결하거나 휴면 방지 요청을 보내지 않는다.
create function ht_cloud.expire() returns void language sql security invoker set search_path='' as $$
  delete from ht_cloud.passes where expires<=now();
  update ht_cloud.passes set session_hash=null,session_until=null where session_until<=now();
$$;
revoke all on function ht_cloud.expire() from public,anon,authenticated,service_role;
do $schedule$
begin
  if exists(select 1 from pg_extension where extname='pg_cron') then
    perform cron.schedule('ht_invite_expiry_v1','*/5 * * * *','select ht_cloud.expire();');
  end if;
end $schedule$;
