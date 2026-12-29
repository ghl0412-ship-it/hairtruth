'use strict';
const http=require('node:http');
const fs=require('node:fs');
const path=require('node:path');
const {scrypt,randomBytes,timingSafeEqual}=require('node:crypto');
const derive=require('node:util').promisify(scrypt);
// 로컬로 설치한 이미지 처리기를 우선하고, 이 PC에 포함된 런타임도 지원한다.
const runtime=path.join(require('node:os').homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','node');
const sharp=require(require.resolve('sharp',{paths:[__dirname,runtime]}));
const {openStore,SESSION}=require('./store.cjs');
const HOST='127.0.0.1:4187';
const root=path.resolve(__dirname,'..');
const maxPhoto=5*1024*1024;
const hash=(password,salt)=>derive(password,salt,32,{N:131072,r:8,p:1,maxmem:192*1024*1024});
const fail=(status,message)=>{throw Object.assign(new Error(message),{status})};
const ok={ok:true};
const pages=['index','hospitals','guide','qa','ranking','price','terms','privacy','reviews'];
const publicFiles=new Set([...pages.map(n=>n+'.html'),'site.css','shared.js','price-data-status.js','analytics-events.js']);
const assets={'/account':'account.html','/account.js':'account.js','/account.css':'account.css'};
const types={'.html':'text/html','.js':'text/javascript','.css':'text/css'};

async function readBody(req,limit){
  if(Number(req.headers['content-length'])>limit)fail(413,'파일이나 요청이 너무 큽니다.');
  let size=0;
  const chunks=[];
  for await(const chunk of req.iterator({destroyOnReturn:false})){
    size+=chunk.length;
    if(size>limit)fail(413,'파일이나 요청이 너무 큽니다.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function credentials(req){
  if(req.headers['content-type']!=='application/json')fail(415,'입력 형식을 확인하세요.');
  const bytes=await readBody(req,2048);
  let input;
  try{input=JSON.parse(bytes.toString())}catch{fail(400,'입력 내용을 확인하세요.')}
  const name=typeof input?.username==='string'?input.username.trim().toLowerCase():'';
  const password=input?.password;
  if(!/^[a-z0-9_]{4,24}$/.test(name)||typeof password!=='string'||password.length<15||password.length>128||!password.trim())
    fail(400,'아이디는 영문·숫자·밑줄 4~24자, 비밀번호는 15~128자로 입력하세요.');
  return {name,password};
}

// 확장자를 신뢰하지 않고 실제 이미지 형식을 확인한 뒤 위치·기기 정보를 제외하고 다시 저장한다.
async function normalize(req){
  const mime=req.headers['content-type'];
  if(!['image/jpeg','image/png'].includes(mime))fail(415,'JPG 또는 PNG 사진을 선택하세요.');
  const input=await readBody(req,maxPhoto);
  try{
    const image=sharp(input,{limitInputPixels:20000000,failOn:'warning'});
    const meta=await image.metadata();
    if('image/'+meta.format!==mime||(meta.pages||1)!==1)throw Error();
    return await image.rotate().resize({width:2400,height:3200,fit:'inside',withoutEnlargement:true})
      .flatten({background:'#fff'}).jpeg({quality:90}).toBuffer();
  }catch{fail(422,'이미지를 읽을 수 없습니다. 2천만 화소 이하의 JPG 또는 PNG 한 장을 선택하세요.')}
}

function createApp(directory,stage){
  const store=stage?.rpc?require('./free-store.cjs').freeStore(stage.rpc,stage.jpeg):openStore(directory,stage?.keyFile);
  const cookieName=stage?.rpc?'__Host-ht_preview':stage?'__Host-ht_stage':'ht_local';
  const sessionPattern=new RegExp('(?:^|; *)'+cookieName+'=([a-f0-9]{64})(?:;|$)');
  const review=require('./review.cjs').reviews(store,readBody,fail);
  const attempts=new Map();
  let processing=0;
  function limit(name){
    const now=Date.now();
    for(const [k,v] of attempts)if(v.until<=now)attempts.delete(k);
    for(const key of ['*',name]){
      const record=attempts.get(key)||{n:0,until:now+60000};
      if(++record.n>(key==='*'?30:8))fail(429,'잠시 후 다시 시도하세요.');
      attempts.set(key,record);
    }
  }
  async function handle(req,res){
    const method=req.method;
    const url=req.url.split('?')[0];
    const h=req.headers;
    res.setHeader('X-DNS-Prefetch-Control','off');
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob:; form-action 'self' https://www.google.com; base-uri 'none'; frame-ancestors 'none'; object-src 'none'");
    function send(code,data,mime='application/json; charset=utf-8'){
      res.writeHead(code,{'Content-Type':mime});
      res.end(Buffer.isBuffer(data)||typeof data==='string'?data:JSON.stringify(data));
    }
    try{
      const host=stage?'127.0.0.1:'+(stage.testPort||req.socket.localPort):HOST;
      if(h.host!==host)fail(403,'서버 주소를 확인하세요.');
      if(stage){
        res.setHeader('X-Robots-Tag','noindex, nofollow');
        if(method==='GET'&&url==='/readyz'){
          // DB가 응답하지 않아도 점검 경로에는 준비 여부만 보낸다.
          let ready=false;
          try{ready=!stage.draining&&await store.ready()&&!stage.draining}catch{}
          return send(ready?200:503,{ready});
        }
        if(stage.draining)fail(503,'서버 종료 중입니다.');
        if(method==='GET'&&url==='/sample.png')return send(200,stage.sample,'image/png');
      }
      if(method==='GET'&&!url.startsWith('/api/')){
        const name=url==='/'?'index.html':url.slice(1);
        const local=Object.hasOwn(assets,url);
        if(!local&&!publicFiles.has(name))fail(404,'페이지가 없습니다.');
        const file=local?assets[url]:name;
        let text=fs.readFileSync(path.join(local?__dirname:root,file),'utf8');
        // 시험 서버에서만 접수 화면을 연결한다. 공개 HTML은 변경하지 않는다.
        if(!local&&name.endsWith('.html')){
          text=text.replace(/<div class="notice-bar">[^<]*<\/div>/,'<div class="notice-bar"><a style="color:inherit" href="/account">로컬 시험판 · 회원가입 / 로그인 / 영수증 접수 →</a></div>');
        }
        if(name==='reviews.html')text=text.replace('<main id="main" class="inside wrap">','<main id="main" class="inside wrap"><section id="trial"><h2>시험판 후기 · 가상 자료</h2><p>실제 병원 후기와 별개이며 이 PC에서만 보입니다.</p><a href="/account">영수증 접수 및 후기 작성 →</a><div id="experiences" aria-live="polite"></div></section>');
        if(stage&&file==='account.html')text=text.replace('로컬 시험판','운영 전 검증용 · 가상 자료 전용')
          .replace('type="file" required','type="file" hidden required')
          .replace('JPG 또는 PNG · 최대 5MB, 2천만 화소 · 계정당 10장','이 화면에서는 서버가 제공하는 가상 이미지로만 시험합니다.');
        if(stage?.rpc){
          if(file==='account.html')text=text
            .replace('운영 전 검증용 · 가상 자료 전용','가상 자료 전용 · PostgreSQL 시험')
            .replace('영문, 숫자, 밑줄 4~24자 · 대소문자 구분 없음','시험 아이디만 사용 가능 · qa_one, qa_two, qa_staff')
            .replace('아이디와 비밀번호 확인용 해시값은 이 PC에 탈퇴할 때까지 저장됩니다.', '시험 아이디와 비밀번호 검증값을 '+stage.dbLabel+'에 최대 24시간 동안 사용합니다. 실제 비밀번호를 사용하지 마세요.')
            .replace('사진을 최대 24시간 보관하는 데 동의합니다.','사진 없이 접수 상태와 선택한 문장 번호를 '+stage.dbLabel+'에 최대 24시간 동안 사용하는 데 동의합니다.')
            .replace('이 화면에서는 서버가 제공하는 가상 이미지로만 시험합니다.', '계정당 가상 영수증 한 장만 접수할 수 있어요. 다시 접수하려면 먼저 기존 내역을 삭제하세요.')
            .replace('접수 후 24시간이 지나면 조회할 수 없습니다. 만료된 사진은 서버 실행 중 1분마다, 재시작할 때 삭제됩니다.', '가입 후 24시간이 지나면 계정과 내역을 볼 수 없어요. '+(stage.seoul?'서울 시험 DB가 실행 중이면 5분마다 만료 자료를 삭제합니다.':'다음 요청에서 만료 자료를 삭제합니다.')+' 직접 탈퇴하면 즉시 지워집니다.');
          if(file==='reviews.html')text=text.replace('이 PC에서만 보입니다.','같은 시험 서버의 사용자에게만 보입니다.');
          if(file==='account.js')text=text.replace('이 PC의 시험판에 사진 만료 시점까지','이 시험 서버에 계정 만료 시점까지');
        }
        if(name==='site.css')text=text.replace(/^@import.*$/m,'');
        return send(200,text,types[path.extname(file)]+'; charset=utf-8');
      }
      if(method!=='GET'&&(h.origin!==(stage?'https://':'http://')+host||h['x-hairtruth']!=='local'))fail(403,'요청한 페이지를 확인하세요.');
      const token=(h.cookie||'').match(sessionPattern)?.[1]||'';
      const user=await store.current(token);
      const cookie=value=>res.setHeader('Set-Cookie',cookieName+'='+value+(stage?'; Secure':'')+'; HttpOnly; SameSite=Strict; Path=/; Max-Age='+(value?SESSION/1000:0));
      // 이전 화면에서 시작된 요청은 새 계정의 세션으로 처리하지 않는다.
      if(h['x-viewer']&&h['x-viewer']!==user?.username)fail(401,'계정이 변경되었습니다.');
      if(method==='GET'&&url==='/api/me')return send(200,{username:user?.username||null,reviewer:review.reviewer(user,token)});
      if(method==='POST'&&['/api/signup','/api/login','/api/withdraw'].includes(url)){
        const {name,password}=await credentials(req);
        limit(name);
        if(processing>=2)fail(503,'잠시 후 다시 시도하세요.');
        const signup=url==='/api/signup';
        // 원격 DB 응답을 기다리는 동안 다른 요청이 처리 한도를 넘지 않게 먼저 자리를 잡는다.
        processing++;
        let account,salt,derived;
        try{
          if(!signup)account=await store.user(name);
          salt=account?account.salt:randomBytes(16);
          derived=await hash(password,salt);
        }finally{processing--}
        if(signup){
          // 한 번의 DB 작업으로 새 계정과 로그인 정보를 함께 저장한다.
          const session=await store.signup(name,salt,derived,token);
          if(!session)fail(409,'이미 사용 중인 아이디입니다. 다른 아이디를 입력하세요.');
          cookie(session);
          return send(201,{username:name});
        }
        if(!account||!timingSafeEqual(derived,account.password_hash))
          fail(401,'아이디 또는 비밀번호가 맞지 않습니다.');
        if(url==='/api/withdraw'){
          if(!token||!await store.removeUser(account.id,token))fail(403,'본인 계정만 삭제할 수 있습니다.');
          cookie('');
          return send(200,ok);
        }
        const session=await store.session(account.id,token);
        if(!session)fail(401,'다시 로그인하세요.');
        cookie(session);
        return send(200,{username:name});
      }
      if(method==='POST'&&url==='/api/logout'){
        await store.logout(token);
        cookie('');
        return send(200,ok);
      }
      if(['/api/experiences','/api/options','/api/inbox','/api/feedback','/api/moderation','/api/inspect','/api/decide'].includes(url))
        return await review.route(req,send,url,user,token);
      if(!user)fail(401,'로그인이 필요합니다.');
      if(url==='/api/receipts'&&method==='GET')return send(200,await store.list(user.id));
      if(url==='/api/receipts'&&method==='POST'){
        if(h['x-consent']!=='local-synthetic-v1')fail(400,'가상 자료 사용과 보관 안내를 확인하세요.');
        if(processing>=2)fail(503,'잠시 후 다시 시도하세요.');
        processing++;
        let photo;
        try{
          if(stage){
            // 2단계에서는 사용자가 보낸 임의의 이미지가 저장되거나 분석되지 않게 한다.
            const body=await readBody(req,stage.sample.length);
            if(!body.equals(stage.sample))fail(422,'서버의 가상 영수증만 접수합니다.');
            photo=stage.jpeg;
          }else photo=await normalize(req);
        }finally{processing--}
        if((await store.current(token))?.id!==user.id)fail(401,'다시 로그인하세요.');
        if((await store.list(user.id)).length>=10)fail(409,'시험 접수는 계정당 10장까지 가능합니다.');
        const id=await store.save(user.id,photo);
        if(!id)fail(409,'이미 접수된 사진입니다.');
        return send(201,{id});
      }
      const id=url.match(/^\/api\/receipts\/([a-f0-9-]{36})$/)?.[1];
      if(id&&method==='GET'){
        const photo=await store.photo(user.id,id);
        if(photo)return send(200,photo,'image/jpeg');
      }
      if(id&&method==='DELETE'&&await store.remove(user.id,id))return send(200,ok);
      fail(404,'접수 내역을 찾을 수 없습니다.');
    }catch(e){
      req.resume();
      if(!res.headersSent)send(e.status||500,{error:e.status?e.message:'처리할 수 없습니다. 다시 시도하세요.'});
    }
  }
  const limits={requestTimeout:30000,headersTimeout:10000};
  const server=stage?require('node:https').createServer({...limits,...stage.tls,minVersion:'TLSv1.2'},handle):http.createServer(limits,handle);
  server.on('close',()=>store.close());
  return {server,store,authorize:review.authorize};
}
module.exports={createApp,HOST,sharp};
if(require.main===module){
  const dir=path.resolve(root,'..','.hairtruth-local');
  const {server,authorize}=createApp(dir);
  server.once('listening',()=>require('./review.cjs').consoleReview(authorize));
  server.on('error',e=>{console.error(e.code==='EADDRINUSE'?'4187 포트가 이미 사용 중입니다.':'서버를 시작할 수 없습니다.');process.exitCode=1});
  server.listen(4187,'127.0.0.1',()=>console.log('헤어트루스 로컬 시험판 http://'+HOST+'/account'));
}
