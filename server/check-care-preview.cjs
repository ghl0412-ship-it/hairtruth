'use strict';
const {randomBytes}=require('node:crypto'),assert=require('node:assert/strict');
const path=require('node:path'),os=require('node:os');
const runtime=path.join(os.homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','node');
const {chromium}=require(require.resolve('playwright',{paths:[__dirname,runtime]}));
const {start}=require('./care-preview.cjs');
const {otp,decode}=require('./care-otp-test.cjs');
const fresh=()=>randomBytes(24).toString('hex');
let preview,browser;
(async()=>{
  const socketPath=process.argv.includes('--tcp')?null:'\\\\.\\pipe\\ht-care-'+fresh();
  preview=await start(socketPath);
  const {origin,review}=preview;
  function request(url,method,headers,body){
    if(!socketPath)return fetch(url,{method,headers,body});
    return new Promise((resolve,reject)=>{
      const dest=new URL(url);
      const req=require('node:http').request({socketPath,agent:false,path:dest.pathname,method,headers:{
        host:dest.host,origin:headers.origin||'','content-type':headers['content-type']||''}},res=>{
        const parts=[];
        res.on('data',chunk=>parts.push(chunk));
        res.on('error',reject);
        res.on('end',()=>resolve({status:res.statusCode,body:Buffer.concat(parts),contentType:res.headers['content-type']}));
      });
      req.on('error',reject);
      req.end(body);
    });
  }
  const call=(source,body)=>request(origin+'/functions/v1/ht-care','POST',{
    'content-type':'application/json',origin:source},JSON.stringify(body));
  for(const [source,body] of [[origin,{action:'claim',proof:fresh()}],[origin,{lab:fresh(),action:'login'}],
    ['https://example.org',{action:'signup'}]]){
    const res=await call(source,body);
    assert.equal(res.status,403);
  }
  browser=await chromium.launch({channel:'chrome'});
  const problems=[];
  // 안내문도 실제 화면으로 확인한다. 외부 링크는 이동하지 않는다.
  const policy=await browser.newPage({offline:true,viewport:{width:320,height:880}});
  policy.on('request',()=>problems.push('policy-outbound'));
  for(const name of ['privacy','terms']){
    await policy.setContent(require('node:fs').readFileSync(path.join(__dirname,'..',name+'.html'),'utf8'));
    for(const item of await policy.locator('details summary').all()){
      if(!await item.evaluate(s=>s.parentElement.open))await item.click();
    }
    assert.match(await policy.innerText('main'),/24시간/);
    assert.ok(await policy.locator('a[href="index.html"]').isVisible());
    for(const width of [320,390,1440]){
      await policy.setViewportSize({width,height:880});
      assert.ok(await policy.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    }
  }
  await policy.close();
  console.log('PASS 처리방침과 약관 전체 펼침, 320·390·1440px 넘침 없음');
  const pressed=async (page,selector)=>{
    await page.click(selector);
    await page.waitForSelector('#controls:not([inert])');
    assert.ok(!(await page.isVisible('#message.error')));
  };
  const join=async (name,width)=>{
    const page=await browser.newPage({viewport:{width,height:880}});
    if(socketPath)await page.route('**/*',async route=>{
      const req=route.request();
      if(new URL(req.url()).origin!==origin)return route.abort();
      await route.fulfill(await request(req.url(),req.method(),await req.allHeaders(),req.postDataBuffer()));
    });
    page.on('pageerror',()=>problems.push('script'));
    page.on('request',req=>{if(new URL(req.url()).origin!==origin)problems.push('external')});
    await page.goto(origin);
    await page.click('#dataNotice summary');
    assert.match(await page.innerText('#dataNotice'),/승인·반려 즉시 삭제/);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.click('#dataNotice summary');
    await page.fill('#username',name);
    const password=fresh();
    await page.fill('#password',password);
    await page.fill('#confirm',password);
    await page.check('#terms');await page.check('#privacy');
    await pressed(page,'#submit');
    await pressed(page,'#saved');
    assert.ok(await page.isVisible('#member'));
    assert.ok(!await page.isVisible('#file'));
    return page;
  };
  const user=await join('demo_'+fresh().slice(0,9),320);
  const name='qa_'+fresh().slice(0,9);
  const staff=await join(name,1440);
  const proof=review(name);
  assert.ok(proof);
  assert.equal(review(name),false);
  await pressed(staff,'#refresh');
  await staff.fill('#enrollProof',proof);
  await pressed(staff,'#enroll');
  const secret=decode((await staff.textContent('#setupKey')).replace(/\s/g,''));
  assert.ok(!await staff.isVisible('#review'));
  await staff.fill('#otp',otp(secret));
  await pressed(staff,'#verify');
  assert.ok(await staff.isVisible('#review'));
  await pressed(user,'#sample');
  await user.check('#masked');await user.check('#consent');await user.check('#sensitive');
  await pressed(user,'#send');
  await user.selectOption('#items .choice','1');await user.check('#items .share');
  await pressed(user,'#items .feedback');
  await pressed(staff,'#queueRefresh');
  await pressed(staff,'#queue .inspect');
  assert.match(await staff.textContent('#summary'),/10,000원/);
  await staff.check('#checked');
  await pressed(staff,'#approve');
  await pressed(user,'#feedRefresh');
  assert.match(await user.textContent('#feed'),/진찰료와 약값/);
  assert.ok(review(''));
  await pressed(staff,'#refresh');
  assert.ok(!await staff.isVisible('#review'));
  assert.ok(!await staff.isVisible('#otp'));
  assert.deepEqual(problems,[]);
  console.log('PASS PC 전용 화면의 초대 없는 가입, 외부 요청 차단, 검수 권한 부여와 회수, 승인 뒤 표시');
})().catch(e=>{
  console.error('PC 검사 실패',e.name,String(e.stack).match(/check-care-preview\.cjs:\d+/g));
  process.exitCode=1;
}).finally(async()=>{try{await browser?.close()}finally{preview?.stop()}});
