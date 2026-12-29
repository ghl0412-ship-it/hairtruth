-- 서울 시험 프로젝트의 가상 계정만 사용한다. 종료하거나 중간 오류가 나면 이 검사에서 만든 자료는 전부 롤백된다.
do $test$
declare
  g text:=encode(extensions.gen_random_bytes(32),'hex');
  name1 text:=encode(extensions.gen_random_bytes(32),'hex');
  v text:=encode(extensions.gen_random_bytes(32),'hex');
  s text:=encode(extensions.gen_random_bytes(32),'hex');
  p text:=encode(extensions.gen_random_bytes(32),'hex');
  u text:=encode(extensions.gen_random_bytes(32),'hex');
  rotated text:=encode(extensions.gen_random_bytes(32),'hex');
  base jsonb:=jsonb_build_object('scope',g,'purpose','signup','agreed',true,'salt',substr(v,1,32),'verifier',v,'newRecovery',p);
  actor jsonb:=jsonb_build_object('scope',g,'session',s);
  author jsonb:=jsonb_build_object('scope',g,'session',u);
  target uuid;
  rid uuid;
  totp text;
  setup bytea;
  ok constant jsonb:='{"ok":true}';
begin
  begin
    insert into ht_care.runs(scope) values(g);
    if public.ht_care_call('signup',base||jsonb_build_object('handle',name1,'next',s)) is distinct from ok then raise exception 'signup';end if;
    select id into strict target from ht_care.members where scope=g;
    if not ht_care.nominate(g,target,p) then raise exception 'nominate';end if;
    perform public.ht_care_call('prepare',actor||'{"purpose":"withdraw"}'::jsonb);
    if public.ht_care_call('withdraw',actor||jsonb_build_object('purpose','withdraw','verifier',v)) is distinct from ok then raise exception 'withdraw';end if;
    if public.ht_care_call('signup',base||jsonb_build_object('handle',name1,'next',s)) is distinct from ok then raise exception 'rejoin';end if;
    if public.ht_care_call('claim',actor||jsonb_build_object('proof',p))->>'error' is distinct from 'forbidden' then raise exception 'stale proof';end if;
    if ht_care.nominate(g,target,p) then raise exception 'stale account';end if;
    select id into strict target from ht_care.members where scope=g;
    if not ht_care.nominate(g,target,p) then raise exception 'reissue';end if;
    setup:=decode(public.ht_care_call('claim',actor||jsonb_build_object('proof',p))->>'setup','hex');
    if setup is null or public.ht_care_call('queue',actor)->>'error' is distinct from 'forbidden' then raise exception 'setup';end if;
    totp:=ht_care.otp(setup,floor(extract(epoch from clock_timestamp())/30)::bigint);
    if public.ht_care_call('verify',actor||jsonb_build_object('otp',totp,'next',rotated)) is distinct from ok then raise exception 'otp';end if;
    actor:=jsonb_build_object('scope',g,'session',rotated);
    if public.ht_care_call('signup',base||jsonb_build_object('handle',u,'next',u)) is distinct from ok then raise exception 'author';end if;
    rid:=(public.ht_care_call('upload',author||jsonb_build_object('width',200,'height',200,'pixels',encode(decode(repeat('71',40000),'hex'),'base64'),'agreed',true))->>'id')::uuid;
    if rid is null or public.ht_care_call('feedback',author||jsonb_build_object('id',rid,'share',true,'choice',1)) is distinct from ok then raise exception 'upload';end if;
    if public.ht_care_call('feed',author)->'choices' is distinct from '[]'::jsonb then raise exception 'early publish';end if;
    if not (public.ht_care_call('inspect',actor||jsonb_build_object('id',rid,'ticket',p))?'pixels') then raise exception 'inspect';end if;
    if public.ht_care_call('decide',actor||jsonb_build_object('id',rid,'ticket',p,'checked',true,'state','approved')) is distinct from ok then raise exception 'approve';end if;
    if public.ht_care_call('feed',author)->'choices' is distinct from '[1]'::jsonb or exists(select 1 from ht_care.receipts where id=rid and sealed is not null) then raise exception 'retention';end if;
    perform ht_care.revoke_reviewer(g);
    if public.ht_care_call('queue',actor)->>'error' is distinct from 'forbidden' then raise exception 'revocation';end if;
    raise exception using errcode='XH001',message='discard simulated rows';
  exception when sqlstate 'XH001' then null;
  end;
  if exists(select 1 from ht_care.runs where scope=g) then raise exception 'cleanup';end if;
end $test$;
select true as sandbox_flow_rolled_back;
