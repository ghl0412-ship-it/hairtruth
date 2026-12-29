import {national} from './national-data.mjs'
import {outline} from './korea-outline.mjs'

// 외부 안내 주소에 & 같은 기호가 있어도 링크 한 개로만 출력합니다.
const safe=value=>String(value).replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const categories={clinic:'피부과·클리닉',oriental:'한의원',transplant:'모발이식'}
const regions=Object.keys(outline)
const forRegion=r=>national.filter(c=>c.region===r)
if(regions.length!==17||regions.some(r=>!forRegion(r).length)||national.some(c=>!regions.includes(c.region)||!categories[c.kind])){
  throw Error('지역과 진료 분류를 확인해 주세요.')
}
// 전화번호 대신 고정된 번호로 선택합니다. 같은 대표번호를 쓰는 지점도 구별됩니다.
export const nationalNames=national.map(c=>c.id+':'+safe(c.name)).join('|')
export const nationalCount=national.length

// 병원은 실제 건물 위치에 찍고 작은 화면에서도 지역 이름이 겹치지 않게 양쪽에 나눕니다.
const x=c=>Math.round((c.lng-123.8)*78)
const y=c=>Math.round((39.1-c.lat)*96)
const labels=[['서울','인천','경기','충남','세종','전북','광주','전남','제주'],
              ['강원','충북','대전','경북','대구','울산','부산','경남']]
  .flatMap((list,side)=>list.map((r,i)=>({r,side,cx:side?560:76,cy:(side?75:38)+66*i})))
const land=regions.map(r=>`<path data-land="${r}" d="${outline[r]}"/>`).join('')
const guides=labels.map(({r,side,cx,cy})=>{
  const places=forRegion(r)
  const mean=fn=>Math.round(places.reduce((sum,c)=>sum+fn(c),0)/places.length)
  return `<path data-map-line="${r}" d="M${cx} ${cy}H${side?480:154}L${mean(x)} ${mean(y)}"/>`
}).join('')
const pins=national.map(c=>`<circle data-pin="${c.id}" cx="${x(c)}" cy="${y(c)}" r="5.6"><title>${safe(c.name)}</title></circle>`).join('')
const choices=labels.map(({r,cx,cy})=>`<button type="button" data-province="${r}" aria-pressed="false" aria-controls="map-list" style="left:${(cx/636*100).toFixed(2)}%;top:${(cy/606*100).toFixed(2)}%">${r} <span>${forRegion(r).length}</span></button>`).join('')
function row(c){
  const name=safe(c.name)
  // 외부 지도에는 병원명과 병원 좌표만 보냅니다. 내 위치나 검색어는 넣지 않습니다.
  const map='https://map.kakao.com/link/map/'+encodeURIComponent(c.name)+','+c.lat+','+c.lng
  return `<article data-national-id="${c.id}" data-place="${c.region}" data-care="${c.kind}" data-lat="${c.lat}" data-lng="${c.lng}">
<div class="n-title"><h3>${name}</h3><button type="button" data-mark aria-pressed="false" aria-label="${name} 찜하기">♡ 찜</button></div>
<p class="n-address">${safe(c.address)}</p>
<div class="n-meta">${c.region} · ${categories[c.kind]} <span data-distance></span></div>
<div class="n-links"><a href="tel:${c.tel}" aria-label="${name} 전화 ${c.tel}">${c.tel}</a>
<a href="${safe(c.source)}" target="_blank" rel="noopener noreferrer" aria-label="${name} 공식 진료 안내 (새 창)">진료 안내</a>
<a href="${map}" target="_blank" rel="noopener noreferrer" aria-label="${name} 카카오맵 (새 창)">카카오맵 ↗</a>
<button type="button" data-pick aria-label="${name} 비교 선택" aria-pressed="false">비교 선택</button></div></article>`
}
export const nationwide=`<section id="nationwide" aria-labelledby="map-heading">
<div class="n-heading"><h2 id="map-heading">전국 주요 탈모 병원 지도</h2><a href="#local-area">목포 피부과 목록 ↓</a></div>
<div class="n-tools"><div class="n-query"><input id="national-query" type="search" autocomplete="off" aria-label="전국 병원명, 지역, 진료 분야 검색" placeholder="병원명, 지역, 진료 분야" maxlength="60"><button type="button" data-reset-map>초기화</button></div>
<button type="button" data-location aria-pressed="false">내 주변 병원</button>
<select hidden data-km aria-label="직선거리 범위"><option value="">가까운 순</option>${[5,10,30,50].map(k=>`<option value="${k}">${k}km 이내</option>`).join('')}</select>
<button type="button" data-faves aria-pressed="false">찜한 곳 0</button></div>
<div class="n-filters" role="group" aria-label="전국 병원 진료 분야">
${[['','전체'],...Object.entries(categories)].map(([kind,name])=>`<button type="button" data-kind="${kind}" aria-pressed="${kind===''}">${name}</button>`).join('')}
</div>
<p data-map-note role="status"></p>
<div class="n-layout"><div class="n-map-column"><div class="n-map" role="group" aria-label="지역 선택, 한 번 더 누르면 해제">
<svg viewBox="0 0 636 606" aria-hidden="true" focusable="false"><g fill-rule="evenodd">${land}</g><g>${guides}</g><g>${pins}</g></svg>${choices}</div>
<p class="n-source">통계청 2018년 시도 경계를 단순화한 약도 · <a target="_blank" rel="noopener noreferrer" href="https://github.com/southkorea/southkorea-maps/tree/master/kostat/2018">지도 출처</a></p></div>
<div class="n-results"><div class="n-summary"><strong data-map-count role="status">전국 ${national.length}곳</strong><button type="button" data-go-compare disabled>두 곳 비교</button></div>
<div data-map-picked></div>
<div id="map-list" tabindex="0" role="region" aria-label="병원 검색 결과">${[...national].sort((a,b)=>a.name.localeCompare(b.name,'ko')).map(row).join('')}
<div data-none hidden><p>조건에 맞는 병원이 없어요.</p><button type="button" data-show-map>전체 병원 보기</button></div></div></div></div>
<p class="n-foot">17개 시도에서 공식 진료 안내를 확인한 ${national.length}곳을 실었어요. 방문 전 진료 일정과 예약 여부를 확인하세요.</p>
</section>`
