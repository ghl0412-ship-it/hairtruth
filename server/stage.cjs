'use strict';
const path=require('node:path');
const {X509Certificate}=require('node:crypto');
const {once}=require('node:events');
const {execFileSync}=require('node:child_process');
const {createApp,sharp}=require('./app.cjs');
const {consoleReview}=require('./review.cjs');
const {purge}=require('./recovery.cjs');
const {home,init,layout}=require('./stage-paths.cjs');
function powerShell(){
  if(process.platform!=='win32')return 'pwsh';
  // 탐색기에서 더블클릭하면 개발 도구의 PATH가 없다. 현재 폴더의 실행 파일은 검색하지 않는다.
  const installed=path.join(process.env.ProgramFiles||'C:\\Program Files','PowerShell','7','pwsh.exe');
  const bundled=path.join(require('node:os').homedir(),'.cache','codex-runtimes','codex-primary-runtime',
    'dependencies','native','powershell','pwsh.exe');
  const executable=[installed,bundled].find(file=>require('node:fs').existsSync(file));
  if(!executable)throw Object.assign(Error('PowerShell 7 실행 파일을 찾지 못했습니다.'),{code:'HT_NO_PWSH'});
  return executable;
}
function certificate(){
  // 인증서와 개인키는 시험 서버 실행 중에만 메모리에 둔다.
  const executable=powerShell();
  try{
    const output=execFileSync(executable,['-NoProfile','-NonInteractive','-File',path.join(__dirname,'test-cert.ps1')],
      {encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','ignore'],timeout:15000});
    const [cert,key]=output.trim().split(/\r?\n/).map(line=>line.replaceAll('|','\n'));
    if(!key||!new X509Certificate(cert).checkIP('127.0.0.1'))throw Error();
    return {cert,key};
  }catch{
    // 자식 프로세스 오류에는 인증서 출력이 포함될 수 있다.
    throw Object.assign(Error('시험용 인증서를 만들지 못했습니다. PowerShell 7 실행 환경을 확인하세요.'),{code:'HT_CERT'});
  }
}
async function start(dir,port=0,socketPath,rpc,seoul=!socketPath){
  const {data,keys}=layout(dir);
  purge(dir);
  const tls=certificate();
  const sample=await sharp(Buffer.from('<svg width="720" height="580"><rect width="100%" height="100%" fill="white"/><g font-family="Malgun Gothic, sans-serif" font-size="36"><text x="40" y="90">가상 영수증</text><text x="40" y="195">가상 금액 10,000원</text><text x="40" y="265">가상 날짜 2026-01-15</text><text x="40" y="475">시험용 · 실제 거래 아님</text></g></svg>')).png().toBuffer();
  const stage={keyFile:path.join(keys,'receipt.key'),tls,sample,jpeg:await sharp(sample).jpeg().toBuffer()};
  if(rpc){
    stage.rpc=rpc;
    stage.seoul=seoul;
    stage.dbLabel=seoul?'Supabase 서울 시험 DB':'임시 시험 DB';
  }
  if(socketPath)stage.testPort=4487;
  const app=createApp(data,stage);
  const {server}=app;
  server.maxConnections=40;
  server.maxRequestsPerSocket=100;
  if(socketPath)server.listen(socketPath);
  else server.listen(port,'127.0.0.1');
  try{await once(server,'listening')}catch(e){server.close();throw e}
  const sweep=setInterval(()=>purge(dir),60000);
  sweep.unref();
  server.once('close',()=>clearInterval(sweep));
  async function stop(){
    stage.draining=true;
    const force=setTimeout(()=>server.closeAllConnections(),15000);
    force.unref();
    await new Promise(resolve=>server.close(resolve));
    clearTimeout(force);
  }
  return {...app,stop,socketPath,cert:tls.cert,url:'https://127.0.0.1:'+(stage.testPort||server.address().port)};
}
async function main(){
  if(process.argv[2]==='init'){init(home);console.log('별도 검증 폴더와 키를 생성했습니다.');return}
  const rpc=process.argv[2]==='free'?await require('./seoul.cjs').connect():null;
  const {stop,url,authorize}=await start(home,rpc?4488:4487,undefined,rpc);
  console.log(url+'/account · 이 PC용 임시 인증서, 가상 자료 전용');
  consoleReview(authorize);
  let stopping=false;
  async function finish(){
    if(stopping)return;
    stopping=true;
    await stop();
    process.exit(0);
  }
  process.once('SIGINT',finish);
  process.once('SIGTERM',finish);
}
if(require.main===module)main().catch(e=>{
  const safe=/^(서울 시험 서버|서울 시험 DB|시험 전용 프로젝트|키 입력을|직접 연 터미널|시험 서버에 연결)/.test(e.message);
  console.error('검증 서버 실행 실패',safe?e.message:e.code||'환경 및 키 확인');
  process.exitCode=1;
});
module.exports={home,init,layout,start};
