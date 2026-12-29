// 서버가 검수와 공개 동의를 확인한 자료만 받아 병원별로 비교한다.
// 사진과 회원 정보는 이 화면에서 요청하거나 브라우저에 저장하지 않는다.
export function renderComparison(root,clinics,choices,requestedClinic=null){
  const categories=[['visit','진찰비'],['test','검사비'],['drug','약제비'],['other','기타']];
  // 검수자가 확인한 유형만 사용한다. 금액이나 후기 문구로 진료 내용을 추정하지 않는다.
  const types={consult:'진료·처방만',exam:'검사 포함',procedure:'시술 포함',
    partial:'일부 수납',unknown:'유형 미확인',pharmacy:'약국 결제'};
  const won=n=>n.toLocaleString('ko-KR')+'원';
  const month=value=>value.slice(0,4)+'년 '+Number(value.slice(5))+'월';
  // 같은 한글을 다른 기기에서 붙여 넣어도 찾을 수 있게 글자를 합치고 띄어쓰기를 없앤다.
  const normalize=value=>value.normalize('NFC').toLowerCase().replace(/\s/g,'');
  // 토스 es-hangul의 getChoseong 중 숫자와 영문을 유지하는 방식을 이 화면에 맞게 옮겼다.
  // 원문 https://github.com/toss/es-hangul/blob/0ecc91ee2e3f130824d726595ad246c859f88656/src/core/getChoseong/getChoseong.ts
  // 아래 사용 조건을 함수 안에 둬서 회원용 HTML에 묶을 때도 저작권 표시가 함께 들어간다.
  /*!
MIT License

Copyright (c) 2024 Viva Republica, Inc

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
  */
  const initials='ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
  function getChoseong(word){
    // 예를 들어 '서울'을 자음과 모음으로 풀고 모음·받침만 지우면 'ㅅㅇ'이 된다.
    return word.normalize('NFD')
      .replace(/[\u1161-\u1175\u11a8-\u11c2]+/gu,'')
      .replace(/[\u1100-\u1112]/gu,letter=>initials[letter.charCodeAt(0)-0x1100]);
  }
  // 새로고침할 때 선택한 병원과 검색어만 읽는다. 이전 가격은 절대로 재사용하지 않는다.
  // 내역에서 병원 한 곳을 지정해서 들어온 때만 이전 검색과 선택을 비운다.
  const direct=requestedClinic!==null;
  const previous=direct?null:root.querySelector('#clinicSearch');
  const approvedOnly=!direct&&!!root.querySelector('#onlyApproved')?.checked;
  const previousIds=(previous?.dataset.picked||'').split(',').map(Number);
  const selected=previousIds.filter(id=>clinics.some(clinic=>clinic.id===id));
  // 공개 범위가 좁으면 서버가 보내 준 통계만 쓴다. 브라우저에는 원래 영수증을 받지 않는다.
  const visibility=clinics[0]?.visibility;
  const grouped=visibility==='grouped';
  const hasData=clinic=>grouped?!!clinic.summary:clinic.entries.length>0;
  const first=clinics.find(hasData);
  if(direct){
    // 목록에서 사라진 병원 대신 관계없는 첫 병원을 보여 주지 않는다.
    if(clinics.some(clinic=>clinic.id===requestedClinic))selected.push(requestedClinic);
  }else if(first&&!selected.length&&previous?.dataset.manual!=='yes')selected.push(first.id);

  // 병원명, 주소, 후기 등은 모두 글자로 넣는다. 태그처럼 생긴 이름도 실행되지 않는다.
  function element(tag,text,cls){
    const el=document.createElement(tag);
    if(text!==undefined)el.textContent=text;
    if(cls)el.className=cls;
    return el;
  }
  function button(text,click){
    const el=element('button',text);
    el.type='button';
    el.addEventListener('click',click);
    return el;
  }
  // 좁은 휴대폰에서도 두 병원의 값을 같은 줄에서 읽을 수 있게 열 너비를 고정한다.
  const style=element('style',`
    #comparison{container-type:inline-size;font-variant-numeric:tabular-nums}
    #comparison .cp-line{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:4px 12px}
    #comparison .cp-note{color:var(--mid);margin:4px 0 14px;font-size:15px}
    #comparison .cp-meta{font-size:14px;font-weight:600;color:var(--teal)}
    #comparison .cp-line label{display:flex;align-items:center;gap:7px;margin:0;min-height:44px;font-size:14px}
    #comparison .cp-line input{margin:0}
    /* 전국 병원 목록이 길어져도 선택한 병원과 비용표가 멀리 떨어지지 않게 한다. */
    #comparison .cp-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,255px),1fr));gap:10px;max-height:clamp(16rem,55vh,38rem);overflow-y:auto}
    #comparison .cp-choice{display:block;text-align:left;padding:14px 16px;background:var(--paper,#fffdfa);border-color:var(--line);font-size:16px;color:var(--ink)}
    #comparison .cp-choice[aria-pressed=true]{border-color:var(--teal);box-shadow:inset 3px 0 var(--teal);background:#edf5f1}
    #comparison .cp-choice:not(:disabled):hover{border-color:var(--teal)}
    #comparison .cp-choice:disabled{opacity:.76}
    #comparison .cp-choice small{font-size:14px;margin:5px 0 0;font-weight:400}
    #comparison .cp-choice .cp-line{gap:2px 5px}
    #comparison .cp-choice .cp-meta{font-size:14px}
    #comparison .cp-table{table-layout:fixed;width:100%;border-collapse:collapse;font-size:15px}
    #comparison .cp-table caption,#comparison h3{margin:14px 0 6px;text-align:left;font-size:16px;font-weight:700;color:var(--teal)}
    #comparison .cp-table :is(th,td){text-align:right;padding:9px 6px;border-bottom:1px solid var(--line)}
    #comparison .cp-table tr>:first-child{width:23%;text-align:left;font-size:14px;font-weight:500}
    #comparison .cp-table thead{background:var(--cream);font-size:14px}
    #comparison .cp-table td{font-weight:650}
    #comparison .cp-table small{margin:0;font-size:12px;font-weight:400}
    #comparison .cp-table td.cp-blank{font-size:13px;font-weight:400;color:var(--mid)}
    #comparison .cp-table .cp-legacy th{width:auto;text-align:left;color:var(--mid);font-size:13px}
    #comparison .cp-tips{font-size:13px;margin-top:6px}
    #comparison .cp-entry{border-top:1px solid var(--line);padding-top:10px;margin-top:10px;font-size:14px}
    /* 좁은 휴대폰에서는 결제액이 통째로 다음 줄로 내려간다. */
    #comparison .cp-entry .cp-line strong{white-space:nowrap}
    #comparison .cp-entry .cp-kind{font-weight:500;color:var(--teal)}
    #comparison .cp-entry[data-visit-type="pharmacy"] .cp-kind{color:var(--accent,#a4432a)}
    #comparison .cp-entry p{color:var(--ink);margin-top:4px}
    #comparison .cp-entry small{font-size:13px}
    #comparison .cp-empty{color:var(--mid);margin-top:16px;font-size:15px}
    /* 검색으로 가려진 선택만 별도 줄에 둔다. 선택 한도에 닿아도 그 자리에서 한 곳씩 빼기 쉽다. */
    #comparison .cp-outside:not([hidden]){display:flex;align-items:center;flex-wrap:wrap;gap:0 12px;margin:0 0 10px}
    #comparison .cp-outside span{font-size:.85rem;color:var(--mid)}
    #comparison .cp-outside button,#comparison .cp-empty .action{min-height:44px;color:var(--teal);text-decoration:underline;text-underline-offset:4px;padding:4px 2px}
    #comparison .cp-empty .action{display:block;margin:4px 0 0}
    /* 두 병원의 후기를 같은 순서로 붙여 첫 번째 병원의 끝까지 내리지 않아도 된다. */
    .branded #member #comparison .cp-pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;align-items:start}
    .branded #member #comparison .cp-pair [data-reviews-for]{padding:14px 16px}
    .branded #member #comparison .cp-pair h3 small{margin:0;font:500 .83rem/1.6 'Noto Sans KR',sans-serif}
    .branded #member #comparison .cp-entry .cp-line strong{font-size:1.06rem}
    .branded #member #comparison .cp-entry details{border:0;padding:0;margin:4px 0 0}
    .branded #member #comparison .cp-entry summary{font-weight:500;font-size:.85rem;line-height:1.5;padding:10px 0;min-height:44px}
    .branded #member #comparison .cp-entry details+details{margin-top:0}
    .branded #member #comparison .cp-entry .reviewCopy{white-space:pre-line;line-height:1.72;overflow-wrap:anywhere}
    .branded #member #comparison .cp-back{display:none}
    .branded #member #comparison .cp-picker .cp-outside span{font-size:.84rem}
    .branded #member #comparison .cp-picker .cp-outside .action{font-size:.87rem}
    @media(max-width:900px){
      .branded #member #comparison .cp-back{display:block;margin:0 0 0 auto;font-size:.88rem}
      .branded #member #comparison .cp-picker{scroll-margin-top:12px}
    }
    @container (max-width:600px){
      /* 휴대폰에서도 두 후기를 함께 읽기 쉽게 카드 안쪽 여백을 줄인다. */
      .branded #member #comparison .cp-pair{gap:8px}
      .branded #member #comparison .cp-pair [data-reviews-for]{padding:12px 9px;border-radius:8px}
      .branded #member #comparison .cp-pair h3{font-size:.94rem}
      .branded #member #comparison .cp-pair .cp-entry .cp-line{display:grid;gap:4px;justify-content:stretch}
      .branded #member #comparison .cp-pair .cp-entry .cp-line>span{font-size:.82rem}
      .branded #member #comparison .cp-pair .cp-entry .cp-line strong{font-size:.96rem;white-space:normal}
      .branded #member #comparison .cp-pair .cp-entry .cp-kind{display:block}
      .branded #member #comparison .cp-pair .reviewCopy{font-size:.89rem;word-break:normal}
      .branded #member #comparison .cp-pair .cp-entry summary{font-size:.8rem}
    }
    @container (max-width:360px){
      #comparison .cp-table :is(th,td){padding:8px 3px;font-size:13px}
      #comparison .cp-table tr>:first-child{width:20%;font-size:12px}
      #comparison .cp-line button{font-size:14px}
    }`);
  const heading=element('div',undefined,'cp-line cp-heading');
  const memberPage=root.closest('html.branded');
  heading.append(element('h2',memberPage?'병원별 비교':'병원별 비용과 후기'));
  if(typeof refreshComparison==='function'){
    const refresh=button('새로고침',()=>refreshComparison());
    refresh.id='catalogRefresh';
    // 이전 시험판에서도 같은 모듈을 쓰므로 회원 화면이 준비된 경우에만 그림을 붙인다.
    if(memberPage&&typeof memberIcon==='function')refresh.prepend(memberIcon('refresh-cw'));
    refresh.className='action';
    heading.append(refresh);
  }
  const note=element('p','표시된 금액과 후기는 모두 가상 자료예요. 실제 병원 가격이나 탈모 진료 여부를 나타내지 않아요.','cp-note');
  const meta=element('div',undefined,'cp-line');
  if(visibility==='private'){
    root.replaceChildren(style,heading,element('p','현재 후기와 비용은 작성자와 지정 검수자만 확인할 수 있어요. 다른 회원에게는 표시하지 않아요.','cp-note'));
    return;
  }
  if(grouped){
    // 통계에는 개별 신고 번호가 없다. 이름이나 영수증을 다시 보내지 않고 오류를 알릴 길을 안내한다.
    note.textContent='병원별로 서로 다른 작성자 3명 이상이 참여한 항목만 통계로 보여요. 작성자는 회원 계정으로 구분해요. 결제 월과 개인별 금액은 표시하지 않아요. ';
    const help=element('a','통계 오류 문의처');
    help.href='/privacy.html';
    help.target='_blank';
    help.rel='noopener noreferrer';
    note.append(help);
  }
  const count=element('span',grouped?'통계가 있는 병원 '+clinics.filter(hasData).length+'곳':'승인 후기 '+clinics.reduce((n,c)=>n+c.entries.length,0)+'건','cp-meta');
  count.dataset.approvedCount='';
  const only=element('input');
  only.type='checkbox';only.id='onlyApproved';only.checked=approvedOnly;
  const label=element('label');
  label.append(only,grouped?'통계 있는 곳만':'후기 있는 곳만');
  meta.append(count,label);
  const search=element('input');
  search.type='search';search.id='clinicSearch';search.maxLength=80;search.autocomplete='off';
  search.placeholder='병원명·동네·초성 검색';
  search.setAttribute('aria-label','병원명 또는 동네 검색, 초성 입력 가능');
  search.value=previous?.value||'';
  search.dataset.manual=direct?'yes':previous?.dataset.manual||'';
  const tools=element('div',undefined,'cp-line');
  const status=element('p');
  status.setAttribute('role','status');
  const clear=button(memberPage?'모두 해제':'선택 해제',()=>{
    selected.length=0;
    search.dataset.manual='yes';
    update();
    if(memberPage)search.focus();
  });
  clear.className='action';clear.id='comparisonClear';
  tools.append(status,clear);
  const list=element('div',undefined,'cp-grid');
  const empty=element('p','조건에 맞는 병원이 없어요. 검색어나 필터를 바꿔 보세요.','cp-empty');
  const outside=element('div',undefined,'cp-outside');
  // 검색 조건을 지워도 이미 비교 중인 병원은 그대로 둔다.
  const reset=button('검색 조건 지우기',()=>{
    search.value='';
    only.checked=false;
    filter();
    search.focus();
  });
  reset.className='action';
  empty.append(reset);
  const result=element('div',undefined,'cp-result');
  // 긴 병원 목록과 결과 사이를 스크롤 대신 한 번에 이동할 수 있게 한다.
  const jump=button('',()=>{
    result.focus({preventScroll:true});
    result.scrollIntoView({block:'start'});
  });
  jump.className='cp-jump';
  const back=button('↑ 병원 다시 고르기',()=>{
    search.focus({preventScroll:true});
    search.closest('.cp-picker').scrollIntoView({block:'start'});
  });
  back.className='cp-back action';

  // 비교할 병원을 고른 순서대로 표시한다. 검색어를 바꿔도 이미 선택한 곳은 유지한다.
  const buttons=clinics.map(clinic=>{
    const item=button(undefined,()=>{
      const index=selected.indexOf(clinic.id);
      if(index>=0)selected.splice(index,1);
      else if(selected.length<2)selected.push(clinic.id);
      search.dataset.manual='yes';
      update();
    });
    item.className='cp-choice';
    item.dataset.compareId=String(clinic.id);
    const row=element('span',undefined,'cp-line');
    row.append(element('span',clinic.name),element('span',grouped?(hasData(clinic)?'통계 보기':'집계 대기'):clinic.entries.length+'건','cp-meta'));
    item.append(row,element('small',clinic.address));
    list.append(item);
    // 병원명 끝과 주소 시작이 이어져 엉뚱한 초성이 되지 않게 따로 계산해 둔다.
    const name=normalize(clinic.name),address=normalize(clinic.address);
    // 지도에서 보던 짧은 지역명으로도 찾을 수 있다. 예를 들어 경상북도 구미시는 '경북 구미'로 검색된다.
    const shortAddress=address.replace(/^경상([남북])도/,'경$1').replace(/^충청([남북])도/,'충$1')
      .replace(/^목포시/,'전남목포시').replace(/^(..)(?:특별자치도|특별자치시|광역시|특별시|도)/,'$1');
    // 기존의 '병원명 + 주소' 검색을 유지하고 줄인 지역명과 그 초성도 함께 찾는다.
    return {clinic,item,words:[name+address,name+shortAddress],
      initials:[getChoseong(name),getChoseong(address),getChoseong(shortAddress)]};
  });
  function filter(){
    const term=normalize(search.value);
    // 자음만 입력했을 때만 초성으로 찾는다. '사과'를 검색했다고 '서구'까지 나오면 안 된다.
    const initialTerm=/^[ㄱ-ㅎ\u1100-\u1112]+$/u.test(term)?getChoseong(term):'';
    let visible=0;
    for(const {clinic,item,words,initials:searchInitials} of buttons){
      const matches=words.some(word=>word.includes(term))||
        Boolean(initialTerm&&searchInitials.some(word=>word.includes(initialTerm)));
      item.hidden=!matches||(only.checked&&!hasData(clinic));
      if(!item.hidden)visible++;
    }
    empty.hidden=visible>0;
    status.textContent=visible+'곳 검색 · '+selected.length+'/2곳 선택';
    if(memberPage){
      const noun=grouped?'통계':'후기';
      jump.textContent=selected.length===2?'두 병원 비교하기 ↓':noun+' 보기 ↓';
      if(!term&&!only.checked){
        status.textContent=['최대 2곳을 고르세요','한 곳 더 고르면 비교할 수 있어요','2곳 선택 · 다시 누르면 해제'][selected.length];
        if(!first&&!selected.length)status.textContent='';
      }
    }
    // 숨은 선택이 두 곳이면 검색한 병원이 눌리지 않는다. 새 검색 없이 하나를 해제할 수 있게 한다.
    const hiddenPicks=buttons.filter(({clinic,item})=>item.hidden&&selected.includes(clinic.id));
    outside.hidden=!hiddenPicks.length;
    outside.replaceChildren();
    if(hiddenPicks.length){
      outside.append(element('span',memberPage?'선택 중':'검색 밖에서 선택한 병원'));
      for(const {clinic} of hiddenPicks){
        const remove=button(clinic.name+' ×',()=>{
          selected.splice(selected.indexOf(clinic.id),1);
          search.dataset.manual='yes';
          update();
          search.focus();
        });
        remove.className='action';
        remove.setAttribute('aria-label',clinic.name+' 비교에서 빼기');
        outside.append(remove);
      }
    }
  }
  search.addEventListener('input',filter);
  only.addEventListener('change',filter);

  // '진료·처방만'으로 확인된 건의 실제 납부액만 비교한다. 검사나 시술, 일부 수납, 약국 결제는 사례로 남긴다.
  function averages(picked,showConsult,legacy){
    const table=element('table',undefined,'cp-table');
    table.append(element('caption',showConsult?'평균 결제액':'항목별 평균 결제액'));
    const head=table.createTHead().insertRow();
    for(const name of ['항목',...picked.map(c=>c.name)]){
      const th=element('th',name);
      th.scope='col';
      head.append(th);
    }
    function priceRow(body,key,title){
      const row=body.insertRow();
      row.dataset.priceRow=key;
      const category=element('th',title);
      category.scope='row';
      row.append(category);
      for(const clinic of picked){
        const cell=row.insertCell();
        cell.dataset.clinicId=String(clinic.id);
        if(grouped){
          // 묶음 공개 때는 서버에서 인원 기준을 통과한 통계만 받는다. 건수도 유추하지 않는다.
          const value=clinic.summary?.costs[key];
          cell.textContent=value===undefined?'집계 대기':value===0?'500원 미만':'약 '+won(value);
          continue;
        }
        // 유형이 없는 이전 자료는 그때 확인한 항목끼리만 비교한다. 빈칸은 제외하고 실제 0원은 포함한다.
        const amounts=key==='consultTotal'
          ?clinic.entries.filter(entry=>entry.visitType==='consult').map(entry=>entry.total)
          :clinic.entries.filter(entry=>!entry.visitType).map(entry=>entry.costs[key]).filter(Number.isSafeInteger);
        if(!amounts.length){
          cell.textContent='자료 없음';
          cell.className='cp-blank';
          continue;
        }
        const sum=amounts.reduce((a,b)=>a+b,0);
        cell.append(won(Math.round(sum/amounts.length)),element('small',amounts.length+'건'));
      }
    }
    if(showConsult)priceRow(table.createTBody(),'consultTotal',types.consult);
    if(legacy.length){
      // 예전 진찰비는 결제 총액이 아니므로 새 평균 아래에서 구분해 보여 준다.
      const prior=table.createTBody();
      if(showConsult){
        const row=prior.insertRow(),label=element('th','이전 자료 · 항목별 평균');
        row.className='cp-legacy';
        label.colSpan=picked.length+1;
        label.scope='rowgroup';
        row.append(label);
      }
      for(const [key,title] of legacy)priceRow(prior,key,title);
    }
    return table;
  }
  // 한 번에 다섯 건씩 최근 순으로 펼친다. 사진이나 접수 번호는 표시하지 않는다.
  function reviews(clinic){
    const group=element('div');
    group.dataset.reviewsFor=String(clinic.id);
    if(grouped){
      group.append(element('h3',clinic.name+' · 비용 안내 경험'));
      const common=clinic.summary?.choices||[];
      if(!common.length)group.append(element('p','표시 기준을 충족한 문장이 없어요.','cp-empty'));
      for(const choice of common)group.append(element('p',choices[choice-1]));
      return group;
    }
    const entries=[...clinic.entries].sort((a,b)=>b.month.localeCompare(a.month));
    const title=element('h3',clinic.name);
    // 병원명이 긴 경우 건수만 따로 내려도 두 곳의 이름이 비슷한 높이에 보인다.
    if(memberPage&&selected.length===2)title.append(element('small','후기 '+entries.length+'건'));
    else title.append(' · '+entries.length+'건');
    group.append(title);
    if(!entries.length){
      group.append(element('p','아직 승인된 가상 후기가 없어요.','cp-empty'));
      return group;
    }
    let offset=0;
    const more=button('후기 더 보기',draw);
    more.className='action';
    function draw(){
      more.remove();
      for(const entry of entries.slice(offset,offset+5)){
        const item=element('div',undefined,'cp-entry');
        item.dataset.entry='';
        const row=element('div',undefined,'cp-line');
        // 일부 수납과 약국 결제를 한 번의 병원 진료 총액으로 오해하지 않도록 금액 옆에 유형을 붙인다.
        const when=element('span',month(entry.month));
        if(entry.visitType){
          item.dataset.visitType=entry.visitType;
          const compact=memberPage&&selected.length===2;
          when.append(compact?' ':' · ',element('span',types[entry.visitType]||types.unknown,'cp-kind'));
        }
        row.append(when,element('strong',won(entry.total)));
        const detail=categories.filter(([key])=>Number.isSafeInteger(entry.costs[key]))
          .map(([key,name])=>name+' '+won(entry.costs[key]));
        // 후기는 글자로만 표시한다. 태그가 들어와도 실행되지 않는다.
        const review=[choices[entry.choice-1],entry.reviewText].filter(Boolean).join('\n');
        item.append(row);
        if(!memberPage&&detail.length)item.append(element('small',detail.join(' · ')));
        item.append(element('p',review,'reviewCopy'));
        // 회원에게는 이번에 낸 금액과 본문을 먼저 보여 준다. 세부 항목은 실제 기록이 있을 때만 펼친다.
        if(memberPage&&detail.length){
          const costs=element('details',undefined,'cp-costs');
          costs.append(element('summary','세부 금액'),element('small',detail.join(' · ')));
          item.append(costs);
        }
        // 계정이나 사진 번호를 드러내지 않는 신고용 번호가 발급된 항목만 접수한다.
        if(entry.ref&&typeof reportControl==='function')item.append(reportControl(entry));
        group.append(item);
      }
      offset+=5;
      if(entries.length>offset)group.append(more);
    }
    draw();
    return group;
  }
  function update(){
    search.dataset.picked=selected.join(',');
    clear.disabled=!selected.length;
    clear.hidden=!!memberPage&&!selected.length;
    for(const {clinic,item} of buttons){
      const on=selected.includes(clinic.id);
      item.setAttribute('aria-pressed',String(on));
      item.disabled=!on&&selected.length===2;
    }
    filter();
    const picked=selected.map(id=>clinics.find(clinic=>clinic.id===id));
    if(!picked.length){
      let hint=grouped?'한 곳을 고르면 통계를 보고, 두 곳을 고르면 평균 비용을 비교할 수 있어요.':'한 곳을 고르면 승인된 후기를 볼 수 있어요. 두 곳을 고르면 비용을 나란히 비교해요.';
      if(memberPage){
        // 공개된 자료가 하나도 없으면 병원을 골라 보라고 안내하지 않는다.
        const noun=grouped?'통계가':'후기가';
        hint=first?'병원을 선택하면 '+noun+' 보여요.':'아직 공개된 '+noun+' 없어요.';
      }
      result.replaceChildren(element('p',hint,'cp-empty'));
      return;
    }
    // 회원 화면에서는 이전 자료가 있는 항목만 남긴다. 이전 PC 연습 화면은 네 칸의 입력 방식에 맞춘다.
    const showConsult=!!memberPage||grouped||picked.some(clinic=>clinic.entries.some(entry=>entry.visitType));
    const legacy=!showConsult?categories:categories.filter(([key])=>picked.some(clinic=>grouped
      ?Number.isSafeInteger(clinic.summary?.costs[key])
      :clinic.entries.some(entry=>!entry.visitType&&Number.isSafeInteger(entry.costs[key]))));
    const tips=[];
    if(grouped)tips.push('평균은 천 원 단위로 반올림했어요.');
    else if(showConsult&&!memberPage)tips.push('진료·처방만 받은 건의 실결제액을 비교해요.');
    if(legacy.some(([key])=>key==='drug'))tips.push('약제비는 처방 병원별로 묶은 약국 결제액이에요.');
    const table=averages(picked,showConsult,legacy);
    // 영수증이 한 장뿐이면 그 결제액을 평균으로 두 번 반복하지 않는다.
    if(memberPage&&!grouped&&picked.length===1&&!legacy.length&&picked[0].entries.length<=1)table.hidden=true;
    result.replaceChildren(table);
    if(tips.length)result.append(element('p',tips.join(' '),'cp-tips'));
    if(memberPage){
      const pair=element('div',undefined,picked.length===2?'cp-pair':'cp-single');
      pair.append(...picked.map(reviews));
      result.append(pair,back);
    }else result.append(...picked.map(reviews));
  }
  update();
  if(!memberPage){
    root.replaceChildren(style,heading,note,meta,search,tools,outside,list,empty,result);
    return;
  }
  // 회원 화면에서는 병원 목록과 비용표를 나란히 둔다. 휴대폰에서는 버튼으로 결과까지 바로 내려간다.
  const layout=element('div',undefined,'cp-layout');
  const picker=element('div',undefined,'cp-picker');
  result.tabIndex=-1;
  result.setAttribute('role','region');
  result.setAttribute('aria-label','선택한 병원의 비용과 후기');
  const searchBox=element('div',undefined,'clinicLookup');
  if(typeof memberIcon==='function')searchBox.append(memberIcon('search'));
  searchBox.append(search);
  picker.append(meta,searchBox,tools,outside,jump,list,empty);
  layout.append(picker,result);
  root.replaceChildren(style,heading,note,layout);
}
