'use strict';
// 가상의 점검기와 알림 수신기를 이 PC 안에서만 연결한다. 실제 이메일이나 클라우드 주소를 사용하지 않는다.
const assert=require('node:assert/strict'),fs=require('node:fs'),http=require('node:http');
const path=require('node:path'),os=require('node:os'),{execFile}=require('node:child_process');
const {promisify}=require('node:util'),run=promisify(execFile);
const project='x'.repeat(20),base='https://'+project+'.supabase.co';
const webhook='https://notifications.example.invalid/test-only';
const normal={expiredPhotos:0,urgent:0,pending:0,failedChecks:0,cleanupMinutes:1};
const fake='가상자료-저장금지';

// 이 PC의 임시 통로에만 연결한다. Windows에서는 이름 있는 파이프, 다른 환경에서는 로컬 소켓을 쓴다.
function address(id){
  if(!/^[a-f0-9]{32}$/.test(id))throw Error();
  const name='ht-check-'+id;
  return process.platform==='win32'?'\\\\.\\pipe\\'+name:path.join(os.tmpdir(),name);
}
function localHTTP(id,request){
  return new Promise((resolve,reject)=>{
    const req=http.request({socketPath:address(id),method:request.method,headers:request.headers,
      signal:request.signal,agent:false},res=>{
      const bytes=[];
      res.on('data',part=>bytes.push(part));
      res.on('error',reject);
      res.on('end',()=>resolve(new Response(res.statusCode===204?null:Buffer.concat(bytes),{status:res.statusCode})));
    });
    req.on('error',reject);
    req.end(request.body);
  });
}

// 새 프로세스에서 한 번 점검하고 종료한다. 다음 검사에서 이전 실행의 메모리를 쓰면 안 된다.
async function worker(){
  const {createMonitor}=await import('./monitor.mjs');
  const [directory,source,receiver,clock,mode]=process.argv.slice(3);
  const env={
    HT_MONITOR:'enabled-v1',HT_RELEASE:'approved-v1',HT_ALERTS:'enabled-v1',
    HT_PROJECT:project,SUPABASE_URL:base,HT_ALERT_URL:webhook,HT_ALERT_HOST:new URL(webhook).hostname,
    SUPABASE_SECRET_KEYS:JSON.stringify({default:'sb_secret_'+'X'.repeat(30)})
  };
  // 운영 설정에서는 로컬 HTTP 주소를 거부하는지 먼저 확인한다.
  if(mode==='unsafe')env.HT_ALERT_URL='http://127.0.0.1/';
  const transport=(url,request)=>{
    const destination=url===base+'/rest/v1/rpc/ht_health'?source:url===webhook?receiver:null;
    if(!destination||request.redirect!=='error')throw Error();
    return localHTTP(destination,request);
  };
  const probe=createMonitor({env,directory,transport,now:()=>Number(clock)});
  console.log(JSON.stringify(await probe()));
}

// 점검용 통로에 무작위 이름을 부여한다. 인터넷에 열리는 포트는 사용하지 않는다.
async function listen(handler){
  const server=http.createServer(handler);
  server.channelId=require('node:crypto').randomBytes(16).toString('hex');
  await new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(address(server.channelId),resolve);
  });
  return server;
}
async function test(){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'ht-delivery-'));
  const file=path.join(directory,project+'.json');
  const requests=[];
  let db,sink,health=normal,fail=false,reads=0,clock=100000000;
  try{
    db=await listen((req,res)=>{
      reads++;
      // 조회 연결을 실제로 끊거나 잘못된 응답을 주어 장애를 재현한다.
      if(health===null){req.socket.destroy();return}
      res.setHeader('content-type','application/json');
      res.end(JSON.stringify(health));
    });
    sink=await listen(async(req,res)=>{
      let body='';
      for await(const chunk of req)body+=chunk;
      requests.push({body,headers:req.headers,received:!fail});
      res.writeHead(fail?503:204);
      res.end(fail?fake:'');
    });
    // 작업자에게 실제 서버의 환경 변수, 키, 연락처는 전달하지 않는다.
    const check=async(mode='normal')=>{
      const {stdout,stderr}=await run(process.execPath,
        [__filename,'--worker',directory,db.channelId,sink.channelId,String(clock),mode],
        {env:{SystemRoot:process.env.SystemRoot,TMPDIR:os.tmpdir()},windowsHide:true,timeout:20000});
      assert.equal(stderr,'');
      assert.doesNotMatch(stdout,/가상자료|sb_secret_|https?:|127\.0\.0\.1/);
      return JSON.parse(stdout);
    };
    assert.equal((await check('unsafe')).status,'configuration-error');
    assert.equal(reads,0);
    assert.equal((await check()).alert,'quiet');
    assert.equal(requests.length,0);
    assert.equal(fs.existsSync(file),false);

    // 연결 장애와 수신처 장애가 겹치면 성공으로 표시하지 않고 다음 프로세스가 다시 시도한다.
    health=null;fail=true;
    assert.deepEqual(await check(),{status:'critical',reasons:['unavailable'],alert:'failed'});
    assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')).pending,['unavailable']);
    fail=false;clock+=60000;
    assert.equal((await check()).alert,'sent');
    assert.equal(requests.length,2);
    assert.equal(requests[1].received,true);
    assert.match(requests[1].body,/긴급.*상태를 조회할 수 없어요/);
    console.log('PASS PC 내부 조회 연결 중단과 수신 실패, 새 점검기에서 재전송해 긴급 알림 수신');

    // 시계만 바꿔 경계 직전과 정확히 15분 후를 새 프로그램으로 확인한다.
    clock+=15*60000-1;
    assert.equal((await check()).alert,'quiet');
    assert.equal(requests.length,2);
    clock++;
    assert.equal((await check()).alert,'sent');
    health=normal;fail=true;
    assert.equal((await check()).alert,'failed');
    fail=false;
    assert.equal((await check()).alert,'sent');
    assert.match(requests.at(-1).body,/복구/);
    assert.equal((await check()).alert,'quiet');
    assert.equal(requests.length,5);
    console.log('PASS 재시작 후 15분 경계의 중복 억제·재알림, 복구 통지 실패 후 다시 수신');

    // 경보를 못 받는 사이 회복된 짧은 장애도 놓치지 않아야 한다.
    health={...normal,extra:fake};fail=true;
    assert.equal((await check()).alert,'failed');
    health=normal;fail=false;
    assert.equal((await check()).alert,'sent');
    assert.match(requests.at(-1).body,/복구.*이전에 전달되지 않은 상태.*상태 응답/);
    assert.equal(requests.length,7);
    assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')),{version:1,last:[],sentAt:clock,pending:[]});
    assert.deepEqual(fs.readdirSync(directory),[project+'.json']);

    // 잘못된 기록을 알림 문구로 재사용하거나 덮어쓰지 않는다. 감시 자체는 계속한다.
    fs.writeFileSync(file,JSON.stringify({version:1,last:[],sentAt:0,pending:[fake]}));
    health={...normal,cleanupMinutes:6};
    assert.deepEqual(await check(),{status:'critical',reasons:['cleanup'],alert:'sent',persistence:'failed'});
    assert.ok(fs.readFileSync(file,'utf8').includes(fake));
    assert.equal(requests.length,8);
    assert.equal(requests.filter(x=>x.received).length,5);
    for(const r of requests){
      assert.deepEqual(Object.keys(JSON.parse(r.body)),['text']);
      assert.equal(r.headers.apikey,undefined);
      assert.equal(r.headers.authorization,undefined);
      assert.doesNotMatch(r.body,/가상자료|sb_secret_|https?:|127\.0\.0\.1|test-only/);
    }
    console.log('PASS 미전달 중 복구된 장애 요약, 손상된 기록 격리, PC 수신 성공 5회·실패 3회, 외부 전송 없음');
  }finally{
    // 임시 수신기와 이 검사가 만든 폴더만 정리한다.
    for(const server of [db,sink])if(server)await new Promise(resolve=>server.close(resolve));
    fs.rmSync(file,{force:true});
    fs.rmdirSync(directory);
  }
}

(process.argv[2]==='--worker'?worker():test()).catch(error=>{
  // 오류에 포함될 수 있는 원문은 화면에 출력하지 않는다.
  console.error('알림 수신 검사 실패',error.name,String(error.stack).match(/check-delivery\.cjs:\d+/g));
  process.exitCode=1;
});
