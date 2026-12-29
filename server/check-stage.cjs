'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),https=require('node:https');
const {randomUUID,randomBytes}=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const {init,layout,start}=require('./stage.cjs');
const {backup,restore,purge}=require('./recovery.cjs');
const {openStore}=require('./store.cjs');
async function check(){
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'ht-ops-'));
  const dir=path.join(tmp,'stage');
  const socketPath=process.platform==='win32'?'\\\\.\\pipe\\hairtruth-'+randomUUID():path.join(tmp,'test.sock');
  let app;
  // 매번 생성한 인증서만 신뢰한다. 시스템 인증서와 기존 시험판에는 영향이 없다.
  function call(route,cookie='',value,extra={}){
    const body=Buffer.isBuffer(value)?value:Buffer.from(value?JSON.stringify(value):'');
    const headers={cookie,'x-hairtruth':'local',origin:app.url,'content-length':body.length,
      'content-type':Buffer.isBuffer(value)?'image/png':'application/json',...extra};
    return new Promise((resolve,reject)=>{
      const req=https.request(app.url+route,{ca:app.cert,socketPath,agent:false,method:value?'POST':'GET',headers},res=>{
        const parts=[];
        assert.equal(res.socket.authorized,true);
        res.on('data',chunk=>parts.push(chunk));
        res.on('end',()=>{
          const bytes=Buffer.concat(parts);
          const raw=res.headers['set-cookie']?.[0];
          resolve({bytes,status:res.statusCode,raw,cookie:raw?.split(';')[0],data:res.headers['content-type']?.includes('json')?JSON.parse(bytes.toString()):null});
        });
      });
      req.on('error',reject);
      req.end(body);
    });
  }
  try{
    init(dir);
    const {data,keys,copies}=layout(dir);
    const keyFile=path.join(keys,'receipt.key');
    assert.throws(()=>init(dir));
    app=await start(dir,0,socketPath);
    assert.equal((await call('/readyz')).data.ready,true);
    assert.equal((await call('/server/app.cjs')).status,404);
    assert.equal((await call('/account')).bytes.toString().includes('type="file" hidden'),true);
    const user={username:'stage_demo',password:randomUUID()};
    const staff={username:'stage_staff',password:randomUUID()};
    const a=await call('/api/signup','',user),b=await call('/api/signup','',staff);
    assert.equal(a.status,201);
    assert.match(a.raw,/^__Host-ht_stage=.*; Secure; HttpOnly; SameSite=Strict; Path=\//);
    assert.equal((await call('/api/me',a.cookie)).data.username,user.username);
    assert.equal((await call('/api/me',a.cookie.replace('__Host-ht_stage','ht_local'))).data.username,null);
    assert.equal((await call('/api/logout',a.cookie,{},{origin:'http://127.0.0.1:4187'})).status,403);
    assert.equal(fs.existsSync(path.join(data,'receipt.key')),false);
    console.log('PASS HTTPS, 쿠키 분리, 준비 상태, 키 분리');
    const consent={'x-consent':'local-synthetic-v1'};
    const sample=(await call('/sample.png')).bytes;
    assert.equal((await call('/api/receipts',a.cookie,Buffer.from('other'),consent)).status,422);
    const receipt=await call('/api/receipts',a.cookie,sample,consent);
    assert.equal(receipt.status,201);
    const id=receipt.data.id,choice=(await call('/api/options',a.cookie)).data.choices[0];
    assert.equal((await call('/api/feedback',a.cookie,{id,choice,consent:true,share:true})).status,201);
    assert.ok(await app.authorize(staff.username));
    const inspect=await call('/api/inspect',b.cookie,{id});
    assert.equal(inspect.status,200);
    assert.equal((await call('/api/decide',b.cookie,{id,ticket:inspect.data.ticket,state:'approved',checked:true})).status,200);
    assert.deepEqual((await call('/api/experiences')).data,[choice]);
    const db=new DatabaseSync(path.join(data,'local.sqlite'),{readOnly:true});
    try{assert.deepEqual(db.prepare('SELECT event FROM review_events ORDER BY rowid').all().map(r=>r.event),['inspect','approved'])}finally{db.close()}
    console.log('PASS 임의 사진 거부, 검수 열람·승인 기록, 승인 문장 표시');
    const name=backup(dir),file=path.join(copies,name),bytes=fs.readFileSync(file);
    assert.ok(!bytes.includes(user.username));
    const dest=restore(dir,name);
    const restored=openStore(dest,keyFile);
    try{
      assert.deepEqual(restored.user(user.username).password_hash,app.store.user(user.username).password_hash);
      assert.equal(restored.current(a.cookie.split('=')[1]),undefined);
      assert.deepEqual(restored.list(restored.user(user.username).id),[]);
      assert.deepEqual(restored.published(),[]);
    }finally{restored.close()}
    bytes[bytes.length-1]^=1;
    fs.writeFileSync(file,bytes);
    assert.throws(()=>restore(dir,name));
    fs.renameSync(file,path.join(copies,'1000000000000-'+randomUUID()+'.htbackup'));
    purge(dir);
    assert.ok(!fs.readdirSync(copies).some(f=>f.endsWith('.htbackup')));
    console.log('PASS 암호화 백업·복원, 로그인·사진·후기 제외, 손상 거부와 만료 정리');
    await app.stop();app=null;
    app=await start(dir,0,socketPath);
    assert.equal((await call('/api/moderation',b.cookie)).status,403);
    assert.equal((await call('/api/receipts/'+id,a.cookie)).status,200);
    app.store.clean(Date.now()+86400001);
    assert.deepEqual((await call('/api/experiences')).data,[]);
    await app.stop();app=null;
    fs.writeFileSync(keyFile,randomBytes(32));
    assert.throws(()=>openStore(data,keyFile),/일치/);
    fs.unlinkSync(keyFile);
    assert.throws(()=>openStore(data,keyFile),/필요/);
    console.log('PASS 재기동, 권한 회수, 보관 만료, 키 불일치·누락 차단');
  }finally{
    if(app)await app.stop();
    fs.rmSync(tmp,{recursive:true,force:true});
  }
}
check().catch(e=>{console.error(e.name,e.code||'',e.syscall||'',e.address||'',e.stack.split('\n').find(l=>l.includes('check-stage.cjs')));process.exitCode=1});
