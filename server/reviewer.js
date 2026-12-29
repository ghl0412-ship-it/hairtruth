// 검수자도 회원 화면의 로고, 상단 메뉴, 화면 전환 방식을 그대로 쓴다.
// 이 코드는 검수자 권한을 부여하지 않는다. 서버가 확인한 상태만 화면에 반영한다.
reviewerUI=(()=>{
  const member=$('member');
  const review=$('review');
  const titleBar=review.querySelector('.row');
  const title=titleBar.querySelector('h2');
  const tools=review.querySelector('.reviewTools');
  const casePanel=$('case');
  const photo=casePanel.firstElementChild;
  const prices=$('priceReview');
  const workTitle='영수증 검수';
  const reportsTitle='신고 관리';
  let phase='off';

  // 대기 목록과 신고 처리는 따로 연다. 비교표는 요청했을 때만 보여 준다.
  const reviewTab=node('button',workTitle);
  reviewTab.type='button';
  reviewTab.id='toReview';
  const issuesTab=$('issuesRefresh');
  issuesTab.textContent=reportsTitle;
  issuesTab.className='';
  $('toCompare').before(reviewTab,issuesTab);
  const lock=$('lockReview');
  lock.textContent='검수 잠금';
  $('logout').before(lock);
  reviewTab.hidden=issuesTab.hidden=lock.hidden=true;
  function access(next){
    const changed=next!==phase;
    phase=next;
    reviewTab.hidden=next==='off';
    issuesTab.hidden=lock.hidden=next!=='ready';
    reviewTab.setAttribute('aria-controls',next==='locked'?'reviewAccess':'review');
    if(!changed)return;
    // 처음 권한을 확인하거나 다시 잠긴 경우에만 화면을 바꾼다.
    if(next!=='off'){
      closePhoto();
      memberPanels.select('review');
      window.scrollTo(0,0);
    }else if(['review','issues'].includes(member.dataset.panel)){
      memberPanels.select('history');
    }
  }
  reviewTab.onclick=()=>{
    if(busy||phase==='off'||!memberPanels.open('review'))return;
    if(phase==='ready')run(call=>queue(call));
    else say('');
  };
  issuesTab.onclick=()=>{
    if(busy||phase!=='ready'||!memberPanels.open('issues'))return;
    title.textContent=reportsTitle;
    run(showIssues);
  };
  // 뒤로 가거나 검수 사진을 닫았을 때도 제목과 메뉴의 강조 표시가 일치해야 한다.
  function setHeading(){
    if(casePanel.hidden)title.textContent=member.dataset.panel==='issues'?reportsTitle:workTitle;
    if(phase==='locked')reviewTab.setAttribute('aria-controls','reviewAccess');
  }
  new MutationObserver(setHeading).observe(member,{attributes:true,attributeFilter:['data-panel']});
  title.textContent=workTitle;
  titleBar.classList.add('reviewTitle');
  const opsReload=node('button','새로고침','opsReload');
  opsReload.type='button';
  opsReload.onclick=()=>run(showIssues);
  titleBar.append(opsReload,$('closeCase'));
  $('closeCase').textContent='← 목록으로';
  // 잠금 시각은 바로 아래에 한 번만 보여 준다.
  tools.querySelector('small').remove();
  $('until').title='5분간 사용하지 않으면 자동으로 잠깁니다.';
  // 조회가 끊기면 빈 목록으로 오해하지 않도록 다시 확인할 수 있는 길을 남긴다.
  const retry=node('div','','reviewRetry');
  retry.append(node('p','검수 상태를 다시 확인해 주세요.'));
  button(retry,'다시 확인','action',()=>run(async call=>{
    await refresh(call,'검수 상태를 확인했어요.');
    if(reviewUntil){
      memberPanels.select('review');
      await queue(call);
    }
  }));
  review.after(retry);

  // 서버가 준 검수 기한 순서를 바꾸지 않는다. 사진은 열기 버튼을 누르기 전까지 요청하지 않는다.
  const queueHead=node('div','','queueHead');
  const count=node('span');
  count.setAttribute('aria-live','polite');
  const heading=node('h3','검수 대기 ');
  heading.append(count);
  // 처리한 사진 대신 대기 건수부터 읽는다. 새 사진은 검수자가 직접 골라야만 열린다.
  heading.tabIndex=-1;
  function focusQueue(){
    requestAnimationFrame(()=>{
      if(!document.hidden&&!busy&&phase==='ready'&&member.dataset.panel==='review'&&casePanel.hidden&&
        document.activeElement===document.body)heading.focus({preventScroll:true});
    });
  }
  // 건수와 새로고침을 같은 줄에 둔다. 목록을 다시 받는 동안 0건으로 잘못 표시하지 않는다.
  const refreshQueue=$('queueRefresh');
  refreshQueue.textContent='새로고침';
  refreshQueue.setAttribute('aria-label','대기 목록 새로고침');
  refreshQueue.setAttribute('aria-controls','queue');
  queueHead.append(heading,refreshQueue);
  const columnNames=node('div','','queueColumns');
  columnNames.setAttribute('aria-hidden','true');
  for(const label of ['병원과 후기','접수 일시','검수 기한',''])columnNames.append(node('span',label));
  // 실제 결제일을 확인할 수 없는 건에는 접수 시각을 결제일처럼 표시하지 않는다.
  const dayText=day=>day.replace(/^(\d{4})-0?(\d+)-0?(\d+)$/,'$1년 $2월 $3일');
  $('queue').before(queueHead,columnNames);
  const showCount=()=>{
    const total=$('queue').querySelectorAll('article').length;
    count.textContent=$('queue').childElementCount?total+'건':'';
    columnNames.hidden=!total;
  };
  new MutationObserver(showCount).observe($('queue'),{childList:true});
  showCount();
  function formatRow(row,item){
    const [created,deadline]=row.querySelectorAll('small');
    const details=node('div','','queueClinic');
    details.append(row.querySelector('h3'),row.querySelector('p'));
    row.prepend(details);
    // 공개 자료 연습에서는 직접 확인한 결제일만 쓰고, 실제 대기 목록에서는 접수 일시를 쓴다.
    const paid=reviewerUI.example?.(item.id)?.paid;
    const dateLabel=reviewerUI.example?'결제일':'접수 일시';
    columnNames.children[1].textContent=dateLabel;
    const dateValue=reviewerUI.example?(paid?dayText(paid):'미확인'):date(item.created);
    created.replaceChildren(node('span',dateLabel),document.createTextNode(dateValue));
    deadline.replaceChildren(node('span','검수 기한'),document.createTextNode(date(item.expires)));
    const inspect=row.querySelector('.inspect');
    inspect.setAttribute('aria-label',details.querySelector('h3').textContent+' 검수 사진 열기');
  }

  // 사진은 한 장만 화면에 둔다. 확대해도 사본을 추가하거나 파일로 저장하지 않는다.
  const photoHead=node('div','','evidenceTitle');
  const imageBox=node('div','','evidenceBox');
  imageBox.id='receiptViewer';
  imageBox.tabIndex=0;
  imageBox.setAttribute('role','region');
  imageBox.setAttribute('aria-label','영수증 사진');
  const zoom=node('button','확대','action');
  zoom.type='button';
  zoom.setAttribute('aria-controls',imageBox.id);
  // 휴대폰을 가로로 돌려도 연습 영수증의 합계가 사진창 밖으로 밀려나지 않게 한다.
  function showMarkedAmount(){
    if(!imageBox.classList.contains('enlarged')||!paper.dataset.mark||casePanel.hidden)return;
    const view=imageBox.getBoundingClientRect(),item=mark.getBoundingClientRect();
    imageBox.scrollBy(item.left-view.left+(item.width-view.width)/2,item.top-view.top+(item.height-view.height)/2);
    // 작은 화면에서 합계가 아래쪽에 걸리면 필요한 만큼만 본문을 내려 준다.
    mark.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  function resize(enlarged){
    imageBox.classList.toggle('enlarged',enlarged);
    imageBox.scrollTo(0,0);
    zoom.textContent=enlarged?'원래 크기':'확대';
    markZoom(zoom);
    zoom.setAttribute('aria-pressed',String(enlarged));
    if(enlarged){
      // 확대 후 바로 방향키로 사진을 살펴볼 수 있게 한다.
      imageBox.focus({preventScroll:true});
      showMarkedAmount();
      // 안내용 위치가 없는 사진은 표의 숫자 열을 먼저 보여 준다. 날짜 선택 중에는 이동하지 않는다.
      if(!paper.dataset.mark&&($('chooseReading').hidden||$('pickReadDay').getAttribute('aria-pressed')!=='true')){
        focusReceiptColumn($('evidence'),imageBox);
      }
    }
  }
  zoom.onclick=()=>resize(!imageBox.classList.contains('enlarged'));
  markZoom(zoom);
  photoHead.append(photo.querySelector('h3'),zoom);
  photo.prepend(photoHead);
  $('evidence').before(imageBox);
  // 확대하더라도 확인할 위치가 같은 곳을 가리키도록 사진과 표시를 한 묶음으로 둔다.
  const paper=node('div','','receiptPaper'),mark=node('span','','paidMark');
  mark.setAttribute('aria-hidden','true');
  paper.append($('evidence'),mark);
  imageBox.append(paper);
  const watchSize=new ResizeObserver(showMarkedAmount);
  watchSize.observe(imageBox);
  watchSize.observe(paper);
  resize(false);
  // 날짜는 사진 바로 위에, 회원이 쓴 글은 사진 아래에 둔다. 검수 기한은 결제일과 분리한다.
  const dateRow=photoHead.querySelector('h3');
  dateRow.className='receiptDate';
  const label=node('span'),value=node('strong'),secondary=node('small');
  dateRow.replaceChildren(label,value,secondary);
  // 3분이 지나기 전에 사진이 닫힐 수 있으므로 실제로 남은 시간만 보여 준다.
  // 이 표시는 검수 권한이나 사진 열람 시간을 늘리지 않으며, 매초 음성 안내를 하지 않는다.
  const reviewLine=node('div','','reviewLine');
  const clock=node('span','','photoClock');
  clock.setAttribute('role','timer');
  clock.setAttribute('aria-live','off');
  let clockTimer;
  function showTimeLeft(){
    const left=Math.max(0,Math.ceil((caseData.until-Date.now())/1000));
    clock.textContent='사진 닫힘까지 '+Math.floor(left/60)+':'+String(left%60).padStart(2,'0');
    clock.classList.toggle('ending',left<=30);
  }
  reviewLine.append(node('h3','회원 후기','reviewLabel'),clock);
  $('selected').classList.add('reviewCopy');
  imageBox.after(reviewLine,$('selected'));
  // 늘 볼 필요가 없는 안내만 접는다. 중복과 금액 불일치 경고는 접지 않는다.
  const guide=node('details','','reviewGuide');
  const tip=node('p');
  const limits=node('small','사진 열람은 최대 3분입니다.');
  // 처음 보는 영수증도 총 진료비와 이번 납부액을 분리해서 읽을 수 있게 한다.
  const howTo=node('p','‘납부한 금액’ 아래 합계를 그대로 입력하세요. 결제 구분이 어려우면 ‘유형 미확인’으로 두세요.');
  // 영수증이 맞아도 광고나 치료 효과를 보장하는 글은 승인 대상이 아니다.
  const reviewRule=node('p','방문을 유도하는 홍보나 치료 효과를 단정한 글은 ‘접수 대상과 다른 자료’로 반려하세요.');
  guide.append(node('summary','검수 안내'),tip,photo.lastElementChild,
    howTo,reviewRule,prices.querySelector('small'),prices.querySelector('small:last-of-type'),$('caseDeadline'),limits);
  photo.append(guide);
  // 금액을 두 번 쓰지 않도록 이번 납부액을 맨 위에 두고 세부 항목은 접는다.
  const total=$('total'),month=$('reviewMonth'),clinicLabel=prices.querySelector('label[for=reviewClinic]');
  const amountLabel=total.parentElement;
  amountLabel.className='mainAmount';
  amountLabel.firstChild.textContent='이번에 낸 금액';
  total.placeholder='납부한 금액의 합계';
  const money=node('span','','moneyInput');
  money.append(total,node('span','원'));
  amountLabel.append(money);
  const amountHint=node('small','','amountHint');
  amountHint.id='amountHint';
  total.setAttribute('aria-describedby',amountHint.id);
  const clinicBlock=node('div','','clinicField');
  clinicBlock.append(clinicLabel,$('reviewClinic'),$('reviewAddress'));
  const grid=node('div','','fieldGrid paymentFields');
  grid.append(clinicBlock,month.parentElement);
  // 병원을 고치면 회원이 요청한 병원과 등록할 병원을 확인란 가까이에서 대조한다.
  let submittedClinic=null;
  const changeNotice=node('p');
  changeNotice.id='clinicChange';
  changeNotice.setAttribute('role','status');
  $('differenceHint').before(changeNotice);
  $('checked').setAttribute('aria-describedby','clinicChange differenceHint');
  function showClinic(){
    const initial=clinicMap.get(submittedClinic)?.name;
    const selected=Number($('reviewClinic').value);
    const current=clinicMap.get(selected)?.name;
    title.textContent=current||'영수증 확인';
    changeNotice.textContent=initial&&current&&submittedClinic!==selected?
      '회원 선택  '+initial+'\n등록할 병원  '+current:'';
  }
  const type=node('select');
  type.id='visitType';
  for(const [value,name] of Object.entries(visitTypes))type.add(new Option(name,value));
  const kindLabel=node('label','결제 구분');
  kindLabel.append(type);
  const extras=node('details','','extraCosts');
  extras.id='extraCosts';
  const extraSummary=node('summary','세부 금액 (선택)');
  const fields=node('div','','fieldGrid');
  // 새 묶음에 옮기는 동안에는 문서에서 입력칸을 찾을 수 없으므로 옮기기 전에 정리한다.
  for(const key of ['visit','test'])$(key).placeholder='';
  fields.append($('visit').parentElement,$('test').parentElement);
  extras.append(extraSummary,fields);
  // 예전 연습 화면에서만 쓰는 두 입력칸은 사진 초기화 때도 항상 빈 값으로 남겨 둔다.
  const unused=node('div');
  unused.hidden=true;
  unused.append($('drug'),$('other'));
  prices.replaceChildren(amountLabel,amountHint,grid,kindLabel,extras,unused,$('costSummary'));
  // 기준값이 이미 표시된 참고 사진과 일반 접수 건을 섞지 않는다.
  const reader=createReceiptReader(prices,total,month);
  let source=null;
  // 보완을 마친 칸을 계속 입력하라고 하지 않는다. 판독값과 직접 쓴 금액은 구분한다.
  function updateAmountHint(){
    if(!caseData)return;
    const missing=[];
    if(!Number.isSafeInteger(readAmount('total')))missing.push('납부한 금액');
    if(!month.value)missing.push('결제 월');
    const amount=caseData.amount;
    const message=source?.hint||(missing.length
      ?'사진에서 '+missing.join('과 ')+'을 확인해 주세요. 확인이 어려우면 반려하세요.'
      :Number.isSafeInteger(amount)?'첫 판독값 '+won(amount)+' · 영수증의 납부 합계와 대조하세요.'
      :'금액과 결제 월을 영수증과 대조하세요.');
    if(amountHint.textContent!==message)amountHint.textContent=message;
  }
  // 세부 금액을 접더라도 실제로 등록할 금액을 바로 확인할 수 있게 한다.
  function summarizeExtras(){
    const items=[];
    for(const key of ['visit','test']){
      const amount=readAmount(key);
      if(amount!==null)items.push(labels[key]+' '+(Number.isSafeInteger(amount)?won(amount):'입력 확인'));
    }
    extraSummary.textContent=extras.open?'세부 금액 (선택)':items.join(' · ')||'세부 금액 (선택)';
  }
  extras.addEventListener('toggle',summarizeExtras);
  function updateType(){
    const pharmacy=type.value==='pharmacy';
    clinicLabel.textContent=pharmacy?'처방 병원':'병원';
    // 숨긴 금액이 유형을 다시 바꿨을 때 몰래 살아나지 않도록 해당 칸만 지운다.
    extras.hidden=pharmacy||Boolean(source?.blocked);
    $('test').parentElement.hidden=type.value==='consult';
    if(extras.hidden){
      $('visit').value='';
      extras.open=false;
    }
    if(extras.hidden||$('test').parentElement.hidden)$('test').value='';
    summarizeExtras();
  }
  function pricing(){
    return {visitType:type.value,expected:source?.amount,blocked:source?.blocked,
      costs:{visit:extras.hidden?null:readAmount('visit'),
        test:extras.hidden||$('test').parentElement.hidden?null:readAmount('test'),drug:null,other:null}};
  }
  function priceChanged(field){
    if(field===type||field===$('visit')||field===$('test'))updateType();
    if(field===$('reviewClinic'))showClinic();
    if(field===total||field===month)updateAmountHint();
  }
  // 브라우저의 입력 알림이 빠졌다면 새 값에 맞게 병원명과 주소, 세부 금액을 다시 보여 준다.
  function syncSelection(){
    showClinic();
    showAddress('reviewClinic','reviewAddress');
    updateType();
    updateAmountHint();
    checkCosts();
  }
  // 사용자가 숫자를 다 쓴 뒤에만 쉼표를 넣어 입력 중에 커서가 튀지 않게 한다.
  for(const input of [total,$('visit'),$('test')]){
    // 23,720원에서 숫자 한 자리만 고쳐도 쉼표 때문에 잘못된 형식으로 처리되지 않게 한다.
    input.onfocus=()=>{
      const value=readAmount(input.id);
      if(!input.readOnly&&input.value.includes(',')&&Number.isSafeInteger(value)){
        input.value=String(value);
        // 쉼표를 지우면 커서가 맨 뒤로 간다. 전체 선택을 복원해 새 금액이 뒤에 붙지 않게 한다.
        input.select();
      }
    };
    input.onblur=()=>{
      const value=readAmount(input.id);
      if(Number.isSafeInteger(value))input.value=value.toLocaleString('ko-KR');
    };
  }
  // 반려할 때만 사유를 보여 준다. 첫 클릭은 사유 선택만 열고 처리 요청을 보내지 않는다.
  const reason=$('reason'),reasonLabel=casePanel.querySelector('label[for=reason]');
  const cancel=node('button','반려 취소','cancelReject');
  cancel.type='button';
  reasonLabel.textContent='반려 사유';
  reason.options[0].textContent='사유 선택';
  // 사유를 고른 뒤 탭 키로 확인란과 반려 확정 버튼까지 차례대로 이동할 수 있게 한다.
  const checked=$('checked');
  checked.closest('label').before(reasonLabel,reason);
  $('reject').before(cancel);
  // 검수 결과를 보내지 못한 경우, 오류 안내와 실제 수정할 칸을 연결한다.
  let correction;
  function clearCorrection(){
    if(!correction)return;
    correction.removeAttribute('aria-invalid');
    correction.removeAttribute('aria-errormessage');
    if(prices.lastElementChild!==$('costSummary'))prices.append($('costSummary'));
    correction=null;
  }
  function focusCorrection(field,warning){
    clearCorrection();
    correction=field;
    field.setAttribute('aria-invalid','true');
    field.setAttribute('aria-errormessage',warning.id);
    // 모바일 키보드가 올라와도 금액과 날짜의 오류를 해당 칸 바로 아래에서 읽을 수 있게 한다.
    if(field===total)amountLabel.after(warning);
    if(field===month||field===$('reviewClinic'))grid.after(warning);
    field.focus({preventScroll:true});
    field.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  // 실제 승인·반려 검사는 기존 코드가 먼저 수행한다. 아래 처리는 막힌 입력을 찾아갈 때만 쓴다.
  casePanel.querySelector('.actions').addEventListener('click',event=>{
    if(casePanel.hidden||!event.target.closest('#approve,#reject'))return;
    const warning=$('decisionError');
    if(warning.textContent){
      focusCorrection(checked.checked&&!reason.hidden?reason:checked,warning);
      return;
    }
    const cost=$('costSummary');
    if(prices.hidden||!cost.classList.contains('error'))return;
    const clinic=$('reviewClinic');
    if(!clinic.value)return focusCorrection(clinic,cost);
    if(!month.value||!month.validity.valid)return focusCorrection(month,cost);
    // 금액 합계가 맞지 않으면 접어 둔 세부 항목도 펼쳐서 수정할 수 있게 한다.
    const filled=[$('visit'),$('test')].filter(input=>input.value.trim());
    const entered=readAmount('total');
    if(Number.isSafeInteger(entered)&&filled.length&&!extras.hidden&&
      (filled.some(input=>Number.isNaN(readAmount(input.id)))||
       filled.reduce((sum,input)=>sum+readAmount(input.id),0)>entered)){
      extras.open=true;
      focusCorrection(filled.find(input=>Number.isNaN(readAmount(input.id)))||filled[0],cost);
    }else focusCorrection(total,cost);
  });
  function resetWarning(){
    // 지난 오류를 바로 지워 새로 입력한 결과와 헷갈리지 않게 한다.
    clearCorrection();
    if($('message').classList.contains('error'))say('');
  }
  casePanel.addEventListener('input',resetWarning);
  // 다시 읽은 숫자를 적용하면 직접 타이핑할 때와 달리 입력 이벤트가 생기지 않는다.
  prices.querySelector('#applyKorean').addEventListener('click',()=>{
    updateAmountHint();
    resetWarning();
  });
  let confirmedBeforeReject=false;
  function rejectMode(on){
    clearCorrection();
    changeNotice.hidden=on;
    // 반려 화면에서 처음 체크한 표시는 승인 화면으로 가져오지 않는다.
    if(on)confirmedBeforeReject=checked.checked;
    else if(!confirmedBeforeReject)checked.checked=false;
    // 반려 화면으로 넘어가면 선택하던 숫자와 뒤늦게 도착할 판독 결과도 지운다.
    reader.reset(on||Boolean(source)||!caseData);
    reason.hidden=reasonLabel.hidden=cancel.hidden=!on;
    reason.required=on;
    // 반려할 땐 병원과 금액을 고칠 필요가 없다. 취소하면 입력하던 내용을 되돌려 보여 준다.
    prices.hidden=on;
    // 반려를 취소해도 고친 값은 유지한다. 반려할 때 한 확인은 승인 확인으로 쓰지 않는다.
    const difference=paymentDifference(readAmount('total'),month.value);
    if(difference){
      if(caseData)caseData.compared=null;
      checked.checked=false;
    }
    showPaymentDifference(on?'':difference);
    $('approve').hidden=on;
    $('reject').textContent=on?'반려 확정':'반려';
    $('reject').setAttribute('aria-expanded',String(on));
    $('decisionError').textContent='';
    if(!on)reason.value='';
    if($('message').classList.contains('error'))say('');
  }
  $('reject').setAttribute('aria-controls','reason');
  $('reject').onclick=()=>{
    if(!reason.hidden)return decide('rejected');
    rejectMode(true);
    if(source?.blocked)reason.value='4';
    reason.focus();
  };
  cancel.onclick=()=>{rejectMode(false);$('reject').focus()};
  $('checked').nextElementSibling.textContent='영수증과 후기를 확인했습니다.';
  $('approve').textContent='승인하고 등록';
  rejectMode(false);
  // 사진을 연 직후에는 요청 처리 중이어서 버튼에 초점이 가지 않는다. 잠금이 풀린 뒤 이동한다.
  const back=$('closeCase');
  let origin=null;
  function focusReview(){
    if(!casePanel.hidden&&!document.hidden&&document.activeElement===document.body)back.focus({preventScroll:true});
  }
  back.onclick=()=>{
    const trigger=origin;
    closeCase();
    // 긴 대기 목록으로 돌아오면 열었던 영수증부터 계속 확인한다.
    if(trigger?.isConnected)trigger.focus();
  };
  // 공개 자료에서 확인한 수납일만 결제일로 적는다. 자동 인식된 날짜는 조제일일 수도 있다.
  function opened(clinic,id,day,amount,kind){
    showTimeLeft();
    clockTimer=setInterval(showTimeLeft,1000);
    submittedClinic=clinic;
    showClinic();
    source=reviewerUI.example?.(id);
    reader.reset(Boolean(source));
    const paid=source?.paid;
    const shown=paid||source?.dispensed||day;
    label.textContent=paid?'결제일':source?.dispensed?'조제일':day?'인식한 날짜':'결제일';
    value.textContent=shown?dayText(shown):'미확인';
    secondary.textContent=source?.dispensed?'결제일 미확인':'';
    secondary.hidden=!secondary.textContent;
    tip.textContent=source?.note||'';
    tip.hidden=!source;
    guide.open=false;
    // 연습 자료는 미리 대조한 값만 넣는다. 일반 사진은 판독한 후보를 고칠 수 있다.
    $('summary').textContent='';
    paper.dataset.mark=source?.mark||'';
    type.value=source?.visitType||(kind==='pharmacy'?'pharmacy':'unknown');
    if(source){
      month.value=paid?.slice(0,7)||'';
      total.value=source.amount.toLocaleString('ko-KR');
      // 연습용 원본과 대조한 두 건은 자동 판독 후보와 혼동하지 않는다.
      caseData.month=caseData.amount=null;
    }
    // 처방 병원이 없는 연습 예시는 날짜나 병원을 억지로 입력하지 않도록 한다.
    const blocked=Boolean(source?.blocked);
    grid.hidden=kindLabel.hidden=total.readOnly=blocked;
    $('approve').disabled=blocked;
    updateAmountHint();
    updateType();
    checkCosts();
    say('');
    window.scrollTo(0,0);
    origin=Array.from($('queue').children).find(row=>row.dataset.id===String(id))?.querySelector('.inspect');
    requestAnimationFrame(focusReview);
  }
  function closed(){
    clearInterval(clockTimer);
    clock.textContent='';
    reader.reset(true);
    if(casePanel.hidden)return;
    resize(false);
    // 다음 사진에 이전 등록·반려 상태와 금액 강조가 남지 않도록 초기화한다.
    source=null;
    origin=null;
    paper.dataset.mark='';
    submittedClinic=null;
    changeNotice.textContent='';
    amountHint.textContent='';
    type.value='unknown';
    extras.open=false;
    // 접힌 내역의 요약에도 이전 금액이 남지 않게 즉시 지운다.
    extraSummary.textContent='세부 금액 (선택)';
    grid.hidden=kindLabel.hidden=total.readOnly=false;
    $('approve').disabled=false;
    rejectMode(false);
    showPaymentDifference('');
    label.textContent=value.textContent=secondary.textContent=tip.textContent='';
    guide.open=false;
    title.textContent=workTitle;
    // 이전 건의 경고가 다음 영수증에 남지 않게 한다.
    if($('message').classList.contains('error'))say('');
    window.scrollTo(0,0);
  }

  // 신고 수치도 서버에서 확인한 값만 보여 준다. 회원 식별 정보는 여기로 가져오지 않는다.
  function stats(panel,s){
    const totals=node('dl','','opsStats');
    for(const [label,value,unit] of [
      ['회원',s.members,'명'],['승인',s.approved,'건'],['반려',s.rejected,'건'],
      ['검수 대기',s.pending,'건'],['2시간 내 만료',s.urgent,'건'],['미처리 신고 대상',s.reports,'건']
    ]){
      const group=node('div');
      group.append(node('dt',label),node('dd',String(value)+unit));
      totals.append(group);
    }
    panel.append(totals,node('h3','신고 내역'));
  }
  return {access,formatRow,opened,closed,stats,pricing,priceChanged,syncSelection,focusQueue};
})();
