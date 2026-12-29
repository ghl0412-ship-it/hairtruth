// 공개 회원판과 같은 입력·판독 규칙을 쓰되 접수나 승인 요청을 보내는 기능은 두지 않는다.
const $=id=>document.getElementById(id);
function node(tag,content='',cls=''){
  const element=document.createElement(tag);
  element.textContent=content;
  element.className=cls;
  return element;
}
const won=amount=>amount.toLocaleString('ko-KR')+'원';
const canvas=$('evidence'),editor=maskPhoto(canvas),viewer=document.querySelector('.evidenceBox');
let caseData=null,generation=0,timeout,covering=false;
const money=$('total'),month=$('reviewMonth');
month.max=new Date(Date.now()+9*3600000).toISOString().slice(0,7);
function readAmount(){
  const value=money.value.trim();
  return /^(?:[1-9]\d{0,8}|[1-9]\d{0,2}(?:,\d{3}){1,2})$/.test(value)?Number(value.replaceAll(',','')):null;
}
function checkCosts(){
  const amount=readAmount();
  const valid=/^20\d\d-(0[1-9]|1[0-2])$/.test(month.value)&&month.value<=month.max;
  const safe=caseData&&!document.hidden&&Date.now()<caseData.until&&amount&&valid&&!editor.active()&&!covering;
  $('decisionError').textContent=money.value&&!amount?'납부액을 원 단위 숫자로 입력하세요.':
    month.value&&!valid?'사진에 찍힌 결제 월을 확인하세요.':'';
  $('checked').disabled=!safe;
  if(!safe)$('checked').checked=false;
  $('complete').disabled=!safe||!$('checked').checked;
}
function maskMode(on){
  covering=on;
  editor.setEditable(on);
  // 가리는 도중에는 가리기 직전의 숫자가 다시 표시되지 않게 한다.
  if(on||!caseData)reader.reset(true);
  else if($('cover').getAttribute('aria-pressed')==='true')reader.reset(false);
  $('cover').setAttribute('aria-pressed',String(on));
  $('cover').textContent=on?'가리기 끝':'가리기';
  $('warning').textContent=on?'가릴 곳을 드래그하세요. 잘못 가렸다면 사진을 다시 선택하세요.':'';
  if(on)$('checked').checked=false;
  checkCosts();
}
function localWorker(){
  // 인식 엔진과 한글 학습 자료가 이미 이 창에 들어 있다. 인터넷 주소를 요청하지 않는다.
  const bytes=Uint8Array.from(atob(offlineSource),char=>char.charCodeAt(0));
  const url=URL.createObjectURL(new Blob([bytes],{type:'text/javascript'}));
  try{return new Worker(url)}finally{URL.revokeObjectURL(url)}
}
const reader=createReceiptReader($('edit'),money,month,{
  worker:localWorker,
  selecting:on=>{if(on)maskMode(false)}
});
$('readKorean').textContent='사진 읽기';
function zoom(enabled){
  viewer.classList.toggle('zoom',enabled);
  viewer.scrollTo(0,0);
  $('zoom').setAttribute('aria-pressed',String(enabled));
  $('zoom').textContent=enabled?'원래 크기':'확대';
  // 가릴 곳이나 날짜를 직접 고르고 있을 때 사진의 위치를 임의로 바꾸지 않는다.
  if(enabled&&!covering&&($('chooseReading').hidden||$('pickReadDay').getAttribute('aria-pressed')!=='true')){
    focusReceiptColumn(canvas,viewer);
  }
}
// 입력 도중 사진이 바뀌거나 시간이 지나면 늦게 도착한 결과도 버린다.
function forgetPhoto(note=''){
  generation++;
  clearTimeout(timeout);
  caseData=null;
  reader.reset(true);
  drawPhoto(canvas,null);
  money.value=month.value=$('file').value='';
  $('checked').checked=false;
  $('work').hidden=true;
  $('start').hidden=false;
  $('choose').disabled=false;
  zoom(false);
  maskMode(false);
  $('message').textContent=note;
}
function pick(){
  forgetPhoto();
  $('file').click();
}
$('choose').onclick=$('change').onclick=pick;
$('file').onchange=async()=>{
  const file=$('file').files[0];
  forgetPhoto();
  if(!file||document.hidden)return;
  const turn=generation;
  $('choose').disabled=true;
  $('message').textContent='이 PC에서 사진을 준비하고 있어요.';
  let photo;
  try{
    photo=await preparePhoto(file,{large:true});
    if(turn!==generation||document.hidden)return;
    drawPhoto(canvas,photo);
    caseData={until:Date.now()+300000};
    $('work').hidden=false;
    $('start').hidden=true;
    $('message').textContent='';
    $('warning').textContent=editor.warnings(photo).join(' ');
    reader.reset(false);
    checkCosts();
    timeout=setTimeout(()=>forgetPhoto('5분이 지나 사진과 입력값을 지웠어요.'),300000);
  }catch(error){
    if(turn===generation)forgetPhoto(error.photoHint||'사진을 열지 못했어요. JPG 또는 PNG 사본을 선택하세요.');
  }finally{photo?.pixels.fill(0)}
};
$('zoom').onclick=()=>zoom(!viewer.classList.contains('zoom'));
$('cover').onclick=()=>{
  reader.reset(false);
  maskMode(!covering);
};
$('rotate').onclick=()=>{maskMode(false);editor.rotate();zoom(false)};
// 가리기 시작과 동시에 예전 후보를 폐기하고, 가린 부분은 원래대로 되돌리지 않는다.
canvas.addEventListener('maskstart',()=>{
  reader.reset(true);
  $('checked').checked=false;
  $('complete').disabled=true;
});
for(const name of ['change','maskcancel'])canvas.addEventListener(name,()=>{
  if(!caseData)return;
  reader.reset(covering);
  checkCosts();
});
for(const field of [money,month])field.addEventListener('input',()=>{
  $('checked').checked=false;
  checkCosts();
});
money.onblur=()=>{if(readAmount())money.value=readAmount().toLocaleString('ko-KR')};
$('checked').onchange=checkCosts;
$('complete').onclick=()=>{
  checkCosts();
  if(!$('complete').disabled)forgetPhoto('확인을 마쳤어요. 사진과 입력값을 이 창에서 지웠어요.');
};
$('discard').onclick=()=>forgetPhoto('사진과 입력값을 이 창에서 지웠어요.');
document.addEventListener('visibilitychange',()=>{if(document.hidden)forgetPhoto()});
window.addEventListener('pagehide',()=>forgetPhoto());
window.addEventListener('pageshow',()=>{if(caseData&&Date.now()>=caseData.until)forgetPhoto()});
// 파일을 끌어와 실수로 브라우저가 원본을 새 탭에서 열지 않게 한다.
for(const event of ['dragover','drop','contextmenu'])document.addEventListener(event,e=>e.preventDefault());
forgetPhoto();
