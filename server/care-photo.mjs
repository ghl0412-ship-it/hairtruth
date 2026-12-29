// 원본 파일은 이 모듈에서만 읽는다. 서버에는 화면에 보이는 회색조 픽셀만 보낸다.
const photoMasks=new WeakMap();
// 브라우저가 돌려주는 파일 이름이나 내부 오류를 보여 주지 않고 우리가 작성한 안내만 표시한다.
const photoError=(hint='사진을 읽을 수 없어요. JPG나 PNG 파일을 다시 선택하세요.')=>
  Object.assign(new Error(hint),{photoHint:hint});

// 압축을 풀기 전에 실제 이미지 헤더에서 가로·세로를 읽어 메모리 사용을 제한한다.
function photoHeader(bytes){
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if(bytes.length>=33&&view.getUint32(0)===0x89504e47&&view.getUint32(4)===0x0d0a1a0a&&
     view.getUint32(8)===13&&view.getUint32(12)===0x49484452){
    for(let i=33;i+12<=bytes.length;){
      const size=view.getUint32(i),kind=view.getUint32(i+4);
      // 애니메이션, 중복 헤더, 잘린 데이터와 마지막 청크 뒤의 첨부 자료를 거절한다.
      if(kind===0x6163544c||kind===0x49484452||i+12+size>bytes.length)throw photoError();
      i+=12+size;
      if(kind===0x49454e44&&size===0&&i===bytes.length)
        return {type:'image/png',w:view.getUint32(16),h:view.getUint32(20)};
    }
  }else if(bytes[0]===255&&bytes[1]===216){
    // JPEG의 EXIF/썸네일 등 부가 데이터 안의 숫자를 사진 크기로 잘못 읽지 않는다.
    let frame;
    for(let i=2;i+3<bytes.length;){
      if(bytes[i++]!==255)throw photoError();
      while(bytes[i]===255)i++;
      const marker=bytes[i++];
      if(i+2>bytes.length||marker===0||marker>=0xd0&&marker<=0xd9)throw photoError();
      const size=view.getUint16(i);
      if(size<2||i+size>bytes.length)throw photoError();
      if(marker===0xda&&frame)return frame;
      if(marker>=0xc0&&marker<=0xcf&&![0xc4,0xc8,0xcc].includes(marker)){
        if(frame||size<11||![0xc0,0xc1,0xc2].includes(marker))throw photoError();
        frame={type:'image/jpeg',w:view.getUint16(i+5),h:view.getUint16(i+3)};
      }
      i+=size;
    }
  }
  throw photoError();
}
function photoDimensions(w,h){
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<200||w>800||h<200||h>1400)
    throw photoError();
}
function photoGray(canvas){
  const {width,height}=canvas;
  photoDimensions(width,height);
  const data=canvas.getContext('2d').getImageData(0,0,width,height).data;
  const pixels=new Uint8Array(width*height);
  for(let i=0,j=0;i<pixels.length;i++,j+=4){
    const y=(77*data[j]+150*data[j+1]+29*data[j+2]+128)>>8;
    pixels[i]=255-Math.round((255-y)*data[j+3]/255);
  }
  return {width,height,pixels};
}
// 긴 영수증도 잘리지 않게 가로세로 비율을 지킨다. 아주 좁은 쪽은 흰 여백으로 채운다.
// 방향을 바꿀 때도 화면과 서버 양쪽에서 사용하는 800×1400 한도를 지킨다.
function fitPhoto(canvas,source,turns=0){
  const width=turns%2?source.height:source.width;
  const height=turns%2?source.width:source.height;
  const ratio=Math.min(1,800/width,1400/height);
  const dw=Math.max(1,Math.round(width*ratio)),dh=Math.max(1,Math.round(height*ratio));
  canvas.width=Math.max(200,dw);
  canvas.height=Math.max(200,dh);
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='#fff';
  ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.save();
  ctx.imageSmoothingQuality='high';
  ctx.translate(Math.floor((canvas.width-dw)/2),Math.floor((canvas.height-dh)/2));
  // 정수 단위로만 돌려서 글자와 검게 가린 영역의 경계가 어긋나지 않게 한다.
  if(turns===1)ctx.transform(0,1,-1,0,dw,0);
  if(turns===2)ctx.transform(-1,0,0,-1,dw,dh);
  if(turns===3)ctx.transform(0,-1,1,0,0,dh);
  ctx.drawImage(source,0,0,turns%2?dh:dw,turns%2?dw:dh);
  ctx.restore();
}
export async function preparePhoto(file,{large=false}={}){
  // 휴대폰에서 큰 사진을 선택해도 파일 자체는 보내지 않는다. 허용한 화면에서만 12MB까지 읽는다.
  const maximum=large===true?12:5;
  if(!(file instanceof Blob)||!file.size)throw photoError();
  if(file.size>maximum*1024*1024)throw photoError('사진이 커요. '+maximum+'MB 이하로 줄여 주세요.');
  if(file.type&&!['image/jpeg','image/png'].includes(file.type))
    throw photoError('JPG 또는 PNG로 저장한 뒤 선택해 주세요. HEIC와 PDF는 지원하지 않아요.');
  let bitmap,bytes;
  const canvas=document.createElement('canvas');
  try{
    bytes=new Uint8Array(await file.arrayBuffer());
    const {type,w,h}=photoHeader(bytes);
    if(file.type&&file.type!==type)throw photoError();
    if(!w||!h||w*h>20000000)throw photoError('사진 해상도가 너무 커요. 2천만 화소 이하로 줄여 주세요.');
    // 촬영 방향을 먼저 반영해야 가린 영역과 전송한 픽셀 위치가 일치한다.
    bitmap=await createImageBitmap(new Blob([bytes],{type}),{imageOrientation:'from-image'});
    const {width,height}=bitmap;
    if(!((width===w&&height===h)||(width===h&&height===w)))throw photoError();
    fitPhoto(canvas,bitmap);
    return photoGray(canvas);
  }catch(error){
    if(error?.photoHint)throw error;
    throw photoError();
  }
  finally{
    bitmap?.close();
    canvas.width=canvas.height=0;
    bytes?.fill(0);
  }
}

export function drawPhoto(canvas,photo){
  // 새 사진을 선택하거나 닫을 때 이전 사진의 되돌리기 정보도 즉시 없앤다.
  photoMasks.get(canvas)?.reset();
  canvas.width=canvas.height=1;
  // 선택 취소와 로그아웃 때 임시 선택 영역과 사진을 함께 비운다.
  if(photo===null)return;
  let {width,height,pixels}=photo;
  photoDimensions(width,height);
  if(typeof pixels==='string'){
    if(pixels.length!==4*Math.ceil(width*height/3))throw photoError();
    let decoded;
    try{decoded=atob(pixels)}catch{throw photoError()}
    pixels=Uint8Array.from(decoded,c=>c.charCodeAt(0));
  }
  if(!(pixels instanceof Uint8Array)||pixels.length!==width*height)throw photoError();
  canvas.width=width;
  canvas.height=height;
  const ctx=canvas.getContext('2d'),image=ctx.createImageData(width,height);
  for(let i=0,j=0;i<pixels.length;i++,j+=4){
    image.data[j]=image.data[j+1]=image.data[j+2]=pixels[i];
    image.data[j+3]=255;
  }
  ctx.putImageData(image,0,0);
}

// 가장 어두운 부분과 종이 바탕의 차이, 글자 가장자리의 선명도를 본다.
// 읽기 어려울 가능성을 알리는 참고용이다. 이 값만으로 접수를 거절하지 않는다.
export function photoWarnings({pixels,width:w,height:h}){
  const shades=new Uint32Array(256);
  for(const shade of pixels)shades[shade]++;
  function percentile(fraction){
    let seen=0;
    for(let i=0;i<256;i++){
      seen+=shades[i];
      if(seen>=pixels.length*fraction)return i;
    }
    return 255;
  }
  const light=percentile(.95),contrast=light-percentile(.01);
  const notes=[];
  if(light<120)notes.push('사진이 어두워요. 밝은 곳에서 다시 찍어 보세요.');
  if(contrast<58)notes.push('글자와 배경이 잘 구분되지 않아요. 빛 반사나 흐린 인쇄를 확인하세요.');
  else{
    // 선명한 글자는 한두 칸 사이에 밝기가 크게 달라진다. 흐리면 변화가 여러 칸에 퍼진다.
    let edges=0,sharp=0;
    for(let y=0;y<h-6;y+=2)for(let x=0;x<w-6;x+=2){
      const i=y*w+x;
      for(const step of [1,w]){
        const gap=Math.abs(pixels[i]-pixels[i+6*step]);
        if(gap<Math.max(50,contrast*.42))continue;
        let strongest=0;
        for(let n=i;n<i+6*step;n+=step)strongest=Math.max(strongest,Math.abs(pixels[n]-pixels[n+step]));
        if(strongest>gap*.44)sharp++;
        edges++;
      }
    }
    if(edges<36||sharp<edges*.33)notes.push('사진이 흐릴 수 있어요. 글자와 금액을 확대해서 확인하세요.');
  }
  if(w>h*1.2)notes.push('영수증이 옆으로 누웠다면 회전을 누르세요.');
  if(h>=w*3.5)notes.push('긴 영수증이에요. 병원명·결제일·납부액이 잘 보이는지 확대해 확인하세요.');
  return notes;
}

// 사진 전체가 그늘진 경우에도 주변 종이보다 어두운 글씨를 찾는다.
// 좌측 위부터 누적한 밝기 합을 사용하면 모든 칸의 주변 평균을 빠르게 구할 수 있다.
function inkMap({pixels,width:w,height:h}){
  const stride=w+1,sums=new Uint32Array(stride*(h+1)),ink=new Uint8Array(w*h);
  for(let y=0;y<h;y++){
    let line=0;
    for(let x=0;x<w;x++){
      line+=pixels[y*w+x];
      sums[(y+1)*stride+x+1]=sums[y*stride+x+1]+line;
    }
  }
  const radius=Math.max(10,Math.round(w/26));
  for(let y=0;y<h;y++){
    const top=Math.max(0,y-radius),bottom=Math.min(h,y+radius+1);
    for(let x=0;x<w;x++){
      const left=Math.max(0,x-radius),right=Math.min(w,x+radius+1);
      const area=sums[bottom*stride+right]-sums[bottom*stride+left]-sums[top*stride+right]+sums[top*stride+left];
      const i=y*w+x;
      if(pixels[i]+20<area/((right-left)*(bottom-top))||pixels[i]<45)ink[i]=1;
    }
  }
  sums.fill(0);
  return ink;
}

// QR 모서리의 검정·흰색·검정·흰색·검정 비율이 가로세로 모두 1:1:3:1:1에 가까운지 본다.
// 숫자나 코드를 해독하지 않고 위치만 계산한다.
function qrCenter(ink,w,h,x,y,unit){
  function half(direction){
    let end=y;
    const lengths=[];
    for(const shade of [1,0,1]){
      const start=end;
      while(end>=0&&end<h&&ink[end*w+x]===shade)end+=direction;
      lengths.push(Math.abs(end-start));
    }
    return lengths;
  }
  const up=half(-1),down=half(1);
  if(Math.abs((up[0]+down[0]-1)/unit-3)>1.1||
    [up[1],up[2],down[1],down[2]].some(v=>v<unit*.45||v>unit*1.6))return null;
  return {x,y:y+(down[0]-up[0])/2,unit};
}

// 영수증마다 위치가 달라질 수 있어 가장자리, 줄무늬, 긴 숫자열을 따로 찾는다.
// 결과에는 가릴 위치만 담는다. 이름이나 전화번호의 실제 내용은 읽거나 저장하지 않는다.
export function suggestedMasks(photo){
  const {width:w,height:h}=photo;
  const ink=inkMap(photo),boxes=[],finders=[];
  function add(kind,x0,y0,x1,y1){
    const left=Math.max(0,Math.floor(x0)),top=Math.max(0,Math.floor(y0));
    const right=Math.min(w,Math.ceil(x1)),bottom=Math.min(h,Math.ceil(y1));
    // 이미 가릴 사각형 안에 들어가면 같은 영역을 두 번 저장하지 않는다.
    if(right<=left||bottom<=top||boxes.some(b=>b.x<=left&&b.y<=top&&b.x+b.w>=right&&b.y+b.h>=bottom))return;
    for(let i=boxes.length-1;i>=0;i--){
      const b=boxes[i];
      if(left<=b.x&&top<=b.y&&right>=b.x+b.w&&bottom>=b.y+b.h)boxes.splice(i,1);
    }
    if(boxes.length>=22)return;
    boxes.push({kind,x:left,y:top,w:right-left,h:bottom-top});
  }
  add('edge',0,0,w,h*.17);
  add('edge',0,h*.85,w,h);
  let stripes=[],lineStart=-1;
  // 같은 높이의 좁은 글자가 열 개 이상 이어지면 연락처나 등록번호 후보로 본다.
  // 날짜나 짧은 금액을 무작정 지우지 않도록 짧은 구분 기호는 개수에서 제외한다.
  function longNumbers(top,bottom){
    const height=bottom-top;
    if(height<7||height>75)return;
    let count=0,start=-1,end=-1,small=0;
    const flush=()=>{
      if(count>=10&&small<=4)add('number',start-4,top-3,end+4,bottom+3);
      count=0;start=end=-1;small=0;
    };
    let x0=-1,y0=bottom,y1=top;
    for(let x=0;x<=w;x++){
      let dark=false;
      if(x<w)for(let y=top;y<bottom;y++)if(ink[y*w+x]){
        dark=true;
        y0=Math.min(y0,y);y1=Math.max(y1,y);
      }
      if(dark){if(x0<0)x0=x;continue}
      if(x0<0)continue;
      if(x0-end>height*.46)flush();
      if(x-x0>height*.84)flush();
      else{
        if(start<0)start=x0;
        if(y1-y0+1>=height*.64)count++;else small++;
        end=x;
      }
      x0=-1;y0=bottom;y1=top;
    }
    flush();
  }
  // 바코드는 비슷한 폭의 세로 막대가 여러 줄에 걸쳐 같은 위치에 반복된다.
  function finishStripe(s){
    const span=s.right-s.left;
    if(s.bottom-s.top>=Math.max(11,span*.11))add('barcode',s.left-5,s.top-5,s.right+5,s.bottom+5);
  }
  for(let y=0;y<=h;y++){
    const runs=[];
    if(y<h)for(let x=0;x<w;){
      if(!ink[y*w+x]){x++;continue}
      const start=x;
      while(x<w&&ink[y*w+x])x++;
      runs.push([start,x]);
    }
    if(runs.length){if(lineStart<0)lineStart=y}
    else if(lineStart>=0){longNumbers(lineStart,y);lineStart=-1}
    const next=[];
    let first=0;
    for(let i=0;i<runs.length;i++){
      const [left,right]=runs[i];
      if(i>=2&&finders.length<36){
        const [a,b]=runs[i-2],[c,d]=runs[i-1],unit=(right-a)/7;
        if(unit>=1.5&&Math.abs((d-c)/unit-3)<1.1&&[b-a,c-b,left-d,right-left].every(v=>Math.abs(v/unit-1)<.55)){
          const hit=qrCenter(ink,w,h,Math.floor((c+d)/2),y,unit);
          if(hit&&!finders.some(p=>Math.hypot(p.x-hit.x,p.y-hit.y)<2*unit))finders.push(hit);
        }
      }
      if(i+1<runs.length&&runs[i+1][0]-right<=Math.max(6,w/45))continue;
      const bars=i-first+1,start=runs[first][0];
      first=i+1;
      if(bars<12||right-start<44)continue;
      const j=stripes.findIndex(s=>Math.abs(s.bars-bars)<=1&&Math.abs(s.left-start)<=2&&Math.abs(s.right-right)<=2);
      const stripe=j<0?{left:start,right,bars,top:y}:stripes.splice(j,1)[0];
      stripe.bottom=y+1;
      next.push(stripe);
    }
    stripes.forEach(finishStripe);
    stripes=next;
  }
  // QR 표식 세 개가 직각을 이루면 네 번째 모서리까지 포함해 여유 있게 덮는다.
  for(const a of finders)for(const b of finders)for(const c of finders){
    if(a===b||a===c||b===c)continue;
    const dx=b.x-a.x,dy=b.y-a.y,ex=c.x-a.x,ey=c.y-a.y;
    const u=Math.hypot(dx,dy),v=Math.hypot(ex,ey);
    if(u<a.unit*10||Math.abs(v/u-1)>.2||Math.abs(dx*ex+dy*ey)>u*v*.18||
      Math.abs(b.unit/a.unit-1)>.35||Math.abs(c.unit/a.unit-1)>.35)continue;
    const padding=Math.max(a.unit,b.unit,c.unit)*5;
    const xs=[a.x,b.x,c.x,b.x+c.x-a.x],ys=[a.y,b.y,c.y,b.y+c.y-a.y];
    add('qr',Math.min(...xs)-padding,Math.min(...ys)-padding,Math.max(...xs)+padding,Math.max(...ys)+padding);
  }
  ink.fill(0);
  return boxes;
}

export function maskPhoto(canvas,{allowUndo=false}={}){
  if(photoMasks.has(canvas))return photoMasks.get(canvas);
  let drag,editable,undoTimer;
  let turnSource,turns=0;
  let undoParts=[];
  // 가린 뒤 또는 사진을 닫은 뒤에는 회전으로 예전 내용이 되살아나지 않게 한다.
  function endTurns(){
    if(turnSource)turnSource.width=turnSource.height=0;
    turnSource=null;
    turns=0;
  }
  // 가장 최근에 덮은 조각만 잠시 보관하고 새 편집, 60초 경과, 화면 이탈 때 지운다.
  function forget(){
    clearTimeout(undoTimer);
    if(!undoParts.length)return;
    for(const {image} of undoParts)image.data.fill(0);
    undoParts=[];
    canvas.dispatchEvent(new Event('maskforgot'));
  }
  function reset(){
    cancel();
    forget();
    endTurns();
  }
  function cover(boxes){
    endTurns();
    forget();
    const ctx=canvas.getContext('2d');
    // 겹치는 사각형이 있어도 직전 상태를 정확히 복구할 수 있게 덮기 전에 한꺼번에 읽는다.
    // 메뉴가 있는 화면에서만 되돌리기를 허용하고, 과도한 이미지 복사를 피한다.
    const area=boxes.reduce((sum,b)=>sum+b.w*b.h,0);
    if(allowUndo&&area<=canvas.width*canvas.height*2)
      undoParts=boxes.map(({x,y,w,h})=>({x,y,image:ctx.getImageData(x,y,w,h)}));
    ctx.fillStyle='#000';
    for(const b of boxes)ctx.fillRect(b.x,b.y,b.w,b.h);
    if(undoParts.length)undoTimer=setTimeout(forget,60000);
    canvas.dispatchEvent(new Event('change',{bubbles:true}));
  }
  function undo(){
    if(drag||document.hidden||!undoParts.length)return false;
    endTurns();
    canvas.dispatchEvent(new Event('maskstart'));
    const ctx=canvas.getContext('2d');
    for(const part of undoParts)ctx.putImageData(part.image,part.x,part.y);
    forget();
    canvas.dispatchEvent(new Event('change',{bubbles:true}));
    return true;
  }
  function autoMask(){
    if(drag||document.hidden||canvas.width<200)return;
    canvas.dispatchEvent(new Event('maskstart'));
    const photo=photoGray(canvas);
    try{
      const boxes=suggestedMasks(photo);
      cover(boxes);
      return boxes.length;
    }finally{photo.pixels.fill(0)}
  }
  function rotate(){
    if(drag||document.hidden||canvas.width<200||canvas.height<200)return false;
    canvas.dispatchEvent(new Event('maskstart'));
    forget();
    // 현재 보이는 사본만 기준으로 삼는다. 네 번 돌려도 크기와 선명도가 처음과 같아야 한다.
    // 이미 가린 부분은 검은색 그대로 돌리며, 이전 가리기를 되돌리는 정보는 즉시 지운다.
    if(!turnSource){
      turnSource=document.createElement('canvas');
      turnSource.width=canvas.width;
      turnSource.height=canvas.height;
      turnSource.getContext('2d').drawImage(canvas,0,0);
    }
    turns=(turns+1)%4;
    fitPhoto(canvas,turnSource,turns);
    if(!turns)endTurns();
    canvas.dispatchEvent(new Event('change',{bubbles:true}));
    return true;
  }
  function warnings(photo){
    if(photo)return photoWarnings(photo);
    const shown=photoGray(canvas);
    try{return photoWarnings(shown)}finally{shown.pixels.fill(0)}
  }
  function cancel(incomplete=true){
    if(!drag)return;
    const {overlay,id}=drag;
    drag=null;
    overlay.remove();
    if(canvas.hasPointerCapture(id))canvas.releasePointerCapture(id);
    if(incomplete)canvas.dispatchEvent(new Event('maskcancel'));
  }
  // 긴 영수증에서는 손가락으로 화면을 이동하는 동작과 가리기 동작을 구별한다.
  function setEditable(enabled){
    cancel();
    editable=enabled;
    canvas.style.touchAction=enabled?'none':'auto';
    canvas.style.cursor=enabled?'crosshair':'auto';
  }
  const controls={cancel,reset,active:()=>!!drag,setEditable,autoMask,undo,rotate,warnings,canUndo:()=>undoParts.length>0};
  photoMasks.set(canvas,controls);
  setEditable(true);
  canvas.addEventListener('pointerdown',e=>{
    if(!editable||drag||!e.isPrimary||e.button!==0||canvas.width<200||canvas.height<200)return;
    const rect=canvas.getBoundingClientRect(),css=getComputedStyle(canvas);
    const edge=side=>parseFloat(css['border'+side+'Width'])+parseFloat(css['padding'+side]);
    const left=rect.left+edge('Left'),top=rect.top+edge('Top');
    const width=rect.width-edge('Left')-edge('Right'),height=rect.height-edge('Top')-edge('Bottom');
    if(width<=0||height<=0||e.clientX<left||e.clientY<top||e.clientX>left+width||e.clientY>top+height)return;
    e.preventDefault();
    // 선택이 취소되더라도 이전 사진을 확인한 상태가 남아 있으면 안 된다.
    canvas.dispatchEvent(new Event('maskstart'));
    canvas.setPointerCapture(e.pointerId);
    // 드래그 도중에는 별도 미리보기만 보여 준다. 취소할 때 원본 복사본이 필요 없다.
    const overlay=document.createElement('div');
    Object.assign(overlay.style,{position:'fixed',pointerEvents:'none',zIndex:'2147483647',background:'#000b'});
    overlay.setAttribute('aria-hidden','true');
    document.body.append(overlay);
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,left,top,width,height,overlay,rect,
      cols:canvas.width,rows:canvas.height};
  });
  function move(e){
    if(!drag||e.pointerId!==drag.id)return;
    const d=drag,r=canvas.getBoundingClientRect();
    // 화면 전환, 회전, 크기 변경 중에는 다른 위치를 실수로 가리지 않도록 취소한다.
    if(d.cols!==canvas.width||d.rows!==canvas.height||
      ['left','top','width','height'].some(k=>Math.abs(r[k]-d.rect[k])>0.5))return cancel();
    const x=Math.max(d.left,Math.min(d.left+d.width,e.clientX));
    const y=Math.max(d.top,Math.min(d.top+d.height,e.clientY));
    const left=Math.min(x,d.x),top=Math.min(y,d.y),width=Math.abs(x-d.x),height=Math.abs(y-d.y);
    if(e.type==='pointermove'){
      Object.assign(d.overlay.style,{left:left+'px',top:top+'px',width:width+'px',height:height+'px'});
      return;
    }
    if(!width||!height)return cancel();
    cancel(false);
    // 좌상단은 내림, 우하단은 올림하여 경계에 원본 픽셀이 남지 않게 덮는다.
    const sx=d.cols/d.width,sy=d.rows/d.height;
    const x0=Math.floor((left-d.left)*sx),y0=Math.floor((top-d.top)*sy);
    const x1=Math.ceil((left+width-d.left)*sx),y1=Math.ceil((top+height-d.top)*sy);
    cover([{x:x0,y:y0,w:x1-x0,h:y1-y0}]);
  }
  canvas.addEventListener('pointermove',move);
  canvas.addEventListener('pointerup',move);
  for(const name of ['pointercancel','lostpointercapture'])
    canvas.addEventListener(name,e=>{if(drag?.id===e.pointerId)cancel()});
  window.addEventListener('blur',()=>cancel());
  document.addEventListener('visibilitychange',()=>{if(document.hidden)reset()});
  window.addEventListener('pagehide',reset);
  window.addEventListener('keydown',e=>{if(e.key==='Escape')cancel()});
  return controls;
}

export function exportPhoto(canvas){
  if(photoMasks.get(canvas)?.active())throw new Error('개인정보 가리기를 먼저 마치세요.');
  const {width,height,pixels}=photoGray(canvas);
  let data='';
  for(let i=0;i<pixels.length;i+=16384)data+=String.fromCharCode(...pixels.subarray(i,i+16384));
  return {width,height,pixels:btoa(data)};
}
