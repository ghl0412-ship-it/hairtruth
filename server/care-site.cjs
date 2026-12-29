'use strict';
const fs=require('node:fs'),path=require('node:path');
// 홈페이지에는 확인한 화면과 정적 파일만 담는다. DB, 키, 서버 원본, 테스트 파일은 들어가지 않는다.
const files=['index.html','guide.html','hospitals.html','price.html','qa.html','ranking.html','reviews.html',
  'privacy.html','terms.html','shared.js','price-data-status.js','analytics-events.js','site.css','CNAME','robots.txt','sitemap.xml'];
const types={html:'text/html',js:'text/javascript',css:'text/css',xml:'application/xml'};

// 처음 온 사람은 접수와 조회를 구분해 선택한다. 긴 안내만 접고, 개인정보를 가리라는 말은 항상 보여 준다.
function reviewStart(visibility){
  const individual=visibility==='individual',hidden=visibility==='private';
  const view=hidden?'':'<a href="/account.html#reviews">'+(individual?'승인된 후기 보기':'병원별 통계 보기')+'</a>';
  const scope=individual?'검수를 요청하기 전에는 내 영수증이 나에게만 보여요.':hidden?'자료는 작성자와 지정 검수자만 확인합니다.':
    '같은 병원에서 작성자 3명 이상인 항목만 통계로 보여요.';
  // 접수 전 본인만 보는 단계와 검수 요청 뒤 검수자가 보는 단계를 나눈다.
  const steps=individual?[
    '사진을 비공개로 접수하세요. 문장을 선택하거나 후기를 직접 쓸 수 있어요(최대 300자).',
    '후기와 비용 공개에 각각 동의하고 검수자가 승인하면 첫 사례부터 병원명, 결제 월, 결제 구분, 금액과 제출한 후기가 회원에게 보여요. 사진과 아이디는 공개하지 않아요.',
    '내 접수 내역을 삭제하면 후기와 금액이 함께 내려가요. 내 기록만 남기려면 공개를 철회하세요.'
  ]:[
    '사진을 비공개로 접수하고 후기 문장을 고르세요.',
    hidden?'검수를 요청하면 지정 검수자가 사진과 문장을 확인해요.':'검수 후 항목별 평균과 공통 문장만 표시해요. 작성자는 회원 계정으로 구분해요.',
    hidden?'내 접수 내역에서 결과를 확인하거나 삭제할 수 있어요.':'접수 내역을 삭제하면 통계에서도 빠져요.'
  ];
  return [
    '<h1>영수증 후기</h1>',
    '<p class="lead">이름·연락처·환자번호·카드번호·바코드는 가려 주세요.</p>',
    '<div class="actions receipt-links"><a class="primary" href="/account.html#receipt">영수증 접수</a>',
    '<a href="/account.html#records">내 접수 내역</a>'+view+'</div>',
    '<p class="review-scope">'+scope+'</p>',
    '<details class="review-guide"><summary>'+(individual?'접수부터 공개까지':hidden?'접수부터 검수까지':'접수부터 통계 반영까지')+'</summary>',
    '<ol class="review-steps">'+steps.map(line=>'<li>'+line+'</li>').join('')+'</ol>',
    '<p>영수증은 결제를 확인하는 자료예요. 치료 효과나 후기 내용까지 보증하지 않아요.</p></details>'
  ].join('\n');
}

// 승인된 서비스에서도 회원의 후기나 금액은 로그인 뒤 서버에서만 읽는다.
// 공개 화면에는 고정 건수 대신 접수 방법과 회원 화면으로 가는 길만 넣는다.
function memberCopy(name,body,visibility){
  // 계산기의 기존 준비 중 안내는 공개 자료와 검수한 사례의 차이로 바꾼다.
  if(name==='price-data-status.js')return [
    '// 회원별 가격 자료를 가져오지 않고 두 정보의 출처만 안내한다.',
    'document.querySelectorAll("[data-prices]").forEach(box=>{',
    '  box.textContent="심평원 조회는 병원이 신고한 비급여 가격입니다. 회원 화면의 금액은 검수자가 영수증으로 확인한 개별 결제 사례입니다. 현재 비용은 병원에 문의하세요.";',
    '});',''
  ].join('\n');
  // 예전 버튼이 호출되어도 접수 중단이나 임의의 후기 건수를 표시하지 않는다.
  // 회원 메뉴가 있는 화면에만 공개 홈의 글꼴과 간격을 적용한다.
  if(name==='site.css')return body+'\n'+fs.readFileSync(path.join(__dirname,'member-site.css'),'utf8');
  if(name==='shared.js')return body
    .replace('회원가입과 후기 접수는 준비 중입니다.','상단의 회원 서비스 링크에서 이용하세요.')
    .replace(' · 인증 후기 0건',' · 후기는 회원 화면에서 확인하세요.');
  if(!name.endsWith('.html')||name==='privacy.html'||name==='terms.html')return body;
  // 베타 설문과 접수 경로를 혼동하지 않도록 외부 설문을 빼고 기존 메뉴 자리를 이용한다.
  body=body.replace(/<a class="out (mobile-only)?" href="https:\/\/docs\.google\.com\/forms\/[^"]+"[^>]*>베타 설문<span[^>]*>[^<]*<\/span>\s*<\/a>/g,
    (_,mobile)=>'<a'+(mobile?' class="mobile-only"':'')+' href="/account.html">회원 서비스</a>')
    .replaceAll('오픈채팅과 설문에','오픈채팅에')
    .replaceAll('(초안)','')
    // 결제 사례를 순위로 오해하지 않게 메뉴와 도착 화면의 이름을 맞춘다.
    .replace('>랭킹</a>','>비용 안내</a>')
    .replaceAll('>병원 순위<','>병원별 비용 안내<')
    // 로그인과 가입은 메뉴를 열지 않고도 보인다. 상담 준비는 홈의 기존 버튼과 각 페이지에서 이용한다.
    .replace(/<a class="mobile-only" href="\/account.html">회원 서비스<\/a>/,'')
    .replace('</nav>','</nav><div class="accountActions"><a id="homeLogin" href="/account.html#sign-in">로그인</a>'+
      '<a id="homeSignup" href="/account.html">회원가입</a></div>');
  if(name==='index.html'){
    // 원래 홈의 영수증 모양을 유지한다. 실제 결제 사례와 혼동하지 않도록 금액은 빈칸으로 둔다.
    // 영수증 사진 아래에 있던 접수 버튼을 병원 찾기 옆에 둔다. 상담 준비는 상단 메뉴에서 계속 이용한다.
    // 다른 사람의 글을 읽으려는 회원에게는 사진 접수 없이 비교로 바로 가는 길을 둔다.
    const shortcut=visibility==='private'?'':'<a class="compare-reviews" href="/account.html#reviews">'+
      (visibility==='individual'?'병원별 후기 비교':'병원별 통계 보기')+' →</a>';
    body=body.replace(/(<a class="primary" href="hospitals\.html">병원 찾기 →<\/a>)\s*<button class="check" data-check>상담 준비하기<\/button>\s*<\/div>/,
      '$1\n<a class="receipt-start" href="/account.html#receipt">영수증 접수</a></div>\n'+shortcut)
      .replace('진료비를 비교하는','영수증으로 보는')
      .replace(/전국 17개 시도 \d+곳의 진료 안내를 확인하고<br> 병원에서 안내받은 비용을 직접 비교해 보세요\./,
        visibility==='private'?'내가 낸 진료비를 기록해 보세요.':'병원별 진료비를 비교해 보세요.')
      .replace('양식 예시','예시 화면')
      .replace('>병원명</span>','>방문한 병원</span>')
      .replace('<span>실제 낸 금액</span>','<span>실제 낸 금액</span><span class="rc-stamp">영수증<br>확인</span>')
      .replace('현재 인증 후기 0건 · 실결제액 공개 전<br>영수증 사진은 아직 받지 않습니다.',
        '사진은 공개하지 않아요.<br>동의하고 승인된 비용과 후기는 회원만 볼 수 있어요.')
      .replace('>후기 접수 안내</a>','>내 접수 내역과 이용 안내</a>')
      .replace('인증 후기 집계 현황','병원별 비용을 읽는 방법');
  }else if(name==='reviews.html'){
    // 공개 전 안내만 회원용으로 바꾼다. 아래의 견적 비교와 블로그, 공통 메뉴는 그대로 둔다.
    body=body.replaceAll('실제 영수증 접수는 준비 중입니다. 개인정보를 보내지 않고 병원 선택 경험 설문에 참여하는 방법과 후기 검수 기준을 확인하세요.',
      '영수증을 비공개로 접수하고 검수 결과를 확인하세요.')
      .replace(/<div class="row">\s*<div>\s*<h2>병원 선택 경험 설문<\/h2>[\s\S]*?<\/a>\s*<\/div>/,'')
      .replace(/<h1>영수증 인증 후기<\/h1>[\s\S]*?<h2>후기는 어떻게 확인하나요\?<\/h2>\s*<ul>[\s\S]*?<\/ul>/,
        ()=>reviewStart(visibility));
  }else if(name==='ranking.html'){
    // 실결제 사례는 진료 내용과 시기가 달라 순위로 환산하지 않는다.
    body=body.replaceAll('현재 인증 후기가 없어 병원 순위를 제공하지 않습니다.','개별 결제 사례를 해석하는 방법을 안내합니다.')
      .replace('검증된 후기가 없어 아직 순위를 매기지 않습니다.',
        '진료 내용과 결제 시기가 달라 후기 건수나 금액으로 병원 순위를 매기지 않습니다.')
      .replace(/<div class="choices" data-rank>[\s\S]*?<p class="note" id="count"[^>]*>[^<]*<\/p>/,
        '<p class="note">항목과 결제 월을 먼저 확인하세요. 한 사람의 결제액은 병원의 현재 가격과 다를 수 있어요.</p>\n'+
        '<div class="actions"><a class="primary" href="/account.html#reviews">병원별 비용 보기</a></div>');
  }else if(name==='hospitals.html'){
    body=body.replace('검토를 마친 영수증 후기가 쌓이면 집계 기준과 함께 공개할 예정입니다.','진료 내용과 시기가 다른 영수증의 금액으로 순위를 매기지 않아요.')
      .replace('집계 현황','비용을 읽는 방법');
  }else if(name==='price.html'){
    body=body.replace('병원 선택 경험 설문과 후기 참여 안내','영수증 후기 접수 안내')
      .replace('헤어트루스 가격 데이터 현황','신고 가격과 결제 사례의 차이')
      // 타 사이트의 신고 가격과 회원이 결제한 금액을 구별해서 선택할 수 있게 한다.
      .replace('>비급여 가격 조회</a>','>비급여 가격 조회</a><a href="/account.html#reviews">검수한 비용 보기</a>');
  }else if(name==='qa.html'){
    body=body.replace('아직 접수하지 않습니다. <a href="reviews.html">후기 접수 현황</a>을 확인하세요.',
      '본인 영수증의 개인정보를 가린 뒤 <a href="/account.html#receipt">회원 화면</a>에서 접수하세요. 오픈채팅으로는 보내지 마세요.');
  }
  // 원본 문구나 구조가 바뀌면 혼동할 안내를 그대로 내보내지 않고 조립을 멈춘다.
  if(/docs\.google\.com\/forms|인증 후기가 없어|검증된 후기가 없어|0건|후기는 아직|아직 접수|아직 받지|접수는 준비|data-rank|양식 예시|집계 현황/.test(body))
    throw Error(name+' 회원 안내 확인 필요');
  return body;
}

// 공개 홈페이지에도 실제 회원 화면과 같은 공개 기준을 알린다. 결정 전 준비본은 회원 링크가 닫혀 있다.
function disclosure(body,visibility){
  // 후기 페이지는 reviewStart에서 이미 공개 범위에 맞게 만들었다.
  if(visibility==='individual')return body;
  const hidden=visibility==='private';
  const policy=hidden?'자료는 작성자와 지정 검수자만 확인합니다.':'같은 병원에서 작성자 3명 이상인 항목별 평균과 공통 문장만 회원에게 표시합니다. 작성자는 회원 계정으로 구분합니다.';
  body=body.replace('동의하고 승인된 비용과 후기는 회원만 볼 수 있어요.',policy)
    .replace('회원 화면의 금액은 검수자가 영수증으로 확인한 개별 결제 사례입니다.',policy);
  // 비공개는 내 결과만, 통계 방식은 개인 후기가 아닌 병원별 집계만 안내한다.
  if(hidden)body=body
    .replaceAll('/account.html#reviews','/account.html#records')
    .replaceAll('승인된 비용 비교','내 검수 결과').replaceAll('검수한 비용 보기','내 검수 결과')
    .replaceAll('병원별 비용 보기','내 검수 결과')
    .replace('항목과 결제 월을 먼저 확인하세요. 한 사람의 결제액은 병원의 현재 가격과 다를 수 있어요.','검수 결과는 내 접수 내역에서 확인하세요. 다른 회원에게는 공개하지 않아요.');
  else body=body
    .replaceAll('승인된 비용 비교','병원별 통계').replaceAll('검수한 비용 보기','병원별 통계 보기')
    .replaceAll('병원별 비용 보기','병원별 통계 보기')
    .replace('항목과 결제 월을 먼저 확인하세요. 한 사람의 결제액은 병원의 현재 가격과 다를 수 있어요.',policy);
  return body;
}
function sitePages(mode='closed',visibility='individual'){
  if(!['closed','local','member'].includes(mode))throw Error('홈페이지 연결 방식 확인 필요');
  if(!['individual','grouped','private'].includes(visibility))throw Error('표시 범위 확인 필요');
  const pages=new Map();
  for(const name of files){
    let body=fs.readFileSync(path.join(__dirname,'..',name),'utf8');
    const type=(types[name.split('.').pop()]||'text/plain')+'; charset=utf-8';
    if(mode!=='closed'&&name.endsWith('.html')&&!['privacy.html','terms.html'].includes(name)){
      const url=mode==='local'?'/account':'/account.html';
      const text=mode==='local'?'가상 자료 전용 · 회원가입과 영수증 검수 열기':'회원가입 · 영수증 접수 · 승인된 비용 비교';
      const hook=/<div class="notice-bar">[^<]*<\/div>\s*<a data-member-link hidden>회원 서비스<\/a>/;
      if(!hook.test(body))throw Error(name+' 회원 연결 위치 확인 필요');
      body=body.replace(hook,'<div class="notice-bar"><a style="color:inherit;text-decoration:underline" data-member-link href="'+url+'">'+text+'</a></div>');
    }
    if(mode==='member')body=disclosure(memberCopy(name,body,visibility),visibility);
    pages.set(name,{type,body});
  }
  return pages;
}
module.exports={sitePages};
