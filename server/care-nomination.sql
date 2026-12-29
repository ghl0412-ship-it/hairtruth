-- 등록 코드는 지정 시점의 로그인에만 유효하다. 같은 아이디로 다시 가입해도 승계되지 않는다.
-- 기존 시험 시작 시 미리 지정한 가상 계정도 첫 로그인 종료 시 같은 규칙을 따른다.
create function ht_care.cancel_nomination() returns trigger
language plpgsql set search_path='' as $$
begin
  if tg_op='UPDATE' and new.session_hash is not distinct from old.session_hash
     and new.handle=old.handle and new.scope=old.scope then return null;end if;
  update ht_care.runs set reviewer_proof=null,reviewer_handle=null,proof_until=clock_timestamp()
    where scope=old.scope and reviewer_handle=old.handle;
  return null;
end $$;
revoke all on function ht_care.cancel_nomination() from public,anon,authenticated,service_role;
create trigger end_nomination after delete or update of session_hash,handle,scope on ht_care.members
  for each row execute function ht_care.cancel_nomination();

-- 관리 콘솔(소유자)에서만 실행한다. 계정·그룹을 잠가 가입/탈퇴와 동시에 권한이 바뀌지 않게 한다.
create function ht_care.nominate(g text, candidate uuid, proof text) returns boolean
language plpgsql security invoker set search_path='' as $$
declare
  lab ht_care.runs%rowtype;
  m ht_care.members%rowtype;
begin
  select * into lab from ht_care.runs where scope=g and until_at>clock_timestamp() for update;
  if not found or proof is null or proof!~'^[0-9a-f]{64}$' or proof=g
     or (lab.reviewer_proof is not null and lab.proof_until>clock_timestamp()) then return false;end if;
  select * into m from ht_care.members where scope=g and id=candidate
    and session_until>clock_timestamp() for update;
  if not found or exists(select 1 from ht_care.factors f join ht_care.members a on a.id=f.member
     where a.scope=g) then return false;end if;
  update ht_care.runs set reviewer_proof=proof,reviewer_handle=m.handle,
    proof_until=least(m.session_until,lab.until_at,clock_timestamp()+interval '10 minutes') where scope=g;
  return true;
end $$;

-- 기기 분실 시 지정한 그룹의 등록 대기·인증 앱·열려 있는 검수표를 한 번에 해제한다.
create function ht_care.revoke_reviewer(g text) returns boolean
language plpgsql security invoker set search_path='' as $$
begin
  update ht_care.runs set reviewer_proof=null,reviewer_handle=null,proof_until=clock_timestamp() where scope=g;
  if not found then return false;end if;
  delete from ht_care.factors f using ht_care.members m where m.scope=g and f.member=m.id;
  return true;
end $$;
revoke all on function ht_care.nominate(text,uuid,text),ht_care.revoke_reviewer(text)
  from public,anon,authenticated,service_role;
