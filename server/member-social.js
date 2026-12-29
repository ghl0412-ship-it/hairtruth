// 회원 전용 화면에서만 사용한다. 로그인 탭을 떠나거나 사이트를 닫으면 남은 인증값을 재사용할 수 없다.
(()=>{
  const services={
    naver:['네이버','https://nid.naver.com/oauth2.0/authorize'],
    kakao:['카카오','https://kauth.kakao.com/oauth/authorize'],
    google:['Google','https://accounts.google.com/o/oauth2/v2/auth']
  };
  const known=id=>Object.hasOwn(services,id);
  const validState=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
  const channel=state=>new BroadcastChannel('ht-auth-'+state);
  // 인증 사이트가 연 작은 창이다. 주소에서 인증 코드를 즉시 지우고 원래 탭에 한 번만 전달한다.
  const params=new URLSearchParams(location.search);
  if(params.has('provider')||params.has('code')||params.has('state')){
    history.replaceState(null,'',location.pathname+'#sign-in');
    const provider=params.get('provider'),state=params.get('state');
    const valid=known(provider)&&validState(state)&&params.getAll('state').length===1&&params.getAll('provider').length===1;
    if(valid&&typeof BroadcastChannel==='function'){
      const back=channel(state);
      back.postMessage({provider,state,code:!params.has('error')&&params.getAll('code').length===1?params.get('code'):null});
      back.close();
    }
    // 창이 닫힐 때 사진 정리 담당 코드가 기존 요소를 찾을 수 있게 원래 화면은 숨기기만 한다.
    for(const child of document.body.children)child.hidden=true;
    document.body.append(node('p','이 창을 닫고 헤어트루스 화면으로 돌아가세요.'));
    if(valid)window.close();
    return;
  }
  if(typeof BroadcastChannel!=='function')return;
  const guest=node('div','','socialArea'),manage=node('div','','socialArea');
  guest.id='socialLogin';manage.id='socialManage';
  guest.hidden=manage.hidden=true;
  $('reset').after(guest);
  $('withdrawForm').before(manage);
  const normalTitle=$('manage').textContent;
  let version=0,cancel;
  // 인증 사이트가 별도 창으로 분리되면 브라우저가 열린 창도 닫혔다고 알릴 수 있다.
  // 원래 화면에서 직접 취소할 수 있게 하고, 완료 여부는 같은 사이트에서 돌아온 답만 보고 정한다.
  const dismiss=node('button','인증 취소','action');
  dismiss.id='cancelSocial';
  dismiss.type='button';
  dismiss.hidden=true;
  dismiss.onclick=()=>cancel?.();
  $('message').after(dismiss);
  // 원래 창에만 갖고 있는 난수다. 인증 주소와 외부 제공자에 전달하지 않는다.
  function randomKey(){
    return Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('');
  }
  async function authorize(provider,op,password=''){
    if(busy||!known(provider))return;
    const purpose=active?'link':'login';
    if(op!=='login'&&!confirm(services[provider][0]+(op==='unlink'?' 연결을 해제할까요?':' 계정을 연결할까요?')))return;
    const popup=op==='unlink'?null:window.open('about:blank','_blank','popup,width=500,height=720');
    // 이미 로그인한 회원에게는 다시 로그인하라는 안내 대신 연결을 재시도하는 방법을 알려 준다.
    if(op!=='unlink'&&!popup){
      say(active?'팝업을 허용한 뒤 계정을 다시 연결해 주세요.':'팝업을 허용하거나 아이디로 로그인해 주세요.',true);
      $('message').focus();
      return;
    }
    // 다른 사이트가 원래 회원 창의 주소를 바꾸지 못하게 연결을 먼저 끊는다.
    if(popup)popup.opener=null;
    const browserKey=randomKey();
    await run(async(call,guard)=>{
      let bus,timer;
      try{
        if(op==='unlink'){
          await call('socialUnlink',{provider,password,confirm:true});
          await list();
          say('연결을 해제했어요.');
          return;
        }
        const fields={provider,purpose,browserKey};
        const {url,state}=await call('socialStart',{...fields,...(active?{password,confirm:true}:{})});
        password='';
        const target=new URL(url);
        if(!validState(state)||target.origin+target.pathname!==services[provider][1]||target.username||target.password||
          target.searchParams.get('state')!==state||target.searchParams.getAll('state').length!==1)throw Error();
        bus=channel(state);
        say(services[provider][0]+' 창에서 인증을 마쳐 주세요.');
        const reply=new Promise(resolve=>{
          cancel=()=>resolve(null);
          bus.onmessage=e=>{
            if(e.origin===location.origin&&e.data?.state===state&&e.data?.provider===provider)resolve(e.data.code);
          };
          timer=setTimeout(cancel,300000);
          dismiss.hidden=false;
          dismiss.focus();
        });
        popup.location.replace(url);
        const code=await reply;
        dismiss.hidden=true;
        guard();
        if(typeof code!=='string'||!code)return say('간편 인증을 취소했거나 시간이 지났어요.',true);
        const started=Date.now();
        await call('socialFinish',{...fields,state,code});
        if(purpose==='login'){
          $('auth').reset();
          startSession(services[provider][0]+' 회원',started);
          await showMember(call,'로그인했어요.');
        }else{
          await list();
          say(services[provider][0]+' 계정을 연결했어요.');
        }
      }catch(error){
        guard();
        if(error.status===401)throw error;
        say(error.status&&error.status<500?error.message:'간편 인증을 완료하지 못했어요. 계정 연결 상태를 다시 확인해 주세요.',true);
      }finally{
        cancel=null;
        dismiss.hidden=true;
        clearTimeout(timer);
        bus?.close();
        if(popup&&!popup.closed)popup.close();
      }
    });
  }
  // 아직 운영자가 설정하지 않은 로그인 버튼을 보여 주지 않는다. 연결 해제는 제공자 중단 중에도 가능하다.
  async function list(){
    const turn=++version;
    guest.hidden=manage.hidden=true;
    guest.replaceChildren();manage.replaceChildren();
    $('manage').textContent=normalTitle;
    if(!active&&(mode!=='login'||$('guest').hidden))return;
    if(active&&($('member').hidden||!$('toReview')?.hidden))return;
    const account=active;
    try{
      const data=await api('socialList');
      if(turn!==version||account!==active)return;
      const names=Object.keys(services).filter(id=>data.providers.includes(id)||(active&&data.linked.includes(id)));
      if(!names.length)return;
      const panel=active?manage:guest;
      let password;
      if(active){
        $('manage').textContent='계정 관리';
        panel.append(node('strong','간편 로그인'),node('small','계정을 연결하면 다음부터 간편하게 로그인할 수 있어요. 비밀번호를 재설정하면 연결이 해제돼요.'));
        const label=node('label','현재 비밀번호');
        password=node('input');
        password.type='password';password.minLength=15;password.maxLength=128;
        password.id='linkPassword';password.autocomplete='off';password.required=true;
        label.append(password);
        panel.append(label);
      }else panel.append(node('small','미리 연결한 계정으로 로그인'));
      for(const id of names){
        const op=!active?'login':data.linked.includes(id)?'unlink':'link';
        const action=node('button',services[id][0]+({login:' 로그인',link:' 연결',unlink:' 연결 해제'})[op]);
        action.type='button';
        action.dataset.provider=id;
        action.dataset.operation=op;
        action.onclick=()=>{
          if(password&&!password.reportValidity())return;
          const secret=password?.value;
          if(password)password.value='';
          authorize(id,op,secret);
        };
        panel.append(action);
      }
      panel.hidden=false;
    }catch{/* 간편 로그인 목록을 받지 못해도 기존 로그인과 비밀번호 복구는 계속 사용할 수 있다. */}
  }
  const changes=new MutationObserver(()=>{if(!active)cancel?.();list()});
  for(const id of ['guest','member'])changes.observe($(id),{attributes:true,attributeFilter:['hidden']});
  changes.observe($('login'),{attributes:true,attributeFilter:['aria-pressed']});
  // 계정 설정을 닫거나 창을 벗어날 때 재확인용 비밀번호는 남기지 않는다.
  const clear=()=>{if($('linkPassword'))$('linkPassword').value=''};
  $('settings').addEventListener('toggle',()=>{if(!$('settings').open)clear()});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)clear()});
  window.addEventListener('pagehide',()=>{clear();cancel?.()});
  list();
})();
