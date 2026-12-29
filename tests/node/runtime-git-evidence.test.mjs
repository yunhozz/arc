import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync,spawnSync} from 'node:child_process';
import {hostPath} from './fixtures/host-path.mjs';
import {removeTree} from './fixtures/remove-tree.mjs';
const api=await import('../../lib/runtime/git-evidence.mjs').catch(()=>({}));
const query=await import('../../lib/runtime/git-query.mjs').catch(()=>({}));
const policy=JSON.parse(fs.readFileSync(new URL('../../lib/policy/role-policy.json',import.meta.url))).git;
const sha=c=>c.repeat(40);
const hash=s=>'sha256:'+crypto.createHash('sha256').update(s).digest('hex');
const treeBytes=Buffer.concat([Buffer.from('100644 plan.md\0'),Buffer.from(sha('1'),'hex'),Buffer.from('100644 spec.md\0'),Buffer.from(sha('2'),'hex')]);
const indexTree=crypto.createHash('sha1').update(Buffer.concat([Buffer.from(`tree ${treeBytes.length}\0`),treeBytes])).digest('hex');
const gitForm=posix=>hostPath(posix).replaceAll('\\','/');
const target={realpath:hostPath('/workspace'),gitCommonDir:hostPath('/repo/.git'),branch:'work',head:sha('a')};
const documents=['spec','plan'].map(kind=>({kind,path:path.join(hostPath('/workspace'),`${kind}.md`),gitPath:`${kind}.md`,contentHash:hash(kind),commit:sha('b'),approvalRef:kind}));
test('progress record shape accepts only ticks and added lines',()=>{
 assert.equal(typeof api.progressRecordsOnly,'function');
 const B=s=>Buffer.from(s);
 for(const [id,approved,current,expected] of [
  ['P1',B('a\n- [ ] T1\n'),B('a\n- [ ] T1\n'),true],
  ['P2',B('- [ ] T1\n  * [ ] sub\n+ [ ] x\n'),B('- [x] T1\n  * [X] sub\n+ [x] x\n'),true],
  ['P3',B('a\nb\n'),B('a\nnew\nb\n| T1 | 수용 |\n'),true],
  ['P4',B('- [x] T1\n'),B('- [ ] T1\n'),false],
  ['P5 edit',B('a\nb\n'),B('a\nB\n'),false],
  ['P5 deletion',B('a\nb\n'),B('a\n'),false],
  ['P5 reorder',B('a\nb\n'),B('b\na\n'),false],
  ['P5 table edit',B('| T1 | 대기 | — |\n'),B('| T1 | 수용 | — |\n'),false],
  ['P5 tick and edit',B('- [ ] T1\n'),B('- [x] T1 done\n'),false],
  ['P6 insert CRLF',B('a\r\nb\r\n'),B('a\r\nb\r\nc\r\n'),true],
  ['P6 tick CRLF',B('- [ ] T1\r\n'),B('- [x] T1\r\n'),true],
  ['P6 convert CRLF',B('a\r\n'),B('a\n'),false],
  ['P7 invalid current',B('a\n'),Buffer.from([0x61,0x0a,0xff]),false],
  ['P7 invalid approval',Buffer.from([0xff]),B('a\n'),false],
 ])assert.equal(api.progressRecordsOnly(approved,current),expected,id);
});
test('progress record shape rejects restored retired lines',async t=>{
 const B=s=>Buffer.from(s);
 const structural='a\n\n---\n```\n|---|\n';
 for(const [id,approved,current,retired,expected] of [
  ['R1','a\nc\n','a\nb\nc\n',['a\nb\nc\n'],false],
  ['R2','- [ ] T1\n','- [ ] T1\n- [x] T3\n',['- [ ] T1\n- [ ] T3\n'],false],
  ['R2b','a\nc\n','a\n  b\nc\n',['a\nb\nc\n'],false],
  ['R3','a\n','a\nx\n',['a\n','a\nx\n'],false],
  ['R4','- [ ] T1\n','- [x] T1\n',['- [ ] T1\n- [ ] T3\n'],true],
  ['R5','- [ ] T1\n','- [ ] T1\nnote\n',['- [ ] T1\n- [ ] T3\n'],true],
  ['R6','a\n',structural,[structural],true],
  ['R7','step\nx\n','step\nx\nstep\n',['step\nx\nstep\n'],true],
  ['R8','a\nc\n','a\nb\nc\n',[],true],
  ['R9','a\n','a\nb\n',[B([0xff])],false],
 ])await t.test(id,()=>{
  assert.equal(api.progressRecordsOnly(B(approved),B(current),{retired:retired.map(B)}),expected);
  if(id==='R8')assert.equal(api.progressRecordsOnly(B(approved),B(current)),expected);
 });
});
// The injected transport receives an argument array, never shell text. Unexpected
// commands fail so no missing/failed observation can silently become evidence.
function runner(overrides={}){
 const calls=[];
 const gitRunner=async ({args,cwd,env})=>{
  calls.push({args,cwd,env});assert.equal(cwd,target.realpath);assert.ok(Array.isArray(args));
  const key=JSON.stringify(args);
  const values={
   '["rev-parse","--show-toplevel"]':gitForm('/workspace')+'\n',
   '["rev-parse","--path-format=absolute","--git-common-dir"]':gitForm('/repo/.git')+'\n',
   '["rev-parse","HEAD"]':sha('a')+'\n',
   '["symbolic-ref","--quiet","--short","HEAD"]':'work\n',
   '["ls-files","--stage","-z"]':`100644 ${sha('1')} 0\tplan.md\0`+`100644 ${sha('2')} 0\tspec.md\0`,
   '["diff","--cached","--no-renames","--name-only","-z","--"]':'spec.md\0plan.md\0',
   '["diff","--cached","--binary","--no-ext-diff","--no-textconv","--"]':'observed staged diff',
   '["diff","--no-renames","--name-only","-z","--no-ext-diff","--no-textconv","--"]':'',
   '["ls-files","--others","--exclude-standard","-z"]':'',
   [`["merge-base","--is-ancestor","${sha('b')}","${sha('a')}"]`]:'',
   [`["ls-tree","-r","-z","${sha('b')}","--","spec.md","plan.md"]`]:`100644 blob ${sha('2')}\tspec.md\0`+`100644 blob ${sha('1')}\tplan.md\0`,
   [`["show","--no-patch","--format=%P%n%T","${sha('b')}"]`]:sha('d')+'\n'+sha('e')+'\n',
   [`["diff-tree","--no-commit-id","--name-only","-r","-z","${sha('b')}","--"]`]:'spec.md\0plan.md\0',
   [`["show","${sha('b')}:spec.md"]`]:'spec',
   [`["show","${sha('b')}:plan.md"]`]:'plan',
  };
  assert.ok(Object.hasOwn(values,key)||Object.hasOwn(overrides,key),'unexpected Git query '+key);
  const value=Object.hasOwn(overrides,key)?overrides[key]:values[key];
  return value instanceof Error?{status:1,stdout:'',stderr:value.message}:{status:0,stdout:value,stderr:''};
 };
 return {gitRunner,calls};
}
test('reads actual target, index, document blobs and commit parent/tree using fixed queries',async()=>{
 assert.equal(typeof api.readGitEvidence,'function');const r=runner();
 const result=await api.readGitEvidence({target,documents,gitRunner:r.gitRunner});
 assert.deepEqual(result.target,target);assert.equal(result.indexTree,indexTree);
 assert.deepEqual(result.stagedPaths,['spec.md','plan.md']);assert.equal(result.stagedFingerprint,hash('observed staged diff'));
 assert.equal(result.docsCommit.commit,sha('b'));assert.equal(result.docsCommit.parent,sha('d'));assert.equal(result.docsCommit.tree,sha('e'));
 assert.deepEqual(result.docsCommit.paths,['spec.md','plan.md']);assert.deepEqual(result.docsCommit.documents,documents);
 assert.ok(r.calls.length>0);assert.ok(r.calls.every(c=>!c.env||!Object.keys(c.env).some(k=>k.startsWith('GIT_'))));
});
test('approved document input accepts design kind',async()=>{
 const approved=[{...documents[0],kind:'design'},documents[1]];
 const {gitRunner}=runner();
 const result=await api.readGitEvidence({target,documents:approved,gitRunner});
 assert.deepEqual(result.docsCommit.documents,approved);
 const invalid=runner();
 await assert.rejects(api.readGitEvidence({target,documents:[{...approved[0],kind:'code'},approved[1]],gitRunner:invalid.gitRunner}),/Invalid approved document/);
 assert.equal(invalid.calls.length,0);
});
test('T-5: document commit contains exactly the spec and both approved plans',async()=>{
 const approved=[...documents,{...documents[1],path:path.join(target.realpath,'plan-b.md'),gitPath:'plan-b.md',contentHash:hash('plan-b')}];
 const paths=approved.map(doc=>doc.gitPath),objects=[sha('2'),sha('1'),sha('3')];
 const key=(...args)=>JSON.stringify(args);
 const diff=key('diff-tree','--no-commit-id','--name-only','-r','-z',sha('b'),'--');
 const overrides={
  [key('ls-files','--stage','-z')]:paths.map((file,i)=>`100644 ${objects[i]} 0\t${file}\0`).join(''),
  [key('ls-tree','-r','-z',sha('b'),'--',...paths)]:paths.map((file,i)=>`100644 blob ${objects[i]}\t${file}\0`).join(''),
  [key('show',`${sha('b')}:plan-b.md`)]:'plan-b',
  [diff]:paths.join('\0')+'\0',
 };
 const read=responses=>api.readGitEvidence({target,documents:approved,gitRunner:runner(responses).gitRunner});
 const {docsCommit}=await read(overrides);
 assert.deepEqual(docsCommit.paths,paths);
 assert.deepEqual(docsCommit.documents,approved);
 await assert.rejects(read({...overrides,[diff]:overrides[diff]+'code.mjs\0'}),/Document commit must contain the exact approved document set/);
});
test('T-5: duplicate plan paths and duplicate spec kinds are rejected before Git reads',async()=>{
 const [spec,plan]=documents;
 for(const approved of [
  [spec,plan,{...plan}],
  [spec,plan,{...spec,path:path.join(target.realpath,'spec-b.md'),gitPath:'spec-b.md'}],
 ]){
  const {gitRunner,calls}=runner();
  await assert.rejects(api.readGitEvidence({target,documents:approved,gitRunner}),/Duplicate document/);
  assert.equal(calls.length,0);
 }
});
for(const [name,overrides] of [
 ['missing document',{[`["show","${sha('b')}:spec.md"]`]:new Error('missing blob')}],
 ['changed approved document',{[`["show","${sha('b')}:plan.md"]`]:'tampered'}],
 ['different worktree',{'["rev-parse","--show-toplevel"]':'/other\n'}],
 ['different repository',{'["rev-parse","--path-format=absolute","--git-common-dir"]':'/other/.git\n'}],
 ['HEAD drift',{'["rev-parse","HEAD"]':sha('f')+'\n'}],
 ['branch drift',{'["symbolic-ref","--quiet","--short","HEAD"]':'other\n'}],
 ['unmerged index',{'["ls-files","--stage","-z"]':`100644 ${sha('1')} 2\tplan.md\0`}],
 ['symlink document',{[`["ls-tree","-r","-z","${sha('b')}","--","spec.md","plan.md"]`]:`120000 blob ${sha('2')}\tspec.md\0`+`100644 blob ${sha('1')}\tplan.md\0`}],
 ['unreachable docs commit',{[`["merge-base","--is-ancestor","${sha('b')}","${sha('a')}"]`]:new Error('not ancestor')}],
 ['unreadable index',{'["ls-files","--stage","-z"]':new Error('index unavailable')}],
 ['mixed docs commit',{[`["diff-tree","--no-commit-id","--name-only","-r","-z","${sha('b')}","--"]`]:'spec.md\0plan.md\0code.mjs\0'}],
 ['incomplete docs commit',{[`["diff-tree","--no-commit-id","--name-only","-r","-z","${sha('b')}","--"]`]:'spec.md\0'}],
])test(`rejects ${name} without manufacturing Git evidence`,async()=>{
 assert.equal(typeof api.readGitEvidence,'function');await assert.rejects(()=>api.readGitEvidence({target,documents,gitRunner:runner(overrides).gitRunner}));
});
test('rejects document object traversal, mixed commits and Git environment overrides before transport',async()=>{
 assert.equal(typeof api.readGitEvidence,'function');
 for(const input of [
  {documents:[{...documents[0],gitPath:'../secret'},documents[1]]},
  {documents:[documents[0],{...documents[1],commit:sha('f')}]},
  {env:{GIT_INDEX_FILE:'/other/index'}},{env:{GIT_DIR:'/other'}},{env:{GIT_CONFIG_COUNT:'1'}},
 ]){let calls=0;await assert.rejects(()=>api.readGitEvidence({target,documents,...input,gitRunner:async()=>{calls++;throw Error('must not run');}}));assert.equal(calls,0);}
});
for(const [command,allowed] of [
 ['git status --short',true],['git diff --cached --name-only',true],['git log -5 --oneline',true],['git branch --list',true],
 ['git commit -m x',false],['git status && git add .',false],['git $(echo status)',false],['git diff --output=file',false],
 ['git -c alias.x=push x',false],['git --git-dir=/other status',false],['git --work-tree=/other status',false],['git -C /other status',false],
 ['GIT_INDEX_FILE=/other git status',false],['git diff --no-index /outside /other',false],['git status -- ../outside',false],['git show /outside',false],['git diff --ext-diff',false],['git status > output',false],['git status\ngit push',false],
])test(`shared query classifier ${allowed?'allows':'rejects'} ${command}`,()=>{
 assert.equal(typeof query.classifyGitCommand,'function');assert.equal(query.classifyGitCommand(command,policy).allowed,allowed);
});

// Exercise the real default child-process transport with a harmless executable
// probe. This writes only test-owned temporary files and never invokes Git.
test('default transport fixes GIT_NO_REPLACE_OBJECTS even after an inherited override',{skip:process.platform==='win32'},async t=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'arc-git-env-'));t.after(()=>removeTree(temp));
 const root=fs.realpathSync(temp);const record=path.join(root,'environment.jsonl');
 const answers={
  '["rev-parse","--show-toplevel"]':root+'\n',
  '["rev-parse","--path-format=absolute","--git-common-dir"]':root+'/.git\n',
  '["rev-parse","HEAD"]':sha('a')+'\n',
  '["symbolic-ref","--quiet","--short","HEAD"]':'work\n',
  '["ls-files","--stage","-z"]':'',
  '["diff","--cached","--no-renames","--name-only","-z","--"]':'',
  '["diff","--cached","--binary","--no-ext-diff","--no-textconv","--"]':'',
  '["diff","--no-renames","--name-only","-z","--no-ext-diff","--no-textconv","--"]':'',
  '["ls-files","--others","--exclude-standard","-z"]':'',
 };
 const source=`#!/usr/bin/env node
const fs=require('node:fs');
fs.appendFileSync(${JSON.stringify(record)},JSON.stringify(process.env.GIT_NO_REPLACE_OBJECTS??null)+'\\n');
const args=process.argv.slice(8);
const answers=${JSON.stringify(answers)};
const key=JSON.stringify(args);
if(!Object.hasOwn(answers,key))process.exit(9);
process.stdout.write(answers[key]);
`;
 fs.writeFileSync(path.join(root,'git'),source,{mode:0o755});
 const originalPath=process.env.PATH;const originalReplace=process.env.GIT_NO_REPLACE_OBJECTS;
 let observed,error;
 try{
  process.env.PATH=root+path.delimiter+originalPath;process.env.GIT_NO_REPLACE_OBJECTS='0';
  try{observed=await api.readGitEvidence({target:{...target,realpath:root,gitCommonDir:root+'/.git'}});}catch(e){error=e;}
 }finally{
  if(originalPath===undefined)delete process.env.PATH;else process.env.PATH=originalPath;
  if(originalReplace===undefined)delete process.env.GIT_NO_REPLACE_OBJECTS;else process.env.GIT_NO_REPLACE_OBJECTS=originalReplace;
 }
 const values=fs.readFileSync(record,'utf8').trim().split('\n').map(line=>JSON.parse(line));
 assert.ok(values.length>0);assert.equal(values[0],'1','canonical Git object reads must disable replace refs');
 assert.ok(values.every(value=>value==='1'));if(error)throw error;assert.equal(observed.target.head,target.head);
});

const approvedPlan='- [ ] T2\n';
const planDocument={kind:'plan',path:'docs/plan.md',approvedSha256:hash(approvedPlan)};
const realGit={skip:process.platform==='win32'};
function planRepo(t){
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'arc-plan-evidence-'));
 t.after(()=>removeTree(temp));
 const worktree=fs.realpathSync(temp);
 const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.toUpperCase().startsWith('GIT_')));
 Object.assign(env,{GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'});
 const git=(...args)=>execFileSync('git',args,{cwd:worktree,env,encoding:'utf8'});
 git('init','-q');
 git('config','user.name','ARC Test');
 git('config','user.email','arc@example.test');
 git('commit','-qm','initial','--allow-empty');
 fs.mkdirSync(path.join(worktree,'docs'));
 const file=path.join(worktree,planDocument.path);
 const write=bytes=>fs.writeFileSync(file,bytes);
 const commit=bytes=>{
  write(bytes);
  git('add','--',planDocument.path);
  git('commit','-qm','update plan');
 };
 const observe=async (document=planDocument)=>{
  assert.equal(typeof api.readPlanDocumentEvidence,'function');
  return api.readPlanDocumentEvidence({worktree,documents:[document]});
 };
 return {worktree,file,git,write,commit,observe};
}

// Git prints C:/dir on Windows; the product compares the native form.
const nativeGitPath=value=>process.platform==='win32'?path.win32.normalize(value).replace(/^[a-z]:/,drive=>drive.toUpperCase()):value;
test('staged rename paths match the verified commit result',async t=>{
 const tempRoot=await fs.promises.mkdtemp(path.join(os.tmpdir(),'arc-git-rename-'));
 t.after(()=>removeTree(tempRoot));
 const root=await fs.promises.realpath(tempRoot);
 const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.toUpperCase().startsWith('GIT_')&&key!=='ARC_BRIDGE_CHILD'));
 Object.assign(env,{GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',GIT_AUTHOR_NAME:'ARC fixture',GIT_AUTHOR_EMAIL:'fixture@example.invalid',GIT_COMMITTER_NAME:'ARC fixture',GIT_COMMITTER_EMAIL:'fixture@example.invalid'});
 const gitRunner=({args,cwd})=>spawnSync('git',args,{cwd,env,encoding:'utf8'});
 const git=(...args)=>{
  const result=gitRunner({args,cwd:root});
  assert.equal(result.status,0,result.error?.message??result.stderr);
  return result.stdout.trim();
 };
 git('init','--initial-branch=fixture');
 git('config','core.hooksPath',path.join(root,'no-hooks'));
 git('config','commit.gpgsign','false');
 git('config','diff.renames','true');
 await fs.promises.writeFile(path.join(root,'old.mjs'),'export const value=1;\n');
 git('add','--','old.mjs');
 git('commit','-m','base');
 const target={realpath:root,gitCommonDir:nativeGitPath(git('rev-parse','--path-format=absolute','--git-common-dir')),head:git('rev-parse','HEAD'),branch:'fixture'};

 git('mv','--','old.mjs','new.mjs');
 const staged=await api.readGitEvidence({target,gitRunner});
 assert.deepEqual([...staged.stagedPaths].sort(),['new.mjs','old.mjs']);
 const expected={parent:target.head,tree:staged.indexTree,paths:staged.stagedPaths};

 git('commit','-m','rename');
 const commit=git('rev-parse','HEAD');
 const committed=await api.readCooperativeCommitGitEvidence({target:{...target,head:commit},commit,gitRunner});
 const result={...committed.commit,target:committed.target,remainingPaths:[...committed.stagedPaths,...committed.workingPaths,...committed.untrackedPaths]};
 assert.equal(api.validateGitCommitResult({target,expected,result,scope:[root]}),null);
});

test('plan evidence: not committed',realGit,async t=>{
 const repo=planRepo(t);
 repo.write(approvedPlan);
 assert.equal((await repo.observe()).documents[0].status,'not_committed');
});
test('plan evidence: staged',realGit,async t=>{
 const repo=planRepo(t);
 repo.commit(approvedPlan);
 repo.write('- [x] T2\n');
 repo.git('add','--',planDocument.path);
 assert.equal((await repo.observe()).documents[0].status,'staged');
});
test('plan evidence: ok when HEAD equals approved and tree clean',realGit,async t=>{
 const repo=planRepo(t);
 repo.commit(approvedPlan);
 assert.deepEqual(await repo.observe(),{
  head:repo.git('rev-parse','HEAD').trim(),
  documents:[{path:planDocument.path,kind:'plan',status:'ok'}],
 });
});
test('plan evidence: progress-only commits after approval',realGit,async t=>{
 const repo=planRepo(t);
 repo.commit(approvedPlan);
 repo.commit('- [x] T2\n');
 repo.commit('- [x] T2\nT2 accepted\n');
 assert.equal((await repo.observe()).documents[0].status,'ok');
});
test('plan evidence: non-progress change',realGit,async t=>{
 const repo=planRepo(t);
 repo.commit(approvedPlan);
 repo.commit('- [ ] T3\n');
 assert.equal((await repo.observe()).documents[0].status,'not_progress_only');
});
test('plan evidence: approved hash absent',realGit,async t=>{
 const repo=planRepo(t);
 repo.commit('- [x] T2\n');
 assert.equal((await repo.observe()).documents[0].status,'approved_not_found');
});
test('plan evidence: pending revision',realGit,async t=>{
 const repo=planRepo(t);
 repo.commit(approvedPlan);
 const pending='Revised plan\n';
 const document={...planDocument,pendingSha256:hash(pending)};
 repo.write(pending);
 assert.equal((await repo.observe(document)).documents[0].status,'pending');
 repo.write('Other revision\n');
 assert.equal((await repo.observe(document)).documents[0].status,'working_tree_changed');
});
test('plan evidence observes design documents like plans',realGit,async t=>{
 const repo=planRepo(t);
 const design={...planDocument,kind:'design'};
 repo.write(approvedPlan);
 assert.deepEqual((await repo.observe(design)).documents,[{path:design.path,kind:'design',status:'not_committed'}]);
 repo.commit(approvedPlan);
 const head=repo.git('rev-parse','HEAD').trim();
 assert.deepEqual(await repo.observe(design),{head,documents:[{path:design.path,kind:'design',status:'ok'}]});
 const pending='Revised design\n';
 repo.write(pending);
 assert.deepEqual((await repo.observe({...design,pendingSha256:hash(pending)})).documents,[{path:design.path,kind:'design',status:'pending'}]);
 const invalid=await repo.observe({...design,kind:'code'});
 assert.deepEqual(invalid.documents,[{path:design.path,kind:'code',status:'git_failed'}]);
});
test('working tree with CRLF-only change is working_tree_changed',realGit,async t=>{
 const repo=planRepo(t);
 repo.commit(approvedPlan);
 repo.write('- [ ] T2\r\n');
 assert.equal((await repo.observe()).documents[0].status,'working_tree_changed');
});
test('symlink document is not_committed',realGit,async t=>{
 const repo=planRepo(t);
 fs.writeFileSync(path.join(repo.worktree,'approved.md'),approvedPlan);
 fs.symlinkSync('../approved.md',repo.file);
 repo.git('add','--',planDocument.path);
 repo.git('commit','-qm','link plan');
 assert.equal((await repo.observe()).documents[0].status,'not_committed');
});
test('directory at working-tree path is working_tree_changed',realGit,async t=>{
 const repo=planRepo(t);
 repo.commit(approvedPlan);
 fs.unlinkSync(repo.file);
 fs.mkdirSync(repo.file);
 assert.equal((await repo.observe()).documents[0].status,'working_tree_changed');
});

const revisionV1='# plan\n- [ ] T1\n- [ ] T2\n';
const revisionV2='# plan\n- [ ] T1\n- [ ] T2 revised\n- [ ] T3 new\n';
const revisionProgress=revisionV2.replace('[ ] T1','[x] T1');
const observedTarget=repo=>({
 realpath:repo.worktree,
 gitCommonDir:path.join(repo.worktree,'.git'),
 head:repo.git('rev-parse','HEAD').trim(),
 branch:repo.git('symbolic-ref','--short','HEAD').trim(),
});
function writeRevisionCopy(gitCommonDir,bytes,name='plan.md.v2.md'){
 const copyPath=path.join(gitCommonDir,'arc','handoff','s','plan-revisions',name);
 fs.mkdirSync(path.dirname(copyPath),{recursive:true});
 fs.writeFileSync(copyPath,bytes);
 return copyPath;
}

test('revision copy path and name rules',()=>{
 assert.equal(api.validRevisionName('plan.md.v2.md'),true);
 assert.equal(api.validRevisionName('a'.repeat(250)+'.md'),true);
 for(const name of ['../x.md','a..b.md','.x.md','x.txt','a/b.md','a'.repeat(251)+'.md']){
  assert.equal(api.validRevisionName(name),false,name);
 }
 assert.equal(api.validRevisionSlug('2026-12-03-x'),true);
 for(const slug of ['a/b','..'])assert.equal(api.validRevisionSlug(slug),false,slug);
});

test('approved copy reads only exact regular files inside plan-revisions',realGit,async t=>{
 const repo=planRepo(t);
 const {gitCommonDir}=observedTarget(repo);
 const bytes=Buffer.from(revisionV2);
 const copyPath=writeRevisionCopy(gitCommonDir,bytes);
 const read=(file=copyPath,contentHash=hash(bytes))=>api.readApprovedCopy({gitCommonDir,copyPath:file,contentHash});
 assert.deepEqual(await read(),{ok:true,bytes});
 assert.deepEqual(await read(copyPath,hash(revisionV1)),{ok:false});
 fs.unlinkSync(copyPath);
 assert.deepEqual(await read(),{ok:false});

 const directory=path.dirname(copyPath);
 const shortPath=path.join(path.dirname(directory),'x.md');
 const outsidePath=path.join(repo.worktree,'outside','arc','handoff','s','plan-revisions',path.basename(copyPath));
 fs.writeFileSync(shortPath,bytes);
 fs.mkdirSync(path.dirname(outsidePath),{recursive:true});
 fs.writeFileSync(outsidePath,bytes);
 assert.deepEqual(await read(shortPath),{ok:false});
 assert.deepEqual(await read(outsidePath),{ok:false});
 assert.deepEqual(await read(gitCommonDir+'/../'+path.relative(repo.worktree,outsidePath)),{ok:false});
 assert.deepEqual(await read(directory+'/./'+path.basename(copyPath)),{ok:false});
 fs.symlinkSync(shortPath,copyPath);
 assert.deepEqual(await read(),{ok:false});
 fs.unlinkSync(copyPath);
 fs.rmdirSync(directory);
 fs.symlinkSync(path.dirname(outsidePath),directory);
 assert.deepEqual(await read(),{ok:false});
 fs.unlinkSync(directory);
 const invalid=Buffer.from([0xff]);
 writeRevisionCopy(gitCommonDir,invalid);
 assert.deepEqual(await read(copyPath,hash(invalid)),{ok:false});
});

test('assignment evidence observes revised documents regardless of current hash',realGit,async t=>{
 const repo=planRepo(t);
 const specPath=path.join(repo.worktree,'spec.md');
 fs.writeFileSync(specPath,'spec');
 repo.git('add','--','spec.md');
 repo.commit(revisionV1);
 const docsTarget=observedTarget(repo);
 const docs=[
  {kind:'plan',path:repo.file,gitPath:planDocument.path,contentHash:hash(revisionV1),commit:docsTarget.head,approvalRef:'plan'},
  {kind:'spec',path:specPath,gitPath:'spec.md',contentHash:hash('spec'),commit:docsTarget.head,approvalRef:'spec'},
 ];
 const copyPath=writeRevisionCopy(docsTarget.gitCommonDir,revisionV2);
 const revisions=[{gitPath:planDocument.path,contentHash:hash(revisionV2),copyPath}];
 const observe=()=>api.readAssignmentGitEvidence({target:observedTarget(repo),documents:docs,revisions});
 repo.write(revisionV2);
 const [plan,spec]=(await observe()).documents;
 assert.equal(plan.currentHash,hash(revisionV2));
 assert.equal(plan.headHash,hash(revisionV1));
 assert.deepEqual(plan.touchingCommits,[]);
 assert.equal(plan.copyValid,true);
 assert.equal(plan.progressOnly,true);
 assert.equal(Object.hasOwn(spec,'copyValid'),false);

 repo.commit(revisionProgress);
 const committed=(await observe()).documents[0];
 assert.deepEqual(committed.touchingCommits,[observedTarget(repo).head]);
 assert.equal(committed.headHash,committed.currentHash);
 assert.equal(committed.progressOnly,true);

 repo.write(revisionV1);
 const original=(await observe()).documents[0];
 assert.equal(original.currentHash,hash(revisionV1));
 assert.equal(original.headHash,hash(revisionProgress));
 assert.equal(original.copyValid,true);
 assert.equal(original.progressOnly,false);

 fs.writeFileSync(copyPath,revisionV1);
 repo.write(revisionProgress);
 const tampered=(await observe()).documents[0];
 assert.equal(tampered.copyValid,false);
 assert.equal(tampered.progressOnly,false);
});

test('assignment evidence rejects restoring a line removed by the revision',realGit,async t=>{
 const repo=planRepo(t);
 repo.commit(revisionV1);
 const target=observedTarget(repo),gitPath=planDocument.path;
 const documents=[{kind:'plan',path:repo.file,gitPath,contentHash:hash(revisionV1),commit:target.head,approvalRef:'plan'}];
 const copyPath=writeRevisionCopy(target.gitCommonDir,revisionV2);
 const earlierPath=path.join(path.dirname(copyPath),'plan.md.v1x.md');
 for(const [id,retiredCopies] of [
  ['G-R1',[]],
  ['G-R2',[{copyPath:earlierPath,contentHash:hash('x')}]],
 ])await t.test(id,async()=>{
  const revisions=[{gitPath,contentHash:hash(revisionV2),copyPath,retiredCopies}];
  const observe=async bytes=>{
   repo.write(bytes);
   return (await api.readAssignmentGitEvidence({target,documents,revisions})).documents[0];
  };
  const restored=await observe(revisionProgress+'- [x] T2\n');
  assert.equal(restored.copyValid,true);
  assert.equal((await observe(revisionProgress+'note\n')).progressOnly,true);
  assert.equal(restored.progressOnly,false);
 });
});

test('G-R3: assignment evidence rejects restoring a line from a valid earlier revision copy',realGit,async t=>{
 const repo=planRepo(t);
 repo.commit(revisionV1);
 const target=observedTarget(repo),gitPath=planDocument.path;
 const documents=[{kind:'plan',path:repo.file,gitPath,contentHash:hash(revisionV1),commit:target.head,approvalRef:'plan'}];
 const copyPath=writeRevisionCopy(target.gitCommonDir,revisionV2);
 const retiredLine='- [ ] Intermediate task\n';
 const earlierRevision=revisionV1+retiredLine;
 const earlierPath=writeRevisionCopy(target.gitCommonDir,earlierRevision,'plan.md.v1x.md');
 const retiredCopies=[{copyPath:earlierPath,contentHash:hash(earlierRevision)}];
 const revision={gitPath,contentHash:hash(revisionV2),copyPath};
 const observe=async approved=> (await api.readAssignmentGitEvidence({target,documents,revisions:[approved]})).documents[0];

 repo.write(revisionProgress+retiredLine);
 assert.equal((await observe(revision)).progressOnly,true);
 const restored=await observe({...revision,retiredCopies});
 assert.equal(restored.copyValid,true);
 assert.equal(restored.progressOnly,false);
 repo.write(revisionProgress+'note\n');
 assert.equal((await observe({...revision,retiredCopies})).progressOnly,true);
});

test('assignment evidence without revisions keeps the previous shape',realGit,async t=>{
 const repo=planRepo(t);
 repo.commit(revisionV1);
 const target=observedTarget(repo);
 const documents=[{kind:'plan',path:repo.file,gitPath:planDocument.path,contentHash:hash(revisionV1),commit:target.head,approvalRef:'plan'}];
 const legacy=await api.readGitEvidence({target,documents});
 const expected={...legacy,documents:[{...legacy.documents[0],currentHash:hash(revisionV1)}]};
 assert.deepEqual(await api.readAssignmentGitEvidence({target,documents}),expected);
 assert.deepEqual(await api.readAssignmentGitEvidence({target,documents,revisions:[]}),expected);
});

test('commit evidence reports staged and committed approved documents',realGit,async t=>{
 const repo=planRepo(t);
 repo.commit(revisionV1);
 const target=observedTarget(repo);
 const gitPath=planDocument.path;
 const copyPath=writeRevisionCopy(target.gitCommonDir,revisionV2);
 const documents=[{gitPath,commit:target.head,approvedHash:hash(revisionV2),copyPath,originalHash:hash(revisionV1)}];
 repo.write(revisionProgress);
 repo.git('add','--',gitPath);
 const legacy=await api.readGitEvidence({target});
 assert.deepEqual(await api.readCooperativeCommitGitEvidence({target}),legacy);
 assert.deepEqual(await api.readCooperativeCommitGitEvidence({target,documents:[]}),legacy);
 const {indexDocuments}=await api.readCooperativeCommitGitEvidence({target,documents});
 assert.deepEqual(indexDocuments,[{
  gitPath,regular:true,stagedHash:hash(revisionProgress),headHash:hash(revisionV1),copyValid:true,progressOnly:true,
 }]);
 const original=[{...documents[0],approvedHash:hash(revisionV1),copyPath:null}];
 const fromCommit=await api.readCooperativeCommitGitEvidence({target,documents:original});
 assert.deepEqual(fromCommit.indexDocuments,[{...indexDocuments[0],progressOnly:false}]);
 await assert.rejects(api.readCooperativeCommitGitEvidence({
  target,documents:[{...original[0],approvedHash:hash(revisionV2)}],
 }),{message:'Approved document hash mismatch'});

 repo.git('commit','-qm','accept revision');
 const advanced=observedTarget(repo);
 const commit=advanced.head;
 fs.unlinkSync(copyPath);
 const committed=await api.readCooperativeCommitGitEvidence({target:advanced,commit,documents});
 assert.deepEqual(committed.committedDocuments,[{gitPath,contentHash:hash(revisionProgress)}]);
 assert.equal(Object.hasOwn(committed,'indexDocuments'),false);

 repo.git('rm','--cached','--',gitPath);
 const removed=await api.readCooperativeCommitGitEvidence({target:advanced,documents});
 assert.deepEqual(removed.indexDocuments,[{
  gitPath,regular:false,stagedHash:null,headHash:hash(revisionProgress),copyValid:false,progressOnly:false,
 }]);
});

test('commit evidence rejects a staged line removed by the revision',realGit,async t=>{
 const repo=planRepo(t);
 repo.commit(revisionV1);
 const target=observedTarget(repo),gitPath=planDocument.path;
 const copyPath=writeRevisionCopy(target.gitCommonDir,revisionV2);
 const document={gitPath,commit:target.head,approvedHash:hash(revisionV2),copyPath,originalHash:hash(revisionV1),retiredCopies:[]};
 const observe=async (bytes,approved)=>{
  repo.write(bytes);
  repo.git('add','--',gitPath);
  return (await api.readCooperativeCommitGitEvidence({target,documents:[approved]})).indexDocuments[0];
 };
 await t.test('C-R1',async()=>{
  const staged=await observe(revisionV2+'- [ ] T2\n',document);
  assert.equal(staged.copyValid,true);
  assert.equal(staged.progressOnly,false);
 });
 await t.test('C-R2',async()=>{
  const retiredCopies=[{copyPath:path.join(path.dirname(copyPath),'plan.md.v1x.md'),contentHash:hash('x')}];
  const staged=await observe(revisionProgress,{...document,retiredCopies});
  assert.equal(staged.copyValid,true);
  assert.equal(staged.progressOnly,true);
  await assert.rejects(observe(revisionProgress,{...document,retiredCopies,originalHash:hash('wrong')}),{message:'Approved document hash mismatch'});
 });
});

test('C-R3: commit evidence rejects a staged line from a valid earlier revision copy',realGit,async t=>{
 const repo=planRepo(t);
 repo.commit(revisionV1);
 const target=observedTarget(repo),gitPath=planDocument.path;
 const copyPath=writeRevisionCopy(target.gitCommonDir,revisionV2);
 const retiredLine='- [ ] Intermediate task\n';
 const earlierRevision=revisionV1+retiredLine;
 const earlierPath=writeRevisionCopy(target.gitCommonDir,earlierRevision,'plan.md.v1x.md');
 const retiredCopies=[{copyPath:earlierPath,contentHash:hash(earlierRevision)}];
 const document={gitPath,commit:target.head,approvedHash:hash(revisionV2),copyPath,originalHash:hash(revisionV1)};
 const observe=async approved=> (await api.readCooperativeCommitGitEvidence({target,documents:[approved]})).indexDocuments[0];

 repo.write(revisionProgress+retiredLine);
 repo.git('add','--',gitPath);
 assert.equal((await observe(document)).progressOnly,true);
 const restored=await observe({...document,retiredCopies});
 assert.equal(restored.copyValid,true);
 assert.equal(restored.progressOnly,false);
 repo.write(revisionProgress+'note\n');
 repo.git('add','--',gitPath);
 assert.equal((await observe({...document,retiredCopies})).progressOnly,true);
});

test('plan document evidence keeps the four R1 results',realGit,async t=>{
 const repo=planRepo(t);
 const status=async (approved,pending)=> (await repo.observe({
  ...planDocument,approvedSha256:hash(approved),...(pending===undefined?{}:{pendingSha256:hash(pending)}),
 })).documents[0].status;
 repo.commit(revisionV1);
 repo.write(revisionV2);
 assert.equal(await status(revisionV1,revisionV2),'pending');
 repo.commit(revisionProgress);
 assert.equal(await status(revisionV2),'approved_not_found');
 assert.equal(await status(revisionProgress),'ok');
 assert.equal(await status(revisionV1),'not_progress_only');
 repo.commit(revisionProgress.replace('[ ] T2','[x] T2'));
 assert.equal(await status(revisionProgress),'ok');
});

const headQuery=['rev-parse','HEAD'];
const indexQuery=['diff','--cached','--binary','--no-ext-diff','--no-textconv','--'];
const startReads=[[headQuery,sha('a')+'\n'],[indexQuery,'']];
async function observePlanReads(reads,docs){
 const calls=[];
 const worktree=path.resolve('unused-plan-worktree');
 const gitRunner=async ({args,cwd})=>{
  const reply=reads[calls.length]?.[1];
  calls.push({args,cwd});
  return reply===undefined?{status:1,stdout:Buffer.alloc(0)}:{status:0,stdout:Buffer.from(reply)};
 };
 assert.equal(typeof api.readPlanDocumentEvidence,'function');
 const result=await api.readPlanDocumentEvidence({worktree,documents:docs,gitRunner});
 assert.deepEqual(calls,reads.map(([args])=>({args,cwd:worktree})));
 return result;
}

test('rev-list returning 257 commits is approved_not_found',async()=>{
 const file=planDocument.path;
 const history=Array.from({length:257},(_,i)=>i.toString(16).padStart(40,'0')).join('\n')+'\n';
 const result=await observePlanReads([
  ...startReads,
  [['ls-tree','-z','HEAD','--',file],`100644 blob ${sha('b')}\t${file}\0`],
  [['diff','--cached','--no-renames','--name-only','-z','--',file],''],
  [['show',`HEAD:${file}`],'- [x] T2\n'],
  [['rev-list','--max-count=257','HEAD','--',file],history],
  ...startReads,
 ],[planDocument]);
 assert.equal(result.documents[0].status,'approved_not_found');
});

const planDocs=[planDocument,{kind:'spec',path:'docs/spec.md',approvedSha256:hash('spec')}];
const uncommittedReads=planDocs.map(({path:file})=>[['ls-tree','-z','HEAD','--',file],'']);
for(const [name,reads] of [
 ['HEAD changes between start and end marks all git_failed',
  [...startReads,...uncommittedReads,[headQuery,sha('b')+'\n'],[indexQuery,'']]],
 ['index fingerprint change marks all git_failed',
  [...startReads,...uncommittedReads,startReads[0],[indexQuery,'changed index']]],
 ['non-zero git exit marks all git_failed',
  [...startReads,uncommittedReads[0],[uncommittedReads[1][0]]]],
])test(name,async()=>{
 assert.deepEqual(await observePlanReads(reads,planDocs),{
  head:sha('a'),
  documents:planDocs.map(({path,kind})=>({path,kind,status:'git_failed'})),
 });
});
test('hostPath converts Git output to the native Windows form and leaves POSIX paths alone',async()=>{
 const {hostPath:convert}=await import('../../lib/runtime/scope.mjs');
 assert.equal(convert('c:/Users/me/repo/.git','win32'),'C:\\Users\\me\\repo\\.git');
 assert.equal(convert('C:\\Users\\me','win32'),'C:\\Users\\me');
 assert.equal(convert('/repo/.git','darwin'),'/repo/.git');
});

test('file set changes are read before and after staging',realGit,async t=>{
 const repo=planRepo(t),file=name=>path.join(repo.worktree,name);
 for(const name of ['edit.mjs','gone.mjs','mode.mjs'])fs.writeFileSync(file(name),name+'\n');
 repo.git('add','-A');repo.git('commit','-qm','base');
 const target=observedTarget(repo);
 fs.writeFileSync(file('edit.mjs'),'edited\n');
 assert.equal(api.fileSetChanged((await api.readFileSetChanges({target})).changes),false);
 fs.rmSync(file('gone.mjs'));fs.chmodSync(file('mode.mjs'),0o755);fs.writeFileSync(file('new.mjs'),'new\n');
 const modified={path:'edit.mjs',status:'M',oldMode:'100644',newMode:'100644'};
 const removed={path:'gone.mjs',status:'D',oldMode:'100644',newMode:'000000'};
 const executable={path:'mode.mjs',status:'M',oldMode:'100644',newMode:'100755'};
 assert.deepEqual(await api.readFileSetChanges({target}),{changes:[modified,removed,executable],untracked:['new.mjs'],unstaged:['edit.mjs','gone.mjs','mode.mjs']});
 repo.git('add','-A');
 const {stagedChanges}=await api.readCooperativeCommitGitEvidence({target,stagedChanges:true});
 assert.deepEqual(stagedChanges,[modified,removed,executable,{path:'new.mjs',status:'A',oldMode:'000000',newMode:'100644'}]);
 for(const [changes,untracked,expected] of [[[modified],[],false],[[modified],['new.mjs'],true],[[removed],[],true],[[executable],[],true]])
  assert.equal(api.fileSetChanged(changes,untracked),expected);
 assert.equal(Object.hasOwn(await api.readCooperativeCommitGitEvidence({target}),'stagedChanges'),false);
});

test('a review diff shows scoped changes and new files, and names other paths only',realGit,async t=>{
 const repo=planRepo(t),file=name=>path.join(repo.worktree,name);
 fs.mkdirSync(file('src'));fs.writeFileSync(file('src/a.mjs'),'before\n');fs.writeFileSync(file('outside.mjs'),'before\n');
 repo.git('add','-A');repo.git('commit','-qm','base');
 const target=observedTarget(repo);
 fs.writeFileSync(file('src/a.mjs'),'after\n');fs.writeFileSync(file('src/new.mjs'),'one\ntwo\n');fs.writeFileSync(file('outside.mjs'),'hidden text\n');
 const text=await api.readReviewDiff({target,paths:['src/']});
 assert.match(text,/^-before\n\+after$/m);
 assert.match(text,/^--- \/dev\/null\n\+\+\+ b\/src\/new\.mjs\n@@ -0,0 \+1,2 @@\n\+one\n\+two$/m);
 assert.match(text,/^Other changed paths \(content not shown\):\n- outside\.mjs$/m);
 assert.ok(!text.includes('hidden text'));
});

test('file set changes report links and names with spaces or non-ASCII characters',realGit,async t=>{
 const repo=planRepo(t),file=name=>path.join(repo.worktree,name);
 fs.writeFileSync(file('link.mjs'),'file\n');fs.writeFileSync(file('한글 이름.mjs'),'before\n');
 repo.git('add','-A');repo.git('commit','-qm','base');
 const target=observedTarget(repo);
 fs.rmSync(file('link.mjs'));fs.symlinkSync('missing',file('link.mjs'));
 fs.writeFileSync(file('한글 이름.mjs'),'after\n');
 const changes=[{path:'link.mjs',status:'T',oldMode:'100644',newMode:'120000'},{path:'한글 이름.mjs',status:'M',oldMode:'100644',newMode:'100644'}];
 assert.deepEqual((await api.readFileSetChanges({target})).changes,changes);
 assert.equal(api.fileSetChanged(changes),true);
 repo.git('add','-A');
 assert.deepEqual(await api.readFileSetChanges({target}),{changes,untracked:[],unstaged:[]});
 assert.deepEqual((await api.readCooperativeCommitGitEvidence({target,stagedChanges:true})).stagedChanges,changes);
});

test('staged change kinds add only their own field',realGit,async t=>{
 const repo=planRepo(t),target=observedTarget(repo);
 const plain=await api.readCooperativeCommitGitEvidence({target});
 assert.deepEqual(await api.readCooperativeCommitGitEvidence({target,stagedChanges:true}),{...plain,stagedChanges:[]});
});

test('a review diff shows every kind of new file before and after staging',realGit,async t=>{
 const repo=planRepo(t),file=name=>path.join(repo.worktree,name);
 fs.mkdirSync(file('src/a'),{recursive:true});fs.writeFileSync(file('src/a/base.mjs'),'base\n');
 repo.git('add','-A');repo.git('commit','-qm','base');
 // Repository settings must not change the form of the diff.
 repo.git('config','diff.noprefix','true');repo.git('config','color.ui','always');
 const target=observedTarget(repo),binary=Buffer.from([1,0,2]);
 fs.writeFileSync(file('src/a/base.mjs'),'changed\n');
 fs.writeFileSync(file('src/a/empty.mjs'),'');
 fs.writeFileSync(file('src/a/open.mjs'),'no newline');
 fs.writeFileSync(file('src/a/binary.dat'),binary);
 fs.writeFileSync(file('src/a/새 파일.mjs'),'한글\n');fs.chmodSync(file('src/a/새 파일.mjs'),0o755);
 fs.symlinkSync('../../outside-target',file('src/a/link'));
 fs.writeFileSync(file('src/ab'),'other text\n');
 const read=()=>api.readReviewDiff({target,paths:['src/a']});
 const common=text=>{
  assert.match(text,/^--- a\/src\/a\/base\.mjs\n\+\+\+ b\/src\/a\/base\.mjs$/m);
  assert.match(text,/^diff --git a\/src\/a\/empty\.mjs b\/src\/a\/empty\.mjs\nnew file mode 100644$/m);
  assert.match(text,/^@@ -0,0 \+1 @@\n\+no newline\n\\ No newline at end of file$/m);
  assert.match(text,/^diff --git a\/src\/a\/새 파일\.mjs b\/src\/a\/새 파일\.mjs\nnew file mode 100755$/m);
  assert.match(text,/^\+한글$/m);
  assert.match(text,/^diff --git a\/src\/a\/link b\/src\/a\/link\nnew file mode 120000$/m);
  assert.match(text,/^\+\.\.\/\.\.\/outside-target\n\\ No newline at end of file$/m);
  assert.match(text,/^Other changed paths \(content not shown\):\n- src\/ab$/m);
  assert.ok(!text.includes('other text'));
 };
 const unstaged=await read();
 common(unstaged);
 assert.ok(unstaged.includes(`src/a/binary.dat: 3 bytes, ${hash(binary)}`));
 repo.git('add','-A');
 const staged=await read();
 common(staged);
 assert.match(staged,/^Binary files \/dev\/null and b\/src\/a\/binary\.dat differ$/m);
});

test('reading a review diff never writes the index and never lists untouched files',realGit,async t=>{
 const repo=planRepo(t),file=name=>path.join(repo.worktree,name);
 fs.mkdirSync(file('src'));
 for(const name of ['src/a.mjs','src/same.mjs','outside.mjs','other.mjs','mode.mjs','gone.mjs','data.bin'])fs.writeFileSync(file(name),'before\n');
 repo.git('add','-A');repo.git('commit','-qm','base');
 const target=observedTarget(repo),index=repo.git('rev-parse','--path-format=absolute','--git-path','index').toString().trim();
 for(const name of ['src/same.mjs','outside.mjs'])fs.utimesSync(file(name),1e9,1e9);
 const read=async()=>{
  const before=fs.readFileSync(index),text=await api.readReviewDiff({target,paths:['src/']});
  assert.ok(fs.readFileSync(index).equals(before));
  return text;
 };
 // Only the times of the files moved.
 assert.equal(await read(),'');
 fs.writeFileSync(file('src/a.mjs'),'after\n');fs.writeFileSync(file('other.mjs'),'after\n');fs.chmodSync(file('mode.mjs'),0o755);fs.rmSync(file('gone.mjs'));fs.writeFileSync(file('data.bin'),Buffer.from([0,1]));
 const text=await read();
 assert.deepEqual(text.match(/^diff --git .*$/gm),['diff --git a/src/a.mjs b/src/a.mjs']);
 assert.ok(text.endsWith('Other changed paths (content not shown):\n- data.bin\n- gone.mjs\n- mode.mjs\n- other.mjs\n'),text);
});

test('a review diff needs valid scope paths',realGit,async t=>{
 const target=observedTarget(planRepo(t));
 assert.equal(await api.readReviewDiff({target,paths:['src/']}),'');
 for(const paths of [[],undefined,[''],['/src'],['../src'],['.']])await assert.rejects(api.readReviewDiff({target,paths}),/Invalid review paths/);
});

test('change reads report an unborn, changed or concurrently moved HEAD',realGit,async t=>{
 const repo=planRepo(t),target=observedTarget(repo);
 const reads=[options=>api.readFileSetChanges({target,...options}),options=>api.readReviewDiff({target,paths:['src/'],...options})];
 for(const read of reads){
  let heads=0;
  const gitRunner=({args,cwd})=>{
   if(args[0]==='rev-parse'&&args[1]==='HEAD'&&++heads===3)return {status:0,stdout:Buffer.from(sha('d')+'\n')};
   return spawnSync('git',args,{cwd});
  };
  await assert.rejects(read({gitRunner}),/HEAD drift/);
 }
 repo.git('commit','-qm','moved','--allow-empty');
 for(const read of reads)await assert.rejects(read(),/HEAD drift/);
 repo.git('checkout','-q','--orphan',target.branch+'-unborn');
 for(const read of reads)await assert.rejects(read(),/Git evidence query failed: rev-parse/);
});
