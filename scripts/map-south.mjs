// 2026-12-29에 각 의료기관 홈페이지에서 탈모 진료 분야와 연락처를 확인했습니다.
// 전화는 병원이나 여러 지점이 함께 쓰는 대표번호일 수 있습니다.
// 지도 핀은 주소에 해당하는 건물 위치입니다. 병원 안의 진료실이나 출입구와는 다를 수 있습니다.
export const south = [
  {
    name: '발머스한의원 광주점',
    address: '광주 서구 상무중앙로 103, 307호',
    region: '광주',
    kind: 'oriental',
    tel: '1661-8501',
    source: 'https://www.balmers.co.kr/branch/gwangju',
    // 치평동 휴먼빌딩 위치를 확인했습니다. https://jusoga.com/b/2914012000111850006026610/전남광주통합특별시-서구-상무중앙로-103-치평동
    lat: 35.156364,
    lng: 126.847797,
  },
  {
    name: '여수전남병원 헤어센터',
    address: '전남 여수시 좌수영로 49',
    region: '전남',
    kind: 'clinic',
    tel: '061-640-7575',
    source: 'https://www.yscnhosp.com/dept_2010119?DCODE=19',
    // 헤어센터가 있는 병원 위치입니다. https://koreaclinic.net/view/여수전남병원
    lat: 34.7450673,
    lng: 127.7280181,
  },
  {
    name: '전북대학교병원 피부과',
    address: '전북특별자치도 전주시 덕진구 건지로 20',
    region: '전북',
    kind: 'clinic',
    tel: '1577-7877',
    source: 'https://www.jbuh.co.kr/prog/mdclStf/main/sub01_01/view.do?mdclCd=DT&mdclStfEmplNo=21049',
    // 피부과가 속한 병원 주소입니다. https://jusoga.com/b/4511310700106340018020751/전북특별자치도-전주시-덕진구-건지로-20-금암동
    lat: 35.8479659,
    lng: 127.1410598,
  },
  {
    name: '맥스웰피부과의원 부산점',
    address: '부산광역시 부산진구 서면로 74, 아이온시티 12층',
    region: '부산',
    kind: 'transplant',
    tel: '051-806-5824',
    source: 'https://busan.maxwellhair.com/transplant/',
    // 아이온시티빌딩 위치입니다. https://jusoga.com/b/2623010300102570003041050/부산광역시-부산진구-서면로-74-부전동
    lat: 35.1572688,
    lng: 129.057942,
  },
  {
    name: '경북대학교병원 모발센터',
    address: '대구광역시 중구 동덕로 130',
    region: '대구',
    kind: 'transplant',
    tel: '053-200-6114',
    source: 'https://www.knuh.kr/content/02doctor/01_02.asp?ct_idx=1026',
    sources: ['https://www.knuh.kr/content/06introduce/06_01.asp'],
    // 본원 진료 안내에 맞춰 본원을 표시합니다. https://jusoga.com/b/2711010600100500000010507/대구광역시-중구-동덕로-130-삼덕동2가
    lat: 35.8665591,
    lng: 128.6038548,
  },
  {
    name: '발머스한의원 울산점',
    address: '울산광역시 남구 번영로 174, 레전드빌딩 301호',
    region: '울산',
    kind: 'oriental',
    tel: '1661-8501',
    source: 'https://www.balmers.co.kr/branch/ulsan',
    // 지번 달동 1325-11과 도로명주소가 같은 건물입니다. https://findby.co.kr/details/44703-311403169026-st-652b03d08c641f9e388191a3
    lat: 35.5408053,
    lng: 129.3270245,
  },
  {
    name: '리움피부과의원',
    address: '경상북도 구미시 산호대로29길 20-7, 태양주빌딩 2층',
    region: '경북',
    kind: 'clinic',
    tel: '054-476-1010',
    source: 'https://riumskin.com/hair-issues',
    // 태양주빌딩 위치입니다. https://findby.co.kr/details/39185-471904724398-st-652b6ab98c641f9e38a5feb0
    lat: 36.1381742,
    lng: 128.4208364,
  },
  {
    name: '발머스한의원 창원점',
    address: '경상남도 창원시 성산구 원이대로 678, 9층',
    region: '경남',
    kind: 'oriental',
    tel: '1661-8501',
    source: 'https://www.balmers.co.kr/branch/changwon',
    // 같은 주소의 1층 약국에 등록된 건물 위치를 사용했습니다. https://82rg.com/nearby/pharmacy/C2802370
    lat: 35.223097,
    lng: 128.6871951,
  },
  {
    name: '연세모벨르의원 제주점',
    address: '제주특별자치도 제주시 노형로 407, 4층 401호',
    region: '제주',
    kind: 'transplant',
    tel: '064-745-2784',
    source: 'https://www.mobellejj.co.kr/',
    // 노형타워 위치입니다. https://jusoga.com/b/5011012200112880005000001/제주특별자치도-제주시-노형로-407-노형동
    lat: 33.4856476,
    lng: 126.4784954,
  },
];
