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
