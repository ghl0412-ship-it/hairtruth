// 초대 전용 시험 API. 외부 패키지와 실제 영수증 처리는 사용하지 않는다.
const encoder=new TextEncoder();
const hex=bytes=>Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('');
const random=size=>hex(crypto.getRandomValues(new Uint8Array(size)));
const digest=async text=>hex(await crypto.subtle.digest('SHA-256',encoder.encode(text)));
const code=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const uid=value=>typeof value==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value);
const fields={
  signup:['invite','password','agreed'],login:['invite','password'],
  status:['token'],logout:['token'],withdraw:['token','password'],
  submit:['token','consent','sample'],remove:['token','id']
};
const failure={
  denied:[401,'초대 코드와 시험 비밀번호 또는 로그인 시간을 확인하세요.'],
  exists:[409,'이미 가입한 초대 코드예요. 로그인해 주세요.'],
  duplicate:[409,'이미 접수했어요. 내 접수 내역을 확인하세요.'],
  slow:[429,'인증 시도가 많아요. 10분 뒤 다시 시도하세요.'],
  invalid:[400,'입력 내용과 필수 동의를 확인하세요. 가상 자료만 사용할 수 있어요.'],
  unavailable:[503,'시험 서버에서 결과를 확인하지 못했어요. 다시 보내기 전에 내역을 확인하세요.']
};

// 입력값을 직접 저장하지 않는다. DB에는 계정별 임의 값과 표준 비밀번호 검증값만 전달한다.
async function verifier(password,salt){
  const key=await crypto.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveBits']);
  return hex(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',iterations:600000,
    salt:encoder.encode(salt)},key,256));
}

async function readBody(req){
  if(!req.body||Number(req.headers.get('content-length'))>2048)return null;
  const reader=req.body.getReader(),data=new Uint8Array(2048);
  let size=0;
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      if(size+value.length>data.length){await reader.cancel();return null}
      data.set(value,size);
      size+=value.length;
    }
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data.subarray(0,size)));
  }catch{return null}
}

export function cloudHandler(region,rpc){
  return async req=>{
    const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
      'Access-Control-Allow-Origin':'null','Access-Control-Allow-Methods':'POST, OPTIONS',
      'Access-Control-Allow-Headers':'content-type, x-region','Vary':'Origin'};
    const send=(status,obj)=>Response.json(obj,{status,headers});
    const fail=key=>{
      const [status,error]=Object.hasOwn(failure,key)?failure[key]:failure.unavailable;
      return send(status,{error});
    };
    // 무료 기본 도메인은 API로만 쓴다. 브라우저는 별도 HTML 파일에서만 호출한다.
    // 출처 제한 외에도 모든 요청에 유효한 초대 또는 로그인 확인값이 필요하다.
    const origin=req.headers.get('origin');
    if(origin!==null&&origin!=='null')return send(403,{error:'시험 파일에서 열어 주세요.'});
    if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
    if(region!=='ap-northeast-2')return fail('unavailable');
    if(req.method!=='POST')return send(405,{error:'지원하지 않는 요청입니다.'});
    const url=new URL(req.url);
    if(!['/ht-invite','/functions/v1/ht-invite'].includes(url.pathname)||
      [...url.searchParams].some(([k,v])=>k!=='forceFunctionRegion'||v!==region))return fail('invalid');
    if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers.get('content-type')||''))return fail('invalid');
    try{
      const input=await readBody(req);
      if(!input||typeof input.action!=='string'||!Object.hasOwn(fields,input.action))return fail('invalid');
      const action=input.action,allowed=fields[action];
      if(Object.keys(input).length!==allowed.length+1||!allowed.every(k=>Object.hasOwn(input,k)))return fail('invalid');
      const guest=action==='signup'||action==='login';
      if(!code(guest?input.invite:input.token))return fail('denied');
      const args=guest?{invitation:await digest(input.invite)}:{session:await digest(input.token)};
      let token;
      if(guest||action==='withdraw'){
        if(typeof input.password!=='string'||input.password.length<15||input.password.length>128||
          !input.password.trim()||/^(?:sb_|eyJ)/.test(input.password.trim())||input.password===input.invite)return fail('invalid');
        if(action==='signup'&&input.agreed!==true)return fail('invalid');
        args.purpose=action;
        const check=await rpc('prepare',args);
        if(check.error)return fail(check.error);
        const salt=action==='signup'?random(16):check.salt;
        if(typeof salt!=='string'||!/^[a-f0-9]{32}$/.test(salt))return fail('unavailable');
        args.verifier=await verifier(input.password,salt);
        if(action==='signup')Object.assign(args,{salt,agreed:true});
        if(guest){
          token=random(32);
          args.next=await digest(token);
        }
      }else if(action==='submit'){
        if(input.consent!==true||input.sample!=='demo-10000-v1')return fail('invalid');
        Object.assign(args,{consent:true,sample:input.sample});
      }else if(action==='remove'){
        if(!uid(input.id))return fail('invalid');
        args.id=input.id;
      }
      const result=await rpc(action,args);
      if(result.error)return fail(result.error);
      if(action==='logout'||action==='withdraw')return result.ok===true?send(200,{ok:true}):fail('unavailable');
      // 원격 응답을 통째로 반환하지 않는다. 화면에 필요한 항목만 검증하고 새 객체로 만든다.
      const {account,expires,receipt}=result;
      if(typeof account!=='string'||!/^HT-[A-F0-9]{8}$/.test(account)||!Number.isSafeInteger(expires)||
        (receipt!==null&&(!uid(receipt?.id)||!Number.isSafeInteger(receipt?.created))))return fail('unavailable');
      return send(['signup','submit'].includes(action)?201:200,
        {account,expires,receipt:receipt&&{id:receipt.id,created:receipt.created},...(guest?{token}:{})});
    }catch{
      // 요청 본문, 인증 정보, DB 오류는 응답이나 로그에 복사하지 않는다.
      return fail('unavailable');
    }
  };
}
