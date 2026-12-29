'use strict';
// 세 종류의 글꼴과 촬영 조건, 입력값을 바꾸어 기존 도안과 다른 영수증을 그린다.
// 실명·계정 정보·실제 영수증 파일은 사용하지 않고 모든 처리를 메모리에서 끝낸다.
const assert=require('node:assert/strict');
const {sharp}=require('./app.cjs');
const fonts=['Dotum','Gungsuh','Segoe UI'];
const headings=[['clinic','진료비 영수증'],['pharmacy','약제비 계산서'],['card','카드매출전표']];
const kinds=['수납금액','결제금액','납부금액'];
const pad=n=>String(n).padStart(2,'0');

async function capture(n,font,exclude=false){
  const width=650,height=495,raw={width,height,channels:1};
  const paper=Buffer.alloc(width*height,241);
  async function ink(text,x,y,size){
    const {data,info}=await sharp({text:{text,font:font+' '+size}}).greyscale().raw().toBuffer({resolveWithObject:true});
    for(let j=0;j<info.height;j++)for(let i=0;i<info.width;i++)
      paper[(j+y)*width+x+i]-=Math.round(data[j*info.width+i]*.84);
  }
  // 금액과 날짜가 달라져도 숫자를 읽는지 확인한다. 총진료비와 실제로 낸 비용은 다르게 둔다.
  const [kind,heading]=headings[n%3];
  const amount=12300+n*5710;
  const date=(2021+n%5)+'-'+pad(1+n*5%12)+'-'+pad(1+n*9%27);
  const left=50+(n%4)*7,right=341+(n%3)*10;
  await ink(heading,120+n*3,53,34);
  await ink('총진료비',left,170,30);
  await ink('243,100원',right,170,31);
  await ink('결제일',left,259,30);
  await ink(date,right,259,31);
  // 금액 모양은 똑같지만 미납·청구 등 결제 완료가 아닌 사례도 별도로 검사한다.
  const labels=exclude?['납부할금액','청구금액','미납금액']:kinds;
  await ink(labels[Math.floor(n/3)],left,348,30);
  await ink(amount.toLocaleString('ko-KR')+'원',right,348,31);
  // 표, 조명과 기울기를 독립적으로 바꾼다. 글꼴 하나가 특정 금액에만 쓰이지 않는다.
  if(n%2===0){
    for(const x of [24,287,615])for(let y=142;y<=409;y++)paper[y*width+x]=77;
    for(let y=142;y<=409;y+=89)paper.fill(77,y*width+24,y*width+616);
  }
  if(n%3!==0)for(let i=0;i<paper.length;i++){
    paper[i]=Math.round(paper[i]*(.58+.42*Math.abs(1-2*(i%width)/width)));
  }
  const angle=[-3.7,0,2.7,1.1][n%4];
  const jpeg=await sharp(paper,{raw}).rotate(angle,{background:'#fafafa'}).jpeg({quality:76}).toBuffer();
  const {data,info}=await sharp(jpeg).greyscale().raw().toBuffer({resolveWithObject:true});
  return {data,info,expected:{kind,amount,date}};
}

(async()=>{
  const {analyzeReceipt}=await import('./care-ocr.mjs');
  let complete=0,correct=0,deferred=0,wrong=0,total=0;
  for(const font of fonts)for(let n=0;n<9;n++){
    const {data,info,expected}=await capture(n,font),before=Buffer.from(data);
    const result=analyzeReceipt(data,info.width,info.height);
    assert.deepEqual(data,before,'입력 사본의 픽셀은 변경하면 안 됩니다.');
    let count=0;
    for(const key of Object.keys(expected)){
      if(result[key]===null||result[key]==='unknown')deferred++;
      else if(result[key]===expected[key]){correct++;count++}
      else wrong++;
    }
    if(count===3)complete++;
    total++;
  }
  console.log('추가 합성 문서 완전 판독',complete+'/'+total,'일치',correct,'보류',deferred,'오인식',wrong);
  assert.equal(wrong,0);
  assert.ok(complete>=9&&correct>=45);
  let rejected=0;
  for(const font of [...fonts,'Noto Sans KR','Noto Sans KR Bold','Malgun Gothic','Gulim','Batang','Noto Serif KR']){
    for(let n=0;n<9;n++){
      const {data,info}=await capture(n,font,true);
      assert.equal(analyzeReceipt(data,info.width,info.height).amount,null,'납부 예정·미납·청구액을 실결제액에 포함했습니다.');
      rejected++;
    }
  }
  console.log('추가 미납·청구·납부 예정액 보류',rejected+'건');
})().catch(error=>{console.error(error);process.exitCode=1});
