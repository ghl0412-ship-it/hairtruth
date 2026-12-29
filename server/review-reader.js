// 작은 글씨와 금액의 쉼표를 구분하기 위해 화면에 보이는 사본만 잠깐 두 배로 키운다.
// 원본 사진은 손대지 않고, 변환이 끝나면 작업용 그림판도 바로 비운다.
async function readingCopy(source){
  if(!source.width||!source.height||source.width>800||source.height>1400)throw Error();
  const copy=document.createElement('canvas');
  try{
    copy.width=source.width*2;
    copy.height=source.height*2;
    const draw=copy.getContext('2d');
    draw.imageSmoothingQuality='high';
    draw.drawImage(source,0,0,copy.width,copy.height);
    const blob=await new Promise(resolve=>copy.toBlob(resolve,'image/png'));
    return await blob.arrayBuffer();
  }finally{copy.width=copy.height=0}
}

// 색이 있는 약국 표는 작은 숫자와 배경이 비슷해 보인다. 글자와 종이의 밝기 차이만 키운다.
// 검수자가 보는 원본과 가린 영역은 건드리지 않고, 선택한 곳의 임시 사본에서만 작업한다.
function improveInk(section){
  const ctx=section.getContext('2d'),{width,height}=section;
  const frame=ctx.getImageData(0,0,width,height),pixels=frame.data;
  const gray=new Uint8Array(width*height);
  try{
    for(let i=0;i<gray.length;i++)gray[i]=pixels[4*i];
    gray.sort();
    const ink=gray[Math.floor(gray.length*.06)],paper=gray[Math.floor(gray.length*.90)];
    // 거의 빈 공간이나 완전히 가린 곳은 얼룩까지 글자로 만들지 않는다.
    if(paper-ink<40)return false;
    for(let i=0;i<pixels.length;i+=4){
      pixels[i]=pixels[i+1]=pixels[i+2]=(pixels[i]-ink)*255/(paper-ink);
    }
    ctx.putImageData(frame,0,0);
    return true;
  }finally{gray.fill(0);pixels.fill(0)}
}

// 수납일 옆의 표 선이 연도와 겹치면 숫자가 하나 더 있는 것처럼 보인다.
// 한 줄을 가로질러 이어지는 어두운 부분만 옅게 만든다. 글자나 숫자를 그려 넣지 않는다.
function softenDateGrid(section,tap){
  const {width:w,height:h}=section,ctx=section.getContext('2d');
  const frame=ctx.getImageData(0,0,w,h),data=frame.data;
  const rows=new Uint8Array(h),cols=new Uint8Array(w),line=new Uint8Array(Math.max(w,h));
  const darkest=new Uint8Array(w);
  try{
    // 일부 글자가 검어도 주변 종이가 밝으면 표 선으로 판단하지 않는다.
    for(let y=0;y<h;y++){
      for(let x=0;x<w;x++)line[x]=data[4*(y*w+x)];
      rows[y]=line.subarray(0,w).sort()[Math.floor(w*.87)];
    }
    for(let x=0;x<w;x++){
      for(let y=0;y<h;y++)line[y]=data[4*(y*w+x)];
      // 위아래 가로선은 숫자 사이의 빈 곳을 찾을 때 제외한다.
      darkest[x]=Math.min(...line.subarray(2,h-2));
      cols[x]=line.subarray(0,h).sort()[Math.floor(h*.88)];
    }
    if(!rows.some(v=>v<195)&&!cols.some(v=>v<195))return false;
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const k=4*(y*w+x),shade=Math.max(0,220-Math.min(rows[y],cols[x]));
      // 잉크를 전부 지우면 가려진 자리의 숫자를 잘못 읽을 수 있어 일부만 밝힌다.
      data[k]=data[k+1]=data[k+2]=Math.min(255,Math.floor(data[k]+shade*.83));
    }
    // 한 번 눌렀을 때 표의 왼쪽 제목까지 따라오면 세로선 직전의 빈 곳을 찾는다.
    // 첫 숫자 위를 선이 지나갈 수 있으므로 선 자체를 기준으로 자르지 않는다.
    let start=0,top=0;
    if(tap&&h>=10&&w>=h*4){
      const rule=cols.findIndex(v=>v<180);
      if(rule>0&&rule<w*.24){
        let blank=rule-1;
        while(blank>0&&darkest[blank]<180)blank--;
        if(rule-blank<h*.8&&blank>0)start=blank+1;
        // 숫자에 닿아 있는 표 윗변만 제외하고 아래쪽 획은 그대로 둔다.
        while(top<Math.floor(h*.2)&&rows[top]<205)top++;
      }
    }
    if(start||top){section.width=w-start;section.height=h-top}
    ctx.putImageData(frame,-start,-top);
    return true;
  }finally{rows.fill(0);cols.fill(0);darkest.fill(0);line.fill(0);data.fill(0)}
}

// 숫자를 눌러 선택한 경우에만 바깥 여백도 조금 더 확인한다. 드래그한 범위는 늘리지 않는다.
function lineMargin(source,{x,y,w,h}){
  const left=Math.max(0,x-2),top=Math.max(0,y-2);
  return {x:left,y:top,w:Math.min(source.width,x+w+2)-left,h:Math.min(source.height,y+h+2)-top};
}
async function copiesOfLine(source,{x,y,w,h},field,tap){
  if(w<16||h<7||w<h*1.35||x<0||y<0||x+w>source.width||y+h>source.height)throw Error();
  const copy=document.createElement('canvas'),outputs=[];
  // 작업이 끝나기 전 원래 사진이 사라지거나 바뀌어도 처음 사용자가 지정한 곳만 읽는다.
  const section=document.createElement('canvas');
  section.width=w;section.height=h;
  section.getContext('2d').drawImage(source,x,y,w,h,0,0,w,h);
  // 입력 사진이 바뀌기 전에 비교할 작은 표의 여백까지 같이 복사한다.
  const small=field==='amount'&&h<=52&&w<=320;
  const padded=small&&tap?document.createElement('canvas'):null;
  if(padded){
    const edge=lineMargin(source,{x,y,w,h});
    padded.width=edge.w;padded.height=edge.h;
    padded.getContext('2d').drawImage(source,edge.x,edge.y,edge.w,edge.h,0,0,edge.w,edge.h);
  }
  async function addSizes(line){
    const max=Math.min(5,1560/line.width,280/line.height);
    for(const factor of [.6,.8,1]){
      const width=Math.round(line.width*factor*max),height=Math.round(line.height*factor*max);
      copy.width=width+24;copy.height=height+24;
      const draw=copy.getContext('2d');
      draw.fillStyle='white';draw.fillRect(0,0,copy.width,copy.height);
      draw.imageSmoothingQuality='high';
      draw.drawImage(line,12,12,width,height);
      const blob=await new Promise(resolve=>copy.toBlob(resolve,'image/png'));
      outputs.push(await blob.arrayBuffer());
    }
  }
  try{
    await addSizes(section);
    // 날짜는 원래 읽은 값도 함께 비교한다. 보정 전후 날짜가 다르면 적용하지 않는다.
    if(field==='day'&&h<=56&&w<=500&&softenDateGrid(section,tap))await addSizes(section);
    if(small&&improveInk(section))await addSizes(section);
    if(padded)await addSizes(padded);
    return outputs;
  }finally{
    copy.width=copy.height=section.width=section.height=0;
    if(padded)padded.width=padded.height=0;
  }
}

// 작은 글씨를 정확히 드래그하기 힘들 때는 숫자 가운데를 한 번 눌러도 된다.
// 누른 곳 가까이에 있는 글줄을 찾는다. 사진 위치만으로 무슨 금액인지 판단하지 않는다.
function nearbyLine(canvas,pointX,pointY,scan=null){
  const width=canvas.width,height=canvas.height;
  if(width<200||height<200)return null;
  const x=Math.max(0,Math.min(width-1,pointX)),y=Math.max(0,Math.min(height-1,pointY));
  const left=Math.max(0,x-16),right=Math.min(width,x+17);
  const top=Math.max(0,y-45),bottom=Math.min(height,y+46);
  // 여러 줄을 찾을 때는 같은 영역을 수천 번 복사하지 않고 한 번 읽은 사본을 돌려 쓴다.
  const data=scan||canvas.getContext('2d').getImageData(0,top,width,bottom-top).data;
  try{
    // 종이마다 바탕색이 다르므로 주변의 밝은 부분과 어두운 부분을 함께 본다.
    const offset=scan?0:top;
    const shade=(col,row)=>data[((row-offset)*width+col)*4];
    const up=Math.max(top,y-9),down=Math.min(bottom,y+10);
    const shades=new Uint8Array((down-up)*(right-left));
    let next=0;
    for(let j=up;j<down;j++)for(let i=left;i<right;i++)shades[next++]=shade(i,j);
    shades.sort();
    const pale=shades[Math.floor(shades.length*.9)],dark=shades[Math.floor(shades.length*.06)];
    if(pale-dark<40)return null;
    const limit=dark*.48+pale*.52;
    // 가로로 길게 이어진 표의 테두리와 빈 줄은 읽을 글자로 세지 않는다.
    const rows=[];
    for(let j=top;j<bottom;j++){
      let n=0;
      for(let i=left;i<right;i++)if(shade(i,j)<limit)n++;
      if(n>=2&&n<(right-left)*.87)rows.push(j);
    }
    const nearest=items=>items.reduce((best,current)=>Math.abs(current-y)<Math.abs(best-y)?current:best,Infinity);
    const mid=nearest(rows);
    if(Math.abs(mid-y)>5)return null;
    let first=rows.indexOf(mid),last=first;
    while(first>0&&rows[first]-rows[first-1]===1)first--;
    while(last+1<rows.length&&rows[last+1]-rows[last]===1)last++;
    const a=rows[first],b=rows[last],h=b-a+1;
    if(h<6||h>69)return null;
    // 같은 줄의 숫자와 쉼표를 한 덩어리로 묶고, 다른 칸의 글자까지 붙으면 제안을 보류한다.
    const positions=[];
    for(let i=0;i<width;i++){
      for(let j=a;j<=b;j++)if(shade(i,j)<limit){positions.push(i);break}
    }
    let start=positions.findIndex(i=>i>=x);
    if(start===-1)start=positions.length-1;
    if(start>0&&x-positions[start-1]<positions[start]-x)start--;
    if(start<0||Math.abs(positions[start]-x)>h*.62)return null;
    let end=start;
    const step=Math.max(4,Math.ceil(h*.58));
    while(start&&positions[start]-positions[start-1]<=step)start--;
    while(end+1<positions.length&&positions[end+1]-positions[end]<=step)end++;
    const margin=Math.max(2,Math.round(h*.28));
    const l=Math.max(0,positions[start]-margin),r=Math.min(width,positions[end]+margin+1);
    const t=Math.max(0,a-2),d=Math.min(height,b+3);
    if(r-l<h*2||r-l>h*14)return null;
    return {x:l,y:t,w:r-l,h:d-t};
  }finally{if(!scan)data.fill(0)}
}

// ‘확대’ 버튼을 누르면 끝이 가지런한 짧은 숫자 줄이 모인 곳을 먼저 보여 준다.
// 어떤 줄이 실제 합계인지는 정하지 않는다. 사진 위치만 옮기고 입력값이나 확인란은 건드리지 않는다.
function focusReceiptColumn(canvas,viewer){
  const {width,height}=canvas;
  if(width<200||height<200||width>800||height>1400||viewer.scrollWidth<=viewer.clientWidth)return;
  const scan=canvas.getContext('2d').getImageData(0,0,width,height).data;
  const boxes=[];
  try{
    // 긴 영수증도 일정한 횟수 안에서만 탐색하고 단서가 부족하면 원래 확대 위치를 유지한다.
    const step=Math.max(7,Math.ceil(width*height/60000));
    for(let y=4;y<height;y+=step){
      for(let x=width-10;x>width*.4;x-=12){
        const box=nearbyLine(canvas,x,y,scan);
        if(!box||box.x<width*.4||box.w<24||box.w/box.h<2.45||box.w/box.h>5.3||box.h>=40)continue;
        const same=boxes.find(b=>Math.abs(b.x-box.x)<4&&Math.abs(b.y-box.y)<4);
        if(same)same.hits++;
        else boxes.push({...box,end:box.x+box.w,hits:1});
        if(boxes.length>400)return;
      }
    }
  }finally{scan.fill(0)}
  // 서로 겹치는 곳을 여러 칸으로 세지 않는다. 한두 줄이나 불규칙한 배치는 자동 이동하지 않는다.
  const printed=boxes.filter(b=>b.hits>=4).sort((a,b)=>a.y-b.y);
  let best=[];
  for(const anchor of printed){
    const column=[];
    for(const b of printed){
      if(Math.abs(b.end-anchor.end)>=Math.max(5,anchor.h/2))continue;
      if(!column.length||b.y-column.at(-1).y>b.h*.65)column.push(b);
    }
    if(column.length>best.length)best=column;
  }
  if(best.length<3)return;
  const last=best.at(-1),right=Math.max(...best.map(b=>b.end));
  const image=canvas.getBoundingClientRect(),frame=viewer.getBoundingClientRect();
  // 숫자의 오른쪽이 잘리지 않게 맞추면 왼쪽 항목명도 가능한 한 넓게 볼 수 있다.
  const end=image.left+Math.min(1,(right+last.h)/width)*image.width;
  const bottom=image.top+Math.min(1,(last.y+last.h*2)/height)*image.height;
  viewer.scrollBy(Math.max(0,end-frame.right+14),Math.max(0,bottom-frame.bottom+14));
}

// 검수자가 사진을 다시 읽도록 요청한 경우에만 별도 작업을 시작한다.
// 이전 회원을 보고 있던 작업은 사진을 닫거나 다른 건을 열면 즉시 버린다.
function createReceiptReader(prices,money,month,options={}){
  const row=node('div','','readTools');
  const result=node('span');
  result.setAttribute('role','status');
  const read=node('button','사진 다시 읽기','action');
  const apply=node('button','빈칸에 적용','action');
  read.id='readKorean';apply.id='applyKorean';
  read.type=apply.type='button';
  if(!options.worker)read.prepend(memberIcon('scan-text'));
  const part=node('button','부분 읽기','action');
  part.type='button';part.id='selectReading';
  const controls=node('div','','chooseReading');
  controls.id='chooseReading';controls.hidden=true;
  part.setAttribute('aria-controls',controls.id);
  const hint=node('span');
  hint.setAttribute('role','status');
  const canvas=$('evidence'),outline=node('span','','readingMark');
  outline.hidden=true;
  outline.setAttribute('aria-hidden','true');
  canvas.after(outline);
  // 이 버튼은 영수증의 원래 그림에 표시하지 않는다. 선택 표시가 인식에 섞이지 않아야 한다.
  const entry=(id,label)=>{
    const b=node('button',label,'action');b.type='button';b.id=id;return b;
  };
  const pickAmount=entry('pickReadAmount','납부액'),pickDay=entry('pickReadDay','결제일');
  const cancel=entry('cancelReading','취소');
  controls.append(pickAmount,pickDay,cancel,hint);
  canvas.closest('.evidenceBox').before(controls);
  // 숫자와 실제 선택한 부분을 나란히 보여 주면 앞자리나 마지막 자리를 빠뜨렸는지 확인하기 쉽다.
  const snippet=node('canvas','','readSnippet');
  snippet.setAttribute('aria-label','선택한 부분 확대');
  row.append(read,part,snippet,result,apply);
  prices.querySelector('#amountHint').after(row);
  let task,timer,match,serial=0,selecting='',drag;
  function endSelection(){
    if(drag&&canvas.hasPointerCapture(drag.id))canvas.releasePointerCapture(drag.id);
    drag=null;
    controls.hidden=outline.hidden=true;
    canvas.classList.remove('readingPick');
    part.setAttribute('aria-expanded','false');
    if(selecting)options.selecting?.(false);
    selecting='';
  }
  function stop(keepView=false){
    ++serial;
    clearTimeout(timer);
    task?.terminate();
    task=null;
    // 판독을 취소하거나 끝내면 확인란을 원래대로 돌린다. 입력이 비어 있으면 계속 잠가 둔다.
    if(read.disabled){
      $('checked').disabled=false;
      checkCosts();
    }
    read.disabled=part.disabled=false;
    endSelection();
    match=null;
    apply.hidden=true;
    if(!keepView){
      snippet.hidden=true;
      snippet.width=snippet.height=1;
    }
    result.textContent='';
  }
  function reset(blocked){
    stop();
    row.hidden=blocked;
  }
  function choose(field){
    if(!caseData||document.hidden||row.hidden)return;
    stop();
    selecting=field;
    options.selecting?.(true);
    controls.hidden=false;
    canvas.classList.add('readingPick');
    part.setAttribute('aria-expanded','true');
    pickAmount.setAttribute('aria-pressed',String(field==='amount'));
    pickDay.setAttribute('aria-pressed',String(field==='day'));
    hint.textContent=field==='amount'?'‘납부한 금액’ 합계 숫자를 누르거나 드래그하세요.':'결제일 숫자를 누르거나 드래그하세요. 진료일·조제일은 제외해요.';
    controls.scrollIntoView({block:'nearest'});
  }
  part.onclick=()=>selecting?stop():choose('amount');
  pickAmount.onclick=()=>choose('amount');
  pickDay.onclick=()=>choose('day');
  cancel.onclick=()=>{stop();part.focus()};
  window.addEventListener('keydown',event=>{if(event.key==='Escape'&&selecting)stop()});
  canvas.addEventListener('pointerdown',e=>{
    if(!selecting||drag||!e.isPrimary||e.button!==0)return;
    e.preventDefault();
    const rect=canvas.getBoundingClientRect();
    drag={id:e.pointerId,x:e.clientX-rect.left,y:e.clientY-rect.top,rect};
    canvas.setPointerCapture(e.pointerId);
  });
  function point(e){
    if(!drag||e.pointerId!==drag.id)return;
    const {x,y,rect}=drag,now=canvas.getBoundingClientRect();
    if(['left','top','width','height'].some(k=>Math.abs(rect[k]-now[k])>.5))return stop();
    const limit=(v,max)=>Math.max(0,Math.min(max,v));
    const x2=limit(e.clientX-rect.left,rect.width),y2=limit(e.clientY-rect.top,rect.height);
    const left=Math.min(x,x2)/rect.width,top=Math.min(y,y2)/rect.height;
    const width=Math.abs(x-x2)/rect.width,height=Math.abs(y-y2)/rect.height;
    if(e.type==='pointermove'){
      outline.hidden=false;
      Object.assign(outline.style,{left:left*100+'%',top:top*100+'%',width:width*100+'%',height:height*100+'%'});
      return;
    }
    const sx=Math.round(left*canvas.width),sy=Math.round(top*canvas.height);
    const tap=width*rect.width<5&&height*rect.height<5;
    const box=tap?nearbyLine(canvas,sx,sy):
      {x:sx,y:sy,w:Math.round((left+width)*canvas.width)-sx,h:Math.round((top+height)*canvas.height)-sy};
    const field=selecting;
    endSelection();
    if(!box){
      result.textContent='줄을 찾지 못했어요. 부분 읽기를 다시 눌러 숫자를 드래그하세요.';
      row.scrollIntoView({block:'nearest'});
      return;
    }
    runReader(field,box,tap);
    row.scrollIntoView({block:'nearest'});
  }
  canvas.addEventListener('pointermove',point);
  canvas.addEventListener('pointerup',point);
  for(const event of ['pointercancel','lostpointercapture'])canvas.addEventListener(event,e=>{
    if(drag&&drag.id===e.pointerId)stop();
  });
  read.onclick=()=>runReader();
  async function runReader(field,box,tap=false){
    if(!caseData||document.hidden||row.hidden||task)return;
    stop();
    const current=serial;
    // 확인 뒤에 다시 읽으면 전과 다른 값이 나올 수 있다. 새 결과를 보고 다시 체크하게 한다.
    $('checked').checked=false;
    checkCosts();
    $('checked').disabled=true;
    read.disabled=part.disabled=true;
    result.textContent='읽는 중…';
    // 짧은 화면 이동이나 자동 잠금으로 사진을 닫으면 늦게 도착한 답도 표시하지 않는다.
    const failed=()=>{
      if(current!==serial)return;
      stop();
      result.textContent='사진을 보고 직접 입력해 주세요.';
    };
    timer=setTimeout(failed,30000);
    try{
      const image=field?await copiesOfLine(canvas,box,field,tap):await readingCopy(canvas);
      if(serial!==current)return;
      task=options.worker?options.worker():new Worker('/receipt-korean-v1.js');
      task.onerror=event=>{event.preventDefault();failed()};
      task.onmessage=({data})=>{
        if(current!==serial)return;
        if(!caseData||document.hidden||caseData.until<=Date.now())return stop();
        if(data?.failed)return failed();
        stop();
        if(box){
          const view=tap&&field==='amount'?lineMargin(canvas,box):box;
          const scale=Math.min(5,900/view.w,380/view.h);
          snippet.width=Math.round(view.w*scale);snippet.height=Math.round(view.h*scale);
          snippet.getContext('2d').drawImage(canvas,view.x,view.y,view.w,view.h,0,0,snippet.width,snippet.height);
          snippet.hidden=false;
        }
        const {amount,day}=data;
        const words=[];
        if(amount!=null)words.push(won(amount));
        if(day)words.push(day);
        if(!words.length){
          // 단위 글자가 겹치면 숫자만 고르거나 확대본을 보고 직접 입력할 수 있다.
          result.textContent=!field?'읽기 어려워요. 부분 읽기로 숫자를 골라 보세요.':
            field==='amount'&&tap?'부분 읽기를 다시 눌러 ‘원’ 앞의 숫자만 드래그하세요.':'숫자가 불분명해요. 직접 입력해 주세요.';
          return;
        }
        const paidMonth=day?.slice(0,7);
        const differs=(amount!=null&&money.value&&readAmount('total')!==amount)||
          (paidMonth&&month.value&&month.value!==paidMonth);
        result.textContent=(field?'선택한 숫자 ':'후보 ')+words.join(' · ')+(differs?' · 입력값과 달라요.':'');
        // 새로 읽은 값은 제안만 한다. 직접 쓴 값이나 한 번 지운 칸을 임의로 덮어쓰지 않는다.
        match={amount,paidMonth};
        apply.hidden=!!differs||!((amount!=null&&!money.value)||(paidMonth&&!month.value));
      };
      const today=new Date(Date.now()+9*3600000).toISOString().slice(0,10);
      task.postMessage({image,today,field},field?image:[image]);
    }catch{failed()}
  }
  apply.onclick=()=>{
    if(!match||!caseData||document.hidden||row.hidden||caseData.until<=Date.now())return;
    if(!money.value&&match.amount!=null)money.value=match.amount.toLocaleString('ko-KR');
    if(!month.value&&match.paidMonth&&match.paidMonth<=month.max)month.value=match.paidMonth;
    $('checked').checked=false;
    stop();
    $('decisionError').textContent='';
    checkCosts();
    result.textContent='사진과 대조한 뒤 확인해 주세요.';
  };
  // 손으로 옮겨 적을 때도 확대된 글자는 보이게 한다. 예전 제안과 적용 버튼은 즉시 지운다.
  for(const field of [money,month])field.addEventListener('input',()=>stop(true));
  reset(true);
  return {reset};
}
