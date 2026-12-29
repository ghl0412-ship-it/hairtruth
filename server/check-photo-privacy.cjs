'use strict';
// 합성 인쇄물만 쓰고 인터넷 요청은 차단한다.
const assert=require('node:assert/strict');
const path=require('node:path'),os=require('node:os'),{randomBytes}=require('node:crypto');
const runtime=path.join(os.homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','node');
const paths=[__dirname,runtime];
const {chromium}=require(require.resolve('playwright',{paths}));
const sharp=require(require.resolve('sharp',{paths}));
const build=require('./care-build.cjs');
const random=()=>randomBytes(32).toString('hex');

// 번호·날짜·금액·QR 모서리·막대를 서로 다른 위치에 그린다. 코드는 실제 정보를 담지 않는다.
async function synthetic(){
  const width=540,height=810,pixels=new Uint8Array(width*height).fill(248);
  const box=(x,y,w,h,v=25)=>{for(let i=0;i<h;i++)pixels.fill(v,(y+i)*width+x,(y+i)*width+x+w)};
  for(const [top,label] of [[160,'등록번호 000000-0000000'],[220,'전화 010-0000-0000'],
    [300,'진료비 영수증'],[380,'수납일 2026-05-13'],[450,'결제금액 34,000원'],[620,'CARD 0000-0000-0000-0000']]){
    const {data,info}=await sharp({text:{text:label,font:'Malgun Gothic 26'}}).greyscale().raw().toBuffer({resolveWithObject:true});
    for(let i=0;i<info.height;i++)for(let j=0;j<info.width;j++)
      pixels[(i+top)*width+20+j]=245-Math.round(.9*data[i*info.width+j]);
  }
  for(let i=0;i<21;i++)for(let j=0;j<21;j++)if(i%3&&j%3)box(320+i*5,310+j*5,5,5);
  for(const [x,y] of [[320,310],[390,310],[320,380]]){
    box(x-5,y-5,45,45,248);box(x,y,35,35);box(x+5,y+5,25,25,248);box(x+10,y+10,15,15);
  }
  for(let i=0;i<30;i++)box(68+i*6,520,2+i%3,55);
  return {pixels,width,height};
}

async function check(){
  const {suggestedMasks,photoWarnings}=await import('./care-photo.mjs');
  const {sample}=await import('./care-samples.mjs');
  const test=await synthetic(),raw={width:test.width,height:test.height,channels:1};
  const boxes=suggestedMasks(test);
  const covered=(x,y,kind)=>boxes.some(b=>b.x<=x&&b.x+b.w>x&&b.y<=y&&b.y+b.h>y&&(!kind||b.kind===kind));
  for(const [x,y] of [[130,169],[319,178],[124,230],[248,230],[115,632],[345,632]])assert.ok(covered(x,y,'number'));
  for(const [x,y] of [[320,310],[424,414]])assert.ok(covered(x,y,'qr'));
  for(const [x,y] of [[68,520],[245,574]])assert.ok(covered(x,y,'barcode'));
  for(const y of [310,392,460])assert.ok(!covered(156,y));
  // 선명한 영수증에서 제목, 날짜와 금액은 남아야 한다.
  for(const index of [0,1]){
    const receipt=sample(index);
    assert.deepEqual(photoWarnings(receipt),[]);
    for(const b of suggestedMasks(receipt))assert.ok(b.y+b.h<94||b.y>300);
  }
  const dull=test.pixels.map(p=>215+Math.floor(p/8));
  const blur=await sharp(test.pixels,{raw}).greyscale().blur(3).raw().toBuffer();
  assert.match(photoWarnings({...test,pixels:dull}).join(' '),/구분/);
  assert.match(photoWarnings({...test,pixels:blur}).join(' '),/흐릴/);
  assert.match(photoWarnings({...test,pixels:dull.map(()=>15)}).join(' '),/어두/);
  console.log('PASS 합성 전화·등록·카드 번호와 바코드·QR 위치, 날짜·금액 보존, 흐림·저대비·어두움 안내');

  const origin='http://127.0.0.1:4279',uploads=[],errors=[];
  const html=build({files:true,local:true,service:true});
  const browser=await chromium.launch({channel:'chrome'});
  try{
    // 네트워크를 끄고 가로챈 요청에서 가림 처리와 실제 전송 픽셀을 대조한다.
    const context=await browser.newContext({offline:true,viewport:{width:390,height:845},serviceWorkers:'block'});
    await context.route('**/*',route=>{
      const req=route.request();
      if(req.url()===origin+'/')return route.fulfill({contentType:'text/html; charset=utf-8',body:html});
      if(req.url()===origin+'/functions/v1/ht-care'&&req.method()==='POST'){
        const body=req.postDataJSON();
        if(body.action==='login')return route.fulfill({json:{token:random()}});
        if(body.action==='status')return route.fulfill({json:{items:[]}});
        if(body.action==='catalog')return route.fulfill({json:{clinics:[{id:1,name:'가상 병원',address:'가상 주소',entries:[]}]}});
        if(body.action==='upload'){uploads.push(body);return route.fulfill({json:{ok:true}})}
      }
      errors.push('예상 외 요청');
      return route.abort();
    });
    const page=await context.newPage();
    page.setDefaultTimeout(8000);
    page.on('pageerror',()=>errors.push('화면 오류'));
    await page.goto(origin);
    await page.click('#login');
    await page.fill('#username','mask_test');
    await page.fill('#password',random());
    await page.click('#submit');
    await page.waitForSelector('#member');
    const load=async pixels=>{
      const buffer=await sharp(pixels,{raw}).png().toBuffer();
      await page.setInputFiles('#file',{name:'synthetic.png',mimeType:'image/png',buffer});
      await page.waitForSelector('#preview');
      await page.selectOption('#clinic','1');
    };
    const image=()=>page.evaluate(()=>exportPhoto(document.querySelector('#preview')).pixels);
    const agree=async on=>{
      for(const id of ['#masked','#consent','#sensitive']){
        if(on)await page.check(id);else assert.equal(await page.isChecked(id),false);
      }
    };
    const disabled=async()=>assert.ok(await page.isDisabled('#undoMask'));
    // 휴대폰으로 찍은 고해상도 사진 크기를 압축하지 않은 합성 PNG로 재현한다.
    // 세로로 긴 사본의 맨 위와 맨 아래에 띠를 그려서 축소하면서 잘리는지 확인한다.
    const width=720,height=3600,strip=Buffer.alloc(width*height*3,246);
    strip.fill(27,0,width*3*45);
    strip.fill(70,width*3*(height-45));
    const large=await sharp(strip,{raw:{width,height,channels:3}}).png({compressionLevel:0}).toBuffer();
    assert.ok(large.length>5*1024*1024&&large.length<12*1024*1024);
    await page.setInputFiles('#file',{name:'long.png',mimeType:'image/png',buffer:large});
    await page.waitForSelector('#preview');
    await page.waitForSelector('#controls:not([inert])');
    assert.deepEqual(await page.locator('#preview').evaluate(c=>[c.width,c.height]),[280,1400]);
    assert.match(await page.textContent('#photoQuality'),/긴 영수증/);
    const initial=await image(),longPixels=Buffer.from(initial,'base64');
    assert.equal(longPixels[50],27);
    assert.equal(longPixels.at(-20),70);
    await page.selectOption('#clinic','1');
    await page.click('#rotatePhoto');
    assert.match(await page.textContent('#photoQuality'),/옆으로/);
    assert.deepEqual(await page.locator('#preview').evaluate(c=>[c.width,c.height]),[800,200]);
    for(let i=0;i<3;i++)await page.click('#rotatePhoto');
    assert.ok(await image()===initial);
    assert.equal(await page.inputValue('#clinic'),'1');
    // 중간에 가린 값이 예전 회전 사본에 덮여서 개인정보가 다시 보이면 안 된다.
    await page.click('#rotatePhoto');
    await page.click('#autoMask');
    await agree(true);
    const maskedTurn=await image();
    for(let i=0;i<4;i++)await page.click('#rotatePhoto');
    await agree(false);
    await disabled();
    assert.ok(await image()===maskedTurn);
    assert.equal(await page.evaluate(()=>editor.undo()),false);
    await page.click('#clear');
    assert.equal(await page.evaluate(()=>editor.rotate()),false);
    // 허용 크기를 넘긴 경우 파일 내용을 읽기 전에 거절해야 한다.
    const limit=await page.evaluate(async()=>{
      let read=false;
      const file=new Blob([new Uint8Array(12*1024*1024+1)],{type:'image/jpeg'});
      file.arrayBuffer=async()=>{read=true;return new ArrayBuffer(0)};
      try{await preparePhoto(file,{large:true});return false}
      catch(e){return !read&&/12MB/.test(e.photoHint)}
    });
    assert.equal(limit,true);
    assert.equal(uploads.length,0);
    console.log('PASS 5MB 초과 사진의 기기 내 축소, 긴 영수증 양끝·마스킹 유지, 회전 후 동의 해제, 12MB 초과 차단');
    await load(dull);
    assert.match(await page.textContent('#photoQuality'),/구분/);
    await page.click('#clear');
    await load(test.pixels);
    const before=await image();
    await agree(true);
    await page.click('#autoMask');
    await agree(false);
    assert.equal(await page.inputValue('#clinic'),'1');
    const after=await image(),submitted=Buffer.from(after,'base64');
    for(const [x,y] of [[10,10],[130,165],[115,232],[351,334],[129,540],[130,630],[510,800]])assert.equal(submitted[y*test.width+x],0);
    for(const width of [320,390,902,1440]){
      await page.setViewportSize({width,height:825});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    }
    await agree(true);
    page.once('dialog',d=>d.dismiss());
    await page.click('#undoMask');
    assert.ok(after===await image());
    page.once('dialog',d=>d.accept());
    await page.click('#undoMask');
    assert.ok(before===await image());
    await agree(false);
    await disabled();
    await page.click('#autoMask');await page.click('#clear');await disabled();
    await page.click('#sample');await disabled();await page.click('#autoMask');
    await page.evaluate(()=>{
      Object.defineProperty(document,'hidden',{configurable:true,value:true});
      document.dispatchEvent(new Event('visibilitychange'));
      delete document.hidden;
    });
    await disabled();
    assert.ok(await page.evaluate(()=>!editor.undo()&&document.querySelector('#preview').width===1));
    assert.equal(uploads.length,0);
    console.log('PASS 화면 폭 4종, 자동 가림·되돌림 후 동의 해제, 되돌림 취소, 교체·화면 이탈 시 복구 차단');
    // PC 시계는 바꾸지 않고 브라우저 시험용 시간만 진행시킨다.
    await load(test.pixels);
    await page.clock.install();
    await page.click('#autoMask');
    await page.clock.fastForward(61000);
    await disabled();
    assert.ok(after===await image());
    await agree(true);
    await page.click('#send');
    await page.waitForSelector('#controls:not([inert])');
    assert.equal(uploads.length,1);
    assert.ok(uploads[0].pixels===after);
    assert.ok(!Object.hasOwn(uploads[0],'fileName')&&!Object.hasOwn(uploads[0],'original'));
    assert.deepEqual(errors,[]);
    console.log('PASS 60초 뒤 되돌리기 폐기, 가린 픽셀과 전송한 사본 일치, 원본·파일명·외부 전송 없음');
  }finally{await browser.close()}
}
check().catch(error=>{
  console.error('사진 보호 검사 실패',error.name,error.message.slice(0,180),String(error.stack).match(/check-photo-privacy\.cjs:\d+/g));
  process.exitCode=1;
});
