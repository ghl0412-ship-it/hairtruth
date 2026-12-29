'use strict';
const fs=require('node:fs'),path=require('node:path');
const {randomBytes}=require('node:crypto');
const home=path.resolve(__dirname,'../..','.hairtruth-stage');
const root=path.resolve(__dirname,'..');
function outside(dir){
  const real=fs.realpathSync(dir);
  const relative=path.relative(root,real);
  if(!(relative.startsWith('..'+path.sep)||path.isAbsolute(relative)))throw Error('검증 자료는 저장소 밖에 두세요.');
  return real;
}
function layout(dir){
  const base=outside(dir);
  const data=path.join(base,'data'),keys=path.join(base,'secrets'),copies=path.join(base,'copies');
  for(const sub of [data,keys,copies]){
    if(outside(sub)!==sub)throw Error('연결된 폴더는 사용할 수 없습니다.');
  }
  return {data,keys,copies};
}
function init(dir){
  fs.mkdirSync(dir,{mode:0o700});
  outside(dir);
  for(const name of ['data','secrets','copies'])fs.mkdirSync(path.join(dir,name),{mode:0o700});
  const {keys}=layout(dir);
  for(const name of ['receipt.key','backup.key'])fs.writeFileSync(path.join(keys,name),randomBytes(32),{mode:0o600,flag:'wx'});
}
module.exports={home,init,layout};
