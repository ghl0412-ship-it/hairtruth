import {clinics} from './clinic-data.mjs'
// 실제 서버 없이도 페이지 간 연결과 잘못된 탭 이름을 배포 전에 검사한다.
import assert from 'node:assert/strict'
import {readFileSync,existsSync} from 'node:fs'
// 비교값이 붙은 경로가 검색엔진에 실리지 않도록 기본 주소를 한 곳씩 점검한다.
const sitemap=readFileSync('sitemap.xml','utf8')
assert.equal([...sitemap.matchAll(/<loc>/g)].length,7)
for(const page of ['index','hospitals','guide','price','reviews','ranking','qa']){
  const source=readFileSync(page+'.html','utf8')
  const url='https://hairtruth.kr/'+(page==='index'?'':page+'.html')
  assert.ok(sitemap.includes('<loc>'+url+'</loc>'))
  assert.ok(source.includes('<link rel="canonical" href="'+url+'">'))
  assert.ok(source.includes('<a data-member-link hidden>회원 서비스</a>'))
  assert.ok(!/\b(?:href|action)="\/?account\b/.test(source))
  assert.ok(!/<script\s+[^>]*src="https?:/i.test(source))
  for(const url of ['privacy.html','terms.html','site.css','shared.js','guide.html','price.html']){
    assert(source.includes('"'+url+'"'),page+'에서 공통 링크 누락 '+url)
  }
  for(const [,url] of source.matchAll(/(?:src|href)="([\w.-]+)"/g)){
    assert(existsSync(url),page+'에서 연결 파일 없음 '+url)
  }
  assert(!/instagram\.com|영수증 제보 수집 중|90,000원/.test(source))
  if(page==='guide'){
    const ids=[...source.matchAll(/href="#(gi-[a-z]+)"/g)].map(m=>m[1])
    assert.equal(new Set(ids).size,7)
    for(const id of ids)assert.equal(source.split('id="'+id+'"').length,2)
  }
}
console.log('공통 메뉴, 내부 링크, 치료 가이드 7개 연결 검사 통과')
// 검색어와 입력 비용이 외부 통계나 웹폰트 서비스에 전달되는 경로가 없는지 검사한다.
for(const file of ['shared.js','analytics-events.js','site.css']){
  assert.ok(!/googletagmanager|google-analytics|fonts\.googleapis|sendBeacon\s*\(|gtag\s*\(/.test(readFileSync(file,'utf8')))
}
console.log('공개 페이지 7개 검색 주소, 접수 차단, 외부 자동 통계 및 글꼴 요청 없음 확인')

const phones=new Set()
for(const [name,address,phone] of clinics){
  assert.match(phone,/^0[0-9-]+$/)
  assert(!phones.has(phone))
  phones.add(phone)
  for(const file of ['index.html','hospitals.html']){
    const page=readFileSync(file,'utf8')
    for(const item of [name,address,'tel:'+phone])assert(page.includes(item))
  }
  assert(readFileSync('price.html','utf8').includes(phone.replaceAll('-','')+':'+name))
}
