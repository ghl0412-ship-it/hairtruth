import {memberPortal} from './care-portal.mjs';
import {code,digest,random,verifier} from './care-handler.mjs';
import {socialProvider} from './social-provider.mjs';

// 운영 전용 경로. 운영 승인, 전용 프로젝트, 서울 실행 위치가 모두 맞을 때만 동작한다.
// 브라우저에는 프로젝트의 공개 주소만 넣고, 서버 키와 연결값은 실행 환경에서만 읽는다.
const website='https://hairtruth.kr';
export const seoul='ap-northeast-2';
export function projectURL(ref){
  // 배열이나 숫자가 주소로 잘못 바뀌지 않도록 문자열 형태까지 검사한다.
  if(typeof ref!=='string'||!/^[a-z0-9]{20}$/.test(ref)||ref==='czvwbhureqzcdbobtmfz')throw Error('운영 전용 프로젝트 필요');
  return 'https://'+ref+'.supabase.co';
}
// 새 로그인 방법은 회원 서버 안에서만 동작한다. 외부 서비스의 응답 원문은 회원에게 전송하지 않는다.
const knownProviders=['naver','kakao','google'];
const socialErrors={
  invalid:[400,'요청 내용을 다시 확인해 주세요.'],
  password:[400,'현재 비밀번호를 확인해 주세요.'],
  denied:[401,'다시 로그인한 뒤 시도해 주세요.'],
  forbidden:[403,'인증을 완료할 수 없어요. 처음부터 다시 시도해 주세요.'],
  missing:[404,'연결된 계정이 없어요. 기존 아이디로 로그인한 뒤 연결해 주세요.'],
  conflict:[409,'이미 연결된 계정이에요. 기존 연결을 먼저 확인해 주세요.'],
  slow:[429,'요청이 많아요. 잠시 뒤 다시 시도해 주세요.'],
  unavailable:[503,'간편 로그인을 사용할 수 없어요. 아이디로 로그인해 주세요.']
};
function socialFailure(error){
  const [status,message]=Object.hasOwn(socialErrors,error)?socialErrors[error]:socialErrors.unavailable;
  return Response.json({error:message},{status});
}

// 탭과 요청을 묶는 값, 제공자에게 보여 줄 값, 계정을 찾는 값을 각각 다른 용도로 구분한다.
async function digestFor(secret){
  const encoder=new TextEncoder();
  const key=await crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  return async (purpose,...values)=>{
    const data=encoder.encode(JSON.stringify(['ht-social-v1',purpose,...values]));
    const bytes=await crypto.subtle.sign('HMAC',key,data);
    return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
  };
}

async function socialRequest(obj,paused,{get,rpc,scopeKey,transport,socialFactory}){
  const {action,token,provider,purpose,browserKey}=obj;
  const secret=get('HT_SOCIAL_KEY');
  const configured=code(secret)&&secret!==scopeKey;
  const service=configured?socialFactory(get,transport):null;
  const providers=knownProviders.filter(name=>service?.providers.includes(name));
  const exact=(...keys)=>Object.keys(obj).length===keys.length+1&&keys.every(key=>Object.hasOwn(obj,key));
  const invalid=()=>socialFailure('invalid');
  const scope=await digest(scopeKey);
  // 로그인 전에는 어떤 제공자가 켜져 있는지만 알려 준다. 회원별 연결 목록은 세션이 있어야 보인다.
  if(action==='socialList'){
    if(exact())return Response.json({providers,linked:[]});
    if(!exact('token')||!code(token))return invalid();
    const list=await rpc('socialList',{scope,session:await digest(token)});
    if(!Array.isArray(list.linked))return socialFailure(list.error);
    return Response.json({providers,linked:knownProviders.filter(name=>list.linked.includes(name))});
  }
  const unlink=action==='socialUnlink',begin=action==='socialStart',link=purpose==='link';
  if(!knownProviders.includes(provider)||(!unlink&&!['link','login'].includes(purpose)))return invalid();
  if(!unlink&&!providers.includes(provider))return socialFailure('unavailable');
  // 점검 중에도 로그인과 연결 해제는 허용하고 새 연결만 보류한다.
  if(link&&paused)return socialFailure('unavailable');
  const fields=unlink?['provider']:['provider','purpose','browserKey'];
  if(unlink||link)fields.push('token');
  if(unlink||(begin&&link))fields.push('password','confirm');
  if(action==='socialFinish')fields.push('state','code');
  if(!exact(...fields))return invalid();
  const args={scope,provider};
  if(link||unlink){
    if(!code(token))return socialFailure('denied');
    args.session=await digest(token);
  }
  if(unlink||(begin&&link)){
    const {password,confirm}=obj;
    if(confirm!==true||typeof password!=='string'||password.length<15||password.length>128||!password.trim())return invalid();
    // 1차 로그인과 동일한 시도 제한을 적용한다. 비밀번호 원문은 DB로 넘기지 않는다.
    const check=await rpc('prepare',{scope,session:args.session,purpose:'withdraw'});
    if(typeof check.salt!=='string'||!/^[0-9a-f]{32}$/.test(check.salt))return socialFailure(check.error);
    args.verifier=await verifier(password,check.salt);
    args.confirm=true;
  }
  if(unlink){
    const removed=await rpc('socialUnlink',args);
    return removed.ok===true?Response.json({ok:true}):socialFailure(removed.error);
  }
  if(!code(browserKey))return invalid();
  const state=begin?random():obj.state;
  if(!code(state)||(!begin&&(typeof obj.code!=='string'||!/^[!-~]{1,4096}$/.test(obj.code))))return invalid();
  const client=service.clientId(provider);
  if(typeof client!=='string'||!client)return socialFailure('unavailable');
  const tag=await digestFor(secret);
  // 요청을 시작한 탭의 난수는 외부로 보내지 않는다. DB에는 이 요청을 다시 확인할 값만 남긴다.
  const context=[scope,provider,client,purpose,state,browserKey,args.session||''];
  args.purpose=purpose;
  args.state=await digest(state);
  args.binding=await tag('binding',...context);
  const options={provider,state,nonce:await tag('nonce',...context),verifier:await tag('pkce',...context)};
  if(begin){
    const started=await rpc('socialStart',args);
    if(started.ok!==true)return socialFailure(started.error);
    const url=new URL(await service.start(options));
    if(url.protocol!=='https:'||url.username||url.password||url.searchParams.get('state')!==state)
      return socialFailure('unavailable');
    return Response.json({url:url.href,state});
  }
  // 교환을 시작한 요청에만 일회용 처리 번호를 준다. 동시에 같은 응답이 도착해도 두 번 교환하지 않는다.
  args.permit=random();
  const taken=await rpc('socialTake',args);
  if(taken.ok!==true)return socialFailure(taken.error);
  let subject;
  try{subject=await service.finish({...options,code:obj.code})}
  catch{return socialFailure('forbidden')}
  if(typeof subject!=='string'||!/^[!-~]{1,512}$/.test(subject)||subject.includes('@'))return socialFailure('forbidden');
  args.subject=await tag('subject',scope,provider,client,subject);
  const next=link?null:random();
  if(next)args.next=await digest(next);
  const done=await rpc('socialComplete',args);
  if(done.ok!==true)return socialFailure(done.error);
  return Response.json(link?{ok:true}:{ok:true,token:next});
}

// 테스트에서는 실제 제공자와 인터넷 대신 이 함수에 가상 인증 도구를 전달한다.
export function hosted(get,transport=fetch,socialFactory=socialProvider,questions=false){
  return async request=>{
    const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Vary':'Origin',
      'Access-Control-Allow-Origin':website,'Access-Control-Allow-Methods':'POST, OPTIONS',
      'Access-Control-Allow-Headers':'content-type, x-region','Referrer-Policy':'no-referrer'};
    const reject=status=>Response.json({error:status===503?'지금은 접수를 이용할 수 없어요. 잠시 뒤 다시 확인해 주세요.':'요청을 확인하세요.'},{status,headers});
    try{
      const path=new URL(request.url);
      if(!['/ht-member','/functions/v1/ht-member'].includes(path.pathname)||
          [...path.searchParams].some(([k,v])=>k!=='forceFunctionRegion'||v!==seoul))return reject(404);
      if(request.headers.get('origin')!==website)return reject(403);
      if(request.method==='OPTIONS')return new Response(null,{status:204,headers});
      if(request.method!=='POST'||request.headers.get('content-type')!=='application/json'||!request.body)return reject(400);
      if(Number(request.headers.get('content-length'))>1500000)return reject(413);
      const base=projectURL(get('HT_PROJECT'));
      if(get('HT_RELEASE')!=='approved-v1'||get('SB_REGION')!==seoul||
        get('SUPABASE_URL')?.replace(/\/$/,'')!==base)return reject(503);
      const secret=JSON.parse(get('SUPABASE_SECRET_KEYS')||'{}').default;
      const scopeKey=get('HT_SCOPE_KEY');
      if(!/^sb_secret_[A-Za-z0-9_-]{20,}$/.test(secret)||!/^[0-9a-f]{64}$/.test(scopeKey))return reject(503);
      // 프록시가 직접 덮어쓰는 접속지 헤더를 운영자가 검증하기 전에는 열지 않는다.
      const source=get('HT_TRUSTED_IP_HEADER');
      if(typeof source!=='string'||!/^[a-z][a-z0-9-]{1,60}$/.test(source))return reject(503);
      const address=request.headers.get(source);
      // 구분자가 여러 개 섞인 전달 목록, 범위를 넘은 값, 임의의 이름은 DB 요청 전 거절한다.
      if(!address||!/^[a-fA-F0-9:.]{3,45}$/.test(address))return reject(503);
      if(address.includes(':')){
        // 브라우저와 서버가 함께 쓰는 URL 검사로 IPv6 한 주소만 허용한다.
        if(!URL.canParse('http://['+address+']/'))return reject(503);
      }else{
        const bytes=address.split('.');
        if(bytes.length!==4||bytes.some(b=>!/^(0|[1-9][0-9]{0,2})$/.test(b)||Number(b)>255))return reject(503);
      }
      // 접속지는 서버에서만 전달한다. 사용자가 요청 본문에 쓴 운영자 권한이나 주소를 받지 않는다.
      const rpc=async(op,args)=>{
        const reply=await transport(base+'/rest/v1/rpc/ht_member_request',{
          method:'POST',headers:{apikey:secret,'content-type':'application/json'},
          redirect:'error',signal:AbortSignal.timeout(9000),body:JSON.stringify({op,args,source:address})
        });
        if(!reply.ok)return {error:'unavailable'};
        return reply.json();
      };
      const portal=memberPortal({region:seoul,rpc,origin:website,scopeKey,service:true,samplesOnly:false,
        // PC 연습 프로그램이 직접 켜고 외부 통신도 대체한 경우에만 질문을 받는다.
        questions:questions===true&&transport!==fetch,
        release:true,paused:get('HT_INTAKE')!=='open',social:async(obj,paused)=>{
          try{return await socialRequest(obj,paused,{get,rpc,scopeKey,transport,socialFactory})}
          catch{return socialFailure('unavailable')}
        }});
      // 내부 요청은 네트워크로 전송하지 않는다. 기존 가입·동의·세션 검사를 그대로 거친다.
      const response=await portal(new Request(website+'/functions/v1/ht-care',{
        method:'POST',headers:{'content-type':'application/json',origin:website},body:request.body,duplex:'half'
      }));
      return new Response(response.body,{status:response.status,headers:{...headers,'Content-Type':'application/json; charset=utf-8'}});
    }catch{return reject(503)}
  };
}
