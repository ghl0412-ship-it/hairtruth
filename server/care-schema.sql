-- 서울 시험 프로젝트용. 기존 ht_sandbox, ht_cloud와 테이블 및 권한을 공유하지 않는다.
create schema ht_care;
revoke all on schema ht_care from public,anon,authenticated;
grant usage on schema ht_care to service_role;

-- 비공개 검사용 연결 권한. 앱의 가입 계정이나 운영자 비밀번호와 별개다.
-- 원문은 임시 검사 프로그램의 메모리에만 존재하며, 검사가 끝나면 해당 묶음 전체를 정리한다.
create table ht_care.runs (
  scope text primary key check(scope ~ '^[0-9a-f]{64}$'),
  reviewer_proof text check(reviewer_proof ~ '^[0-9a-f]{64}$' and reviewer_proof<>scope),
  until_at timestamptz not null default now()+interval '24 hours',
  win timestamptz not null default now(), requests int not null default 0
);
create table ht_care.members (
  id uuid primary key default gen_random_uuid(), scope text not null references ht_care.runs on delete cascade,
  handle text not null check(handle ~ '^[0-9a-f]{64}$'),
  salt text not null check(salt ~ '^[0-9a-f]{32}$'), verifier text not null check(verifier ~ '^[0-9a-f]{64}$'),
  recovery text not null check(recovery ~ '^[0-9a-f]{64}$'),
  created timestamptz not null default now(), notices text not null check(notices='care-1'),
  session_hash text unique check(session_hash ~ '^[0-9a-f]{64}$'), session_until timestamptz,
  review_until timestamptz,
  win timestamptz not null default now(), attempts int not null default 0,
  unique(scope,handle), check((session_hash is null)=(session_until is null)),
  check(review_until is null or (session_until is not null and review_until<=session_until))
);
create table ht_care.receipts (
  id uuid primary key default gen_random_uuid(), owner uuid not null references ht_care.members on delete cascade,
  created timestamptz not null default now(), expires timestamptz not null,
  width int not null check(width between 200 and 800),
  height int not null check(height between 200 and 1400),
  sealed bytea, fingerprint text not null check(fingerprint ~ '^[0-9a-f]{64}$'),
  consent text not null check(consent='private-sensitive-mask-1'),
  state text not null default 'private' check(state in ('private','pending','approved','rejected','expired')),
  choice smallint check(choice between 1 and 4), shared_at timestamptz, reason smallint check(reason between 1 and 4),
  inspected_by uuid references ht_care.members on delete set null,
  inspected_at timestamptz, ticket_hash text check(ticket_hash ~ '^[0-9a-f]{64}$'),
  ticket_session text, decided_at timestamptz,
  check((state in ('private','pending'))=(sealed is not null)),
  check((choice is null)=(shared_at is null)),
  check(state not in ('pending','approved','rejected') or choice is not null),
  check((state='rejected')=(reason is not null)),
  check(inspected_by is distinct from owner),
  unique(owner,fingerprint)
);
create index care_expiry on ht_care.receipts(expires) where sealed is not null;
create index care_queue on ht_care.receipts(state,created);
create index care_inspected on ht_care.receipts(inspected_by);
create index care_runs_expiry on ht_care.runs(until_at);
alter table ht_care.runs enable row level security;
alter table ht_care.members enable row level security;
alter table ht_care.receipts enable row level security;
revoke all on all tables in schema ht_care from public, anon, authenticated,service_role;
grant select,update(requests,win,reviewer_proof) on ht_care.runs to service_role;
grant select,update,insert,delete on ht_care.members,ht_care.receipts to service_role;
create policy care_backend on ht_care.runs to service_role using(true) with check(true);
create policy care_backend on ht_care.members to service_role using(true) with check(true);
create policy care_backend on ht_care.receipts to service_role using(true) with check(true);

-- DB 내부에서만 키를 만들고 분리 보관한다. 키 원문이나 복호화 URL을 클라이언트에 반환하지 않는다.
do $setup$
begin
  if exists(select 1 from vault.decrypted_secrets where name='ht_care_photo_v1') then
    raise exception 'existing care key';
  end if;
  perform vault.create_secret(encode(extensions.gen_random_bytes(32),'hex'),'ht_care_photo_v1');
end $setup$;
create function ht_care.seal(photo bytea) returns bytea
language sql strict security definer set search_path='' as $$
  select extensions.pgp_sym_encrypt_bytea(photo,
    (select decrypted_secret from vault.decrypted_secrets where name='ht_care_photo_v1'),
    'cipher-algo=aes256,compress-algo=0');
$$;
create function ht_care.open_photo(photo bytea) returns bytea
language sql strict security definer set search_path='' as $$
  select extensions.pgp_sym_decrypt_bytea(photo,
    (select decrypted_secret from vault.decrypted_secrets where name='ht_care_photo_v1'));
$$;
revoke all on all functions in schema ht_care from public,anon,authenticated,service_role;
grant execute on function ht_care.seal(bytea),ht_care.open_photo(bytea) to service_role;

-- 상태 확인 때도 만료를 별도로 검사하여 정리 작업 지연 중에 사진을 받을 수 없게 한다.
create function ht_care.purge() returns void language sql security invoker set search_path='' as $$
  delete from ht_care.runs where until_at<=now();
  update ht_care.members set session_hash=null,session_until=null,review_until=null where session_until<=now();
  update ht_care.members set review_until=null where review_until<=now();
  update ht_care.receipts set sealed=null,state='expired',ticket_hash=null,ticket_session=null
    where sealed is not null and expires<=now();
  update ht_care.receipts set ticket_hash=null,ticket_session=null
    where ticket_hash is not null and inspected_at<=now()-interval '3 minutes';
$$;
revoke all on function ht_care.purge() from public,anon,authenticated,service_role;
do $schedule$
begin
  if exists(select 1 from pg_extension where extname='pg_cron') then
    perform cron.schedule('ht_care_purge_v1','* * * * *','select ht_care.purge();');
  end if;
end $schedule$;

-- 외부 사용자는 이 함수를 직접 실행할 수 없다. 허용된 검사 묶음 안에서 요청을 직렬화한다.
-- 접수·검수·삭제가 겹쳐도 로그인과 사진 상태를 같은 트랜잭션에서 확인한다.
create function public.ht_care_call(op text,args jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
  lab ht_care.runs%rowtype;
  u ht_care.members%rowtype;
  r ht_care.receipts%rowtype;
  now_at timestamptz;
  is_reviewer boolean;
  service_group boolean;
  result jsonb;
  photo bytea;
  fp text;
  target text:=args->>'purpose';
  deny constant jsonb:='{"error":"denied"}';
  forbidden constant jsonb:='{"error":"forbidden"}';
  invalid constant jsonb:='{"error":"invalid"}';
  missing constant jsonb:='{"error":"missing"}';
  conflict constant jsonb:='{"error":"conflict"}';
  slow constant jsonb:='{"error":"slow"}';
  ok constant jsonb:='{"ok":true}';
begin
  select * into lab from ht_care.runs where scope=args->>'scope' for update;
  now_at:=clock_timestamp();
  if not found or lab.until_at<=now_at then return deny; end if;
  -- STEP 3 확장이 없는 서버와 기존 시험 그룹에서는 예전 인원·접수 제한을 그대로 쓴다.
  -- 사용자가 보낸 값으로는 이 설정을 바꿀 수 없다.
  service_group:=coalesce((to_jsonb(lab)->>'service')::boolean,false);
  if lab.win<=now_at-interval '1 minute' then lab.win:=now_at;lab.requests:=0;end if;
  -- 운영 전용 함수가 접속지별로 횟수를 제한한 경우, 다른 회원의 이용량 때문에 삭제가 막히지 않게 한다.
  if lab.requests>=150 and nullif(current_setting('ht.source',true),'') is null then return slow;end if;
  update ht_care.runs set requests=lab.requests+1,win=lab.win where scope=lab.scope;

  if op in ('prepare','signup','login','reset') and target in ('signup','login','reset') then
    select * into u from ht_care.members where scope=lab.scope and handle=args->>'handle' for update;
    if u.id is null and target<>'signup' then return deny;end if;
  else
    select * into u from ht_care.members where scope=lab.scope and session_hash=args->>'session'
      and session_until>now_at for update;
    if not found then return deny;end if;
  end if;
  if op='prepare' then
    if target='signup' then
      if u.id is not null then return conflict;end if;
      if not service_group and (select count(*) from ht_care.members where scope=lab.scope)>=8 then return slow;end if;
      return ok;
    end if;
    if target is null or target not in ('login','reset','withdraw') then return invalid;end if;
    if u.win<=now_at-interval '10 minutes' then u.win:=now_at;u.attempts:=0;end if;
    if u.attempts>=10 then return slow;end if;
    update ht_care.members set attempts=u.attempts+1,win=u.win where id=u.id;
    return jsonb_build_object('salt',u.salt);
  end if;
  if op in ('signup','login','reset','withdraw') then
    if target is distinct from op or args->>'verifier' is null then return deny;end if;
    if op='signup' then
      if u.id is not null then return conflict;end if;
      if not service_group and (select count(*) from ht_care.members where scope=lab.scope)>=8 then return slow;end if;
      if args->'agreed' is distinct from 'true'::jsonb or args->>'next' is null then return invalid;end if;
      insert into ht_care.members(scope,handle,salt,verifier,recovery,notices,session_hash,session_until)
        values(lab.scope,args->>'handle',args->>'salt',args->>'verifier',args->>'newRecovery',coalesce(args->>'notice','care-1'),
          args->>'next',least(lab.until_at,now_at+interval '1 hour'));
      return ok;
    end if;
    if u.attempts<1 then return deny;end if;
    if op='reset' then
      -- 복구 시 코드를 교체하고 이전 로그인과 검수 권한을 함께 회수한다.
      if u.recovery is distinct from (args->>'recovery') then return deny;end if;
      update ht_care.members set salt=args->>'salt',verifier=args->>'verifier',recovery=args->>'newRecovery',
        session_hash=null,session_until=null,review_until=null,attempts=0 where id=u.id;
      return ok;
    end if;
    if u.verifier is distinct from (args->>'verifier') then
      if op='withdraw' then return '{"error":"password"}';end if;
      return deny;
    end if;
    if op='withdraw' then
      delete from ht_care.members where id=u.id;
      return ok;
    end if;
    if args->>'next' is null then return invalid;end if;
    update ht_care.members set session_hash=args->>'next',session_until=least(lab.until_at,now_at+interval '1 hour'),
      review_until=null,attempts=0 where id=u.id;
    return ok;
  end if;

  is_reviewer:=coalesce(u.review_until>now_at,false);
  if op='logout' then
    update ht_care.members set session_hash=null,session_until=null,review_until=null where id=u.id;
    return ok;
  elsif op='claim' then
    -- 서버 관리자가 미리 등록한 일회용 증명만 사용한다. 같은 계정의 다음 로그인으로 이어지지 않는다.
    if lab.reviewer_proof is null or lab.reviewer_proof is distinct from (args->>'proof') then return forbidden;end if;
    update ht_care.runs set reviewer_proof=null where scope=lab.scope;
    update ht_care.members set review_until=least(u.session_until,now_at+interval '10 minutes') where id=u.id;
    return ok;
  elsif op='status' then
    select coalesce(jsonb_agg(jsonb_build_object('id',id,'state',
      case when sealed is not null and expires<=now_at then 'expired' else state end,
      'created',floor(extract(epoch from created)*1000),'expires',floor(extract(epoch from expires)*1000),
      'hasPhoto',sealed is not null and expires>now_at,'choice',choice,'reason',reason) order by created desc),'[]')
      into result from ht_care.receipts where owner=u.id;
    return jsonb_build_object('reviewer',is_reviewer,'items',result,
      'reviewUntil',case when is_reviewer then floor(extract(epoch from u.review_until)*1000) end);
  elsif op='catalog' and service_group then
    -- 로그인·요청 횟수 검사를 통과했다. 병원별 공개 항목은 확장 함수에서만 조립한다.
    return ok;
  elsif op='feed' then
    -- 가상 계정 안에서만 미리 본다. 실제 사이트가 가져갈 수 있는 공개 피드는 만들지 않는다.
    select coalesce(jsonb_agg(t.choice order by t.decided_at desc),'[]') into result
      from ht_care.receipts t join ht_care.members m on m.id=t.owner
      where m.scope=lab.scope and t.state='approved' and t.shared_at is not null and t.decided_at is not null;
    return jsonb_build_object('choices',result);
  elsif op='upload' then
    if args->'agreed' is distinct from 'true'::jsonb then return invalid;end if;
    -- 새 서비스에서는 보관 중인 사진만 10장으로 제한한다. 이미 처리된 후기는 계속 남겨 둔다.
    if (select count(*) from ht_care.receipts where owner=u.id and (not service_group or sealed is not null))>=10
      then return slow;end if;
    photo:=decode(args->>'pixels','base64');
    if photo is null or octet_length(photo)<> (args->>'width')::int*(args->>'height')::int then return invalid;end if;
    fp:=encode(sha256(photo),'hex');
    if exists(select 1 from ht_care.receipts where owner=u.id and fingerprint=fp) then return conflict;end if;
    insert into ht_care.receipts(owner,expires,width,height,sealed,fingerprint,consent)
      values(u.id,least(lab.until_at,now_at+interval '24 hours'),(args->>'width')::int,(args->>'height')::int,
        ht_care.seal(photo),fp,'private-sensitive-mask-1') returning * into r;
    return jsonb_build_object('id',r.id);
  end if;
  if op in ('queue','inspect','decide') then
    if not is_reviewer then return forbidden;end if;
    if op='queue' then
      select coalesce(jsonb_agg(jsonb_build_object('id',t.id,'choice',t.choice,
        'created',floor(extract(epoch from t.created)*1000)) order by t.created),'[]') into result
        from ht_care.receipts t join ht_care.members m on m.id=t.owner
        where m.scope=lab.scope and m.id<>u.id and t.state='pending' and t.expires>now_at;
      return jsonb_build_object('items',result);
    end if;
    select t.* into r from ht_care.receipts t join ht_care.members m on m.id=t.owner
      where t.id=(args->>'id')::uuid and m.scope=lab.scope and m.id<>u.id
        and t.state='pending' and t.expires>now_at for update of t;
    if not found then return missing;end if;
    if op='decide' then
      if r.inspected_by is distinct from u.id or r.ticket_session is distinct from u.session_hash
        or r.ticket_hash is null or r.ticket_hash is distinct from (args->>'ticket')
        or r.inspected_at<=now_at-interval '3 minutes' or args->'checked' is distinct from 'true'::jsonb
        then return forbidden;end if;
      if (args->>'state') not in ('approved','rejected') or
        ((args->>'state'='rejected')<>(args->>'reason' is not null)) then return invalid;end if;
      if args->>'state'='approved' and exists(
        select 1 from ht_care.receipts t join ht_care.members m on m.id=t.owner where m.scope=lab.scope
        and t.state='approved' and t.fingerprint=r.fingerprint) then return conflict;end if;
      -- 검수가 끝나면 사진을 즉시 비우고 허용된 경험 문장 번호와 처리 이력만 남긴다.
      update ht_care.receipts set state=args->>'state',reason=(args->>'reason')::smallint,decided_at=now_at,
        sealed=null,ticket_hash=null,ticket_session=null where id=r.id;
      return ok;
    end if;
    if args->>'ticket' is null then return invalid;end if;
    update ht_care.receipts set inspected_by=u.id,inspected_at=now_at,ticket_hash=args->>'ticket',
      ticket_session=u.session_hash where id=r.id;
  else
    select * into r from ht_care.receipts where owner=u.id and id=(args->>'id')::uuid for update;
    if not found then return missing;end if;
    if op='remove' then
      delete from ht_care.receipts where id=r.id;
      return ok;
    end if;
    if r.expires<=now_at or r.sealed is null then return missing;end if;
    if op='feedback' then
      if r.state<>'private' then return conflict;end if;
      if args->'share' is distinct from 'true'::jsonb or args->>'choice' is null then return invalid;end if;
      update ht_care.receipts set state='pending',choice=(args->>'choice')::smallint,shared_at=now_at where id=r.id;
      return ok;
    end if;
    if op<>'photo' then return invalid;end if;
  end if;
  -- 본인 또는 검수 권한을 확인한 요청에만 이미지 픽셀을 한 번 돌려준다.
  return jsonb_build_object('pixels',replace(encode(ht_care.open_photo(r.sealed),'base64'),chr(10),''),
    'width',r.width,'height',r.height);
end $$;
revoke all on function public.ht_care_call(text,jsonb) from public,anon,authenticated;
grant execute on function public.ht_care_call(text,jsonb) to service_role;
