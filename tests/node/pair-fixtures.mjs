// Shared helpers for pair tests. Not a test file.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {removeTree} from './fixtures/remove-tree.mjs';

export const PAIR_ID='pair-0123456789ab';
export const SHA=letter=>'sha256:'+letter.repeat(64);
export const AT='2026-12-29T00:00:00.000Z';
export async function pairHome(t){
 const userHome=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'arc-pair-')));
 t.after(()=>removeTree(userHome));
 return userHome;
}
export const member=(role,over={})=>({role,part:role==='arc_implementer'?'fixer':'judge',route:'bridge',platform:'codex',start:'now',
 dispatchId:role==='arc_implementer'?'impl-1':'test-1',agentId:null,prepare:null,tokenHash:null,attached:null,absences:0,endedAt:null,gateSnapshot:null,...over});
export const CHECK=id=>({id,descriptor:{executable:'/usr/bin/true',args:[id],cwd:'/repo',env:{},outputs:[]}});
export function pairRecord(over={}){
 return {version:1,pairId:PAIR_ID,requestId:'open-1',requestFingerprint:SHA('a'),kind:'task-fix',workflowId:'wf-1',taskId:'T1',recordMode:'cooperative',
  host:{platform:'claude',executionEnvironment:'claude-cli'},cwd:'/repo',target:{realpath:'/repo',gitCommonDir:'/repo/.git',head:'a'.repeat(40)},routingRevision:'rev-1',
  delegatedBy:{actorId:'operator',messageRef:'user:approve'},criteria:[{id:'C1',text:'works',deferToFinal:false}],checks:[CHECK('K1'),CHECK('K2')],findings:[],
  allowedPaths:['src/'],references:[],questionScope:null,limits:{maxFixRounds:3,maxRequests:3,maxReads:null},
  members:[member('arc_implementer'),member('arc_tester',{start:'on-demand',dispatchId:null})],
  state:'open',pauseReason:null,endReason:null,pausePending:null,
  turn:{seq:1,actor:'arc_implementer',next:'work',attempt:0,retries:0,segment:0,status:'active',step:'wait',contentBefore:{fingerprint:null,outside:{}},startedAt:AT,deadlineAt:null},
  rounds:[],requests:[],staging:null,deferredFindings:[],relay:{generation:0,restarts:0},attention:null,previousPairId:null,watchTokenHash:SHA('b'),createdAt:AT,updatedAt:AT,...over};
}
