// 기존 상담 준비와 자가진단은 별개다. 버튼을 누를 때만 창을 만들고 닫을 때 지운다.
export const selfButton='<button type="button" data-self-open aria-haspopup="dialog" aria-label="탈모 자가진단">자가진단</button>'
export const selfMarkup=`<template id="selfTemplate">
<div class="selfHead"><h2 id="selfTitle">탈모 자가진단</h2><button type="button" data-self-close aria-label="자가진단 닫기">닫기</button></div>
<p id="selfNotice">상담 전 변화를 정리해요. 닫으면 답변이 지워져요.</p>
<div class="selfMain"></div>
</template>`

export const selfStyle=`
/* 작은 노트북은 메뉴 간격만 줄이고, 휴대폰에서는 다른 항목처럼 왼쪽에 맞춘다. */
#menu [data-self-open]{color:var(--accent-soft);padding:0;background:none;border:0;text-align:left;white-space:nowrap;font-size:.9rem;font-weight:500}
#menu [data-self-open]:hover{color:white}
@media(min-width:1001px) and (max-width:1150px){
  header #menu:has([data-self-open]){gap:clamp(10px,1.3vw,15px)}
  header #menu:has([data-self-open]) .check{white-space:nowrap}
  header .bar:has([data-self-open]){gap:14px}
}
@media(max-width:1000px){
  #menu [data-self-open]{min-height:48px;border-bottom:1px solid #454545;font-size:14px}
}
/* 홈의 종이색과 명조체를 이어 쓰고 좁은 화면에서도 닫기 버튼을 유지한다. */
dialog#selfCheck{background:var(--cream);padding:0 24px 24px;border-radius:10px;overscroll-behavior:contain;max-width:94vw}
#selfCheck .selfHead,#selfCheck .selfFoot{display:flex;align-items:center;justify-content:space-between;gap:12px}
#selfCheck .selfHead{padding:12px 0 6px;position:sticky;top:0;background:var(--cream);z-index:1}
#selfCheck h2{font:700 1.25rem/1.45 'Noto Serif KR',serif}
#selfCheck .selfHead button,#selfCheck .selfPrev{padding:6px 0;background:none;border:0;color:var(--teal);font-size:.93rem;min-width:44px}
#selfNotice{font-size:.875rem;line-height:1.6;padding-bottom:16px;border-bottom:1px solid var(--line)}
#selfCheck h3{font-size:1.15rem;line-height:1.55;margin:18px 0 14px;scroll-margin-top:74px}
#selfCheck h3:focus{outline:none}
#selfCheck .selfOrder{display:block;color:var(--teal);font-size:.82rem;font-weight:500;margin-bottom:6px;font-variant-numeric:tabular-nums}
#selfCheck .selfOptions{display:grid;gap:7px}
#selfCheck .selfOptions label{display:flex;align-items:center;gap:12px;min-height:46px;padding:8px 14px;border:1px solid #bbb2a6;background:#fffdf9;border-radius:6px;cursor:pointer;font-size:.96rem}
#selfCheck label:has(:checked){box-shadow:inset 0 0 0 1px var(--teal);border-color:var(--teal);background:var(--teal-light)}
#selfCheck input{accent-color:var(--teal);width:18px;height:18px;flex:none;margin:0}
#selfCheck .selfFoot{margin-top:18px}
#selfCheck .selfFoot button{min-height:46px}
#selfCheck .selfFoot .primary{margin-left:auto;min-width:114px;font-size:.95rem;border-radius:5px}
#selfCheck .primary:disabled{background:#e2dcd1;color:#5e594f}
#selfCheck dl{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:6px 14px;margin:8px 0 16px;padding-bottom:14px;border-bottom:1px solid var(--line);font-size:.92rem}
#selfCheck dt{color:var(--mid)}
#selfCheck dd{margin:0;text-align:left}
#selfCheck .selfMain p{margin-top:8px;color:var(--ink);font-size:.96rem}
#selfCheck .selfMain .selfLimit{color:var(--mid);font-size:.86rem}
@media(max-width:420px){
  dialog#selfCheck{padding:0 16px 16px}
  #selfCheck .selfHead{padding-top:6px}
  #selfNotice{padding-bottom:12px}
  #selfCheck h3{font-size:1.05rem;margin:12px 0}
  #selfCheck .selfFoot{margin-top:12px}
}
`

// 이 함수는 홈페이지 공통 스크립트에 들어간다. 답은 메모리에만 두며 다른 곳에 보내지 않는다.
function installSelfCheck(){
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
}
export const selfScript=';('+installSelfCheck.toString()+')();\n'
