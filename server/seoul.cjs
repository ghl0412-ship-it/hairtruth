'use strict';
const {supabase,version,accounts,ref,endpoint}=require('./free-store.cjs');
async function preflight(request=fetch){
  try{
    const res=await request(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({op:'ready',args:{}}),redirect:'error',signal:AbortSignal.timeout(9000)});
    // 사내 차단 페이지 등에서 오는 일반적인 403 응답만으로는 키를 받지 않는다.
    if(res.status!==401||res.redirected||(await res.json()).message!=='No API key found in request')throw Error();
  }catch(error){
    if(['ENOTFOUND','EAI_AGAIN'].includes(error.cause?.code))
      throw Error('서울 시험 서버 주소를 찾지 못했습니다. 인터넷 연결이나 DNS 설정을 확인하세요. 키는 입력받지 않았습니다.');
    throw Error('서울 시험 서버의 연결 상태나 접근 제한을 확인하지 못했습니다. 키를 사용하지 않고 중단했습니다.');
  }
}
// 사용자 입력은 화면에 다시 쓰지 않는다. 파일, 명령행 인수, 자식 프로세스로도 넘기지 않는다.
function readSecret(input=process.stdin,onInput=()=>{}){
  if(!input.isTTY)throw Error('직접 연 터미널에서 실행하세요.');
  return new Promise((resolve,reject)=>{
    const raw=input.isRaw;
    let value='',notified=false;
    function finish(key){
      input.off('data',receive);
      input.pause();
      input.setRawMode(!!raw);
      value='';
      if(key)resolve(key);else reject(Error('키 입력을 취소했습니다.'));
    }
    function receive(bytes){
      for(const char of bytes.toString()){
        if(char==='\x03'||char==='\x1b'||value.length>256)return finish();
        if(char==='\r'||char==='\n')return finish(value.trim());
        if(char==='\b'||char==='\x7f')value=value.slice(0,-1);
        else{
          value+=char;
          // 입력 여부만 한 번 알린다. 키의 길이, 일부 문자, 실제 값은 출력하지 않는다.
          if(!notified&&!/\s/.test(char)){
            notified=true;
            onInput();
          }
        }
      }
    }
    input.setRawMode(true);
    input.on('data',receive);
    input.resume();
  });
}
async function connect(request=fetch,read=readSecret){
  await preflight(request);
  if(read===readSecret)console.log('연결 확인 완료. hairtruth-sandbox의 API Keys → Secret keys → default 옆 복사 버튼을 누르세요.\n이 창에 붙여넣고 Enter를 누르세요. 글자는 표시되지 않습니다. 취소는 Ctrl+C입니다.');
  const secret=read===readSecret
    ?await readSecret(process.stdin,()=>console.log('입력이 감지됐어요. 다시 붙여넣지 말고 Enter를 누르세요.'))
    :await read();
  if(!secret.startsWith('sb_secret_'))throw Error('서울 시험 서버의 Secret keys 항목을 확인하세요. 입력한 값은 전송하지 않았습니다.');
  const call=supabase({HT_TRIAL_REF:ref,HT_TRIAL_SECRET:secret},request);
  let ready;
  try{ready=await call('ready',{})}catch(error){
    if([401,403].includes(error.code))throw Error('서울 시험 서버에서 키 또는 권한을 확인하지 못했습니다. HairTruth 조직의 hairtruth-sandbox를 확인하세요.');
    if(error.code===429)throw Error('서울 시험 서버의 요청 한도에 도달했습니다. 잠시 후 다시 시도하세요.');
    if(error.code===404)throw Error('서울 시험 DB 연결 함수를 찾지 못했습니다. 키를 새로 만들지 마세요.');
    throw error;
  }
  if(ready!==version)throw Error('서울 시험 DB 버전이 맞지 않습니다. 서버를 열지 않았습니다.');
  if(read===readSecret)console.log('헤어트루스 서울 시험 서버 연결 확인 완료');
  return call;
}
// 기존 시험 사용자가 있으면 가입·탈퇴 시험을 시작하지 않는다. 남은 계정도 일괄 삭제하지 않는다.
async function verifyEmpty(call){
  for(const name of accounts){
    if(await call('user',{name})!==null)throw Error('사용 중인 시험 계정이 있습니다. 기존 자료는 유지합니다.');
  }
}
if(require.main===module){
  const task=process.argv.includes('--check')?preflight().then(()=>console.log('서울 서버 응답 및 무인증 접근 차단 확인. 키는 사용하지 않았습니다.')):connect();
  task.catch(e=>{console.error(e.message);process.exitCode=1});
}
module.exports={ref,preflight,readSecret,connect,verifyEmpty};
