'use strict';
const {randomUUID}=require('node:crypto');
const {analyze}=require('./analyze.cjs');
// 서버가 정한 항목만 공개한다. 연락처, 사진, 사용자 이름은 공개 응답으로 보내지 않는다.
const choices=['진찰료와 약값을 나눠 안내받았어요.','검사 전에 추가 비용을 안내받았어요.','결제할 때 추가 비용을 알게 됐어요.','비용 항목별 설명을 듣지 못했어요.'];
const reasons=['영수증을 읽기 어려움','접수 대상과 다른 자료','개인정보가 보임','중복 또는 확인 불가'];
function reviews(store,readBody,fail){
  let grant,opened,busy=false;
  let version=0;
  async function authorize(name){
    const turn=++version;
    opened=grant=null;
    const sessions=await store.active(name);
    if(turn!==version)return false;
    if(sessions.length!==1)return false;
    grant={hash:sessions[0].hash,until:Date.now()+600000};
    return true;
  }
  const allowed=token=>grant&&grant.until>Date.now()&&store.matches(token,grant.hash);
  // 로그인 조회 직후 화면 표시용으로만 쓴다. 검수·승인 요청은 아래에서 다시 검증한다.
  const reviewer=(user,token)=>!!user&&!!allowed(token);
  async function route(req,send,url,user,token){
    const method=req.method;
    if(url==='/api/experiences'&&method==='GET'){
      return send(200,(await store.published()).map(row=>row.choice).filter(v=>choices.includes(v)));
    }
    if(!user)fail(401,'로그인이 필요합니다.');
    const canReview=async()=>!!allowed(token)&&(await store.current(token))?.id===user.id&&!!allowed(token);
    if(url==='/api/options'&&method==='GET')return send(200,{choices,reviewer:reviewer(user,token)});
    if(url==='/api/inbox'&&method==='GET'){
      const rows=await store.list(user.id);
      return send(200,{rows,choices,reviewer:reviewer(user,token)});
    }
    async function input(){
      if(req.headers['content-type']!=='application/json')fail(415,'입력 형식을 확인하세요.');
      const bytes=await readBody(req,2048);
      let data;
      try{data=JSON.parse(bytes.toString())}catch{}
      if(!data||typeof data.id!=='string'||!/^[a-f0-9-]{36}$/.test(data.id))fail(400,'접수 번호를 확인하세요.');
      if((await store.current(token))?.id!==user.id)fail(401,'다시 로그인하세요.');
      return data;
    }
    if(url==='/api/feedback'&&method==='POST'){
      const {id,choice,consent,share}=await input();
      if(!choices.includes(choice)||consent!==true||share!==true)fail(400,'후기 선택과 시험판 표시 동의를 확인하세요.');
      if(!await store.submit(user.id,id,choice))fail(409,'이미 제출했거나 접수가 만료됐습니다.');
      return send(201,{ok:true});
    }
    if(!await canReview())fail(403,'검수 권한을 확인하세요.');
    if(url==='/api/moderation'&&method==='GET'){
      const current=grant,items=await store.queue(user.id);
      if(!await canReview()||current!==grant)fail(403,'검수 권한이 만료됐습니다.');
      return send(200,{items,reasons,until:grant.until});
    }
    if(method!=='POST')fail(404,'요청을 확인하세요.');
    const data=await input();
    if(!await canReview())fail(403,'검수 권한이 만료됐습니다.');
    if(url==='/api/inspect'){
      if(busy)fail(429,'다른 사진을 판독 중입니다.');
      const current=grant;
      busy=true;
      let summary,photo;
      try{
        photo=await store.evidence(user.id,data.id);
        if(!photo)fail(404,'검수할 수 없는 접수입니다.');
        summary=await analyze(photo);
      }finally{busy=false}
      const pending=(await store.queue(user.id)).some(row=>row.id===data.id);
      if(!pending||!await canReview()||current!==grant)fail(409,'목록을 다시 확인하세요.');
      // 사진을 열어 본 세션만 해당 건을 처리할 수 있다. 판독 결과는 승인 조건이 아니다.
      store.audit(data.id,user.id,'inspect');
      opened={id:data.id,ticket:randomUUID()};
      return send(200,{ticket:opened.ticket,summary,image:photo.toString('base64')});
    }
    if(url==='/api/decide'){
      const {id,ticket,state,reason,checked}=data;
      if(!opened||opened.id!==id||opened.ticket!==ticket||checked!==true)fail(403,'먼저 사진을 열고 직접 확인하세요.');
      if(!['approved','rejected'].includes(state)||state==='rejected'&&!reasons.includes(reason))fail(400,'검수 결과를 확인하세요.');
      opened=null;
      if(!await store.decide(user.id,id,state,state==='rejected'?reason:null))fail(409,'검수가 끝났거나 만료됐습니다.');
      return send(200,{ok:true});
    }
    fail(404,'페이지가 없습니다.');
  }
  return {authorize,route,reviewer};
}
function consoleReview(authorize){
  if(!process.stdin.isTTY)return;
  console.log('검수 권한 10분 부여: 별도 브라우저에서 로그인 후 이 창에 review 아이디 입력 (해제: revoke)');
  require('node:readline').createInterface({input:process.stdin,output:process.stdout}).on('line',async line=>{
    try{
      if(line==='revoke'){await authorize('');console.log('검수 권한 해제');return}
      if(/^review [a-z0-9_]{4,24}$/.test(line))console.log(await authorize(line.slice(7))?'권한 부여 완료. 계정 화면을 새로고침하세요.':'권한 없음. 해당 아이디의 로그인 세션이 정확히 하나여야 합니다.');
    }catch{console.error('권한을 확인하지 못했습니다.')}
  });
}
module.exports={reviews,consoleReview,choices,reasons};
