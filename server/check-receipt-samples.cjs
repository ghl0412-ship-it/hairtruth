'use strict';
// 숭실대 공개 보험 안내서의 비용표 3장과 수납시간 부분 2개만 읽는다.
// https://small.ssu.ac.kr/api/resource/download/7584 (13쪽, 10쪽, 15쪽)
// 이 검사는 별도 보관한 공개 조각만 허용한다. 외부 주소나 개인 파일을 인자로 받지 않는다.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {openReal}=require('./real-receipt.cjs');
const {readArea,checkColumn}=require('./check-public-receipts.cjs');

// 금액과 좌표는 검증 프로그램에만 있다. 회원·검수 화면에는 파일 내용만 전달한다.
// 숫자를 한 번 누른 뒤 판독이 보류될 경우에만 ‘원’을 빼고 다시 드래그한다.
const samples=[
  {name:'녹색 약국 표',file:'green-ssu',w:208,area:[155,144,52,13],digits:[159,144,38,13],
    value:'52,820원',hash:'8c1a1bdcefddbd7b75702fa5bd134bbb3f0ee39a9a324dbd38f82fca795ebb8d'},
  {name:'분홍색 약국 표',file:'pink-ssu',w:200,area:[120,154,61,19],digits:[124,154,46,16],
    value:'21,430원',hash:'c0f44d74322ee6012dc77be6ad0683754fc8581603b8ac5c5ada66d370430b0a'},
  {name:'흐린 약국 표',file:'plain-ssu',w:263,area:[216,137,45,14],digits:[216,137,45,14],
    value:'16,500원',hash:'938f76df97acf12ac88326020e1d85a475b201aea64f17fb6e10c54c367f2fbc'},
  {name:'10쪽 수납시간',file:'dec-label',w:443,area:[215,91,148,18],day:true,
    value:'2019-12-26',hash:'6dbcf7556af9c4c3268c6637516c0db7d7c2aac9866fc4c5228e59710afcdc78'},
  {name:'15쪽 수납시간',file:'nov-label',w:452,area:[206,89,151,19],day:true,
    value:'2019-11-28',hash:'6f8aab10645723050ec5c54e202623798e60868ee19189f9ddcfd8c19b09e2c4'}
];
function example(item){
  const file=path.join(__dirname,'..','..','work','ht-field-sources',item.file+'.png');
  if(!fs.existsSync(file))throw Error('이 PC에 별도로 보관한 공개 비용표가 필요합니다.');
  const buffer=fs.readFileSync(file);
  assert.equal(crypto.createHash('sha256').update(buffer).digest('hex'),item.hash,'공개 자료 확인값 불일치');
  return {name:'public.png',mimeType:'image/png',buffer};
}

async function check(){
  const t=await openReal({viewport:{width:1380,height:980}});
  const p=t.page;
  let amounts=0,dates=0;
  try{
    for(const item of samples){
      const area={...item,h:200};
      await p.setInputFiles('#file',example(item));
      await p.waitForSelector('#work:visible');
      if(!item.day)await checkColumn(p,area);
      await p.click('#readKorean');
      await p.waitForSelector('#readKorean:enabled',{timeout:37000});
      const whole=await p.innerText('.readTools span');
      // 수납시간 사진에서 금액이 나오거나 비용표에 없는 날짜를 제안해도 실패다.
      const auto=whole==='후보 '+item.value;
      if(!auto)assert.match(whole,/^읽기 어려워요/);
      let result=await readArea(p,area,!!item.day,true);
      let how='한 번 누름';
      const expected='선택한 숫자 '+item.value;
      // 수납시간을 누른 뒤와 직접 드래그한 뒤 같은 날을 제안해야 한다. 아직 입력은 비어 있다.
      if(item.day){
        assert.equal(result,expected);
        assert.equal(await p.inputValue('#reviewMonth'),'');
        result=await readArea(p,area,true,false);
        assert.equal(result,expected);
        how='한 번 누름·드래그 일치';
      }
      if(result!==expected){
        assert.match(result,/^(부분 읽기를 다시|숫자가 불분명|줄을 찾지 못했어요)/);
        result=await readArea(p,{...area,area:item.digits||area.area},!!item.day,false);
        how='숫자 드래그';
      }
      assert.equal(await p.inputValue('#total'),'');
      assert.equal(await p.inputValue('#reviewMonth'),'');
      assert.equal(await p.isChecked('#checked'),false);
      assert.ok(await p.isVisible('.readSnippet'));
      if(result===expected){
        await p.click('#applyKorean');
        if(item.day)dates++;else amounts++;
        assert.equal(await p.inputValue('#total'),item.day?'':item.value.slice(0,-1));
        assert.equal(await p.inputValue('#reviewMonth'),item.day?item.value.slice(0,7):'');
      }else{
        // 판독이 안 된 항목을 사람이 옮겨 적어도 자동 성공에는 포함하지 않는다.
        assert.match(result,/^숫자가 불분명/);
        assert.ok(await p.isHidden('#applyKorean'));
        how='보류';
        if(item.day)await p.fill('#reviewMonth',item.value.slice(0,7));
        else await p.fill('#total',item.value.replace(/\D/g,''));
        assert.ok(await p.isVisible('.readSnippet'));
      }
      assert.ok(await p.isDisabled('#complete'));
      console.log('PASS',item.name,'전체',auto?'일치':'보류','부분',how);
      await p.click('#discard');
      assert.ok(await p.isHidden('.readSnippet'));
      assert.equal(await p.inputValue('#reviewMonth'),'');
      assert.equal(await p.inputValue('#total'),'');
    }
    assert.equal(t.attempted(),0);
    console.log('공개 약국 표 금액',amounts+'/3, 수납 날짜',dates+'/2, 외부 요청 0건');
    assert.ok(amounts>=2,'새 약국 표의 숫자 인식이 이전보다 줄었습니다.');
    // 표 선과 겹친 날짜가 사라지거나 다른 값으로 바뀌면 정상 통과로 세지 않는다.
    assert.equal(dates,2,'한글 수납시간 두 곳의 결제일을 다시 확인하세요.');
  }finally{await t.browser.close()}
}
check().catch(error=>{
  console.error('공개 자료 추가 검사 실패',error.name,error.message.slice(0,135),
    error.stack?.match(/check-receipt-samples\.cjs:\d+/)?.[0]);
  process.exitCode=1;
});
