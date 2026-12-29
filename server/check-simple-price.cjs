'use strict';
// 이 PC에서만 새 시험 DB를 만들고, 일반 회원과 검수자가 쓰는 요청을 그대로 보낸다.
// 실행 방법은 node server/check-simple-price.cjs 이다. 실제 서버에는 연결하지 않는다.
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {pgTest}=require('./pg-test.cjs');
const {setup}=require('./check-review-text.cjs');
const hash=value=>createHash('sha256').update(value).digest('hex');
// 빈칸은 확인하지 못했다는 뜻이다. 확인된 0원과 다르게 저장해야 한다.
const blank={visit:null,test:null,drug:null,other:null};
let phase='시험 준비';

async function check(mode){
  phase=mode+' 설치';
  const db=pgTest();
  try{
    const {scope,call,join,reviewer,rpc}=setup(db,mode);
    const author=await join('first_writer'),reader=await join('other_reader'),staff=await reviewer();
    const catalog=async()=>(await call(reader,'catalog')).clinics.find(c=>c.id===1);
    const own=async id=>(await call(author,'status')).items.find(r=>r.id===id);
    let shade=145;
    // 단색 가상 사진의 밝기를 매번 바꾼다. 같은 사진 두 장을 승인하지 못하는 규칙을 지킨다.
    async function ready(owner,visitType,total,details={}){
      const {id}=await call(owner,'upload',{clinic:1,masked:true,consent:true,sensitive:true,
        width:200,height:200,pixels:Buffer.alloc(40000,++shade).toString('base64')},201);
      await call(owner,'feedback',{id,clinic:1,visibility:mode,share:true,priceConsent:true,choice:1});
      const {ticket}=await call(staff,'inspect',{id});
      return {id,ticket,state:'approved',checked:true,reason:null,clinic:1,
        month:'2026-01',visitType,total,costs:{...blank,...details}};
    }
    async function approve(...args){
      const fields=await ready(...args);
      await call(staff,'decide',fields);
      return fields;
    }

    if(mode==='individual'){
      phase='승인 전 금액과 방문 유형 검사';
      const first=await ready(author,'consult',12800);
      // 잘못된 입력을 화면 밖에서 보내도 서버와 DB가 각각 거부해야 한다.
      const invalid=[
        {visitType:'unexpected'},{visitType:null},{visitType:['consult']},
        {total:-1},{total:'12800'},{total:0.5},{total:1000000000},{total:undefined},
        {month:'2026-13'},{clinic:0},{costs:null},{costs:{visit:12800}},
        {costs:{...blank,unknown:null}},{costs:{...blank,visit:-1}},
        {costs:{...blank,visit:12801}},{costs:{...blank,test:0}},
        {costs:{...blank,drug:100}},{costs:{...blank,other:12800}},
        {visitType:'exam',costs:{...blank,visit:10000,test:2801}},
        {visitType:'pharmacy',costs:{...blank,visit:0}},
        // 예전 화면이 보내던 형식은 세부 금액이 없거나 합계와 다르면 계속 거절한다.
        {visitType:undefined},{visitType:undefined,costs:{...blank,visit:12799}}
      ];
      for(const [index,change] of invalid.entries()){
        phase='잘못된 금액·유형 '+(index+1);
        const attempt={...first,...change};
        await call(staff,'decide',attempt,400);
        const answer=rpc('decide',{...attempt,scope,session:hash(staff),ticket:hash(first.ticket)});
        assert.equal(answer.error,'invalid');
      }
      assert.equal((await own(first.id)).state,'pending');
      assert.deepEqual((await catalog()).entries,[]);
      console.log('PASS 유형 오류, 총액 초과, 허용하지 않는 항목, 예전 형식의 불일치를 서버와 DB에서 차단');

      phase='금액 한 칸만 승인';
      await call(staff,'decide',first);
      const row=await own(first.id),published=(await catalog()).entries[0];
      for(const entry of [row,published]){
        assert.equal(entry.visitType,'consult');
        assert.equal(entry.total,12800);
        assert.deepEqual(entry.costs,blank);
      }
      assert.equal(row.state,'approved');
      assert.equal(row.hasPhoto,false);
      assert.ok(!JSON.stringify(published).includes(first.id));
      // 신고가 접수돼도 금액은 그대로 보인다. 공개를 철회하면 다른 회원과 신고 목록에서 모두 사라진다.
      await call(reader,'report',{id:published.ref,reason:1});
      const issue=(await call(staff,'issues')).issues[0];
      assert.equal(issue.visitType,'consult');
      assert.equal(issue.total,12800);
      await call(author,'unshare',{id:first.id});
      assert.deepEqual((await catalog()).entries,[]);
      assert.deepEqual((await call(staff,'issues')).issues,[]);
      assert.equal((await own(first.id)).displaying,false);
      assert.equal((await own(first.id)).total,12800);
      console.log('PASS 세부 금액 없이 승인, 신고 표시, 공개 철회 시 작성자에게만 보존');

      phase='일부 금액과 무료 항목';
      // 세부 금액을 모르는 부분은 기타나 진찰료에 억지로 넣지 않는다.
      await approve(author,'exam',18000,{visit:0,test:12300});
      await approve(author,'procedure',48000,{visit:6000});
      await approve(author,'partial',23720);
      await approve(author,'unknown',0);
      await approve(author,'pharmacy',89300);
      await approve(author,undefined,11000,{visit:11000});
      const entries=(await catalog()).entries;
      assert.equal(entries.length,6);
      const find=type=>entries.find(r=>r.visitType===type);
      assert.deepEqual(find('exam').costs,{...blank,visit:0,test:12300});
      assert.equal(find('procedure').costs.visit,6000);
      assert.equal(find('partial').total,23720);
      assert.equal(find('unknown').total,0);
      assert.deepEqual(find('pharmacy').costs,blank);
      assert.equal(find('pharmacy').total,89300);
      assert.equal(Object.hasOwn(find(undefined),'visitType'),false);
      console.log('PASS 선택 금액, 확인된 0원, 일부 수납·약국·미확인 사례와 기존 기록 구분');
      return;
    }

    phase=mode+' 작성자 수와 비교 조건 확인';
    const second=await join('second_writer'),third=await join('third_writer');
    // 진료·처방 영수증이 세 장이라도 작성자가 두 명이면 평균 금액은 숨긴다.
    await approve(author,'consult',8200);
    await approve(author,'consult',13300);
    await approve(second,'consult',12200);
    assert.equal((await catalog()).summary,null);
    // 세 번째 작성자가 낸 다른 종류의 영수증은 진료·처방의 건수와 평균에 들어가지 않는다.
    await approve(third,'partial',89000);
    await approve(third,'pharmacy',87000);
    await approve(third,'exam',64000,{visit:10000});
    const before=await catalog();
    assert.deepEqual(before.entries,[]);
    assert.equal(before.summary?.costs.consultTotal,undefined);
    const last=await approve(third,'consult',14000);
    const after=await catalog();
    assert.deepEqual(after.entries,[]);
    for(const secret of ['2026-01',last.id,'89000','87000','64000','12200','13300','visitType']){
      assert.ok(!JSON.stringify(after).includes(secret));
    }
    if(mode==='grouped'){
      // 네 장의 평균 11,925원을 천 원 단위로 반올림한다. 다른 비용 종류는 섞이지 않는다.
      assert.deepEqual(after.summary.costs,{consultTotal:12000});
      await call(third,'unshare',{id:last.id});
      assert.equal((await catalog()).summary?.costs.consultTotal,undefined);
      console.log('PASS 진료·처방 작성자 3명부터만 반올림한 평균 표시, 철회 즉시 다시 숨김');
    }else{
      assert.equal(after.summary,null);
      console.log('PASS 비공개 방식에서 작성자가 3명이어도 개별 금액과 평균 모두 미표시');
    }
  }finally{db.close()}
}

// 실패 시에도 가상 계정의 인증값이나 영수증 내용은 출력하지 않는다.
(async()=>{for(const mode of ['individual','grouped','private'])await check(mode)})().catch(error=>{
  console.error('간편 검수 검사 실패',phase,error.name,error.code||'',String(error.stack).match(/check-(?:simple-price|review-text)\.cjs:\d+/g));
  process.exitCode=1;
});
