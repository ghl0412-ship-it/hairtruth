'use strict';
const {sharp}=require('./app.cjs');
const assert=require('node:assert/strict');

// 서버의 가상 영수증 도안과 별도로 PC에 설치된 글꼴로 인쇄물을 그린다.
// 실제 영수증 파일·개인정보를 읽거나 이미지를 파일로 기록하지 않는다.
const cases=[
  {font:'Malgun Gothic',title:'진료비 영수증',day:'수납일',date:'2025-12-31',label:'수납금액',value:'23,400원',kind:'clinic'},
  {font:'Noto Sans KR',title:'약제비 계산서',day:'조제일',date:'2026-03-18',label:'납부한금액',value:'8,100원',kind:'pharmacy'},
  {font:'Gulim',title:'진료비 계산서',day:'진료일',date:'2024.02.29',label:'결제금액',value:'156,700원',kind:'clinic'},
  {font:'Malgun Gothic Bold',title:'약제비 영수증',day:'결제일자',date:'2025-05-09',label:'결제금액',value:'19,900원',kind:'pharmacy'},
  {font:'Noto Sans KR Bold',title:'카드매출전표',day:'거래일',date:'2026-11-24',label:'결제금액',value:'52,600원',kind:'card'}
];
async function render({font,title,day,date,label,value},mode){
  const width=620,height=470,gray=new Uint8Array(width*height).fill(249);
  async function write(text,x,y,size){
    const {data,info}=await sharp({text:{text,font:font+' '+size}}).greyscale().raw().toBuffer({resolveWithObject:true});
    for(let j=0;j<info.height;j++)for(let i=0;i<info.width;i++){
      const pos=(j+y)*width+x+i;
      gray[pos]-=Math.round(data[j*info.width+i]*.89);
    }
  }
  await write(title,132,45,36);
  await write('가상 문서',44,126,22);
  await write(day,44,184,26);
  await write(date,323,184,29);
  await write(label,44,253,26);
  await write(value,323,253,29);
  await write('승인번호',44,324,25);
  await write('12345678',323,324,25);
  await write('시험용',44,393,22);
  if(mode==='table'){
    for(let y=160;y<380;y++)for(const x of [22,285,600])gray[y*width+x]=42;
    for(const y of [160,236,300,380])gray.fill(33,y*width+22,y*width+601);
  }
  if(mode==='photo'){
    for(let i=0;i<gray.length;i++)gray[i]=Math.round(gray[i]*(.65+.35*(i%width)/width));
  }
  const raw={width,height,channels:1};
  const png=await sharp(gray,{raw}).png().toBuffer();
  const image=mode!=='photo'?png:await sharp(png).rotate(.9,{background:'#eee'}).blur(.42).jpeg({quality:72}).toBuffer();
  const {data:pixels,info}=await sharp(image).greyscale().raw().toBuffer({resolveWithObject:true});
  return {image,pixels,width:info.width,height:info.height};
}
// 선택 검사. PC에 설치된 Windows OCR의 원문에서 각 항목을 찾아볼 수 있는지만
// 비교한다. 원문이나 사진을 출력·저장하지 않으며 서버 후보와 합치지 않는다.
function windowsRead(image,input){
  const source=require('node:fs').readFileSync(require('node:path').join(__dirname,'read.ps1'),'utf8');
  const result=require('node:child_process').spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',source],
    {input:image,windowsHide:true,timeout:12000,encoding:'utf8'});
  if(result.status!==0)throw Error('Windows 한글 문자 인식 사용 여부를 확인하세요.');
  const text=result.stdout.replace(/[ \t,]/g,'');
  return ['title','date','value'].every(k=>text.includes(input[k].replace(/[ ,]/g,'')));
}
async function run(){
  const {analyzeReceipt}=await import('./care-ocr.mjs');
  const useWindows=process.argv.includes('--windows');
  let correct=0,total=0,complete=0,windows=0;
  async function check(input,mode,compare){
    const expected={kind:input.kind,amount:Number(input.value.replace(/\D/g,'')),date:input.date.replaceAll('.','-')};
    const {image,pixels,width,height}=await render(input,mode);
    const summary=analyzeReceipt(pixels,width,height);
    let count=0;
    for(const field of Object.keys(expected)){
      const value=summary[field];
      if(value===null||value==='unknown')continue;
      assert.equal(value,expected[field],mode+' '+input.font+' '+field+' 오인식');
      count++;
    }
    correct+=count;total++;
    if(count===3)complete++;
    if(compare&&useWindows&&windowsRead(image,input))windows++;
  }
  for(const mode of ['print','table','photo']){
    for(const input of cases)await check(input,mode,true);
  }
  assert.ok(complete>0,'한글 인쇄 판독을 확인하세요. PC의 한글 글꼴 설치 여부도 확인하세요.');
  console.log('합성 인쇄·표·촬영본 3개 항목 모두 판독',complete+'/'+total,'개별 항목 일치',correct+'/'+(3*total),'나머지 보류');
  // 사진을 열자마자 채우는 금액 칸을 검사한다. 날짜와 옆 칸 숫자를 실제 금액으로 쓰면 안 된다.
  let skippedAmounts=0,normalAmounts=0;
  for(const input of cases){
    for(const value of ['20261225','20261225원','500 800','500 800원','500800원','500,800원']){
      const {pixels,width,height}=await render({...input,value},'print');
      const result=analyzeReceipt(pixels,width,height,true);
      if(value==='500800원'||value==='500,800원'){
        // 공백이 없는 정상 금액까지 전부 보류해서 검사가 통과하는 일을 막는다.
        if(result.amount!==null){assert.equal(result.amount,500800);normalAmounts++}
      }else{
        assert.equal(result.amount,null,input.font+' '+value+'을 한 금액으로 읽었습니다.');
        skippedAmounts++;
      }
    }
  }
  assert.ok(normalAmounts>0);
  console.log('날짜와 두 숫자를 금액 후보에서 제외',skippedAmounts+'건, 정상 금액 일치',normalAmounts+'건');
  if(useWindows)console.log('Windows 원문에서 정답 문자열 3개 모두 발견',windows+'/'+total,'(서버 판독과 별개)');
  if(process.argv.includes('--cross')){
    correct=total=complete=0;
    const values=['28,300원','14,500원','17,890원','36,500원','40,020원'];
    for(const mode of ['print','photo'])for(const font of [...cases.map(item=>item.font),'Batang','Noto Serif KR']){
      for(const [i,item] of cases.entries())await check({...item,font,value:values[(i+4)%5]},mode,false);
    }
    console.log('서체·내용 교차 검사 3개 항목 모두 판독',complete+'/'+total,'개별 항목 일치',correct+'/'+(3*total),'나머지 보류');
    let skipped=0;
    const excluded=['납부할 금액','납부할금액','총진료비','진료비 총액','환자부담 총액','환자부담총액','본인부담금','진료비','카드번호','수납 전 금액'];
    for(const mode of ['print','photo'])for(const input of cases)for(const label of excluded){
      const {pixels,width,height}=await render({...input,label},mode);
      assert.equal(analyzeReceipt(pixels,width,height).amount,null,label+'을 납부액으로 오인');
      skipped++;
    }
    console.log('진료비 총액·납부 예정액 등 오인 방지 검사 통과',skipped+'건');
  }
}
// 새 판독기도 같은 합성 문서로 비교한다. 사용자의 실제 파일을 가져오지 않는다.
module.exports={cases,render};
if(require.main===module)run().catch(e=>{console.error(e);process.exitCode=1});
