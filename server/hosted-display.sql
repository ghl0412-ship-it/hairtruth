-- 회원에게 보일 범위를 설치본에 고정한다. 브라우저가 원한다고 더 넓은 범위로 바꾸지 않는다.
alter table ht_care.receipt_prices add column visibility text
  check(visibility in ('individual','grouped','private')),
  add column display_withdrawn_at timestamptz,
  -- 한 번 표시를 철회한 건은 실수로 다시 공개할 수 없게 한다.
  add constraint stop_display check(display_withdrawn_at is null or visibility is not distinct from 'private');

-- 1~4번은 기존 문장이고 5번은 직접 쓴 글만 있다는 뜻이다. 외부에서 5번을 보낼 수는 없다.
-- 후기는 영수증과 함께 삭제되고, 암호화한 글과 동의 시각은 이용자에게 그대로 반환하지 않는다.
alter table ht_care.receipts drop constraint receipts_choice_check,
  add constraint receipts_choice_check check(choice between 1 and 5),
  add column review_sealed bytea,
  add column review_consent_at timestamptz,
  add constraint review_consent check(review_consent_at is null or review_sealed is not null);

-- 반려, 신고에 따른 게시 중단, 사진 만료 시 글도 지운다.
-- 검수를 취소하면 본인이 고칠 수 있는 비공개 원문만 남기고, 다시 보낼 때 동의를 새로 받는다.
create function ht_care_ops.review_lifetime() returns trigger language plpgsql set search_path='' as $$
begin
  if new.state in ('rejected','expired') then new.review_sealed:=null;end if;
  if new.state in ('rejected','expired','private') then new.review_consent_at:=null;end if;
  return new;
end $$;
create trigger review_lifetime before update of state on ht_care.receipts
  for each row execute function ht_care_ops.review_lifetime();

-- 세션·소유권·공개 범위를 검사한 결과에만 글을 덧붙인다. 문장만 고른 사람의 응답은 그대로 둔다.
create function ht_care_ops.review_body(sealed bytea) returns jsonb
language sql security invoker set search_path='' as $$
  select case when sealed is null then '{}'::jsonb
    else jsonb_build_object('reviewText',convert_from(ht_care.open_photo(sealed),'UTF8')) end;
$$;
revoke all on function ht_care_ops.review_lifetime(),ht_care_ops.review_body(bytea)
  from public,anon,authenticated,service_role;

-- 금액 계산 전에 병원·항목마다 작성 계정 수를 다시 센다.
-- 한 계정에서 여러 영수증을 내도 한 계정으로 센다. 개별 날짜와 원래 금액은 반환하지 않는다.
create function ht_care_ops.group_catalog(grp text, show_groups boolean) returns jsonb
language sql security invoker set search_path='' as $$
  with approved as (
    select p.clinic,r.owner,r.choice,p.costs,p.visit_type,p.total
    from ht_care.receipt_prices p
    join ht_care.receipts r on r.id=p.receipt_id
    join ht_care.members m on m.id=r.owner
    where show_groups and m.scope=grp and p.visibility='grouped' and p.consented_at is not null
      and r.state='approved' and r.shared_at is not null and r.decided_at is not null and p.costs is not null
  ), contributors as (
    select clinic,count(distinct owner) as writers from approved group by clinic having count(distinct owner)>=3
  ), amounts as (
    select a.clinic,v.key,round(avg(v.value::numeric),-3) as won
    from approved a cross join lateral jsonb_each_text(a.costs) v
    -- 구형 자료만 기존 항목 평균에 넣는다. 새 양식의 세부 금액은 일부만 확인했을 수 있다.
    where a.visit_type is null and v.value is not null group by a.clinic,v.key having count(distinct a.owner)>=3
    union all
    -- 진료·처방만 받은 서로 다른 회원이 세 명 이상일 때 그 영수증들의 평균만 보인다.
    select clinic,'consultTotal',round(avg(total),-3)
    from approved where visit_type='consult' group by clinic having count(distinct owner)>=3
  ), sentences as (
    select clinic,choice from approved group by clinic,choice having count(distinct owner)>=3
  )
  select jsonb_build_object('clinics',jsonb_agg(jsonb_build_object(
    'id',c.id,'name',c.name,'address',c.address,'phone',c.phone,'entries','[]'::jsonb,
    'visibility',case when show_groups then 'grouped' else 'private' end,
    -- 공통 항목이 없을 때는 통계가 있다는 신호도 보내지 않는다.
    'summary',case when g.writers is null or (
      not exists(select 1 from amounts a where a.clinic=c.id) and
      not exists(select 1 from sentences s where s.clinic=c.id)
    ) then null else jsonb_build_object(
      'costs',coalesce((select jsonb_object_agg(a.key,a.won) from amounts a where a.clinic=c.id),'{}'::jsonb),
      'choices',coalesce((select jsonb_agg(s.choice order by s.choice) from sentences s where s.clinic=c.id),'[]'::jsonb)
    ) end) order by c.id))
    from ht_care.clinics c left join contributors g on g.clinic=c.id;
$$;

-- 동의를 받던 화면과 현재 설정이 다르면 접수하지 않는다. 운영용 API에는 한 경로만 허용한다.
create function ht_care_ops.with_display(op text,args jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
  mode constant text:='__HT_VISIBILITY__';
  result jsonb;
  withdrawn uuid;
  written text;
  simple text;
begin
  if mode not in ('private','grouped','individual') then return '{"error":"unavailable"}';end if;
  if op='feedback' then
    if args->>'visibility' is distinct from mode then return '{"error":"invalid"}';end if;
    -- 직접 쓴 원문은 개별 공개에 동의한 경우에만 받는다. 원문이나 동의 중 하나만 보내면 거절한다.
    if args ?| array['reviewText','reviewConsent'] then
      if mode<>'individual' or args->'reviewConsent' is distinct from 'true'::jsonb
        or jsonb_typeof(args->'reviewText') is distinct from 'string'
        then return '{"error":"invalid"}';end if;
      written:=btrim(args->>'reviewText',E' \t\r\n');
      simple:=normalize(written,NFKC);
      if char_length(written) not between 1 and 300 or simple !~ '[^[:space:]]'
        or replace(simple,E'\n','') ~ '[[:cntrl:]]'
        or simple ~* '@|https?:|www\.|([0-9][[:space:].()-]*){9}'
        then return '{"error":"invalid"}';end if;
    end if;
    -- 기존 숫자형 선택 문장과 직접 입력을 함께 지원한다. 결제·소유권 검사는 기존 경로를 거친다.
    if written is not null and args->'choice'='null'::jsonb then
      args:=jsonb_set(args,'{choice}','5'::jsonb);
    elsif jsonb_typeof(args->'choice') is distinct from 'number' or args->>'choice'!~'^[1-4]$'
      then return '{"error":"invalid"}';
    end if;
    args:=args-array['reviewText','reviewConsent'];
  end if;
  -- 예전 단기 시험의 후기 목록은 새 회원 서비스에 제공하지 않는다.
  if op='feed' or (mode<>'individual' and op='report') then return '{"error":"forbidden"}';end if;
  if op='unshare' then
    -- 기존 조회와 같은 로그인·요청 횟수 확인과 잠금을 거친다. 검수자도 남의 내역을 바꿀 수 없다.
    result:=ht_care.member_call('status',args);
    if result?'error' then return result;end if;
    update ht_care.receipt_prices p set visibility='private',display_withdrawn_at=clock_timestamp()
      from ht_care.receipts r join ht_care.members m on m.id=r.owner
      where p.receipt_id=r.id and r.id=(args->>'id')::uuid and r.state='approved'
        and m.scope=args->>'scope' and m.session_hash=args->>'session' and m.session_until>clock_timestamp()
        and p.consented_at is not null and p.visibility in ('grouped','individual') and p.visibility=mode
      returning p.receipt_id into withdrawn;
    if not found then return '{"error":"missing"}';end if;
    -- 더 이상 공개하지 않는 내용이 검수자의 미처리 신고 목록에도 남지 않도록 한다.
    update ht_care.reports set closed=clock_timestamp() where receipt=withdrawn and closed is null;
    return '{"ok":true}';
  end if;
  if op='catalog' and mode<>'individual' then
    result:=ht_care.member_call('status',args);
    if result?'error' then return result;end if;
    return ht_care_ops.group_catalog(args->>'scope',mode='grouped');
  end if;
  result:=ht_care.member_call(op,args);
  if result?'error' then return result;end if;
  if op in ('status','queue') then
    -- 본인 화면에만 표시 여부를 추가한다. 철회 시각과 내부 신고 번호는 보내지 않는다.
    result:=jsonb_set(result,'{items}',coalesce((
      -- 대기 목록에는 후기 종류만 보낸다. 원문은 사진을 열 때 최신 동의를 확인하고 읽는다.
      select jsonb_agg((case when op='queue' then a.item-'choice' else a.item end) ||
        case when op='status' and a.item->>'state' not in ('expired','rejected')
          then ht_care_ops.review_body(r.review_sealed)
        when op='queue' then jsonb_build_object('written',coalesce(r.review_sealed is not null and
          r.review_consent_at is not null and p.visibility='individual' and mode='individual',false))
        else '{}'::jsonb end ||
        case when op='status' and a.item->>'state'='approved' then
        jsonb_build_object('displaying',coalesce(p.visibility=mode and mode<>'private' and
          p.consented_at is not null and p.display_withdrawn_at is null,false))
        else '{}'::jsonb end order by a.pos)
      from jsonb_array_elements(result->'items') with ordinality as a(item,pos)
      join ht_care.receipts r on r.id=(a.item->>'id')::uuid
      left join ht_care.receipt_prices p on p.receipt_id=(a.item->>'id')::uuid
    ),'[]'::jsonb));
  elsif op='inspect' then
    -- 열람표를 발급할 때의 글을 읽는다. 수정되기 전의 대기 목록과 실제로 승인할 글이 다를 수 있다.
    select result || jsonb_build_object('choice',r.choice) ||
      case when mode='individual' and p.visibility='individual' and r.review_consent_at is not null
        then ht_care_ops.review_body(r.review_sealed) else '{}'::jsonb end
      into strict result from ht_care.receipts r join ht_care.receipt_prices p on p.receipt_id=r.id
      where r.id=(args->>'id')::uuid;
  elsif op='issues' and mode='individual' then
    -- 신고는 외부 조회 번호로만 연결한다. 공개가 중단된 자료의 글은 가져오지 않는다.
    result:=jsonb_set(result,'{issues}',coalesce((
      select jsonb_agg(a.item || ht_care_ops.review_body(r.review_sealed) order by a.pos)
      from jsonb_array_elements(result->'issues') with ordinality as a(item,pos)
      join ht_care.receipt_prices p on p.public_ref=(a.item->>'id')::uuid
      join ht_care.receipts r on r.id=p.receipt_id
      where p.visibility='individual' and p.consented_at is not null and p.display_withdrawn_at is null
        and (r.review_sealed is null or r.review_consent_at is not null)
    ),'[]'::jsonb));
  elsif op='catalog' then
    -- 이미 승인과 개별 공개가 확인된 목록의 순서를 유지한다. 공개용 번호가 같은 글만 더한다.
    result:=jsonb_set(result,'{clinics}',coalesce((
      select jsonb_agg(jsonb_set(c.item,'{entries}',coalesce((
        select jsonb_agg(a.item || ht_care_ops.review_body(r.review_sealed) order by a.pos)
        from jsonb_array_elements(c.item->'entries') with ordinality as a(item,pos)
        join ht_care.receipt_prices p on p.public_ref=(a.item->>'ref')::uuid
        join ht_care.receipts r on r.id=p.receipt_id
        where p.visibility='individual' and p.consented_at is not null and p.display_withdrawn_at is null
          and (r.review_sealed is null or r.review_consent_at is not null)
      ),'[]'::jsonb)) order by c.pos)
      from jsonb_array_elements(result->'clinics') with ordinality as c(item,pos)
    ),'[]'::jsonb));
  end if;
  -- 사진과 글을 같은 접수에 묶는다. 재신청이 문장 선택뿐이면 이전 원문은 지운다.
  if op='feedback' then
    update ht_care.receipts set review_sealed=ht_care.seal(convert_to(written,'UTF8')),
      review_consent_at=case when written is not null then clock_timestamp() end
      where id=(args->>'id')::uuid and state='pending';
    if not found then raise exception 'missing review record';end if;
  end if;
  if op in ('feedback','revise') then
    update ht_care.receipt_prices set visibility=case when op='feedback' then mode else null end
      where receipt_id=(args->>'id')::uuid;
    if not found then raise exception 'missing consent record';end if;
  end if;
  return result;
end $$;
revoke all on function ht_care_ops.group_catalog(text,boolean),ht_care_ops.with_display(text,jsonb)
  from public,anon,authenticated,service_role;
