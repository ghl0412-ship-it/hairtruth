'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {randomBytes,createHash}=require('node:crypto');
const {pathToFileURL}=require('node:url');
const {setTimeout:delay}=require('node:timers/promises');
const runtime=path.join(os.homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','node');
const {chromium}=require(require.resolve('playwright',{paths:[__dirname,runtime]}));
const build=require('./care-build.cjs');
const {otp,decode,invalid}=require('./care-otp-test.cjs');
const remote=process.argv.includes('--seoul');
const url='https://czvwbhureqzcdbobtmfz.supabase.co/functions/v1/ht-care?forceFunctionRegion=ap-northeast-2';
const random=()=>randomBytes(32).toString('hex');
const hash=x=>createHash('sha256').update(x).digest('hex');
const lab=random(),proof=random(),password=random(),changed=random();
const makeName=()=>'qa_'+random().slice(0,14);
const author=makeName(),reviewer=makeName();
const work=fs.mkdtempSync(path.join(os.tmpdir(),'ht-care-qa-'));
const filename=path.join(work,'preview.html');
let db,browser,phase='초기화',lastStatus=0;
function log(s){phase=s;console.log(s)}
const errors=[];
async function main(){
  const {careHandler}=await import('./care-handler.mjs');
  const {sample}=await import('./care-samples.mjs');
  const {sharp}=require('./app.cjs');
  const clinic=sample(0);
  // 파일 업로드 경로도 실제 연락처 없이 프로그램이 그린 표준 도안으로만 검사한다.
  const png=await sharp(Buffer.from(clinic.pixels),{raw:{width:clinic.width,height:clinic.height,channels:1}})
    .withMetadata({orientation:1}).png().toBuffer();
  const file={name:'sample-private.png',mimeType:'image/png',buffer:png};
  let rpc,interrupted=false,failLock=false,count=0;
  if(!remote){
    const store=require('./care-db.cjs')();
    db=store.db;rpc=store.rpc;
    db.exec("insert into ht_care.runs(scope,reviewer_proof,reviewer_handle) values('"+hash(lab)+"','"+hash(proof)+"','"+hash('id:'+reviewer)+"');");
    const submit=(data,region='ap-northeast-2',origin='null')=>careHandler(region,rpc)(new Request(url,{
      method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(data)}));
    assert.equal((await submit({},'us-east-1')).status,503);
    assert.equal((await submit({},undefined,'https://hairtruth.kr')).status,403);
    assert.equal((await submit({action:'status',lab,token:random(),reviewer:true})).status,400);
    assert.equal((await submit({action:'signup',lab,username:author,password,terms:false,privacy:true})).status,400);
    log('PASS 실행 지역·외부 사이트·가짜 권한 항목·동의 누락 차단');
    // 실사용 형식은 인터넷 연결 없는 임시 DB에서만 시험한다. 준비된 도안과 다른 가상 JPG를 넣어 본다.
    const {memberPortal}=await import('./care-portal.mjs');
    const origin='http://127.0.0.1:4279';
    const site=memberPortal({region:'ap-northeast-2',rpc,origin,scopeKey:lab,samplesOnly:false});
    const post=async fields=>site(new Request(origin+'/functions/v1/ht-care',{method:'POST',
      headers:{origin,'content-type':'application/json'},body:JSON.stringify(fields)}));
    const signup=await post({action:'signup',username:makeName(),password,terms:true,privacy:true});
    assert.equal(signup.status,201);
    const {token}=await signup.json();
    const mock=await sharp(png).resize(520).jpeg({quality:88}).toBuffer();
    const {data,info}=await sharp(mock).greyscale().raw().toBuffer({resolveWithObject:true});
    const pixels=data.toString('base64');
    const infoBody={action:'upload',token,width:info.width,height:info.height,pixels,masked:true,sensitive:true,consent:true};
    assert.equal((await post({...infoBody,masked:false})).status,400);
    assert.equal((await post({...infoBody,fileName:'private.jpg'})).status,400);
    const uploaded=await post(infoBody);
    assert.equal(uploaded.status,201);
    const {id}=await uploaded.json();
    const recovered=await post({action:'photo',id,token});
    assert.equal(recovered.status,200);
    assert.ok((await recovered.json()).pixels===pixels);
    assert.equal((await post({action:'withdraw',token,password})).status,200);
    log('PASS 일반 가입 경로와 다른 크기의 가상 JPG 저장·조회·탈퇴, 파일명 전송 거절');
  }
  fs.writeFileSync(filename,build({files:true}),{flag:'wx'});
  browser=await chromium.launch({channel:'chrome'});
  const photoData={pixels:Buffer.from(clinic.pixels).toString('base64'),width:clinic.width,height:clinic.height,
    consent:true,sensitive:true,masked:true};
  async function screen(width){
    const context=await browser.newContext({viewport:{width,height:875}});
    if(!remote)await context.route('https://**/*',async route=>{
      const req=route.request();
      if(req.url()!==url)return route.abort();
      const data=req.postDataJSON();
      if(data?.action==='lock'&&failLock){failLock=false;return route.abort()}
      const response=await careHandler('ap-northeast-2',rpc)(new Request(req.url(),{
        method:req.method(),headers:await req.allHeaders(),body:req.postDataBuffer()}));
      if(data?.action==='upload'&&response.status===201){
        count++;
        if(interrupted){interrupted=false;return route.abort()}
      }
      await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});
    });
    const page=await context.newPage();
    page.setDefaultTimeout(28000);
    // 접속이 끊겼을 때에도 요청 주소·본문·인증값은 기록하지 않는다.
    if(remote)page.on('requestfailed',request=>{
      if(request.url()!==url)return;
      const code=request.failure()?.errorText?.match(/^net::ERR_[A-Z_]+/)?.[0];
      console.error('서울 연결 실패',code||'브라우저에서 응답을 받지 못함');
    });
    page.on('pageerror',()=>errors.push('js'));
    page.on('dialog',d=>d.accept());
    page.on('response',async res=>{
      if(res.url()===url&&res.request().method()==='POST'){
        lastStatus=res.status();
        if(remote&&await res.headerValue('x-sb-edge-region')!=='ap-northeast-2')errors.push('region');
      }
    });
    await page.goto(pathToFileURL(filename).href);
    await page.waitForSelector('#guest');
    await page.evaluate(v=>api.connect(v),lab);
    return page;
  }
  const user=await screen(390),admin=await screen(1440);
  // 테스트 요청에는 샘플과 일회용 자격만 전달하고 터미널에는 단계·상태 코드만 출력한다.
  const call=(page,op,args={})=>page.evaluate(async ([op,fields])=>{
    try{return {status:200,data:await api(op,fields)}}catch(e){return {status:e.status||0}}
  },[op,args]);
  const expect=async(page,op,args,status)=>{
    const res=await call(page,op,args);
    assert.equal(res.status,status);
    return res.data;
  };
  assert.equal((await call(user,'status',{token:random()})).status,401);
  if(remote){
    // 연결이 등록되기 전에는 가입도 거절되어야 한다.
    await expect(user,'signup',{username:author,password,privacy:true,terms:true},401);
    const request=path.join(work,'request.json');
    fs.writeFileSync(request,JSON.stringify([hash(lab),hash(proof),hash('id:'+reviewer)]),{flag:'wx',mode:0o600});
    log('서울 연결 준비 · '+path.basename(work)+' · 키 입력 불필요');
    const stop=Date.now()+300000;
    while(!fs.existsSync(path.join(work,'approved'))){
      if(Date.now()>stop)throw Error();
      await delay(800);
    }
  }
  const idle=p=>p.waitForSelector('#controls:not([inert])');
  const click=async(p,id)=>{await p.click(id);await idle(p)};
  // 읽기/조회가 끝나기 전에 다른 탭에 다녀오는 상황도 같은 순서로 재현한다.
  const switchTabs=p=>p.evaluate(()=>{
    Object.defineProperty(document,'hidden',{configurable:true,value:true});
    document.dispatchEvent(new Event('visibilitychange'));
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  const switchDuring=async(p,method,begin)=>{
    await p.evaluate(method=>{
      const target=method==='fetch'?window:File.prototype;
      const original=target[method];
      target[method]=async function(...args){
        if(method==='fetch')target[method]=original;
        else delete target[method];
        await new Promise(resolve=>{window.resumePhoto=resolve});
        return original.apply(this,args);
      };
    },method);
    await begin();
    await p.waitForFunction(()=>typeof window.resumePhoto==='function');
    await switchTabs(p);
    await p.evaluate(()=>{window.resumePhoto();delete window.resumePhoto});
    await idle(p);
  };
  const cleared=async(p,id)=>{
    assert.equal(await p.isVisible(id),false);
    assert.ok(await p.locator(id).evaluate(c=>c.width===1&&c.height===1));
  };
  const fits=async p=>{
    for(const width of [320,390,1440]){
      await p.setViewportSize({width,height:870});
      assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    }
    await p.setViewportSize({width:p===admin?1440:390,height:870});
  };
  const auth=async(p,mode,name,pw,recovery)=>{
    await click(p,'#'+mode);
    await p.fill('#username',name);
    await p.fill('#password',pw);
    if(mode!=='login')await p.fill('#confirm',pw);
    if(mode==='signup'){await p.check('#terms');await p.check('#privacy')}
    if(mode==='reset')await p.fill('#recovery',recovery);
    await click(p,'#submit');
    if(mode==='login'){assert.ok(await p.isVisible('#member'));return}
    assert.ok(await p.isVisible('#backup'));
    const result=await p.textContent('#savedCode');
    assert.ok(/^[a-f0-9]{64}$/.test(result));
    await fits(p);
    await click(p,'#saved');
    assert.equal(await p.textContent('#savedCode'),'');
    return result;
  };
  log('회원가입·비밀번호 복구 검사');
  await fits(user);
  const code=await auth(user,'signup',author,password);
  await admin.fill('#username',author);
  await admin.fill('#password',password);
  await admin.fill('#confirm',password);
  await admin.check('#terms');await admin.check('#privacy');
  await click(admin,'#submit');
  assert.match(await admin.textContent('#message'),/이미 사용 중인 아이디/);
  assert.equal(await admin.inputValue('#password'),'');
  await expect(admin,'signup',{username:author,password,terms:true,privacy:true},409);
  await expect(admin,'login',{username:author,password:random()},401);
  const recoveryScreen=await screen(390);
  const newCode=await auth(recoveryScreen,'reset',author,changed,code);
  assert.ok(newCode!==code);
  await click(user,'#refresh');
  assert.ok(await user.isVisible('#guest'));
  await expect(user,'reset',{username:author,password:random(),recovery:code},401);
  await expect(user,'login',{username:author,password},401);
  await auth(user,'login',author,changed);
  await auth(admin,'signup',reviewer,password);
  await expect(user,'claim',{proof:random()},403);
  await expect(user,'claim',{proof},403);
  await expect(user,'queue',{},403);
  assert.ok(!await user.isVisible('#enrollProof'));
  await admin.fill('#enrollProof',proof);
  await click(admin,'#enroll');
  const authenticator=decode((await admin.textContent('#setupKey')).replace(/\s/g,''));
  await fits(admin);
  await expect(admin,'queue',{},403);
  await expect(admin,'claim',{proof},403);
  await admin.fill('#otp',invalid(authenticator));
  await click(admin,'#verify');
  assert.ok(await admin.isVisible('#message.error'));
  assert.ok(!await admin.isVisible('#review'));
  const digits=otp(authenticator);
  await admin.fill('#otp',digits);
  await click(admin,'#verify');
  assert.ok(await admin.isVisible('#review'));
  assert.ok(!(await admin.textContent('#setupKey')).trim());
  await expect(user,'claim',{proof},403);
  log('PASS 지정 계정 등록, 인증 앱 6자리 오입력 차단·정상 검수, 등록 코드 재사용 차단');
  log('PASS 중복 가입·오입력 차단, 일회용 복구와 이전 로그인 폐기, 검수 권한 분리');

  await expect(user,'upload',{...photoData,sensitive:false},400);
  await expect(user,'upload',{...photoData,width:4000},400);
  await expect(user,'upload',{...photoData,pixels:Buffer.alloc(400*408,123).toString('base64')},400);
  await user.setInputFiles('#file',{name:'bad.png',mimeType:'image/png',buffer:Buffer.from('not png')});
  await idle(user);
  assert.equal(await user.isVisible('#preview'),false);
  if(!remote){
    await click(user,'#sample');
    for(const id of ['#masked','#consent','#sensitive'])await user.check(id);
    await switchTabs(user);
    await cleared(user,'#preview');
    for(const id of ['#masked','#consent','#sensitive'])assert.equal(await user.isChecked(id),false);
    await switchDuring(user,'arrayBuffer',()=>user.setInputFiles('#file',file));
    await cleared(user,'#preview');
    assert.equal(await user.inputValue('#file'),'');
    assert.match(await user.textContent('#message'),/사진을 다시 선택/);
    assert.equal(count,0);
    log('PASS 탭 전환 때 접수 전 사본·동의 삭제, 읽기 중이던 사진 재표시 차단');
  }
  await user.setInputFiles('#file',file);
  await user.waitForSelector('#preview');
  await user.check('#masked');
  await user.locator('#preview').scrollIntoViewIfNeeded();
  const box=await user.locator('#preview').boundingBox();
  await user.mouse.move(box.x+3,box.y+4);
  await user.mouse.down();
  await user.mouse.move(box.x+21,box.y+11,{steps:4});
  await user.mouse.up();
  assert.equal(await user.isChecked('#masked'),false);
  const readMask=(p,id)=>p.locator(id).evaluate(c=>c.getContext('2d').getImageData(10,9,1,1).data[0]);
  assert.equal(await readMask(user,'#preview'),0);
  const send=async()=>{
    for(const id of ['#masked','#consent','#sensitive'])await user.check(id);
    await click(user,'#send');
  };
  if(!remote){assert.equal(count,0);interrupted=true}
  await send();
  if(!remote){
    assert.equal(interrupted,false);
    assert.ok(await user.isVisible('#message.error'));
    await click(user,'#refresh');
    assert.equal(count,1);
  }
  const row='#items [data-state=private]';
  assert.ok(await user.isVisible(row));
  await fits(user);
  const id=await user.getAttribute(row,'data-id');
  assert.ok(id);
  if(!remote){
    await switchDuring(user,'fetch',()=>user.click(row+' .showPhoto'));
    await cleared(user,'#ownPhoto');
  }
  await click(user,row+' .showPhoto');
  assert.equal(await readMask(user,'#ownPhoto'),0);
  await click(user,'#closePhoto');
  await expect(admin,'photo',{id},404);
  await expect(admin,'remove',{id},404);
  await expect(admin,'inspect',{id},404);
  await expect(user,'feedback',{id,choice:1,share:false},400);
  assert.deepEqual((await expect(admin,'queue',{},200)).items,[]);
  log('PASS PNG 선택·개인정보 가리기·동의 분리·사진 저장과 본인 확인, 타인 접근 차단');
  const feedback=async n=>{
    await user.selectOption(row+' .choice',String(n));
    await user.check(row+' .share');
    await click(user,row+' .feedback');
    assert.ok(await user.isVisible('#items [data-state=pending]'));
    await click(admin,'#queueRefresh');
    assert.ok(await admin.isVisible('#queue .inspect'));
  };
  await feedback(1);
  await expect(user,'inspect',{id},403);
  await expect(admin,'decide',{id,state:'approved',reason:null,ticket:random(),checked:true},403);
  assert.deepEqual(await expect(user,'feed',{},200),{choices:[]});
  if(!remote){
    await switchDuring(admin,'fetch',()=>admin.click('#queue .inspect'));
    await cleared(admin,'#evidence');
    assert.equal(await admin.textContent('#summary'),'');
    log('PASS 탭 전환 도중 조회한 본인·검수 사진과 판독 정보 재표시 차단');
  }
  await click(admin,'#queue .inspect');
  await fits(admin);
  assert.match(await admin.textContent('#caseDeadline'),/검수 기한/);
  assert.equal(await readMask(admin,'#evidence'),0);
  assert.match(await admin.textContent('#summary'),/진료비.*10,000원.*2026-01-15/);
  await click(admin,'#approve');
  assert.ok(await admin.isVisible('#message.error'));
  await admin.check('#checked');
  await click(admin,'#approve');
  await expect(user,'photo',{id},404);
  await expect(admin,'inspect',{id},404);
  await click(user,'#refresh');
  assert.ok(await user.isVisible('#items [data-state=approved]'));
  assert.equal(await user.isVisible('#items .showPhoto'),false);
  await click(user,'#feedRefresh');
  assert.match(await user.textContent('#feed'),/진찰료와 약값/);
  assert.deepEqual(await expect(admin,'feed',{},200),{choices:[1]});
  log('PASS 진료비 10,000원·날짜 판독, 열람·직접 확인 전 승인 거절, 승인 후 사진 삭제 및 선택 문장만 표시');
  await click(user,'#pharmacy');await send();
  const secondId=await user.getAttribute(row,'data-id');
  assert.ok(secondId&&secondId!==id);
  await click(user,'#pharmacy');await send();
  assert.ok(await user.isVisible('#message.error'));
  await feedback(2);
  await click(admin,'#queue .inspect');
  assert.match(await admin.textContent('#summary'),/약제비.*24,500원.*2026-02-28/);
  await admin.check('#checked');
  await click(admin,'#reject');
  assert.ok(await admin.isVisible('#message.error'));
  await admin.selectOption('#reason','3');
  await click(admin,'#reject');
  await expect(user,'photo',{id:secondId},404);
  await click(user,'#refresh');
  assert.match(await user.textContent('#items [data-state=rejected]'),/개인정보가 보임/);
  assert.deepEqual(await expect(admin,'feed',{},200),{choices:[1]});
  await click(user,'#items [data-state=approved] .remove');
  assert.deepEqual(await expect(admin,'feed',{},200),{choices:[]});
  log('PASS 약제비 24,500원·날짜 판독, 중복 접수 차단, 반려 사유·사진 삭제 및 후기 철회');
  await click(admin,'#lockReview');
  assert.equal(await admin.isVisible('#review'),false);
  await expect(admin,'queue',{},403);
  await expect(admin,'verify',{otp:digits},403);
  await click(admin,'#logout');
  await auth(admin,'login',reviewer,password);
  await expect(admin,'queue',{},403);
  assert.equal(await admin.isVisible('#review'),false);
  if(!remote){
    // 가상 인증 앱에서 아직 사용하지 않은 다음 30초 구간 번호로 다시 인증한다.
    await admin.fill('#otp',otp(authenticator,Math.floor(Date.now()/1000)+30));
    await click(admin,'#verify');
    assert.ok(await admin.isVisible('#review'));
    failLock=true;
    await click(admin,'#lockReview');
    assert.equal(failLock,false);
    assert.ok(await admin.isVisible('#guest'));
    assert.equal(await admin.isVisible('#member'),false);
    assert.equal(await admin.textContent('#account'),'');
    assert.match(await admin.textContent('#message'),/서버.*확인하지 못해.*로그아웃/);
    await expect(admin,'queue',{},401);
    await auth(admin,'login',reviewer,password);
    await expect(admin,'queue',{},403);
    log('PASS 검수 잠금 통신 실패 시 로그인 정보 삭제, 재로그인만으로 검수 재개 불가');
  }
  for(const [p,pw] of [[user,changed],[admin,password]]){
    await click(p,'#manage');
    await p.fill('#current',random());await click(p,'#withdraw');
    assert.ok(await p.isVisible('#member'));
    await p.fill('#current',pw);await click(p,'#withdraw');
    assert.ok(await p.isVisible('#guest'));
    assert.equal(await p.textContent('#account'),'');
    assert.equal(await p.textContent('#items'),'');
  }
  await expect(user,'login',{username:author,password:changed},401);
  if(db){
    assert.match(db.exec('select (select count(*) from ht_care.members)+(select count(*) from ht_care.receipts)+(select count(*) from ht_care.factors) as remaining;'),/remaining = "0"/);
    assert.match(db.exec("select count(*) as removed from ht_care.audit where event='unenroll';"),/removed = "1"/);
  }
  assert.deepEqual(errors,[]);
  log('PASS 로그아웃 후 검수 권한 소멸, 탈퇴·연결 자료 삭제 및 재로그인 거절');
  log(remote?'서울 P0·P1 연동 검사 통과':'로컬 P0·P1 연동 검사 통과');
}
main().catch(err=>{
  // 자격 증명·사진·응답 본문을 로그에 남기지 않는다.
  const line=String(err.stack).match(/check-care\.cjs:(\d+)/)?.[1];
  console.error('실패',phase,'위치',line||'-','HTTP',lastStatus,err.name,errors.length);
  process.exitCode=1;
}).finally(async()=>{
  try{await browser?.close()}finally{
    db?.close();
    for(const name of ['preview.html','request.json','approved'])fs.rmSync(path.join(work,name),{force:true});
    fs.rmdirSync(work);
  }
});
