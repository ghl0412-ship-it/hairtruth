'use strict';
// 시험용 전화기 역할. 서버의 PostgreSQL과 별개로 Node 표준 기능으로 시간 기반 번호를 만든다.
const {createHmac}=require('node:crypto');
const assert=require('node:assert/strict');
function decode(input){
  if(!/^[A-Z2-7]{32}$/.test(input))throw Error('시험용 인증 앱 등록 실패');
  const bits=Array.from(input,ch=>'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(ch).toString(2).padStart(5,'0')).join('');
  return Buffer.from(bits.match(/.{8}/g).map(b=>parseInt(b,2)));
}
function otp(secret,seconds=Math.floor(Date.now()/1000)){
  const step=Buffer.alloc(8);
  step.writeBigUInt64BE(BigInt(Math.floor(seconds/30)));
  const mac=createHmac('sha1',secret).update(step).digest();
  return String((mac.readUInt32BE(mac[19]&15)&0x7fffffff)%1000000).padStart(6,'0');
}
// RFC 6238 부록 B 공개 시험 벡터의 마지막 여섯 자리와 대조한다.
assert.equal(otp(Buffer.from('1234567890'.repeat(2)),59),'287082');
function invalid(secret){
  const base=Math.floor(Date.now()/1000);
  const values=[-60,-30,0,30,60].map(t=>otp(secret,base+t));
  let n=0;
  while(values.includes(String(n).padStart(6,'0')))n++;
  return String(n).padStart(6,'0');
}
module.exports={decode,otp,invalid};
