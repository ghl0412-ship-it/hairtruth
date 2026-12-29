'use strict';
// 숭실대학교 공개 보험 안내서 8쪽과 7쪽에서 개인정보가 없는 비용표만 읽는다.
// https://small.ssu.ac.kr/api/resource/download/5573
// 이 PC의 연습에만 사용한다. 원본 문서나 사진을 사이트 파일에 넣지 않는다.
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');

// 비용표 파일이 다른 사진으로 바뀌었다면 연습용 회원으로도 전송하지 않는다.
function readExample(file,expected){
  const bytes=fs.readFileSync(path.join(__dirname,'..','.hairtruth-local','public-review',file));
  if(createHash('sha256').update(bytes).digest('hex')!==expected)throw Error('공개 비용표 확인 필요');
  return bytes;
}
function prepareExamples(db){
  const sample=readExample('derm-bill.png','21149be1cd8fbded9cb6a4b232e23dcbb04a1ac78b911654e89ee4c6bfb24789');
  const compact=readExample('pharmacy-bill.png','c93e366d4a70fef0a4e6ba73276656831deda389d0bead159d79fc8d9d0847bf');
  // 기존 병원과 가짜 후기를 연결하지 않도록, 매번 새로 만들어지는 연습 DB에만 전용 항목을 둔다.
  db.exec("insert into ht_care.clinics(id,name,address,phone) values "+
    "(901,'피부과 외래','연습용','practice-901'),"+
    "(902,'약국','처방 병원 확인 불가','practice-902');");
  return {sample,compact};
}

// 공개 예시에서도 후기 입력은 회원용 양식과 서버를 그대로 이용한다.
// 자료의 확인 날짜와 설명은 이 창에서 생성한 두 영수증 번호에만 연결한다.
function referenceLabels(){
  const sample=document.getElementById('practiceSample');
  document.querySelector('.bar [data-service]').textContent=sample?'공개 자료 연습':'공개 자료 검수';
  if(sample)sample.textContent='참고 영수증 불러오기';
  // 가상 병원의 주소 대신 입력해 둔 '연습용' 문구만 비운다. 약국의 확인 불가 안내는 남긴다.
  const address=document.getElementById('reviewAddress');
  new MutationObserver(()=>{address.hidden=address.textContent==='연습용'}).observe(address,{childList:true});
}
function connectExamples([clinicId,pharmacyId]){
  // 원본 8쪽 하단 수납시간을 직접 확인했다. 7쪽 조제일은 수납일로 쓰지 않는다.
  const sources=new Map([
    // 아래 금액과 강조 위치는 확인한 사진 두 장에만 쓴다. 새로 접수한 사진에는 적용하지 않는다.
    [clinicId,{paid:'2019-02-15',amount:23720,visitType:'partial',mark:'hospital',
      hint:'총 45,840원 중 22,120원은 이미 냈어요.',
      note:'숭실대 보험 안내서 8쪽 · 수납시간 2019. 2. 15. 10:00 · 이번에 낸 금액은 23,720원입니다.'}],
    [pharmacyId,{dispensed:'2019-02-15',amount:89300,visitType:'pharmacy',mark:'pharmacy',
      hint:'처방 병원과 결제일을 확인할 수 없어 반려가 필요해요.',
      blocked:'처방 병원과 결제일을 확인할 수 없어요.',
      note:'숭실대 보험 안내서 7쪽 · 조제일 2019. 2. 15. · 약국 수납액은 89,300원입니다.'}]
  ]);
  reviewerUI.example=id=>sources.get(id);
}
module.exports={prepareExamples,referenceLabels,connectExamples};
