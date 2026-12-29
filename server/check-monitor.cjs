'use strict';
// 실제 네트워크를 대체하는 가짜 함수만 사용한다. 회원 자료나 실행 환경의 비밀값을 읽지 않는다.
const assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
async function test(){
  const {evaluateHealth,createMonitor,schedule}=await import('./monitor.mjs');
  const ok={expiredPhotos:0,urgent:0,pending:0,failedChecks:0,cleanupMinutes:1};
  const testProject='x'.repeat(20),base='https://'+testProject+'.supabase.co';
  const key='sb_secret_'+randomBytes(18).toString('hex');
  const env={HT_PROJECT:testProject,SUPABASE_URL:base+'/',SUPABASE_SECRET_KEYS:JSON.stringify({default:key}),
    HT_RELEASE:'approved-v1',HT_MONITOR:'enabled-v1',HT_ALERTS:'enabled-v1',
    HT_ALERT_HOST:'alert.example.invalid',HT_ALERT_URL:'https://alert.example.invalid/test-route'};
  let clock=0,health=ok,calls=[],alerts=[],broken=false;
  const transport=async (url,options)=>{
    if(url===env.HT_ALERT_URL){
      alerts.push(options);
      if(broken)throw Error('예외에 포함된 가상 비밀 '+key);
      return new Response(null,{status:204});
    }
    calls.push({url,options});
    return health instanceof Response?health:Response.json(health);
  };
  const build=override=>createMonitor({env:{...env,...override},transport,now:()=>clock});
  // 필수 승인 또는 주소 검증이 빠진 경우에는 가짜 전송조차 호출되지 않아야 한다.
  assert.equal((await createMonitor({transport})()).status,'disabled');
  assert.equal((await build({HT_MONITOR:''})()).status,'disabled');
  for(const update of [{HT_RELEASE:''},{HT_PROJECT:'test'},{SUPABASE_URL:'https://not-a-project.invalid'},
    {SUPABASE_SECRET_KEYS:'{}'},{HT_ALERT_URL:'http://alert.example.invalid'},{HT_ALERT_HOST:'other.example.invalid'},
    {HT_ALERT_URL:'https://sample@alert.example.invalid/test'},{HT_ALERTS:'typo'}])
    assert.equal((await build(update)()).status,'configuration-error');
  assert.equal(calls.length+alerts.length,0);
  console.log('PASS 기본 비활성화, 전용 프로젝트·서버 키·별도 HTTPS 수신처 설정 확인');
  assert.equal(evaluateHealth({...ok,cleanupMinutes:5,pending:19}).status,'healthy');
  for(const patch of [{pending:20},{urgent:1,pending:1},{failedChecks:1}])assert.equal(evaluateHealth({...ok,...patch}).status,'warning');
  for(const patch of [{expiredPhotos:1},{cleanupMinutes:6},{urgent:2,pending:1},{urgent:-1},{failedChecks:'1'},{cleanupMinutes:null}])
    assert.equal(evaluateHealth({...ok,...patch}).status,'critical');
  const check=build();
  assert.deepEqual(await check(),{status:'healthy',reasons:[],alert:'quiet'});
  assert.equal(calls[0].url,base+'/rest/v1/rpc/ht_health');
  const req=calls[0].options;
  assert.equal(req.method,'POST');assert.equal(req.body,'{}');
  assert.ok(req.headers.apikey===key);
  assert.equal(req.redirect,'error');assert.ok(req.signal instanceof AbortSignal);
  health={...ok,expiredPhotos:2};
  assert.equal((await build({HT_ALERTS:'off'})()).alert,'off');
  assert.equal(alerts.length,0);
  assert.equal((await check()).alert,'sent');
  assert.equal((await check()).alert,'quiet');
  clock+=15*60000;
  assert.equal((await check()).alert,'sent');
  health={...ok,pending:20};
  assert.equal((await check()).alert,'sent');
  health=ok;
  assert.equal((await check()).alert,'sent');
  assert.match(alerts.at(-1).body,/복구/);
  assert.equal((await check()).alert,'quiet');
  assert.equal(alerts.length,4);
  console.log('PASS 상태 수치 경계, 상태 확인 전용 POST, 알림 끄기, 15분 중복 억제와 복구 알림');
  // 예상하지 못한 추가 정보, 비정상 응답, 통신 오류는 알림과 로그에서 모두 제외한다.
  health={...ok,comment:'가상개인정보'};
  broken=true;
  const failure=await check();
  assert.deepEqual(failure,{status:'critical',reasons:['invalid'],alert:'failed'});
  broken=false;
  assert.equal((await check()).alert,'sent');
  health=new Response('가상개인정보',{status:503});
  assert.deepEqual((await check()).reasons,['unavailable']);
  const timeout=createMonitor({env:{...env,HT_ALERTS:'off'},transport:async()=>{throw Error(key)}});
  assert.deepEqual(await timeout(),{status:'critical',reasons:['unavailable'],alert:'off'});
  for(const alert of alerts){
    assert.equal(alert.redirect,'error');
    assert.deepEqual(Object.keys(alert.headers),['content-type']);
    assert.deepEqual(Object.keys(JSON.parse(alert.body)),['text']);
    for(const forbidden of [key,base,env.HT_ALERT_URL,'가상개인정보'])assert.ok(!alert.body.includes(forbidden));
  }
  console.log('PASS 오류·연결 실패 처리, 알림 재시도, 예외·응답 원문·키·주소 미포함');
  // 본문 용량이 적혀 있지 않은 응답을 재현한다. 문제가 생긴 뒤에도 다음 점검을 계속할 수 있어야 한다.
  let stopped=0;
  const stream=(status,parts)=>new Response(new ReadableStream({
    start(controller){
      for(const part of parts)controller.enqueue(new TextEncoder().encode(part));
    },
    cancel(){stopped++}
  }),{status});
  const limited=createMonitor({env,transport:async url=>
    url===env.HT_ALERT_URL?stream(200,['수신 확인']):health});
  health=stream(200,[' '.repeat(4096),JSON.stringify(ok)]);
  assert.deepEqual(await limited(),{status:'critical',reasons:['invalid'],alert:'sent'});
  assert.equal(stopped,2);
  health=stream(503,['연결 오류']);
  assert.deepEqual(await limited(),{status:'critical',reasons:['unavailable'],alert:'sent'});
  assert.equal(stopped,4);
  health=Response.json(ok);
  assert.deepEqual(await limited(),{status:'healthy',reasons:[],alert:'sent'});
  assert.equal(stopped,5);
  console.log('PASS 과도하게 큰 상태 응답 차단, 읽지 않는 연결 종료, 정상 응답 복구');
  // 실제 1분을 기다리지 않고 예약 간격과 중단 동작을 재현한다.
  let scheduled,cancelled=false,runs=0;
  const watcher=schedule(async()=>({status:'healthy'}),()=>runs++,{
    later(fn,ms){assert.equal(ms,60000);scheduled=fn;return 1},
    cancel(id){assert.equal(id,1);cancelled=true}
  });
  await watcher.ready;
  await scheduled();
  watcher.stop();
  await scheduled();
  assert.equal(runs,2);
  assert.ok(cancelled);
  console.log('PASS 1분 간격 예약과 중단, 실제 외부 요청 없음');
}
test().catch(e=>{
  // 검사 실패 시 가짜 키조차 출력하지 않는다.
  console.error('점검기 검사 실패',e.name,String(e.stack).match(/check-monitor\.cjs:\d+/g));
  process.exitCode=1;
});
