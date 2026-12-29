(function () {
  'use strict';

  var trackedLinks = {
    'https://blog.naver.com/hair_truth': 'blog_click',
    'https://blog.naver.com/ghl0412': 'blog_click',
    'https://docs.google.com/forms/d/e/1FAIpQLSfzLDILyNgFxTaTLzO3Gt4l86FhPUPzcrwuTO4UfRlKgAgMlQ/viewform': 'survey_click',
    'https://open.kakao.com/o/gSX50zki': 'openchat_click'
  };

  // 직접 켠 탭에서만 숫자를 세고, 외부 분석 서비스에는 아무것도 보내지 않는다.
  const toggle=document.querySelector('[data-count-toggle]');
  if(!toggle)return;
  const list=document.querySelector('[data-count-list]');
  const state=document.querySelector('[data-count-status]');
  const key='ht.usage.tab.v1';
  const labels={
    page_open:'페이지 열기',detail_open:'병원 상세 확인',pair_open:'두 곳 비교 선택',
    compare_complete:'견적 계산 완료',consult_open:'상담 준비 시작',call_click:'전화 버튼',
    blog_click:'블로그 이동',survey_click:'설문 이동',openchat_click:'오픈채팅 이동'
  };
  let counts=null;
  // 외부 링크는 이미 공개된 고정 주소만 분류한다. 주소, 문구, 방문 경로는 보관하지 않는다.
  function classify({link_url,link_text,page_path}){
    if(!link_text||!page_path||!Object.hasOwn(trackedLinks,link_url))return null;
    return trackedLinks[link_url];
  }
  function draw(){
    list.replaceChildren();
    toggle.textContent=counts?'기록 중지하고 지우기':'횟수 기록 시작';
    toggle.setAttribute('aria-pressed',String(!!counts));
    list.hidden=!counts;
    state.textContent=counts?'이 탭에서만 기록하고 있어요.':'기록이 꺼져 있어요.';
    if(counts)for(const [name,label] of Object.entries(labels)){
      const row=document.createElement('li');
      row.textContent=label+' '+counts[name]+'회';
      list.append(row);
    }
  }
  function update(){
    draw();
    try{
      if(counts)sessionStorage.setItem(key,JSON.stringify(counts));
      else sessionStorage.removeItem(key);
    }catch{state.textContent='저장소에 접근할 수 없어요. 현재 화면에서만 바뀝니다.'}
  }
  function add(name){
    if(!counts||!Object.hasOwn(labels,name))return;
    counts[name]=Math.min(999999,counts[name]+1);
    update();
  }
  // 뒤로 가기로 이전 탭 화면이 되살아나도 이미 끈 기록이 다시 시작되지 않게 한다.
  function load(){
    counts=null;
    try{
      const data=JSON.parse(sessionStorage.getItem(key)||'null');
      if(data&&Object.keys(labels).every(name=>Number.isSafeInteger(data[name])&&data[name]>=0&&data[name]<=999999)){
        counts=Object.fromEntries(Object.keys(labels).map(name=>[name,data[name]]));
      }
    }catch{}
    if(counts)add('page_open');else draw();
  }
  toggle.addEventListener('click',()=>{
    if(counts){counts=null;update()}
    else{
      counts=Object.fromEntries(Object.keys(labels).map(name=>[name,0]));
      add('page_open');
    }
  });
  document.addEventListener('click',event=>{
    if(!counts)return;
    if(event.target.closest('[data-pair]:enabled'))return add('pair_open');
    if(event.target.closest('[data-check]'))return add('consult_open');
    const anchor=event.target.closest('a[href]');
    if(!anchor)return;
    if(anchor.protocol==='tel:')return add('call_click');
    add(classify({link_url:anchor.href,link_text:anchor.textContent.trim(),page_path:location.pathname}));
  },true);
  document.addEventListener('toggle',e=>{if(e.target.matches('.clinic-detail[open]'))add('detail_open')},true);
  document.addEventListener('ht:comparison-complete',()=>add('compare_complete'));
  window.addEventListener('pageshow',load);
})();
