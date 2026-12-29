'use strict';
// 기존 링크가 회원 정보나 영수증을 저장하지 않도록 안내만 제공한다.
const BETA_COLLECTION_NOTICE='회원가입과 후기 접수는 준비 중입니다. 채팅방에 영수증을 올리지 마세요.';
function showToast(message){
  let note=document.getElementById('beta-notice');
  if(!note){
    note=document.createElement('p');
    note.id='beta-notice';
    note.className='note wrap';
    note.setAttribute('role','status');
    document.querySelector('main').prepend(note);
  }
  note.textContent=message;
}
function doLogin(){ showToast(BETA_COLLECTION_NOTICE); return; }
function doRegister(){ showToast(BETA_COLLECTION_NOTICE); return; }
function approveReview(id){ showToast(BETA_COLLECTION_NOTICE); }
function rejectReview(id){ showToast(BETA_COLLECTION_NOTICE); }
function openHospitalForm(id){ showToast(BETA_COLLECTION_NOTICE); return; }
function saveHospital(){ showToast(BETA_COLLECTION_NOTICE); return; }
function deleteHospital(id){ showToast(BETA_COLLECTION_NOTICE); return; }

// 메뉴는 헤더 바로 아래에 붙이고 화면 크기나 포커스가 바뀌면 닫는다.
const toggle=document.querySelector('.toggle');
const menu=document.querySelector('#menu');
function setMenu(open){
  toggle.setAttribute('aria-expanded',String(open));
  toggle.textContent=open?'닫기':'메뉴';
  menu.classList.toggle('open',open);
}
toggle.addEventListener('click',()=>setMenu(!menu.classList.contains('open')));
for(const type of ['click','focusin']){
  // 메뉴를 벗어나 로그인 링크나 본문으로 이동하면 목록이 내용을 덮지 않게 닫는다.
  document.addEventListener(type,e=>{
    if(menu.classList.contains('open')&&!menu.contains(e.target)&&!toggle.contains(e.target))setMenu(false);
  });
}
menu.addEventListener('click',e=>{if(e.target.closest('a'))setMenu(false)});
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&menu.classList.contains('open')){
    setMenu(false);
    toggle.focus();
  }
});
matchMedia('(max-width:1000px)').addEventListener('change',()=>setMenu(false));

// 링크와 본문에 동일한 식별자를 사용한다. 잘못된 주소는 첫 항목으로 복구한다.
const links=[...document.querySelectorAll('[data-guide] a')];
function selectGuide(){
  if(!links.length)return;
  const selected=links.find(link=>link.hash===location.hash)||links[0];
  for(const link of links){
    const panel=document.getElementById(link.hash.slice(1));
    panel.hidden=link!==selected;
    if(link===selected)link.setAttribute('aria-current','true');
    else link.removeAttribute('aria-current');
  }
}
links.forEach(link=>link.addEventListener('click',e=>{
  if(e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;
  e.preventDefault();
  if(location.hash!==link.hash)history.pushState(null,'',link.hash);
  selectGuide();
}));
window.addEventListener('hashchange',selectGuide);
window.addEventListener('popstate',selectGuide);
selectGuide();
const ranks=document.querySelectorAll('[data-rank] button');
ranks.forEach(item=>item.addEventListener('click',()=>{
  ranks.forEach(button=>button.setAttribute('aria-pressed',String(item===button)));
  document.querySelector('#count').textContent=item.textContent+' · 인증 후기 0건';
}));

// 진단명이나 추정 금액을 만들지 않고 방문자가 고른 조건을 질문 목록으로 바꾼다.
const steps=[
  ['어떤 상담을 준비하나요?',['처음 방문','다른 병원과 비교','재방문','아직 미정']],
  ['어떤 변화가 궁금한가요?',['이마선 변화','정수리 변화','전체적인 변화','부분적으로 빠짐','잘 모르겠어요']],
  ['변화를 처음 느낀 시기는 언제인가요?',['6개월 미만','6개월 이상 1년 미만','1년 이상','정확히 모름']],
  ['어떤 항목을 알아보고 있나요?',['진찰과 검사','약물치료','시술','모발이식','아직 미정']],
  ['비용을 어느 단위로 비교할까요?',['1회','한 달','전체 치료 기간']],
  ['비용에서 가장 궁금한 점은 무엇인가요?',['검사비','약값','사후 관리비','추가 비용 전체']],
  ['예산에 맞춰 상담할까요?',['예산 상한이 있어요','총액을 먼저 알고 싶어요','아직 모르겠어요']]
];
const dialog=document.querySelector('dialog');
const area=document.querySelector('#steps');
let current=0,answers=[],opener;
function make(tag,text,cls=''){
  const el=document.createElement(tag);
  el.textContent=text;
  el.className=cls;
  return el;
}
function button(label,action,cls){
  const el=make('button',label,cls);
  el.addEventListener('click',action);
  return el;
}
function render(){
  area.replaceChildren();
  const done=current===steps.length;
  const title=make('h3',done?'병원에 물어볼 질문':steps[current][0]);
  title.tabIndex=-1;
  area.append(make('small',done?'7 / 7':(current+1)+' / 7'),title);
  const actions=make('div','','actions');
  if(current)actions.append(button('이전',()=>{current--;render()}));
  if(done){
    const items=make('ul','');
    const questions=[
      answers[0]==='처음 방문'?'첫 방문에 필요한 검사와 진찰료는 얼마인가요?':'상담 전에 어떤 기록을 준비하면 좋을까요?',
      '변화 양상과 시기를 어떻게 확인하면 좋을까요?',
      (answers[3]==='아직 미정'?'진료':answers[3])+' 비용을 '+answers[4]+' 기준으로 알려주실 수 있나요?',
      answers[5]+'도 견적에 포함되나요?',
      answers[6]===steps[6][1][0]?'예산을 넘기 전에 선택 항목과 필수 항목을 나눠 안내받을 수 있나요?':'추가 비용까지 포함한 총액은 얼마인가요?'
    ];
    questions.forEach(text=>items.append(make('li',text)));
    area.append(make('p','상담 메모 · '+answers.slice(0,3).join(' / ')),items,make('p','의료 진단이나 치료 추천 결과가 아닙니다.'));
    const find=make('a','병원 찾기','primary');
    find.href='hospitals.html';
    actions.append(button('다시 시작',()=>{answers=[];current=0;render()}),find);
  }else{
    const next=button(current===steps.length-1?'질문 보기':'다음',()=>{current++;render()},'primary');
    next.disabled=!answers[current];
    for(const value of steps[current][1]){
      const opt=button(value,()=>{
        answers[current]=value;
        area.querySelectorAll('.option').forEach(b=>b.setAttribute('aria-pressed',String(b===opt)));
        next.disabled=false;
      },'option');
      opt.setAttribute('aria-pressed',String(answers[current]===value));
      area.append(opt);
    }
    actions.append(next);
  }
  area.append(actions);
  title.focus({preventScroll:true});
  dialog.scrollTop=0;
}
function openDiag(trigger){
  opener=trigger&&menu.contains(trigger)&&menu.classList.contains('open')?toggle:trigger;
  setMenu(false);
  current=0;
  answers=[];
  dialog.showModal();
  render();
}
document.querySelectorAll('[data-check]').forEach(b=>b.addEventListener('click',()=>openDiag(b)));
dialog.querySelector('[data-close]').addEventListener('click',()=>dialog.close());
dialog.addEventListener('close',()=>{
  answers=[];
  area.replaceChildren();
  opener?.focus();
});
const openMode=new URLSearchParams(location.search).get('open');
// 예전 자가진단 링크는 자가진단 창에서 처리하고, 상담 준비는 별도로 엽니다.
if(openMode==='consult')openDiag();
if(openMode==='auth'||openMode==='review')showToast(BETA_COLLECTION_NOTICE);

// 지역 버튼은 검색어만 채운다. 구글 지도로 이동할 때는 사용자가 직접 검색 버튼을 누른다.
for(const region of document.querySelectorAll('[data-region]')){
  region.addEventListener('click',()=>{
    const field=document.querySelector('#area');
    field.value=region.dataset.region+' 피부과';
    field.focus();
  });
}

// 병원 검색어는 브라우저 안에서만 사용한다. 비교할 때는 공개 목록 번호만 넘긴다.
const localSearch=document.querySelector('#local-area');
if(localSearch){
  const clinics=[...document.querySelectorAll('[data-clinic]')];
  const selected=new Set();
  const pair=document.querySelector('[data-pair]');
  const normalize=text=>text.normalize('NFC').replace(/\s/g,'').toLowerCase();
  // 한글 한 글자마다 모음 21개와 받침 28가지 조합이 순서대로 놓인다.
  // 글자의 순번을 그 묶음으로 나누면 첫 자음이 나온다. 숫자와 영문은 그대로 둔다.
  const firstLetters='ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
  const initialText=text=>text.replace(/[가-힣\u1100-\u1112]/gu,char=>{
    const code=char.charCodeAt(0);
    return firstLetters[code>=0xac00?Math.floor((code-0xac00)/(21*28)):code-0x1100];
  });
  // 병원명과 주소가 서로 이어져 우연히 검색되는 일을 막는다.
  const searchable=new Map(clinics.map(clinic=>{
    const parts=['h2','[itemprop="address"]'].map(selector=>normalize(clinic.querySelector(selector).textContent));
    return [clinic,{parts:[...parts,clinic.dataset.clinic],initials:parts.map(initialText)}];
  }));
  const districts=[...document.querySelectorAll('[data-area]')];
  const savedOnly=document.querySelector('[data-saved-only]');
  const forget=document.querySelector('[data-forget]');
  const noHits=document.querySelector('[data-no-hits]');
  const saveNote=document.querySelector('[data-save-note]');
  const chosen=document.querySelector('[data-chosen]');
  const byId=new Map(clinics.map(c=>[c.dataset.clinic,c]));
  const saved=new Set();
  let district='',filterSaved=false;
  // 찜한 목록에는 공개된 병원 번호만 넣는다. 회원 정보나 검색어, 개인별 비용은 저장하지 않는다.
  const savedKey='ht.directory.tab.v1';
  function restore(){
    try{
      const ids=JSON.parse(sessionStorage.getItem(savedKey)||'[]');
      if(!Array.isArray(ids))return;
      saved.clear();
      for(const id of ids)if(byId.has(id))saved.add(id);
    }catch{saveNote.textContent='이 브라우저에서는 현재 화면에서만 찜할 수 있어요.'}
  }
  function persist(){
    try{
      if(saved.size)sessionStorage.setItem(savedKey,JSON.stringify([...saved]));
      else sessionStorage.removeItem(savedKey);
      saveNote.textContent=saved.size?'이 탭을 닫으면 찜한 병원은 지워져요.':'찜한 병원은 이 탭에서만 볼 수 있어요.';
    }catch{saveNote.textContent='이 브라우저에서는 현재 화면에서만 찜할 수 있어요.'}
  }
  // 목록을 좁혀도 비교에 고른 병원을 잃지 않도록 위쪽에 따로 표시한다.
  function pick(id){
    if(selected.has(id))selected.delete(id);
    else if(selected.size<2)selected.add(id);
    updateList();
  }
  function updateList(){
    // 입력한 조건이 있을 때만 초기화 버튼을 보인다. 비교할 병원과 찜은 지우지 않는다.
    document.querySelector('[data-all]').hidden=!localSearch.value&&!district&&!filterSaved;
    saveNote.hidden=!saved.size&&!saveNote.textContent.includes('브라우저');
    const words=localSearch.value.trim().split(/\s+/).map(w=>normalize(w).replaceAll('-',''));
    districts.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.area===district)));
    savedOnly.textContent='찜한 곳 '+saved.size;
    savedOnly.setAttribute('aria-pressed',String(filterSaved));
    forget.hidden=!saved.size;
    let found=0,retained=0;
    for(const clinic of clinics){
      const name=clinic.querySelector('h2').textContent.trim();
      const id=clinic.dataset.clinic;
      const picked=selected.has(id);
      const {parts,initials}=searchable.get(clinic);
      const hit=(!filterSaved||saved.has(id))&&(!district||district===clinic.dataset.dong)&&words.every(w=>
        parts.some(part=>part.includes(w))||
        (/^[ㄱ-ㅎ\u1100-\u1112]+$/u.test(w)&&initials.some(part=>part.includes(initialText(w)))));
      // 검색 중에는 먼저 고른 병원도 보이게 한다. 동별 필터나 찜 목록에서는 위의 선택 칸만 유지한다.
      const keep=picked&&!district&&!filterSaved&&!hit;
      clinic.hidden=!hit&&!keep;
      if(keep)retained++;
      if(hit)found++;
      const control=clinic.querySelector('[data-select]');
      control.setAttribute('aria-pressed',String(picked));
      control.textContent=picked?'선택 해제':'비교 선택';
      // 음성으로도 병원 이름과 현재 버튼의 동작을 함께 들을 수 있게 한다.
      control.setAttribute('aria-label',clinic.querySelector('h2').textContent.trim()+' '+control.textContent);
      control.disabled=!picked&&selected.size===2;
      const heart=clinic.querySelector('[data-save]');
      heart.setAttribute('aria-pressed',String(saved.has(id)));
      heart.textContent=saved.has(id)?'♥ 찜 해제':'♡ 찜하기';
      heart.setAttribute('aria-label',name+(saved.has(id)?' 찜 해제':' 찜하기'));
    }
    document.querySelector('#matches').textContent='검색 결과 '+found+'곳 · 비교 '+selected.size+'/2'+(retained?' · 선택 '+retained+'곳 추가 표시':'');
    noHits.hidden=found>0;
    noHits.querySelector('p').textContent=filterSaved&&!saved.size?'아직 찜한 곳이 없어요. 병원 이름 아래의 찜하기를 눌러 보세요.':'조건에 맞는 병원이 없어요. 동네나 병원 이름을 바꿔 보세요.';
    chosen.replaceChildren();
    for(const id of selected){
      const name=byId.get(id).querySelector('h2').textContent;
      const remove=button(name+' ×',()=>{
        pick(id);
        (chosen.querySelector('button')||localSearch).focus({preventScroll:true});
      });
      remove.setAttribute('aria-label',name+' 비교에서 제외');
      chosen.append(remove);
    }
    pair.disabled=selected.size!==2;
  }
  for(const clinic of clinics){
    const id=clinic.dataset.clinic;
    clinic.querySelector('[data-select]').addEventListener('click',()=>pick(id));
    clinic.querySelector('[data-save]').addEventListener('click',()=>{
      if(saved.has(id))saved.delete(id);else saved.add(id);
      persist();
      updateList();
      if(clinic.hidden)savedOnly.focus({preventScroll:true});
    });
  }
  for(const b of districts)b.addEventListener('click',()=>{
    district=b.dataset.area;
    localSearch.value='';
    updateList();
  });
  savedOnly.addEventListener('click',()=>{filterSaved=!filterSaved;updateList()});
  forget.addEventListener('click',()=>{
    saved.clear();
    filterSaved=false;
    persist();
    updateList();
    savedOnly.focus({preventScroll:true});
  });
  localSearch.addEventListener('input',updateList);
  // 빈 목록에서도 검색창으로 돌아가 같은 동작을 할 수 있다.
  function resetSearch(){
    district='';
    filterSaved=false;
    localSearch.value='';
    updateList();
    localSearch.focus();
  }
  document.querySelector('[data-all]').addEventListener('click',resetSearch);
  document.querySelector('[data-again]').addEventListener('click',resetSearch);
  pair.addEventListener('click',()=>{
    if(selected.size===2)location.href='price.html?pair='+[...selected].join(',')+'#compare';
  });
  restore();
  updateList();
  window.addEventListener('pageshow',e=>{if(e.persisted){restore();updateList()}});
}

// 금액이 하나라도 비었거나 올바르지 않으면 가격 차이를 확정하지 않는다.
const costs=document.querySelector('.cost-grid');
if(costs){
  const names=new Map(costs.dataset.names.split('|').map(item=>item.split(':')));
  const pair=(new URLSearchParams(location.search).get('pair')||'').split(',');
  const labels=['병원 A','병원 B'];
  if(pair.length===2&&pair[0]!==pair[1]&&pair.every(n=>names.has(n))){
    costs.querySelectorAll('[data-name]').forEach((node,i)=>{
      labels[i]=names.get(pair[i]);
      for(const field of costs.querySelectorAll('input')){
        const key='병원 '+(i===0?'A':'B');
        field.setAttribute('aria-label',field.getAttribute('aria-label').replace(key,labels[i]));
      }
      node.textContent=labels[i];
    });
  }
  const money=n=>n.toLocaleString('ko-KR')+'원';
  const fields=[...costs.querySelectorAll('input')];
  const summaries=costs.querySelectorAll('[data-total]');
  const difference=document.querySelector('#difference');
  const breakdown=document.querySelector('#per-item');
  const unit=document.querySelector('#quote-unit');
  // 금액을 잘못 적었을 때 화면 아래까지 내려가지 않아도 잘못된 칸과 고치는 방법을 볼 수 있다.
  const warning='0부터 999,999,999까지 원 단위 숫자로 적어 주세요.';
  const hints=new Map();
  fields.forEach((field,index)=>{
    const wrap=make('div','','cost-field');
    const hint=make('small','숫자만 입력 (최대 9자리)');
    hint.id='amount-help-'+index;
    hint.hidden=true;
    field.before(wrap);
    wrap.append(field,hint);
    hints.set(field,hint);
  });
  let completed=false;
  function recalculate(){
    const sums=[0,0],counts=[0,0],invalid=[false,false];
    for(const field of fields){
      const side=field.dataset.cost==='A'?0:1;
      const raw=field.value.trim();
      const value=Number(raw.replaceAll(',',''));
      const valid=/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(raw)&&value<=999999999;
      field.setAttribute('aria-invalid',String(!!raw&&!valid));
      const hint=hints.get(field);
      hint.hidden=!raw||valid;
      field.setAttribute('aria-describedby',hint.hidden?'cost-help':hint.id);
      if(valid){sums[side]+=value;counts[side]++}
      else if(raw)invalid[side]=true;
    }
    summaries.forEach((el,i)=>{
      el.textContent=invalid[i]?'입력 확인':counts[i]===4?money(sums[i]):'미확인';
    });
    const gap=Math.abs(sums[0]-sums[1]);
    // 각 병원의 같은 항목이 모두 확인돼야 항목별 차액을 보여 준다.
    const ready=!invalid.some(Boolean)&&counts.every(n=>n===4);
    breakdown.hidden=!ready;
    const list=breakdown.querySelector('ul');
    list.replaceChildren();
    if(ready){
      ['진찰료','검사비','약값','시술·기타'].forEach((item,i)=>{
        const delta=Number(fields[i*2].value.replaceAll(',',''))-Number(fields[i*2+1].value.replaceAll(',',''));
        list.append(make('li',item+' · '+(delta===0?'같은 금액':labels[delta<0?0:1]+' 쪽이 '+money(Math.abs(delta))+' 낮음')));
      });
      // 이용 횟수만 알린다. 같은 견적을 고칠 때마다 중복 집계하지 않는다.
      if(!completed)document.dispatchEvent(new Event('ht:comparison-complete'));
      completed=true;
    }
    difference.textContent=invalid.some(Boolean)?warning:
      counts.some(n=>n!==4)?'두 병원의 항목을 모두 입력하면 차액이 표시됩니다.':
      unit.value+' 기준 · '+(gap?labels[sums[0]<sums[1]?0:1]+'의 입력 합계가 '+money(gap)+' 더 낮습니다.':'입력한 두 금액이 같습니다.');
  }
  unit.addEventListener('change',recalculate);
  costs.addEventListener('input',recalculate);
  function clearQuote(){
    completed=false;
    fields.forEach(field=>field.value='');
    recalculate();
  }
  document.querySelector('[data-clear]').addEventListener('click',()=>{
    clearQuote();
    fields[0].focus();
  });
  window.addEventListener('pagehide',clearQuote);
  recalculate();
}

// 질문 본문도 함께 검색한다. 검색어는 주소나 서버에 기록하지 않는다.
const findGuide=document.querySelector('#find-guide');
if(findGuide){
  const output=document.querySelector('#guide-result');
  const clean=t=>t.toLowerCase().replace(/\s/g,'');
  const panels=links.map(a=>document.getElementById(a.hash.slice(1)));
  function filter(){
    const term=clean(findGuide.value);
    // 검색어를 썼을 때만 지우기 동작을 제공한다.
    document.querySelector('#reset-guide').hidden=!findGuide.value;
    let count=0;
    panels.forEach((p,i)=>{
      const hit=clean(p.textContent).includes(term);
      links[i].hidden=!hit;
      if(hit)count++;
      if(term){
        links[i].removeAttribute('aria-current');
        p.hidden=!hit;
      }
    });
    if(!term)selectGuide();
    output.textContent=term?(count?'관련 항목 '+count+'개 · 이름을 누르면 해당 항목만 봅니다.':'검색 결과가 없습니다. 약물, 검사, 비용 등으로 검색해 보세요.'):'';
  }
  function reset(){findGuide.value='';filter()}
  findGuide.addEventListener('input',filter);
  document.querySelector('#reset-guide').onclick=()=>{reset();findGuide.focus()};
  for(const a of links)a.addEventListener('click',reset);
  window.addEventListener('popstate',reset);
  window.addEventListener('pageshow',filter);
}
// 시험판에서만 생성되는 영역. 승인된 문장만 표시하고 삭제·만료를 반영한다.
const feed=document.querySelector('#experiences');
if(feed){
  let version=0;
  async function readFeed(){
    const turn=++version;
    try{
      const response=await fetch('/api/experiences',{cache:'no-store'});
      if(!response.ok)throw Error();
      const rows=await response.json();
      if(turn!==version)return;
      const items=rows.map(value=>{const p=document.createElement('p');p.textContent=value;return p});
      feed.replaceChildren(...items);
      if(!rows.length)feed.textContent='승인된 시험 후기가 없습니다.';
    }catch{if(turn===version)feed.textContent='시험 후기를 불러오지 못했습니다.'}
  }
  const changes=new BroadcastChannel('hairtruth-local-account');
  changes.onmessage=readFeed;
  window.addEventListener('pageshow',readFeed);
  window.addEventListener('focus',readFeed);
  setInterval(()=>{if(!document.hidden)readFeed()},15000);
}
/* 자동 생성 시작 · 아래 내용은 scripts 폴더에서 수정하세요. */
;(function installSelfCheck(){
  const template=document.getElementById('selfTemplate');
  const triggers=document.querySelectorAll('[data-self-open]');
  if(!template||!triggers.length)return;
  // 시기와 부위, 가족력과 생활 변화 등을 상담 때 정리하는 참고 자료다.
  // https://www.aad.org/public/diseases/hair-loss/treatment/diagnosis-treat
  // https://www.nhs.uk/symptoms/hair-loss/
  // 예산·성별로 진단명이나 치료 효과를 추측하지 않는다. 모든 질문에서 답하지 않을 수 있다.
  const questions=[
    ['부위','어느 부분이 가장 신경 쓰이나요?',['이마선이나 양쪽 관자놀이','정수리나 가르마','머리 전체','동그랗게 빠진 부분','잘 모르겠어요']],
    ['시기','변화를 처음 느낀 지 얼마나 됐나요?',['6개월 미만','6개월 이상 1년 미만','1년 이상 3년 미만','3년 이상','잘 모르겠어요']],
    ['가족력','가족 중 비슷한 변화가 있었나요?',['있어요','없어요','잘 모르겠어요']],
    ['최근 변화','최근 6개월 사이에 가장 큰 변화는요?',['심한 스트레스','급격한 체중 변화','출산','그 밖의 변화','특별한 변화가 없어요']],
    ['연령대','연령대를 알려주세요.',['10대 이하','20대','30대','40대','50대 이상']],
    ['성별','성별을 알려주세요.',['여성','남성']],
    ['비용','예산에 맞춰 무엇을 확인할까요?',['첫 방문 비용','한 달 예상 비용','전체 치료 비용','아직 정하지 않았어요']]
  ];
  function make(tag,label,cls=''){
    const el=document.createElement(tag);
    el.textContent=label;
    el.className=cls;
    return el;
  }
  function openSelfCheck(trigger){
    if(document.querySelector('dialog[open]'))return;
    const menuButton=document.querySelector('header .toggle');
    // 휴대폰 메뉴가 접힌 후에는 숨겨진 버튼 대신 메뉴 열기 버튼으로 돌아간다.
    if(menuButton?.getAttribute('aria-expanded')==='true')menuButton.click();
    const panel=document.createElement('dialog');
    panel.id='selfCheck';
    panel.setAttribute('aria-labelledby','selfTitle');
    panel.setAttribute('aria-describedby','selfNotice');
    panel.append(template.content.cloneNode(true));
    const body=panel.querySelector('.selfMain');
    const answers=[];
    let current=0;
    function close(){
      // 브라우저가 이전 페이지를 보존하는 경우에도 답변이 다시 나타나지 않게 한다.
      if(!panel.isConnected)return;
      answers.length=0;
      body.replaceChildren();
      if(panel.open)panel.close();
      panel.remove();
      window.removeEventListener('pagehide',close);
      (trigger.getClientRects().length?trigger:menuButton)?.focus({preventScroll:true});
    }
    panel.addEventListener('close',close,{once:true});
    panel.querySelector('[data-self-close]').onclick=close;
    window.addEventListener('pagehide',close);
    // 이용자가 선택한 답과 진료 때 물어볼 질문만 남긴다.
    function summary(){
      const list=make('dl','');
      questions.forEach(([key,,options],index)=>{
        const answer=options[answers[index]];
        if(answer)list.append(make('dt',key),make('dd',answer));
      });
      if(list.childElementCount)body.append(list);
      else body.append(make('p','선택한 답변이 없어요.'));
      const symptom=['이마선이 변한 이유를 어떻게 확인하나요?','정수리와 가르마에서 어떤 점을 살펴보면 되나요?','머리 전체에 변화가 있는데 어떤 검사가 필요한가요?','동그랗게 빠진 부위를 어떻게 확인하면 될까요?'];
      const change=['최근 스트레스와 관련이 있을까요?','갑작스러운 체중 변화와 관련이 있을까요?','출산과 관련이 있을까요?'];
      const cost=['오늘 검사까지 받으면 총 얼마인가요?','한 달에 진료비와 약값을 합쳐 얼마인가요?','추가 방문을 포함한 전체 비용은 얼마인가요?'];
      body.append(make('strong','병원에서 물어보세요'),make('p',symptom[answers[0]]||'원인을 알아보려면 무엇을 확인해야 하나요?'));
      if(change[answers[3]])body.append(make('p',change[answers[3]]));
      else if(answers[2]===0)body.append(make('p','가족력도 함께 고려해야 할까요?'));
      if(cost[answers[6]])body.append(make('p',cost[answers[6]]));
      body.append(make('p','답변만으로 탈모 여부나 원인은 알 수 없어요. 정확한 판단은 의료진과 상담하세요.','selfLimit'));
    }
    function draw(){
      body.replaceChildren();
      const done=current===questions.length;
      const title=make('h3','');
      title.id='selfQuestion';
      title.tabIndex=-1;
      if(!done)title.append(make('span',(current+1)+' / '+questions.length,'selfOrder'));
      title.append(done?'내 답변 요약':questions[current][1]);
      const footer=make('div','','selfFoot');
      const next=make('button',done?'다시 시작':current===questions.length-1?'결과 보기':'다음','primary');
      next.type='button';
      body.append(title);
      if(done)summary();
      else{
        const options=make('div','','selfOptions');
        options.setAttribute('role','radiogroup');
        options.setAttribute('aria-labelledby',title.id);
        // 건너뛰기는 일반 답과 구분하고 이전으로 돌아가면 기존 선택을 보여 준다.
        const choices=[...questions[current][2],'답하지 않기'];
        next.disabled=answers[current]===undefined;
        choices.forEach((value,index)=>{
          const label=make('label','');
          const input=make('input','');
          input.type='radio';
          input.autocomplete='off';
          input.name='selfOption';
          input.checked=answers[current]===index;
          input.onchange=()=>{answers[current]=index;next.disabled=false};
          label.append(input,value);
          options.append(label);
        });
        body.append(options);
      }
      if(current){
        const previous=make('button','이전','selfPrev');
        previous.type='button';
        previous.onclick=()=>{current--;draw()};
        footer.append(previous);
      }
      next.onclick=()=>{
        if(done){answers.length=0;current=0}
        else if(answers[current]!==undefined)current++;
        draw();
      };
      footer.append(next);
      body.append(footer);
      panel.scrollTop=0;
      title.focus({preventScroll:true});
    }
    document.body.append(panel);
    panel.showModal();
    draw();
  }
  triggers.forEach(trigger=>trigger.addEventListener('click',()=>openSelfCheck(trigger)));
  // 예전 사이트의 링크로 들어온 경우도 같은 문답으로 연결한다.
  if(new URLSearchParams(location.search).get('open')==='diag')openSelfCheck(triggers[0]);
})();
// 같은 지도를 쓰는 홈과 병원 찾기에서만 실행합니다.
;(()=>{
  const area=document.getElementById('nationwide');
  if(!area)return;
  const one=s=>area.querySelector(s);
  const all=s=>[...area.querySelectorAll(s)];
  const list=one('#map-list'),query=one('#national-query'),none=one('[data-none]');
  const note=one('[data-map-note]'),faves=one('[data-faves]'),compare=one('[data-go-compare]');
  const locationButton=one('[data-location]'),km=one('[data-km]'),picked=one('[data-map-picked]');
  const provinces=all('[data-province]'),types=all('[data-kind]');
  const aliases={서울:'서울특별시',인천:'인천광역시',부산:'부산광역시',대구:'대구광역시',광주:'광주광역시',
    대전:'대전광역시',울산:'울산광역시',세종:'세종특별자치시',경기:'경기도',강원:'강원도 강원특별자치도',
    충북:'충청북도',충남:'충청남도',전북:'전라북도 전북특별자치도',전남:'전라남도',경북:'경상북도',경남:'경상남도',제주:'제주도 제주특별자치도'};
  const clean=s=>s.normalize('NFC').replace(/[\s·-]/gu,'').toLowerCase();
  // '서울'만 쓰면 서울 지역을 찾고, '분당서울'처럼 이름을 이어 쓰면 병원명을 찾습니다.
  const regionNames=new Map();
  for(const [region,long] of Object.entries(aliases)){
    for(const word of [region,...long.split(' ')])regionNames.set(word,region);
  }
  function matches(c,t){
    if(regionNames.has(t))return c.place===regionNames.get(t);
    return c.parts.some(p=>p.includes(t))||
      (/^[ㄱ-ㅎ]+$/u.test(t)&&c.initials.some(p=>p.includes(t)));
  }
  // 한글 한 글자에는 모음 21개와 받침 28개가 있어 순번을 나누면 초성을 얻습니다.
  const initial=s=>s.replace(/[가-힣]/gu,c=>'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'[Math.floor((c.charCodeAt(0)-44032)/588)]);
  const cards=all('article[data-national-id]').map(node=>{
    const {nationalId:id,place,care,lat,lng}=node.dataset;
    const name=node.querySelector('h3').textContent;
    const parts=[name,node.querySelector('.n-address').textContent,node.querySelector('a[href^="tel:"]').textContent,
      place,aliases[place],types.find(t=>t.dataset.kind===care).textContent,'탈모'].map(clean);
    return {node,id,place,care,lat:Number(lat),lng:Number(lng),name,parts,initials:parts.map(initial),
      pin:one('[data-pin="'+id+'"]'),mark:node.querySelector('[data-mark]'),pick:node.querySelector('[data-pick]'),
      distance:node.querySelector('[data-distance]')};
  });
  const byId=new Map(cards.map(c=>[c.id,c]));
  const favorites=new Set(),selected=new Set();
  const favoriteKey='ht.national.tab.v1';
  let province='',kind='',onlyFavorites=false,distances=null,pending=false,request=0;

  // 찜한 병원의 번호만 이 탭에서 기억합니다. 저장이 막혀도 검색과 비교는 계속됩니다.
  function readFavorites(){
    try{
      const ids=JSON.parse(sessionStorage.getItem(favoriteKey)||'[]');
      if(Array.isArray(ids)){
        favorites.clear();
        for(const id of ids)if(byId.has(id))favorites.add(id);
      }
    }catch{ /* 이 화면에서만 찜하기를 사용합니다. */ }
  }
  function toggleFavorite(id){
    if(favorites.has(id))favorites.delete(id);else favorites.add(id);
    try{
      if(favorites.size)sessionStorage.setItem(favoriteKey,JSON.stringify([...favorites]));
      else sessionStorage.removeItem(favoriteKey);
      note.textContent=favorites.size?'찜한 병원은 이 탭을 닫으면 지워져요.':'';
    }catch{note.textContent='이 브라우저에서는 현재 화면에서만 찜할 수 있어요.';}
    render(false);
  }
  function pick(id){
    if(selected.has(id))selected.delete(id);
    else if(selected.size<2)selected.add(id);
    else {note.textContent='비교할 두 곳을 골랐어요. 바꾸려면 선택한 병원 이름을 눌러 주세요.';return;}
    note.textContent='';
    render(false);
  }
  // 다른 지역을 찾아도 먼저 선택한 병원의 이름과 해제 버튼을 남겨 둡니다.
  function showPicked(){
    picked.replaceChildren();
    for(const id of selected){
      const name=byId.get(id).name;
      const remove=document.createElement('button');
      remove.type='button';
      remove.textContent=name+' ×';
      remove.setAttribute('aria-label',name+' 비교에서 제외');
      remove.addEventListener('click',()=>{
        pick(id);
        (picked.querySelector('button')||query).focus({preventScroll:true});
      });
      picked.append(remove);
    }
    compare.disabled=selected.size!==2;
    compare.textContent=selected.size===1?'한 곳 더 선택':'두 곳 비교';
  }
  function pressed(button,on){button.setAttribute('aria-pressed',String(on));}
  function render(scroll=true){
    const terms=query.value.trim().split(/\s+/).map(clean).filter(Boolean);
    const totals=new Map();
    let shown=0;
    for(const c of cards){
      const d=distances?.get(c.id);
      const allowed=(!kind||c.care===kind)&&(!onlyFavorites||favorites.has(c.id))&&
        (!km.value||d<=Number(km.value))&&terms.every(t=>matches(c,t));
      if(allowed)totals.set(c.place,(totals.get(c.place)||0)+1);
      const visible=allowed&&(!province||province===c.place);
      c.node.hidden=!visible;
      if(visible)shown++;
      c.pin.classList.toggle('empty',!visible);
      c.node.classList.remove('from-pin');
      c.pin.classList.toggle('current',visible&&province===c.place);
      c.distance.textContent=distances?'직선 '+(d<1?Math.round(d*1000)+'m':d.toFixed(1)+'km'):'';
      pressed(c.mark,favorites.has(c.id));
      c.mark.textContent=favorites.has(c.id)?'♥ 찜':'♡ 찜';
      pressed(c.pick,selected.has(c.id));
      c.pick.textContent=selected.has(c.id)?'선택 해제':'비교 선택';
    }
    for(const b of provinces){
      const r=b.dataset.province,count=totals.get(r)||0;
      const land=one('[data-land="'+r+'"]');
      b.querySelector('span').textContent=String(count);
      b.setAttribute('aria-label',r+' '+count+'곳');
      pressed(b,r===province);
      b.classList.toggle('empty',!count);
      land.classList.toggle('empty',!count);
      land.classList.toggle('current',r===province);
      one('[data-map-line="'+r+'"]').classList.toggle('empty',!count||!!province&&r!==province);
    }
    for(const b of types)pressed(b,b.dataset.kind===kind);
    pressed(faves,onlyFavorites);
    faves.textContent='찜한 곳 '+favorites.size;
    one('[data-map-count]').textContent=(province||'전국')+' '+shown+'곳';
    none.hidden=!!shown;
    none.querySelector('p').textContent=onlyFavorites&&!favorites.size?'아직 찜한 곳이 없어요.':'조건에 맞는 병원이 없어요.';
    showPicked();
    if(scroll)list.scrollTop=0;
  }

  // 위치를 보관하지 않고 이 화면에서만 병원까지의 직선거리를 계산합니다.
  function distance({latitude,longitude},c){
    const rad=Math.PI/180;
    const a=Math.sin((c.lat-latitude)*rad/2)**2+
      Math.cos(latitude*rad)*Math.cos(c.lat*rad)*Math.sin((c.lng-longitude)*rad/2)**2;
    return 12742*Math.asin(Math.min(1,Math.sqrt(a)));
  }
  function sort(){
    const order=distances?[...cards].sort((a,b)=>distances.get(a.id)-distances.get(b.id)):cards;
    list.replaceChildren(...order.map(c=>c.node),none);
    km.hidden=!distances;
    pressed(locationButton,!!distances);
    locationButton.textContent=distances?'내 위치 끄기':'내 주변 병원';
    render();
  }
  function stop(){
    // 권한 창이 열린 동안 초기화한 경우 늦게 도착한 응답도 무시합니다.
    request++;
    pending=false;
    distances=null;
    km.value='';
    note.textContent='';
    sort();
  }
  function nearby(){
    if(distances||pending){stop();return;}
    if(!navigator.geolocation){note.textContent='위치를 확인할 수 없어요. 지역을 선택하세요.';return;}
    const seq=++request;
    pending=true;
    locationButton.textContent='위치 확인 취소';
    note.textContent='현재 위치로 가까운 병원을 찾고 있어요.';
    function denied(){
      if(seq!==request)return;
      stop();
      note.textContent='위치를 확인할 수 없어요. 지역을 고르거나 위치 권한을 허용해 주세요.';
    }
    try{
      navigator.geolocation.getCurrentPosition(({coords})=>{
        if(seq!==request)return;
        if(!Number.isFinite(coords?.latitude)||!Number.isFinite(coords?.longitude)){denied();return;}
        pending=false;
        distances=new Map(cards.map(c=>[c.id,distance(coords,c)]));
        province='';
        note.textContent='직선거리 기준이에요. 위치를 끄면 거리 정보가 지워져요.';
        sort();
      },denied,{timeout:9000,maximumAge:0,enableHighAccuracy:false});
    }catch{denied();}
  }
  function reset(){
    query.value='';
    province=kind='';
    onlyFavorites=false;
    selected.clear();
    stop();
    query.focus({preventScroll:true});
  }
  function choose(r){
    province=province===r?'':r;
    render();
  }
  for(const b of provinces)b.addEventListener('click',()=>choose(b.dataset.province));
  for(const p of all('[data-land]'))p.addEventListener('click',()=>choose(p.dataset.land));
  for(const b of types)b.addEventListener('click',()=>{kind=b.dataset.kind;render();});
  for(const c of cards){
    // 수도권처럼 점이 여러 개인 지역은 클릭한 병원을 바로 찾을 수 있게 목록에서 짚어 줍니다.
    c.pin.addEventListener('click',()=>{
      if(c.node.hidden)return;
      province=c.place;
      render();
      c.node.classList.add('from-pin');
      c.node.scrollIntoView({block:'nearest'});
    });
    c.mark.addEventListener('click',()=>toggleFavorite(c.id));
    c.pick.addEventListener('click',()=>pick(c.id));
  }
  query.addEventListener('input',()=>{
    // 지역 버튼을 누른 후 다른 지역을 입력했을 때 이전 조건 때문에 사라지지 않게 합니다.
    const exact=query.value.trim().split(/\s+/).find(word=>regionNames.has(word));
    if(exact&&province!==regionNames.get(exact))province='';
    render();
  });
  faves.addEventListener('click',()=>{onlyFavorites=!onlyFavorites;render();});
  compare.addEventListener('click',()=>{
    if(selected.size===2)location.href='price.html?pair='+[...selected].join(',')+'#compare';
  });
  one('[data-reset-map]').addEventListener('click',reset);
  one('[data-show-map]').addEventListener('click',reset);
  locationButton.addEventListener('click',nearby);
  km.addEventListener('change',()=>render());
  window.addEventListener('pagehide',()=>{if(pending||distances)stop();});
  window.addEventListener('pageshow',e=>{if(e.persisted){readFavorites();render(false);}});
  readFavorites();
  km.value='';
  render();
})();
