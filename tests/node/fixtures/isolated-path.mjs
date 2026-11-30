import fs from 'node:fs';
import path from 'node:path';

export function isolatedPath(bin){
 const node=path.join(bin,'node');
 if(!fs.existsSync(node)){
  const executable=process.execPath.replaceAll("'","'\\''");
  fs.writeFileSync(node,`#!/bin/sh\nexec '${executable}' "$@"\n`,{mode:0o755});
 }
 return [bin,'/usr/bin','/bin','/usr/sbin','/sbin'].join(path.delimiter);
}
