'use strict';
const http=require('node:http');
const path=require('node:path'),os=require('node:os');
const {randomBytes}=require('node:crypto');

// 브라우저를 열기 전에 방금 켠 내 PC의 개발 주소에서 회원 화면이 오는지 확인한다.
// 인터넷이나 공개 홈페이지는 검사하지 않는다. 연결 실패 시에만 PC 내부 전용 통신을 쓴다.
function reachable(origin){
  return new Promise(resolve=>{
    const req=http.get(origin+'/account',{agent:false},res=>{
      res.resume();
      res.on('end',()=>resolve(res.statusCode===200&&res.headers['content-type']?.startsWith('text/html')));
      res.on('error',()=>resolve(false));
    });
    req.setTimeout(5000,()=>req.destroy());
    req.on('error',()=>resolve(false));
  });
}

async function desktopServer(start,storage,mode='auto'){
  if(mode!=='pipe'){
    let site;
    try{
      site=await start(null,{service:true,storage});
      if(mode==='tcp'||await reachable(site.origin))return site;
      site.stop();
    }catch(e){
      // DB가 잠겼거나 손상된 경우에는 우회하거나 덮어쓰지 않는다.
      if(mode==='tcp'||!['EACCES','EPERM'].includes(e.code)||e.syscall!=='listen')throw e;
    }
  }
  const pipe='\\\\.\\pipe\\ht-member-ui-'+randomBytes(24).toString('hex');
  return {...await start(pipe,{service:true,storage}),pipe};
}

// 주소·로그인·검수 처리는 서버가 동일하게 확인한다. 외부 주소로 요청을 전달하는 기능은 없다.
function localRequest(pipe,req){
  return new Promise((resolve,reject)=>{
    const dest=new URL(req.url()),headers=req.headers();
    const out=http.request({socketPath:pipe,agent:false,path:dest.pathname+dest.search,method:req.method(),
      headers:{host:dest.host,origin:headers.origin||'','content-type':headers['content-type']||''}},res=>{
      const chunks=[];
      res.on('data',chunk=>chunks.push(chunk));
      res.on('error',reject);
      res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)}));
    });
    out.on('error',reject);
    out.end(req.postDataBuffer());
  });
}

// 새로 연 전용 Chrome 창에서만 사용한다. 다른 브라우저 창과 PC의 설정은 바꾸지 않는다.
async function openWindow(site,{headless=false,onExternal=()=>{}}={}){
  const runtime=path.join(os.homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','node');
  const {chromium}=require(require.resolve('playwright',{paths:[__dirname,runtime]}));
  const browser=await chromium.launch({channel:'chrome',headless});
  async function openTab(width){
    const context=await browser.newContext({serviceWorkers:'block',viewport:width?{width,height:910}:null});
    await context.route('**/*',async route=>{
      const req=route.request();
      if(new URL(req.url()).origin!==site.origin){
        onExternal();
        return route.abort();
      }
      if(!site.pipe)return route.continue();
      try{await route.fulfill(await localRequest(site.pipe,req))}
      catch{await route.abort().catch(()=>{})}
    });
    const page=await context.newPage();
    page.setDefaultTimeout(20000);
    try{
      await page.goto(site.origin+'/account');
      await page.waitForSelector('#guest');
      return page;
    }catch(e){await context.close();throw e}
  }
  return {browser,openTab};
}
module.exports={desktopServer,openWindow};
