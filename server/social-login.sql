-- 운영 후보의 추가 로그인 수단이다. 외부 계정으로 회원을 새로 만들거나 이메일로 합치지 않는다.
-- 회원 한 명당 같은 제공자는 하나만 연결하며, 같은 외부 계정을 다른 회원이 가져갈 수 없다.
create table ht_care_ops.social_links(
  scope text not null references ht_care.runs on delete cascade,
  member uuid not null references ht_care.members on delete cascade,
  provider text not null check(provider in ('naver','kakao','google')),
  subject_hash text not null check(subject_hash~'^[0-9a-f]{64}$'),
  linked_at timestamptz not null default clock_timestamp(),
  primary key(member,provider),unique(scope,provider,subject_hash)
);

-- 외부 인증을 시작한 탭만 5분 안에 한 번 완료할 수 있다. 원본 인증 코드와 외부 토큰은 저장하지 않는다.
create table ht_care_ops.social_pending(
  state_hash text primary key check(state_hash~'^[0-9a-f]{64}$'),
  scope text not null references ht_care.runs on delete cascade,
  provider text not null check(provider in ('naver','kakao','google')),
  purpose text not null check(purpose in ('login','link')),
  binding text not null check(binding~'^[0-9a-f]{64}$'),
  member uuid references ht_care.members on delete cascade,
  session_hash text,
  permit text check(permit~'^[0-9a-f]{64}$'),
  expires timestamptz not null,
  check((purpose='link')=(member is not null) and (purpose='link')=(session_hash is not null)),
  unique(member,provider)
);
create index social_pending_expiry on ht_care_ops.social_pending(expires);
alter table ht_care_ops.social_links enable row level security;
alter table ht_care_ops.social_pending enable row level security;
revoke all on ht_care_ops.social_links,ht_care_ops.social_pending from public,anon,authenticated,service_role;

-- 로그아웃·재로그인하면 이전 탭의 연결 요청을 취소한다. 복구 코드로 암호를 바꾸면 외부 연결도 다시 확인한다.
create function ht_care_ops.social_reset() returns trigger language plpgsql set search_path='' as $$
begin
  if new.session_hash is distinct from old.session_hash or new.verifier<>old.verifier then
    delete from ht_care_ops.social_pending where member=new.id;
  end if;
  if new.verifier<>old.verifier then
    delete from ht_care_ops.social_links where member=new.id;
  end if;
  return null;
end $$;
create trigger social_reset after update of session_hash,verifier on ht_care.members
  for each row execute function ht_care_ops.social_reset();

-- 기존 회원 API의 접속지 제한을 거친 서버 요청만 처리한다.
create function ht_care_ops.social(op text,args jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
  grp ht_care.runs%rowtype;
  person ht_care.members%rowtype;
  challenge ht_care_ops.social_pending%rowtype;
  provider_name text:=args->>'provider';
  purpose_name text:=args->>'purpose';
  bad constant jsonb:='{"error":"invalid"}';
  denied constant jsonb:='{"error":"denied"}';
  stop constant jsonb:='{"error":"forbidden"}';
  conflict constant jsonb:='{"error":"conflict"}';
  missing constant jsonb:='{"error":"missing"}';
  ok constant jsonb:='{"ok":true}';
begin
  -- 회원과 연결 정보를 같은 순서로 잠근다. 다른 창에서 해제하거나 탈퇴해도 이전 연결은 남지 않는다.
  select * into grp from ht_care.runs where scope=args->>'scope' and service for update;
  if not found or grp.until_at<=clock_timestamp() then return denied;end if;
  if op in ('socialList','socialUnlink') or purpose_name='link' then
    select * into person from ht_care.members where scope=grp.scope and session_hash=args->>'session'
      and session_until>clock_timestamp() for update;
    if not found then return denied;end if;
  end if;
  if op='socialList' then
    return jsonb_build_object('linked',coalesce((select jsonb_agg(provider order by provider)
      from ht_care_ops.social_links where member=person.id and scope=grp.scope),'[]'::jsonb));
  end if;
  if provider_name is null or provider_name not in ('google','naver','kakao') then return bad;end if;
  -- 비밀번호 준비 요청에서 시도 횟수를 먼저 올린다. 확인 전에는 연결이나 해제를 시작하지 않는다.
  if op='socialUnlink' or (op='socialStart' and purpose_name='link') then
    if args->'confirm' is distinct from 'true'::jsonb or person.attempts<1 then return stop;end if;
    if person.verifier is distinct from (args->>'verifier') then return '{"error":"password"}';end if;
    update ht_care.members set attempts=0 where id=person.id;
    if op='socialUnlink' then
      delete from ht_care_ops.social_pending where member=person.id and provider=provider_name;
      delete from ht_care_ops.social_links where member=person.id and provider=provider_name;
      return ok;
    end if;
  end if;
  if purpose_name is null or purpose_name not in ('login','link')
    or (purpose_name='login' and args?'session')
    or coalesce(args->>'state','')!~'^[0-9a-f]{64}$'
    or coalesce(args->>'binding','')!~'^[0-9a-f]{64}$' then return bad;end if;
  if op='socialStart' then
    if purpose_name='link' then
      if exists(select 1 from ht_care_ops.social_links where member=person.id and provider=provider_name)
        then return conflict;end if;
      -- 같은 제공자에서 새 연결을 열면 이전 창의 연결은 더 이상 쓸 수 없다.
      delete from ht_care_ops.social_pending where member=person.id and provider=provider_name;
    end if;
  elsif op in ('socialTake','socialComplete') then
    -- 외부 토큰 교환 전에 한 번만 예약한다. 다른 탭·다른 용도·만료된 요청은 외부로 보내지 않는다.
    if coalesce(args->>'permit','')!~'^[0-9a-f]{64}$' then return bad;end if;
    select * into challenge from ht_care_ops.social_pending where state_hash=args->>'state'
      and scope=grp.scope and binding=args->>'binding' and provider=provider_name and purpose=purpose_name
      and member is not distinct from person.id and session_hash is not distinct from person.session_hash
      and expires>clock_timestamp() for update;
    if not found then return stop;end if;
    if op='socialTake' then
      if challenge.permit is not null then return stop;end if;
      update ht_care_ops.social_pending set permit=args->>'permit' where state_hash=challenge.state_hash;
      return ok;
    end if;
    if challenge.permit is distinct from (args->>'permit') then return stop;end if;
    delete from ht_care_ops.social_pending where state_hash=challenge.state_hash;
    if coalesce(args->>'subject','')!~'^[0-9a-f]{64}$' then return bad;end if;
    if purpose_name='login' then
      select m.* into person from ht_care_ops.social_links l join ht_care.members m on m.id=l.member
        where l.scope=grp.scope and m.scope=grp.scope and l.provider=provider_name
        and l.subject_hash=args->>'subject' and l.linked_at<=challenge.expires-interval '5 minutes' for update of m;
      if not found then return missing;end if;
    end if;
  else return bad;end if;
  -- 운영자 지명 중이거나 인증 앱이 있는 계정은 기존 로그인과 검수자 인증을 거쳐야 한다.
  if person.id is not null and (person.review_until>clock_timestamp()
     or (person.handle=grp.reviewer_handle and grp.proof_until>clock_timestamp())
     or exists(select 1 from ht_care.factors where member=person.id)) then return stop;end if;
  if op='socialStart' then
    insert into ht_care_ops.social_pending(state_hash,scope,provider,purpose,binding,member,session_hash,expires)
      values(args->>'state',grp.scope,provider_name,purpose_name,args->>'binding',person.id,person.session_hash,
             clock_timestamp()+interval '5 minutes') on conflict do nothing;
    if not found then return conflict;end if;
  elsif purpose_name='link' then
    insert into ht_care_ops.social_links(scope,member,provider,subject_hash)
      values(grp.scope,person.id,provider_name,args->>'subject') on conflict do nothing;
    if not found then return conflict;end if;
  else
    -- 새 로그인은 기존 한 시간짜리 회원 세션과 같다. 검수 권한·과거 토큰은 넘기지 않는다.
    if coalesce(args->>'next','')!~'^[0-9a-f]{64}$' then return bad;end if;
    update ht_care.members set session_hash=args->>'next',session_until=least(grp.until_at,clock_timestamp()+interval '1 hour'),
      review_until=null,review_seen=null where id=person.id;
  end if;
  return ok;
end $$;
revoke all on function ht_care_ops.social(text,jsonb),ht_care_ops.social_reset() from public,anon,authenticated,service_role;
