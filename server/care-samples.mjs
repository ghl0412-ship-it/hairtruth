// 외부 사진이나 글꼴을 내려받지 않고, 브라우저와 서버에서 같은 가상 영수증을 그린다.
// 글자 도안의 숫자 두 개씩은 0~9 격자의 x, y 위치다. 띄어쓰기는 다음 획을 뜻한다.
const shapes={
  ㄱ:'009099',ㄴ:'000999',ㄷ:'90000999',ㄹ:'009094040999',ㅁ:'0090990900',
  ㅂ:'00099990 0494',ㅅ:'40442809 4499',ㅇ:'30120306183969889693816030',
  ㅈ:'0090 41442709 4499',ㅊ:'3060 0393 44462709 4699',ㅋ:'009099 0494',
  ㅌ:'90000999 0494',ㅍ:'0090 2029 7079 0999',ㅎ:'3060 0292 341517396987856434',
  ㅏ:'3039 3494',ㅐ:'0009 0444 4049 9099',ㅑ:'3039 3292 3696',
  ㅓ:'0494 9099',ㅔ:'0444 4049 9099',ㅕ:'0292 0696 9099',ㅖ:'0242 0646 4049 9099',
  ㅗ:'4049 0999',ㅛ:'2029 7079 0999',ㅜ:'0090 4049',ㅠ:'0090 2029 7079',
  ㅡ:'0494',ㅣ:'4049',
  '0':'20110207182979889792817020','1':'135059 1999','2':'021120708192930999',
  '3':'011020708192837454 7485968879291807','4':'69600797',
  '5':'90000474859788791908','6':'91702011020718297988979584742405',
  '7':'009029','8':'2011021324748392817020 241506071829798897968574',
  '9':'08297988979281702011020415257594',
  '-':'0494',',':'605409','.':'5045','/':'9009'
};
const leading='ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ',middle='ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ';
const trailing=' ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ';
const advance=ch=>ch===' '?0.48:/[0-9]/.test(ch)?0.65:/[-/]/.test(ch)?0.52:/[,.]/.test(ch)?0.32:1;

// 명암값 0은 검정, 255는 흰색이다. 촬영 파일의 위치 정보나 사진 메타데이터가 없다.
export function careText(text,size,weight=.069){
  const width=Math.ceil([...text].reduce((n,ch)=>n+advance(ch),0)*size),height=size;
  const pixels=new Uint8Array(width*height).fill(255);
  let next=0;
  function path(ch,left,top,w,h){
    const r=weight*size*.5;
    for(const stroke of shapes[ch].split(' ')){
      for(let i=2;i<stroke.length;i+=2){
        const x0=next+size*(left+stroke[i-2]*w/9)/100, y0=size*(top+stroke[i-1]*h/9)/100;
        const x1=next+size*(left+stroke[i]*w/9)/100, y1=size*(top+stroke[i+1]*h/9)/100;
        const dx=x1-x0,dy=y1-y0;
        for(let y=Math.max(0,Math.floor(Math.min(y0,y1)-r-1));y<Math.min(height,Math.ceil(Math.max(y0,y1)+r+1));y++){
          for(let x=Math.max(0,Math.floor(Math.min(x0,x1)-r-1));x<Math.min(width,Math.ceil(Math.max(x0,x1)+r+1));x++){
            const rx=x+.5-x0,ry=y+.5-y0;
            const t=Math.max(0,Math.min(1,(rx*dx+ry*dy)/(dx*dx+dy*dy||1)));
            const distance=Math.sqrt((rx-dx*t)**2+(ry-dy*t)**2);
            const pos=y*width+x;
            pixels[pos]=Math.min(pixels[pos],Math.max(0,Math.round(255*(distance-r+.5))));
          }
        }
      }
    }
  }
  for(const ch of text){
    const n=ch.charCodeAt(0)-44032;
    if(n>=0&&n<=11171){
      const a=leading[Math.floor(n/588)],v=middle[Math.floor(n/28)%21],f=trailing[n%28],end=f!==' ';
      if('ㅗㅛㅜㅠㅡ'.includes(v)){
        path(a,23,9,52,end?24:36);
        path(v,11,end?42:58,76,end?15:31);
      }else if(v==='ㅝ'){
        path(a,17,8,33,end?23:33);
        path('ㅜ',9,end?41:52,47,end?19:30);
        path('ㅓ',58,6,23,end?55:85);
      }else{
        const wide='ㅔㅐㅖ'.includes(v);
        path(a,11,12,wide?31:40,end?41:68);
        path(v,wide?51:58,6,wide?35:29,end?51:84);
      }
      if(end)path(f,22,67,55,25);
    }else if(ch==='-')path(ch,9,44,34,14);
    else if(ch===',')path(ch,4,76,22,20);
    else if(ch==='.')path(ch,4,75,22,12);
    else if(ch!==' ')path(ch,11,12,43,73);
    next+=size*advance(ch);
  }
  return {pixels,width,height};
}

export function sample(index=0){
  if(index!==0&&index!==1)throw new RangeError('가상 자료 종류를 확인하세요.');
  const width=400,height=408,pixels=new Uint8Array(width*height).fill(255);
  function bar(y,h,shade,dashed=false){
    for(let row=y;row<y+h;row++){
      for(let x=26;x<width-26;x++)if(!dashed||x%10<6)pixels[row*width+x]=shade;
    }
  }
  function label(text,y,size,align='left',color=27,weight=.068){
    const image=careText(text,size,weight);
    const left=align==='left'?26:align==='right'?width-26-image.width:Math.floor((width-image.width)/2);
    for(let j=0;j<size;j++)for(let i=0;i<image.width;i++){
      const pos=(y+j)*width+left+i;
      const alpha=image.pixels[j*image.width+i]/255;
      pixels[pos]=Math.round(alpha*pixels[pos]+(1-alpha)*color);
    }
  }
  bar(18,3,27);
  label('헤어트루스',39,18,'left',68);
  label('가상 자료',39,18,'right',40,.084);
  label(index?'약제비 영수증':'진료비 영수증',94,33,'center',18,.081);
  bar(161,2,43);
  label('결제일',192,21);
  label(index?'2026-02-28':'2026-01-15',190,24,'right');
  bar(240,1,122,true);
  label('결제금액',269,21);
  label(index?'24,500원':'10,000원',263,29,'right',19,.078);
  bar(320,2,43);
  label('실제 결제 내역이 아닙니다',352,18,'center',93);
  return {pixels,width,height};
}
