import {clinics,source,updated} from './clinic-data.mjs'
// 공통 메뉴와 본문을 정적 HTML로 만든다. 배포 서버는 별도 빌드 없이 HTML을 제공한다.
import {readFileSync,writeFileSync} from 'node:fs'
import {nationwide,nationalNames,nationalCount} from './national-map.mjs'
import {selfButton,selfStyle,selfMarkup,selfScript} from './self-check.mjs'
import {fileURLToPath} from 'node:url'
const root = fileURLToPath(new URL('../', import.meta.url))
// 기존 배포 파일 수를 유지하고, 다시 만들 때는 이전에 붙인 부분만 교체합니다.
function includeParts(file,parts){
  const marker='/* 자동 생성 시작 · 아래 내용은 scripts 폴더에서 수정하세요. */'
  const base=readFileSync(root+file,'utf8').split(marker)[0].trimEnd()
  writeFileSync(root+file,[base,marker,...parts.map(part=>part.trim()),''].join('\n').replaceAll('\r\n','\n'))
}
includeParts('shared.js',[selfScript,readFileSync(root+'scripts/map-browser.js','utf8')])
includeParts('site.css',[selfStyle,readFileSync(root+'scripts/map.css','utf8')])
const survey='https://docs.google.com/forms/d/e/1FAIpQLSfzLDILyNgFxTaTLzO3Gt4l86FhPUPzcrwuTO4UfRlKgAgMlQ/viewform'
const hira='https://www.hira.or.kr/npay/index.do'
const stats='https://opendata.hira.or.kr/op/opc/selectNonReimburseInfo.do'
const drugs='https://nedrug.mfds.go.kr/index'
const map='https://www.google.com/maps/search/탈모+피부과'
const blog='https://blog.naver.com/hair_truth'
const chat='https://open.kakao.com/o/gSX50zki'
const ext=(url,label,style='')=>`<a class="out ${style}" href="${url}" target="_blank" rel="noopener noreferrer">${label}<span class="sr"> (새 창)</span></a>`
const pageMeta={
  "index": [
    "탈모 진료비 비교와 상담 준비 | 헤어트루스",
    "전국 탈모 병원을 지도에서 찾고 두 곳에서 안내받은 진료비를 비교하세요. 목포시 피부과 연락처와 첫 방문 상담 질문도 확인할 수 있습니다."
  ],
  "guide": [
    "탈모 치료별 비용과 상담 질문 | 헤어트루스",
    "약값과 진찰료, 모발이식 견적 단위, 검사비 등 탈모 진료 전 확인할 질문을 치료별로 찾아보세요."
  ],
  "hospitals": [
    "전국 탈모 병원 지도와 견적 비교 | 헤어트루스",
    "지역과 진료 분야로 탈모 병원을 찾고 병원별 연락처와 공식 진료 안내를 확인하세요. 목포시 보건소의 피부과 목록도 별도로 볼 수 있습니다."
  ],
  "price": [
    "탈모 진료비 비교 계산기 | 헤어트루스",
    "병원 두 곳에서 안내받은 진찰료, 검사비, 약값, 시술비를 입력해 합계와 차액을 확인하세요. 입력값은 화면에서만 계산합니다."
  ],
  "qa": [
    "탈모 상담과 진료비에 대한 자주 묻는 질문 | 헤어트루스",
    "병원 견적을 비교하는 방법, 비급여 가격 확인 방법과 진료 전 준비 사항을 정리했습니다."
  ],
  "reviews": [
    "탈모 진료비 후기 접수 안내 | 헤어트루스",
    "실제 영수증 접수는 준비 중입니다. 개인정보를 보내지 않고 병원 선택 경험 설문에 참여하는 방법과 후기 검수 기준을 확인하세요."
  ],
  "ranking": [
    "랭킹 | 헤어트루스",
    "현재 인증 후기가 없어 병원 순위를 제공하지 않습니다. 목포시 피부과 목록과 진료비 비교 메뉴를 이용해 보세요."
  ]
}
const nav={hospitals:'병원 찾기',ranking:'랭킹',price:'진료비 비교',guide:'치료 가이드',reviews:'후기',qa:'Q&A'}
const check='<button class="check" data-check>상담 준비하기</button>'
const brand='<a class="logo" href="index.html" aria-label="헤어트루스 홈">헤어<span>트루스</span></a>'
const privacy='오픈채팅과 설문에 영수증 사진이나 진료기록을 올리지 마세요.'
const head=(title,lead)=>`<h1>${title}</h1><p class="lead">${lead}</p>`
const row=(title,desc,action)=>`<div class="row"><div><h2>${title}</h2><p>${desc}</p></div>${action}</div>`
const list=items=>`<ul>${items.map(item=>`<li>${item}</li>`).join('')}</ul>`
const hospitalLink=ext(map,'구글 지도에서 주변 검색')
const priceLink=ext(hira,'심평원에서 진료비 조회','primary')
// 주소 끝의 괄호에서 동 이름만 골라 빠른 검색 버튼을 만든다. 가격·진료 여부는 추정하지 않는다.
const locality=address=>address.match(/\(([^,)]+)/)?.[1].trim()||''
const areas=[...new Set(clinics.map(c=>locality(c[1])).filter(Boolean))]
const clinicRow=([name,address,phone])=>{
  const id=phone.replaceAll('-','')
  const link='https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(name+' '+address)
  return `<article class="row" data-clinic="${id}" data-dong="${locality(address)}" itemscope itemtype="https://schema.org/MedicalClinic">
<div class="clinic-info"><h2 itemprop="name">${name}</h2><p itemprop="address">${address}</p>
<div class="contacts"><a itemprop="telephone" href="tel:${phone}" aria-label="${name}에 전화 ${phone}">${phone}</a>${ext(link,'지도 보기')}</div></div>
<div class="clinic-actions"><button data-select aria-pressed="false" aria-label="${name} 비교 선택">비교 선택</button>
<button data-save aria-pressed="false" aria-label="${name} 찜하기">♡ 찜하기</button></div>
<details class="clinic-detail"><summary aria-label="${name} 상세 정보와 전화 문의">상세 정보 · 전화로 확인할 내용</summary>
<div class="clinic-profile"><div><h3>방문 전 확인</h3><p>탈모 진료 여부, 진료 시간과 비용은 아직 확인되지 않았어요. 예약 전에 ${name}에 문의하세요.</p>
<a href="tel:${phone}">${phone} 전화하기</a></div>
<div><h3>이렇게 물어보세요</h3><ul><li>탈모로 처음 방문하는데 예약이 필요한가요?</li><li>진찰료 외에 검사비가 따로 있나요?</li><li>약값은 약국에서 따로 내나요?</li></ul></div></div>
</details></article>`
}
// 홈과 병원 목록은 같은 검색·초기화 동작을 사용한다. 검색 결과가 없어도 바로 전체 목록으로 돌아갈 수 있다.
const directory=`<div class="lookup"><h2>목포시 피부과 검색</h2>
<div class="place"><div><input type="search" id="local-area" placeholder="병원명·동네·초성 검색" aria-label="목포시 병원명 또는 동네 검색, 초성 입력 가능" maxlength="60" autocomplete="off"><button data-all hidden>초기화</button></div></div>
<div class="districts" role="group" aria-label="목포시 동별 검색">${['',...areas].map(area=>`<button data-area="${area}" aria-pressed="${area===''}">${area||'전체'}</button>`).join('')}<button data-saved-only aria-pressed="false">찜한 곳 0</button></div>
<p>${ext(source,'목포시 보건소 공개 목록')} · ${updated} 갱신<br>탈모 진료 여부와 비용은 전화로 확인해 주세요.</p>
<div class="saved-tools"><span role="status" data-save-note>찜한 병원은 이 탭에서만 볼 수 있어요.</span><button data-forget hidden>찜 모두 지우기</button></div></div>
<div class="directory-results">
<div class="selection"><div><p role="status" id="matches"></p><div data-chosen></div></div><button class="primary" data-pair disabled>두 곳 비교</button></div>
<div class="clinics">${clinics.map(clinicRow).join('')}
<div hidden data-no-hits class="note"><p></p><div class="actions"><button data-again>전체 병원 보기</button><a href="hospitals.html#nationwide">다른 지역 검색</a></div></div></div>
</div>`
// 예시 영수증도 사진에서 실제로 확인하는 결제일과 총액 위주로 보여 준다.
const home=`<section class="hero"><div class="wrap split"><div>
<div class="kicker">전국 탈모 병원 지도 · 진료비 비교</div>
<h1>광고 없이,<br><em>진료비를 비교하는</em><br>탈모 병원 정보</h1>
<p class="lead">전국 17개 시도 ${nationalCount}곳의 진료 안내를 확인하고<br> 병원에서 안내받은 비용을 직접 비교해 보세요.</p>
<div class="actions"><a class="primary" href="hospitals.html">병원 찾기 →</a>${check}</div></div>
<aside class="hero-receipt"><div class="rc-paper">
<div class="rc-head"><span class="rc-brand">헤어트루스 영수증 후기</span><span class="rc-sample">양식 예시</span></div>
<div class="rc-meta"><div><span>기관</span><span>병원명</span></div><div><span>이름</span><span class="rc-blind" aria-label="가림 처리"></span></div><div><span>결제일</span><span>○○○○년 ○월 ○일</span></div></div>
<div class="rc-total"><span>실제 낸 금액</span><span>— 원</span></div>
<div class="rc-foot">현재 인증 후기 0건 · 실결제액 공개 전<br>영수증 사진은 아직 받지 않습니다.</div></div>
<a class="rc-cta" href="reviews.html">후기 접수 안내</a></aside>
</div></section>
<div class="strip"><div class="wrap survey"><b>두 병원의 견적을 받으셨나요?</b><a href="price.html#compare">진료비 비교하기 →</a></div></div>
<div class="wrap">${nationwide}${directory}
<div class="browse">${[['guide','치료 가이드','치료별 상담 질문'],['qa','자주 묻는 질문','진료비와 후기 접수 안내'],['ranking','병원 순위','인증 후기 집계 현황']].map(([url,title,sub])=>`<a href="${url}.html"><b>${title}</b><p>${sub}</p></a>`).join('')}</div></div>`
// 비교에 필요한 금액만 입력받고 모르는 금액은 0원과 구분한다.
const compare=`<section id="compare"><h2>두 병원 견적 비교</h2>
<p>같은 기간과 횟수로 받은 견적을 원 단위로 적어 주세요.</p>
<div class="unit-box"><label for="quote-unit">비교 기준</label><select id="quote-unit"><option>1회</option><option>1개월</option><option>3개월</option><option>전체 기간</option></select><span>입력 금액은 그대로 두고 기준만 바꿔요.</span></div>
<p id="cost-help">별도 비용이 없으면 <b>0</b>, 모르면 빈칸으로 두세요.</p>
<div class="cost-grid" data-names="${clinics.map(c=>c[2].replaceAll('-','')+':'+c[0]).join('|')}|${nationalNames}"><span>항목</span>${['A','B'].map(n=>`<strong data-name>병원 ${n}</strong>`).join('')}
${['진찰료','검사비','약값','시술·기타'].map(item=>`<span>${item}</span>${['A','B'].map(n=>`<input inputmode="numeric" autocomplete="off" aria-describedby="cost-help" aria-label="병원 ${n} ${item} (원)" data-cost="${n}" placeholder="미확인">`).join('')}`).join('')}
<strong>합계</strong><b data-total>—</b><b data-total>—</b></div>
<p role="status" id="difference"></p><div id="per-item" hidden><h3>항목별 차이</h3><ul></ul></div>
<div class="actions"><button data-clear>금액 초기화</button><a href="hospitals.html">병원 선택</a></div>
<p>입력 금액은 이 화면에서만 계산됩니다. 다른 페이지로 이동하면 사라집니다.</p>
<p><a class="out" href="reviews.html" target="_blank" rel="noopener noreferrer">병원 선택 경험 설문과 후기 참여 안내<span class="sr"> (새 창)</span></a></p></section>`
// 받은 견적이 있으면 바로 입력한다. 병원 신고 가격은 아래에서 따로 확인한다.
const price=`<h1>진료비 비교</h1>
<div class="price-paths"><a href="#compare">내 견적 비교</a><a href="#reported">비급여 가격 조회</a></div>
${compare}
<h2 id="reported">병원이 신고한 비급여 가격</h2>
<p>건강보험심사평가원에서 조회할 수 있어요. 일부 항목은 없거나 실제 결제액과 다를 수 있어요.</p>
<div class="actions">${priceLink}</div>
<details><summary>헤어트루스 가격 데이터 현황</summary><div data-prices></div></details>
${row('병원에 전화할 때','약의 이름과 용량, 처방 기간, 진찰료와 약값 포함 여부를 같은 조건으로 물어보세요.',check)}
${row('비급여 진료비 통계','건강보험심사평가원에서 공개한 항목별 통계입니다.',ext(stats,'통계 보기'))}
${row('의약품 정보','식품의약품안전처에서 성분과 허가 정보를 확인하세요. 약값 정보는 제공하지 않습니다.',ext(drugs,'의약품안전나라'))}`
// 병원 찾기 페이지에서는 지도 제목을 그대로 페이지 제목으로 써서 같은 안내를 반복하지 않습니다.
const hospitals=`${nationwide.replace('<h2 id="map-heading">','<h1 id="map-heading">').replace('</h2>','</h1>')}
${directory}
<h2>다른 지역 지도 검색</h2>
<p>아래 지역을 선택하면 검색어가 입력돼요. 지도에서 검색을 눌러야 외부로 연결돼요.</p>
<div class="districts map-presets" role="group" aria-label="다른 지역 빠른 입력">${['광주광역시','전남 무안군','전남 순천시','서울특별시','부산광역시'].map(name=>`<button data-region="${name}">${name}</button>`).join('')}</div>
<form class="place" action="https://www.google.com/maps/search/" target="_blank" rel="noopener noreferrer" method="get">
<label for="area">지역과 진료 과목</label>
<input type="hidden" name="api" value="1">
<div><input id="area" name="query" type="search" placeholder="예) 목포 피부과" required maxlength="60" pattern=".*\\S.*" autocomplete="off" aria-describedby="map-note"><button class="primary">지도에서 검색</button></div>
<p id="map-note">검색어는 구글 지도로 전달됩니다. 지역명과 진료 과목만 입력해 주세요.</p>
</form>
<div class="actions">${hospitalLink}<a href="price.html">진료비 확인</a></div>
${row('방문 전 확인 사항','예약이 필요한지, 초진 비용과 별도 검사비는 얼마인지 물어보세요.',check)}
${row('병원 순위','검토를 마친 영수증 후기가 쌓이면 집계 기준과 함께 공개할 예정입니다.','<a href="ranking.html">집계 현황</a>')}`
const reviews=`${head('영수증 인증 후기','운영 사이트의 인증 후기는 0건입니다. 실제 영수증과 후기는 아직 받지 않습니다.')}
<p class="note">${privacy}</p>
<h2>후기는 어떻게 확인하나요?</h2>
${list(['접수를 시작하기 전에 수집 항목과 보관 기간, 삭제 방법을 안내합니다.','운영자가 직접 증빙을 검토합니다. 영수증은 치료 효과나 후기 내용의 진실성을 보증하지 않습니다.','영수증 원본은 공개하지 않습니다. 작성자가 동의하고 검수자가 승인한 항목만 표시할 예정입니다.'])}
<div class="actions"><a href="price.html#compare">받은 견적 비교하기</a><a class="out" href="https://blog.naver.com/hair_truth" target="_blank" rel="noopener noreferrer">블로그에서 비용 안내 읽기<span class="sr"> (새 창)</span></a></div>
${row('병원 선택 경험 설문','영수증이나 진료기록은 적지 마세요. 설문은 구글 설문지에서 열립니다.',ext(survey,'설문 참여'))}`
const ranking=`${head('병원 순위','검증된 후기가 없어 아직 순위를 매기지 않습니다.')}
<div class="choices" data-rank>${['전체','모발이식','PRP·주사','약물치료'].map((s,i)=>`<button aria-pressed="${!i}">${s}</button>`).join('')}</div>
<p class="note" id="count" role="status">전체 · 인증 후기 0건</p>
${row('지금 병원을 찾고 있다면','진료 항목과 예약 여부를 먼저 확인해 보세요.','<a href="hospitals.html">병원 찾기</a>')}`
const qa=`${head('자주 묻는 질문','개인별 질문 등록은 준비 중입니다. 복용약이나 진료기록을 공개 채팅에 남기지 마세요.')}
${[['두 곳의 견적은 어떻게 비교하나요?', '<a href="hospitals.html">병원 찾기</a>에서 두 곳을 선택한 뒤 비교를 누르세요. 다른 지역도 <a href="price.html#compare">진료비 비교</a>에서 직접 입력할 수 있어요.'],['가격을 어디서 확인하나요?','<a href="price.html">진료비 확인</a>에서 비급여 조회와 병원 문의 방법을 볼 수 있습니다.'],['병원별 금액이 다른 이유는 무엇인가요?','진찰료, 검사비, 약값 포함 여부와 시술 횟수가 다를 수 있어요. 같은 기간의 총액으로 비교하세요.'],['영수증을 보내도 되나요?','아직 접수하지 않습니다. <a href="reviews.html">후기 접수 현황</a>을 확인하세요.'],['치료 상담 전에 무엇을 준비하나요?','상담할 내용과 비용 질문을 정리해 보세요. '+check]].map(([q,a])=>`<details><summary>${q}</summary><p>${a}</p></details>`).join('')}`
const methods=[
['implant','모발이식','절개 여부와 견적 단위(모발 수 또는 모낭 수)를 맞춰 비교하세요.','몇 모 또는 몇 모낭 기준인가요?','수술 후 진료와 관리 비용이 포함되나요?'],
['prp','PRP·주사','PRP와 다른 주사 비용이 함께 적혀 있다면 항목별로 설명을 요청하세요.','PRP와 다른 주사가 구분된 견적인가요?','채혈과 준비 비용을 별도로 내나요?'],
['meso','메조테라피','두피에 주사하는 성분과 용량은 병원마다 다를 수 있습니다.','어떤 성분을 얼마나 사용하나요?','한 번의 비용과 전체 횟수별 비용은 얼마인가요?'],
['meds','약물치료','남성형 탈모에는 바르는 미녹시딜이나 먹는 피나스테리드 등의 약제가 쓰입니다. 약의 이름·용량·처방 기간을 구분해 비교하세요.</p><p>약물 정보 출처 · <a class="out" href="https://health.kdca.go.kr/healthinfo/biz/health/gnrlzHealthInfo/gnrlzHealthInfo/gnrlzHealthInfoView.do?cntnts_sn=6879" target="_blank" rel="noopener noreferrer">질병관리청 국가건강정보포털 「남성형 탈모」 (새 창)</a>','복용 중인 약과 함께 사용해도 되나요?','진찰료와 약값(약국 결제액)을 합치면 한 달에 얼마인가요?'],
['hanbang','한방치료','침, 약침, 한약 등 견적에 포함된 항목을 각각 확인하세요.','한약은 며칠분이 포함되나요?','각 항목을 따로 선택할 수 있나요?'],
['laser','레이저','병원에서 받는 저출력 레이저 시술과 가정용 기기 비용을 나눠 살펴보세요.','사용 기기와 회당 시간은 어떻게 되나요?','기기 대여료나 소모품 비용이 있나요?'],
['stem','줄기세포','시술 명칭만으로는 사용하는 물질과 허가 범위를 확인하기 어렵습니다.','정확한 시술명과 허가된 사용 목적은 무엇인가요?','근거 자료와 예상되는 위험을 설명해 주실 수 있나요?']]
const guide=`${head('탈모 치료 가이드','치료 방법을 선택하면 비용을 비교할 때 물어볼 질문을 볼 수 있어요.')}
<div class="place guide-search"><input id="find-guide" type="search" maxlength="60" aria-label="치료명이나 질문 검색" placeholder="치료명이나 질문 검색 · 예: 약값"><button id="reset-guide">초기화</button></div>
<p id="guide-result" role="status"></p>
<div class="choices" data-guide>${methods.map(([id,n])=>`<a href="#gi-${id}">${n}</a>`).join('')}</div>
${methods.map(([id,n,d,...qs])=>`<section class="method" id="gi-${id}"><h2>${n}</h2><p>${d}</p>${list(qs)}</section>`).join('')}
<p>위 목록은 견적을 확인하기 위한 질문입니다. 나열된 방법의 효과와 허가 범위는 서로 다릅니다. 탈모 유형과 치료의 필요성, 부작용은 의료진과 상담하세요.</p>
<div class="actions"><a class="primary" href="price.html">두 곳 견적 비교</a><a href="reviews.html">후기 참여 안내</a>${check}</div>
${row('주변 병원 찾기','구글 지도에서 검색 후 진료 여부를 확인하세요.',ext(map,'지도 열기'))}
${row('헤어트루스 블로그','약과 치료 비용에 관한 글을 모았습니다.',ext(blog,'블로그 글 목록'))}`
const pages={index:home,guide,hospitals,price,reviews,qa,ranking}
// 검색엔진에는 병원 선택값이나 해시가 없는 정식 주소만 알려 준다.
const canonical=page=>'https://hairtruth.kr/'+(page==='index'?'':page+'.html')
const urls=Object.keys(pages).map(key=>'  <url><loc>'+canonical(key)+'</loc></url>')
writeFileSync(root+'sitemap.xml','<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'+urls.join('\n')+'\n</urlset>\n')
for(const [key,content] of Object.entries(pages)){
  const [title,desc]=pageMeta[key]
  const html=`<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="naver-site-verification" content="b8cba84b3f635f6add33efc51ef47979f31ca9a1">
<title>${title}</title>
<meta name="description" content="${desc}">
<link rel="canonical" href="${canonical(key)}">
<meta property="og:url" content="${canonical(key)}">
<meta property="og:locale" content="ko_KR">
<meta property="og:type" content="website">
<meta property="og:site_name" content="헤어트루스">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${desc}">
<link rel="stylesheet" href="site.css">
<script defer src="shared.js"></script>
<script defer src="price-data-status.js"></script>
<script defer src="analytics-events.js"></script>
</head>
<body>
<a class="skip" href="#main">본문으로 이동</a>
<div class="notice-bar">접수 준비 중 · 영수증은 보내지 마세요.</div>
<a data-member-link hidden>회원 서비스</a>
<header><div class="wrap bar">${brand}
<button class="toggle" aria-expanded="false" aria-controls="menu">메뉴</button>
<nav id="menu" aria-label="주 메뉴">${Object.entries(nav).map(([id,n])=>`<a href="${id}.html"${key===id?' aria-current="page"':''}>${n}</a>`).join('')}
${ext(survey,'베타 설문','mobile-only')}${selfButton}${check}</nav></div></header>
<main id="main" class="${key==='index'?'home':'inside wrap'}">${content}</main>
<footer><div class="wrap">
<div class="bottom">${brand}<nav aria-label="관련 링크"><a href="terms.html">이용약관(초안)</a><a href="privacy.html">개인정보 처리방침(초안)</a>${ext(blog,'블로그')}${ext(chat,'오픈채팅')}${ext(survey,'베타 설문')}</nav></div>
<p>헤어트루스는 일반 정보를 제공합니다. 진단과 치료 결정은 의료진과 상담하세요.</p>
<p>${privacy}</p>
<details class="diagnostics"><summary>이 탭의 이용 횟수 확인</summary>
<p>직접 켜면 페이지 열기와 기능별 이용 횟수만 이 탭에 남아요. 검색어, 병원명, 금액은 기록하지 않고 외부로 전송하지 않아요. 끄거나 탭을 닫으면 지워져요.</p>
<button data-count-toggle aria-pressed="false">횟수 기록 시작</button>
<p data-count-status role="status"></p><ul data-count-list hidden></ul></details></div></footer>
<dialog aria-labelledby="dialogTitle"><div class="bar"><h2 id="dialogTitle">상담 준비하기</h2><button data-close aria-label="상담 준비 닫기">닫기</button></div>
<p>병원에 가져갈 질문을 정리해요. 답변은 이 창을 닫으면 사라집니다.</p><div id="steps" aria-live="polite"></div></dialog>
${selfMarkup}
</body>
</html>\n`
  writeFileSync(root+key+'.html',html.replaceAll('><','>\n<'))
}
