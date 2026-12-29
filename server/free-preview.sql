-- 신규 시험 프로젝트 한 곳에서 한 번만 실행한다. 실 사용자와 파일을 받는 열이 없다.
begin;
create schema ht_sandbox;
revoke all on schema ht_sandbox from public, anon, authenticated;
grant usage on schema ht_sandbox to service_role;
create table ht_sandbox.members (
  id uuid primary key default gen_random_uuid(),
  username text not null unique check (username in ('qa_one','qa_two','qa_staff')),
  salt text not null check (salt ~ '^[0-9a-f]{32}$'),
  verifier text not null check (verifier ~ '^[0-9a-f]{64}$'),
  expires timestamptz not null default (now()+interval '24 hours')
);
create table ht_sandbox.sessions (
  hash text primary key check (hash ~ '^[0-9a-f]{64}$'),
  owner uuid not null references ht_sandbox.members on delete cascade,
  expires timestamptz not null default (now()+interval '1 hour')
);
-- 가상 이미지 하나만 쓴다. 원본, OCR 문장, 실제 금액은 전송하지 않는다.
create table ht_sandbox.trials (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null unique references ht_sandbox.members on delete cascade,
  created timestamptz not null default now(),
  expires timestamptz not null default (now()+interval '24 hours'),
  consent text not null default 'synthetic-v1',
  submitted timestamptz,
  choice smallint check (choice between 0 and 3),
  state text check(state in ('pending','approved','rejected')),
  reason smallint check(reason between 0 and 3),
  checked_by uuid references ht_sandbox.members on delete set null,
  inspected timestamptz,
  decided timestamptz,
  check ((choice is null)=(state is null))
);
revoke all on all tables in schema ht_sandbox from public,anon,authenticated;
grant select,insert,update,delete on all tables in schema ht_sandbox to service_role;
alter table ht_sandbox.members enable row level security;
alter table ht_sandbox.sessions enable row level security;
alter table ht_sandbox.trials enable row level security;
create policy backend_only on ht_sandbox.members for all to service_role using (true) with check (true);
create policy backend_only on ht_sandbox.sessions for all to service_role using (true) with check (true);
create policy backend_only on ht_sandbox.trials for all to service_role using (true) with check (true);

-- 24시간이 지나면 조회를 막고, 다음 요청에서도 만료된 기록을 정리한다.
create function ht_sandbox.expire() returns void language sql security invoker set search_path='' as $$
  delete from ht_sandbox.sessions where expires<=now();
  delete from ht_sandbox.trials where expires<=now();
  delete from ht_sandbox.members where expires<=now();
$$;
revoke all on function ht_sandbox.expire() from public,anon,authenticated;
grant execute on function ht_sandbox.expire() to service_role;

-- 계정 삭제 시 연결된 세션과 검수 기록을 빠르게 찾는다.
create index if not exists sessions_owner_idx on ht_sandbox.sessions(owner);
create index if not exists trials_checked_by_idx on ht_sandbox.trials(checked_by);

-- 서버 전용 함수. 공개 키 또는 일반 로그인으로는 호출할 수 없다.
create or replace function public.ht_trial(op text,args jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
  uid uuid := (args->>'owner')::uuid;
  rid uuid := (args->>'id')::uuid;
  reviewer uuid := (args->>'reviewer')::uuid;
  result jsonb;
begin
  perform ht_sandbox.expire();
  case op
    when 'ready' then return to_jsonb('ht-synthetic-2'::text);
    when 'user' then
      select jsonb_build_object('id',id,'salt',salt,'verifier',verifier)
        into result from ht_sandbox.members where username=args->>'name' and expires>now();
    when 'signup', 'session' then
      -- 계정과 첫 세션이 모두 저장되거나 둘 다 저장되지 않는다. 이름 재조회로 다른 계정에 로그인하지 않는다.
      if op='signup' then
        insert into ht_sandbox.members(username,salt,verifier)
        values(args->>'name',args->>'salt',args->>'verifier')
        on conflict (username) do nothing returning id into uid;
        if not found then return 'false'::jsonb; end if;
      end if;
      insert into ht_sandbox.sessions(hash,owner,expires)
        select args->>'hash',id,least(expires,now()+interval '1 hour')
        from ht_sandbox.members where id=uid and expires>now();
      if not found then return 'false'::jsonb; end if;
      delete from ht_sandbox.sessions where hash=args->>'previous';
      return 'true'::jsonb;
    when 'current' then
      select jsonb_build_object('id',m.id,'username',m.username) into result
      from ht_sandbox.members m join ht_sandbox.sessions s on s.owner=m.id
      where s.hash=args->>'hash' and s.expires>now() and m.expires>now();
    when 'active' then
      select coalesce(jsonb_agg(jsonb_build_object('hash',s.hash)),'[]') into result
      from ht_sandbox.sessions s join ht_sandbox.members m on s.owner=m.id
      where m.username=args->>'name' and s.expires>now() and m.expires>now();
    when 'logout' then
      delete from ht_sandbox.sessions where hash=args->>'hash';
      return 'true'::jsonb;
    when 'withdraw' then
      delete from ht_sandbox.members where id=uid and expires>now() and exists(
        select 1 from ht_sandbox.sessions where owner=uid and hash=args->>'hash' and expires>now());
      return to_jsonb(found);
    when 'save' then
      insert into ht_sandbox.trials(owner,expires)
      select uid,least(expires,now()+interval '24 hours') from ht_sandbox.members where id=uid
      on conflict do nothing returning to_jsonb(id) into result;
    when 'list' then
      select coalesce(jsonb_agg(jsonb_build_object('id',id,'created',floor(extract(epoch from created)*1000),
        'expires',floor(extract(epoch from expires)*1000),'state',state,'choice',choice,'reason',reason)),'[]')
        into result from ht_sandbox.trials where owner=uid and expires>now();
    when 'photo' then
      return to_jsonb(exists(select 1 from ht_sandbox.trials where owner=uid and id=rid and expires>now()));
    when 'remove' then
      delete from ht_sandbox.trials where owner=uid and id=rid;
      return to_jsonb(found);
    when 'submit' then
      update ht_sandbox.trials set choice=(args->>'choice')::smallint,submitted=now(),state='pending',consent='synthetic-share-v1'
      where owner=uid and id=rid and state is null and expires>now() and args->'agreed'='true'::jsonb;
      return to_jsonb(found);
    when 'queue' then
      select coalesce(jsonb_agg(jsonb_build_object('id',id,'choice',choice,'expires',floor(extract(epoch from expires)*1000)) order by submitted),'[]')
      into result from ht_sandbox.trials where owner<>reviewer and state='pending' and expires>now();
    when 'inspect' then
      update ht_sandbox.trials set checked_by=reviewer,inspected=now()
      where id=rid and state='pending' and owner<>reviewer and expires>now();
      return to_jsonb(found);
    when 'decide' then
      update ht_sandbox.trials set state=args->>'state',decided=now(),reason=(args->>'reason')::smallint
      where id=rid and state='pending' and checked_by=reviewer and owner<>reviewer
        and inspected>now()-interval '10 minutes' and expires>now()
        and ((args->>'state'='approved' and args->>'reason' is null)
          or (args->>'state'='rejected' and args->>'reason' is not null));
      return to_jsonb(found);
    when 'published' then
      select coalesce(jsonb_agg(jsonb_build_object('choice',choice) order by decided desc),'[]')
      into result from ht_sandbox.trials where state='approved' and expires>now();
    else raise exception 'Unknown operation';
  end case;
  return coalesce(result,'null'::jsonb);
end
$$;
revoke all on function public.ht_trial(text,jsonb) from public,anon,authenticated;
grant execute on function public.ht_trial(text,jsonb) to service_role;
commit;
