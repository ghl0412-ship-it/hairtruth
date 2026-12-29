// 2026-12-29에 탈모 진료나 모발이식을 공식 안내한 수도권·강원·충청권 의료기관입니다.
// source는 진료 안내, sources는 주소·전화번호·좌표를 다시 확인할 때 참고할 자료입니다.
// 지도 핀은 병원 또는 건물의 위치를 가리킵니다. 진료실이나 출입구의 정확한 위치는 다를 수 있습니다.
export const north = [
  {
    name: '서울대학교병원', region: '서울', kind: 'clinic',
    address: '서울특별시 종로구 대학로 101', tel: '1588-5700',
    lat: 37.5796661, lng: 126.9989631,
    source: 'https://www.snuh.org/m/reservation/meddept/DM/mainDoctor.do',
    sources: [
      'https://www.snuh.org/content/Q003001.do',
      // 대학로 101에는 의과대학도 있어 병원 구내 좌표를 사용합니다. 전화는 병원 대표번호입니다.
      'https://82rg.com/nearby/emergency/A1100017',
    ],
  },
  {
    name: '모엠의원', region: '서울', kind: 'transplant',
    address: '서울특별시 강남구 테헤란로 101, 이즈타워 5층', tel: '02-552-0301',
    lat: 37.49863208292, lng: 127.02804526637,
    source: 'https://www.moem-hair.com/about/location/',
    sources: [
      'https://www.hira.or.kr/ra/hosp/hospInfoAjax.do?ykiho=JDQ4MTg4MSM1MSMkMiMkOCMkMDAkMzgxMzUxIzMxIyQxIyQzIyQ5OSQyNjE4MzIjODEjJDEjJDYjJDgz',
      'https://jusoga.com/b/1168010100108210001000001/서울특별시-강남구-테헤란로-101-역삼동',
    ],
  },
  {
    name: '분당서울대학교병원', region: '경기', kind: 'clinic',
    address: '경기도 성남시 분당구 구미로173번길 82', tel: '1588-3369',
    lat: 37.350244089827, lng: 127.12343690805,
    source: 'https://www.snubh.org/dh/module/drIntroduce.do?DP_CD=HAIRBISH&MENU_ID=002',
    sources: [
      'https://www.snubh.org/intro/map/road.do',
      'https://www.snubh.org/intro/tell.do',
      'https://jusoga.com/b/4113511400103000000026059/경기도-성남시-분당구-구미로173번길-82-구미동',
    ],
  },
  {
    name: '아주대학교병원', region: '경기', kind: 'clinic',
    address: '경기도 수원시 영통구 월드컵로 164', tel: '1688-6114',
    lat: 37.27813523429, lng: 127.04767022708,
    source: 'https://hosp.ajoumc.or.kr/dept/deptView.do?deptNo=26',
    sources: [
      'https://hosp.ajoumc.or.kr/dept/deptPlace.do?deptCd=DERM&deptNo=26',
      'https://jusoga.com/b/4111710200200260006003921/경기도-수원시-영통구-월드컵로-164-원천동',
    ],
  },
  {
    // 주차장이 따로 있어 건강보험심사평가원에 등록된 진료 장소와 지점 전화번호를 사용합니다.
    name: '발머스한의원 인천점', region: '인천', kind: 'oriental',
    address: '인천광역시 남동구 인하로507번길 74, 유진빌딩 301호', tel: '032-437-3020',
    lat: 37.4465692, lng: 126.703496,
    source: 'https://www.balmers.co.kr/branch/incheon',
    sources: [
      'https://www.hira.or.kr/ra/hosp/hospInfoAjax.do?isNewWindow=Y&ykiho=JDQ4MTYyMiM1MSMkMSMkMCMkMTMkNDgxNzAyIzMxIyQxIyQ3IyQ5OSQzNjEyMjIjNTEjJDEjJDYjJDgz',
      'https://82rg.com/nearby/hospital/B1400428',
    ],
  },
  {
    name: '강원대학교병원', region: '강원', kind: 'clinic',
    address: '강원특별자치도 춘천시 백령로 156', tel: '033-258-2000',
    lat: 37.8749716, lng: 127.7444857,
    source: 'https://knuh.or.kr/medical/medical_01_25_02.asp',
    sources: [
      'https://www.knuh.or.kr/hospitalinfo/hospitalinfo_07_03.asp',
      'https://82rg.com/nearby/hospital/A2200009',
    ],
  },
  {
    name: '대전 맥스웰의원', region: '대전', kind: 'transplant',
    address: '대전광역시 서구 대덕대로 227, 동서빌딩 2층', tel: '042-710-5824',
    lat: 36.353127205285, lng: 127.37904536826,
    source: 'https://daejeon.maxwellhair.com/transplant/',
    sources: [
      'https://daejeon.maxwellhair.com/location/',
      'https://jusoga.com/b/3017011200110320000021402/대전광역시-서구-대덕대로-227-둔산동',
    ],
  },
  {
    name: '블랑피부과의원', region: '세종', kind: 'clinic',
    address: '세종특별자치시 절재로 194, 중앙타운 301·302호', tel: '044-905-1100',
    lat: 36.508401224774, lng: 127.26244066512,
    source: 'https://sites.google.com/view/blancskin/',
    sources: [
      'https://www.hira.or.kr/ra/hosp/hospInfoAjax.do?ykiho=JDQ4MTYyMiM2MSMkMiMkMiMkMDAkNDgxOTYxIzExIyQxIyQzIyQ5OSQ0NjEwMDIjNTEjJDEjJDIjJDgz',
      'https://jusoga.com/b/3611011000101030021000001/세종특별자치시-절재로-194-어진동',
    ],
  },
  {
    name: '서울엔피부과의원', region: '충북', kind: 'clinic',
    address: '충청북도 청주시 상당구 중고개로 137, 6층 601~604호', tel: '043-284-1300',
    lat: 36.617198, lng: 127.5177625,
    source: 'https://www.csderma.kr/treatments/alopecia-care',
    sources: ['https://82rg.com/nearby/hospital/A2302393'],
  },
  {
    name: '순천향대학교 부속 천안병원', region: '충남', kind: 'clinic',
    address: '충청남도 천안시 동남구 순천향6길 31', tel: '1577-7523',
    lat: 36.802343264618, lng: 127.1355351187,
    // 일정표는 날짜에 따라 비어 있어 탈모 진료가 명시된 의료진 소개로 연결합니다.
    source: 'https://www.schmc.ac.kr/cheonan/doctr/home.do?doctrNo=131&key=2945',
    sources: [
      'https://www.schmc.ac.kr/cheonan/contents.do?key=2886',
      'https://jusoga.com/b/4413111300100300009020655/충청남도-천안시-동남구-순천향6길-31-봉명동',
    ],
  },
];
