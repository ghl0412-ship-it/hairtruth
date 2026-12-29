'use strict';
const http=require('node:http');
const path=require('node:path');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const {createApp,HOST}=require('./app.cjs');
const url='http://'+HOST+'/account';

// 로그인 화면과 계정 API가 모두 응답하는 경우에만 브라우저를 연다.
function get(route,socketPath){
  return new Promise((resolve,reject)=>{
    const options={hostname:'127.0.0.1',port:4187,path:route,headers:{host:HOST},agent:false,socketPath};
    const request=http.get(options,res=>{
      let text='';
      res.setEncoding('utf8');
      res.on('data',chunk=>{
        text+=chunk;
        if(text.length>100000)request.destroy(Error('예상하지 못한 응답입니다.'));
      });
      res.on('error',reject);
      res.on('end',()=>res.statusCode===200?resolve(text):reject(Error('응답 오류 '+res.statusCode)));
    });
    request.setTimeout(3500,()=>request.destroy(Error('서버 응답 시간이 초과됐습니다.')));
    request.on('error',reject);
  });
}
async function check(socketPath){
  const html=await get('/account',socketPath);
  if(!html.includes('id="auth"')||!html.includes('/account.js')||!html.includes('헤어트루스'))
    throw Error('헤어트루스 로그인 화면을 찾지 못했습니다.');
  if(!(await get('/reviews.html',socketPath)).includes('id="experiences"'))throw Error('이전 시험 서버 창에서 Ctrl+C를 누른 뒤 START-LOCAL.cmd를 다시 실행하세요.');
  const me=JSON.parse(await get('/api/me',socketPath));
  if(me?.username!==null)throw Error('계정 연결을 확인하지 못했습니다.');
}
async function launch(){
  const {server,authorize}=createApp(path.resolve(__dirname,'..','..','.hairtruth-local'));
  let existing=false;
  try{
    server.listen(4187,'127.0.0.1');
    await once(server,'listening');
  }catch(error){
    server.close();
    if(error.code!=='EADDRINUSE')throw error;
    existing=true;
  }
  try{await check()}catch(error){
    if(!existing)server.close();
    console.error(existing?'4187 포트에서 실행 중인 서버를 확인하세요.':'이 PC에서 시험판 연결을 확인하지 못했습니다.');
    throw error;
  }
  console.log(existing?'이미 실행 중인 시험판을 엽니다.':'시험판이 연결되었습니다. 사용 중에는 이 창을 열어 두세요.');
  console.log(url);
  if(!existing)require('./review.cjs').consoleReview(authorize);
  if(!existing)console.log('종료하려면 이 창에서 Ctrl+C를 누르세요.');
  const browser=spawn('explorer.exe',[url],{windowsHide:true,stdio:'ignore'});
  browser.on('error',()=>console.log('브라우저 주소창에 위 주소를 입력하세요.'));
  browser.unref();
}
if(require.main===module)launch().catch(e=>{
  console.error('실행 오류',e.code||e.message);
  process.exitCode=1;
});
module.exports={check};
