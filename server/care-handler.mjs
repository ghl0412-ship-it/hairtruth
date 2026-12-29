import {sample} from './care-samples.mjs';
import {analyzeReceipt} from './care-ocr.mjs';

// 서울 서버와 일회성 로컬 DB가 동일한 입력·인증·검수 규칙을 쓴다.
const encode=new TextEncoder();
const hex=array=>Array.from(new Uint8Array(array),x=>x.toString(16).padStart(2,'0')).join('');
const random=(n=32)=>hex(crypto.getRandomValues(new Uint8Array(n)));
const digest=async s=>hex(await crypto.subtle.digest('SHA-256',encode.encode(s)));
const code=s=>typeof s==='string'&&/^[0-9a-f]{64}$/.test(s);
const uuid=s=>typeof s==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(s);
const option=n=>Number.isInteger(n)&&n>=1&&n<=4;
// 전화번호, 긴 개인 식별번호, 이메일, 링크처럼 공개되면 곤란한 내용을 우선 걸러 낸다.
// 자동 검사로 알아차릴 수 없는 이름이나 구체적인 진료 내용은 검수자가 다시 확인한다.
function validReview(text){
  if(typeof text!=='string'||!text.trim()||[...text].length>300)return false;
  const simple=text.normalize('NFKC');
  if(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200b\u202a-\u202e\u2066-\u2069\p{Cs}]/u.test(simple))return false;
  return !/@|https?:|www\.|(?:[0-9][\s.()\-]*){9}/i.test(simple);
}
// 문장 번호 5는 DB에서만 쓰는 '직접 작성' 표시다. 화면에는 선택 문장이 없다고 알린다.
function reviewFields(row,release,allowBlank=false){
  const choice=row.choice===5&&release?null:row.choice;
  const text=release?row.reviewText:undefined;
  if(text!==undefined&&(!validReview(text)||text!==text.trim()))throw Error('후기 확인 필요');
  if(!option(choice)&&!(choice===null&&(allowBlank||text!==undefined)))throw Error('문장 확인 필요');
  return text===undefined?{choice}:{choice,reviewText:text};
}
// 병원 번호와 금액은 문자열로 추측해 바꾸지 않는다. 부호·소수·잘못된 입력을 막는다.
const clinicId=n=>Number.isInteger(n)&&n>0&&n<=2147483647;
const won=n=>Number.isInteger(n)&&n>=0&&n<=999999999;
const categories=['visit','test','drug','other'];
// 검수자가 고른 유형만 받는다. 검사나 시술, 일부 결제, 약국 수납을 일반 진료와 섞지 않는다.
const visitTypes=['consult','exam','procedure','partial','unknown','pharmacy'];
function confirmedPrice({costs,total,month,visitType}){
  if(!won(total)||typeof month!=='string'||!/^20\d\d-(0[1-9]|1[0-2])$/.test(month)||
    month>new Date(Date.now()+9*3600000).toISOString().slice(0,7))return false;
  if(!costs||typeof costs!=='object'||Array.isArray(costs)||Object.keys(costs).length!==4)return false;
  const values=categories.map(k=>Object.hasOwn(costs,k)?costs[k]:undefined);
  if(!values.every(n=>n===null||won(n)))return false;
  const sum=values.reduce((a,n)=>a+(n??0),0);
  // 구형 요청은 입력된 항목의 합계가 총액과 일치해야 하는 종전 규칙을 유지한다.
  if(visitType===undefined)return values.some(won)&&sum===total;
  // 새 양식은 총액만으로 승인할 수 있다. 모르는 항목은 빈칸으로 남기고 추측하지 않는다.
  if(!visitTypes.includes(visitType)||costs.drug!==null||costs.other!==null||sum>total)return false;
  if(visitType==='pharmacy')return costs.visit===null&&costs.test===null;
  return visitType!=='consult'||costs.test===null;
}
// 병원별 비교에는 승인된 최소 항목만 사용한다. 원본 사진, 회원, 접수번호는 보내지 않는다.
function priceFields(row){
  if(!confirmedPrice(row))throw Error('금액 확인 필요');
  return {month:row.month,total:row.total,costs:Object.fromEntries(categories.map(k=>[k,row.costs[k]])),
    ...(row.visitType===undefined?{}:{visitType:row.visitType})};
}
function clinicFields({clinic}){
  if(!clinicId(clinic))throw Error('병원 확인 필요');
  return {clinic};
}
export function catalogRows(rows,release=false){
  if(!Array.isArray(rows))throw Error('병원 목록 확인 필요');
  return rows.map(({id,name,address,phone,entries,visibility,summary})=>{
    if(!clinicId(id)||![name,address,phone].every(s=>typeof s==='string'&&s.length<=200)||!Array.isArray(entries))throw Error();
    // 통계 전용 응답에는 개별 영수증이 없어야 한다. 모르는 값은 통째로 전달하지 않는다.
    if(visibility!==undefined){
      if(!['grouped','private'].includes(visibility)||entries.length||(visibility==='private'&&summary!==null))throw Error();
      const item={id,name,address,phone,visibility,entries:[],summary:null};
      if(summary!==null){
        if(!summary?.costs||!Array.isArray(summary.choices)||!summary.choices.every(option))throw Error();
        const costs={};
        for(const [key,n] of Object.entries(summary.costs)){
          // 묶음 공개에서는 세 명 이상이 작성한 진료·처방의 반올림한 평균만 추가한다.
          if(!(categories.includes(key)||key==='consultTotal')||!Number.isSafeInteger(n)||n<0||n>1000000000||n%1000!==0)throw Error();
          costs[key]=n;
        }
        item.summary={costs,choices:[...new Set(summary.choices)]};
      }
      return item;
    }
    return {id,name,address,phone,entries:entries.map(entry=>{
      return {...reviewFields(entry,release),...priceFields(entry),...(uuid(entry.ref)?{ref:entry.ref}:{})};
    })};
  });
}
// 가려진 사본을 작은 칸으로 나눠 이웃한 칸의 밝기 차이만 저장한다. 원문이나 얼굴을 보관하지 않는다.
export function receiptPattern(pixels,width,height){
  const grid=new Float64Array(17*16),counts=new Uint32Array(grid.length);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const i=Math.floor(y*16/height)*17+Math.floor(x*17/width);
    grid[i]+=pixels[y*width+x];counts[i]++;
  }
  let pattern='';
  for(let y=0;y<16;y++)for(let x=0;x<16;x++){
    const i=y*17+x;
    pattern+=grid[i]/counts[i]+2<grid[i+1]/counts[i+1]?'1':'0';
  }
  return pattern;
}
const support={report:'id reason',resolve:'id decision checked',issues:'',revise:'id',catalog:'',unshare:'id'};
// 질문에는 회원이 직접 공개에 동의한 글만 받는다. 작성자와 권한은 서버가 로그인 상태에서 확인한다.
const postFields={questions:'',ask:'topic text consent',answer:'id text consent',removePost:'id'};
const topics=['비용·가격','모발이식','약물치료','두피관리','여성탈모','기타'];
function validPost(text){
  if(typeof text!=='string'||!text||text!==text.trim()||[...text].length>300)return false;
  // 전각 문자 등 모양만 다른 문자를 같은 기준으로 검사한다. 줄바꿈 외의 숨은 제어 문자는 거절한다.
  const simple=text.normalize('NFKC');
  if(/[\p{Cc}\p{Cf}\p{Cs}]/u.test(simple.replaceAll('\n','')))return false;
  // 태그, 메일, 링크, 전화번호와 긴 식별 번호는 다른 회원에게 노출하지 않는다.
  return !/[<>@]|(?:https?|ftp|tel|mailto|javascript|data)\s*:|www\s*\.|[a-z0-9가-힣-]\s*\.\s*(?:[a-z]{2,63}|한국)|(?:[0-9][\s.()\-+]*){8}|(?:[0-9]{1,3}\.){3}[0-9]{1,3}|[a-f0-9]{32}/iu.test(simple);
}
function questionRows(items){
  // DB가 나중에 다른 항목을 돌려줘도 계정 번호, 로그인 값, 동의 시각 등은 브라우저에 보내지 않는다.
  const post=({id,text,mine})=>{
    if(!uuid(id)||!validPost(text)||typeof mine!=='boolean')throw Error('글 확인 필요');
    return {id,text,mine};
  };
  if(!Array.isArray(items))throw Error('목록 확인 필요');
  return items.map(item=>{
    if(!topics.includes(item.topic)||!Array.isArray(item.answers))throw Error('질문 확인 필요');
    return {...post(item),topic:item.topic,answers:item.answers.map(post)};
  });
}
const fields={
  signup:'username password terms privacy',login:'username password',reset:'username recovery password',
  withdraw:'password',logout:'',status:'',feed:'',claim:'proof',verify:'otp',lock:'',queue:'',photo:'id',remove:'id',
  upload:'pixels width height consent sensitive masked',feedback:'id choice share',
  inspect:'id',decide:'id ticket state reason checked'
};
// 인증 앱에서 직접 입력할 수 있도록 최초 1회에만 20바이트를 Base32로 쓴다.
function activationKey(value){
  if(typeof value!=='string'||!/^[a-f0-9]{40}$/.test(value))throw Error();
  const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let out='',bits=0,buffer=0;
  for(const nibble of value){
    buffer=(buffer<<4)|parseInt(nibble,16);
    bits+=4;
    if(bits>=5){bits-=5;out+=alphabet[(buffer>>>bits)&31]}
  }
  return out;
}
const errors={
  invalid:[400,'입력 항목과 동의를 확인하세요.'],
  password:[400,'현재 비밀번호를 다시 확인하세요. 계정은 삭제되지 않았어요.'],
  denied:[401,'아이디와 인증 정보 또는 로그인 상태를 확인하세요.'],
  forbidden:[403,'권한이 없거나 만료됐어요. 검수 권한과 열람 여부를 확인하세요.'],
  missing:[404,'해당 자료를 찾을 수 없거나 기한이 끝났어요.'],
  conflict:[409,'중복된 요청이거나 이미 처리됐어요. 현재 내역을 확인하세요.'],
  slow:[429,'요청 한도에 도달했어요. 잠시 후 다시 시도하세요.'],
  unavailable:[503,'처리 결과를 확인하지 못했어요. 다시 보내기 전에 상태를 확인하세요.']
};
async function verifier(password,salt){
  const key=await crypto.subtle.importKey('raw',encode.encode(password),'PBKDF2',false,['deriveBits']);
  return hex(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',iterations:600000,salt:encode.encode(salt)},key,256));
}
// 소셜 계정을 연결하거나 끊을 때도 기존 로그인과 똑같은 방식으로 본인을 확인한다.
export {code,digest,random,verifier};
async function read(req){
  const max=1500000;
  if(!req.body||Number(req.headers.get('content-length'))>max)return null;
  const reader=req.body.getReader(),parts=[];
  let size=0;
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      if((size+=value.length)>max){await reader.cancel();return null}
      parts.push(value);
    }
    const data=new Uint8Array(size);
    let offset=0;
    for(const chunk of parts){data.set(chunk,offset);offset+=chunk.length}
    const parsed=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data));
    return size>2048&&parsed?.action!=='upload'?null:parsed;
  }catch{return null}
}
// 파일 형식·확장자를 신뢰하지 않는다. 8비트 회색조로 다시 그린 사진의 픽셀만 허용한다.
function decode({width:w,height:h,pixels}){
  if(!Number.isInteger(w)||w<200||w>800||!Number.isInteger(h)||h<200||h>1400||
    typeof pixels!=='string'||pixels.length!==4*Math.ceil(w*h/3)||!/^[A-Za-z0-9+/]+={0,2}$/.test(pixels))return null;
  try{
    const raw=atob(pixels);
    if(raw.length!==w*h||btoa(raw)!==pixels)return null;
    const result=new Uint8Array(raw.length);
    for(let i=0;i<raw.length;i++)result[i]=raw.charCodeAt(i);
    return result;
  }catch{return null}
}
function matchesSample(pixels,w,h){
  // 서울 시험에서는 서버가 생성한 두 도안과 그 위에 검게 가린 영역만 허용한다.
  return [0,1].some(index=>{
    const s=sample(index);
    if(w!==s.width||h!==s.height)return false;
    let hidden=0;
    for(let i=0;i<pixels.length;i++){
      if(pixels[i]===s.pixels[i])continue;
      if(pixels[i]!==0||++hidden>pixels.length*.45)return false;
    }
    // 변조된 그림이나 글자를 추가할 수 없도록 가림의 직사각형 경계 수도 제한한다.
    if(hidden){
      let boundaries=0,previous=new Set();
      for(let y=0;y<h;y++){
        const line=new Set();
        for(let x=0;x<w;x++){
          const i=y*w+x;
          if(pixels[i]===s.pixels[i])continue;
          const start=x;
          while(x+1<w&&pixels[y*w+x+1]!==s.pixels[y*w+x+1])x++;
          const run=start+'-'+x;
          if(!previous.has(run)&&++boundaries>32)return false;
          line.add(run);
        }
        previous=line;
      }
    }
    return true;
  });
}
export function careHandler(region,rpc,{samplesOnly=true,service=false,release=false,questions=false}={}){
  return async req=>{
    const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
      'Access-Control-Allow-Origin':'null','Access-Control-Allow-Methods':'POST, OPTIONS',
      'Access-Control-Allow-Headers':'content-type, x-region','Vary':'Origin'};
    const send=(status,data)=>Response.json(data,{status,headers});
    const fail=key=>{
      const [status,error]=Object.hasOwn(errors,key)?errors[key]:errors.unavailable;
      return send(status,{error});
    };
    const origin=req.headers.get('origin');
    if(origin!==null&&origin!=='null')return fail('forbidden');
    if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
    if(region!=='ap-northeast-2')return fail('unavailable');
    if(req.method!=='POST')return send(405,{error:'지원하지 않는 방식이에요.'});
    const url=new URL(req.url);
    if(!['/ht-care','/functions/v1/ht-care'].includes(url.pathname)||
       [...url.searchParams].some(([k,v])=>k!=='forceFunctionRegion'||v!==region)||
       !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers.get('content-type')||''))return fail('invalid');
    try{
      const body=await read(req);
      if(!body||typeof body.action!=='string')return fail('invalid');
      // 일반 시험판과 운영 후보에서는 설정이 없으므로 질문 요청이 DB에 도달하지 않는다.
      const post=service&&release&&questions===true&&Object.hasOwn(postFields,body.action);
      if(!post&&!Object.hasOwn(fields,body.action)&&!(service&&Object.hasOwn(support,body.action)))return fail('invalid');
      const {action,lab,token}=body;
      // 실제 표시 범위를 별도로 기록하는 회원용 서버에만 공개 철회 기능이 있다.
      if(action==='unshare'&&!release)return fail('invalid');
      const guest=['signup','login','reset'].includes(action);
      const required=post?postFields[action]:fields[action]??support[action];
      const keys=['action','lab',...(guest?[]:['token']),...required.split(' ').filter(Boolean)];
      // 화면의 체크를 건너뛴 요청도 검사한다. 미성년자의 답변은 부모의 신원 인증과 구별한다.
      if(release&&action==='signup'){
        const adult=body.ageBand==='adult'&&body.guardianDeclared===false;
        const teen=body.ageBand==='teen'&&body.guardianDeclared===true;
        if(body.notice!=='member-2'||(!adult&&!teen))return fail('forbidden');
        keys.push('ageBand','guardianDeclared','notice');
      }
      // STEP 3 전용 항목은 서버에서 켠 경우에만 받는다. 기존 서울 시험판에는 영향이 없다.
      if(service){
        if(action==='upload')keys.push('clinic');
        if(action==='feedback'){
          keys.push('priceConsent','clinic');
          if(release)keys.push('visibility');
          // 직접 쓴 글과 별도 동의는 한 쌍이다. 이전 선택형 요청은 그대로 지원한다.
          if(release&&Object.hasOwn(body,'reviewText'))keys.push('reviewText','reviewConsent');
        }
        if(action==='decide'&&body.state==='approved'){
          keys.push('clinic','costs','total','month');
          // 유형은 승인할 때만 입력한다. 반려 요청에는 금액이나 유형을 싣지 않는다.
          if(Object.hasOwn(body,'visitType'))keys.push('visitType');
        }
      }
      if(!code(lab)||(!guest&&!code(token)))return fail('denied');
      if(Object.keys(body).length!==keys.length||!keys.every(k=>Object.hasOwn(body,k)))return fail('invalid');
      const args={scope:await digest(lab)};
      if(guest){
        if(typeof body.username!=='string'||!(/^[a-z0-9_]{4,24}$/).test(body.username))return fail('invalid');
        args.handle=await digest('id:'+body.username);
      }else args.session=await digest(token);
      if(keys.includes('id')){
        if(!uuid(body.id))return fail('invalid');
        args.id=body.id;
      }
      let next,recovery,ticket;
      if(guest||action==='withdraw'){
        const {password}=body;
        if(typeof password!=='string'||password.length<15||password.length>128||!password.trim()||
          /^(?:sb_|eyJ)/.test(password.trim())||password===body.username||password===body.recovery)return fail('invalid');
        if(action==='signup'){
          if(body.terms!==true||body.privacy!==true)return fail('invalid');
          args.agreed=true;
          // 다른 가입자의 동의가 섞이지 않도록 이번 요청의 값만 DB에 전달한다.
          if(release)Object.assign(args,{ageBand:body.ageBand,guardianDeclared:body.guardianDeclared,notice:body.notice});
        }
        if(action==='reset'){
          if(!code(body.recovery))return fail('invalid');
          args.recovery=await digest(body.recovery);
        }
        // 고비용 비밀번호 검증 전에 DB에서 횟수와 접근 범위를 먼저 확인한다.
        args.purpose=action;
        const check=await rpc('prepare',args);
        if(check.error)return fail(check.error);
        const changing=action==='signup'||action==='reset';
        const salt=changing?random(16):check.salt;
        if(typeof salt!=='string'||!/^[0-9a-f]{32}$/.test(salt))return fail('unavailable');
        args.verifier=await verifier(password,salt);
        if(changing){
          args.salt=salt;
          recovery=random();
          args.newRecovery=await digest(recovery);
        }
        if(action==='signup'||action==='login'){
          next=random();
          args.next=await digest(next);
        }
      }else if(action==='ask'||action==='answer'){
        if(body.consent!==true||typeof body.text!=='string')return fail('invalid');
        if(action==='ask'){
          if(!topics.includes(body.topic))return fail('invalid');
          args.topic=body.topic;
        }
        const text=body.text.replace(/\r\n?/g,'\n').trim();
        if(!validPost(text))return send(400,{error:'글은 1~300자로 적고 연락처, 긴 번호, 링크와 태그는 빼 주세요.'});
        Object.assign(args,{text,consent:true});
      }else if(action==='claim'){
        if(!code(body.proof))return fail('forbidden');
        args.proof=await digest(body.proof);
      }else if(action==='verify'){
        if(typeof body.otp!=='string'||!/^\d{6}$/.test(body.otp))return fail('invalid');
        args.otp=body.otp;
        next=random();
        args.next=await digest(next);
      }else if(action==='upload'){
        if(body.consent!==true||body.sensitive!==true||body.masked!==true)return fail('invalid');
        if(service){
          if(!clinicId(body.clinic))return fail('invalid');
          args.clinic=body.clinic;
        }
        const pixels=decode(body);
        if(!pixels||samplesOnly&&!matchesSample(pixels,body.width,body.height))return fail('invalid');
        // 개발판이 제공한 두 가지 예시 사진이 운영 접수에 그대로 들어가는 실수를 막는다.
        // 다른 이미지의 진위는 여기서 판단하지 않으므로 별도 수동 검수는 여전히 필요하다.
        if(release&&matchesSample(pixels,body.width,body.height))
          return send(400,{error:'연습용 사진은 접수할 수 없어요. 본인의 영수증을 확인해 주세요.'});
        if(service)args.pattern=receiptPattern(pixels,body.width,body.height);
        Object.assign(args,{pixels:body.pixels,width:body.width,height:body.height,agreed:true});
      }else if(action==='feedback'){
        const written=keys.includes('reviewText');
        if(!(option(body.choice)||(written&&body.choice===null))||body.share!==true)return fail('invalid');
        if(written){
          if(body.visibility!=='individual'||body.reviewConsent!==true||typeof body.reviewText!=='string')return fail('invalid');
          const text=body.reviewText.replace(/\r\n?/g,'\n').trim();
          if(!validReview(text))return send(400,{error:'후기는 1~300자로 적고 연락처, 긴 식별번호, 링크는 빼 주세요.'});
          Object.assign(args,{reviewText:text,reviewConsent:true});
        }
        if(service){
          if(body.priceConsent!==true||!clinicId(body.clinic))return fail('invalid');
          args.clinic=body.clinic;
          args.priceConsent=true;
          // 검수 요청 때 본 안내와 서버가 적용하는 공개 기준이 같은지 DB에서 한 번 더 확인한다.
          if(release){
            if(!['private','grouped','individual'].includes(body.visibility))return fail('invalid');
            args.visibility=body.visibility;
          }
        }
        Object.assign(args,{choice:body.choice,share:true});
      }else if(action==='report'){
        // 신고 사유는 미리 정한 번호만 받는다. 개인 연락처나 의료정보가 자유 입력되는 일을 막는다.
        if(!option(body.reason))return fail('invalid');
        args.reason=body.reason;
      }else if(action==='resolve'){
        if(!['keep','hide'].includes(body.decision)||body.checked!==true)return fail('invalid');
        Object.assign(args,{decision:body.decision,checked:true});
      }else if(action==='inspect'){
        ticket=random();
        args.ticket=await digest(ticket);
      }else if(action==='decide'){
        if(!code(body.ticket)||body.checked!==true||!['approved','rejected'].includes(body.state)||
          (body.state==='approved'?body.reason!==null:!option(body.reason)))return fail('invalid');
        Object.assign(args,{ticket:await digest(body.ticket),state:body.state,reason:body.reason,checked:true});
        // 금액 수정 권한은 열람 확인을 마친 검수자에게만 있다. 반려한 가격은 보내지 않는다.
        if(service&&body.state==='approved'){
          if(!clinicId(body.clinic)||!confirmedPrice(body))return fail('invalid');
          Object.assign(args,clinicFields(body),priceFields(body));
        }
      }
      const result=await rpc(action,args);
      if(action==='verify'&&result.error==='forbidden')return send(403,{error:'인증번호가 틀렸거나 이미 사용했어요. 앱의 새 번호를 확인하세요.'});
      if(action==='verify'&&result.error==='slow')return send(429,{error:'시도 횟수를 초과했어요. 10분 후 다시 시도하세요.'});
      if(result.error)return fail(result.error);
      if(post&&action==='questions')return send(200,{items:questionRows(result.items)});
      if(action==='claim')return send(200,{setupKey:activationKey(result.setup)});
      // 응답 필드를 허용 목록으로 제한한다. 사진·인증값·사용자 이름은 후기 목록에 포함하지 않는다.
      if(action==='status'||action==='queue'){
        if(!Array.isArray(result.items))return fail('unavailable');
        const items=result.items.map(row=>{
          const {id,state,created,expires,reason,hasPhoto}=row;
          const hospital=service?clinicFields(row):{};
          if(!uuid(id)||!Number.isSafeInteger(created))throw Error();
          // 대기 중인 글은 회원이 취소하거나 고칠 수 있다. 목록에 원문이나 선택한 문장을 남기지 않는다.
          if(release&&action==='queue'){
            if(!Number.isSafeInteger(expires)||typeof row.written!=='boolean')throw Error();
            return {id,created,expires,...hospital,written:row.written};
          }
          const review=reviewFields(row,release,action==='status'&&['private','expired','rejected'].includes(state));
          if(action==='queue'){
            if(!Number.isSafeInteger(expires))throw Error();
            return {id,created,...review,expires,...hospital};
          }
          if(!['private','pending','approved','rejected','expired'].includes(state)||
            !Number.isSafeInteger(expires)||(reason!==null&&!option(reason)))throw Error();
          if(release&&state==='approved'&&typeof row.displaying!=='boolean')throw Error();
          return {id,state,created,expires,...review,reason,hasPhoto:hasPhoto===true,...hospital,
            ...(release&&state==='approved'?{displaying:row.displaying}:{}),
            ...(service&&state==='approved'?priceFields(row):{})};
        });
        if(action==='queue'){
          if(!Number.isSafeInteger(result.reviewUntil)||!Number.isSafeInteger(result.serverTime))return fail('unavailable');
          return send(200,{items,reviewUntil:result.reviewUntil,serverTime:result.serverTime});
        }
        const reviewer=result.reviewer===true&&Number.isSafeInteger(result.reviewUntil);
        if(!Number.isSafeInteger(result.serverTime))return fail('unavailable');
        return send(200,{items,reviewer,reviewUntil:reviewer?result.reviewUntil:null,serverTime:result.serverTime,
          canEnroll:result.canEnroll===true,canVerify:result.canVerify===true});
      }
      if(service&&action==='catalog')return send(200,{clinics:catalogRows(result.clinics,release)});
      if(service&&action==='issues'){
        const stats={};
        for(const key of ['members','pending','urgent','approved','rejected','reports']){
          if(!Number.isSafeInteger(result[key])||result[key]<0)return fail('unavailable');
          stats[key]=result[key];
        }
        const issues=result.issues.map(row=>{
          if(!uuid(row.id)||!Number.isSafeInteger(row.count)||!row.reasons.every(option))throw Error();
          return {id:row.id,...reviewFields(row,release),count:row.count,reasons:row.reasons,...clinicFields(row),...priceFields(row)};
        });
        return send(200,{stats,issues});
      }
      if(action==='feed')return send(200,{choices:result.choices.filter(option)});
      if(action==='upload')return uuid(result.id)?send(201,{id:result.id}):fail('unavailable');
      if(action==='photo'||action==='inspect'){
        const raw=decode(result);
        if(!raw)return fail('unavailable');
        const {width,height,pixels,expires,serverTime}=result;
        if(!Number.isSafeInteger(expires)||!Number.isSafeInteger(serverTime)||expires<=serverTime)return fail('missing');
        if(action==='photo')return send(200,{width,height,pixels,expires,serverTime});
        // 판독은 영수증 종류·날짜·금액 후보만 제공한다. 관리자 결정은 별도 요청에서 확인한다.
        let summary={kind:'unknown',date:null,amount:null};
        // 회원용 검수에서는 조제·진료 날짜를 결제일로 간주하지 않는다.
        try{summary=analyzeReceipt(raw,width,height,release)}catch{}
        if(!Number.isSafeInteger(result.reviewUntil))return fail('unavailable');
        return send(200,{width,height,pixels,ticket,summary,expires,serverTime,reviewUntil:result.reviewUntil,
          // 목록을 연 뒤 회원이 수정할 수 있으므로 열람표를 발급한 시점의 후기만 함께 보낸다.
          ...(release?reviewFields(result,true):{}),
          ...(service?{...clinicFields(result),similar:result.similar===true}:{})});
      }
      if(result.ok!==true)return fail('unavailable');
      return send(action==='signup'?201:200,{ok:true,...(next?{token:next}:{}),...(recovery?{recovery}:{})});
    }catch{return fail('unavailable')}
  };
}
