'use strict';
// 세 종류의 안내를 메모리에서만 비교한다. 가입 서버를 열거나 파일을 내보내지 않는다.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {sitePages}=require('./care-site.cjs');
const closed=sitePages(),local=sitePages('local'),member=sitePages('member');
assert.throws(()=>sitePages('unknown'));
assert.equal(closed.size,16);
assert.deepEqual([...member.keys()],[...closed.keys()]);
for(const [name,{body}] of closed){
  // 승인 전 공개본은 원본 그대로 둔다. 약관과 처리방침 본문은 자동으로 바꾸지 않는다.
  assert.equal(body,fs.readFileSync(path.join(__dirname,'..',name),'utf8'));
  if(['privacy.html','terms.html'].includes(name)){
    assert.equal(member.get(name).body,body);
    assert.equal(local.get(name).body,body);
  }
}
const target=name=>member.get(name+'.html').body;
for(const page of ['index','hospitals','reviews','ranking','price','qa','guide']){
  const file=page+'.html';
  assert.match(closed.get(file).body,/data-member-link hidden/);
  assert.match(local.get(file).body,/data-member-link href="\/account">가상 자료 전용/);
  assert.match(target(page),/data-member-link href="\/account.html">회원가입/);
  assert.doesNotMatch(target(page),/0건|인증 후기가 없어|후기는 아직|접수 준비|양식 예시|설문|data-rank|\(초안\)/);
  for(const link of ['privacy.html','terms.html'])assert.ok(target(page).includes('href="'+link+'"'));
}
// 단순히 가입창만 여는 잘못된 연결도 잡도록 각 버튼의 도착 메뉴까지 대조한다.
for(const [name,links] of Object.entries({
  index:['receipt','reviews'],reviews:['receipt','records','reviews'],price:['reviews'],ranking:['reviews'],qa:['receipt']
})){
  const main=target(name).match(/<main\b[\s\S]*?<\/main>/)[0];
  assert.deepEqual([...main.matchAll(/href="\/account\.html([^"]*)"/g)].map(m=>m[1]),links.map(id=>'#'+id));
  assert.ok(target(name).includes('id="homeSignup" href="/account.html"'));
}
assert.match(target('reviews'),/내 접수 내역을 삭제하면/);
// 후기를 읽을 때는 처음부터 비교로 이동한다. 접수 방법 안내는 필요할 때만 펼친다.
assert.match(target('index'),/href="\/account.html#reviews">병원별 후기 비교/);
assert.match(target('reviews'),/class="actions receipt-links"[\s\S]*?<details class="review-guide"><summary>접수부터 공개까지/);
// 승인 한 건으로도 개별 후기와 금액이 표시되는 설정인지 안내문에서 확인한다.
assert.match(target('reviews'),/후기와 비용 공개에 각각 동의하고 검수자가 승인하면 첫 사례부터 병원명, 결제 월, 결제 구분, 금액과 제출한 후기/);
assert.match(target('reviews'),/문장을 선택하거나 후기를 직접 쓸 수 있어요\(최대 300자\)/);
// 글을 직접 받지 않는 모드에서는 직접 작성 안내가 섞이지 않아야 한다.
for(const mode of ['private','grouped']){
  const pages=sitePages('member',mode);
  const reviews=pages.get('reviews.html').body;
  assert.doesNotMatch(reviews,/후기를 직접|최대 300자|첫 사례부터|승인된 후기 보기/);
  if(mode==='private'){
    assert.doesNotMatch(pages.get('index.html').body,/account\.html#reviews/);
    assert.match(reviews,/접수부터 검수까지/);
    for(const name of ['reviews','ranking','price']){
      const html=pages.get(name+'.html').body;
      assert.doesNotMatch(html,/account\.html#reviews/);
      assert.match(html,/account\.html#records/);
    }
  }else{
    // 통계 방식에서는 전체 후기 대신 병원별 통계만 볼 수 있다.
    assert.match(reviews,/href="\/account.html#reviews">병원별 통계 보기/);
    assert.match(pages.get('index.html').body,/href="\/account.html#reviews">병원별 통계 보기/);
  }
}
assert.match(target('ranking'),/순위를 매기지 않습니다/);
assert.match(target('hospitals'),/지도에서 검색/);
assert.equal(target('price').match(/data-cost=/g).length,8);
// 가격 안내가 스크립트를 실행한 뒤에도 고정된 숫자를 띄우지 않는지 확인한다.
const box={};
vm.runInNewContext(member.get('price-data-status.js').body,{document:{querySelectorAll:()=>[box]}});
assert.match(box.textContent,/개별 결제 사례/);
assert.doesNotMatch(box.textContent,/0건|준비 중/);
new vm.Script(member.get('shared.js').body);
console.log('PASS 공개 기본본·PC 전용·회원용 안내 7화면, 문서 2개, 계산기와 가격 안내');
