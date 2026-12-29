-- 임시 DB 전용 복구 연습. 기존 회원이 한 명이라도 있는 저장소에는 설치하지 않는다.
begin;
do $guard$
begin
  if current_user<>'htdemo' or inet_client_addr() is not null or
     current_setting('hairtruth.temporary_rehearsal',true) is distinct from 'yes' or
     exists(select 1 from ht_care.runs) then raise exception 'empty isolated rehearsal only';end if;
end $guard$;
create schema ht_dr;
revoke all on schema ht_dr from public,anon,authenticated,service_role;

-- 한 그룹만 사용한다. 사진, 진료비, 이용자 이름 대신 삭제 유형·임의 번호와 순서만 남긴다.
create table ht_dr.journal(
  seq bigint generated always as identity primary key,
  kind text not null check(kind in ('withdraw','remove','hide')),
  target uuid not null
);
create function ht_dr.mark_removed() returns trigger language plpgsql set search_path='' as $$
begin
  if tg_table_name='members' then
    insert into ht_dr.journal(kind,target) values('withdraw',old.id);
  elsif tg_op='DELETE' then
    insert into ht_dr.journal(kind,target) values('remove',old.id);
  elsif old.state='approved' and new.state<>'approved' then
    insert into ht_dr.journal(kind,target) values('hide',old.id);
  end if;
  return null;
end $$;
create trigger remember_member after delete on ht_care.members
  for each row execute function ht_dr.mark_removed();
create trigger remember_receipt after delete or update of state on ht_care.receipts
  for each row execute function ht_dr.mark_removed();

-- 승인되고 가격 표시에 동의한 건만 담는다. 사진, 비밀번호, 복구코드, 세션, 인증 앱, 원본 비교값은 제외한다.
create function ht_dr.snapshot() returns jsonb language sql set search_path='' as $$
  select jsonb_build_object('scope',g.scope,
    'members',(select coalesce(jsonb_agg(jsonb_build_object(
       'id',m.id,'handle',m.handle,'created',m.created,'version',m.policy_version)),'[]')
       from ht_care.members m where m.scope=g.scope),
    'reviews',(select coalesce(jsonb_agg(jsonb_build_object(
       'id',r.id,'owner',r.owner,'choice',r.choice,'shared',r.shared_at,'approved',r.decided_at,
       'clinic',p.clinic,'consent',p.consented_at,'costs',p.costs,'total',p.total,'month',p.paid_month,
       -- 타입이 없는 구형 자료에는 원래 없던 항목을 덧붙이지 않는다.
       'version',r.policy_version)||ht_care.visit_field(p.visit_type)),'[]')
       from ht_care.receipts r join ht_care.members m on m.id=r.owner
       join ht_care.receipt_prices p on p.receipt_id=r.id
       where m.scope=g.scope and r.state='approved' and r.sealed is null and r.shared_at is not null
         and r.decided_at is not null and p.consented_at is not null and p.costs is not null))
    from ht_care.runs g where g.service and g.until_at>clock_timestamp()
      and (select count(*) from ht_care.runs)=1;
$$;

-- 자료가 전혀 없는 새 DB에서만 실행한다. 오류가 나면 회원과 후기 모두 보이지 않게 한 번에 되돌린다.
create function ht_dr.rebuild(snapshot jsonb,ledger jsonb,expected int) returns void
language plpgsql set search_path='' as $$
declare
  group_id text:=snapshot->>'scope';
  item jsonb;
begin
  if current_user<>'htdemo' or inet_client_addr() is not null or exists(select 1 from ht_care.runs) then
    raise exception 'empty isolated rehearsal only';end if;
  -- 원본 쪽에서 확인한 변경 건수·순서·그룹이 다르면 복구를 중단한다.
  if group_id is null or ledger->>'scope' is distinct from group_id or expected is null or expected<0 or
     jsonb_typeof(ledger->'events') is distinct from 'array' or
     jsonb_array_length(ledger->'events') is distinct from expected or
     exists(select 1 from jsonb_array_elements(ledger->'events') with ordinality as j(e,n)
       where (e->>'seq')::bigint is distinct from n or coalesce(e->>'kind','') not in ('withdraw','remove','hide')
         or (e->>'target')::uuid is null) then raise exception 'incomplete journal';end if;
  -- 이전 접근 코드와 검수자 자격을 이어받지 않는다. 연습용 인증값은 새로 만들고 누구에게도 전달하지 않는다.
  insert into ht_care.runs(scope,service,until_at) values(group_id,true,'infinity');
  for item in select value from jsonb_array_elements(snapshot->'members') loop
    if exists(select 1 from jsonb_array_elements(ledger->'events') e where e->>'kind'='withdraw'
      and e->>'target'=item->>'id') then continue;end if;
    insert into ht_care.members(id,scope,handle,created,policy_version,notices,salt,verifier,recovery)
    values((item->>'id')::uuid,group_id,item->>'handle',(item->>'created')::timestamptz,(item->>'version')::int,
      'care-1',encode(extensions.gen_random_bytes(16),'hex'),encode(extensions.gen_random_bytes(32),'hex'),
      encode(extensions.gen_random_bytes(32),'hex'));
  end loop;
  for item in select value from jsonb_array_elements(snapshot->'reviews') loop
    -- 탈퇴자의 자료 및 삭제·게시 중단된 후기는 가격표에도 넣지 않는다.
    if not exists(select 1 from ht_care.members where id=(item->>'owner')::uuid and scope=group_id) or
       exists(select 1 from jsonb_array_elements(ledger->'events') e where e->>'kind' in ('remove','hide')
         and e->>'target'=item->>'id') then continue;end if;
    insert into ht_care.receipts(id,owner,expires,consent,state,choice,shared_at,decided_at,policy_version)
      values((item->>'id')::uuid,(item->>'owner')::uuid,clock_timestamp(),'private-sensitive-mask-1','approved',
        (item->>'choice')::smallint,(item->>'shared')::timestamptz,(item->>'approved')::timestamptz,(item->>'version')::int);
    insert into ht_care.receipt_prices(receipt_id,clinic,consented_at,costs,total,paid_month,visit_type)
      values((item->>'id')::uuid,(item->>'clinic')::int,(item->>'consent')::timestamptz,item->'costs',
        (item->>'total')::int,item->>'month',item->>'visitType');
  end loop;
  -- 열람 가능한 사진이나 인증 흔적이 남아 있다면 읽기를 재개할 수 없다.
  perform ht_care.purge();
  if exists(select 1 from ht_care.receipts where sealed is not null or ticket_hash is not null or state<>'approved') or
     exists(select 1 from ht_care.members where session_hash is not null or review_until is not null) or
     exists(select 1 from ht_care.factors) or exists(select 1 from ht_care.runs where reviewer_proof is not null)
     then raise exception 'quarantine required';end if;
end $$;
revoke all on all functions in schema ht_dr from public,anon,authenticated,service_role;
revoke all on all tables in schema ht_dr from public,anon,authenticated,service_role;
commit;
