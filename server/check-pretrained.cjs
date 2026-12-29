'use strict';
// 실제 회원 자료를 받지 않는다. 서로 다른 글꼴로 만든 가상 영수증에서만 두 판독 결과를 비교한다.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {receiptCandidates,selectedCandidate}=require('./ocr-evidence.cjs');
const {cases,render}=require('./check-care-print.cjs');
const {buildOcr}=require('./ocr-bundle.cjs');
const paths=[__dirname,path.join(require('node:os').homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','node')];
const {chromium}=require(require.resolve('playwright',{paths}));

async function check(){
  const day='2026-12-28';
  const text=(name,value,score=94)=>[5,1,1,1,name,1,0,0,120,36,score,value].join('\t');
  const read=(...lines)=>receiptCandidates(lines.join('\n'),day);
  const paid=text(1,'납부한 금액 23,720원');
  const good=text(2,'결제일 2024.02.29');
  assert.deepEqual(read(paid,good),{amount:23720,day:'2024-02-29'});
  // 줄 안에 여러 값이 있거나 금액이 충돌하면 선택하지 않는다.
  for(const s of ['청구금액 12000','진료비총액 12000','승인번호 12345678','납부할 금액 12000','결제금액 12,50원',
    '수납금액 1,000원 2,000원','미납금액 5000','환불금액 3000','결제금액 -500원'])assert.equal(read(text(1,s)).amount,null);
  for(const s of ['조제일 2025-03-29','진료일 2025.05.29','결제일 2025-02-29','승인일 2030-11-01'])assert.equal(read(text(1,s)).day,null);
  assert.equal(read(paid,text(2,'수납금액 8000')).amount,null);
  assert.equal(read(good,text(3,'결제일 2025-04-03')).day,null);
  assert.equal(read(text(1,'결제금액 12500원',31)).amount,null);
  // 같은 줄 안에서 따로 읽은 숫자 두 개와 한 번에 읽은 ‘500 800’을 모두 시험한다.
  const cells=(...words)=>words.map(word=>text(1,word)).join('\n');
  for(const row of [cells('결제금액','500','800'),text(1,'결제금액 500 800원'),text(1,'결제금액 ５００　８００')])
    assert.deepEqual(read(row,good),{amount:null,day:'2024-02-29'});
  assert.equal(read(cells('납부한','금액','23,','720','원')).amount,23720);
  // 날짜 여덟 자리는 보류하되 천 단위 쉼표가 있는 금액은 원래대로 읽는다.
  assert.equal(read(text(1,'결제금액 20261225')).amount,null);
  assert.equal(read(text(1,'결제금액 20240229원')).amount,null);
  assert.equal(read(text(1,'결제금액 20,261,225원')).amount,20261225);
  // 실제 문서 형식에서 자주 함께 적히는 수납시간, 납부할 돈, 이미 낸 돈도 따로 검사한다.
  assert.deepEqual(read(text(1,'수납시간 2025.12.31. 10:00:59'),text(2,'⑰ 납부한 금액 합계 12,500')),
    {amount:12500,day:'2025-12-31'});
  assert.equal(read(text(1,'승인일시 2025-12-31 24:70')).day,null);
  assert.equal(read(text(1,'수납일시 2025-12-31 8:30')).day,null);
  // 월과 일이 한 자리인 표기, 평년 2월 29일, 혼합된 구분자와 미래 날짜를 비교한다.
  for(const value of ['2025.3.7.','2025-3-07','2025년 3월 7일','2025년 3월 7일 09:21']){
    assert.equal(read(text(1,'수납시간 '+value)).day,'2025-03-07');
  }
  for(const value of ['2025년 2월 29일','2025-3.7','2025/00/07','2025.2.31','2025년 3원 7일','2029-4-1']){
    assert.equal(read(text(1,'수납시간 '+value)).day,null);
  }
  const selectedDay=(...values)=>selectedCandidate(values.map(v=>text(1,v)),'day',day).day;
  assert.equal(selectedDay('2025년 3월 7일','2025-03-07'),'2025-03-07');
  // 보정한 사본이 두 번 일치해도 원래 읽은 값과 다르거나 진료일 표시가 있으면 보류한다.
  assert.equal(selectedDay('2025.3.8','','','2025.3.7','2025.3.7',''),null);
  assert.equal(selectedDay('조제일 2025.3.7','','','2025.3.7','2025.3.7',''),null);
  assert.deepEqual(read(paid,good,text(3,'결제 취소')),{amount:null,day:null});
  assert.equal(read(text(1,'이미 납부한 금액 33,400원'),text(2,'납부할 금액 8,000원')).amount,null);
  const chosen=(...values)=>selectedCandidate(values.map(value=>text(1,value)),'amount',day).amount;
  assert.equal(chosen('29.500','29,500','29,500원'),29500);
  assert.equal(chosen('29.500','29,500','28,500'),null);
  assert.equal(chosen('혹시','2000',''),null);
  assert.equal(chosen('20250101','20250101'),null);
  // 다른 크기에서 숫자가 붙어 보이더라도 한 번이라도 나뉘면 검수자에게 맡긴다.
  assert.equal(chosen('500 800','500 800','500 800'),null);
  assert.equal(chosen('500 800','500800','500800'),null);
  assert.equal(selectedCandidate([cells('500','800'),text(1,'500800'),text(1,'500800')],'amount',day).amount,null);
  assert.equal(chosen('500,800','500,800원','500,800'),500800);
  // 보정 전후 같은 크기만 두 번 맞거나 다른 값이 하나라도 보이면 손으로 대조한다.
  assert.equal(chosen('52,820','','','52,820','',''),null);
  assert.equal(chosen('52,820','','','','52,820',''),52820);
  assert.equal(chosen('52,820','52,820','','52,820','','52,320'),null);
  assert.equal(chosen('52,820','52,820','','52 820','',''),null);
  assert.equal(chosen('1,000.00','1,000.00'),null);
  assert.equal(selectedCandidate([good,good],'day',day).day,null);
  assert.equal(selectedCandidate([text(1,'2024/02/29'),text(1,'2024.02.29')],'day',day).day,'2024-02-29');
  console.log('PASS 납부 예정·총액·승인번호·비용 충돌·조제일·틀린 날짜·불확실한 숫자 보류');

  // 원본 파일 대조 후 실행한다. 사진과 인식한 글을 디스크에 남기지 않는다.
  assert.ok(buildOcr().includes('receiptCandidates'));
  const core=await require('./vendor/ocr/tesseract-core-lstm.wasm.js')({print:()=>{},printErr:()=>{}});
  core.FS.writeFile('/kor.traineddata',fs.readFileSync(path.join(__dirname,'vendor','ocr','kor.traineddata')));
  const api=new core.TessBaseAPI();
  const {analyzeReceipt}=await import('./care-ocr.mjs');
  let total=0,amounts=0,dates=0,possible=0,more=0,wrong=0;
  let initialAmount=0,initialDay=0,extraDay=0;
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    // 실제 검수창과 같은 코드로 확대한다. 이 탭에는 외부 주소나 실제 사진이 없다.
    const page=await browser.newPage();
    await page.route('**/*',route=>route.abort());
    await page.addScriptTag({path:path.join(__dirname,'review-reader.js')});
    assert.equal(api.Init(null,'kor',1,null),0);
    api.SetVariable('tessedit_pageseg_mode','6');
    api.SetVariable('user_defined_dpi','220');
    const values=['28,300원','14,500원','17,890원','36,500원','40,020원'];
    for(const mode of ['print','photo'])for(const font of [...cases.map(c=>c.font),'Batang','Noto Serif KR']){
      for(const [i,c] of cases.entries()){
        const item={...c,font,value:values[(i+4)%5]};
        const {image,pixels,width,height}=await render(item,mode);
        const before=analyzeReceipt(pixels,width,height,true);
        if(['조제일','진료일'].includes(c.day))assert.equal(before.date,null);
        // 첫 판독부터 맞은 항목은 추가로 찾은 건수에 포함하지 않는다.
        if(before.amount!=null){
          assert.equal(before.amount,Number(item.value.replace(/\D/g,'')));
          initialAmount++;
        }
        if(before.date!=null){
          assert.equal(before.date,c.date.replaceAll('.','-'));
          initialDay++;
        }
        const png=await page.evaluate(async encoded=>{
          const bytes=Uint8Array.from(atob(encoded),ch=>ch.charCodeAt(0));
          const picture=await createImageBitmap(new Blob([bytes]));
          try{
            const out=new Uint8Array(await readingCopy(picture));
            let text='';
            for(let i=0;i<out.length;i+=8192)text+=String.fromCharCode(...out.subarray(i,i+8192));
            return btoa(text);
          }finally{picture.close()}
        },image.toString('base64'));
        core.FS.writeFile('/input',Buffer.from(png,'base64'));
        assert.equal(api.SetImageFile(1,0),0);
        assert.equal(api.Recognize(null),0);
        const result=receiptCandidates(api.GetTSVText(0),day);
        total++;
        if(result.amount!=null){
          if(result.amount!==Number(item.value.replace(/\D/g,'')))wrong++;
          else {amounts++;if(before.amount==null)more++}
        }
        const eligible=['수납일','결제일자','거래일'].includes(c.day);
        if(eligible)possible++;
        if(result.day!=null){
          if(!eligible||result.day!==c.date.replaceAll('.','-'))wrong++;
          else {dates++;if(before.date==null)extraDay++}
        }
      }
    }
  }finally{await browser.close();api.End()}
  console.log('합성 문서',total,'장, 납부액 일치',amounts,'기존 빈칸 추가 확인',more,'수납일 일치',dates+'/'+possible,'다른 값',wrong);
  console.log('첫 판독 → 다시 읽기까지 포함한 일치 건수', '납부액',initialAmount,'→',initialAmount+more,'결제일',initialDay,'→',initialDay+extraDay);
  assert.equal(wrong,0);
  assert.ok(amounts>0&&dates>0&&more>0);
}
check().catch(e=>{console.error('인식 보조 점검 실패',e.name,e.stack?.match(/check-pretrained\.cjs:\d+/)?.[0]);process.exitCode=1});
