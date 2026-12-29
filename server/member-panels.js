// 화면만 바꾼다. 사진 처리, 회원 확인, 검수는 기존 함수에서 계속 담당한다.
memberPanels=(()=>{
  const member=$('member');
  const names={submission:'toUpload',history:'toHistory',comparison:'toCompare',review:'toReview',issues:'issuesRefresh'};
  const header=document.querySelector('body > header');
  const bar=header.querySelector('.bar');
  const nav=member.querySelector('.quick');
  const user=member.querySelector('.accountLine');
  // 탭을 열어 둔 동안만 접수 번호별로 고른 병원과 한 줄 문장 번호를 기억한다.
  // 직접 쓴 본문은 기존 작성기가 맡는다. 사진과 동의 여부는 저장하거나 복구하지 않는다.
  const selections=new Map();
  const head=node('div','','memberTop');
  const home=node('a','','memberBrand');
  home.href='/index.html';
  home.target='_blank';
  home.rel='noopener noreferrer';
  home.setAttribute('aria-label','헤어트루스 홈 (새 창)');
  home.append(bar.querySelector('b'));
  head.append(home,nav,user);
  header.append(head);
  // 연습용 역할 바꾸기는 검수 중에도 필요해서 공통 메뉴와 구분한다.
  bar.append(node('span','실제 정보는 입력하지 마세요.'));
  const updates=$('feed').closest('section');
  updates.classList.add('moreReviews');
  // 지금 고른 병원의 후기와 전체 목록에 같은 글이 연달아 보이면 두 건처럼 느껴진다.
  // 기본 화면에는 병원별 결과만 두고, 여러 병원의 글은 원할 때 펼쳐 본다.
  const latest=node('details');
  updates.querySelector('h2').textContent='최근 결제 월 순';
  $('feedRefresh').textContent='새로고침';
  latest.append(node('summary','전체 병원 후기 모아보기'),...updates.children);
  updates.append(latest);
  // 상단 메뉴를 입력 양식 바깥에 놓더라도 처리 도중 두 번 누를 수 없게 한다.
  new MutationObserver(()=>{head.inert=$('controls').inert})
    .observe($('controls'),{attributes:true,attributeFilter:['inert']});

  function select(panel){
    member.dataset.panel=panel;
    for(const [id,control] of Object.entries(names)){
      // 검수 메뉴는 회원용 메뉴가 만들어진 뒤 추가된다.
      if(!$(control))continue;
      $(control).setAttribute('aria-controls',id);
      if(id===panel)$(control).setAttribute('aria-current','page');
      else $(control).removeAttribute('aria-current');
    }
  }
  function open(panel){
    // 사진이 화면 뒤에 남지 않게 한다. 전송 전에는 먼저 이동 의사를 확인한다.
    if(panel!=='submission'&&!$('upload').hidden){
      if(!confirm('다른 메뉴로 가면 선택한 사진과 동의가 지워져요. 이동할까요?'))return false;
      // 검수가 끝나지 않은 사진은 닫되, 쓰던 후기만 이 회원 탭에 잠시 남긴다.
      reviewWriter?.pause();
      clearUpload();
    }
    if(panel!=='history')closePhoto();
    // 검수 화면을 벗어나면 보던 사진과 입력 금액을 즉시 지운다.
    if(!$('case').hidden)closeCase();
    if(panel==='submission')say('');
    select(panel);
    window.scrollTo(0,0);
    return true;
  }
  function reset(){
    selections.clear();
    latest.open=false;
    select('submission');
    $('recentReceipts').replaceChildren();
  }
  // 취소·수정이 성공하면 서버는 이전 문장 선택과 동의를 지운다. 검토할 문장만 다시 보여 준다.
  function revise(record){
    const original=String(record.clinic);
    selections.set(record.id,{original,clinic:original,choice:String(record.choice||''),open:true});
  }
  // 요청 완료·만료·삭제된 내역, 다른 창에서 병원을 바꾼 내역에 옛 선택을 적용하지 않는다.
  function prune(items){
    const editable=new Map(items.filter(item=>item.state==='private'&&item.hasPhoto)
      .map(item=>[item.id,String(item.clinic)]));
    for(const [id,selection] of selections){
      if(editable.get(id)!==selection.original)selections.delete(id);
    }
  }
  // 조회 때마다 본문이 위아래로 뛰지 않도록 단순한 상태 변경은 화면 읽기 도구에만 알린다.
  const routine=new Set(['처리하고 있어요.','로그인했어요.','가입이 완료됐어요.',
    '내 접수 내역을 확인했어요.','승인된 비용과 후기를 다시 확인했어요.',
    '사진에서 개인정보를 가려 주세요.','사진 선택을 취소했어요.',
    '검수 대기 목록을 확인했어요.','신고와 검수 현황을 조회했어요.','검수자 인증을 마쳤어요.']);
  function announce(text,error){
    $('message').classList.toggle('quietUpdate',!error&&routine.has(text));
    // 전송 응답을 받지 못했다면 복구 경로를 내역 위에 표시한다.
    if(error)reviewWriter?.interrupted();
  }
  // 기본 내역에는 병원과 상태를 먼저 보여 준다. 검수 요청은 본인이 펼쳐서 직접 선택한다.
  function organize(row){
    const title=row.querySelector('h3');
    row.dataset.clinicName=title.firstChild.textContent;
    const fields=row.querySelector('.reviewFields');
    if(!fields)return;
    const draft=node('details','','reviewDraft');
    const summary=node('summary','후기 쓰기');
    // 본문을 먼저 써 둔 경우 다시 작성해야 하는 것처럼 보이지 않게 한다.
    const refreshTitle=()=>{
      const filled=row.querySelector('.reviewText')?.value.trim()||row.querySelector('.choice')?.value;
      summary.textContent=filled?(draft.open?'후기 확인':'후기 이어 쓰기'):'후기 쓰기';
    };
    draft.append(summary);
    // 글과 공개 범위를 따로 묶는다. 기존 입력칸을 그대로 옮겨 동의 초기화 규칙을 유지한다.
    const inputs=Array.from(row.children).slice(Array.from(row.children).indexOf(fields));
    const form=node('div','','reviewForm');
    const writing=node('div','','reviewWriting');
    const permission=node('div','','reviewPermission');
    const start=inputs.findIndex(item=>item.classList.contains('agree'));
    writing.append(...inputs.slice(0,start));
    permission.append(...inputs.slice(start));
    // 직접 쓴 후기를 공개하는 화면에만 적용한다. 통계 전용과 비공개 버전의 동의 범위는 다르다.
    if(writing.querySelector('.reviewText')){
      const scope=node('details','','scopeDetails');
      scope.append(node('summary','공개 범위와 철회 방법'));
      for(const info of permission.querySelectorAll('.agreementInfo')){
        // 동의문 원문은 체크박스 밖으로 옮긴다. 세부 내용을 읽다가 동의가 바뀌지 않는다.
        const detail=info.querySelector('small');
        detail.id=(info.parentElement.querySelector('.share')?'reviewScope-':'priceScope-')+row.dataset.id;
        info.parentElement.querySelector('input').setAttribute('aria-describedby',detail.id);
        scope.append(detail);
      }
      const audience=node('p','승인 후 회원에게 병원명과 후기, 결제 월·구분·금액이 보여요. 내용으로 나를 알아볼 수 있어요.','reviewAudience');
      permission.querySelector('.agree').before(audience);
      permission.querySelector('.feedback').before(scope);
    }
    form.append(writing,permission);
    draft.append(form);
    keepSelection(row,draft,writing,permission);
    row.append(draft);
    draft.addEventListener('toggle',refreshTitle);
    refreshTitle();
  }
  function keepSelection(row,draft,writing,permission){
    const id=row.dataset.id,clinic=writing.querySelector('.correctClinic');
    const original=clinic.value,originalName=row.dataset.clinicName;
    const choice=writing.querySelector('.choice'),label=writing.querySelector('.writeReview label');
    const text=writing.querySelector('.reviewText');
    const saved=selections.get(id);
    // 병원 목록에서 사라진 곳을 첫 번째 병원으로 바꾸면 다른 병원에 등록된다. 직접 다시 고르게 한다.
    if(saved&&saved.original===original){
      clinic.value=saved.clinic;
      choice.value=saved.choice;
      draft.open=saved.open;
      choice.dispatchEvent(new Event('change'));
    }
    // 작성하던 화면과 동의 사이에서 정정한 병원명과 다음 행동을 다시 확인할 수 있다.
    const correction=node('strong','','clinicCorrection');
    const next=permission.querySelector(':scope > small');
    // 공개하지 않아도 본인 접수 내역은 남는다는 점을 동의 전에 알려 준다.
    const prompt=text?'둘 다 동의해야 검수를 요청할 수 있어요. 동의하지 않으면 비공개로 남아요.':next.textContent;
    next.textContent=prompt;
    next.classList.add('reviewNext');
    next.setAttribute('role','status');
    permission.prepend(correction,next);
    function update(){
      if(label)label.textContent=choice.value?'추가 후기 (선택)':'방문 후기';
      // 새 목록에 정정하려던 병원이 없다면 사용자가 다시 고르기 전에는 제출하지 않는다.
      permission.querySelector('.feedback').disabled=!clinic.value;
      correction.hidden=Boolean(clinic.value)&&clinic.value===original;
      correction.textContent=clinic.value?'병원 정정 · '+originalName+' → '+clinic.selectedOptions[0].textContent:
        '병원을 다시 선택해 주세요.';
    }
    function remember(){
      selections.set(id,{original,clinic:clinic.value,choice:choice.value,open:draft.open});
      update();
    }
    for(const select of [clinic,choice])select.addEventListener('change',remember);
    // 한 줄 문장 없이 직접 입력했어도 작성하던 칸이 새로고침 뒤 닫히지 않게 한다.
    text?.addEventListener('input',remember);
    draft.addEventListener('toggle',()=>{
      if(!row.isConnected)return;
      const selection=selections.get(id);
      if(selection)selection.open=draft.open;
      else if(draft.open&&text?.value.trim())remember();
    });
    // 본문·병원·문장이 바뀌면 기존 동의가 자동으로 풀린다. 해제되기 직전에 이유를 알린다.
    const recheck='변경한 내용을 확인하고 다시 동의해 주세요.';
    if(saved)next.textContent=recheck;
    writing.addEventListener('input',()=>{
      if(permission.querySelector('input:checked'))next.textContent=recheck;
    },true);
    permission.addEventListener('change',()=>{next.textContent=prompt});
    update();
  }
  // 동의 하나가 빠졌을 때 화면 맨 위로 보내지 않고 빠진 항목 바로 아래에서 알려 준다.
  function focusFeedback(row){
    const choice=row.querySelector('.choice');
    const review=row.querySelector('.reviewText');
    const missing=!choice.value&&!review?.value.trim();
    const field=missing?(review||choice):row.querySelector('.agree input:not(:checked)');
    if(!field)return false;
    const message=missing
      ?(review?'후기를 쓰거나 한 줄 후기를 골라 주세요.':'후기 문장을 골라 주세요.')
      :'검수를 요청하려면 이 항목에 동의해 주세요.';
    // 입력칸의 원래 안내(개인정보 주의 등)는 그대로 두고 오류만 덧붙인다.
    const warning=node('p',message,'reviewError');
    warning.id='reviewError-'+row.dataset.id;
    const described=field.getAttribute('aria-describedby');
    const holder=field.closest('.writeReview,.agree,.reviewFields');
    function clearWarning(){
      warning.remove();
      field.removeAttribute('aria-invalid');
      if(described)field.setAttribute('aria-describedby',described);
      else field.removeAttribute('aria-describedby');
      row.removeEventListener('input',clearWarning);
      if($('message').textContent===message)say('');
    }
    // 같은 버튼을 반복해서 눌러도 같은 안내가 여러 줄 쌓이지 않는다.
    if(!row.querySelector('.reviewError')){
      holder.after(warning);
      field.setAttribute('aria-invalid','true');
      field.setAttribute('aria-describedby',[described,warning.id].filter(Boolean).join(' '));
      row.addEventListener('input',clearWarning);
    }
    say(message,true);
    field.focus({preventScroll:true});
    holder.scrollIntoView({block:'center'});
    return true;
  }
  // 최근 접수에서 고른 건만 연다. 새로 조회했을 때 지워졌거나 만료된 건은 다른 글과 연결하지 않는다.
  async function continueReview(id){
    if(!open('history'))return;
    $('historyFilter').value='all';
    let draft;
    await run(async call=>{
      await refresh(call);
      const row=Array.from($('items').children).find(item=>item.dataset.id===id);
      draft=row?.querySelector('.reviewDraft');
      if(!draft)return say('이 내역은 더 이상 작성할 수 없어요. 접수 상태를 확인해 주세요.');
      draft.open=true;
      draft.scrollIntoView({block:'start'});
    });
    // 조회가 끝나 입력 잠금이 풀린 뒤에 키보드도 같은 접수 건으로 옮긴다.
    draft?.querySelector('summary').focus({preventScroll:true});
  }
  function recent(){
    const list=$('recentReceipts');
    list.replaceChildren();
    if(member.hidden)return;
    // 열람 기한이 끝나거나 내역을 삭제하면 요약도 바로 사라진다. 사진과 아이디는 복사하지 않는다.
    const rows=Array.from($('items').querySelectorAll('article')).slice(0,3);
    if(!rows.length){
      const empty=$('items').querySelector('p')?.textContent;
      list.append(node('p',empty||($('blankHistory').hidden?'내역을 다시 확인해 주세요.':'아직 접수한 영수증이 없습니다.')));
      return;
    }
    for(const row of rows){
      const line=node('div','','recentLine');
      line.dataset.state=row.dataset.state;
      const action=node('span',row.dataset.amount||'','recentAmount');
      if(row.querySelector('.reviewDraft')){
        const id=row.dataset.id;
        const resume=node('button','후기 작성','action');
        resume.type='button';
        resume.setAttribute('aria-label',row.dataset.clinicName+' '+row.querySelector('small').textContent+' 후기 작성');
        resume.onclick=()=>continueReview(id);
        action.append(resume);
      }
      line.append(node('strong',row.dataset.clinicName),
        node('small',row.querySelector('small').textContent),
        action,
        node('span',row.querySelector('.badge').textContent,'badge'));
      list.append(line);
    }
  }
  const changes=new MutationObserver(recent);
  changes.observe($('items'),{childList:true});
  changes.observe($('blankHistory'),{childList:true,attributes:true,attributeFilter:['hidden']});
  $('showAllReceipts').onclick=()=>{
    $('historyFilter').value='all';
    $('toHistory').click();
  };
  // 미리보기에서는 실제 파일 선택기를 숨기므로 가림 예시도 연습용이라고 표시한다.
  const slip=document.querySelector('.sampleSlip');
  const photoChoice=document.querySelector('.choosePhoto');
  // 처음 사진을 올린 사람도 영역을 그리는 방법과 남겨야 할 정보를 바로 알 수 있도록 한다.
  $('maskHelp').replaceChildren(
    node('strong','남기기'),'병원명·결제일·결제금액',
    node('strong','가리기'),'이름·연락처·주소·환자번호·주민번호·카드번호·병명·약 이름·바코드·QR');
  $('maskAdvice').textContent='자동으로 가린 뒤에도 빠진 곳을 확인하세요.';
  $('undoMask').textContent='되돌리기 (60초)';
  $('undoMask').title='마지막으로 가린 영역만 60초 안에 되돌릴 수 있어요.';
  // 사진 옆에 가릴 항목이 이미 있으므로 동의 칸에서는 확인만 받는다.
  $('masked').nextElementSibling.textContent='개인정보를 모두 가렸어요.';
  // 보관 기한은 원래 안내의 값을 그대로 쓴다. 더 긴 설명은 접수 전에 펼쳐 읽을 수 있다.
  const details=$('upload').querySelector('.storage');
  details.querySelector('summary').textContent='보관 기간과 동의 철회 방법';
  details.querySelector('summary').after($('photoChoiceHint'));
  // 잘못된 병원을 고른 채 동의 단계까지 갔다가 화면 맨 위에서 오류를 찾지 않게 한다.
  $('clinic').required=true;
  $('clinic').addEventListener('invalid',()=>$('clinic').setCustomValidity('진료받은 병원을 선택해 주세요.'));
  $('clinic').addEventListener('change',()=>$('clinic').setCustomValidity(''));
  $('upload').addEventListener('reset',()=>{
    $('clinic').setCustomValidity('');
    details.open=false;
  });
  function sampleCaption(){
    if(!$('practiceSample'))return;
    slip.querySelector('.slipTitle span').textContent='연습용 예시';
  }
  new MutationObserver(sampleCaption).observe(photoChoice,{childList:true});
  sampleCaption();
  reset();
  return {open,select,reset,organize,announce,focusFeedback,prune,revise};
})();
