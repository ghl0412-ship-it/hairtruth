-- PC 안에서 이번 연습을 위해 막 만든 빈 DB에서만 쓴다. 기존 회원 자료나 운영 DB에는 설치하지 않는다.
begin;
do $$begin
  if current_user<>'htdemo' or inet_client_addr() is not null or exists(select from ht_care.runs)
    then raise exception 'fresh local practice only';end if;
end$$;

-- 질문과 답변에 각각 글 번호를 준다. 탈퇴하면 본인 글을, 질문을 지우면 그 아래 답변까지 지운다.
create table ht_care.practice_posts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references ht_care.members(id) on delete cascade,
  question_id uuid references ht_care.practice_posts(id) on delete cascade,
  topic text check(topic in ('비용·가격','모발이식','약물치료','두피관리','여성탈모','기타')),
  sealed bytea not null,
  agreed_at timestamptz not null default clock_timestamp(),
  check((question_id is null)=(topic is not null))
);
create index practice_replies on ht_care.practice_posts(question_id,agreed_at);
create index practice_authors on ht_care.practice_posts(owner_id);
alter table ht_care.practice_posts enable row level security;
revoke all on ht_care.practice_posts from public,anon,authenticated,service_role;

-- 기존 요청 횟수 검사를 지난 다음에만 이 함수가 호출된다. 회원·영수증·후기 요청은 원래 함수로 보낸다.
alter function ht_care_ops.with_display(text,jsonb) rename to before_questions;
create function ht_care_ops.with_display(op text,args jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
  grp text:=args->>'scope';
  actor uuid;
  owner_found uuid;
  target uuid;
  status_result jsonb;
  items jsonb;
  written text;
  simple text;
  category text;
  invalid constant jsonb:='{"error":"invalid"}';
begin
  if op not in ('questions','ask','answer','removePost') then
    return ht_care_ops.before_questions(op,args);
  end if;

  -- 조회도 로그인 확인을 거친다. 원래 검수자 잠금과 인증 만료 규칙을 그대로 사용한다.
  status_result:=ht_care.member_call('status',args);
  if status_result?'error' then return status_result;end if;
  select m.id into actor from ht_care.members m join ht_care.runs g on g.scope=m.scope
    where g.scope=grp and g.service and g.until_at>clock_timestamp()
      and m.session_hash=args->>'session' and m.session_until>clock_timestamp();
  if not found then return '{"error":"denied"}';end if;

  if op='questions' then
    -- 같은 연습 그룹의 글만 읽는다. 작성자 번호 대신 본인 글인지 여부만 내보낸다.
    select coalesce(jsonb_agg(jsonb_build_object(
      'id',q.id,'topic',q.topic,'text',convert_from(ht_care.open_photo(q.sealed),'UTF8'),
      'mine',q.owner_id=actor,'answers',(
        select coalesce(jsonb_agg(jsonb_build_object(
          'id',a.id,'text',convert_from(ht_care.open_photo(a.sealed),'UTF8'),'mine',a.owner_id=actor)
          order by a.agreed_at,a.id),'[]'::jsonb)
        from ht_care.practice_posts a join ht_care.members am on am.id=a.owner_id
        where a.question_id=q.id and am.scope=grp
      )) order by q.agreed_at desc,q.id),'[]'::jsonb)
      into items from ht_care.practice_posts q join ht_care.members qm on qm.id=q.owner_id
      where q.question_id is null and qm.scope=grp;
    return jsonb_build_object('items',items);
  end if;

  if op in ('answer','removePost') then
    -- 다른 그룹의 글은 존재 여부도 알리지 않는다. 답변 아래에는 다시 답변을 달 수 없다.
    if coalesce(args->>'id','')!~'^[a-f0-9]{8}-([a-f0-9]{4}-){3}[a-f0-9]{12}$' then return invalid;end if;
    select p.id,p.owner_id into target,owner_found from ht_care.practice_posts p
      join ht_care.members m on m.id=p.owner_id where m.scope=grp and p.id=(args->>'id')::uuid
      and (op='removePost' or p.question_id is null) for update of p;
    if not found then return '{"error":"missing"}';end if;
  end if;
  if op='removePost' then
    -- 타인 글은 인증 앱 확인을 마치고 아직 검수 권한이 살아 있는 사람만 지울 수 있다.
    if actor<>owner_found and (status_result @> '{"reviewer":true,"canVerify":true}'::jsonb) is not true
      then return '{"error":"forbidden"}';end if;
    delete from ht_care.practice_posts where id=target;
    return '{"ok":true}';
  end if;

  -- 화면의 입력 검사를 거치지 않은 요청에도 주제와 공개 동의를 다시 확인한다.
  if args->'consent' is distinct from 'true'::jsonb or jsonb_typeof(args->'text') is distinct from 'string'
    then return invalid;end if;
  if op='ask' then
    category:=args->>'topic';
    if category is null or category not in ('비용·가격','모발이식','약물치료','두피관리','여성탈모','기타')
      then return invalid;end if;
  end if;
  -- 글의 앞뒤 공백만 지운다. 연락처, 링크, 태그, 숨은 문자와 긴 번호는 저장 전에 차단한다.
  written:=btrim(args->>'text',E' \t\r\n');
  simple:=normalize(written,NFKC);
  if char_length(written) not between 1 and 300 or simple !~ '[^[:space:]]'
    or replace(simple,E'\n','') ~ '[[:cntrl:]]'
    or simple ~ U&'[\007f-\009f\00ad\061c\180e\200b-\200f\202a-\202e\2060-\206f\feff]'
    or simple ~* '[<>@]|(https?|ftp|tel|mailto|javascript|data)[[:space:]]*:|www[[:space:]]*\.'
    or simple ~* '[a-z0-9가-힣-][[:space:]]*\.[[:space:]]*([a-z]{2,63}|한국)'
    or simple ~* '([0-9][[:space:].()+-]*){8}|([0-9]{1,3}\.){3}[0-9]{1,3}|[a-f0-9]{32}'
    then return invalid;end if;
  -- 후기와 같은 저장 방식을 사용해 글 원문은 암호화해서 보관한다.
  insert into ht_care.practice_posts(owner_id,question_id,topic,sealed)
    values(actor,target,category,ht_care.seal(convert_to(written,'UTF8')));
  return '{"ok":true}';
end $$;
-- 기존 회원 요청을 통하지 않고 글 목록이나 내부 함수를 직접 여는 길은 허용하지 않는다.
revoke all on function ht_care_ops.with_display(text,jsonb),ht_care_ops.before_questions(text,jsonb)
  from public,anon,authenticated,service_role;
commit;
