// 홈으로 돌아갈 때 입력한 암호나 동의 표시가 다음 방문에 남지 않게 한다.
function leaveAccount(event){
  if(busy||$('guest').hidden){
    event.preventDefault();
    return;
  }
  $('auth').reset();
  if(event.type==='keydown')location.assign('/index.html');
}
$('closeAccount').addEventListener('click',leaveAccount);
document.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&!event.isComposing&&!$('guest').hidden)leaveAccount(event);
});
// 가입 완료와 로그아웃 때는 바뀐 화면의 맨 위부터 보여 준다.
const accountView=new MutationObserver(()=>{
  window.scrollTo(0,0);
});
for(const id of ['guest','member','backup'])accountView.observe($(id),{attributes:true,attributeFilter:['hidden']});

// 접수, 내역, 후기 중 처음에 고른 목적만 기억한다. 주소에 계정이나 병원 정보는 넣지 않는다.
const entry=new Map([
  ['#receipt',['submission','영수증 접수']],
  ['#records',['history','내 접수 내역']],
  ['#reviews',['comparison','병원별 비교']]
]).get(location.hash);
if(entry){
  memberDestination=entry[0];
  // 회원가입과 로그인 모두 처음 선택한 메뉴로 이동한다. 긴 안내 대신 도착지만 한 줄로 알려 준다.
  const lead=node('p','','entryGoal');
  const updateGoal=()=>{
    lead.hidden=mode==='reset';
    lead.textContent=(mode==='signup'?'가입 후 ':'로그인 후 ')+entry[1];
  };
  new MutationObserver(updateGoal).observe($('login'),{attributes:true,attributeFilter:['aria-pressed']});
  updateGoal();
  $('guest').prepend(lead);
}

// 로그인과 가입, 암호 재설정에 공통으로 쓰는 입력 안내다. 회원 정보나 암호를 따로 저장하지 않는다.
(()=>{
  const form=$('auth'),password=$('password'),confirmPassword=$('confirm');
  // 재설정으로 들어가면 방금 누른 링크 대신 제목을 보여 준다. 위의 두 탭으로 돌아갈 수 있다.
  const title=node('h2','비밀번호 재설정');
  title.id='resetTitle';
  title.tabIndex=-1;
  form.prepend(title);
  $('reset').addEventListener('click',()=>title.focus());
  for(const id of ['login','signup']){
    // 같은 탭을 실수로 다시 눌러도 작성 중인 정보가 지워지지 않게 한다.
    $(id).addEventListener('click',event=>{
      if(mode===id)event.stopImmediatePropagation();
    },true);
  }
  const help=$('recovering').querySelector('small');
  help.id='recoveryHelp';
  $('recovery').setAttribute('aria-describedby',help.id);

  // 긴 암호는 원할 때만 확인한다. 확인용 암호와 복구 코드는 항상 가려 둔다.
  const wrap=node('div','','passwordField'),peek=node('button','보기');
  password.before(wrap);
  wrap.append(password,peek);
  // 암호를 잠시 보이게 해도 키보드가 철자를 검사하거나 대소문자를 바꾸지 않게 한다.
  password.spellcheck=false;
  password.autocapitalize='none';
  password.setAttribute('autocorrect','off');
  peek.type='button';
  peek.setAttribute('aria-controls',password.id);
  function reveal(visible){
    password.type=visible?'text':'password';
    peek.textContent=visible?'숨기기':'보기';
    peek.setAttribute('aria-label','비밀번호 '+peek.textContent);
  }
  reveal(false);
  peek.onclick=()=>reveal(password.type==='password');
  window.addEventListener('blur',()=>reveal(false));
  document.addEventListener('visibilitychange',()=>{if(document.hidden)reveal(false)});
  window.addEventListener('pagehide',()=>reveal(false));

  // 처음 잘못 입력한 칸 하나에만 안내를 붙인다. 화면 읽기 도구에는 기존 설명도 함께 전달한다.
  const hint=node('small','','authHint');
  hint.id='authHint';
  hint.setAttribute('role','alert');
  let current,description;
  function clearHint(){
    if(!current)return;
    current.removeAttribute('aria-invalid');
    if(description)current.setAttribute('aria-describedby',description);
    else current.removeAttribute('aria-describedby');
    hint.remove();
    current=null;
  }
  function showHint(field,text){
    clearHint();
    current=field;
    description=field.getAttribute('aria-describedby');
    field.setAttribute('aria-invalid','true');
    // 만 14세 미만은 연령 선택 바로 아래에 이미 안내가 있다.
    if(text){
      const group=field.closest('label,.passwordField')||field;
      group.after(hint);
      hint.textContent=text;
      field.setAttribute('aria-describedby',[hint.id,description].filter(Boolean).join(' '));
    }
    field.focus({preventScroll:true});
    const area=field.getBoundingClientRect();
    const bottom=(text?hint:$('ageHelp')).getBoundingClientRect().bottom;
    if(area.top<40||bottom>window.innerHeight-12)field.scrollIntoView({block:'center'});
  }
  const missing={
    username:'아이디를 입력해 주세요.',password:'비밀번호를 입력해 주세요.',
    confirm:'같은 비밀번호를 한 번 더 입력해 주세요.',recovery:'보관한 복구 코드를 입력해 주세요.',
    ageBand:'연령대를 선택해 주세요.',guardianDeclared:'법정대리인의 동의를 받은 뒤 체크해 주세요.',
    terms:'이용약관을 읽고 동의해 주세요.',privacy:'개인정보 수집·이용 안내를 읽고 동의해 주세요.'
  };
  // 브라우저의 필수 항목 검사는 그대로 두고, 금방 사라지는 말풍선만 한글 안내로 바꾼다.
  form.addEventListener('invalid',event=>{
    const field=event.target;
    if(!Object.hasOwn(missing,field.id)||$('guest').hidden)return;
    event.preventDefault();
    if(form.querySelector(':invalid')!==field)return;
    reveal(false);
    let message=missing[field.id];
    if(!field.validity.valueMissing){
      if(field.id==='ageBand'&&field.value==='under14')message='';
      else if(field.id==='username')message='영문 소문자, 숫자, 밑줄(_)로 4~24자를 입력해 주세요.';
      else message='비밀번호는 15~128자로 입력해 주세요.';
    }
    showHint(field,message);
  },true);
  form.addEventListener('input',event=>{
    const related=current===confirmPassword&&event.target===password||
      current===$('guardianDeclared')&&event.target===$('ageBand');
    if(event.target===current||related)clearHint();
  });
  form.addEventListener('reset',()=>{clearHint();reveal(false)});
  form.addEventListener('submit',event=>{
    reveal(false);
    clearHint();
    // 두 암호가 다르면 서버 요청 전에 확인 칸으로 이동한다.
    if(confirmPassword.required&&password.value!==confirmPassword.value){
      event.preventDefault();
      event.stopImmediatePropagation();
      showHint(confirmPassword,'비밀번호가 서로 달라요. 위와 똑같이 입력해 주세요.');
    }
  },true);
})();
