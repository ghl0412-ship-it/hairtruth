'use strict';
// 지도와 접수·후기 화면이 같은 병원을 가리키도록 원본 목록 두 개를 함께 읽는다.
const {clinics}=require('../scripts/clinic-data.mjs');
const {national}=require('../scripts/national-data.mjs');

// 예전 목포 6곳의 번호는 승인 내역과 연결돼 있다. 원본 순서가 바뀌어도 번호를 유지한다.
const mokpoPhones=['061-283-7675','061-243-0096','061-279-3355','061-282-6855','061-285-2000','061-243-2074'];
function newClinicSQL(){
  const local=clinics.map(([name,address,phone])=>({id:mokpoPhones.indexOf(phone)+1,name,address,phone}));
  // 전국 목록은 지점끼리 전화번호가 같아도 지도에 저장한 고유 번호로 구별한다.
  const added=national.map(({id,name,address,tel})=>({id,name,address,phone:tel}));
  const rows=[...local,...added].sort((a,b)=>a.id-b.id);
  if(local.length!==mokpoPhones.length||local.some(c=>!c.id)||
    added.some(c=>!Number.isInteger(c.id)||c.id<101)||new Set(rows.map(c=>c.id)).size!==rows.length)
    throw Error('병원 번호 확인 필요');
  // 한글과 따옴표가 들어간 이름도 SQL 명령으로 해석되지 않도록 바이트로 변환한다.
  const hex=Buffer.from(JSON.stringify(rows)).toString('hex');
  // 새로 만든 빈 표에서만 대표번호 중복을 허용한다. 이미 설치한 병원과 영수증은 변경하지 않는다.
  return `do $$begin
    if exists(select from ht_care.clinics) then raise exception 'new clinic directory required';end if;
  end$$;
  alter table ht_care.clinics drop constraint clinics_phone_key, add unique(name,address);
  insert into ht_care.clinics(id,name,address,phone)
    select id,name,address,phone from jsonb_to_recordset(convert_from(decode('${hex}','hex'),'UTF8')::jsonb)
      as c(id int,name text,address text,phone text);`;
}
module.exports={newClinicSQL};
