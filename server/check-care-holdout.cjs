'use strict';
const assert=require('node:assert/strict');
const {sharp}=require('./app.cjs');

// 기존 판독 검사와 별개로 위치, 날짜, 금액, 글꼴과 촬영 조건을 고정한 비교용 가상 문서다.
// 종이에 이름·카드번호 등은 넣지 않으며, 이미지와 판독 값 모두 메모리에서만 사용한다.
const layouts=[
  ['Malgun Gothic','clinic','진료비 계산서','진료일','2023-04-27','수납금액','62,390원'],
  ['Gulim','pharmacy','약제비 영수증','조제일','2024-08-16','결제금액','13,750원'],
  ['Noto Sans KR','clinic','진료비 영수증','수납일','2025-03-31','납부한금액','84,200원'],
  ['Malgun Gothic Bold','pharmacy','약제비 계산서','결제일','2024-12-23','수납금액','7,460원'],
  ['Noto Sans KR Bold','card','카드매출전표','거래일','2025-07-19','결제금액','24,180원'],
  ['Batang','clinic','진료비 영수증','결제일자','2024-06-30','결제금액','38,540원'],
  ['Noto Serif KR','pharmacy','약제비 영수증','조제일','2025-02-28','수납금액','9,960원']
];
async function paper(layout,table,shade){
  const [font,,title,day,date,label,value]=layout,width=700,height=534;
  const gray=Buffer.alloc(width*height,245);
  async function print(text,x,y,size){
    const {data,info}=await sharp({text:{text,font:font+' '+size}}).greyscale().raw().toBuffer({resolveWithObject:true});
    for(let j=0;j<info.height;j++)for(let i=0;i<info.width;i++)
      gray[(j+y)*width+x+i]-=Math.round(data[j*info.width+i]*.85);
  }
  await print(title,165,64,40);
  const rows=[['진료비 총액','189,000원'],[day,date],['납부할 금액','95,000원'],[label,value]];
  for(const [n,[left,right]] of rows.entries()){
    await print(left,82,166+78*n,28);
    await print(right,363,164+78*n,32);
  }
  if(table){
    for(const x of [54,327,646])for(let y=139;y<=451;y++)gray[width*y+x]=50;
    for(let y=139;y<=451;y+=78)gray.fill(50,width*y+54,width*y+647);
  }
  if(shade)for(let i=0;i<gray.length;i++){
    const x=i%width,y=Math.floor(i/width);
    gray[i]=Math.round(gray[i]*(.52+.29*x/width+.19*y/height));
  }
  return {gray,raw:{width,height,channels:1}};
}
module.exports={layouts,paper};
if(require.main===module)(async()=>{
  const {analyzeReceipt}=await import('./care-ocr.mjs');
  let total=0,complete=0,correct=0,wrong=0;
  for(const [table,shade] of [[false,false],[false,true],[true,true]]){
    let group=0;
    for(const layout of layouts){
      const expected={kind:layout[1],date:layout[4],amount:Number(layout[6].replace(/\D/g,''))};
      const {gray,raw}=await paper(layout,table,shade);
      for(const angle of [0,-2.3,1.4,3.1]){
        const jpg=await sharp(gray,{raw}).rotate(angle,{background:'#eee'}).jpeg({quality:80}).toBuffer();
        const {data,info}=await sharp(jpg).greyscale().raw().toBuffer({resolveWithObject:true});
        const result=analyzeReceipt(data,info.width,info.height);
        // 실제 검수에서는 진료일이나 조제일을 결제일로 쓰면 안 된다. 기울기·빛·표를 바꿔 다시 검사한다.
        const payment=analyzeReceipt(data,info.width,info.height,true);
        if(['조제일','진료일'].includes(layout[3]))assert.equal(payment.date,null);
        if(payment.date!==null)assert.equal(payment.date,expected.date);
        let n=0;
        for(const key of Object.keys(expected)){
          if(result[key]===null||result[key]==='unknown')continue;
          if(result[key]===expected[key])n++;
          else wrong++;
        }
        if(n===3){complete++;group++}
        correct+=n;
        total++;
      }
    }
    console.log(table?'표와 그림자':shade?'그림자':'균일 조명',group+'/'+layouts.length*4);
  }
  console.log('별도 합성 문서 완전 판독',complete+'/'+total,'일치 항목',correct+'/'+(total*3),'오인식',wrong);
  assert.equal(wrong,0);
  assert.ok(complete>4&&correct>61,'보정 전의 판독 건수와 항목 수를 모두 넘어야 합니다. 한글 글꼴 설치 여부를 확인하세요.');
})().catch(e=>{console.error(e);process.exitCode=1});
