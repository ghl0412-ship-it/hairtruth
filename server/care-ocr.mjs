import {careText} from './care-samples.mjs';

// 정면으로 찍힌 인쇄물의 행과 글자 모양을 비교한다. 글꼴·기울기·번짐 등의 영향으로
// 읽지 못한 값은 비워 두며, 자동 판독 결과로 진위나 승인 여부를 결정하지 않는다.
const words={
  clinic:['진료비','진료비영수증','진료비계산서','진료비계산서영수증','진료비 영수증','진료비 계산서'],
  pharmacy:['약제비','약제비영수증','약제비계산서','약제비 영수증','약제비 계산서','약제비계산서영수증'],
  card:['카드매출','카드매출전표','카드전표','매출전표'],
  amount:['결제금액','수납금액','납부금액','납부한금액','결제액','결제합계','결제 금액','수납 금액','납부한 금액'],
  date:['결제일','결제일자','수납일','진료일','조제일','거래일','거래일자','승인일'],
  // 받지 말아야 할 정보도 반례로 비교해 비슷하게 생긴 항목의 혼동을 막는다.
  ignore:['승인번호','접수번호','카드번호','등록번호','진료비총액','진료비 총액','청구금액','부담금액',
    '납부할금액','납부할 금액','미납금액','본인부담금','부담총액','총금액','합계','총진료비','총 진료비','영수증','계산서']
};
const fixed=()=>({kind:'unknown',amount:null,date:null});
const sequence=(from,to,contains,join=0)=>{
  const out=[];
  let start=-1,last=-1;
  for(let i=from;i<to;i++){
    if(!contains(i))continue;
    if(start<0)start=i;
    else if(i-last>join+1){out.push([start,last+1]);start=i}
    last=i;
  }
  if(start>=0)out.push([start,last+1]);
  return out;
};

// 잉크가 있는 부분만 잘라 가로와 세로를 정규화한다. 한글은 여러 자를 한꺼번에 비교한다.
function crop(img,left=0,right=img.width,top=0,bottom=img.height){
  let x0=right,x1=left,y0=bottom,y1=top;
  const {width,pixels,cut}=img;
  for(let y=top;y<bottom;y++)for(let x=left;x<right;x++){
    if(pixels[y*width+x]>=cut)continue;
    if(x<x0)x0=x;
    if(x>=x1)x1=x+1;
    if(y<y0)y0=y;
    if(y>=y1)y1=y+1;
  }
  return x1>x0?{img,x0,x1,y0,y1,w:x1-x0,h:y1-y0}:null;
}
function profile(box,columns){
  const {img,x0,y0,w,h}=box,rows=16;
  const samples=new Float32Array(columns*rows);
  // 각 칸 안의 네 점을 사용해 작은 글씨의 계단 현상을 완화한다.
  for(let j=0;j<2*rows;j++){
    const offset=(y0+Math.floor((j+.5)*h/(rows*2)))*img.width+x0;
    for(let i=0;i<2*columns;i++){
      if(img.pixels[offset+Math.floor((i+.5)*w/(columns*2))]<img.cut)
        samples[(j>>1)*columns+(i>>1)]+=.25;
    }
  }
  // 인쇄 두께 또는 확대 비율로 인한 한 칸의 어긋남은 주변 네 칸과 함께 비교한다.
  const soft=new Float32Array(samples.length);
  for(let i=0;i<samples.length;i++){
    const center=samples[i];
    soft[i]=center*.5+.125*((i%columns===0?center:samples[i-1])+
      (i%columns===columns-1?center:samples[i+1])+(samples[i-columns]??center)+(samples[i+columns]??center));
  }
  // 한글 단어는 글자 간격과 획 굵기가 서체마다 달라진다. 이웃 칸의 잉크도 조금씩 섞어
  // 작은 위치 차이를 줄이고, 단어 전체가 굵어지는 영향은 평균 밝기로 보정한다.
  if(columns===48){
    for(let round=0;round<2;round++){
      const prev=new Float32Array(soft);
      for(let i=0;i<soft.length;i++){
        const center=prev[i];
        soft[i]=center*.34+.165*((i%columns===0?center:prev[i-1])+
          (i%columns===columns-1?center:prev[i+1])+(prev[i-columns]??center)+(prev[i+columns]??center));
      }
    }
    const mean=soft.reduce((sum,n)=>sum+n,0)/soft.length;
    for(let i=0;i<soft.length;i++)soft[i]-=mean*.35;
  }
  // 인쇄가 진하든 흐리든 형태 위주로 비교한다. 숫자는 작은 획을 보존하려고 추가로 흐리지 않는다.
  const energy=soft.reduce((sum,n)=>sum+n*n,0);
  const scale=energy?Math.sqrt(soft.length/energy):1;
  for(let i=0;i<soft.length;i++)soft[i]*=scale;
  return {ratio:w/h,samples:soft};
}
const templates=[];
function add(key,word,columns){
  for(const weight of [.052,.078,.12]){
    const box=crop({...careText(word,32,weight),cut:148});
    templates.push({...profile(box,columns),key,word});
  }
}
for(const [key,list] of Object.entries(words))for(const word of list)add(key,word,48);
for(const ch of '0123456789원')add(ch,ch,12);

// 숫자 8은 안쪽의 흰 공간이 위아래로 두 개 생긴다. 3이나 6과 비슷하게 찍힌 경우에만 보조 단서로 쓴다.
// 가장자리와 이어진 여백, 작은 먼지는 숫자 안의 공간으로 세지 않는다.
function twoHoles({img,x0,y0,w,h}){
  if(w<7||h<13||w*h>12000)return false;
  const seen=new Uint8Array(w*h),queue=new Int32Array(w*h),centers=[];
  function add(i,end){
    if(seen[i])return end;
    seen[i]=1;
    if(img.pixels[(y0+Math.floor(i/w))*img.width+x0+i%w]>=img.cut)queue[end++]=i;
    return end;
  }
  for(let i=0;i<w*h;i++){
    if(seen[i])continue;
    let outside=false,sy=0,end=add(i,0);
    for(let k=0;k<end;k++){
      const p=queue[k],x=p%w,y=Math.floor(p/w);
      if(!x||!y||x===w-1||y===h-1)outside=true;
      sy+=y+.5;
      if(x>0)end=add(p-1,end);
      if(x<w-1)end=add(p+1,end);
      if(y>0)end=add(p-w,end);
      if(y<h-1)end=add(p+w,end);
    }
    if(!outside&&end>w*h*.04)centers.push(sy/end/h);
  }
  return centers.length===2&&centers[0]<.44&&centers[1]>.56;
}

function identify(box,letter=false,exactWord=false){
  const {ratio,samples}=profile(box,letter?12:48);
  const hasTwoHoles=letter&&twoHoles(box);
  let mine='',best=Infinity,next=Infinity,second='',word='';
  // 날짜끼리도 뜻이 다르다. 같은 날짜 분류로 묶인 진료일·조제일과의 차이를 따로 비교한다.
  let nonPayment=Infinity;
  for(const ref of templates){
    if(samples.length!==ref.samples.length)continue;
    const gap=Math.abs(1-ratio/ref.ratio);
    if(gap>(letter ? .36 : .21))continue;
    let delta=0,total=0;
    for(let i=0;i<samples.length;i++){
      const a=samples[i],b=ref.samples[i];
      delta+=(a-b)*(a-b);
      total+=a*a+b*b;
    }
    // 8을 직접 지정하지 않는다. 다른 숫자를 뒷받침할 획이 부족하면 보류하는 기존 기준도 유지한다.
    const shapePenalty=hasTwoHoles&&'03569'.includes(ref.key) ? .07 : 0;
    const score=delta/(total||1)+gap*.13+shapePenalty;
    if(exactWord&&(ref.word==='진료일'||ref.word==='조제일'))nonPayment=Math.min(nonPayment,score);
    if(score<best){
      if(ref.key!==mine){next=best;second=mine}
      best=score;
      mine=ref.key;
      word=ref.word;
    }else if(mine!==ref.key&&score<next){next=score;second=ref.key}
  }
  // 흘림체에서 카드 전표와 약제비 제목이 비슷하게 보이는 등 1·2순위가 근소하면 단정하지 않는다.
  if(!letter&&best>.25&&next-best<.045)return '';
  if(letter&&mine==='3'){
    // 일부 명조체 5의 왼쪽 세로획이 가늘면 3처럼 보인다. 획이 남아 있으면 보류한다.
    const {img,x0,y0,w,h}=box;
    let left=0;
    for(let y=Math.floor(h*.25);y<h*.39;y++)for(let x=0;x<w*.3;x++){
      if(img.pixels[(y0+y)*img.width+x0+x]<img.cut){left++;break}
    }
    if(left>=h*.09)return '';
  }
  // 5·6·8이 비슷하면 아래쪽 왼편이 열려 있는지와 맨 위 가로획의 길이까지 확인한다.
  if(letter&&best<.2&&next-best<.05&&'568'.includes(mine)&&'568'.includes(second)){
    const {img,x0,y0,w,h}=box;
    let top=0,gap=0;
    for(let y=0;y<h*.74;y++){
      let n=0;
      for(let x=0;x<w;x++)if(img.pixels[(y+y0)*img.width+x+x0]<img.cut){
        if(y<h*.15||x<w*.23)n++;
      }
      if(y<h*.15)top=Math.max(top,n);
      if(y>h*.57&&!n)gap++;
    }
    if(top>w*.68&&gap>=h*.08)return '5';
    if(gap&&mine!=='5')return '';
  }
  // 진료비와 약제비의 뒤쪽 문구는 같다. 첫 글자 받침의 긴 가로획이 아래(ㄴ)인지
  // 위(ㄱ)인지 확인하고 전체 모양과 모순되거나 불분명하면 종류를 단정하지 않는다.
  if((mine==='clinic'||mine==='pharmacy')&&best<.34){
    const {img,x0,y0,y1,w}=box;
    const count=word.length-(word.includes(' ')? .7 : .15);
    const first=crop(img,x0,x0+Math.round(w/count),y0,y1);
    if(!first)return '';
    let high=0,low=0;
    for(let y=Math.floor(first.h*.62);y<first.h;y++){
      let n=0;
      for(let x=first.x0;x<first.x1;x++)if(img.pixels[(first.y0+y)*img.width+x]<img.cut)n++;
      if(y>first.h*.82)low=Math.max(low,n);else high=Math.max(high,n);
    }
    const prefix=low>first.w*.45&&low>high*1.25?'clinic':high>first.w*.45&&high>low*1.25?'pharmacy':'';
    if(prefix!==mine)return '';
    if(next-best>.016&&['clinic','pharmacy'].includes(second))return mine;
  }
  if(best>(letter&&mine!=='원' ? .225 : .34)||next-best<(best>.31 ? .045 : .018))return '';
  if(!letter&&ratio<2.5&&best>.25)return '';
  // 같은 날짜 분류 안에서도 '조제일'과 '결제일'은 끝 글자가 비슷하다.
  // 결제 월을 채울 때 글자 모양이 기준에서 벗어나면 월을 비운 채 별도 인식 또는 수동 확인을 기다린다.
  if(exactWord&&mine==='date'&&(best>.20||nonPayment-best<.08))return '';
  return exactWord?word:mine;
}
// 밑줄이 없는 인쇄체 '1'은 기본 도안보다 폭이 좁다. 세로선과 위쪽 꺾임을 모두 확인한다.
function narrowOne({img,x0,y0,w,h}){
  if(w/h<.22||w/h>.44||h<13)return false;
  let stem=0,head=0,lower=0;
  for(let y=0;y<h;y++){
    let left=false,right=false;
    for(let x=0;x<w;x++){
      if(img.pixels[(y0+y)*img.width+x0+x]>=img.cut)continue;
      if(x<w*.35)left=true;
      if(x>=w*.65)right=true;
    }
    if(right)stem++;
    if(left&&y<h*.36)head++;
    if(left&&y>h*.52)lower++;
  }
  return stem>=h*.9&&head>0&&lower===0;
}
function readNumber(box,isDate){
  const {img,x0,x1,y0,y1,h}=box;
  const chars=sequence(x0,x1,x=>{
    for(let y=y0;y<y1;y++)if(img.pixels[y*img.width+x]<img.cut)return true;
    return false;
  });
  if(!chars.length||chars.length>14)return '';
  let value='';
  for(const [a,b] of chars){
    const part=crop(img,a,b,y0,y1);
    if(part.h<h*.41){
      if(part.w>h*.27&&part.y0<y0+.7*h)value+='-';
      else if(part.w<h*.3&&part.y0>y0+h*.54){
        // 일부 굵은 서체에서는 날짜의 마침표가 커진다. 정사각형에 가까운 점만 날짜용으로 인정한다.
        // 금액의 쉼표는 별도 규칙을 지켜 소수점이 있는 금액을 천 단위 금액으로 바꾸지 않는다.
        const roundDot=isDate&&part.h<=part.w*1.15&&part.h<h*.25;
        value+=part.h<h*.15||roundDot?'.':',';
      }
      else return '';
    }else{
      if(part.h<h*.62||part.w>1.2*h)return '';
      const symbol=narrowOne(part)?'1':identify(part,true);
      if(!symbol)return '';
      value+=symbol;
    }
  }
  if(!isDate){
    // 숫자 1은 폭이 좁다. 글자 가장자리 대신 숫자 중심 사이의 거리를 비교한다.
    // 쉼표와 ‘원’은 빼고, 중간이 유독 넓으면 표의 옆 칸이 붙은 것으로 보고 비워 둔다.
    const steps=[];
    for(let i=1;i<chars.length;i++){
      if(!/\d/.test(value[i-1])||!/\d/.test(value[i]))continue;
      const [a,b]=chars[i-1],[c,d]=chars[i];
      steps.push((c+d-a-b)/2);
    }
    if(steps.length>=2){
      steps.sort((a,b)=>a-b);
      const usual=steps[Math.floor((steps.length-1)/2)];
      if(steps[steps.length-1]>usual*1.28)return '';
    }
  }
  return value;
}
function calendar(value){
  const match=/^(20\d{2})([./-]?)(\d{2})\2(\d{2})$/.exec(value);
  if(!match)return null;
  const [,yyyy,,mm,dd]=match;
  const iso=yyyy+'-'+mm+'-'+dd;
  const d=new Date(iso+'T00:00:00Z');
  return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===iso?iso:null;
}
function won(value){
  if(!/^(?:[1-9]\d{0,7}|[1-9]\d{0,2}(?:,\d{3}){1,2})원?$/.test(value))return null;
  // 날짜 20261225가 금액 칸으로 밀린 경우에는 20,261,225원으로 채우지 않는다.
  if(calendar(value.replace(/원$/,'')))return null;
  const n=Number(value.replace(/[원,]/g,''));
  return n<100000000?n:null;
}

// 표의 가는 테두리는 글자 행을 하나로 붙여 버린다. 긴 선 중 폭 4픽셀 이하만 없앤다.
// 가린 사각형이나 두꺼운 인쇄 영역은 그대로 두고 입력 사진에도 손대지 않는다.
function ruledPaper(pixels,width,height,cut,tilted){
  let clean;
  // 한 번 회전한 얇은 표 선은 양쪽 픽셀에 분산된다. 색이 옅어진 선도 찾아 같은 범위만 지운다.
  const threshold=tilted?Math.min(205,cut+63):cut;
  const trim=(count,length,step,stride)=>{
    const rules=sequence(0,count,k=>{
      let streak=0;
      for(let i=k*step,n=0;n<length;n++,i+=stride){
        streak=pixels[i]<threshold?streak+1:0;
        if(streak>=100)return true;
      }
      return false;
    });
    for(const [a,b] of rules){
      if(b-a>4)continue;
      clean??=new Uint8Array(pixels);
      for(let k=a;k<b;k++){
        const line=sequence(0,length,n=>pixels[k*step+n*stride]<threshold,tilted?3:0);
        for(const [left,right] of line){
          if(right-left<100)continue;
          const radius=tilted?1:0;
          for(let t=Math.max(0,k-radius);t<=Math.min(count-1,k+radius);t++)
            for(let n=left;n<right;n++)clean[t*step+n*stride]=255;
        }
      }
    }
  };
  trim(width,height,1,width);
  trim(height,width,width,1);
  return clean||pixels;
}

// 주변 종이의 밝기를 일정 간격으로 추정한다. 각 영역의 가장 밝은 쪽을 택해
// 글씨와 검게 가린 부분이 종이의 기준색에 미치는 영향을 줄인다.
function lighting(pixels,width,height,high){
  const step=40,cols=Math.ceil(width/step),rows=Math.ceil(height/step);
  const white=new Uint8Array(cols*rows),bins=new Uint16Array(64);
  let dim=0;
  for(let j=0;j<rows;j++)for(let i=0;i<cols;i++){
    const right=Math.min((i+1)*step,width),bottom=Math.min((j+1)*step,height);
    let count=0;
    bins.fill(0);
    for(let y=j*step;y<bottom;y+=3)for(let x=i*step;x<right;x+=3){
      bins[pixels[y*width+x]>>2]++;count++;
    }
    let k=63,sum=0;
    while(k>0&&(sum+=bins[k])<count*.25)k--;
    const max=k*4+2;
    if(max>high*.38&&max<high*.89)dim++;
    white[j*cols+i]=Math.max(max,high*.42);
  }
  if(dim<white.length*.06)return pixels;
  const out=new Uint8Array(pixels.length);
  for(let y=0;y<height;y++){
    const gy=Math.max(0,Math.min(rows-1,y/step-.5)),j=Math.floor(gy),v=gy-j;
    const top=j*cols,bottom=Math.min(j+1,rows-1)*cols;
    for(let x=0;x<width;x++){
      const gx=Math.max(0,Math.min(cols-1,x/step-.5)),i=Math.floor(gx),u=gx-i;
      const right=Math.min(i+1,cols-1);
      const bg=(1-v)*((1-u)*white[top+i]+u*white[top+right])+v*((1-u)*white[bottom+i]+u*white[bottom+right]);
      const pos=y*width+x;
      out[pos]=Math.min(255,Math.round(pixels[pos]*245/bg));
    }
  }
  return out;
}

// 글자의 위쪽 경계가 같은 높이에 많이 모이는 각도를 찾는다.
// 선명한 개선이 없으면 원본 방향을 유지하고 처리량이 큰 사진도 표본 수를 제한한다.
function paperAngle(pixels,width,height,cut){
  const limit=6000,xs=new Uint16Array(limit),ys=new Uint16Array(limit);
  let n=0;
  for(let y=1;y<height;y++)for(let x=0;x<width;x+=2){
    const p=y*width+x;
    if(pixels[p]<cut&&pixels[p-width]>=cut){
      if(n>=limit)return 0;
      xs[n]=x;ys[n++]=y;
    }
  }
  if(n<120)return 0;
  const lines=new Uint16Array(height+172);
  function score(degrees){
    lines.fill(0);
    const slope=Math.tan(degrees*Math.PI/180);
    let s=0;
    for(let k=0;k<n;k++){
      const row=Math.round(ys[k]-slope*xs[k])+86;
      s+=lines[row]++;
    }
    return s;
  }
  const straight=score(0);
  let best=straight,degrees=0;
  function consider(a){
    const s=score(a);
    if(s>best){best=s;degrees=a}
  }
  for(let a=-5;a<=5;a+=.25)if(a)consider(a);
  if(!degrees)return 0;
  const coarse=degrees;
  for(let k=-8;k<=8;k++)consider(coarse+k*.025);
  return best>straight*1.08&&Math.abs(degrees)>=.55?degrees:0;
}

function straighten(pixels,width,height,degrees){
  const out=new Uint8Array(pixels.length).fill(255);
  const angle=degrees*Math.PI/180,c=Math.cos(angle),s=Math.sin(angle);
  const cx=(width-1)/2,cy=(height-1)/2;
  for(let y=0;y<height;y++){
    let u=cx-c*cx-s*(y-cy),v=cy-s*cx+c*(y-cy);
    for(let x=0;x<width;x++,u+=c,v+=s){
      if(u<0||u>=width-1||v<0||v>=height-1)continue;
      const i=Math.floor(u),j=Math.floor(v),k=j*width+i,a=u-i,b=v-j;
      out[y*width+x]=Math.round((1-b)*((1-a)*pixels[k]+a*pixels[k+1])+
        b*((1-a)*pixels[k+width]+a*pixels[k+width+1]));
    }
  }
  return out;
}

export function analyzeReceipt(pixels,width,height,paymentOnly=false){
  if(!(pixels instanceof Uint8Array)||!Number.isInteger(width)||!Number.isInteger(height)||
    width<200||width>800||height<200||height>1400||pixels.length!==width*height)return fixed();
  let low=255,high=0;
  for(let i=0;i<pixels.length;i++){low=Math.min(low,pixels[i]);high=Math.max(high,pixels[i])}
  if(high-low<62)return fixed();
  const balanced=lighting(pixels,width,height,high);
  const shaded=balanced!==pixels;
  const cut=shaded?139:low+.56*(high-low);
  const angle=paperAngle(balanced,width,height,cut);
  pixels=angle?straighten(balanced,width,height,angle):balanced;
  pixels=ruledPaper(pixels,width,height,cut,!!angle);
  const blocked=new Set();
  const result=readSheet(pixels,width,height,cut,blocked,paymentOnly);
  if(!angle&&!shaded&&balanced===pixels&&result.kind!=='unknown'&&result.amount&&result.date)return result;
  // 보정한 사진이나 일부 값이 비어 있는 평면 영수증은 두 가지 다른 밝기 기준으로 다시 읽는다.
  // 한 번이라도 여러 값이 나온 항목은 이후에 한 값만 남아도 확정하지 않는다.
  const dark=readSheet(pixels,width,height,cut-15,blocked,paymentOnly),light=readSheet(pixels,width,height,cut+15,blocked,paymentOnly);
  for(const key of ['kind','date','amount']){
    const options=new Set([result[key],dark[key],light[key]]);
    options.delete('unknown');options.delete(null);
    result[key]=!blocked.has(key)&&options.size===1?options.values().next().value:key==='kind'?'unknown':null;
  }
  return result;
}

function readSheet(pixels,width,height,cut,blocked,paymentOnly){
  const img={pixels,width,height,cut};
  const lines=sequence(0,height,y=>{
    let count=0;
    for(let p=width*y;p<width*(y+1);p++)if(pixels[p]<cut)count++;
    return count>1&&count<width*.76;
  },2);
  if(lines.length>90)return fixed();
  const kind=new Set(),amount=new Set(),date=new Set();
  for(const [top,bottom] of lines){
    const h=bottom-top;
    if(h<9||h>128)continue;
    const chunks=sequence(0,width,x=>{
      for(let y=top;y<bottom;y++)if(pixels[y*width+x]<cut)return true;
      return false;
    },Math.floor(h*.49));
    if(chunks.length>12)continue;
    if(!chunks.length)continue;
    const [a,b]=chunks[0],box=crop(img,a,b,top,bottom);
    if(!box||box.h<8)continue;
    // 제목만 종류로 인식한다. 숫자나 금액이 오른쪽에 딸린 행을 제목으로 읽으면
    // 결제 금액이 카드 전표로 잘못 분류되거나 '진료비' 항목이 종류를 바꾸기도 한다.
    if(chunks.length===1||chunks.length===2&&chunks[1][0]-b<h*.95){
      let heading=identify(chunks.length===1?box:crop(img,a,chunks[1][1],top,bottom));
      // 띄어쓰기가 넓은 제목은 '영수증'이나 '계산서'가 따로 확인될 때만 앞 단어를 읽는다.
      if(!heading&&chunks.length===2){
        const suffix=identify(crop(img,chunks[1][0],chunks[1][1],top,bottom),false,true);
        if(suffix==='영수증'||suffix==='계산서')heading=identify(box);
      }
      if(heading==='clinic'||heading==='pharmacy'||heading==='card')kind.add(heading);
      continue;
    }
    const field=identify(box);
    if(field!=='date'&&field!=='amount')continue;
    // 판독 연구에서는 진료일도 읽지만 검수용 결제 월에 사용할 때는 결제 관련 날짜만 채운다.
    if(paymentOnly&&field==='date'&&!['결제일','결제일자','수납일','거래일','거래일자','승인일'].includes(identify(box,false,true)))continue;
    // 같은 줄에서 라벨 다음 한 묶음만 허용한다. 여러 금액이 병렬로 놓이면 비워 둔다.
    const value=chunks.length===2?readNumber(crop(img,chunks[1][0],chunks[1][1],top,bottom),field==='date'):'';
    if(field==='date')date.add(calendar(value));
    else amount.add(won(value));
  }
  // 중복되는 서로 다른 후보(또는 판독 실패)가 있으면 한 값을 임의로 채택하지 않는다.
  if(kind.size>1)blocked.add('kind');
  if(amount.size>1)blocked.add('amount');
  if(date.size>1)blocked.add('date');
  const single=set=>set.size===1?set.values().next().value:null;
  return {kind:single(kind)||'unknown',amount:single(amount),date:single(date)};
}
