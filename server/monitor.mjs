// 실행 승인과 서버 설정이 갖춰져야만 상태를 조회한다. 기본 실행은 외부 통신 없는 연습이다.
import {projectURL} from './hosted-member.mjs';
import {deliveryState} from './alert-state.mjs';
import {homedir} from 'node:os';
import {join} from 'node:path';

const fields=['expiredPhotos','urgent','pending','failedChecks','cleanupMinutes'];
const labels={
  expired:'보관 기한이 지난 사진이 남아 있어요',cleanup:'사진 정리 작업이 늦어지고 있어요',
  urgent:'두 시간 안에 만료될 검수 요청이 있어요',backlog:'검수 대기가 많아요',
  access:'최근 10분간 권한 거절, 검수 잠금 또는 인증 실패가 있었어요',
  unavailable:'상태를 조회할 수 없어요',invalid:'상태 응답을 확인할 수 없어요',
  recovered:'정상 범위로 돌아왔어요'
};
const signal=(status,reasons)=>({status,reasons});

// 운영 DB가 보내는 다섯 개의 합계만 읽는다. 뜻밖의 문자열이나 개별 기록은 기록·전달하지 않는다.
export function evaluateHealth(row){
  if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).length!==fields.length||
    fields.some(k=>!Object.hasOwn(row,k)||!Number.isSafeInteger(row[k])||row[k]<0)||row.urgent>row.pending)
    return signal('critical',['invalid']);
  const reasons=[];
  if(row.expiredPhotos>0)reasons.push('expired');
  if(row.cleanupMinutes>5)reasons.push('cleanup');
  const critical=reasons.length>0;
  if(row.urgent>0)reasons.push('urgent');
  if(row.pending>=20)reasons.push('backlog');
  if(row.failedChecks>0)reasons.push('access');
  return signal(critical?'critical':reasons.length?'warning':'healthy',reasons);
}

function configuration(env){
  // 프로젝트 번호와 주소를 대조해 시험용 서버나 임의의 주소로 서버 키를 보내지 않는다.
  if(env.HT_RELEASE!=='approved-v1')throw Error();
  const base=projectURL(env.HT_PROJECT);
  if(env.SUPABASE_URL?.replace(/\/$/,'')!==base)throw Error();
  const key=JSON.parse(env.SUPABASE_SECRET_KEYS||'{}').default;
  if(typeof key!=='string'||!/^sb_secret_[A-Za-z0-9_-]{20,}$/.test(key))throw Error();
  let endpoint;
  if(env.HT_ALERTS==='enabled-v1'){
    // 별도로 승인한 HTTPS 호스트에만 알린다. 알림 주소는 서버의 비밀 설정에만 둔다.
    const url=new URL(env.HT_ALERT_URL);
    if(url.protocol!=='https:'||url.hostname!==env.HT_ALERT_HOST||url.port||url.username||url.password||
      url.hash||url.origin===base||!/^([a-z0-9-]+\.)+[a-z]{2,}$/.test(url.hostname)||
      /\.(local|localhost|internal)$/.test(url.hostname)||url.href.includes(key))throw Error();
    endpoint=url.href;
  }else if(env.HT_ALERTS&&env.HT_ALERTS!=='off')throw Error();
  return {base,key,endpoint};
}

// 알림 전송과 조회 오류는 상태 코드만 확인한다. 읽지 않을 본문이 계속 연결을 붙잡지 않게 한다.
async function discard(response){
  try{await response.body?.cancel()}catch{/* 이미 끊긴 통신도 별도로 기록하지 않는다. */}
}

// 다섯 개 숫자만 담은 응답은 작다. 크기 표시가 없거나 압축돼 있어도 읽을 때 직접 한도를 확인한다.
async function readHealth(response){
  const reader=response.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
  let size=0,text='';
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)return evaluateHealth(JSON.parse(text+decoder.decode()));
      size+=value.byteLength;
      if(size>4096)return signal('critical',['invalid']);
      text+=decoder.decode(value,{stream:true});
    }
  }finally{
    reader.releaseLock();
    await discard(response);
  }
}

// 주소·원문·개인정보를 포함할 수 있는 예외는 밖으로 내보내지 않는다.
// HTTP 요청 함수를 바꿔 넣을 수 있어 시험 중에는 인터넷에 연결할 필요가 없다.
async function inspect({base,key},transport){
  try{
    const response=await transport(base+'/rest/v1/rpc/ht_health',{
      method:'POST',body:'{}',headers:{apikey:key,'content-type':'application/json'},
      signal:AbortSignal.timeout(9000),redirect:'error',cache:'no-store'
    });
    if(!response.ok||response.redirected){
      await discard(response);
      return signal('critical',['unavailable']);
    }
    try{return await readHealth(response)}
    catch{return signal('critical',['invalid'])}
  }catch{return signal('critical',['unavailable'])}
}

async function notify(endpoint,health,transport,missed){
  // 조회용 키, 원본 응답, 회원 정보, 서버 주소를 알림 요청에 넣지 않는다.
  const state={critical:'긴급',warning:'주의',healthy:'복구'}[health.status];
  // 전송 실패 중 문제가 사라져도 놓친 사유와 현재 상태를 한 번에 알려 준다.
  const text='[헤어트루스 '+state+'] '+(health.reasons.map(k=>labels[k]).join(' · ')||'확인한 항목이 정상 범위로 돌아왔어요.')+
    (missed.length?' 이전에 전달되지 않은 상태 — '+missed.map(k=>labels[k]).join(' · '):'');
  try{
    const response=await transport(endpoint,{
      method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({text}),
      signal:AbortSignal.timeout(6000),redirect:'error',cache:'no-store'
    });
    await discard(response);
    return response.ok&&!response.redirected;
  }catch{return false}
}

// 같은 문제는 15분 뒤에 다시 알린다. 새로운 문제나 복구는 바로 알리고 전송 실패는 다음 검사에서 재시도한다.
export function createMonitor({env={},transport=globalThis.fetch,now=Date.now,directory}={}){
  let storage;
  return async function check(){
    if(env.HT_MONITOR!=='enabled-v1')return {status:'disabled',alert:'off'};
    let config;
    try{config=configuration(env)}catch{return {status:'configuration-error',alert:'off'}}
    const health=await inspect(config,transport);
    if(!config.endpoint)return {...health,alert:'off'};
    storage??=deliveryState(directory,env.HT_PROJECT,labels);
    const result=alert=>({...health,alert,...(storage.failed()?{persistence:'failed'}:{})});
    const prior=storage.read(),elapsed=now()-prior.sentAt;
    const same=prior.last.join(',')===health.reasons.join(',');
    // 재시작과 시계가 뒤로 바뀐 경우를 구분한다. 시각이 잘못돼 경보가 무한정 미뤄져서는 안 된다.
    if(!prior.pending.length&&same&&(!health.reasons.length||(elapsed>=0&&elapsed<15*60000)))
      return result('quiet');

    // 전송 직전에 기록한다. 전송 도중 멈추더라도 수신 완료로 잘못 판단하지 않는다.
    const current=health.reasons.length?health.reasons:['recovered'];
    const missed=prior.pending.filter(reason=>!current.includes(reason));
    storage.save({...prior,pending:[...missed,...current]});
    if(!await notify(config.endpoint,health,transport,missed))return result('failed');
    storage.save({version:1,last:health.reasons,sentAt:now(),pending:[]});
    return result('sent');
  };
}

// 직전 점검이 끝난 후에만 다음 검사를 예약한다. 실행을 멈추면 예약도 지운다.
export function schedule(check,publish,{later=setTimeout,cancel=clearTimeout}={}){
  let timer,stopped=false;
  async function tick(){
    if(stopped)return;
    const result=await check();
    if(stopped)return;
    publish(result);
    if(!stopped&&!['disabled','configuration-error'].includes(result.status))timer=later(tick,60000);
  }
  const ready=tick();
  return {ready,stop(){stopped=true;if(timer!==undefined)cancel(timer)}};
}

// 명령줄에서 직접 실행할 때만 시작한다. 인수가 없으면 실제 환경변수가 있어도 조회하거나 보내지 않는다.
if(import.meta.main){
  const mode=process.argv[2],args=process.argv.slice(2);
  function log(result){
    console.log(JSON.stringify(result));
    // 알림 전송·기록 실패도 장애로 다룬다. 서비스가 정상이어도 실패를 숨기지 않는다.
    process.exitCode=result.alert==='failed'||result.persistence==='failed'?2:
      result.status==='warning'?1:result.status==='healthy'?0:2;
  }
  if(!args.length||(args.length===1&&mode==='--dry-run')){
    const fixture={expiredPhotos:0,urgent:1,pending:2,failedChecks:0,cleanupMinutes:1};
    console.log(JSON.stringify({mode:'dry-run',network:false,example:evaluateHealth(fixture),alert:'off'}));
  }else if(args.length===1&&(mode==='--once'||mode==='--watch')){
    // 운영 명령으로 알림을 켠 경우만 기록한다. 기본 경로는 홈페이지 폴더와 분리한다.
    const directory=process.env.HT_MONITOR_DIR??join(homedir(),'.hairtruth-monitor');
    const check=createMonitor({env:process.env,directory});
    if(mode==='--once')log(await check());
    else{
      const watcher=schedule(check,log);
      process.once('SIGINT',()=>watcher.stop());
      process.once('SIGTERM',()=>watcher.stop());
      await watcher.ready;
    }
  }else{
    console.error('옵션은 --dry-run, --once, --watch 중 하나를 선택하세요.');
    process.exitCode=2;
  }
}
