-- 복구 연습용 설정은 외부와 연결되지 않는 빈 임시 DB에서만 허용한다.
begin;
do $$begin
  if current_user<>'htdemo' or inet_client_addr() is not null or
     current_setting('hairtruth.temporary_rehearsal',true) is distinct from 'yes' or
     exists(select 1 from ht_care.runs) then raise exception 'isolated drill only';end if;
end $$;
create schema ht_dr;
revoke all on schema ht_dr from public,anon,authenticated,service_role;

-- 사본 작성과 마지막 대조에 똑같은 기준을 쓴다. 신고가 해결되지 않았거나 개별 공개에
-- 동의하지 않은 자료는 제외한다. 사진, 인증값, 원래 사용자명, 공개 조회 번호는 읽지 않는다.
-- 임시 DB 두 곳이 같은 연습 문구를 쓴다. 이 두 문구에 없는 글은 복구 연습에 섞지 않는다.
create view ht_dr.examples(kind,body) as values
  ('written','[가상 연습] 결제 전에 금액을 설명해 주셨어요.'),
  ('combined','[가상 연습] 접수와 수납을 한 곳에서 했어요.');

create view ht_dr.eligible as
  -- 먼저 승인과 동의 시각을 확인한 뒤에만 글을 확인한다. 원본 DB의 열쇠나 암호문은 옮기지 않는다.
  with displayable as materialized (
  select r.id,m.id as owner,m.created as joined,m.notices,m.guardian_declared,m.age_confirmed_at,
    m.policy_version as member_policy,r.policy_version as receipt_policy,r.choice,r.shared_at,r.decided_at,
    r.review_consent_at,convert_from(ht_care.open_photo(r.review_sealed),'UTF8') as review_body,
    -- 유형도 함께 살려야 일부 수납이나 약국 영수증이 일반 진료 통계에 섞이지 않는다.
    p.clinic,c.name as clinic_name,p.consented_at,p.costs,p.total,p.paid_month,p.visit_type,p.visibility
  from ht_care.receipts r join ht_care.members m on r.owner=m.id
    join ht_care.runs g on g.scope=m.scope
    join ht_care.receipt_prices p on p.receipt_id=r.id join ht_care.clinics c on c.id=p.clinic
  where g.service and g.until_at>now() and (select count(*) from ht_care.runs)=1
    and m.notices='member-2' and m.policy_version=3 and r.policy_version=3
    and r.consent='private-sensitive-mask-1' and r.state='approved' and r.sealed is null
    and r.shared_at is not null and r.decided_at is not null and p.consented_at is not null
    and p.visibility='individual' and p.display_withdrawn_at is null and p.costs is not null
    -- 5번은 직접 쓴 글만 있는 경우다. 직접 쓴 글이 빠지거나 동의가 없으면 통째로 제외한다.
    and ((r.choice between 1 and 4 and r.review_sealed is null and r.review_consent_at is null)
      or (r.choice between 1 and 5 and r.review_sealed is not null
        and r.review_consent_at between r.shared_at and r.decided_at))
    and not exists(select 1 from ht_care.reports f where f.receipt=r.id and f.closed is null)
  )
  select * from displayable where review_body is null
    or review_body in (select body from ht_dr.examples);

-- 복구하는 쪽이 비어 있어야 한다. 계정과 영수증, 승인 금액 중 하나라도 잘못되면
-- 이 호출이 만든 항목 전체가 취소된다. 기존 데이터에 덧붙일 수 없다.
create function ht_dr.recover(grp text,items jsonb) returns void language plpgsql set search_path='' as $$
declare
  item jsonb;
begin
  if current_user<>'htdemo' or inet_client_addr() is not null or
     jsonb_typeof(items) is distinct from 'array' then raise exception 'isolated drill only';end if;
  perform ht_care_ops.initialize(grp);
  for item in select value from jsonb_array_elements(items) loop
    if item->>'visibility' is distinct from 'individual' or item->>'notices' is distinct from 'member-2'
      or item->>'receipt_policy' is distinct from '3' or item->>'member_policy' is distinct from '3'
      or jsonb_typeof(item->'guardian_declared') is distinct from 'boolean'
      or coalesce(item->>'choice','')!~'^[1-5]$'
      -- 사본이 잘못 들어왔을 때도 임의의 문장이나 동의 전 글을 새 DB에 쓰지 않는다.
      or (case when item->>'review_body' is null then
           item->>'choice'='5' or item->>'review_consent_at' is not null
         else item->>'review_body' not in (select body from ht_dr.examples)
           or item->>'review_consent_at' is null
           or (item->>'review_consent_at')::timestamptz not between
             (item->>'shared_at')::timestamptz and (item->>'decided_at')::timestamptz
         end)
      or item->>'consented_at' is null or item->>'decided_at' is null or item->>'shared_at' is null
      or not exists(select 1 from ht_care.clinics where id=(item->>'clinic')::int and name=item->>'clinic_name')
      then raise exception 'check original consent and clinic'; end if;
    -- 새 임의 번호와 일회용 난수만 넣는다. 이 값은 회원이나 검수자에게 발급하지 않는다.
    insert into ht_care.members(id,scope,created,notices,policy_version,guardian_declared,age_confirmed_at,
                               handle,salt,verifier,recovery)
      values((item->>'owner')::uuid,grp,(item->>'joined')::timestamptz,item->>'notices',(item->>'member_policy')::int,
        (item->>'guardian_declared')::boolean,(item->>'age_confirmed_at')::timestamptz,
        encode(extensions.gen_random_bytes(32),'hex'),encode(extensions.gen_random_bytes(16),'hex'),
        encode(extensions.gen_random_bytes(32),'hex'),encode(extensions.gen_random_bytes(32),'hex'))
      on conflict(id) do nothing;
    -- 복원한 연습 글은 새 DB의 별도 열쇠로 다시 암호화한다. 선택 문장만 있으면 두 값은 비어 있다.
    insert into ht_care.receipts(id,owner,expires,consent,state,choice,shared_at,decided_at,policy_version,
                                review_sealed,review_consent_at)
      values((item->>'id')::uuid,(item->>'owner')::uuid,clock_timestamp(),'private-sensitive-mask-1','approved',
        (item->>'choice')::smallint,(item->>'shared_at')::timestamptz,(item->>'decided_at')::timestamptz,
        (item->>'receipt_policy')::int,ht_care.seal(convert_to(item->>'review_body','UTF8')),
        (item->>'review_consent_at')::timestamptz);
    insert into ht_care.receipt_prices(receipt_id,clinic,consented_at,costs,total,paid_month,visit_type,visibility)
      values((item->>'id')::uuid,(item->>'clinic')::int,(item->>'consented_at')::timestamptz,item->'costs',
        (item->>'total')::int,item->>'paid_month',item->>'visit_type',item->>'visibility');
  end loop;
  -- 원래 동의한 값과 시각까지 대조한다. 잘못된 합계와 중복 번호는 표의 제약으로도 거부한다.
  if (select coalesce(jsonb_agg(to_jsonb(v) order by id),'[]') from ht_dr.eligible v)
     is distinct from (select coalesce(jsonb_agg(value order by (value->>'id')::uuid),'[]') from jsonb_array_elements(items))
    then raise exception 'recovered data mismatch';end if;
end $$;
revoke all on all functions in schema ht_dr from public,anon,authenticated,service_role;
revoke all on all tables in schema ht_dr from public,anon,authenticated,service_role;
commit;
