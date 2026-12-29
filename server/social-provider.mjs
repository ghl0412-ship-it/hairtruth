// 서버 전용 간편 로그인 연결부. 브라우저가 정하는 주소로 인증 코드나 비밀값을 보내지 않는다.
// 각 업체의 공식 문서와 비활성 기본값은 SOCIAL.md에 정리했다.
const destinations={
  google:{
    authorize:'https://accounts.google.com/o/oauth2/v2/auth',
    token:'https://oauth2.googleapis.com/token',
    keys:'https://www.googleapis.com/oauth2/v3/certs'
  },
  naver:{
    authorize:'https://nid.naver.com/oauth2.0/authorize',
    token:'https://nid.naver.com/oauth2.0/token',
    identity:'https://openapi.naver.com/v1/nid/me'
  },
  kakao:{
    authorize:'https://kauth.kakao.com/oauth/authorize',
    token:'https://kauth.kakao.com/oauth/token',
    identity:'https://kapi.kakao.com/v1/user/access_token_info'
  }
};
const bytes=new TextEncoder();
const hex=value=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value);
const visible=(value,limit)=>typeof value==='string'&&value.length>0&&value.length<=limit&&/^[!-~]+$/.test(value);
const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const positive=value=>Number.isSafeInteger(value)&&value>0;
const callback=provider=>'https://hairtruth.kr/account.html?provider='+provider;
// 오류 응답·코드·토큰이 운영 기록이나 브라우저로 넘어가지 않게 실패 사유를 한 가지로 제한한다.
function fail(){throw Error('간편 로그인을 확인할 수 없어요. 처음부터 다시 시도해 주세요.')}

// 응답은 필요한 작은 JSON만 읽고, 주소 이동이나 중간 오류가 있으면 토큰을 다시 보내지 않는다.
async function readJSON(transport,url,options,signal){
  const response=await transport(url,{...options,signal,redirect:'error',cache:'no-store',credentials:'omit'});
  if(response.status!==200||response.redirected||!response.body){
    await response.body?.cancel();
    fail();
  }
  const reader=response.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
  let size=0,text='';
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>65536)fail();
      text+=decoder.decode(value,{stream:true});
    }
    // 카카오 회원번호는 큰 정수다. 원래 숫자 문자열을 지원하지 않는 환경에서는 반올림된 ID를 거절한다.
    const data=JSON.parse(text+decoder.decode(),(key,value,context)=>{
      if(url===destinations.kakao.identity&&key==='id'&&typeof value==='number'){
        if(context?.source)return context.source;
        if(!positive(value))fail();
        return String(value);
      }
      return value;
    });
    if(!record(data)||Object.hasOwn(data,'error'))fail();
    return data;
  }finally{
    await reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
}

// 구글이 정한 URL용 인코딩이다. 공개 요청에는 원래 확인값 대신 이 방식으로 변환한 값만 넣는다.
function base64url(value){
  return btoa(String.fromCharCode(...value)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
}
function decode(part){
  if(!/^[A-Za-z0-9_-]+$/.test(part))fail();
  const raw=atob(part.replaceAll('-','+').replaceAll('_','/'));
  const array=Uint8Array.from(raw,char=>char.charCodeAt(0));
  if(base64url(array)!==part)fail();
  return array;
}
function decodeObject(part){
  const result=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(decode(part)));
  if(!record(result))fail();
  return result;
}

// 구글이 서명한 로그인 증명서만 사용한다. 토큰이 지정한 외부 주소나 임의의 공개 키는 사용하지 않는다.
async function googleId(token,client,nonce,transport,signal){
  if(!visible(token,16384))fail();
  const parts=token.split('.');
  if(parts.length!==3)fail();
  const [head,body,signature]=parts,header=decodeObject(head);
  if(header.alg!=='RS256'||!visible(header.kid,256)||header.crit!==undefined||header.b64!==undefined)fail();
  const {keys}=await readJSON(transport,destinations.google.keys,{method:'GET'},signal);
  if(!Array.isArray(keys))fail();
  const found=keys.filter(key=>record(key)&&key.kid===header.kid);
  if(found.length!==1)fail();
  const key=found[0];
  if(key.kty!=='RSA'||key.use!=='sig'||key.alg!=='RS256'||key.d!==undefined)fail();
  // 서명 확인은 실행 환경의 표준 Web Crypto가 담당한다. 공개 키는 이 로그인 요청에서만 사용한다.
  const algorithm={name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'};
  const publicKey=await crypto.subtle.importKey('jwk',key,algorithm,false,['verify']);
  if(!await crypto.subtle.verify(algorithm,publicKey,decode(signature),bytes.encode(head+'.'+body)))fail();
  const claims=decodeObject(body),now=Math.floor(Date.now()/1000);
  // 발급자, 우리 앱, 이번 로그인에만 해당하는 값, 유효 기간을 모두 대조한 뒤 고유번호만 넘긴다.
  if(!['accounts.google.com','https://accounts.google.com'].includes(claims.iss)||
    claims.aud!==client||(claims.azp!==undefined&&claims.azp!==client)||claims.nonce!==nonce||
    !positive(claims.exp)||claims.exp<=now||!positive(claims.iat)||claims.iat>now+60||claims.iat>=claims.exp||
    (claims.nbf!==undefined&&(!positive(claims.nbf)||claims.nbf>now))||!visible(claims.sub,255))fail();
  return claims.sub;
}

// 승인과 서버 전용 비밀값이 준비된 업체만 보인다. 로그인 중 사용자 입력으로 설정을 바꿀 수 없다.
export function socialProvider(get,transport=globalThis.fetch){
  const clients=new Map();
  const secretKey=get('HT_SOCIAL_KEY'),scopeKey=get('HT_SCOPE_KEY');
  if(hex(secretKey)&&secretKey!==scopeKey){
    // 설정 칸을 잘못 붙여 넣은 경우에도 비밀값을 공개 앱 ID로 내보내지 않는다.
    const hidden=new Set([secretKey,scopeKey,...Object.keys(destinations).map(name=>get('HT_'+name.toUpperCase()+'_CLIENT_SECRET'))]);
    for(const provider of Object.keys(destinations)){
      const prefix='HT_'+provider.toUpperCase()+'_';
      if(get(prefix+'APPROVED')!=='approved-v1')continue;
      const client=get(prefix+'CLIENT_ID'),secret=get(prefix+'CLIENT_SECRET');
      if(!visible(client,512)||!/^[a-zA-Z0-9._~-]+$/.test(client)||hidden.has(client)||client.startsWith('sb_secret_')||
        !visible(secret,1024)||secret===secretKey||secret===scopeKey)continue;
      const appId=provider==='kakao'?get('HT_KAKAO_APP_ID'):null;
      if(provider==='kakao'&&(typeof appId!=='string'||!/^[1-9][0-9]{0,14}$/.test(appId)))continue;
      clients.set(provider,{client,secret,appId});
    }
  }
  const providers=Object.freeze([...clients.keys()]);
  function clientId(provider){
    const value=clients.get(provider);
    if(!value)fail();
    return value.client;
  }
  // 일회성 요청이 맞는지는 회원 서버가 저장한 값과 먼저 대조한다. 여기서는 입력 형식도 다시 검사한다.
  function ready(provider,state,nonce,verifier){
    if(!clients.has(provider)||![state,nonce,verifier].every(hex)||new Set([state,nonce,verifier]).size!==3)fail();
    return clients.get(provider);
  }
  async function start({provider,state,nonce,verifier}){
    const {client}=ready(provider,state,nonce,verifier);
    const url=new URL(destinations[provider].authorize);
    const query=new URLSearchParams({response_type:'code',client_id:client,redirect_uri:callback(provider),state});
    if(provider==='google'){
      // 구글은 openid와 이메일만 요청한다. 이메일은 읽거나 저장하거나 계정 연결에 사용하지 않는다.
      query.set('scope','openid email');
      query.set('nonce',nonce);
      query.set('code_challenge_method','S256');
      query.set('code_challenge',base64url(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes.encode(verifier)))));
    }
    url.search=query.toString();
    return url.href;
  }
  async function finish({provider,state,nonce,verifier,code}){
    try{
      const {client,secret,appId}=ready(provider,state,nonce,verifier);
      if(!visible(code,4096))fail();
      const endpoints=destinations[provider],signal=AbortSignal.timeout(9000);
      // 교환은 서버에서 단 한 번만 수행한다. 비밀값을 요청 주소나 회원 화면에 넣지 않는다.
      const form=new URLSearchParams({grant_type:'authorization_code',client_id:client,client_secret:secret,
        redirect_uri:callback(provider),code});
      if(provider==='google')form.set('code_verifier',verifier);
      if(provider==='naver')form.set('state',state);
      const token=await readJSON(transport,endpoints.token,{
        method:'POST',headers:{'content-type':'application/x-www-form-urlencoded;charset=utf-8'},body:form.toString()
      },signal);
      if(provider==='google')return await googleId(token.id_token,client,nonce,transport,signal);

      // 네이버와 카카오에는 방금 서버가 직접 받은 접근 토큰만 보낸다. 갱신 토큰은 보관하지 않는다.
      if(typeof token.token_type!=='string'||token.token_type.toLowerCase()!=='bearer'||
        !visible(token.access_token,8192)||!/^[A-Za-z0-9._~+/-]+=*$/.test(token.access_token))fail();
      const data=await readJSON(transport,endpoints.identity,{
        method:'GET',headers:{authorization:'Bearer '+token.access_token}
      },signal);
      if(provider==='naver'){
        if(data.resultcode!=='00'||!record(data.response)||!visible(data.response.id,255))fail();
        return data.response.id;
      }
      // 카카오는 프로필 전체를 조회하지 않는다. 발급 앱과 남은 시간을 확인하고 회원번호만 쓴다.
      if(!positive(data.expires_in)||!positive(data.app_id)||String(data.app_id)!==appId||
        typeof data.id!=='string'||!/^[1-9][0-9]{0,18}$/.test(data.id)||BigInt(data.id)>9223372036854775807n)fail();
      return data.id;
    }catch{fail()}
  }
  return Object.freeze({providers,clientId,start,finish});
}
