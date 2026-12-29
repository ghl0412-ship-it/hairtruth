-- 회원별 신고와 검수 보조 정보. 가격표에서 보이는 임의 번호와 내부 접수 번호를 분리한다.
begin;
alter table ht_care.receipt_prices
  add column public_ref uuid unique not null default gen_random_uuid(),
  add column pattern bit(256);
create table ht_care.reports (
  receipt uuid not null references ht_care.receipts on delete cascade,
  reporter uuid not null references ht_care.members on delete cascade,
  reason smallint not null check(reason between 1 and 4),
  created timestamptz not null default clock_timestamp(),
  closed timestamptz,
  primary key(receipt,reporter)
);
alter table ht_care.reports enable row level security;
revoke all on ht_care.reports from public,anon,authenticated,service_role;
create index open_reports on ht_care.reports(receipt) where closed is null;
-- 만료·반려하거나 동의를 철회할 때 더 이상 필요 없는 비교값도 지운다.
create function ht_care.forget_pattern() returns trigger language plpgsql set search_path='' as $$
begin
  if new.state in ('expired','rejected') then
    update ht_care.receipt_prices set pattern=null where receipt_id=new.id;
  end if;
  return null;
end $$;
revoke all on function ht_care.forget_pattern() from public,anon,authenticated,service_role;
create trigger clean_pattern after update of state on ht_care.receipts
  for each row execute function ht_care.forget_pattern();

-- 계정별 유효 세션은 기존 함수에서 확인한다. 다른 사람의 신고 내역과 작성자 정보는 보내지 않는다.
create or replace function ht_care.member_call(op text,args jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  grp text:=args->>'scope';
  actor uuid;
  rid uuid;
  author uuid;
  result jsonb;
  rows jsonb;
  reviewer boolean;
  signal boolean;
  mode boolean;
  invalid constant jsonb:='{"error":"invalid"}';
  forbidden constant jsonb:='{"error":"forbidden"}';
  missing constant jsonb:='{"error":"missing"}';
begin
  select service into mode from ht_care.runs where scope=grp and until_at>clock_timestamp() for update;
  if not found then return '{"error":"denied"}';end if;
  if not mode then return ht_care.service_dispatch(op,args);end if;
  if op in ('report','resolve','issues','revise') then
    result:=ht_care.dispatch('status',args);
    if result?'error' then return result;end if;
    select id into actor from ht_care.members where scope=grp and session_hash=args->>'session'
      and session_until>clock_timestamp();
    if actor is null then return forbidden;end if;
    reviewer:=result->>'reviewer'='true' and result->>'canVerify'='true';
    if op in ('issues','resolve') and reviewer is not true then return forbidden;end if;
    if op='revise' then
      --  요청을 바꾸면 기존 검수표는 폐기한다. 새 동의와 검수 요청을 다시 받는다.
      update ht_care.receipts set state='private',choice=null,shared_at=null,inspected_at=null,
        inspected_by=null,ticket_hash=null,ticket_session=null
        where id=(args->>'id')::uuid and owner=actor and state='pending' and expires>clock_timestamp()
        returning id into rid;
      if not found then return missing;end if;
      update ht_care.receipt_prices set consented_at=null where receipt_id=rid;
      return '{"ok":true}';
    end if;
    if op='issues' then
      -- 표시 중인 내용만 검수자에게 보여 준다. 영수증 삭제 후에는 사진을 다시 열지 않는다.
      select coalesce(jsonb_agg(item order by oldest),'[]') into rows from (
        select min(f.created) oldest,jsonb_build_object('id',p.public_ref,'clinic',p.clinic,'choice',r.choice,
          'costs',p.costs,'total',p.total,'month',p.paid_month,'count',count(*),
          'reasons',jsonb_agg(distinct f.reason order by f.reason))||ht_care.visit_field(p.visit_type) item
        from ht_care.reports f join ht_care.receipts r on r.id=f.receipt
        join ht_care.members m on m.id=r.owner join ht_care.receipt_prices p on p.receipt_id=r.id
        where m.scope=grp and r.state='approved' and r.owner<>actor and f.closed is null
        group by r.id,p.receipt_id order by min(f.created) limit 50
      ) issues;
      select jsonb_build_object('issues',rows,'members',(select count(*) from ht_care.members where scope=grp),
        'pending',count(*) filter(where state='pending' and expires>now()),
        'urgent',count(*) filter(where state='pending' and expires>now() and expires<now()+interval '2 hours'),
        'approved',count(*) filter(where state='approved'),
        'rejected',count(*) filter(where state='rejected'),
        'reports',(select count(distinct f.receipt) from ht_care.reports f join ht_care.receipts rr on rr.id=f.receipt
          join ht_care.members mm on mm.id=rr.owner where mm.scope=grp and f.closed is null))
        into result from ht_care.receipts r join ht_care.members m on m.id=r.owner where m.scope=grp;
      insert into ht_care.audit(scope,actor,event) values(grp,actor,'issue_list');
      return result;
    end if;
    select r.id,r.owner into rid,author from ht_care.receipt_prices p join ht_care.receipts r on p.receipt_id=r.id
      join ht_care.members m on m.id=r.owner where m.scope=grp and r.state='approved'
      and p.public_ref=(args->>'id')::uuid and p.consented_at is not null
      /* 운영 조립 시 개별 공개 동의 확인 */ for update of r;
    if not found then return missing;end if;
    if op='report' then
      if coalesce(args->>'reason','')!~'^[1-4]$' then return invalid;end if;
      if (select count(*) from ht_care.reports where reporter=actor and created>now()-interval '1 day')>=10
        then return '{"error":"slow"}';end if;
      insert into ht_care.reports(receipt,reporter,reason) values(rid,actor,(args->>'reason')::smallint)
        on conflict do nothing;
      if not found then return '{"error":"conflict"}';end if;
      return '{"ok":true}';
    end if;
    if author=actor then return forbidden;end if;
    if coalesce(args->>'decision','') not in ('keep','hide') or args->'checked' is distinct from 'true'::jsonb
      then return invalid;end if;
    update ht_care.reports set closed=clock_timestamp() where receipt=rid and closed is null;
    if not found then return missing;end if;
    if args->>'decision'='hide' then
      -- 검수가 끝난 자료의 금액을 임의로 다시 쓰지 않는다. 확인 불가로 내리고 재접수하게 한다.
      update ht_care.receipts set state='rejected',reason=4,decided_at=clock_timestamp() where id=rid;
      -- 게시를 중단하면 금액과 함께 검수자가 선택한 유형도 비운다.
      update ht_care.receipt_prices set costs=null,total=null,paid_month=null,visit_type=null where receipt_id=rid;
    end if;
    insert into ht_care.audit(scope,actor,target,event) values(grp,actor,rid,'issue_'||(args->>'decision'));
    return '{"ok":true}';
  end if;
  -- PostgreSQL의 정규식 반복 범위와 무관하게 길이와 허용 문자를 따로 검사한다.
  if op='upload' and (length(coalesce(args->>'pattern',''))<>256 or args->>'pattern'~'[^01]') then return invalid;end if;
  if op='feedback' and args?'clinic' and (coalesce(args->>'clinic','')!~'^[1-9][0-9]{0,8}$' or
     not exists(select 1 from ht_care.clinics where id=(args->>'clinic')::int)) then return invalid;end if;
  -- 비교 목록은 기존 세션·횟수 검사를 먼저 통과한 후, 허용된 항목만 다시 조립한다.
  result:=ht_care.service_dispatch(case when op='catalog' then 'status' else op end,args);
  if result?'error' then return result;end if;
  if op='upload' then
    update ht_care.receipt_prices set pattern=(args->>'pattern')::bit(256) where receipt_id=(result->>'id')::uuid;
  elsif op='feedback' and args?'clinic' then
    update ht_care.receipt_prices set clinic=(args->>'clinic')::int where receipt_id=(args->>'id')::uuid;
  elsif op='inspect' then
    -- 같은 그룹에서 비슷한 배치가 승인됐는지만 알린다. 자동으로 위조 여부를 단정하지 않는다.
    select exists(select 1 from ht_care.receipt_prices a join ht_care.receipt_prices b on a.receipt_id<>b.receipt_id
      join ht_care.receipts r on r.id=b.receipt_id join ht_care.members m on m.id=r.owner
      where a.receipt_id=(args->>'id')::uuid and m.scope=grp and r.state='approved'
      and bit_count(a.pattern # b.pattern)<=8 and bit_count(a.pattern) between 12 and 244)
      into signal;
    result:=result||jsonb_build_object('similar',signal);
  elsif op='catalog' then
    select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'address',c.address,'phone',c.phone,
      'entries',coalesce(q.items,'[]'::jsonb)) order by c.id),'[]') into rows from ht_care.clinics c
    left join (
      select p.clinic,jsonb_agg(jsonb_build_object('ref',p.public_ref,'month',p.paid_month,
        'choice',r.choice,'costs',p.costs,'total',p.total)||ht_care.visit_field(p.visit_type)
        order by p.paid_month desc,p.total,r.choice,p.public_ref) items
      from ht_care.receipt_prices p join ht_care.receipts r on r.id=p.receipt_id join ht_care.members m on m.id=r.owner
      where m.scope=grp and r.state='approved' and r.shared_at is not null and r.decided_at is not null
        and p.consented_at is not null and p.costs is not null
        /* 운영 조립 시 개별 공개 동의 확인 */ group by p.clinic
    ) q on q.clinic=c.id;
    result:=jsonb_build_object('clinics',rows);
  end if;
  return result;
end $$;
-- 신고 목록을 열고 조치한 기록도 기존 검수 기록과 함께 남긴다.
alter table ht_care.audit drop constraint audit_event_check;
alter table ht_care.audit add constraint audit_event_check check(event in
 ('grant','revoke','queue','inspect','approved','rejected','denied','enroll','unenroll','verify_failed','locked',
  'issue_list','issue_keep','issue_hide'));
alter table ht_care_ops.history drop constraint history_action_check;
alter table ht_care_ops.history add constraint history_action_check check(action in
 ('enroll','unenroll','grant','revoke','queue','inspect','approved','rejected','denied','locked','verify_failed','nominate','cancel',
  'issue_list','issue_keep','issue_hide'));
revoke all on function ht_care.service_dispatch(text,jsonb) from service_role;
revoke all on function ht_care.member_call(text,jsonb) from public,anon,authenticated;
grant execute on function ht_care.member_call(text,jsonb) to service_role;
create or replace function public.ht_care_call(op text,args jsonb) returns jsonb
language sql security invoker set search_path='' as $$select ht_care.member_call(op,args)$$;
commit;
