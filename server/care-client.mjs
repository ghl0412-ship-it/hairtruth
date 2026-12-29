// 인증 정보는 열린 화면의 메모리에만 유지한다. 가상 검사의 접근 권한은 임시 검사기가 전달한다.
export function makeClient(sameSite=false,serviceEndpoint=''){
  // 운영 후보 화면은 조립 시 검증한 전용 주소만 사용한다. URL 쿼리나 저장값으로 바꿀 수 없다.
  const endpoint=serviceEndpoint||(sameSite?'/functions/v1/ht-care':'https://czvwbhureqzcdbobtmfz.supabase.co/functions/v1/ht-care?forceFunctionRegion=ap-northeast-2');
  const code=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
  let lab='',token='',version=0;
  async function api(action,fields={}){
    if(!sameSite&&!lab)throw Object.assign(Error('비공개 검사 연결이 필요해요. 검사 프로그램에서 열어 주세요.'),{status:403});
    const current=version,started=performance.now();
    // 로그인 전과 기존 회원의 계정 연결을 구분한다. 로그아웃한 요청에는 빈 로그인 값을 덧붙이지 않는다.
    const socialLogin=['socialStart','socialFinish'].includes(action)&&fields.purpose==='login';
    const guest=['signup','login','reset'].includes(action)||socialLogin||(action==='socialList'&&!token);
    const body=JSON.stringify({...fields,action,...(sameSite?{}:{lab}),...(guest?{}:{token})});
    const response=await fetch(endpoint,{method:'POST',mode:'cors',redirect:'error',credentials:'omit',
      cache:'no-store',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(22000),
      headers:{'content-type':'application/json','x-region':'ap-northeast-2'},body});
    const data=await response.json();
    if(version!==current)throw Error();
    if(!response.ok){
      let msg=typeof data.error==='string'&&data.error.length<160?data.error:'요청을 완료하지 못했어요.';
      if(action==='signup'&&response.status===409)msg='이미 사용 중인 아이디예요. 다른 아이디를 선택하세요.';
      if(action==='upload'&&response.status===409)msg='같은 영수증이 있어요. 다시 접수하려면 먼저 기존 내역을 삭제하세요.';
      // 서버가 저장 전에 접수를 중지했다고 명확히 알려 준 경우만 점검 안내를 사용한다.
      const paused=response.status===503&&data.code==='intake_paused';
      throw Object.assign(Error(msg),{status:response.status,paused});
    }
    if(action==='login'||action==='signup'||action==='verify'||(socialLogin&&action==='socialFinish')){
      if(!code(data.token))throw Error();
      token=data.token;
      delete data.token;
    }
    // PC 시계가 서버와 달라도 사진이나 검수 권한의 사용 시간이 늘어나지 않게 한다.
    if(['status','inspect','photo','queue'].includes(action)){
      const elapsed=Math.ceil(performance.now()-started);
      const left=until=>Number.isSafeInteger(until)&&Number.isSafeInteger(data.serverTime)
        ?Math.max(0,until-data.serverTime-elapsed):0;
      data.reviewRemaining=left(data.reviewUntil);
      if(action==='status'||action==='queue'){
        for(const item of data.items)item.remaining=left(item.expires);
      }else data.remaining=left(data.expires);
    }
    if(action==='withdraw'||action==='logout'||action==='reset')api.clear();
    return data;
  }
  api.clear=()=>{token='';version++};
  api.connect=value=>{if(!code(value))throw Error();api.clear();lab=value};
  return api;
}
