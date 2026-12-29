'use strict';
// 인식 결과에서 수납일과 실제 결제액만 고른다. 원문, 카드번호, 사람 이름은 내보내지 않는다.
function receiptCandidates(tsv,today){
  const lines=new Map();
  for(const row of tsv.split('\n')){
    const fields=row.split('\t');
    if(fields[0]!=='5'||fields.length!==12)continue;
    const key=fields.slice(1,5).join('/');
    if(!lines.has(key))lines.set(key,{text:'',score:100});
    const line=lines.get(key);
    // 표의 옆 칸을 따로 읽었을 때 두 금액을 한 숫자로 합치지 않도록 경계를 남긴다.
    line.text+=' '+fields[11];
    line.score=Math.min(line.score,Number(fields[10]));
  }
  const dates=new Set(),amounts=new Set();
  for(const {text,score} of lines.values()){
    // 표의 동그란 항목 번호는 정규화하면 일반 숫자가 되므로 먼저 제거한다.
    const spaced=text.replace(/^\s*[①-⑳]\s*/,'').normalize('NFKC');
    const line=spaced.replace(/\s+/g,'');
    // 원거래와 취소 내역이 섞이면 어느 쪽도 자동으로 제안하지 않는다.
    if(/결제취소|승인취소|취소전표|매출취소|환불완료|부분취소|거래취소/.test(line))return {amount:null,day:null};
    // 표 안에 금액이 여러 개이거나 숫자 구분이 잘못된 줄에서는 임의로 한 개를 고르지 않는다.
    const money=line.match(/^(?:이번에납부한금액|납부한금액(?:합계)?|실납부액|실결제금액|실제납부금액|납부금액|결제금액|총?수납금액|수납액|결제액|결제합계):?[₩￦]?(.+)$/);
    if(money){
      const found=money[1].match(/^([1-9]\d{0,8}|[1-9]\d{0,2}(?:,\d{3}){1,2})원?$/);
      // 한 줄에 ‘500 800’이 보이거나 날짜처럼 보이면 직접 확인할 때까지 비워 둔다.
      const clear=found&&!/\d\s+\d/.test(spaced)&&!looksLikeReceiptDay(found[1]);
      amounts.add(score>=75&&clear?Number(found[1].replaceAll(',','')):null);
    }
    // 진료일·조제일·발행일은 결제일과 다를 수 있다. 결제를 뜻하는 날짜만 허용한다.
    const paid=line.match(/^(?:결제|수납|거래|승인)(?:일시|일자|시간|일):?(.+)$/);
    if(paid){
      dates.add(score>=75?receiptDay(paid[1],today):null);
    }
  }
  // 서로 다른 값이나 판독 실패가 함께 있으면 해당 항목은 검수자가 직접 확인한다.
  const one=set=>set.size===1?[...set][0]:null;
  return {amount:one(amounts),day:one(dates)};
}
// 쉼표 없이 적힌 20261225는 12월 25일일 수 있다. 실제 달력에 있는 날만 구별한다.
function looksLikeReceiptDay(digits){
  if(!/^20\d{6}$/.test(digits))return false;
  const day=digits.slice(0,4)+'-'+digits.slice(4,6)+'-'+digits.slice(6);
  return receiptDay(day,day)!==null;
}
// 수납시간에는 날짜 뒤에 시·분·초가 붙기도 한다. 날짜만 돌려주고 비정상 시각은 버린다.
function receiptDay(value,today){
  // 3월 7일처럼 앞에 0이 없는 날짜도 받되 숫자가 모자라면 임의로 추측하지 않는다.
  // ‘31일 8시’를 ‘3일 18시’로 잘못 나누지 않게 붙은 날짜와 시각의 경계를 확인한다.
  const clock=value.match(/(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/);
  const datePart=clock?value.slice(0,clock.index):value;
  if(clock&&!/(?:일|\.|[./-]\d{2})$/.test(datePart))return null;
  const text=datePart
    .replace(/^(20\d\d)년(\d{1,2})월(\d{1,2})일$/,'$1-$2-$3');
  const parts=text.match(/^(20\d\d)([./-])(\d{1,2})\2(\d{1,2})\.?$/);
  if(!parts)return null;
  const day=[parts[1],parts[3].padStart(2,'0'),parts[4].padStart(2,'0')].join('-');
  return Number.isFinite(Date.parse(day))&&new Date(day).toISOString().slice(0,10)===day&&day<=today?day:null;
}

// 검수자가 직접 고른 숫자 한 줄만 비교한다. 숫자가 다른 두 결과를 다수결로 덮어쓰지 않는다.
// 글줄이나 문서 전체에서 라벨 없이 읽은 값은 이 경로로 보내지 않는다.
function selectedCandidate(readings,field,today){
  const empty={day:null,amount:null};
  if(!['amount','day'].includes(field))return empty;
  const found=[];
  for(const [index,tsv] of readings.entries()){
    const words=tsv.split('\n').map(row=>row.split('\t')).filter(c=>c.length===12&&c[0]==='5'&&c[11].trim());
    if(!words.length||words.some(c=>c.slice(1,5).join('.')!==words[0].slice(1,5).join('.')))continue;
    // 날짜 숫자가 조각나 있으면 이 판독을 건너뛴다. 금액은 한 번이라도 갈라지면 직접 확인한다.
    if(field==='day'&&words.some((word,i)=>i>0&&/\d$/.test(words[i-1][11])&&/^\d/.test(word[11])))continue;
    const spaced=words.map(c=>c[11]).join(' ').normalize('NFKC');
    if(field==='amount'&&/\d\s+\d/.test(spaced))return empty;
    const value=spaced.replace(/\s/g,'');
    const score=Math.min(...words.map(c=>Number(c[10])));
    let result;
    if(field==='day'){
      // 표 선을 보정하는 과정에서 진료일·조제일·발행일 표시가 사라져도 결제일로 사용하지 않는다.
      if(/진료일|조제일|발행일|처방일|취소일/.test(value))return empty;
      result=receiptDay(value,today);
    }
    else{
      // 한국 원화의 천 단위 쉼표가 스캔 과정에서 점으로 보이기도 한다. 소수점과 긴 번호는 제외한다.
      const digits=value.match(/^([1-9]\d{0,2}([,.])\d{3}(?:\2\d{3})?|[1-9]\d{2,6})원?$/);
      if(digits)result=Number(digits[1].replace(/[.,]/g,''));
    }
    if(result&&Number.isFinite(score))found.push({result,score,size:index%3});
  }
  // 밝기만 다른 같은 배율 두 개를 서로 다른 크기에서 일치했다고 세지 않는다.
  const sizes=new Set(found.filter(item=>item.score>=45).map(item=>item.size));
  if(new Set(found.map(item=>item.result)).size!==1||sizes.size<2||
    !found.some(item=>item.score>=75))return empty;
  return {...empty,[field]:found[0].result};
}
// 브라우저 조립 경계. 아래 한 줄은 PC의 자동 검사에만 필요하다.
module.exports={receiptCandidates,selectedCandidate};
