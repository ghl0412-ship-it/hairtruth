-- STEP 3 전용 확장. 새로 만든 PC 시험 DB에서 기존 가입·권한·이력 설정 다음에 한 번만 읽는다.
-- 운영·서울 서버에서 실수로 실행하면 어떤 표도 만들지 않고 멈춘다.
do $$begin
  if current_user<>'htdemo' or inet_client_addr() is not null then raise exception 'local rehearsal only';end if;
end$$;

-- 공통 병원·가격 정의. 운영용 조립기에서는 빈 전용 DB 확인 후 이 부분을 재사용한다.
-- 기존 시험 그룹은 가입 수와 만료 정책을 유지한다. 새 그룹만 서버가 직접 지정한다.
alter table ht_care.runs add column service boolean not null default false;

-- 장기 사용 그룹은 자동 종료되지 않는다. 별도 운영 기록과 같은 보관 기한으로 원본도 정리한다.
-- 권한 변경은 3년, 열람·처리 등 나머지는 2년이다. 단기 시험 기록은 기존 그룹 정리 방식에 맡긴다.
create function ht_care.prune_service_audit() returns void
language sql security invoker set search_path='' as $$
  delete from ht_care.audit a using ht_care.runs g
  where g.scope=a.scope and g.service
    and a.happened + case when a.event in ('grant','revoke','enroll','unenroll')
      then interval '3 years' else interval '2 years' end <= statement_timestamp();
$$;
revoke all on function ht_care.prune_service_audit() from public,anon,authenticated,service_role;

create table ht_care.clinics (
  id integer primary key check(id>0),
  name text not null check(length(name) between 1 and 100),
  address text not null check(length(address) between 1 and 200),
  phone text not null unique check(length(phone) between 1 and 30)
);

-- 0원은 확인한 금액, null은 미확인이다. 간편 검수에서는 항목별 금액을 모르면 모두 비워도 된다.
-- 간편 검수 금액 검사 시작
create or replace function ht_care.valid_costs(costs jsonb,total jsonb,visit_type text) returns boolean
language plpgsql immutable set search_path='' as $$
declare
  keys constant text[]:=array['visit','test','drug','other'];
  item jsonb;
  paid bigint:=0;
  known boolean:=false;
begin
  if jsonb_typeof(costs) is distinct from 'object' or jsonb_typeof(total) is distinct from 'number'
    or total::text!~'^[0-9]{1,9}$' then return false;end if;
  if not (costs ?& keys) or costs-keys<>'{}'::jsonb then return false;end if;
  if visit_type is not null then
    -- 약국에서 낸 돈은 총액으로만 남긴다. 병원 진찰비나 알 수 없는 잔액으로 채우지 않는다.
    if visit_type not in ('consult','exam','procedure','partial','unknown','pharmacy')
      or costs->'drug'<>'null'::jsonb or costs->'other'<>'null'::jsonb
      or (visit_type in ('consult','pharmacy') and costs->'test'<>'null'::jsonb)
      or (visit_type='pharmacy' and costs->'visit'<>'null'::jsonb) then return false;end if;
  end if;
  for item in select value from jsonb_each(costs) loop
    if item='null'::jsonb then continue;end if;
    if jsonb_typeof(item)<>'number' or item::text!~'^[0-9]{1,9}$' then return false;end if;
    known:=true;
    paid:=paid+item::text::bigint;
  end loop;
  -- 기존 영수증은 전체 합계 일치, 간편 검수는 확인한 비용이 이번 결제액을 넘지 않는지만 검사한다.
  if visit_type is null then return known and paid=total::text::bigint;end if;
  return paid<=total::text::bigint;
end $$;
revoke all on function ht_care.valid_costs(jsonb,jsonb,text) from public,anon,authenticated,service_role;
-- 이전 형식으로 금액만 검사하는 코드의 호출 방법과 결과를 그대로 둔다.
create or replace function ht_care.valid_costs(costs jsonb,total jsonb) returns boolean
language sql immutable set search_path='' as $$select ht_care.valid_costs(costs,total,null)$$;
revoke all on function ht_care.valid_costs(jsonb,jsonb) from public,anon,authenticated,service_role;
-- 과거 승인 건은 억지로 새 유형을 추정하지 않고 원래 응답 형태로 보낸다.
create or replace function ht_care.visit_field(kind text) returns jsonb
language sql immutable set search_path='' as $$
  select case when kind is null then '{}'::jsonb else jsonb_build_object('visitType',kind) end;
$$;
revoke all on function ht_care.visit_field(text) from public,anon,authenticated,service_role;
-- 간편 검수 금액 검사 끝

-- 개별 접수와 비용은 일대일로 연결한다. 접수 삭제나 회원 탈퇴 시 비용도 함께 지운다.
-- 진료 날짜 자체와 판독 원문은 저장하지 않고, 동의한 경우 검수자가 확정한 월·유형·비용만 남긴다.
create table ht_care.receipt_prices (
  receipt_id uuid primary key references ht_care.receipts(id) on delete cascade,
  clinic integer not null references ht_care.clinics(id),
  consented_at timestamptz,
  costs jsonb,
  total integer,
  paid_month text
);
-- 간편 검수 가격표 시작
alter table ht_care.receipt_prices add column visit_type text,
  add constraint receipt_price_fields check (
    (costs is null and total is null and paid_month is null and visit_type is null) or
    (consented_at is not null and paid_month is not null and paid_month~'^[2-9][0-9]{3}-(0[1-9]|1[0-2])$'
     and ht_care.valid_costs(costs,to_jsonb(total),visit_type))
  );
-- 간편 검수 가격표 끝
create index receipt_prices_clinic on ht_care.receipt_prices(clinic) where costs is not null;
create index care_members_scope on ht_care.members(scope,id);
alter table ht_care.clinics enable row level security;
alter table ht_care.receipt_prices enable row level security;
revoke all on ht_care.clinics,ht_care.receipt_prices from public,anon,authenticated,service_role;

-- 이 함수 하나로만 접수와 가격표를 바꾼다. 기존 로그인·검수자 인증·사진 파기 절차는 계속 거친다.
-- 승인과 금액 기록을 같은 작업으로 처리하므로 한쪽만 성공하는 일이 없다.
create or replace function ht_care.service_dispatch(op text,args jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  group_key text:=args->>'scope';
  active boolean;
  approving boolean:=op='decide' and args->>'state'='approved';
  clinic_id integer;
  result jsonb;
  entries jsonb;
  invalid constant jsonb:='{"error":"invalid"}';
begin
  -- 같은 그룹에서는 삭제·탈퇴·승인·조회가 순서대로 처리되게 한다.
  select service into active from ht_care.runs where scope=group_key and until_at>clock_timestamp() for update;
  if not found then return '{"error":"denied"}';end if;
  if not active then return ht_care.dispatch(op,args);end if;

  -- 사용자가 선택하거나 검수자가 정정한 병원은 실제 목록에 있어야 한다.
  if op='upload' or approving then
    if jsonb_typeof(args->'clinic') is distinct from 'number' or args->>'clinic'!~'^[1-9][0-9]{0,8}$'
      then return invalid;end if;
    clinic_id:=(args->>'clinic')::integer;
    if not exists(select 1 from ht_care.clinics c where c.id=clinic_id) then return invalid;end if;
  end if;
  if op='feedback' and args->'priceConsent' is distinct from 'true'::jsonb then return invalid;end if;
  if approving then
    -- 유형을 아예 보내지 않은 예전 요청과 잘못된 유형을 보낸 요청을 구분한다.
    if (args?'visitType' and jsonb_typeof(args->'visitType') is distinct from 'string') or
       not ht_care.valid_costs(args->'costs',args->'total',args->>'visitType') or
       jsonb_typeof(args->'month') is distinct from 'string' or
       args->>'month'!~'^[2-9][0-9]{3}-(0[1-9]|1[0-2])$' or
       args->>'month'>to_char(clock_timestamp() at time zone 'Asia/Seoul','YYYY-MM') then return invalid;end if;
  elsif op='decide' and (args->>'state' is distinct from 'rejected' or
      args ?| array['clinic','costs','month','total','visitType']) then return invalid;
  end if;

  -- 로그인, 소유권, 검수 권한, 사진 열람표, 중복 여부 중 하나라도 실패하면 비용을 건드리지 않는다.
  result:=ht_care.dispatch(op,args);
  if result?'error' then return result;end if;
  if op='upload' then
    insert into ht_care.receipt_prices(receipt_id,clinic) values((result->>'id')::uuid,clinic_id);
  elsif op='feedback' then
    update ht_care.receipt_prices set consented_at=clock_timestamp()
      where receipt_id=(args->>'id')::uuid and consented_at is null;
    if not found then raise exception 'missing price record';end if;
  elsif approving then
    update ht_care.receipt_prices set clinic=clinic_id,costs=args->'costs',
      total=(args->>'total')::integer,paid_month=args->>'month',visit_type=args->>'visitType'
      where receipt_id=(args->>'id')::uuid and consented_at is not null and costs is null;
    if not found then raise exception 'missing price consent';end if;
  elsif op='inspect' then
    select clinic into strict clinic_id from ht_care.receipt_prices where receipt_id=(args->>'id')::uuid;
    result:=result||jsonb_build_object('clinic',clinic_id);
  elsif op in ('status','queue') then
    -- 원래 순서를 지키고, 작성자가 자신의 승인 건을 볼 때에만 확정 금액을 붙인다.
    select coalesce(jsonb_agg(a.item||jsonb_build_object('clinic',p.clinic)||
      case when op='status' and a.item->>'state'='approved' then
        jsonb_build_object('costs',p.costs,'total',p.total,'month',p.paid_month)||ht_care.visit_field(p.visit_type)
      else '{}'::jsonb end order by a.pos),'[]'::jsonb) into entries
      from jsonb_array_elements(result->'items') with ordinality as a(item,pos)
      join ht_care.receipt_prices p on p.receipt_id=(a.item->>'id')::uuid;
    result:=result||jsonb_build_object('items',entries);
  elsif op='catalog' then
    -- 복사한 통계를 저장하지 않고 매번 남아 있는 승인 건에서 계산한다.
    -- 다른 그룹의 자료, 사진, 작성자, 상세 시각, 접수 번호는 결과에 포함하지 않는다.
    select coalesce(jsonb_agg(jsonb_build_object(
      'id',c.id,'name',c.name,'address',c.address,'phone',c.phone,'entries',coalesce(q.rows,'[]'::jsonb)
      ) order by c.id),'[]'::jsonb) into entries from ht_care.clinics c
    left join (
      select p.clinic,jsonb_agg(jsonb_build_object(
        'month',p.paid_month,'choice',r.choice,'costs',p.costs,'total',p.total
      )||ht_care.visit_field(p.visit_type) order by p.paid_month desc,p.total,r.choice) as rows
      from ht_care.receipt_prices p join ht_care.receipts r on r.id=p.receipt_id
      join ht_care.members m on m.id=r.owner
      where m.scope=group_key and r.state='approved' and r.shared_at is not null and r.decided_at is not null
        and p.consented_at is not null and p.costs is not null
      group by p.clinic
    ) q on q.clinic=c.id;
    result:=jsonb_build_object('clinics',entries);
  end if;
  return result;
end $$;

-- 예전 함수를 직접 호출해 가격 동의를 건너뛰지 못하게 한다.
revoke all on function ht_care.dispatch(text,jsonb) from service_role;
revoke all on function ht_care.service_dispatch(text,jsonb) from public,anon,authenticated;
grant execute on function ht_care.service_dispatch(text,jsonb) to service_role;
create or replace function public.ht_care_call(op text,args jsonb) returns jsonb
language sql security invoker set search_path='' as $$select ht_care.service_dispatch(op,args)$$;
