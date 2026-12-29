'use strict';
// 실제 파일과 외부 연결 없이 Chrome에서 가린 화면과 요청에 실리는 픽셀을 대조한다.
const assert=require('node:assert/strict');
const runtime=require('node:path').join(require('node:os').homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','node');
const paths=[__dirname,runtime];
const {chromium}=require(require.resolve('playwright',{paths}));
const sharp=require(require.resolve('sharp',{paths}));
const build=require('./care-build.cjs');
const random=()=>require('node:crypto').randomBytes(32).toString('hex');

(async()=>{
  const origin='http://127.0.0.1:4279',problems=[],uploads=[];
  const html=build({local:true,files:true});
  const browser=await chromium.launch({channel:'chrome'});
  try{
    const context=await browser.newContext({viewport:{width:320,height:660},offline:true,serviceWorkers:'block'});
    await context.route('**/*',async route=>{
      const req=route.request();
      if(req.url()===origin+'/')return route.fulfill({contentType:'text/html; charset=utf-8',body:html});
      if(req.url()===origin+'/functions/v1/ht-care'&&req.method()==='POST'){
        const data=req.postDataJSON();
        if(data.action==='login')return route.fulfill({json:{token:random()}});
        if(data.action==='status')return route.fulfill({json:{items:[]}});
        if(data.action==='upload'){uploads.push(data);return route.fulfill({json:{ok:true}})}
      }
      problems.push('예상 외의 요청');
      return route.abort();
    });
    const page=await context.newPage();
    page.on('pageerror',()=>problems.push('화면 오류'));
    page.setDefaultTimeout(6000);
    await page.goto(origin);
    await page.click('#login');
    await page.fill('#username','photo_check');
    await page.fill('#password',random());
    await page.click('#submit');
    await page.waitForSelector('#member');
    // 이름이나 확장자가 그럴듯해도 내용을 읽을 수 없는 파일이면 이전 사본을 보내지 않는다.
    const rejectFile=async(name,mimeType,buffer,message)=>{
      await page.setInputFiles('#file',{name,mimeType,buffer});
      await page.waitForSelector('#controls:not([inert])');
      assert.match(await page.textContent('#message'),message);
      assert.ok(await page.isHidden('#upload'));
      assert.equal(await page.inputValue('#file'),'');
      assert.equal(uploads.length,0);
    };
    await rejectFile('phone.heic','image/heic',Buffer.from('unsupported'),/HEIC/);
    await rejectFile('paper.pdf','application/pdf',Buffer.from('%PDF-'),/PDF/);
    await rejectFile('bad.jpg','image/jpeg',Buffer.from('broken'),/사진을 읽을 수 없어요/);
    await rejectFile('limit.jpg','image/jpeg',Buffer.alloc(5*1024*1024+1),/5MB/);
    // 작은 PNG의 가로·세로 정보만 바꿔 압축을 풀기 전부터 화소 수를 제한하는지 확인한다.
    const tooLarge=await sharp({create:{width:8,height:8,channels:3,background:'#ffffff'}}).png().toBuffer();
    tooLarge.writeUInt32BE(5001,16);
    tooLarge.writeUInt32BE(4000,20);
    await rejectFile('wide.png','image/png',tooLarge,/2천만 화소/);
    console.log('PASS 미지원 사진·PDF·손상 파일·기존 5MB 한도·2천만 화소 초과 시 전송 전 차단');
    // EXIF 회전과 파일명은 전송하지 않고 가로세로 방향만 반영해야 한다.
    const buffer=await sharp({create:{width:640,height:400,channels:3,background:'#eeeeee'}})
      .withMetadata({orientation:6}).jpeg().toBuffer();
    await page.setInputFiles('#file',{name:'sample-only.jpg',mimeType:'image/jpeg',buffer});
    const canvas=page.locator('#preview'),area=page.locator('#photoArea');
    await canvas.waitFor();
    assert.deepEqual(await canvas.evaluate(c=>[c.width,c.height]),[400,640]);
    const checks=['#masked','#consent','#sensitive'];
    const agree=async()=>{for(const id of checks)await page.check(id)};
    const start=async()=>{
      await area.evaluate(el=>el.scrollIntoView({block:'center'}));
      const box=await area.boundingBox();
      await page.mouse.move(box.x+70,box.y+60);
      await page.mouse.down();
      await page.mouse.move(box.x+10,box.y+12,{steps:4});
    };
    await agree();
    await start();
    await page.keyboard.press('Escape');
    await page.mouse.up();
    for(const id of checks)assert.equal(await page.isChecked(id),false);
    assert.match(await page.textContent('#maskStatus'),/취소/);
    const pixel=(x,y)=>canvas.evaluate((c,[x,y])=>c.getContext('2d').getImageData(x,y,1,1).data[0],[x,y]);
    assert.ok(await pixel(35,35)>220);
    console.log('PASS 촬영 방향 보정, 가리기 중단 시 기존 확인 해제 및 원본 픽셀 유지');
    await page.click('#zoomPhoto');
    assert.equal(await canvas.evaluate(c=>getComputedStyle(c).touchAction),'auto');
    await start();
    await page.mouse.up();
    assert.ok(await pixel(35,35)>220);
    await page.click('#paintMask');
    await area.evaluate(el=>el.scrollTo(80,100));
    await start();
    // 확대·이동 후 화면상 드래그한 사각형 안의 픽셀 좌표를 계산한다.
    const point=await canvas.evaluate(c=>{
      const r=c.getBoundingClientRect(),p=c.parentElement.getBoundingClientRect();
      return [Math.floor((p.left+35-r.left-1)*c.width/(r.width-2)),Math.floor((p.top+30-r.top-1)*c.height/(r.height-2))];
    });
    await page.mouse.up();
    assert.equal(await pixel(...point),0);
    assert.ok(await pixel(10,10)>220);
    // 확대 상태에서 가린 뒤 돌려도 검은 영역은 사라지면 안 되고, 동의는 다시 받아야 한다.
    await agree();
    await page.click('#rotatePhoto');
    for(const id of checks)assert.equal(await page.isChecked(id),false);
    assert.deepEqual(await canvas.evaluate(c=>[c.width,c.height]),[640,400]);
    assert.equal(await pixel(639-point[1],point[0]),0);
    assert.equal(await page.textContent('#zoomPhoto'),'확대');
    assert.ok(await area.evaluate(el=>el.scrollTop===0&&el.scrollLeft===0));
    for(let i=0;i<3;i++)await page.click('#rotatePhoto');
    assert.deepEqual(await canvas.evaluate(c=>[c.width,c.height]),[400,640]);
    assert.equal(await pixel(...point),0);
    console.log('PASS 수동 회전 시 가림 유지, 동의·확대·이동 초기화, 네 번 돌려 원래 방향 복귀');
    for(const width of [320,390,1440]){
      await page.setViewportSize({width,height:760});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    }
    const visible=await canvas.evaluate(c=>{
      const data=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
      let pixels='';
      for(let i=0;i<data.length;i+=4)pixels+=String.fromCharCode(data[i]);
      return btoa(pixels);
    });
    assert.equal(uploads.length,0);
    await agree();
    await page.click('#send');
    await page.waitForSelector('#controls:not([inert])');
    assert.equal(uploads.length,1);
    const sent=uploads[0];
    assert.deepEqual(Object.keys(sent).sort(),['action','consent','height','masked','pixels','sensitive','token','width']);
    assert.ok(sent.pixels===visible);
    assert.deepEqual(await canvas.evaluate(c=>[c.width,c.height]),[1,1]);
    assert.deepEqual(problems,[]);
    console.log('PASS 확대·이동과 가리기 구분, 화면 크기별 넘침 방지, 가린 사본과 전송 픽셀 일치, 전송 후 비움');
  }finally{await browser.close()}
})().catch(error=>{
  console.error('사진 검사 실패',error.name,String(error.stack).match(/check-care-photo\.cjs:\d+/g));
  process.exitCode=1;
});
