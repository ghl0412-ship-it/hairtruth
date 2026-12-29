-- care-schema.sql 다음에 한 번만 적용한다. 시험 그룹의 수명과 개별 사진의 만료 시각은 별개다.
alter table ht_care.receipts
  alter column fingerprint drop not null,
  alter column width drop not null, alter column height drop not null,
  add column policy_version smallint not null default 2;
alter table ht_care.members add column policy_version smallint not null default 2;
-- 검사 시작 시 지정한 계정만 일회용 자격을 사용할 수 있다. 인증 원문은 저장하지 않는다.
alter table ht_care.runs
  add column reviewer_handle text check(reviewer_handle ~ '^[0-9a-f]{64}$'),
  add column proof_until timestamptz not null default now()+interval '10 minutes';
alter table ht_care.members add column review_seen timestamptz;
create function ht_care.photo_lifetime() returns trigger
language plpgsql set search_path='' as $$
begin
  if tg_op='INSERT' then
    new.created:=clock_timestamp();
    new.expires:=least(new.expires,new.created+interval '24 hours');
    -- 다른 시험 묶음끼리 같은 이미지의 지문을 비교할 수 없도록 구분한다.
    new.fingerprint:=encode(sha256(convert_to(
      (select scope from ht_care.members where id=new.owner)||':'||new.fingerprint,'UTF8')),'hex');
  elsif old.sealed is null and new.sealed is not null then
    raise exception 'photo already closed';
  else
    new.expires:=least(old.expires,new.expires);
  end if;
  if new.sealed is null then
    new.width:=null;
    new.height:=null;
    new.ticket_hash:=null;
    new.ticket_session:=null;
    -- 승인 건의 중복 방지값만 후기 철회 시점까지 남긴다. 만료·반려 건은 바로 재접수할 수 있다.
    if new.state<>'approved' then new.fingerprint:=null;end if;
  end if;
  return new;
end $$;
revoke all on function ht_care.photo_lifetime() from public,anon,authenticated,service_role;
create trigger receipt_lifetime before insert or update on ht_care.receipts
  for each row execute function ht_care.photo_lifetime();
alter table ht_care.receipts add constraint care_photo_limit check (
  expires<=created+interval '24 hours' and
  (sealed is null or (width is not null and height is not null and fingerprint is not null))
);

-- 시험 자료 전용 감사 이력이다. 회원·접수 삭제로 검수 이력을 조작할 수 없게 분리하고,
-- 시험 그룹을 정리할 때만 함께 지운다. 사진·계정명·전화번호·인증값을 기록하지 않는다.
create table ht_care.audit (
  scope text not null references ht_care.runs on delete cascade,
  happened timestamptz not null default clock_timestamp(),
  actor uuid not null, target uuid, event text not null check(event in
    ('grant','revoke','queue','inspect','approved','rejected','denied','enroll','unenroll','verify_failed','locked')),
  channel text not null default 'sandbox' check(channel in ('sandbox','local'))
);
create index care_actor_history on ht_care.audit(scope,actor,happened);
alter table ht_care.audit enable row level security;
revoke all on ht_care.audit from public,anon,authenticated,service_role;
create policy internal_audit on ht_care.audit for all to public using(false) with check(false);

-- 관리자 인증 앱의 비밀값은 회원 자격 증명과 분리한다. 계정 삭제 시 함께 파기한다.
create table ht_care.factors (
  member uuid primary key references ht_care.members on delete cascade,
  sealed bytea not null, last_step bigint not null default -1,
  failures smallint not null default 0 check(failures between 0 and 5), blocked_until timestamptz
);
alter table ht_care.factors enable row level security;
revoke all on ht_care.factors from public,anon,authenticated,service_role;
create policy internal_factor on ht_care.factors for all to public using(false) with check(false);
create function ht_care.remove_factor() returns trigger language plpgsql set search_path='' as $$
begin
  insert into ht_care.audit(scope,actor,event)
    select m.scope,m.id,'unenroll' from ht_care.members m join ht_care.runs g on g.scope=m.scope
    where m.id=old.member;
  update ht_care.members set review_seen=null,review_until=null where id=old.member;
  return old;
end $$;
revoke all on function ht_care.remove_factor() from public,anon,authenticated,service_role;
create trigger factor_removed after delete on ht_care.factors for each row execute function ht_care.remove_factor();

-- RFC 6238 / 4226 표준의 30초 단위 6자리 인증번호. 키와 시간은 서버가 결정한다.
create function ht_care.otp(secret bytea,step bigint) returns text
language plpgsql strict set search_path='' as $$
declare
  mac bytea:=extensions.hmac(int8send(step),secret,'sha1');
  pos int:=get_byte(mac,19)&15;
  n int;
begin
  n:=((get_byte(mac,pos)&127)<<24)+(get_byte(mac,pos+1)<<16)+(get_byte(mac,pos+2)<<8)+get_byte(mac,pos+3);
  return lpad((n%1000000)::text,6,'0');
end $$;
revoke all on function ht_care.otp(bytea,bigint) from public,anon,authenticated,service_role;

create function ht_care.second_factor(op text,args jsonb,lab ht_care.runs,actor ht_care.members)
returns jsonb language plpgsql set search_path='' as $$
declare
  now_at timestamptz:=clock_timestamp();
  tick bigint:=floor(extract(epoch from now_at)/30);
  accepted bigint;
  factor ht_care.factors%rowtype;
  secret bytea;
  failed int;
  forbidden constant jsonb:='{"error":"forbidden"}';
begin
  if lab.until_at<=now_at or actor.session_until<=now_at then return forbidden;end if;
  if lab.win<=now_at-interval '1 minute' then lab.win:=now_at;lab.requests:=0;end if;
  -- 운영용 호출은 이미 접속지별 한도를 확인했다. 기존 시험판의 그룹 한도는 그대로 유지한다.
  if lab.requests>=150 and nullif(current_setting('ht.source',true),'') is null then return '{"error":"slow"}';end if;
  update ht_care.runs set requests=lab.requests+1,win=lab.win where scope=lab.scope;
  select * into factor from ht_care.factors where member=actor.id for update;
  if op='claim' then
    -- 일회용 등록 코드는 인증 앱을 연결할 때만 사용한다. 사진 열람 권한을 주지 않는다.
    if factor.member is not null or lab.reviewer_handle is distinct from actor.handle or
       lab.reviewer_proof is null or lab.proof_until<=now_at or lab.reviewer_proof is distinct from (args->>'proof')
       then return forbidden;end if;
    secret:=extensions.gen_random_bytes(20);
    insert into ht_care.factors(member,sealed) values(actor.id,ht_care.seal(secret));
    update ht_care.runs set reviewer_proof=null,reviewer_handle=null where scope=lab.scope;
    insert into ht_care.audit(scope,actor,event) values(lab.scope,actor.id,'enroll');
    return jsonb_build_object('setup',encode(secret,'hex'));
  end if;
  if op<>'verify' or factor.member is null or coalesce(args->>'otp','')!~'^[0-9]{6}$'
    or coalesce(args->>'next','')!~'^[0-9a-f]{64}$' then return forbidden;end if;
  if factor.blocked_until>now_at then return '{"error":"slow"}';end if;
  secret:=ht_care.open_photo(factor.sealed);
  -- 전후 한 구간의 기기 시차만 허용한다. 성공 시 카운터를 소모해 재로그인 후에도 재사용 불가.
  select max(s) into accepted from generate_series(tick-1,tick+1) s
    where ht_care.otp(secret,s)=args->>'otp';
  if accepted is null or accepted<=factor.last_step then
    failed:=case when factor.blocked_until is not null then 1 else factor.failures+1 end;
    update ht_care.factors set failures=failed,
      blocked_until=case when failed>=5 then now_at+interval '10 minutes' end where member=actor.id;
    insert into ht_care.audit(scope,actor,event)
      values(lab.scope,actor.id,case when failed>=5 then 'locked' else 'verify_failed' end);
    if failed>=5 then return '{"error":"slow"}';end if;
    return forbidden;
  end if;
  update ht_care.factors set last_step=accepted,failures=0,blocked_until=null where member=actor.id;
  -- 권한이 높아지는 순간 기존 로그인 토큰은 무효화한다.
  update ht_care.members set session_hash=args->>'next',review_seen=now_at,
    review_until=least(actor.session_until,now_at+interval '10 minutes') where id=actor.id;
  return '{"ok":true}';
end $$;
revoke all on function ht_care.second_factor(text,jsonb,ht_care.runs,ht_care.members) from public,anon,authenticated,service_role;
create function ht_care.review_event() returns trigger language plpgsql set search_path='' as $$
begin
  if tg_op='DELETE' then
    if exists(select 1 from ht_care.factors where member=old.id) and exists(select 1 from ht_care.runs where scope=old.scope) then
      insert into ht_care.audit(scope,actor,event) values(old.scope,old.id,'unenroll');
    end if;
    if old.review_until is not null and exists(select 1 from ht_care.runs where scope=old.scope) then
      insert into ht_care.audit(scope,actor,event) values(old.scope,old.id,'revoke');
    end if;
    return old;
  end if;
  if new.review_until is distinct from old.review_until then
    insert into ht_care.audit(scope,actor,event)
      values(new.scope,new.id,case when new.review_until is null then 'revoke' else 'grant' end);
    -- 권한 회수 전 열어 둔 검수표는 같은 계정에 권한을 다시 줘도 쓸 수 없다.
    update ht_care.receipts set ticket_hash=null,ticket_session=null
      where inspected_by=new.id and ticket_hash is not null;
  end if;
  return new;
end $$;
revoke all on function ht_care.review_event() from public,anon,authenticated,service_role;
-- 탈퇴로 인증 정보가 연쇄 삭제되기 전에 해제 사실만 기록한다.
create or replace trigger review_event before update of review_until or delete on ht_care.members
  for each row execute function ht_care.review_event();

-- 공개 호출 경로 하나만 남기고 관리 기능과 테이블을 직접 호출할 권한을 회수한다.
alter function public.ht_care_call(text,jsonb) set schema ht_care;
alter function ht_care.ht_care_call(text,jsonb) rename to core_v1;
revoke all on function ht_care.core_v1(text,jsonb),ht_care.open_photo(bytea),ht_care.seal(bytea) from service_role;
revoke all on ht_care.members,ht_care.receipts,ht_care.runs from service_role;
revoke update(requests,win,reviewer_proof) on ht_care.runs from service_role;

create function ht_care.dispatch(op text,args jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  result jsonb;
  grp text:=args->>'scope';
  actor_id uuid;
  actor ht_care.members%rowtype;
  lab ht_care.runs%rowtype;
  rid uuid;
  deadline timestamptz;
  now_at timestamptz;
  missing constant jsonb:='{"error":"missing"}';
begin
  -- 도착 순서대로 같은 그룹 안에서 계정·만료·권한 상태를 일관되게 처리한다.
  select * into lab from ht_care.runs where scope=grp and until_at>clock_timestamp() for update;
  if not found then return '{"error":"denied"}';end if;
  if op in ('queue','inspect','decide','claim','verify','status','lock') then
    select * into actor from ht_care.members
      where scope=grp and session_hash=args->>'session' and session_until>clock_timestamp() for update;
    if not found then return '{"error":"denied"}';end if;
    actor_id:=actor.id;
    if op in ('claim','verify') then return ht_care.second_factor(op,args,lab,actor);end if;
    if op='lock' or (actor.review_until is not null and (not exists(select 1 from ht_care.factors where member=actor.id and last_step>=0)
        or coalesce(actor.review_seen,actor.review_until-interval '10 minutes')<=clock_timestamp()-interval '5 minutes')) then
      update ht_care.members set review_until=null,review_seen=null where id=actor.id;
      if op='lock' then return '{"ok":true}';end if;
    end if;
  end if;
  if op in ('inspect','photo','decide') then rid:=(args->>'id')::uuid;end if;
  -- 정리 작업을 기다리지 않고, 보관 기한이 지난 사진은 같은 사람이 바로 다시 접수할 수 있다.
  if op='upload' then
    update ht_care.receipts r set sealed=null,state='expired' from ht_care.members m
      where m.id=r.owner and m.scope=grp and m.session_hash=args->>'session'
      and m.session_until>clock_timestamp() and r.sealed is not null and r.expires<=clock_timestamp();
  end if;
  begin
    result:=ht_care.core_v1(op,args);
  exception when unique_violation then
    return '{"error":"conflict"}';
  end;
  now_at:=clock_timestamp();
  if actor_id is not null and op in ('queue','inspect','decide') then
    insert into ht_care.audit(scope,actor,target,event)
      values(grp,actor_id,case when not result?'error' then rid end,
      case when result?'error' then 'denied' when op='decide' then args->>'state' else op end);
  end if;
  if result?'error' then return result;end if;
  if op='status' then
    result:=result||jsonb_build_object(
      'canEnroll',coalesce(lab.reviewer_handle=actor.handle and lab.proof_until>now_at and lab.reviewer_proof is not null,false),
      'canVerify',exists(select 1 from ht_care.factors where member=actor.id));
  end if;
  if op in ('queue','inspect','decide') then
    update ht_care.members set review_seen=now_at where id=actor_id;
  end if;
  if op in ('queue','inspect') or (op='status' and result->>'reviewer'='true') then
    select least(review_until,coalesce(review_seen+interval '5 minutes',review_until-interval '5 minutes'))
      into deadline from ht_care.members where id=actor_id;
    result:=result||jsonb_build_object('reviewUntil',floor(extract(epoch from deadline)*1000));
  end if;
  if op='queue' then
    -- 24시간이 거의 끝나는 항목부터 검수한다.
    select jsonb_build_object('items',coalesce(jsonb_agg(item||jsonb_build_object('expires',floor(extract(epoch from t.expires)*1000))
      order by t.expires,t.created),'[]'),'reviewUntil',floor(extract(epoch from deadline)*1000)) into result
      from jsonb_array_elements(result->'items') item
      join ht_care.receipts t on t.id=(item->>'id')::uuid
      where t.expires>now_at and t.sealed is not null;
  end if;
  if op in ('photo','inspect') then
    select expires into deadline from ht_care.receipts where id=rid and sealed is not null;
    if deadline is null or deadline<=clock_timestamp() then return missing;end if;
    result:=result||jsonb_build_object('expires',floor(extract(epoch from deadline)*1000));
  end if;
  if op in ('photo','inspect','status','queue') then
    result:=result||jsonb_build_object('serverTime',floor(extract(epoch from now_at)*1000));
  end if;
  return result;
end $$;
revoke all on function ht_care.dispatch(text,jsonb) from public,anon,authenticated;
grant execute on function ht_care.dispatch(text,jsonb) to service_role;
create function public.ht_care_call(op text,args jsonb) returns jsonb
language sql security invoker set search_path='' as $$select ht_care.dispatch(op,args)$$;
revoke all on function public.ht_care_call(text,jsonb) from public,anon,authenticated;
grant execute on function public.ht_care_call(text,jsonb) to service_role;

-- 만료 시각부터 모든 읽기는 거부한다. 크론이 늦게 실행되어도 그 사이에 사진을 조회할 수 없다.
create or replace function ht_care.purge() returns void language sql security invoker set search_path='' as $$
  delete from ht_care.runs where until_at<=now();
  update ht_care.runs set reviewer_proof=null where reviewer_proof is not null and proof_until<=now();
  update ht_care.members set session_hash=null,session_until=null,review_until=null,review_seen=null where session_until<=now();
  update ht_care.members set review_until=null,review_seen=null where review_until is not null and
    (review_until<=now() or coalesce(review_seen,review_until-interval '10 minutes')<=now()-interval '5 minutes');
  update ht_care.receipts set sealed=null,state='expired',ticket_hash=null,ticket_session=null
    where sealed is not null and expires<=now();
  update ht_care.receipts set ticket_hash=null,ticket_session=null
    where ticket_hash is not null and inspected_at<=now()-interval '3 minutes';
$$;
