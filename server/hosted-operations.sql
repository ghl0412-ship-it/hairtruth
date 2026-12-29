-- 이 파일은 준비 도구가 새 운영 후보 DB의 전체 설치본 끝에 붙인다.
-- 이전 호출 경로를 닫고 접속지와 요청 한도를 확인하는 단일 경로만 사용한다.
revoke execute on function public.ht_care_call(text,jsonb),ht_care.member_call(text,jsonb) from public,anon,authenticated,service_role;
alter table ht_care_ops.history drop constraint history_source_check;
alter table ht_care_ops.history alter column source set default
  coalesce(nullif(current_setting('ht.source',true),''),'maintenance');
alter table ht_care.audit drop constraint audit_channel_check;
alter table ht_care.audit alter column channel set default 'hosted';
alter table ht_care.audit add constraint hosted_channel check(channel='hosted');
alter table ht_care.members alter column policy_version set default 3;
-- 만 14~18세는 법정대리인의 동의를 받았다는 본인 답변만 남긴다. 가족 정보나 생년월일은 받지 않는다.
alter table ht_care.members drop constraint members_notices_check,
  add constraint members_notices_check check(notices='member-2'),
  add column guardian_declared boolean not null default false,
  add column age_confirmed_at timestamptz not null default clock_timestamp();
alter table ht_care.receipts alter column policy_version set default 3;

-- 관제용 통계와 접근 횟수는 원문 영수증·계정 정보와 별도로 관리한다.
create table ht_care_ops.pulse(
  singleton boolean primary key default true check(singleton), refreshed timestamptz not null default now());
insert into ht_care_ops.pulse default values;
create table ht_care_ops.budget(
  addr inet primary key, first_at timestamptz not null, calls int not null, attempts int not null);
alter table ht_care_ops.pulse enable row level security;
alter table ht_care_ops.budget enable row level security;
revoke all on ht_care_ops.budget,ht_care_ops.pulse from public,anon,authenticated,service_role;
create function ht_care_ops.serve(op text,args jsonb,source text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  host_addr inet;
  current_timepoint timestamptz:=clock_timestamp();
  n ht_care_ops.budget%rowtype;
  result jsonb;
  -- 외부 인증도 같은 접속지 한도를 쓴다. 연결은 비밀번호 확인 때 이미 한 번 센다.
  login_attempt int:=case when op='prepare' or (op='socialStart' and args->>'purpose'='login') then 1 else 0 end;
begin
  if source is null or source like '%/%' then return '{"error":"forbidden"}';end if;
  -- 필드가 없거나 참·거짓 대신 문자열이 오면 통과시키지 않는다. 이전 화면의 가입 요청도 거절한다.
  if op='signup' and (args->>'notice' is distinct from 'member-2' or
    not (args @> '{"ageBand":"adult","guardianDeclared":false}'::jsonb or
         args @> '{"ageBand":"teen","guardianDeclared":true}'::jsonb))
    then return '{"error":"forbidden"}';end if;
  begin
    host_addr:=source::inet;
  exception when invalid_text_representation then return '{"error":"forbidden"}';end;
  perform set_config('ht.source',host(host_addr),true);
  insert into ht_care_ops.budget as b(addr,first_at,calls,attempts)
    values(host_addr,current_timepoint,1,login_attempt)
    on conflict(addr) do update set
      calls=case when b.first_at<=current_timepoint-interval '1 minute' then 1 else b.calls+1 end,
      attempts=case when b.first_at<=current_timepoint-interval '1 minute' then login_attempt else b.attempts+login_attempt end,
      first_at=case when b.first_at<=current_timepoint-interval '1 minute' then current_timepoint else b.first_at end
    returning * into n;
  if n.calls>100 or (login_attempt=1 and n.attempts>12) then return '{"error":"slow"}';end if;
  -- 서버가 검증한 로그인 전용 요청만 아래 함수로 전달한다. 일반 회원 호출은 그대로 유지한다.
  if op in ('socialList','socialStart','socialTake','socialComplete','socialUnlink') then
    return ht_care_ops.social(op,args);
  end if;
  -- 동의한 공개 범위를 먼저 확인하고, 회원에게 보여 줄 결과만 돌려준다.
  result:=ht_care_ops.with_display(op,args);
  -- 회원 등록과 답변 저장은 함께 끝나야 한다. 한쪽이 실패하면 이번 가입을 되돌린다.
  if op='signup' and result->'ok'='true'::jsonb then
    update ht_care.members set guardian_declared=(args->'guardianDeclared')::boolean
      where scope=args->>'scope' and handle=args->>'handle' and session_hash=args->>'next';
    if not found then raise exception 'missing membership';end if;
  end if;
  return result;
end $$;
create function public.ht_member_request(op text,args jsonb,source text) returns jsonb
language sql security invoker set search_path='' as $$select ht_care_ops.serve(op,args,source)$$;
-- 상태 조회는 서버만 실행한다. 개인이나 병원을 식별할 수 없는 개수만 돌려준다.
create function ht_care_ops.summary() returns jsonb language sql security definer set search_path='' as $$
  select jsonb_build_object(
    'expiredPhotos',count(*) filter(where expires<=now() and sealed is not null),
    'pending',count(*) filter(where state='pending' and expires>now()),
    -- 정확히 두 시간이 남은 요청도 지금 확인할 수 있도록 경계값을 포함한다.
    'urgent',count(*) filter(where state='pending' and expires>now() and expires<=now()+interval '2 hours'),
    'failedChecks',(select count(*) from ht_care.audit where event in ('denied','locked','verify_failed')
      and happened>=now()-interval '10 minutes'),
    -- 5분 1초도 지연이다. 분 단위로 올리고 미래 시각이나 잘못된 기록은 정상으로 표시하지 않는다.
    'cleanupMinutes',(select case when isfinite(refreshed) and refreshed<=clock_timestamp()
      then greatest(0,ceil(extract(epoch from now()-refreshed)/60)) end from ht_care_ops.pulse))
    from ht_care.receipts;
$$;
create function public.ht_health() returns jsonb language sql security invoker set search_path='' as $$
  select ht_care_ops.summary()
$$;
create function ht_care_ops.cleanup() returns void language plpgsql security invoker set search_path='' as $$
begin
  perform ht_care.purge();
  perform ht_care.prune_service_audit();
  perform ht_care_ops.prune();
  delete from ht_care_ops.budget where first_at<=now()-interval '10 minutes';
  -- 중간에 외부 인증 창을 닫아도 만료된 요청은 다음 정리 때 없앤다.
  delete from ht_care_ops.social_pending where expires<=clock_timestamp();
  update ht_care_ops.pulse set refreshed=clock_timestamp();
end $$;
revoke all on all functions in schema ht_care_ops from public,anon,authenticated,service_role;
revoke all on function public.ht_health(),public.ht_member_request(text,jsonb,text) from public,anon,authenticated,service_role;
grant usage on schema ht_care_ops to service_role;
grant execute on function ht_care_ops.serve(text,jsonb,text),public.ht_member_request(text,jsonb,text),
  ht_care_ops.summary(),public.ht_health() to service_role;

-- 새 전용 프로젝트의 소유자만 초기 설정한다. 설치 시에는 접수 가능한 그룹이 없다.
-- 계정 연결값은 서버 비밀 저장소에서 따로 만든 64자리 난수의 SHA-256 확인값만 입력한다.
create function ht_care_ops.initialize(scope_hash text) returns void language plpgsql security invoker set search_path='' as $$
begin
  lock table ht_care.runs in exclusive mode;
  if exists(select 1 from ht_care.runs) or scope_hash!~'^[a-f0-9]{64}$' then raise exception 'setup already done or invalid';end if;
  insert into ht_care.runs(scope,service,until_at) values(scope_hash,true,'infinity');
end $$;
revoke all on function ht_care_ops.initialize(text) from public,anon,authenticated,service_role;
do $$begin
  if exists(select 1 from pg_extension where extname='pg_cron') then
    perform cron.schedule('ht_care_purge_v1','* * * * *','select ht_care_ops.cleanup();');
    -- 등록 요청 후에도 이름·간격·실행 내용·활성 상태가 맞는지 다시 읽는다. 틀리면 설치 전체를 되돌린다.
    if (select count(*) from cron.job where jobname='ht_care_purge_v1' and active
        and schedule='* * * * *' and command='select ht_care_ops.cleanup();'
        and database=current_database() and username=current_user)<>1
      then raise exception 'cleanup job not active';end if;
  end if;
end $$;
