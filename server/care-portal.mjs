import {careHandler} from './care-handler.mjs';

// 일반 가입 화면용 서버 진입점. 시험용 주소와 달리 사용자에게 접근 코드를 입력받지 않는다.
// 운영 도메인 연결은 별도 승인 후 설정한다. 권한 부여 경로는 공개 요청에서 사용할 수 없다.
export function memberPortal({region,rpc,origin,scopeKey,samplesOnly=true,service=false,release=false,paused=false,social,questions=false}){
  if(!/^[a-f0-9]{64}$/.test(scopeKey)||typeof origin!=='string'||new URL(origin).origin!==origin||
     !(origin.startsWith('https://')||/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)))throw Error('서버 설정 확인 필요');
  // 시험판과 회원용 요청을 분리한다. 이 설정은 브라우저 요청으로 바꿀 수 없다.
  // 가입자의 실제 답변은 해당 요청에서만 검사한다. 미리 동의한 것으로 채워 넣지 않는다.
  // 질문 기능은 시험 서버가 켠 경우만 허용한다. 브라우저가 본문에 보낸 설정은 사용하지 않는다.
  const handler=careHandler(region,rpc,{samplesOnly,service,release,questions});
  const denied=()=>Response.json({error:'허용되지 않은 요청이에요.'},{status:403,headers:{'cache-control':'no-store'}});
  return async req=>{
    if(req.url!==origin+'/functions/v1/ht-care'||req.method!=='POST'||req.headers.get('origin')!==origin||
      req.headers.get('content-type')!=='application/json'||!req.body)return denied();
    const reader=req.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
    let input='',total=0;
    try{
      for(;;){
        const {done,value}=await reader.read();
        if(done)break;
        total+=value.length;
        if(total>1500000){await reader.cancel();return denied()}
        input+=decoder.decode(value,{stream:true});
      }
      const obj=JSON.parse(input+decoder.decode());
      if(!obj||typeof obj!=='object'||Array.isArray(obj)||'lab' in obj||
        (obj.action==='claim'&&(!obj.token||!obj.proof)))return denied();
      // 외부 로그인은 준비된 회원 서버에서만 처리한다. 일반 접수나 사진을 이 경로로 보내지 않는다.
      if(release&&social&&['socialList','socialStart','socialFinish','socialUnlink'].includes(obj.action)){
        if(total>8192)return denied();
        return await social(obj,paused);
      }
      // 점검 중에도 본인 내역 조회, 삭제, 신고와 탈퇴는 계속 가능하게 한다.
      // 점검 중에는 질문과 답변도 새로 쓰지 못한다. 기존 글의 조회와 삭제는 계속 가능하다.
      if(questions&&paused&&['ask','answer'].includes(obj.action))
        return Response.json({code:'intake_paused',error:'점검 중이라 글을 등록할 수 없어요. 잠시 후 다시 시도해 주세요.'},{status:503});
      if(paused&&['signup','upload','feedback','decide'].includes(obj.action))
        return Response.json({code:'intake_paused',error:'점검 중이라 회원가입, 영수증 접수와 검수를 잠시 쉬고 있어요. 점검 후 다시 시도해 주세요.'},{status:503});
      // 서버에서 직접 요청 객체를 넘긴다. 입력된 원본이나 연결 키로 외부 네트워크를 호출하지 않는다.
      return await handler(new Request(req.url,{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({...obj,lab:scopeKey})}));
    }catch{return denied()}
  };
}
