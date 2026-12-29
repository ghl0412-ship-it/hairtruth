-- PC의 일회용 PostgreSQL에서 운영 절차만 연습한다. 서울 가상 자료에 장기 보관 정책을 적용하지 않는다.
-- 외부 운영 서버는 실제 접속지를 신뢰할 수 있는 경로로 수집하고 별도 보관소에 기록하기 전까지 차단한다.
do $$begin
  if current_user<>'htdemo' or inet_client_addr() is not null then raise exception 'local rehearsal only';end if;
end$$;
-- 공통 검수 이력 정의. 운영용 조립기는 별도 설치 조건과 접속지 기록 절차를 먼저 확인한다.
create schema ht_care_ops;
revoke all on schema ht_care_ops from public,anon,authenticated,service_role;
create table ht_care_ops.history (
  happened timestamptz not null,
  actor uuid not null,
  subject uuid,
  action text not null check(action in ('enroll','unenroll','grant','revoke','queue','inspect',
    'approved','rejected','denied','locked','verify_failed','nominate','cancel')),
  source text not null default 'local-pc' check(source='local-pc'),
  discard_after timestamptz not null
);
-- 그룹이나 회원이 삭제되어도 기록은 별도로 유지한다. 생년월일·아이디·사진·가격·인증값은 담지 않는다.
create index history_retention on ht_care_ops.history(discard_after);
alter table ht_care_ops.history enable row level security;
revoke all on ht_care_ops.history from public,anon,authenticated,service_role;
create policy history_private on ht_care_ops.history for all to public using(false) with check(false);

create function ht_care_ops.protect() returns trigger language plpgsql set search_path='' as $$
begin
  if tg_op='INSERT' then
    new.discard_after:=new.happened + case when new.action in
      ('nominate','cancel','enroll','unenroll','grant','revoke') then interval '3 years' else interval '2 years' end;
    return new;
  end if;
  if tg_op='DELETE' and old.discard_after<=clock_timestamp() then return old;end if;
  raise exception 'protected access history' using errcode='42501';
end $$;
create trigger protect_history before insert or update or delete on ht_care_ops.history
  for each row execute function ht_care_ops.protect();
create trigger protect_truncate before truncate on ht_care_ops.history
  for each statement execute function ht_care_ops.protect();

create function ht_care_ops.prune() returns void language sql security invoker set search_path='' as $$
  delete from ht_care_ops.history where discard_after<=clock_timestamp();
$$;

-- 검수 목록에 포함된 각 회원을 남긴다. 한 회원의 여러 영수증을 중복 기록하지 않는다.
create function ht_care_ops.capture() returns trigger language plpgsql set search_path='' as $$
declare affected uuid;
begin
  if new.channel<>'local' then raise exception 'unexpected audit source';end if;
  if new.event='queue' then
    insert into ht_care_ops.history(happened,actor,subject,action)
      select distinct new.happened,new.actor,m.id,new.event
      from ht_care.members m join ht_care.receipts r on r.owner=m.id
      where m.scope=new.scope and m.id<>new.actor and r.state='pending' and r.expires>new.happened;
    if found then return null;end if;
  elsif new.target is not null then
    select owner into strict affected from ht_care.receipts where id=new.target;
  end if;
  insert into ht_care_ops.history(happened,actor,subject,action) values(new.happened,new.actor,affected,new.event);
  return null;
end $$;
create trigger record_access after insert on ht_care.audit for each row execute function ht_care_ops.capture();

create function ht_care_ops.record_nomination() returns trigger language plpgsql set search_path='' as $$
begin
  if new.reviewer_proof is not null and new.reviewer_proof is distinct from old.reviewer_proof then
    insert into ht_care_ops.history(happened,actor,action)
      select clock_timestamp(),id,'nominate' from ht_care.members where scope=new.scope and handle=new.reviewer_handle;
  elsif old.reviewer_proof is not null and new.reviewer_proof is null then
    insert into ht_care_ops.history(happened,actor,action)
      select clock_timestamp(),m.id,'cancel' from ht_care.members m where scope=old.scope and handle=old.reviewer_handle
      and not exists(select 1 from ht_care.factors f where f.member=m.id);
  end if;
  return null;
end $$;
create trigger record_nomination after update of reviewer_proof on ht_care.runs
  for each row execute function ht_care_ops.record_nomination();
revoke all on all functions in schema ht_care_ops from public,anon,authenticated,service_role;
