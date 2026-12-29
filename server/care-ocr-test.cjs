'use strict';
const assert=require('node:assert/strict');

(async()=>{
  const {sample,careText}=await import('./care-samples.mjs');
  const {analyzeReceipt}=await import('./care-ocr.mjs');
  const read=({pixels,width,height})=>analyzeReceipt(pixels,width,height);
  const empty={kind:'unknown',amount:null,date:null};
  const clinic={kind:'clinic',amount:10000,date:'2026-01-15'};
  const drug={kind:'pharmacy',amount:24500,date:'2026-02-28'};
  assert.deepEqual(read(sample(0)),clinic);
  assert.deepEqual(read(sample(1)),drug);

  // 같은 모양의 두 영수증에서 금액이 적힌 부분만 바꿔도 실제로 그려진 글자를 읽어야 한다.
  const mixed=sample(0);
  mixed.pixels.set(sample(1).pixels.subarray(260*400,301*400),260*400);
  assert.deepEqual(read(mixed),{...clinic,amount:24500});
  mixed.pixels.fill(255,260*400,301*400);
  assert.deepEqual(read(mixed),{...clinic,amount:null});
  console.log('PASS 진료비·약제비 사진의 종류, 금액, 날짜 판독과 금액 교체·지우기');

  // 예시와 다른 용지 크기, 여백, 명암, 내용으로 구성한 정면 인쇄물이다.
  function sheet(...rows){
    const width=520,height=380,pixels=new Uint8Array(width*height).fill(245);
    function print(text,x,y,size){
      const img=careText(text,size);
      for(let j=0;j<img.height;j++)for(let i=0;i<img.width;i++){
        pixels[(j+y)*width+x+i]=Math.round(img.pixels[j*img.width+i]*.8+30);
      }
    }
    rows.forEach(([label,value],i)=>{
      print(label,60,42+75*i,21);
      if(value)print(value,243,42+75*i,24);
    });
    return read({pixels,width,height});
  }
  const charge=['결제금액','36,789원'];
  const when=['결제일','2024-02-29'];
  assert.deepEqual(sheet(['카드전표'],when,charge),{kind:'card',amount:36789,date:'2024-02-29'});
  assert.deepEqual(sheet(['결제일','2026-02-29'],['결제금액','12,34원']),empty);
  assert.deepEqual(sheet(['약제비'],['진료비'],charge,['결제금액','50,000원']),empty);
  assert.deepEqual(sheet(['승인번호','12345678']),empty);
  console.log('PASS 카드 전표, 윤년, 잘못된 구분자, 상충하는 종류·금액, 승인번호 제외');

  // 총액·납부 예정액과 실제 납부액을 혼동하지 않는다. 금액 라벨이 불명확하면 비운다.
  const total=['진료비 총액','150,000원'],due=['납부할 금액','41,000원'];
  assert.deepEqual(sheet(total,due,['총진료비','150,000원'],['합계','41,000원']),empty);
  assert.deepEqual(sheet(total,due,charge),{...empty,amount:36789});
  assert.deepEqual(sheet(when,['수납일','2025-12-10'],charge,['수납금액','89,000원']),empty);
  assert.deepEqual(sheet(['결제금액','11,000원 20원']),empty);
  console.log('PASS 진료비 총액·납부할 금액 제외, 날짜·금액이 둘 이상인 자료 보류');

  assert.deepEqual(read({pixels:new Uint8Array(400*450).fill(251),width:400,height:450}),empty);
  assert.deepEqual(analyzeReceipt(new Uint8Array(10),400,408),empty);
  assert.deepEqual(analyzeReceipt(null,400,408),empty);
  assert.deepEqual(analyzeReceipt(new Uint8Array(801*300),801,300),empty);
  console.log('PASS 빈 이미지, 깨진 데이터, 크기 제한');
})().catch(e=>{console.error(e);process.exitCode=1});
