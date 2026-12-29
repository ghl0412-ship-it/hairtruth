'use strict';
const fs=require('node:fs'),path=require('node:path');
const {sitePages}=require('./care-site.cjs');
const {documents,display,contactOK,validDay,complete,escapeText}=require('./member-notices.cjs');
const read=file=>fs.readFileSync(path.join(__dirname,file),'utf8').replaceAll('\r\n','\n');

// 공개 저장소를 내려받아도 실제 회원 서버와 연락처가 따라오지 않게 한다.
// 이 PC에 따로 둔 파일에서 정해진 항목만 읽는다. 승인 값은 가져오지 않는다.
function releaseSettings(){
  const settings=JSON.parse(read('release-settings.json'));
  const targetFile=path.join(__dirname,'..','.hairtruth-local','release-project.json');
  settings.project=fs.existsSync(targetFile)?JSON.parse(fs.readFileSync(targetFile,'utf8')).project??null:null;
  const contactFile=path.join(__dirname,'..','.hairtruth-local','release-contact.json');
  if(fs.existsSync(contactFile)){
    const local=JSON.parse(fs.readFileSync(contactFile,'utf8'));
    for(const key of ['operator','privacyOfficer','contact'])settings[key]=local[key]??null;
  }
  return settings;
}

// 별도 승인 후 새 프로젝트에 적용할 구조다. 이 도구는 SQL 파일 조립만 하고 외부로 연결하지 않는다.
function schema(visibility='private'){
  // 운영자 결정이 비어 있으면 다른 회원에게 보여 주지 않는 방식으로만 조립한다.
  if(!['individual','grouped','private'].includes(visibility))throw Error('후기 공개 기준 확인 필요');
  const {clinics}=require('../scripts/clinic-data.mjs');
  const sql=value=>"'"+value.replaceAll("'","''")+"'";
  const ids=['061-283-7675','061-243-0096','061-279-3355','061-282-6855','061-285-2000','061-243-2074'];
  if(clinics.length!==ids.length||!ids.every(phone=>clinics.some(c=>c[2]===phone)))throw Error('병원 번호 확인 필요');
  const seed=clinics.map(c=>'('+(ids.indexOf(c[2])+1)+','+c.map(sql).join(',')+')').join(',\n');
  // PC 연습용의 실행 조건은 유지하고, 검증된 공통 표·함수 정의만 별도 설치본에 포함한다.
  const parts=(file,marker)=>{
    const split=read(file).split(marker);
    if(split.length!==2)throw Error('누락된 설치 정의 '+file);
    return split[1];
  };
  const ops=parts('care-operations.sql','-- 공통 검수 이력 정의. 운영용 조립기는 별도 설치 조건과 접속지 기록 절차를 먼저 확인한다.')
    .replace("if new.channel<>'local'","if new.channel<>'hosted'");
  const prices=parts('care-service.sql','-- 공통 병원·가격 정의. 운영용 조립기에서는 빈 전용 DB 확인 후 이 부분을 재사용한다.');
  // PC 연습판에는 없는 공개 범위를 운영용 목록과 신고에서 모두 확인한다.
  // 예전 자료를 옮겨 와도 개별 공개에 동의한 기록이 없으면 조회되지 않는다.
  const marker='/* 운영 조립 시 개별 공개 동의 확인 */';
  const checks=read('care-moderation.sql').split(marker);
  if(checks.length!==3)throw Error('개별 공개 동의 검사 위치 확인 필요');
  const review=checks.join("and p.visibility='individual'").replace(/^begin;$/m,'').replace(/^commit;$/m,'');
  // 운영용은 사진, 접속 한도, 이력을 한 번에 정리하는 예약 한 개만 등록한다.
  const common=read('care-schema.sql').replace(/do \$schedule\$[\s\S]*?end \$schedule\$;/,'');
  if(common.includes('cron.schedule('))throw Error('사진 정리 예약이 중복됩니다.');
  return [
    "-- 새 DB에만 적용. 기존 서울 시험 DB, 활성 데이터가 있는 DB, 승인되지 않은 연결은 거부한다.",
    "begin;",
    "do $$begin",
    " if current_setting('ht.install_target',true) is distinct from 'fresh-member-v1' or",
    "    exists(select 1 from pg_namespace where nspname in ('ht_care','ht_care_ops','ht_cloud','ht_sandbox')) or",
    "    exists(select 1 from pg_tables where schemaname='public') or",
    "    to_regprocedure('vault.create_secret(text,text)') is null and not exists(select 1 from pg_extension where extname='supabase_vault') or",
    "    not exists(select 1 from pg_extension where extname='pgcrypto' and extnamespace='extensions'::regnamespace)",
    " then raise exception 'check isolated project, vault and pgcrypto';end if;",
    "-- 새 전용 DB 설치를 승인한 경우에만 사진 정리용 예약 기능을 준비한다. 임시 PC 시험은 예약을 만들지 않는다.",
    " if not (current_user='htdemo' and inet_client_addr() is null) then",
    "   if not exists(select 1 from pg_extension where extname='pg_cron') then",
    "     create extension pg_cron with schema pg_catalog;",
    "   end if;",
    "   if exists(select 1 from cron.job where jobname='ht_care_purge_v1')",
    "     then raise exception 'check scheduler and existing jobs';end if;",
    " end if;",
    "end$$;",
    common,read('care-privacy.sql'),read('care-nomination.sql'),ops,prices,
    'insert into ht_care.clinics(id,name,address,phone) values '+seed+';',review,
    // 회원과 접속 제한이 먼저 준비되어야 일회용 소셜 로그인 요청을 안전하게 저장할 수 있다.
    read('hosted-display.sql').replace('__HT_VISIBILITY__',visibility),read('hosted-operations.sql'),read('social-login.sql'),'commit;'
  ].join('\n');
}

// 가입창 뒤에는 같은 홈의 첫 부분만 둔다. 지도와 검색 스크립트는 불러오지 않는다.
// 배경의 메뉴는 누르거나 읽을 수 없고, 별도의 스타일 영역에 있어 가입 양식을 바꾸지 않는다.
function homeBackdrop(visibility){
  const pages=sitePages('member',visibility);
  const home=pages.get('index.html').body;
  const top=home.match(/<div class="notice-bar">[\s\S]*?<\/header>/)?.[0];
  const hero=home.match(/<section class="hero">[\s\S]*?<\/section>/)?.[0];
  const css=pages.get('site.css').body;
  if(!top||!hero||/<script\b|<iframe\b/i.test(top+hero)||/<\/style/i.test(css))throw Error('회원창 배경 확인 필요');
  return '<div class="homeBackdrop" inert aria-hidden="true"><template shadowrootmode="closed">'+
    '<style>'+css.replace(':root{',':host{')+'</style>'+top+hero+'</template></div>';
}

// 가입 화면에는 승인한 가입 연령과 대상 주소만 넣는다. 시험 서버 경로나 관리자 키는 내보내지 않는다.
function memberPage(project,age,visibility='private'){
  const policy=display(visibility);
  const base=require('./hosted-member.mjs').projectURL(project);
  if(age!==14)throw Error('가입 기준 검토가 필요합니다.');
  const url=base+'/functions/v1/ht-member?forceFunctionRegion=ap-northeast-2';
  let html=require('./care-build.cjs')({service:true,local:true,files:true,examples:false})
    // 화면이 열리는 순간에도 단기 시험 전용 안내나 제한 시간이 나타나지 않도록 뺀다.
    .replace('<html lang="ko">','<html lang="ko" class="service branded">')
    // 회원용은 홈 위에 가입창을 놓는다. 이전 PC 전용 시험 화면은 그대로 둔다.
    .replace('</style>',()=>'\n'+read('member-account.css')+'\n'+read('member-panels.css')+'\n'+read('reviewer.css')+'\n</style>')
    .replace(/<div id="intro">[\s\S]*?(?=<details id="dataNotice">)/,'')
    .replace('<body>',()=>'<body>\n'+homeBackdrop(visibility))
    .replace('<div class="workArea">', '<div class="workArea">'+
      '<div class="authLogo">헤어<span>트루스</span></div>'+
      '<a id="closeAccount" aria-label="닫고 홈으로" href="/index.html">×</a>')
    .replace('<button id="signup">회원가입</button><button id="login">로그인</button><button id="reset">비밀번호 재설정</button>',
      '<button id="login">로그인</button><button id="signup">회원가입</button>')
    .replace('</form>','</form><button id="reset">비밀번호 재설정</button>')
    // 회원가입 버튼은 가입을 열고, 접수·내역·후기를 선택한 사람은 로그인부터 진행한다.
    .replace("tab('signup');","tab(['#sign-in','#receipt','#records','#reviews'].includes(location.hash)?'login':'signup');")
    // 입력 중에는 돌아갈 수 있지만 가입 처리 중이나 복구 코드를 저장하기 전에는 창을 닫지 않는다.
    // 묶음 공개와 비공개 버전에는 직접 쓴 글을 전송할 입력창을 넣지 않는다.
    // 검수자는 현재 사이트가 제공한 판독기만 열 수 있다. 기존 회원 스크립트 검증은 유지한다.
    .replace("default-src 'none';","default-src 'none'; worker-src 'self';")
    .replace('</script>',()=>'\n'+read('member-account.js')+'\n'+read('member-panels.js')+'\n'+
      read('member-tools.js')+'\n'+read('review-reader.js')+'\n'+read('reviewer.js')+'\n'+
      (visibility==='individual'?read('written-review.js'):'')+'\n'+read('member-social.js')+'\n</script>')
    // 영수증 편집과 동의 코드는 그대로 두고, 사진을 고르기 전의 소개 부분만 교체한다.
    .replace(/<h2>가상 영수증 접수<\/h2>[\s\S]*?(<label id="pick"[^>]*>[\s\S]*?id="file"[\s\S]*?<\/label>)/,
      (_,picker)=>read('member-start.html').replace('<!--PHOTO_CHOICE-->',()=>picker)+read('member-recent.html'))
    .replace(/<(em|h1|p|span|small) data-trial>[^<]*<\/\1>/g,'')
    .replace("connect-src 'self'",'connect-src '+base)
    .replace("api:makeClient(true)","api:makeClient(true,"+JSON.stringify(url)+")")
    .replace(/https:\/\/czvwbhureqzcdbobtmfz\.supabase\.co\/functions\/v1\/ht-care\?forceFunctionRegion=ap-northeast-2/g,url)
    // 생년월일과 가족의 연락처는 묻지 않는다. 미성년자는 법정대리인 동의를 받았는지 직접 표시한다.
    .replace('<!--AGE_NOTICE-->',[
      '<div class="fieldTitle"><label for="ageBand">연령대</label><small>만 14세부터 가입 가능</small></div>',
      '<select id="ageBand" aria-describedby="ageHelp" required>',
      '<option value="">만 나이 선택</option><option value="under14">만 14세 미만</option>',
      '<option value="teen">만 14~18세</option><option value="adult">만 19세 이상</option></select>',
      '<small id="ageHelp" aria-live="polite"></small>',
      '<div id="guardianRow" hidden><label class="agree"><input type="checkbox" id="guardianDeclared">',
      '부모님 등 법정대리인과 이용약관을 읽고 회원가입에 동의를 받았어요.</label></div>'
    ].join(''))
    // 필수 동의 바로 아래에 목적, 저장 항목, 삭제 시점을 함께 표시한다.
    .replace(/<!--JOIN_STORAGE-->[\s\S]*?<!--END_STORAGE-->/,[
      '<dl id="joinStorage"><dt>목적</dt><dd>가입 조건 확인, 로그인, 계정 복구</dd>',
      '<dt>항목</dt><dd>아이디·비밀번호·복구 코드의 확인값, 가입·동의 기록, 연령대와 법정대리인 동의 여부</dd>',
      '<dt>보관</dt><dd>회원 탈퇴 시까지</dd></dl>'
    ].join(''))
    .replace('비공개 개발판 · 이 PC 전용','회원 서비스')
    .replace('‘내 접수 내역’과 ‘시험 계정 삭제’에서 지울 수 있어요.','')
    .replace('가상 자료만 사용하고 다른 사람의 정보를 입력하지 않는 시험 이용 조건에 동의합니다.','이용약관에 동의하며 본인 자료만 제출합니다 (필수)')
    .replace('직접 만든 가상 영수증 선택','영수증 사진 선택')
    .replace('목포의 피부과 목록으로 연습해요. 약제비는 처방한 병원을 선택하세요. 모든 금액은 가상 자료예요.','약제비는 처방한 병원을 선택하세요.')
    .replace('이 화면에서만 확인하는 시험 자료예요. 실제 홈페이지에는 게시되지 않아요.',visibility==='individual'?'공개에 동의한 회원의 승인 후기입니다.':policy.notice)
    // 제안 문구와 화면에 표시되는 공개 범위, 서버로 보내는 동의가 서로 다르면 안 된다.
    .replace('검수에 동의한 뒤 승인되면 병원명, 결제 월, 비용 내역과 후기 문장이 이 PC의 다른 회원에게 표시돼요.',policy.notice)
    // 세부 안내를 열지 않아도 전송 직전에 누가 사진을 볼 수 있는지 확인하게 한다.
    .replace('<!--PHOTO_AUDIENCE-->','<p class="photoAudience">검수를 요청하지 않으면 본인만 볼 수 있어요. 요청하면 검수자도 사진을 봐요.</p><small>만 14~18세는 접수·공개 전에 법정대리인과 확인하세요.</small>')
    // 사진과 건강정보를 별도로 동의받고, 지우는 시점과 거부 시 영향은 접수 전에 바로 보여 준다.
    .replace('영수증 사진의 비공개 저장에 동의합니다.','사진 비공개 저장 동의')
    .replace('확인을 위해 가린 사진을 ','가린 사진만 ')
    .replace('건강정보 이용에 동의합니다.','건강정보 이용 동의')
    .replace('진료·조제 여부와 날짜, 비용을 자동 판독과 검수에 사용합니다.','진료·조제 여부와 날짜·비용을 자동 판독하고 검수해요.')
    .replace('두 동의 중 하나라도 거부하면','가린 사진으로도 진료 사실을 짐작할 수 있습니다. 두 동의 중 하나라도 거부하면')
    .replace('승인된 후기 문장을 해당 병원과 함께 이 PC의 회원들에게 표시하는 데 동의합니다.',policy.text)
    .replace('관리자가 확인·수정한 병원, 결제 월, 항목별 금액과 총액을 이 PC의 회원에게 표시하고 비용 비교에 사용하는 데 동의합니다.',policy.costs)
    .replace('priceConsent:true,clinic:',"priceConsent:true,visibility:'"+visibility+"',clinic:")
    // 처리 목적과 거부 방법, 개인 내역을 유지한 채 표시만 철회하는 방법을 선택 전에 보여 준다.
    .replace('내역을 삭제하거나 탈퇴하면 표시와 집계에서 빠집니다.',visibility==='private'
      ?'내역을 삭제하거나 탈퇴하면 관련 자료도 삭제됩니다.'
      :'공개 철회·삭제·탈퇴·게시 중단 시 표시가 끝납니다. 내 접수 내역에서 공개를 철회할 수 있습니다.')
    .replace('표시 승인','검수 승인')
    .replace('후기 검수 동의 (선택)',visibility==='private'?'후기 검수 동의 (선택)':'후기 공개 동의 (선택)')
    .replace('비용 검수 동의 (선택)',visibility==='private'?'비용 검수 동의 (선택)':'비용 공개 동의 (선택)')
    .replace('후기와 병원별 비용에 반영했어요.','검수를 마쳤어요. 동의한 범위에 따라 처리했어요.')
    .replace('검사용 화면을 준비하고 있어요.','회원 화면을 준비하고 있어요.')
    .replace('표시된 금액과 후기는 모두 가상 자료예요. 실제 병원 가격이나 탈모 진료 여부를 나타내지 않아요.','검수된 실결제 사례예요. 현재 가격과 진료 여부는 해당 병원에 확인하세요.')
    .replace('PC가 꺼져 있으면 다음 실행 때 정리해요.','')
    .replace('가상 계정과 승인 내역은 PC를 꺼도 남아요.','')
    .replaceAll('이 PC의 다른 회원','다른 회원').replaceAll('이 PC의 회원','다른 회원')
    .replaceAll('이 PC에','서버에').replaceAll('>이 PC</span>','>서버</span>')
    .replaceAll('시험용 비밀번호','비밀번호').replaceAll('시험 계정','계정').replaceAll('가상 영수증','영수증')
    .replaceAll('검수한 가상 후기','검수한 후기').replaceAll('가상 후기가','후기가');
  if(visibility==='private'){
    html=html
      .replaceAll('후기와 비용 표시 동의를','후기와 비용 검수 동의를')
      .replace('내역 삭제·탈퇴 시 후기와 비용을 함께 내려요.','내역 삭제·탈퇴 시 후기와 비용도 삭제해요.')
      .replace('내역을 지우면 후기와 병원별 금액 집계에서도 빠져요.','내역을 지우면 검수 결과도 삭제돼요.')
      .replace('사진과 후기가 지워지고 병원별 비용 집계에서도 빠져요.','사진과 후기, 비용 내역도 삭제돼요.')
      .replace('검수를 요청했어요. 승인 전까지 후기는 비공개예요.','검수를 요청했어요. 승인 후에도 다른 회원에게 공개되지 않아요.')
      .replace('승인된 후기와 병원별 비용을 확인했어요.','병원 목록을 확인했어요.')
      .replaceAll('표시와 집계에서 빠집니다.','관련 자료도 삭제됩니다.');
  }
  // 사진을 가리는 방법을 보여 주는 그림은 남기되, 실습용 사진을 생성하는 코드는 허용하지 않는다.
  if(/id="(?:sample|pharmacy)"|function (?:sample|careText)\(|preview\(sample\(/.test(html))
    throw Error('회원 화면에 연습용 영수증 생성 도구가 남아 있어요.');
  // 공통 양식이 바뀌어 닫기나 탭 버튼이 빠진 상태로 전달되지 않도록 검사한다.
  for(const id of ['closeAccount','login','signup','reset','recentReceipts','file','pick','toUpload','toHistory','toCompare']){
    if(html.split('id="'+id+'"').length!==2)throw Error('회원창 버튼 확인 필요');
  }
  if(!html.includes("visibility:'"+visibility+"',clinic:")||!html.includes(policy.text)||!html.includes(policy.costs))
    throw Error('후기 동의 화면 확인 필요');
  if(!html.includes('id="joinStorage"')||!html.includes('검수를 요청하지 않으면 본인만 볼 수 있어요.')||!html.includes('id="ageBand"')||!html.includes('id="guardianDeclared"')||!html.includes('connect-src '+base)||html.includes('czvwbhureqzcdbobtmfz')||
    /<[^>]+ data-trial[ >]/.test(html))throw Error('회원 화면 연결 확인 필요');
  // 최종 화면의 스크립트 한 개만 실행하도록 브라우저에 전달한다. 줄바꿈 차이도 먼저 맞춘다.
  html=html.replaceAll('\r\n','\n');
  const scripts=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  if(scripts.length!==1||!html.includes("script-src 'unsafe-inline'"))throw Error('회원 화면 스크립트 확인 필요');
  const hash=require('node:crypto').createHash('sha256').update(scripts[0][1]).digest('base64');
  return html.replace("script-src 'unsafe-inline'","script-src 'sha256-"+hash+"'");
}

// 문서 내용과 동의 항목이 일치하는지 먼저 확인한다. 이것만으로 공개를 허용하지 않는다.
function reviewForm(settings,notices=documents(settings)){
  const missing=[];
  const contact=contactOK(settings);
  if(!contact)missing.push('공개 운영자·개인정보 담당자와 문의처');
  if(settings.age!==14)missing.push('가입 연령 기준과 확인 방식');
  try{require('./hosted-member.mjs').projectURL(settings.project)}catch{missing.push('시험 서버와 분리된 서울 운영 프로젝트');}
  // 설정만 바꿔도 홈페이지에 초안이 남아 있으면 접수는 계속 닫는다.
  const day=settings.effectiveDate;
  // 날짜와 이름만 같은 옛 문서나 동의 범위가 다른 안내문은 두 문서 전체를 비교해서 걸러낸다.
  const expected=documents(settings);
  if(!contact||!validDay(day)||!Array.isArray(notices)||notices.length!==2||expected.some((html,i)=>notices[i]!==html)||notices.some(html=>
    !html.includes('data-notice="member-2"')||!html.includes(day)||
    [settings.operator,settings.privacyOfficer,settings.contact].some(value=>!html.includes(escapeText(value)))||
    /검토안|시행일 미정|확정 전|초안|가상 자료로만|실제 회원가입과 후기 접수는 닫혀/.test(html))){
    missing.push('두 안내문에 동일한 시행일·담당자·문의처와 회원용 고지 버전 표시');
  }
  for(const [key,label] of Object.entries({
    policy:'시행일·사업자·위탁·국외 처리·보관 기준을 반영한 최종 약관과 처리방침',
    intake:'의료광고·민감정보 처리 및 공개 범위 검토',infrastructure:'서버 비밀값·접속지 검증·관리자 본인 확인',
    recovery:'독립된 기록 보관 및 실제 복원·재삭제 검증',operations:'상태 감시·경보 수신과 긴급 중단 검증',
    field:'적법하게 확보한 비식별 실물 자료 판독과 수동 검수 검증'
  })){
    const policyOK=key!=='policy'||[settings.processingPartners,settings.transfers,settings.backupPolicy].every(v=>complete(v));
    const scopeOK=key!=='intake'||['grouped','individual','private'].includes(settings.visibility);
    if(!policyOK||!scopeOK||settings.verified?.[key]!==true)missing.push(label);
  }
  return missing;
}
// 한국의 자정에 시행일이 바뀐다. PC나 작업 서버가 다른 나라 시간대를 써도 같은 결과를 얻는다.
function seoulDay(now=new Date()){
  return new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(now);
}
function readiness(settings,notices=documents(settings)){
  const missing=reviewForm(settings,notices);
  if(validDay(settings.effectiveDate)&&settings.effectiveDate>seoulDay())
    missing.push('한국 시간으로 약관과 처리방침의 시행일 도래');
  // 문서에 예시를 그대로 복사하고 확인란만 선택한 경우도 차단한다.
  const fields=['operator','privacyOfficer','processingPartners','transfers','backupPolicy'];
  const sample=/(?:^|[\s[(])(?:가상|모의|예시|샘플|연습용|시험용|테스트|임시값|미입력|입력 필요|작성 예정|작성 중|검토 전|추후 확정|sample\b|test\b|mock\b|demo\b|example\b|dummy\b|placeholder\b)/i;
  const address=String(settings.contact||'').split('@')[1]||'';
  if(['exercise','mock','demo'].some(name=>Object.hasOwn(settings,name))||
      fields.some(key=>sample.test(settings[key]))||
      /(?:^|\.)(?:invalid|example|test|localhost|example\.(?:com|net|org))\.?$/i.test(address)||
      /^([a-z0-9])\1{19}$/i.test(settings.project))
    missing.push('예시 문구·시험용 주소를 실제 확인한 운영 정보로 교체');
  return missing;
}

// 같은 조립 결과로 사본을 만들고 나중에 다시 대조한다. 저장한 폴더의 승인 표시를 믿지 않는다.
function assemble(settings,exercise=false){
  const notices=documents(settings);
  const missing=exercise?reviewForm(settings,notices):readiness(settings,notices);
  const visibility=settings.visibility??'private';
  const files=new Map();
  const write=(file,body)=>{
    if(files.has(file))throw Error('준비본에 같은 이름이 두 번 들어갔어요.');
    files.set(file,body);
  };
  // 실제 게시 허가는 이 검사와 별도다. 미리보기와 공개용 파일을 동시에 생성하지 않는다.
  const pages=sitePages(missing.length?'closed':'member',visibility);
  // 담당자와 약관 값은 비공개 검토본에서 먼저 대조한다. 승인 전 공개 페이지에는 넣지 않는다.
  for(const [index,name] of ['terms.html','privacy.html'].entries()){
    write('private/notices/'+name,notices[index]);
    if(!missing.length)pages.get(name).body=notices[index];
  }
  for(const [name,page] of pages)write('public/'+name,page.body);
  if(!missing.length){
    // 병원 영수증 글자 읽기 도구는 회원 화면이 열릴 때만 함께 준비한다.
    const {ocrName,buildOcr}=require('./ocr-bundle.cjs');
    write('public/'+ocrName,buildOcr());
    let account=memberPage(settings.project,settings.age,visibility);
    // 검사 전용 HTML은 따로 열어도 실제 통신을 할 수 없게 한다.
    if(exercise){
      account=account.replace('connect-src https://'+settings.project+'.supabase.co',"connect-src 'none'");
      if(!account.includes("connect-src 'none'"))throw Error('연습용 회원 화면 통신 차단 확인 필요');
    }
    write('public/account.html',account);
  }
  write('private/initialize.sql',schema(visibility));
  // 설치 전에 준비 상태만 조회할 때 쓰는 파일은 설치 SQL과 따로 둔다.
  write('private/precheck-readonly.sql',read('precheck-readonly.sql'));
  const root='private/supabase/functions/ht-member/';
  for(const name of ['hosted-member.mjs','care-portal.mjs','care-handler.mjs','care-ocr.mjs','care-samples.mjs','social-provider.mjs'])write(root+name,read(name));
  // 주소 형식과 시험 서버 여부를 검사한다. 잘못된 프로젝트 값을 실행 코드에 넣지 않는다.
  let target='__UNCONFIGURED__';
  if(!exercise){
    try{require('./hosted-member.mjs').projectURL(settings.project);target=settings.project}catch{}
  }
  write(root+'index.ts',read('hosted-index.ts').replace('__HT_PROJECT__',target));
  write('private/supabase/config.toml','# 회원 요청은 함수 내부에서 별도 세션으로 검증합니다.\n[functions.ht-member]\nverify_jwt = false\n');
  write('status.json',JSON.stringify({deployed:false,memberPageIncluded:!missing.length,missing,
    ...(exercise?{exercise:true}:{})},null,2));
  return {files,missing};
}
// 가상 완성본은 검사 중에만 사용한다. 임의의 프로젝트나 실제 연락처를 넣을 수 없다.
function reviewFiles(){
  return assemble({
    operator:'가상 운영자',privacyOfficer:'가상 담당자',contact:'preview@example.invalid',
    effectiveDate:'2026-12-26',age:14,visibility:'individual',backupPolicy:'모의 파기 안내',
    transfers:'모의 이전 안내',processingPartners:'가상 업체 안내',project:'a'.repeat(20),
    verified:{policy:true,intake:true,infrastructure:true,recovery:true,operations:true,field:true}
  },true);
}
// 실제 파일을 쓰는 두 경로는 현재 설정을 직접 읽는다. 호출자가 넘긴 승인 값은 받지 않는다.
function releaseFiles(){
  return assemble(releaseSettings());
}
function prepare(){
  const {files,missing}=releaseFiles();
  const parent=path.join(__dirname,'..','..','work');
  fs.mkdirSync(parent,{recursive:true});
  if(fs.lstatSync(parent).isSymbolicLink())throw Error('준비본 폴더 위치를 확인하세요.');
  const folder=fs.mkdtempSync(path.join(parent,'ht-preflight-'));
  for(const [file,body] of files){
    const dest=path.join(folder,file);
    fs.mkdirSync(path.dirname(dest),{recursive:true});
    fs.writeFileSync(dest,body,{flag:'wx',mode:0o600});
  }
  console.log('로컬 준비본',folder);
  console.log(missing.length?'실제 회원 접수 보류':'운영자 검토 대기',missing);
  return {folder,missing};
}
module.exports={schema,memberPage,readiness,prepare,releaseSettings,releaseFiles,reviewForm,reviewFiles,seoulDay};
if(require.main===module)prepare();
