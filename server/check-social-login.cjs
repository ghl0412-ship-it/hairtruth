'use strict';
// 외부 서비스와 통신하지 않는다. 실제 회원 API는 로컬 임시 DB와 한 번만 응답하는 가상 제공자에 연결한다.
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {pgTest}=require('./pg-test.cjs');
const {schema}=require('./prepare-release.cjs');
const {hosted}=require('./hosted-member.mjs');
const random=()=>crypto.randomBytes(32).toString('hex');
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
const project='bbbbbbbbbbbbbbbbbbbb',base='https://'+project+'.supabase.co',origin='https://hairtruth.kr';
const endpoint=base+'/functions/v1/ht-member?forceFunctionRegion=ap-northeast-2';
const serverKey='sb_secret_'+random(),socialKey=random(),subject=random(),password=random();
const env={HT_PROJECT:project,SB_REGION:'ap-northeast-2',HT_RELEASE:'approved-v1',HT_INTAKE:'open',
  SUPABASE_URL:base,HT_TRUSTED_IP_HEADER:'x-verified-ip',SUPABASE_SECRET_KEYS:JSON.stringify({default:serverKey}),
  HT_SCOPE_KEY:random()};
const scope=hash(env.HT_SCOPE_KEY),providers=['naver','kakao','google'];
const param=value=>"convert_from(decode('"+Buffer.from(value).toString('hex')+"','hex'),'UTF8')";
let phase='임시 DB 준비';

async function check(){
  const db=pgTest(),pending=new Map(),remote=[];
  let ip=1,exchanges=0,app='first';
  // 서버 역할에는 허용한 함수 한 개만 쓴다. 점검용 조회는 별도로 실행한다.
  function read(sql){
    const raw=db.exec("set role service_role;select encode(convert_to(("+sql+")::text,'UTF8'),'hex') as answer;");
    return JSON.parse(Buffer.from(raw.match(/answer = "([0-9a-f]+)"/)[1],'hex').toString());
  }
  const transport=async(url,options)=>{
    if(url!==base+'/rest/v1/rpc/ht_member_request'){remote.push('차단');throw Error('외부 통신 차단')}
    assert.equal(options.headers.apikey,serverKey);
    const {op,args,source}=JSON.parse(options.body);
    // 앱의 고유 번호, 비밀번호, 비밀키, 인증 코드가 DB 요청에 실리지 않는다.
    for(const secret of [serverKey,socialKey,subject,password,'test/authorization-code'])
      assert.ok(!options.body.includes(secret));
    return Response.json(read('public.ht_member_request('+param(op)+','+param(JSON.stringify(args))+'::jsonb,'+param(source)+')'));
  };
  // 같은 사용자가 서로 다른 제공자에서 같은 번호를 받는 상황도 검사한다.
  const factory=()=>({
    providers,clientId:p=>p+'-'+app,
    start:async options=>{
      const {state,nonce,verifier}=options;
      assert.equal(new Set([state,nonce,verifier]).size,3);
      pending.set(state,options);
      return 'https://test.invalid/login?state='+state;
    },
    finish:async({code,...options})=>{
      exchanges++;
      assert.deepEqual(pending.get(options.state),options);
      pending.delete(options.state);
      if(code!=='test/authorization-code')throw Error('인증 거절');
      return subject;
    }
  });
  const handler=hosted(name=>env[name],transport,factory);
  async function call(data,status=200){
    const response=await handler(new Request(endpoint,{method:'POST',headers:{
      origin,'content-type':'application/json','x-verified-ip':'192.0.2.'+ip},body:JSON.stringify(data)}));
    assert.equal(response.status,status);
    assert.equal(response.headers.get('cache-control'),'no-store');
    const text=await response.text();
    for(const secret of [serverKey,env.HT_SCOPE_KEY,socialKey,subject,password,'test/authorization-code'])
      assert.ok(!text.includes(secret));
    return JSON.parse(text);
  }
  const register=username=>call({action:'signup',username,password,terms:true,privacy:true,
    ageBand:'adult',guardianDeclared:false,notice:'member-2'},201);
  const list=token=>call({action:'socialList',token});
  const start=async(provider,user=null,status=200)=>{
    const browserKey=random(),purpose=user?'link':'login';
    const fields={provider,purpose,browserKey,...(user?{token:user.token}:{})};
    const answer=await call({action:'socialStart',...fields,...(user?{password,confirm:true}:{})},status);
    if(status!==200)return;
    assert.equal(new URL(answer.url).searchParams.get('state'),answer.state);
    assert.ok(!answer.url.includes(browserKey));
    return {action:'socialFinish',...fields,state:answer.state,code:'test/authorization-code'};
  };
  const unlink=(user,provider)=>call({action:'socialUnlink',provider,token:user.token,confirm:true,password});
  try{
    db.exec("create schema extensions;create extension pgcrypto with schema extensions;create schema vault;"+
      "create table vault.decrypted_secrets(decrypted_secret text,name text unique);"+
      "create function vault.create_secret(text,text) returns void language sql as $$insert into vault.decrypted_secrets values($1,$2);$$;");
    db.exec("set ht.install_target='fresh-member-v1';"+schema('individual'));
    db.exec("select ht_care_ops.initialize('"+scope+"');");
    for(const role of ['anon','authenticated','service_role']){
      assert.throws(()=>db.exec('set role '+role+';select * from ht_care_ops.social_links;'),/42501/);
      assert.throws(()=>db.exec('set role '+role+';select * from ht_care_ops.social_pending;'),/42501/);
    }
    phase='미설정·미연결·명시적 동의';
    assert.deepEqual(await list(),{providers:[],linked:[]});
    await start('google',null,503);
    env.HT_SOCIAL_KEY=socialKey;
    assert.deepEqual(await list(),{providers,linked:[]});
    await call(await start('google'),404);
    // 일반 회원 API는 계정 표를 직접 읽지 못하므로, 검사 관리자가 임시 DB 안에서만 개수를 확인한다.
    db.exec("do $$begin if exists(select 1 from ht_care.members) then raise exception 'unexpected member';end if;end$$;");
    const a=await register('test_one'),b=await register('test_two');
    const attempt={action:'socialStart',provider:'google',purpose:'link',token:a.token,browserKey:random(),password,confirm:true};
    await call({...attempt,confirm:false},400);
    await call({...attempt,password:random()},400);
    await call({...attempt,subject},400);
    env.HT_INTAKE='closed';
    await call(attempt,503);
    env.HT_INTAKE='open';
    console.log('PASS 기본 꺼짐, 자동 가입·사용자 번호 주입·동의 생략·암호 오류·점검 중 연결 차단');
    phase='시작한 탭과 계정에만 연결';
    const ticket=await start('google',a),before=exchanges;
    await call({...ticket,browserKey:random()},403);
    await call({...ticket,provider:'kakao'},403);
    await call({...ticket,token:b.token},403);
    await call({...ticket,purpose:'login',token:undefined},403);
    assert.equal(exchanges,before);
    assert.deepEqual(await call(ticket),{ok:true});
    await call(ticket,403);
    assert.equal(exchanges,before+1);
    await call(await start('google',b),409);
    await start('google',a,409);
    assert.deepEqual((await list(a.token)).linked,['google']);
    assert.deepEqual((await list(b.token)).linked,[]);
    console.log('PASS 다른 탭·제공자·계정·목적 차단, 한 번만 교환, 같은 외부 계정 중복 연결 차단');

    phase='제공자와 앱 구분 및 기존 세션 교체';
    ip++;
    await call(await start('kakao',b));
    await call(await start('naver',a));
    assert.deepEqual((await list(a.token)).linked,['naver','google']);
    app='another';
    await call(await start('google'),404);
    app='first';
    const login=await start('google');
    // 같은 인증 응답이 두 번 연달아 들어와도 한 번만 세션을 만든다.
    const exchangeCount=exchanges;
    const attempts=await Promise.all([login,login].map(async data=>{
      const response=await handler(new Request(endpoint,{method:'POST',headers:{
        origin,'content-type':'application/json','x-verified-ip':'192.0.2.'+ip},body:JSON.stringify(data)}));
      return {status:response.status,body:await response.json()};
    }));
    assert.deepEqual(attempts.map(t=>t.status).sort(),[200,403]);
    assert.equal(exchanges,exchangeCount+1);
    const signed=attempts.find(t=>t.status===200).body;
    assert.ok(signed.token&&signed.token!==a.token);
    await call(login,403);
    await call({action:'status',token:a.token},401);
    assert.equal((await call({action:'status',token:signed.token})).reviewer,false);
    assert.deepEqual((await list(signed.token)).linked,['naver','google']);
    await call({action:'queue',token:signed.token},403);
    console.log('PASS 네이버·카카오·구글 가상 연결, 앱 구분, 기존 로그인 무효화와 검수 권한 차단');
    phase='만료·취소와 실패 후 재사용 금지';
    const expiring=await start('kakao');
    db.exec("update ht_care_ops.social_pending set expires=clock_timestamp()-interval '1 second';");
    await call(expiring,403);
    db.exec("select ht_care_ops.cleanup();");
    assert.throws(()=>db.exec("set role service_role;select ht_care_ops.social('socialList','{}');"),/42501/);
    const rejected=await start('kakao');
    await call({...rejected,code:'rejected'},403);
    await call(rejected,403);
    const stale=await start('naver');
    await unlink(signed,'naver');
    await call(stale,404);
    assert.deepEqual((await list(signed.token)).linked,['google']);
    console.log('PASS 기한 만료·인증 실패 재사용·해제 후 로그인 차단');
    phase='검수자로 지정된 회원은 기존 로그인만 허용';
    ip++;
    const awaiting=await start('google');
    const proof=random();
    db.exec("select ht_care.nominate('"+scope+"',id,'"+hash(proof)+"') from ht_care.members where handle='"+
      hash('id:test_one')+"';");
    // 로그인 도중에 검수자로 지정된 경우도 완료 시 다시 검사하고 기존 세션은 그대로 둔다.
    await call(awaiting,403);
    await start('naver',signed,403);
    await call({action:'claim',token:signed.token,proof});
    await call(await start('google'),403);
    await start('naver',signed,403);
    db.exec("select ht_care.revoke_reviewer('"+scope+"');");
    assert.equal((await call({action:'status',token:signed.token})).reviewer,false);
    console.log('PASS 진행 중 검수자로 지명된 계정·인증 앱 등록 계정에는 간편 로그인과 추가 연결 차단');
    phase='비밀번호 재설정과 탈퇴';
    ip++;
    const unfinished=await start('naver',b);
    await call({action:'reset',username:'test_two',recovery:b.recovery,password:random()});
    await call(unfinished,401);
    await call(await start('kakao'),404);
    await call({action:'withdraw',token:signed.token,password});
    await call(await start('google'),404);
    // 연습 자료만 있는 DB에서 탈퇴·복구 이후 연결과 진행 중 요청이 남지 않았는지 확인한다.
    db.exec("do $$begin if exists(select 1 from ht_care_ops.social_links) or "+
      "exists(select 1 from ht_care_ops.social_pending where member is not null) then raise exception 'not empty';end if;end$$;");
    assert.deepEqual(remote,[]);
    console.log('PASS 복구 시 연결 재확인, 탈퇴·진행 중 연결 정리, 실제 외부 요청 0건');
  }finally{db.close()}
}
check().catch(error=>{
  // 서버 응답이나 회원 정보를 출력하지 않는다. 중단된 검사와 줄 번호만 남긴다.
  console.error('간편 로그인 점검 중단',phase,error.name,error.stack?.match(/check-social-login\.cjs:\d+/g),
    error.message.match(/시험 DB 실행 실패 \([^)]*\)/)?.[0]||'',
    Number.isInteger(error.actual)?[error.actual,error.expected]:'');
  process.exitCode=1;
});
