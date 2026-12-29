'use strict';
const $=id=>document.getElementById(id);
const channel=new BroadcastChannel('hairtruth-local-account');
let username=null, signup=false, epoch=0, sequence=0, generation=0, previewURL, pending;
const old=()=>new DOMException('화면 변경','AbortError');
function tell(text,error=false){
  $('message').textContent=text;
  $('message').classList.toggle('error',error);
  if(text)$('message').focus();
}
function run(action){
  return async event=>{
    event?.preventDefault();
    const control=event?.submitter||event?.currentTarget;
    if(control)control.disabled=true;
    try{await action()}catch(e){
      if(e.name!=='AbortError')tell(e instanceof TypeError?'서버 연결을 확인하세요.':e.message,true);
    }finally{
      if(control)control.disabled=false;
      updateSend();
    }
  };
}
// 탭 사이에는 변경 사실만 전달한다. 계정과 사진은 서버에 새로 확인한다.
async function api(route,method='GET',payload){
  const ticket=epoch;
  const headers={'X-HairTruth':'local'};
  if(username&&route!=='me')headers['X-Viewer']=username;
  let body;
  if(payload instanceof File){
    headers['Content-Type']=payload.type;
    headers['X-Consent']='local-synthetic-v1';
    body=payload;
  }else if(payload){
    headers['Content-Type']='application/json';
    body=JSON.stringify(payload);
  }
  const response=await fetch('/api/'+route,{method,headers,body,cache:'no-store'});
  const data=await response.json();
  if(ticket!==epoch)throw old();
  if(!response.ok){
    if(response.status===401&&(route.startsWith('receipts')||route==='inbox'))await refresh(true);
    const error=new Error(data.error);
    error.status=response.status;
    throw error;
  }
  return data;
}
function reveal(show){
  for(const id of ['password','confirm'])$(id).type=show?'text':'password';
  $('showPass').textContent=show?'숨기기':'보기';
  $('showPass').setAttribute('aria-pressed',String(show));
}
$('showPass').onclick=()=>reveal($('password').type==='password');
function feedback(){
  const p=$('password').value,c=$('confirm').value;
  const valid=p.length>=15&&!!p.trim();
  const match=!signup||!c||p===c;
  $('feedback').textContent=p||c?(valid?'길이 충족':'15자 이상 입력하세요. 공백만 사용할 수 없어요.')+
    (signup&&c?(match?' · 비밀번호 일치':' · 비밀번호 불일치'):''):'';
  $('feedback').classList.toggle('error',!valid||!match);
  $('confirm').setCustomValidity(match?'':'비밀번호가 일치하지 않습니다.');
}
$('password').oninput=$('confirm').oninput=feedback;
function mode(next){
  signup=next;
  $('repeat').hidden=$('notice').hidden=!signup;
  $('confirm').required=signup;
  $('confirm').value=$('password').value='';
  $('password').autocomplete=signup?'new-password':'current-password';
  $('submit').textContent=signup?'가입하기':'로그인';
  $('signup').setAttribute('aria-pressed',String(signup));
  $('login').setAttribute('aria-pressed',String(!signup));
  reveal(false);
  feedback();
  tell('');
}
function settings(open){
  $('settings').hidden=!open;
  $('inbox').hidden=open;
  $('manage').textContent=open?'접수 내역':'계정 관리';
  $('current').value='';
  document.querySelector('details').open=false;
}
$('manage').onclick=()=>settings($('settings').hidden);
function closeDelete(){
  pending=null;
  $('deletion').close();
  $('deleteTime').textContent='';
  $('deletion').querySelector('img').removeAttribute('src');
}
function clearPhotos(){
  clearDesk();
  closeDelete();
  $('list').querySelectorAll('img').forEach(img=>img.remove());
  $('list').querySelectorAll('[data-view]').forEach(btn=>btn.textContent='사진 보기');
}
function resetUpload(){
  generation++;
  $('upload').reset();
  $('preview').hidden=true;
  $('preview').querySelector('img').removeAttribute('src');
  if(previewURL)URL.revokeObjectURL(previewURL);
  previewURL=null;
  updateSend();
}
function updateSend(){
  $('send').disabled=!previewURL||$('preview').hidden||!$('consent').checked||$('upload').dataset.busy==='yes';
}
function display(name){
  epoch++;
  sequence++;
  username=name;
  clearPhotos();
  resetUpload();
  $('guest').hidden=!!name;
  $('member').hidden=!name;
  $('who').textContent=name?name+' 님':'';
  $('list').replaceChildren();
  $('auth').reset();
  settings(false);
  mode(false);
}
let latest=0;
async function refresh(force=false){
  const turn=++latest;
  if(force)display(null);
  try{
    const me=await api('me');
    if(turn!==latest)return;
    if(force||me.username!==username||(!me.username&&$('guest').hidden)){
      display(me.username);
      if(username)await list();
    }else if(username&&!document.hidden){
      if(!me.reviewer)clearDesk();
      else if($('desk').hidden)await loadQueue();
    }
  }catch(e){
    if(e.name!=='AbortError'&&turn===latest){
      display(null);
      tell('연결이 끊겼습니다. 서버를 확인한 뒤 새로고침하세요.',true);
    }
  }finally{
    if(turn===latest&&!document.hidden)document.body.classList.remove('locked');
  }
}
channel.onmessage=()=>refresh(true);
function changed(name){
  display(name);
  channel.postMessage('changed');
}
window.addEventListener('pagehide',()=>display(null));
window.addEventListener('pageshow',()=>refresh(true));
document.addEventListener('visibilitychange',()=>{
  if(document.hidden){
    document.body.classList.add('locked');
    clearPhotos();
    reveal(false);
  }else refresh();
});
window.addEventListener('focus',()=>refresh());
$('signup').onclick=()=>mode(true);
$('login').onclick=()=>mode(false);
$('auth').onsubmit=run(async()=>{
  const joining=signup;
  const credentials={username:$('username').value,password:$('password').value};
  let member;
  try{member=await api(joining?'signup':'login','POST',credentials)}
  catch(e){
    if(joining&&e.status===409)throw Error('이미 사용 중인 아이디입니다. 다른 아이디를 입력하세요.');
    throw e;
  }
  // 실행 중인 이전 시험 서버는 가입 응답에 세션이 없어 한 번 더 로그인한다.
  if(joining&&!member.username)member=await api('login','POST',credentials);
  changed(member.username);
  await list();
  tell(joining?'가입이 완료되어 로그인했습니다.':'로그인했습니다.');
});
$('logout').onclick=run(async()=>{
  await api('logout','POST');
  changed(null);
  tell('로그아웃했습니다.');
});
$('withdraw').onsubmit=run(async()=>{
  if(!confirm('계정과 모든 영수증이 삭제됩니다. 계속할까요?'))return;
  await api('withdraw','POST',{username,password:$('current').value});
  changed(null);
  tell('계정과 접수 내역을 삭제했습니다.');
});
// 외부 파일을 고르지 않고도 접수 과정을 확인할 수 있게 시험 이미지를 만든다.
$('sample').onclick=run(async()=>{
  if($('photo').hidden){
    const ticket=epoch;
    const result=await fetch('/sample.png',{cache:'no-store'});
    if(!result.ok)throw Error('가상 이미지를 불러오지 못했습니다.');
    const blob=await result.blob();
    if(ticket===epoch)preview(new File([blob],'가상영수증.png',{type:'image/png'}));
    return;
  }
  const sheet=document.createElement('canvas');
  sheet.width=640;
  sheet.height=760;
  const pen=sheet.getContext('2d');
  pen.fillStyle='#f5f0e8';
  pen.fillRect(0,0,640,760);
  pen.fillStyle='#1a1a1a';
  pen.font='bold 32px sans-serif';
  pen.fillText('헤어트루스  ·  가상 영수증',48,88);
  pen.font='32px "Malgun Gothic", sans-serif';
  pen.fillText('접수 시험용   /   실제 결제 내역 아님',48,155);
  pen.fillText('가상 기관     테스트 의원',48,320);
  pen.fillText('가상 금액 10,000원',48,390);
  pen.fillText('가상 날짜 2026-01-15',48,460);
  pen.fillText('실제 후기 인증 불가',48,640);
  const turn=++generation;
  sheet.toBlob(blob=>{
    if(turn!==generation)return;
    if(!blob)return tell('가상 자료 생성에 실패했습니다.',true);
    preview(new File([blob],'가상영수증.png',{type:'image/png'}));
  });
});
// 새 사진을 선택할 때는 이전 사진과 동의를 함께 폐기한다.
function preview(file){
  resetUpload();
  tell('');
  if(!file)return;
  if(!['image/jpeg','image/png'].includes(file.type)||file.size>5242880)
    return tell('5MB 이하의 JPG 또는 PNG 사진을 선택하세요.',true);
  const files=new DataTransfer();
  files.items.add(file);
  $('photo').files=files.files;
  const img=$('preview').querySelector('img');
  const turn=generation;
  previewURL=URL.createObjectURL(file);
  img.onload=()=>{
    if(turn!==generation)return;
    if(img.naturalWidth*img.naturalHeight>20000000)return img.onerror();
    $('preview').hidden=false;
    updateSend();
  };
  img.onerror=()=>{
    if(turn!==generation)return;
    resetUpload();
    tell('2천만 화소 이하의 정상 이미지를 선택하세요.',true);
  };
  img.src=previewURL;
}
$('clear').onclick=()=>resetUpload();
$('photo').onchange=()=>preview($('photo').files[0]);
$('consent').onchange=updateSend;
$('upload').onsubmit=run(async()=>{
  const file=$('photo').files[0];
  if(!file||!$('consent').checked||$('preview').hidden)throw Error('미리보기와 동의를 확인하세요.');
  $('upload').dataset.busy='yes';
  const ticket=epoch,selection=generation;
  let duplicate=false,created,sending=false,unconfirmed=false;
  try{
    const me=await api('me');
    if(me.username!==username)return refresh(true);
    // 로그인 확인 중 사용자가 선택을 취소했거나 목록 오류로 초기화됐다면 전송하지 않는다.
    if(selection!==generation||!$('consent').checked||$('photo').files[0]!==file)return;
    sending=true;
    const result=await api('receipts','POST',file);
    if(!result?.id)throw Error('접수 번호를 확인할 수 없습니다.');
    created=result.id;
  }catch(e){
    if(ticket!==epoch||e.name==='AbortError')return;
    if(e.status===409&&e.message.includes('이미 접수'))duplicate=true;
    // 저장 직후 응답만 끊길 수도 있다. 자동으로 다시 보내거나 성공으로 단정하지 않는다.
    else if(sending&&(!e.status||e.status>=500))unconfirmed=true;
    else throw e;
  }finally{
    $('upload').dataset.busy='no';
  }
  if(ticket!==epoch)return;
  if(selection===generation)resetUpload();
  channel.postMessage('receipts');
  try{await list(created)}catch(e){
    if(ticket!==epoch||e.name==='AbortError')return;
    if(unconfirmed)return tell('접수 여부를 확인하지 못했어요. 다시 보내기 전에 연결이 복구되면 내 접수 내역을 새로고침하세요.',true);
    if(created)return tell('접수는 완료됐지만 목록을 불러오지 못했어요. 내 접수 내역을 새로고침하세요.',true);
    throw e;
  }
  if(unconfirmed)return tell('접수 응답을 받지 못했어요. 다시 보내기 전에 아래 내역을 확인하세요.',true);
  tell(duplicate?'이미 접수한 사진입니다. 아래 내 접수 내역에서 확인하세요.':'비공개 접수 완료 · 내 접수 내역에 추가했습니다.',duplicate);
  $('list').scrollIntoView({block:'nearest'});
});
const date=value=>new Date(value).toLocaleString('ko-KR');
function countdown(){
  for(const article of $('list').querySelectorAll('article')){
    const remaining=Math.ceil((Number(article.dataset.expires)-Date.now())/60000);
    if(remaining<=0){
      if(pending?.id===article.dataset.id)closeDelete();
      article.remove();
      if(!$('list').childElementCount)$('list').textContent='접수한 영수증이 없습니다.';
    }else{
      article.querySelector('small').textContent='보관 만료까지 '+Math.floor(remaining/60)+'시간 '+remaining%60+'분';
    }
  }
}
function action(text,fn){
  const btn=document.createElement('button');
  btn.textContent=text;
  btn.onclick=fn;
  return btn;
}
function showDelete(row,url){
  pending=row;
  $('deleteTime').textContent=date(row.created)+' 접수';
  const img=$('deletion').querySelector('img');
  $('remove').disabled=true;
  img.onload=()=>{if(pending===row)$('remove').disabled=false};
  img.onerror=()=>{if(pending===row){closeDelete();tell('사진을 불러오지 못했습니다. 목록을 새로고침하세요.',true)}};
  img.src=url;
  $('deletion').showModal();
}
$('cancel').onclick=closeDelete;
$('deletion').oncancel=closeDelete;
$('remove').onclick=run(async()=>{
  if(!pending)return;
  await api('receipts/'+pending.id,'DELETE');
  closeDelete();
  channel.postMessage('receipts');
  await list();
  tell('영수증을 삭제했습니다.');
});
async function list(selected){
  const turn=++sequence;
  // 접수 내역과 작성 가능한 문장을 같은 요청으로 받아 계정 변경 시에도 서로 섞이지 않게 한다.
  let options;
  try{options=await api('inbox')}catch(e){
    if(turn!==sequence)throw old();
    // 새 목록을 확인할 수 없으면 이전 사진과 검수 상태를 그대로 보여주지 않는다.
    clearPhotos();
    resetUpload();
    $('list').textContent='접수 내역을 불러오지 못했어요. 연결을 확인하고 새로고침하세요.';
    throw e;
  }
  const rows=options.rows;
  if(turn!==sequence)throw old();
  const target=$('list');
  clearPhotos();
  target.replaceChildren();
  if(!rows.length)target.textContent='접수한 영수증이 없습니다.';
  for(const row of rows){
    const article=document.createElement('article');
    article.dataset.expires=row.expires;
    article.dataset.id=row.id;
    if(selected===row.id)article.className='fresh';
    const title=document.createElement('strong');
    title.textContent=({pending:'검수 대기',approved:'승인 · 시험판 표시 중',rejected:'반려'})[row.state]||'접수 완료 · 검수 미진행';
    const info=document.createElement('p');
    info.textContent=date(row.created)+' 접수 · '+(row.choice|| (options.choices?'후기를 작성해야 검수가 시작됩니다.':'후기 기능을 사용하려면 시험 서버를 다시 시작하세요.'))+(row.reason?' · '+row.reason:'');
    const actions=document.createElement('div');
    actions.className='actions';
    const url='/api/receipts/'+row.id;
    const view=action('사진 보기',()=>{
      const previous=article.querySelector('img');
      if(previous){previous.remove();view.textContent='사진 보기';return}
      const img=document.createElement('img');
      img.alt='내가 접수한 영수증';
      img.onerror=()=>{if(img.isConnected){img.remove();view.textContent='사진 보기';tell('접수 내역이나 로그인 시간을 확인하세요.',true)}};
      img.src=url;
      article.append(img);
      view.textContent='사진 닫기';
    });
    view.dataset.view='true';
    actions.append(view,action('삭제',()=>showDelete(row,url)));
    article.append(title,info,document.createElement('small'),actions);
    if(!row.state&&options.choices)feedbackForm(article,row,options.choices);
    target.append(article);
  }
  countdown();
  if(options.reviewer)await loadQueue();
}
// 다른 탭으로 이동하면 사진을 지우고, 돌아올 때 로그인 상태를 다시 확인한다.
setInterval(()=>{countdown();if(username&&!document.hidden)refresh()},15000);
// 검수자는 별도 브라우저를 사용한다. 작성자는 작성 중인 상태를 유지하면서 결과만 확인할 수 있다.
$('refreshList').onclick=run(async()=>{await list();tell('')});

// 후기는 정해진 항목만 선택한다. 사진 접수와 공개 동의를 별도로 받는다.
function element(tag,text){
  const node=document.createElement(tag);
  node.textContent=text;
  return node;
}
function selectItem(label,items){
  const box=document.createElement('select');
  box.setAttribute('aria-label',label);
  box.add(new Option(label,''));
  for(const item of items)box.add(new Option(item,item));
  return box;
}
function confirmLine(container,text){
  const line=element('label','');
  const check=document.createElement('input');
  check.type='checkbox';
  line.append(check,' '+text);
  container.append(line);
  return check;
}
function feedbackForm(article,row,choices){
  const select=selectItem('비용 안내 경험 선택',choices);
  const form=element('div','');
  form.hidden=true;
  form.append(select);
  const check=confirmLine(form,'검수자가 가상 사진을 확인하고 이 PC에서 글자를 분석하는 데 동의합니다.');
  const share=confirmLine(form,'승인 후 선택한 문장만 이 PC의 시험판에 사진 만료 시점까지 표시하는 데 동의합니다. 거부해도 비공개 접수는 유지됩니다.');
  const submit=action('검수 요청',run(async()=>{
    if(!select.value||!check.checked||!share.checked)return tell('경험과 두 동의 항목을 확인하세요.',true);
    await api('feedback','POST',{id:row.id,choice:select.value,consent:check.checked,share:share.checked});
    channel.postMessage('receipts');
    await list(row.id);
    tell('검수를 요청했습니다. 승인 전에는 표시되지 않습니다.');
  }));
  form.append(submit);
  const button=action('후기 작성',()=>{form.hidden=!form.hidden;button.textContent=form.hidden?'후기 작성':'작성 닫기'});
  article.append(button,form);
}
// 검수용 사진은 권한이 사라지거나 탭을 떠나면 화면에서 제거한다.
let deskTurn=0,until=0;
function clearDesk(){
  deskTurn++;
  $('queue').replaceChildren();
  $('desk').hidden=true;
}
async function loadQueue(){
  const turn=++deskTurn;
  $('queue').replaceChildren();
  const data=await api('moderation');
  if(turn!==deskTurn||document.hidden)return;
  until=data.until;
  $('desk').hidden=false;
  if(!data.items.length)$('queue').textContent='대기 중인 후기가 없습니다.';
  for(const item of data.items){
    const article=element('article','');
    const box=element('div','');
    const inspect=action('검수 사진 열기',run(async()=>{
      const ticket=++deskTurn;
      $('queue').querySelectorAll('article > div').forEach(n=>n.replaceChildren());
      box.textContent='이 PC에서 글자를 읽고 있습니다…';
      let result;
      try{result=await api('inspect','POST',{id:item.id})}
      catch(e){box.replaceChildren();throw e}
      if(ticket!==deskTurn||document.hidden)return;
      const img=new Image();
      img.alt='검수할 가상 영수증';
      const link=URL.createObjectURL(new Blob([Uint8Array.from(atob(result.image),c=>c.charCodeAt(0))],{type:'image/jpeg'}));
      img.src=link;
      try{await img.decode()}finally{URL.revokeObjectURL(link)}
      if(ticket!==deskTurn||document.hidden)return;
      box.replaceChildren(img,element('p','자동 판독 후보 · '+result.summary),element('small','판독은 틀릴 수 있습니다. 진위나 치료 효과를 보증하지 않습니다.'));
      const checked=confirmLine(box,'사진과 문장을 직접 확인했습니다. 개인정보나 부적절한 자료가 있으면 반려합니다.');
      const reason=selectItem('반려 사유 선택',data.reasons);
      const decide=state=>run(async()=>{
        if(!checked.checked)return tell('사진 확인란을 체크하세요.',true);
        if(state==='rejected'&&!reason.value)return tell('반려 사유를 선택하세요.',true);
        await api('decide','POST',{id:item.id,ticket:result.ticket,state,reason:reason.value,checked:true});
        box.replaceChildren();
        channel.postMessage('receipts');
        await loadQueue();
        tell(state==='approved'?'시험판 표시를 승인했습니다.':'반려했습니다.');
      });
      box.append(action('시험판 표시 승인',decide('approved')),reason,action('반려',decide('rejected')));
    }));
    article.dataset.expires=item.expires;
    article.append(element('p',item.choice),inspect,box);
    $('queue').append(article);
  }
}
$('reloadQueue').onclick=run(loadQueue);
setInterval(()=>{
  if(!$('desk').hidden&&(Date.now()>=until||[...$('queue').children].some(n=>Number(n.dataset.expires)<=Date.now())))clearDesk();
},1000);
