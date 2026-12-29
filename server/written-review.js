// 개별 후기에 동의할 수 있는 회원 화면 전용이다. 임시 글은 현재 탭 메모리에만 둔다.
reviewWriter=(()=>{
  const drafts=new Map();
  // 사진 전송이 끊겼거나 탭을 바꾼 경우에만 글 한 건을 보관한다.
  // 원본 사진·동의·로그인 정보는 복사하지 않고, 회원이 선택하기 전에는 다른 접수에 연결하지 않는다.
  let held=null;
  const notice=node('div','','draftNotice');
  notice.hidden=true;
  const reminder=node('p');
  notice.append(reminder);
  button(notice,'임시 글 삭제','action',()=>{if(confirm('전송 전 임시 글을 삭제할까요?'))drop()});
  $('history').querySelector('.row').after(notice);
  function drop(){
    held=null;
    notice.hidden=true;
    $('items').querySelectorAll('.restoreReview').forEach(button=>button.remove());
    resume.hidden=true;
  }
  function hold(text,clinic,submitted=true){
    // 잘못된 영수증에 붙이는 실수를 막으려고 전송 전부터 보이던 접수는 복구 대상에서 뺀다.
    const previous=new Set(Array.from($('items').querySelectorAll('article'),row=>row.dataset.id));
    drop();
    held={text,clinic,previous,submitted};
    // 직전 조회에서 '검수 대기'만 보던 사람에게도 새 비공개 접수가 보여야 한다.
    if(submitted)$('historyFilter').value='all';
    resume.hidden=false;
  }
  function pause(){
    if(!$('upload').hidden&&upload.input.value.trim())hold(upload.input.value,Number($('clinic').value),false);
  }
  function interrupted(){
    if(!held?.submitted)return;
    reminder.textContent='글은 이 탭에만 있어요. 위의 ‘새로고침’ 버튼으로 접수를 확인하세요.';
    notice.hidden=false;
  }
  function restore(input){
    if(!held)return false;
    const own=input.closest('.reviewDraft');
    if(own)own.open=true;
    // 내역에서 병원을 바꾼 경우에도 다른 병원의 후기가 잘못 들어가지 않게 한다.
    const clinic=own?.querySelector('.correctClinic')??$('clinic');
    if(held.clinic&&held.clinic!==Number(clinic.value)){
      say('임시 글을 쓸 때와 같은 병원을 골라 주세요.',true);
      clinic.focus();
      return false;
    }
    if(input.value.trim()&&!confirm('입력 중인 글을 임시 글로 바꿀까요?'))return false;
    input.value=held.text;
    input.dispatchEvent(new Event('input',{bubbles:true}));
    drop();
    input.focus();
    say('');
    return true;
  }
  // 접수 화면과 내역 화면에 같은 입력칸을 써서 글자 수와 주의사항이 달라지지 않게 한다.
  function editorBox(id,heading,initial=''){
    const box=node('div','','writeReview');
    const label=node('label',heading),count=node('span','','charCount');
    const input=node('textarea','','reviewText');
    input.id=id;
    label.htmlFor=id;
    input.rows=2;
    // 이모지도 서버와 똑같이 한 글자로 센다. 붙여 넣은 문장이 잘리면 사용자가 모르므로 넘친 경우 안내한다.
    input.maxLength=600;
    input.autocomplete='off';
    input.placeholder='대기 시간이나 비용 안내는 어땠나요?';
    input.value=initial;
    const hints=node('div','','reviewHints');
    const note=node('small','이름·연락처·병명·약 이름은 빼 주세요.');
    note.id=id+'-note';
    input.setAttribute('aria-describedby',note.id);
    hints.append(note,count);
    box.append(label,input,hints);
    function update(){
      const length=[...input.value].length;
      count.textContent=length+' / 300';
      count.classList.toggle('tooLong',length>300);
      input.setCustomValidity(length>300?'후기는 300자까지 쓸 수 있어요.':'');
    }
    input.addEventListener('input',update);
    update();
    return {box,input,update};
  }

  // 실수로 적은 연락처나 긴 식별번호를 전송 전에 알린다. 서버에서도 별도로 확인한다.
  function validate(input){
    // 전각 숫자와 복사해 온 숨은 문자를 서버가 거절하기 전에 입력칸에서 바로 알려 준다.
    const simple=input.value.normalize('NFKC');
    const message=[...input.value].length>300?'후기는 300자까지 쓸 수 있어요.':
      /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200b\u202a-\u202e\u2066-\u2069\p{Cs}]/u.test(simple)
      ?'보이지 않는 특수 문자가 있어요. 붙여 넣은 부분을 다시 적어 주세요.':
      /@|https?:|www\.|\d(?:[\s().\-]*\d){8}/i.test(simple)?'연락처, 개인번호, 인터넷 주소를 지워 주세요.':'';
    input.setCustomValidity(message);
    return input.reportValidity();
  }

  const upload=editorBox('uploadReview','방문 후기 (선택)');
  $('upload').querySelector('.photoAgreements').before(upload.box);
  // 사진을 다시 고르는 경우에도 본인이 버튼을 눌러야 이전 글이 돌아온다.
  const resume=node('button','임시 후기 불러오기','action restoreReview');
  resume.type='button';
  resume.hidden=true;
  resume.onclick=()=>{if(restore(upload.input))resetConsents()};
  upload.input.before(resume);
  // 사진 교체와 탭 이동은 원래 사진을 지우기 전에 글만 임시 보관한다.
  $('file').addEventListener('change',pause,true);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)pause()},true);
  // 직접 취소한 경우에만 글을 버린다. 취소 창에서 돌아가면 사진과 입력값이 모두 그대로 남는다.
  $('clear').addEventListener('click',event=>{
    if(upload.input.value.trim()&&!confirm('선택한 사진과 작성 중인 후기를 지울까요?')){
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  },true);
  // 글이 있을 때만 다음 단계가 달라진다. 사진과 달리 글은 검수를 요청해야 전송한다.
  const saveNote=node('small','후기는 다음 화면에서 검수를 요청해야 저장돼요.');
  upload.box.append(saveNote);
  function showNext(){
    const hasText=Boolean(upload.input.value.trim());
    saveNote.hidden=!hasText;
    $('send').textContent=hasText?'비공개 접수 후 후기 확인':'비공개로 접수';
  }
  upload.input.addEventListener('input',showNext);
  showNext();
  const reset=()=>{
    drafts.clear();
    drop();
    upload.input.value='';
    upload.update();
    showNext();
  };
  // 브라우저가 양식을 비운 다음 새 사진에 맞게 글자 수와 단추를 함께 되돌린다.
  $('upload').addEventListener('reset',()=>queueMicrotask(()=>{upload.update();showNext()}));

  function attach(row,r,choice,share,costs){
    const draft=editorBox('review-'+r.id,'방문 후기',drafts.get(r.id)?.text??r.reviewText??'');
    // 끊긴 응답이 접수에 성공했을 수도 있으므로 먼저 본인의 새 비공개 내역에서 확인받는다.
    if(held?.submitted&&held.clinic===r.clinic&&!held.previous.has(r.id)){
      const recover=node('button','임시 후기 불러오기','action restoreReview');
      recover.type='button';
      recover.onclick=()=>restore(draft.input);
      row.querySelector('.reviewFields').before(recover);
    }
    row.querySelector('.selectedChoice').after(draft.box);
    choice.parentNode.firstChild.textContent='한 줄 후기';
    choice.options[0].textContent='직접 작성';
    // 수정 전 체크가 새 글에 쓰이지 않도록 입력할 때마다 두 동의를 모두 해제한다.
    draft.input.addEventListener('input',()=>{
      // 화면에서 고친 병원과 서버에 마지막으로 접수한 병원을 구분한다.
      drafts.set(r.id,{text:draft.input.value,original:r.clinic});
      share.checked=costs.checked=false;
    });
    return draft.input;
  }
  function expand(id){
    const row=Array.from($('items').children).find(item=>item.dataset.id===id);
    const panel=row?.querySelector('.reviewDraft');
    if(!panel)return;
    panel.open=true;
    // 접수한 글이 길거나 화면이 작으면 병원명부터 보여 준다. 다른 영수증과 헷갈리지 않게 한다.
    const end=row.querySelector('.feedback').getBoundingClientRect().bottom+window.scrollY;
    if(row===$('items').firstElementChild&&end<=innerHeight)window.scrollTo(0,0);
    else row.scrollIntoView({block:'start'});
  }
  function prune(items){
    // 사용자 본인의 수정 가능한 내역에만 초안을 남긴다.
    const valid=new Map(items.filter(item=>item.state==='private'&&item.hasPhoto).map(item=>[item.id,item.clinic]));
    // 다른 탭에서 접수 병원을 바꾼 경우 예전 병원에 쓴 글을 자동으로 붙이지 않는다.
    for(const [id,draft] of drafts)if(valid.get(id)!==draft.original)drafts.delete(id);
    if(held?.submitted){
      // '새로고침'을 눌렀다면 같은 안내를 반복하지 않고 확인 결과에 맞게 다음 행동을 안내한다.
      const found=items.some(item=>valid.has(item.id)&&held.clinic===item.clinic&&!held.previous.has(item.id));
      reminder.textContent=found?'접수한 사진이 맞는지 확인한 뒤 임시 후기를 불러오세요.':
        '새 비공개 내역이 없어요. 영수증 접수에서 사진을 다시 고르면 임시 글을 불러올 수 있어요.';
    }
  }
  return {attach,expand,validate,prune,reset,hold,pause,interrupted,
    draft:()=>validate(upload.input)?upload.input.value.trim():false,
    remember:(id,text,original)=>{drafts.set(id,{text,original});drop()},
    forget:id=>{drafts.delete(id);if(held?.submitted&&!held.previous.has(id))drop()}};
})();
