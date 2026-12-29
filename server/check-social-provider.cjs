'use strict';
// 실제 계정, 서버 설정, 인터넷 연결을 사용하지 않는다. 로컬에서 만든 증명서와 응답만 사용한다.
const assert=require('node:assert/strict');
const {randomBytes,createHash,webcrypto}=require('node:crypto');
const fresh=()=>randomBytes(32).toString('hex');
const state=fresh(),nonce=fresh(),verifier=fresh(),code='exercise/one+time==';
const request=provider=>({provider,state,nonce,verifier,code});
const env={HT_SOCIAL_KEY:fresh(),HT_SCOPE_KEY:fresh(),HT_KAKAO_APP_ID:'54321'};
const sites={
  google:['https://accounts.google.com/o/oauth2/v2/auth','https://oauth2.googleapis.com/token','https://www.googleapis.com/oauth2/v3/certs'],
  naver:['https://nid.naver.com/oauth2.0/authorize','https://nid.naver.com/oauth2.0/token','https://openapi.naver.com/v1/nid/me'],
  kakao:['https://kauth.kakao.com/oauth/authorize','https://kauth.kakao.com/oauth/token','https://kapi.kakao.com/v1/user/access_token_info']
};
const clients={},secrets={};
for(const provider of Object.keys(sites)){
  const name='HT_'+provider.toUpperCase()+'_';
  clients[provider]=env[name+'CLIENT_ID']='test-'+provider+'-web';
  secrets[provider]=env[name+'CLIENT_SECRET']=fresh()+'+=/';
  env[name+'APPROVED']='approved-v1';
}

// 표준 서명 기능으로 이 검사에서만 쓸 구글 로그인 예시를 만든다. 개인 키는 내보내지 않는다.
async function example(){
  const algorithm={name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'};
  const pair=await webcrypto.subtle.generateKey(algorithm,false,['sign','verify']);
  const key={...await webcrypto.subtle.exportKey('jwk',pair.publicKey),kid:'test-only',use:'sig'};
  const now=Math.floor(Date.now()/1000);
  const common={iss:'https://accounts.google.com',aud:clients.google,nonce,iat:now,exp:now+1200,
    sub:'example-google-id',email:'nobody@example.invalid'};
  const pack=obj=>Buffer.from(JSON.stringify(obj)).toString('base64url');
  async function issue(fields={},header={}){
    const input=pack({alg:'RS256',kid:key.kid,...header})+'.'+pack({...common,...fields});
    const signature=await webcrypto.subtle.sign(algorithm,pair.privateKey,Buffer.from(input));
    return input+'.'+Buffer.from(signature).toString('base64url');
  }
  return {key,issue,now};
}

async function check(){
  const {socialProvider}=await import('./social-provider.mjs');
  let calls=[],replies=[];
  const transport=async(url,options)=>{
    calls.push({url,...options});
    const first=replies.shift();
    if(first instanceof Error)throw first;
    if(!first)throw Error('예정하지 않은 요청');
    return first instanceof Response?first:Response.json(first);
  };
  const build=(settings=env)=>socialProvider(name=>settings[name],transport);
  const api=build();
  const fail=async work=>assert.rejects(work,/^Error: 간편 로그인을 확인할 수 없어요\. 처음부터 다시 시도해 주세요\.$/);
  assert.deepEqual(build({}).providers,[]);
  assert.deepEqual(build({...env,HT_SOCIAL_KEY:env.HT_SCOPE_KEY}).providers,[]);
  assert.deepEqual(build({...env,HT_SOCIAL_KEY:'잘못된 설정'}).providers,[]);
  assert.deepEqual(api.providers,Object.keys(sites));
  // 다른 업체 비밀값이 공개 ID 칸에 잘못 들어가도 그 업체의 버튼은 꺼진다.
  for(const secret of [env.HT_SCOPE_KEY,env.HT_NAVER_CLIENT_SECRET,'sb_secret_'+fresh()]){
    assert.equal(build({...env,HT_GOOGLE_CLIENT_ID:secret}).providers.includes('google'),false);
  }
  assert.equal(build({...env,HT_KAKAO_APP_ID:''}).providers.includes('kakao'),false);
  for(const provider of Object.keys(sites)){
    for(const suffix of ['CLIENT_ID','CLIENT_SECRET','APPROVED']){
      const partial=build({...env,['HT_'+provider.toUpperCase()+'_'+suffix]:''});
      assert.ok(!partial.providers.includes(provider));
      assert.throws(()=>partial.clientId(provider));
      await fail(partial.start(request(provider)));
      await fail(partial.finish(request(provider)));
    }
    const url=new URL(await api.start(request(provider)));
    const q=url.searchParams;
    assert.equal(url.origin+url.pathname,sites[provider][0]);
    assert.equal(q.get('redirect_uri'),'https://hairtruth.kr/account.html?provider='+provider);
    assert.equal(q.get('client_id'),api.clientId(provider));
    assert.equal(q.get('response_type'),'code');
    assert.equal(q.get('state'),state);
    for(const value of [env.HT_SOCIAL_KEY,verifier,...Object.values(secrets)])assert.ok(!decodeURIComponent(url.href).includes(value));
    if(provider==='google'){
      assert.equal(q.get('scope'),'openid email');
      assert.equal(q.get('nonce'),nonce);
      assert.equal(q.get('code_challenge_method'),'S256');
      assert.equal(q.get('code_challenge'),createHash('sha256').update(verifier).digest('base64url'));
    }else{
      assert.deepEqual([...q.keys()].sort(),['client_id','redirect_uri','response_type','state']);
    }
  }
  for(const patch of [{provider:'constructor'},{state:nonce},{nonce:'a'},{verifier:'x'},{code:'x\n'},{code:[]}]){
    await fail(api.finish({...request('google'),...patch}));
  }
  assert.equal(calls.length,0);
  console.log('PASS 기본 비활성, 공급자별 승인·고정 주소, 구글 일회용 대조값, 비밀값 비노출');

  // 서버가 업체별로 올바른 주소에 한 번씩 요청했는지 확인한다. 검사 실패 시 값은 출력하지 않는다.
  async function success(provider,token,identity,expected){
    calls=[];replies=[token,identity];
    assert.equal(await api.finish(request(provider)),expected);
    assert.equal(calls.length,2);
    const [exchange,lookup]=calls;
    assert.deepEqual(calls.map(c=>c.url),sites[provider].slice(1));
    for(const operation of calls){
      assert.equal(operation.redirect,'error');
      assert.equal(operation.credentials,'omit');
      assert.equal(operation.cache,'no-store');
      assert.ok(operation.signal instanceof AbortSignal);
    }
    assert.equal(exchange.method,'POST');
    assert.match(exchange.headers['content-type'],/^application\/x-www-form-urlencoded/);
    const form=new URLSearchParams(exchange.body);
    assert.equal(form.get('client_id'),clients[provider]);
    assert.equal(form.get('client_secret'),secrets[provider]);
    assert.equal(form.get('redirect_uri'),'https://hairtruth.kr/account.html?provider='+provider);
    assert.equal(form.get('code'),code);
    assert.equal(form.get('grant_type'),'authorization_code');
    assert.equal(form.get('code_verifier'),provider==='google'?verifier:null);
    assert.equal(form.get('state'),provider==='naver'?state:null);
    assert.equal(lookup.method,'GET');
    if(provider==='google')assert.equal(lookup.headers,undefined);
    else assert.deepEqual(lookup.headers,{authorization:'Bearer '+token.access_token});
  }

  const bearer={token_type:'bearer',access_token:'only+for/test==',refresh_token:'do-not-store'};
  await success('naver',{...bearer,token_type:'Bearer'},
    {resultcode:'00',response:{id:'test-Naver-ID',email:'nobody@example.invalid',name:'가상 회원'}},'test-Naver-ID');
  await success('kakao',bearer,{app_id:54321,id:12345,expires_in:80},'12345');
  await success('kakao',bearer,new Response('{"app_id":54321,"id":9223372036854775807,"expires_in":60}'),'9223372036854775807');
  for(const identity of [{resultcode:'01',response:{id:'test'}},{resultcode:'00',response:{email:'only@example.invalid'}}]){
    replies=[bearer,identity];await fail(api.finish(request('naver')));
  }
  for(const patch of [{app_id:1},{id:0},{id:1.5},{expires_in:0},{id:'9223372036854775808'}]){
    replies=[bearer,{app_id:54321,id:12345,expires_in:60,...patch}];await fail(api.finish(request('kakao')));
  }
  console.log('PASS 네이버 고정 번호만 사용, 카카오 64비트 회원번호 보존, 다른 앱·만료·유효하지 않은 응답 거절');

  const {key,issue,now}=await example();
  const signed=await issue();
  await success('google',{id_token:signed},{keys:[key]},'example-google-id');
  // 서명이 정상이어도 이번 앱·이번 로그인과 무관하거나 유효 기간이 지났으면 거절한다.
  for(const patch of [{iss:'https://example.invalid'},{aud:'other'},{azp:'other'},{nonce:fresh()},
    {sub:''},{iat:now+3600},{exp:now-1},{nbf:now+60}]){
    replies=[{id_token:await issue(patch)},{keys:[key]}];
    await fail(api.finish(request('google')));
  }
  const parts=signed.split('.');
  parts[1]=Buffer.from(JSON.stringify({sub:'다른 계정'})).toString('base64url');
  for(const id_token of [parts.join('.'),await issue({}, {alg:'none'}),await issue({}, {kid:'unlisted'})]){
    replies=[{id_token},{keys:[key]}];await fail(api.finish(request('google')));
  }
  console.log('PASS 구글 공개 키 서명, 발급자·앱·일회용 값·만료 확인, 변경된 응답 거절');

  // 오류 원문, 요청 코드, 키가 사용자에게 전달되지 않는지 확인한다. 자동 재요청도 하지 않는다.
  for(const bad of [new Error(secrets.naver),new Response('이동',{status:302}),new Response('중단',{status:503}),
    new Response('x'.repeat(65537)),{error:code,...bearer},{...bearer,access_token:'bad\nvalue'}]){
    calls=[];replies=[bad];
    await fail(api.finish(request('naver')));
    assert.equal(calls.length,1);
  }
  console.log('PASS 주소 이동·통신 오류·과대 응답 차단, 재전송과 외부 통신 없음');
}
check().catch(error=>{
  // 테스트 값이라도 로그인 정보와 응답 원문은 기록하지 않는다.
  console.error('간편 로그인 공급자 검사 실패',error.name,error.stack?.match(/check-social-provider\.cjs:\d+/g));
  process.exitCode=1;
});
