import {parseToml} from '../models/config.mjs';
import {resolveLimits} from '../limits.mjs';
function validate(data) {
 const legacy=data?.version===1||data?.version===1n;
 const current=data?.version===2||data?.version===2n;
 const keys=legacy?['version','max_concurrent_subagents','max_total_subagents']:['version','max_concurrent_subagents'];
 if((!legacy&&!current)||Object.keys(data).length!==keys.length||keys.some(key=>!Object.hasOwn(data,key)))throw new Error('Invalid limits schema or version');
 for(const key of keys.slice(1)) {
  const raw=data[key];
  if((typeof raw!=='bigint'&&typeof raw!=='number')||!Number.isSafeInteger(Number(raw))||raw<1)throw new Error(`Invalid ${key}`);
 }
 return resolveLimits({existing:{max_concurrent_subagents:Number(data.max_concurrent_subagents)}});
}
export function parseLimits(bytes) {
 if(!Buffer.isBuffer(bytes))throw new Error('Limits must be bytes');
 return validate(parseToml(new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes)));
}
export function serializeLimits(limits) {
 const value=validate(limits);
 return Buffer.from(`version = 2\nmax_concurrent_subagents = ${value.max_concurrent_subagents}\n`);
}
