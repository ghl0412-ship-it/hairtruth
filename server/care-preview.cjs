'use strict';
const {randomBytes,createHash}=require('node:crypto');
const http=require('node:http');
const {once}=require('node:events');
const {spawn}=require('node:child_process');
const {Readable}=require('node:stream');
const digest=s=>createHash('sha256').update(s).digest('hex');

// 검사용 DB와 브라우저를 하람의 PC 안에서만 연결한다. 외부 서비스에 가입·사진을 보내지 않는다.
async function start(pipe,{service=false,storage}={}){
  const {memberPortal}=await import('./care-portal.mjs');
  // 기존 단기 시험판과 회원 개발판은 서로 다른 DB와 화면을 사용한다.
  const html=require('./care-build.cjs')({local:true,service,files:service});
  const pages=service?require('./care-site.cjs').sitePages('local'):null;
  const store=service?await require('./care-service-store.cjs').openService(storage):
    require('./care-db.cjs')({operations:true});
  const {db,rpc}=store;
  const scopeKey=store.scopeKey||randomBytes(32).toString('hex'),scope=digest(scopeKey);
  let origin,portal,closing=false;
  const server=http.createServer(async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Referrer-Policy','no-referrer');
    const end=code=>{res.statusCode=code;res.end()};
    if(closing||!portal||'http://'+req.headers.host!==origin)return end(403);
    if(pages&&req.method==='GET'){
      // 미리 허용한 공개 문서만 제공한다. 서버 코드와 저장 폴더를 웹에서 읽을 수 없다.
      const path=req.url.split('?')[0];
      const file=pages.get(path==='/'?'index.html':path.slice(1));
      if(file){
        res.setHeader('Content-Type',file.type);
        res.end(file.body);return;
      }
    }
    if((!service&&req.url==='/'||service&&req.url==='/account')&&req.method==='GET'){
      res.setHeader('Content-Type','text/html; charset=utf-8');
      res.end(html);return;
    }
    if(req.url!=='/functions/v1/ht-care'||req.method!=='POST')return end(404);
    try{
      const response=await portal(new Request(origin+req.url,{method:'POST',headers:req.headers,
        body:Readable.toWeb(req),duplex:'half'}));
      res.statusCode=response.status;
      res.setHeader('Content-Type','application/json; charset=utf-8');
      res.end(Buffer.from(await response.arrayBuffer()));
    }catch{end(503)}
  });
  function stop(){
    if(closing)return;
    closing=true;
    clearInterval(clean);
    server.close();
    server.closeAllConnections();
    if(store.close)store.close();
    else db.close();
  }
  // 기한이 지난 자료를 정리하지 못하면 접수도 중지한다.
  const clean=setInterval(()=>{
    try{
      if(service)store.maintain();
      else db.exec('select ht_care.purge();select ht_care_ops.prune();');
    }
    catch{stop();console.error('보관 기한 확인 실패로 접수를 중단했어요. 저장소를 확인하세요.')}
  },60000);
  try{
    if(!service)db.exec("insert into ht_care.runs(scope) values('"+scope+"');");
    // 자동화 환경에서 로컬 TCP 연결을 허용하지 않으면 전용 파이프로 같은 HTTP 요청을 검사한다.
    if(pipe)server.listen(pipe);
    else server.listen(0,'127.0.0.1');
    await once(server,'listening');
    origin='http://127.0.0.1:'+(pipe?4279:server.address().port);
    portal=memberPortal({region:'ap-northeast-2',rpc,origin,scopeKey,service,samplesOnly:!service});
  }catch(e){stop();throw e}
  function review(name){
    if(closing)return false;
    // 승인 코드는 인증 앱을 등록하는 데만 사용한다. 번호 확인 전에는 사진을 열 수 없다.
    if(name&&!/^[a-z0-9_]{4,24}$/.test(name))return false;
    if(!name){
      return db.exec("select ht_care.revoke_reviewer('"+scope+"') as done;").includes('done = "t"');
    }
    const handle=digest('id:'+name);
    const proof=randomBytes(32).toString('hex');
    const result=db.exec("select ht_care.nominate('"+scope+"',id,'"+digest(proof)+"') as nominated "+
      "from ht_care.members where scope='"+scope+"' and handle='"+handle+"';");
    return result.includes('nominated = "t"')?proof:false;
  }
  return {origin,review,stop};
}
module.exports={start};
// 개발판은 회원과 승인 내역을 보존한다. 웹사이트 저장소 안에는 DB 파일을 만들지 않는다.
const service=process.argv.includes('--step3');
const storage=service?require('node:path').resolve(__dirname,'..','..','.hairtruth-service'):undefined;
async function launch(){
  const {desktopServer,openWindow}=require('./care-local-window.cjs');
  const site=service?await desktopServer(start,storage):await start();
  const {origin,review,stop}=site;
  let desktop;
  // 일반 브라우저가 차단된 환경에서도 계정과 사진은 동일한 PC 안에서만 처리한다.
  if(site.pipe){
    try{
      desktop=await openWindow(site);
      await desktop.openTab();
    }catch(e){
      await desktop?.browser.close();
      stop();
      throw e;
    }
    console.log('이 PC의 전용 Chrome 창을 열었어요. 검수용 창을 하나 더 열려면 tab 을 입력하세요.');
  }else console.log('PC 안에서만 사용하는 영수증·후기 미리보기',origin);
  console.log('가상 정보만 사용하세요. 별도 탭에서 다른 아이디로 로그인한 뒤 이 창에 review 아이디 를 입력하세요.');
  console.log('그 탭의 ‘내 접수 내역’ 옆 ‘새로고침’을 눌러 인증 앱을 등록하세요. 사진은 6자리 인증을 마쳐야 열려요.');
  console.log(service?'검수 권한 해제는 revoke, 종료는 Ctrl+C입니다. 계정과 승인 내역은 이 PC에 남아요.':
    '권한 해제는 revoke, 종료와 임시 자료 정리는 Ctrl+C입니다.');
  const lines=require('node:readline').createInterface({input:process.stdin,output:process.stdout});
  lines.on('line',line=>{
    if(line==='tab'){
      if(desktop)desktop.openTab().catch(()=>console.log('추가 창을 열지 못했어요.'));
      else openBrowser();
      return;
    }
    if(line==='revoke'){console.log(review('')?'검수 권한 해제':'검수 권한 해제 실패');return}
    if(/^review [a-z0-9_]{4,24}$/.test(line)){
      const proof=review(line.slice(7));
      console.log(proof?'PC 시험용 등록 코드 · 지금 로그인한 화면에서 10분 안에 입력하세요. 재로그인하면 무효가 됩니다. 공유 금지.\n'+proof:
        '로그인과 기존 등록 여부를 확인하세요. 기존 인증 앱을 해제하려면 revoke를 입력하세요.');
    }
  });
  lines.once('close',()=>{stop();desktop?.browser.close().catch(()=>{})});
  desktop?.browser.once('disconnected',()=>lines.close());
  process.once('SIGINT',()=>lines.close());
  function openBrowser(){
    const browser=spawn('explorer.exe',[origin],{windowsHide:true,stdio:'ignore'});
    browser.on('error',()=>console.log('위 주소를 브라우저에서 열어 주세요.'));
    browser.unref();
  }
  if(!desktop)openBrowser();
}
if(require.main===module)launch().catch(e=>{
  console.error(e.code==='EADDRINUSE'?'이미 실행 중인 창을 확인해 주세요.':
    'PC 미리보기 준비 실패. Node, PostgreSQL 19, 저장 폴더와 전용 창용 Chrome·Playwright를 확인해 주세요.');
  process.exitCode=1;
});
