'use strict';
// 연습 전용 실행기다. 실제 회원 사이트에 포함하지 않고, 창을 닫으면 임시 DB도 없앤다.
const crypto=require('node:crypto'),path=require('node:path'),os=require('node:os');
const {schema,memberPage}=require('./prepare-release.cjs');
const {documents}=require('./member-notices.cjs');
const {sitePages}=require('./care-site.cjs');
const {hosted}=require('./hosted-member.mjs');
const {pgTest}=require('./pg-test.cjs');
const {careText}=require('./care-samples.mjs');
const {otp,decode}=require('./care-otp-test.cjs');
const paths=[__dirname,path.join(os.homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','node')];
const {chromium}=require(require.resolve('playwright',{paths}));
const sharp=require(require.resolve('sharp',{paths}));
const fresh=()=>crypto.randomBytes(32).toString('hex');
const digest=text=>crypto.createHash('sha256').update(text).digest('hex');
const origin='https://hairtruth.invalid',project='a'.repeat(20),base='https://'+project+'.supabase.co';
const endpoint=base+'/functions/v1/ht-member?forceFunctionRegion=ap-northeast-2';

// 기기 사진을 읽지 않고, 날짜와 진찰비를 대조할 수 있는 한 장을 메모리에서 그린다.
async function samplePhoto(compact){
  const width=540,height=480,paper=Buffer.alloc(width*height,255);
  const lines=['가상 자료','진료비 영수증','결제일 2026-01-15','진찰비 10,000원','결제금액 10,000원'];
  for(const [line,text] of lines.entries()){
    // 글씨가 붙은 영수증은 날짜나 금액이 비어 있을 수 있어 수동 확인도 함께 시험한다.
    const glyph=careText(line<2||compact?text:text.replace(' ','        '),24,.08);
    for(let y=0;y<glyph.height;y++)for(let x=0;x<glyph.width;x++)
      paper[(line*90+y+40)*width+40+x]=glyph.pixels[y*glyph.width+x];
  }
  return sharp(paper,{raw:{width,height,channels:1}}).png().toBuffer();
}

// 서버 역할도 PC 안에서만 수행한다. 환경 변수, 운영 설정, 외부 통신을 사용하지 않는다.
function practiceService(db,socialFactory){
  const key='sb_secret_'+fresh();
  const env={HT_PROJECT:project,SB_REGION:'ap-northeast-2',SUPABASE_URL:base,
    SUPABASE_SECRET_KEYS:JSON.stringify({default:key}),HT_SCOPE_KEY:fresh(),HT_TRUSTED_IP_HEADER:'x-verified-ip',
    HT_RELEASE:'approved-v1',HT_INTAKE:'open'};
  const scope=digest(env.HT_SCOPE_KEY);
  // 외부 서비스 대신 이 검사에서 만든 가상 제공자만 허용한다. 일반 체험에서는 비활성 상태다.
  if(socialFactory)env.HT_SOCIAL_KEY=fresh();
  db.exec("create schema extensions;create extension pgcrypto with schema extensions;create schema vault;"+
    "create table vault.decrypted_secrets(decrypted_secret text,name text unique);"+
    "create function vault.create_secret(text,text) returns void language sql as $$insert into vault.decrypted_secrets values($1,$2);$$;");
  db.exec("set ht.install_target='fresh-member-v1';"+schema('individual'));
  // 질문·답변은 창을 닫으면 사라지는 연습용 DB에만 설치합니다. 실제 서버 설치본은 바뀌지 않습니다.
  db.exec(require('node:fs').readFileSync(path.join(__dirname,'care-questions.sql'),'utf8'));
  db.exec("select ht_care_ops.initialize('"+scope+"');");
  // 글자와 사진이 SQL 명령으로 해석되지 않도록 안전하게 바꿔 전달한다.
  const param=value=>"convert_from(decode('"+Buffer.from(value).toString('hex')+"','hex'),'UTF8')";
  const handler=hosted(name=>env[name],async (target,init)=>{
    if(target!==base+'/rest/v1/rpc/ht_member_request'||init.headers.apikey!==key)throw Error('연습 범위 밖의 요청');
    const {op,args,source}=JSON.parse(init.body);
    const sql='public.ht_member_request('+param(op)+','+param(JSON.stringify(args))+'::jsonb,'+param(source)+')';
    const raw=db.exec("set role service_role;select encode(convert_to(("+sql+")::text,'UTF8'),'hex') as answer;");
    const hex=raw.match(/answer = "([a-f0-9]+)"/)?.[1];
    if(!hex)throw Error('연습 응답 없음');
    return Response.json(JSON.parse(Buffer.from(hex,'hex').toString()));
  },socialFactory,true);
  function nominate(name){
    const proof=fresh();
    db.exec("select ht_care.nominate('"+scope+"',id,'"+digest(proof)+"') from ht_care.members where handle='"+digest('id:'+name)+"';");
    return proof;
  }
  return {handler,nominate};
}

// 임시 검수자도 같은 화면에서 가입, 일회용 등록, 6자리 확인을 모두 거친다.
async function prepareStaff(page,nominate){
  const name='staff_'+fresh().slice(0,10),password=fresh();
  const press=async id=>{
    await page.click('#'+id);
    await page.waitForSelector('#controls:not([inert])');
    if(await page.isVisible('#message.error'))throw Error('연습 검수자 준비 실패 '+id);
  };
  await page.fill('#username',name);
  for(const id of ['password','confirm'])await page.fill('#'+id,password);
  await page.selectOption('#ageBand','adult');
  for(const id of ['terms','privacy'])await page.check('#'+id);
  await press('submit');
  await press('saved');
  const proof=nominate(name);
  // 가입 직후에는 접수 화면이 열린다. 내역을 다시 읽으면서 검수자 등록 여부도 확인한다.
  await press('toHistory');
  await page.fill('#enrollProof',proof);
  await press('enroll');
  const secret=decode((await page.textContent('#setupKey')).replace(/\s/g,''));
  // 인증 앱의 역할은 이 연습용 탭이 열린 동안에만 맡는다. 같은 30초 번호는 반복해서 보내지 않는다.
  let lastStep=-1;
  page.once('close',()=>secret.fill(0));
  const verify=async()=>{
    const seconds=Math.floor(Date.now()/1000),step=Math.floor(seconds/30);
    if(step<=lastStep)return false;
    lastStep=step;
    await page.fill('#otp',otp(secret,seconds));
    await press('verify');
    await page.waitForSelector('#review');
    return true;
  };
  await verify();
  await page.exposeFunction('verifyPracticeStaff',async()=>{
    if(page.url()!==origin+'/account.html'||!await page.isVisible('#verifyForm'))return false;
    return verify();
  });
  // 실제 사용자 인증을 바꾸지 않고, 연습 계정의 자동 잠금 후에도 같은 검수 요청으로 돌아온다.
  await page.evaluate(()=>{
    const button=document.createElement('button');
    button.id='practiceVerify';button.type='button';button.textContent='연습 검수 다시 열기';
    button.onclick=async()=>{
      button.disabled=true;
      try{
        const ok=await window.verifyPracticeStaff();
        button.textContent=ok?'연습 검수 다시 열기':'30초 후 다시 눌러 주세요';
      }catch{button.textContent='연습 창을 닫고 다시 시작하세요'}
      finally{button.disabled=false}
    };
    document.getElementById('verifyForm').prepend(button);
    // 연습용 검수자 탭에는 검수와 비교만 보여 회원 탭과 할 일을 구분한다.
    document.documentElement.classList.add('staffPractice');
    window.scrollTo(0,0);
  });
}

// 연습 탭에서만 안내와 단축 버튼을 만든다. 실제 서비스의 로그인·검수 코드는 그대로 쓴다.
function practiceButtons({staff,name,password,site,solo}){
  if(location.origin!==site||window.top!==window)return;
  if(location.pathname!=='/account.html'){
    // 실제 운영 화면과 헷갈리지 않게 표시한다. 영수증 금액도 아래의 연습용 사진과 같은 예시다.
    addEventListener('DOMContentLoaded',()=>{
      const banner=document.querySelector('.notice-bar [data-member-link]');
      if(!banner)return;
      document.title='① 회원 · 헤어트루스 연습';
      document.documentElement.classList.add('practice');
      banner.textContent='실제 정보는 입력하지 마세요. 연습 계정 만들기 →';
      // 연습 브라우저는 외부 통신을 차단합니다. 깨진 탭을 열거나 실수로 전화를 걸지 않도록 먼저 설명합니다.
      function explain(event,phone){
        event.preventDefault();
        if(document.getElementById('practiceExternal'))return;
        const box=document.createElement('dialog');
        box.id='practiceExternal';
        box.setAttribute('aria-label','연습 창 안내');
        const message=document.createElement('p');
        message.textContent=phone?'연습 창에서는 전화를 걸지 않아요.':'연습 창에서는 외부 사이트를 열지 않아요. 입력한 내용은 전송되지 않았어요.';
        const button=document.createElement('button');
        button.type='button';
        button.textContent='확인';
        button.onclick=()=>box.close();
        box.addEventListener('close',()=>box.remove(),{once:true});
        box.append(message,button);
        document.body.append(box);
        box.showModal();
      }
      document.addEventListener('click',event=>{
        const link=event.target.closest('a[href]');
        if(link&&link.origin!==site)explain(event,link.protocol==='tel:');
      },true);
      document.addEventListener('submit',event=>{
        if(new URL(event.target.action).origin!==site)explain(event,false);
      },true);
      const receipt=document.querySelector('.hero .rc-paper');
      if(!receipt)return;
      receipt.querySelector('.rc-sample').textContent='연습용 예시';
      // 연습 사진과 같은 결제일과 총액만 채운다. 사라진 세부 금액 칸은 찾지 않는다.
      receipt.querySelector('.rc-meta>div:last-child>span:last-child').textContent='2026. 01. 15.';
      receipt.querySelector('.rc-total>span:last-child').textContent='10,000원';
    },{once:true});
    return;
  }
  addEventListener('DOMContentLoaded',()=>{
    const get=id=>document.getElementById(id);
    const build=(id,label,click)=>{
      const b=document.createElement('button');
      b.id=id;b.type='button';b.textContent=label;b.onclick=click;
      return b;
    };
    document.title=(staff?'② 검수자':'① 회원')+' · 헤어트루스 연습';
    // 기존 상단에 역할과 전환 버튼만 더해 작은 화면에서도 한 줄로 읽게 한다.
    const bar=document.querySelector('.bar');
    document.documentElement.classList.add('practice');
    bar.querySelector('[data-service]').textContent=staff?'검수자 연습':'회원 연습';
    const swap=build('switchRole',staff?'회원 탭 열기':'검수자 탭 열기',async()=>{
      // 연습 탭을 바꿀 때도 사진을 먼저 닫는다. 브라우저가 탭 전환을 늦게 알려도 사진이 남지 않는다.
      if(get('controls').inert)return;
      if(staff&&!get('case').hidden)get('closeCase').click();
      if(!await window.practiceSwitch())swap.textContent='연습을 다시 시작하세요';
    });
    // 혼자 체험할 때는 검수자를 여는 단추를 회원 화면에 넣지 않는다.
    if(!solo)bar.append(swap);
    // 검증용 서명이 들어간 원본 스크립트는 건드리지 않고 연습 탭의 가격 안내만 구분한다.
    const label=()=>{
      const note=get('comparison').querySelector('.cp-note');
      if(note&&note.textContent.includes('실결제 사례'))note.textContent='연습용 금액이에요. 실제 병원 비용이 아닙니다.';
    };
    new MutationObserver(label).observe(get('comparison'),{childList:true,subtree:true});
    // 연습 중에 실제 사진을 잘못 고르는 일을 막고, 파일을 처리하는 과정은 그대로 거친다.
    get('pick').style.setProperty('display','none','important');
    if(solo)get('file').addEventListener('click',event=>event.preventDefault());
    // 회원 탭으로 돌아가도 실제 파일을 고르는 대신 가상 영수증 버튼만 보여 준다.
    if(staff)return;
    get('pick').before(build('practiceSample','가상 영수증 불러오기',()=>window.practicePhoto()));
    // 계정 채우기는 연습판에서만 쓴다. 실제 비밀번호 입력을 유도하지 않는다.
    const hint=document.createElement('div');
    hint.className='practiceHint';
    hint.append('실제 정보는 입력하지 마세요.',build('practiceFill','연습 계정 채우기',()=>{
      get('username').value=name;
      get('password').value=password;
      if(!get('confirmation').hidden)get('confirm').value=password;
      if(!get('joining').hidden)get('ageBand').focus({preventScroll:true});
    }));
    get('auth').prepend(hint);
    get('withdrawForm').prepend(build('practicePassword','연습용 비밀번호 채우기',()=>{get('current').value=password}));
  },{once:true});
}

async function practice({headless=true,startHome=false,afterReply,viewport=null,compactSample=()=>false,reference=false,solo=false,socialMock,checkReader=false}={}){
  const db=pgTest();
  let browser,hiddenStaff,stopping=false;
  const errors=[];
  // 정상 종료, 연습 준비 실패, 키보드로 중단한 경우에 같은 임시 폴더만 지운다.
  const cleanup=()=>db.close();
  process.once('exit',cleanup);
  async function close(){
    if(stopping)return;
    stopping=true;
    try{await Promise.all([browser?.close(),hiddenStaff?.close()])}
    finally{cleanup();process.off('exit',cleanup)}
  }
  try{
    const mock=headless?socialMock:undefined;
    const {handler,nominate}=practiceService(db,mock?.factory);
    // 참고 자료를 선택한 경우에만 미리 확인한 비용표를 쓴다. 기존 자동 검사에는 가상 사진을 유지한다.
    const examples=reference?require('./review-references.cjs'):null;
    const {sample,compact}=examples?examples.prepareExamples(db):{sample:await samplePhoto(false),compact:await samplePhoto(true)};
    const [terms,privacy]=documents({operator:'연습 운영자',privacyOfficer:'연습 담당자',contact:'test@example.invalid',age:14,visibility:'individual'});
    // 연습 창에서만 회원 Q&A를 켭니다. 브라우저에서 표시를 바꿔도 실제 서버는 게시 요청을 받지 않습니다.
    const html=memberPage(project,14,'individual').replace('<html lang="ko"','<html data-questions="on" lang="ko"');
    // 홈페이지도 이 PC 안에서만 제공한다. 외부 링크나 실제 웹 서버에는 요청을 보내지 않는다.
    const pages=new Map([['/account.html',html],['/terms.html',terms],['/privacy.html',privacy]]);
    const site=sitePages('member','individual');
    // 회원 연습판에서도 기존 자주 묻는 질문을 함께 볼 수 있습니다.
    const qa=site.get('qa.html');
    qa.body=qa.body.replace(/<h1>자주 묻는 질문<\/h1>\s*<p class="lead">[^<]*<\/p>/,
      '<h1>커뮤니티 Q&amp;A</h1><p class="lead">연습용 글만 남겨 주세요. 연습 브라우저를 종료하면 모두 지워져요.</p>'+
      '<div class="actions"><a class="primary" href="/account.html#questions">회원 질문과 답변 보기 →</a></div>'+
      '<h2>자주 묻는 질문</h2>');
    if(!html.includes('data-questions="on"')||!qa.body.includes('/account.html#questions'))
      throw Error('연습용 질문과 답변 연결 확인 필요');
    // 사용자에게 보여 줄 때만 새 연습 창을 크게 연다. 기존 브라우저 창은 그대로 둔다.
    browser=await chromium.launch({channel:'chrome',headless,args:headless?[]:['--start-maximized']});
    const options={viewport,serviceWorkers:'block',acceptDownloads:false};
    const context=await browser.newContext(options);
    // 자동 검사에서만 로그인 정보와 방문 기록이 완전히 분리된 두 번째 일반 회원을 준비한다.
    const readerContext=headless&&checkReader?await browser.newContext(options):null;
    // 혼자 체험하는 회원에게는 검수자 탭과 로그인 정보가 보이지 않게 별도 창 없이 실행한다.
    if(solo)hiddenStaff=await chromium.launch({channel:'chrome',headless:true});
    // 세 계정을 대조하는 검사에서는 검수자도 별도 브라우저 환경을 사용해 다른 사람의 로그인을 물려받지 않는다.
    const staffContext=solo?await hiddenStaff.newContext({...options,viewport:{width:1366,height:900}}):
      readerContext?await browser.newContext(options):context;
    // 자동화 도구가 확인 창을 임의로 닫지 않게 한다. 연습 창에서는 사용자가 직접 확인·취소한다.
    if(!headless)context.on('dialog',()=>{});
    let staff,member;
    // 별도의 새 탭에 연습 버튼이 없는 일반 가입창이 열리는 것을 막는다.
    const testTabs=new Set();
    // 2개 탭과 약관 창의 모든 요청을 가로챈다. 허용한 경로 밖이면 통신 자체를 끊는다.
    const localRoute=async route=>{
      const req=route.request(),dest=new URL(req.url());
      try{
        // 출시 준비본과 같은 한글 인식기를 이 PC에서 제공한다. 별도 외부 서버는 없다.
        if(req.method()==='GET'&&req.url()===origin+'/receipt-korean-v1.js'){
          return await route.fulfill({contentType:'text/javascript; charset=utf-8',body:require('./ocr-bundle.cjs').buildOcr()});
        }
        // 모의 인증 창도 실제 회사 서버로 통신하지 않는다. 미리 준비한 검사 응답만 돌려준다.
        if(mock&&req.method()==='GET'&&dest.origin!==origin)return await mock.redirect(route,dest,origin);
        if(dest.origin===origin&&dest.pathname==='/account.html'&&!testTabs.has(req.frame().page())&&!(mock&&dest.searchParams.has('provider'))){
          return await route.fulfill({contentType:'text/plain; charset=utf-8',body:'회원가입과 영수증 접수는 ① 회원 연습 탭에서 진행하세요.'});
        }
        if(dest.origin===origin&&pages.has(dest.pathname)&&req.method()==='GET')
          return await route.fulfill({contentType:'text/html; charset=utf-8',body:pages.get(dest.pathname)});
        if(dest.origin===origin&&req.method()==='GET'&&/\.(html|css|js)$/.test(dest.pathname)){
          const file=site.get(dest.pathname.slice(1));
          if(file)return await route.fulfill({contentType:file.type,body:file.body});
        }
        if(req.url()!==endpoint||req.headers().origin!==origin)return await route.abort();
        const isStaff=req.frame().page()===staff;
        const reply=await handler(new Request(endpoint,{method:req.method(),body:req.postDataBuffer(),
          headers:{...req.headers(),origin:'https://hairtruth.kr','x-verified-ip':isStaff?'192.0.2.21':'192.0.2.22'}}));
        // 자동 검사에서만 요청은 처리됐지만 답이 도착하지 않은 상황을 재현한다.
        if(afterReply&&req.method()==='POST'&&await afterReply({action:req.postDataJSON().action,isStaff,reply}))
          return await route.abort('failed');
        await route.fulfill({status:reply.status,headers:{...Object.fromEntries(reply.headers),'access-control-allow-origin':origin},
          body:Buffer.from(await reply.arrayBuffer())});
      }catch(e){
        if(!stopping)errors.push(e.name);
        await route.abort().catch(()=>{});
      }
    };
    // 회원과 검수자 모두 이 PC의 같은 연습 자료만 사용한다. 기본 모드의 공용 창에는 한 번만 연결한다.
    for(const current of new Set([context,staffContext,readerContext].filter(Boolean))){
      current.setDefaultTimeout(24000);
      current.on('page',page=>page.on('pageerror',e=>errors.push(e.name)));
      await current.route('**/*',localRoute);
    }
    const open=async (asStaff,profile=asStaff?staffContext:context)=>{
      const page=await profile.newPage();
      testTabs.add(page);
      if(!solo)await page.exposeFunction('practiceSwitch',async()=>{
        const other=asStaff?member:staff;
        if(!other||other.isClosed())return false;
        await other.bringToFront();
        return true;
      });
      if(!asStaff)await page.exposeFunction('practicePhoto',()=>page.setInputFiles('#file',
        {name:'practice.png',mimeType:'image/png',buffer:compactSample()?compact:sample}));
      await page.addInitScript(practiceButtons,{staff:asStaff,site:origin,solo,name:'user_'+fresh().slice(0,8),password:fresh()});
      // 연습 창은 실제 이용 순서대로 홈에서 출발한다. 검수자 준비는 로그인 화면으로 바로 간다.
      await page.goto(origin+(startHome&&!asStaff?'/index.html':'/account.html'));
      if(examples)await page.evaluate(examples.referenceLabels);
      return page;
    };
    staff=await open(true);
    if(solo&&staff.url()!==origin+'/account.html')throw Error('검수 연습 주소 확인 필요');
    await prepareStaff(staff,nominate);
    member=await open(false);
    const reader=readerContext?await open(false,readerContext):null;
    await member.bringToFront();
    await member.waitForSelector(startHome?'#homeSignup':'#practiceFill');
    return {staff,member,reader,errors,close,browser};
  }catch(e){await close();throw e}
}
// 화면과 서버의 권한 검사가 같은 임시 회원 환경을 쓰도록 준비 절차를 공유합니다.
module.exports={practice,practiceService};

// 실행 파일을 더블클릭했을 때만 브라우저를 보인다. 자동 검사는 화면을 띄우지 않는다.
async function main(){
  if(process.argv[2]==='--check')return require('./check-user-test.cjs').check();
  console.log('임시 검수자와 가상 영수증을 준비해요. ① 회원 탭이 열릴 때까지 기다려 주세요.');
  const test=await practice({headless:false,startHome:true});
  // 첫 화면이 준비된 뒤 가로 스크롤 없이 주요 버튼까지 보이는지 확인한다.
  const screen=await test.member.evaluate(()=>({
    width:innerWidth,height:innerHeight,fits:document.documentElement.scrollWidth<=innerWidth,
    ready:['#homeSignup','.hero h1','.hero .primary'].every(q=>document.querySelector(q)?.getBoundingClientRect().width>0)
  }));
  console.log('회원 연습 창 화면 확인',screen);
  console.log('홈 오른쪽 위 회원가입 → 연습 계정 채우기 → ② 검수자 순서로 연습하세요. 검수가 잠기면 연습 검수 다시 열기를 누르세요.');
  console.log('종료할 때는 연습용 Chrome 창 전체를 닫아 주세요.');
  try{
    if(test.browser.isConnected())await new Promise(resolve=>test.browser.once('disconnected',resolve));
  }finally{await test.close()}
  console.log('임시 연습 자료를 정리했어요.');
}
if(require.main===module)main().catch(e=>{
  console.error('연습을 마치지 못했어요. Chrome과 PostgreSQL 설치를 확인하세요.',e.name);
  process.exitCode=1;
});
