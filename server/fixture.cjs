// 실제 개인정보 없이 테스트할 수 있는 임시 DB와 로컬 통신 채널을 만든다.
const fs=require('node:fs'),os=require('node:os'),http=require('node:http'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const {once}=require('node:events');
const {createApp,HOST}=require('./app.cjs');
const {sharp}=require('./app.cjs');
async function fixture(secure=false,rpc,seoul=false){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'hairtruth-test-'));
  const socketPath=process.platform==='win32'?'\\\\.\\pipe\\hairtruth-'+randomUUID():path.join(directory,'test.sock');
  let app;
  const stageDir=path.join(directory,'env');
  // 이번 호출이 만든 임시 폴더만 지운다. 인증서 준비 중 실패한 경우도 포함한다.
  const discard=()=>fs.rmSync(directory,{recursive:true,force:true,maxRetries:3});
  async function start(){
    if(secure){
      app=await require('./stage.cjs').start(stageDir,0,socketPath,rpc,seoul);
      return;
    }
    app=createApp(directory);
    app.server.listen(socketPath);
    await once(app.server,'listening');
  }
  async function stop(){
    if(secure)return app.stop();
    await new Promise(resolve=>app.server.close(resolve));
  }
  let photo;
  try{
    if(secure)require('./stage.cjs').init(stageDir);
    photo=await sharp({create:{width:120,height:200,channels:3,background:'#eee'}}).withMetadata().png().toBuffer();
    await start();
  }catch(error){
    discard();
    throw error;
  }
  function request(route,method='GET',data,cookie='',extra={}){
    const body=Buffer.isBuffer(data)?data:Buffer.from(data?JSON.stringify(data):'');
    const headers={host:secure?new URL(app.url).host:HOST,origin:app.url||'http://'+HOST,'x-hairtruth':'local',cookie,
      'content-type':Buffer.isBuffer(data)?'image/png':'application/json','content-length':body.length,...extra};
    return new Promise((resolve,reject)=>{
      const options={socketPath,method,path:route,headers,agent:false};
      const transport=secure?require('node:https'):http;
      if(secure)Object.assign(options,{hostname:'127.0.0.1',ca:app.cert});
      const req=transport.request(options,res=>{
        const chunks=[];
        res.on('data',chunk=>chunks.push(chunk));
        res.on('end',()=>{
          const bytes=Buffer.concat(chunks);
          resolve({status:res.statusCode,headers:res.headers,bytes,
            json:res.headers['content-type'].includes('json')?JSON.parse(bytes):null,
            cookie:res.headers['set-cookie']?.[0].split(';')[0]});
        });
      });
      req.on('error',reject);
      req.end(body);
    });
  }
  return {url:app.url,authorize:name=>app.authorize(name),request,photo,directory,socketPath,expire:()=>app.store.clean(Date.now()+86400001),
    async restart(){await stop();await start()},
    async close(){try{await stop()}finally{discard()}}};
}
module.exports={fixture};
