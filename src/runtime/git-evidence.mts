import {openNoFollow, fstatIdentity} from './host-native.mjs';
import fs from 'node:fs/promises';
import {constants} from 'node:fs';
import {inspectPath,hostPath} from './scope.mjs';
import crypto from 'node:crypto';
import path from 'node:path';
import {spawnGitSync} from './local-cli.mjs';
import type {Stats} from 'node:fs';

// Observed Git target, approved-document and evidence JSON; each field is validated before use.
type Dict=Record<string,any>;
type TreeDir=Map<string,TreeDir|{mode:string;object:string}>;
type PlanOptions={worktree:string;documents:unknown;gitRunner?:GitRunner};
export type GitRunner=typeof defaultRunner;

const oid=(value:unknown)=>typeof value==='string'&&/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value);
const hash=(bytes:Uint8Array)=>'sha256:'+crypto.createHash('sha256').update(bytes).digest('hex');
const equal=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const text=(bytes:Uint8Array)=>new TextDecoder('utf-8',{fatal:true}).decode(bytes);
const gitPath=(value:unknown)=>typeof value==='string'&&value.length>0&&!/[\\\x00\r\n:]/.test(value)&&!value.startsWith('/')&&!value.split('/').some(p=>!p||p==='.'||p==='..');
const absolute=(value:unknown)=>typeof value==='string'&&path.isAbsolute(value)&&path.normalize(value)===value;
const unique=(values:unknown[])=>new Set(values).size===values.length;
const samePaths=(a:unknown,b:unknown)=>Array.isArray(a)&&Array.isArray(b)&&unique(a)&&unique(b)&&equal([...a].sort(),[...b].sort());
function paths(bytes:Uint8Array){
 const output=text(bytes);if(!output)return [];
 if(!output.endsWith('\0'))throw Error('Incomplete Git path output');
 const result=output.slice(0,-1).split('\0');if(!result.every(gitPath)||!unique(result))throw Error('Invalid Git paths');return result;
}
/** The default transport is read-only, bounded and shell-free. Inherited Git
 * overrides and optional locks are disabled; no caller environment is accepted. */
function defaultRunner({args,cwd}:{args:string[];cwd:string}){
 const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.toUpperCase().startsWith('GIT_')));
 Object.assign(env,{GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',GIT_OPTIONAL_LOCKS:'0',GIT_NO_REPLACE_OBJECTS:'1',GIT_NO_LAZY_FETCH:'1',GIT_TERMINAL_PROMPT:'0'});
 return spawnGitSync(['--no-pager','--literal-pathspecs','-c','core.fsmonitor=false','-c','core.untrackedCache=false',...args],{cwd,env,encoding:'buffer',maxBuffer:16*1024*1024,timeout:10000,windowsHide:true});
}
export type FileChange={path:string;status:string;oldMode:string;newMode:string};
const rawDiffArgs=['--raw','--no-abbrev','-z','--no-renames','--no-ext-diff','--no-textconv'];
function fileChanges(bytes:Uint8Array):FileChange[]{
 const output=text(bytes);if(!output)return [];
 if(!output.endsWith('\0'))throw Error('Incomplete Git change output');
 const fields=output.slice(0,-1).split('\0'),changes:FileChange[]=[];
 for(let i=0;i<fields.length;i+=2){
  const match=/^:(\d{6}) (\d{6}) [a-f0-9]+ [a-f0-9]+ ([A-Z])$/.exec(fields[i]),file=fields[i+1];
  if(!match||!gitPath(file))throw Error('Invalid Git change');
  changes.push({path:file,status:match[3],oldMode:match[1],newMode:match[2]});
 }
 if(!unique(changes.map(change=>change.path)))throw Error('Invalid Git change');
 return changes.sort((a,b)=>a.path<b.path?-1:1);
}
/** A file was added, deleted, replaced by another type, or changed its mode. */
export function fileSetChanged(changes:FileChange[],untracked:string[]=[]):boolean{
 return untracked.length>0||changes.some(change=>change.status!=='M'||change.oldMode!==change.newMode);
}
/** Construct Git tree object IDs in memory from the complete stage-0 index.
 * No write-tree/hash-object -w or other repository mutation is needed. */
function indexTree(bytes:Uint8Array,objectLength:number){
 const entries=text(bytes);if(entries&&!entries.endsWith('\0'))throw Error('Incomplete index');
 const root:TreeDir=new Map();
 for(const entry of entries?entries.slice(0,-1).split('\0'):[]){
  const match=/^(100644|100755|120000|160000) ([a-f0-9]+) ([0-3])\t([\s\S]+)$/.exec(entry);
  if(!match||match[3]!=='0'||!oid(match[2])||match[2].length!==objectLength||!gitPath(match[4]))throw Error('Invalid or unmerged index');
  const parts=match[4].split('/');let directory=root;
  for(const part of parts.slice(0,-1)){if(directory.has(part)&&!(directory.get(part) instanceof Map))throw Error('Index path collision');if(!directory.has(part))directory.set(part,new Map());directory=directory.get(part) as TreeDir;}
  const name=parts.at(-1)!;if(directory.has(name))throw Error('Duplicate index path');directory.set(name,{mode:match[1],object:match[2]});
 }
 const algorithm=objectLength===64?'sha256':'sha1';
 const tree=(directory:TreeDir):string=>{
  const rows=[...directory].map(([name,value])=>({name,directory:value instanceof Map,value}));
  rows.sort((a,b)=>Buffer.compare(Buffer.from(a.name+(a.directory?'/':'')),Buffer.from(b.name+(b.directory?'/':''))));
  const body=Buffer.concat(rows.map(row=>Buffer.concat([Buffer.from(`${row.directory?'40000':(row.value as {mode:string}).mode} ${row.name}\0`),Buffer.from(row.directory?tree(row.value as TreeDir):(row.value as {object:string}).object,'hex')])));
  return crypto.createHash(algorithm).update(Buffer.from(`tree ${body.length}\0`)).update(body).digest('hex');
 };
 return tree(root);
}
function documentInput(documents:unknown,target:Dict){
 if(!Array.isArray(documents))throw Error('Documents must be an array');
 for(const d of documents){
  if(!d||!['spec','plan','design'].includes(d.kind)||!gitPath(d.gitPath)||!absolute(d.path)||d.path!==path.join(target.realpath,...d.gitPath.split('/'))||!/^sha256:[a-f0-9]{64}$/.test(d.contentHash)||typeof d.approvalRef!=='string'||!d.approvalRef||(d.commit!==undefined&&!oid(d.commit)))throw Error('Invalid approved document');
 }
 if(!unique(documents.map(d=>d.gitPath))||!unique(documents.map(d=>d.kind).filter(kind=>kind!=='plan')))throw Error('Duplicate document');
 const commits=new Set(documents.map(d=>d.commit));if(commits.size>1)throw Error('Documents must share a single commit');
}
/** Read actual objects/index and compare approved documents. gitRunner is a
 * trusted transport injection for tests/providers, never a tool argument. */
export async function readGitEvidence({target,documents=[],gitRunner=defaultRunner,env,...options}:{target:Dict;documents?:Dict[];gitRunner?:GitRunner;env?:Record<string,string>}={} as {target:Dict}){
 if(!target||!absolute(target.realpath)||!absolute(target.gitCommonDir)||!oid(target.head)||!(target.branch===null||typeof target.branch==='string'&&target.branch)||typeof gitRunner!=='function'||env!==undefined&&(!env||Object.keys(env).length)||Object.keys(options).length)throw Error('Invalid Git evidence target or overrides');
 documentInput(documents,target);
 const run=async (args:string[])=>{
  const result=await gitRunner({args,cwd:target.realpath});
  if(!result||result.status!==0||result.error||!(typeof result.stdout==='string'||Buffer.isBuffer(result.stdout)))throw Error('Git evidence query failed: '+args[0]);
  return Buffer.isBuffer(result.stdout)?result.stdout:Buffer.from(result.stdout);
 };
 const line=async (args:string[])=>{const output=text(await run(args));if(!output.endsWith('\n')||output.slice(0,-1).includes('\n'))throw Error('Invalid Git scalar output');return output.slice(0,-1);};
 const observeTarget=async()=>{
  const realpath=hostPath(await line(['rev-parse','--show-toplevel']));
  const gitCommonDir=hostPath(await line(['rev-parse','--path-format=absolute','--git-common-dir']));
  const head=await line(['rev-parse','HEAD']);
  // Detached HEAD is deliberately represented as null, never silently rebound.
  let branch;
  if(target.branch===null){
   const r=await gitRunner({args:['symbolic-ref','--quiet','--short','HEAD'],cwd:target.realpath});
   if(r?.status!==1||r.error)throw Error('Expected detached HEAD');branch=null;
  }else branch=await line(['symbolic-ref','--quiet','--short','HEAD']);
  if(realpath!==target.realpath||gitCommonDir!==target.gitCommonDir||head!==target.head||branch!==target.branch)throw Error('Git target or HEAD drift');
  return {...target,realpath,gitCommonDir,head,branch};
 };
 const observedTarget=await observeTarget();
 const index=await run(['ls-files','--stage','-z']);
 const stagedPaths=paths(await run(['diff','--cached','--no-renames','--name-only','-z','--']));
 const diff=await run(['diff','--cached','--binary','--no-ext-diff','--no-textconv','--']);
 const workingPaths=paths(await run(['diff','--no-renames','--name-only','-z','--no-ext-diff','--no-textconv','--']));
 const untrackedPaths=paths(await run(['ls-files','--others','--exclude-standard','-z']));
 const observedDocuments:Dict[]=[];let docsCommit;
 if(documents.length){
  const commit=documents[0].commit;
  if(commit){
   const metadata=text(await run(['show','--no-patch','--format=%P%n%T',commit])).trimEnd().split('\n');
   if(metadata.length!==2||!oid(metadata[0])||!oid(metadata[1]))throw Error('Expected a single-parent document commit');
   await run(['merge-base','--is-ancestor',commit,target.head]);
   const committedPaths=paths(await run(['diff-tree','--no-commit-id','--name-only','-r','-z',commit,'--']));
   if(!samePaths(committedPaths,documents.map(d=>d.gitPath)))throw Error('Document commit must contain the exact approved document set');
   const rows=pathsForTree(await run(['ls-tree','-r','-z',commit,'--',...documents.map(d=>d.gitPath)]));
   if(!samePaths(rows.map(row=>row.path),documents.map(d=>d.gitPath))||rows.some(row=>!['100644','100755'].includes(row.mode)||row.type!=='blob'))throw Error('Documents must be regular committed files');
   docsCommit={commit,parent:metadata[0],tree:metadata[1],paths:committedPaths,documents:structuredClone(documents)};
  }
  const stagedModes=new Map(text(index).split('\0').filter(Boolean).map(entry=>{const m=/^(\d+) [a-f0-9]+ 0\t([\s\S]+)$/.exec(entry);return m?[m[2],m[1]]:[];}) as [string,string][]);
  for(const d of documents){
   if(!commit&&!['100644','100755'].includes(stagedModes.get(d.gitPath) as string))throw Error('Documents must be regular staged files');
   const bytes=await run(['show',`${commit??''}:${d.gitPath}`]);
   const observedHash=hash(bytes);if(observedHash!==d.contentHash)throw Error('Approved document hash mismatch');
   observedDocuments.push({...d,observedHash});
  }
 }
 // Reading a concurrent index twice is conservative: never publish a mixed
 // snapshot or infer completion after the target changed during observation.
 if(!(await run(['ls-files','--stage','-z'])).equals(index)||!(await run(['diff','--cached','--binary','--no-ext-diff','--no-textconv','--'])).equals(diff))throw Error('Index changed during Git observation');
 await observeTarget();
 return {target:observedTarget,indexTree:indexTree(index,target.head.length),stagedPaths,stagedFingerprint:hash(diff),workingPaths,untrackedPaths,documents:observedDocuments,...(docsCommit?{docsCommit}:{})};
}
function pathsForTree(bytes:Uint8Array){
 const output=text(bytes);if(!output||!output.endsWith('\0'))throw Error('Invalid document tree');
 return output.slice(0,-1).split('\0').map(entry=>{const match=/^(\d+) (blob|tree|commit) ([a-f0-9]+)\t([\s\S]+)$/.exec(entry);if(!match||!oid(match[3])||!gitPath(match[4]))throw Error('Invalid document tree entry');return {mode:match[1],type:match[2],object:match[3],path:match[4]};});
}

export function progressRecordsOnly(approved:Uint8Array,current:Uint8Array,{retired=[]}:{retired?:Uint8Array[]}={}){
 let approvedLines,currentLines;
 const key=(line:string)=>line.trim().replace(/^([-*+] )\[[ xX]\]/,'$1[ ]');
 const retiredKeys=new Set<string>();
 try{
  approvedLines=text(approved).split('\n');
  currentLines=text(current).split('\n');
  for(const bytes of retired){
   for(const line of text(bytes).split('\n')){
    const normalized=key(line);
    if(/[\p{L}\p{N}]/u.test(normalized))retiredKeys.add(normalized);
   }
  }
 }catch{return false;}
 if(retiredKeys.size)for(const line of approvedLines)retiredKeys.delete(key(line));
 let index=0;
 for(const line of approvedLines){
  const checkbox=/^(\s*[-*+] )\[ \](.*)$/s.exec(line);
  let matched=false;
  while(index<currentLines.length){
   const candidate=currentLines[index++];
   if(candidate===line||checkbox&&(candidate===checkbox[1]+'[x]'+checkbox[2]||candidate===checkbox[1]+'[X]'+checkbox[2])){
    matched=true;break;
   }
   if(retiredKeys.size&&retiredKeys.has(key(candidate)))return false;
  }
  if(!matched)return false;
 }
 return !retiredKeys.size||!currentLines.slice(index).some(line=>retiredKeys.has(key(line)));
}

export function validRevisionSlug(value:unknown){
 return typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value)&&!value.includes('..');
}

export function validRevisionName(value:unknown){
 return typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,249}\.md$/.test(value)&&!value.includes('..');
}

type FileIdentity = {dev: number | bigint; ino: number | bigint};

function sameFileIdentity(a:FileIdentity, b:FileIdentity) {
 return a.dev===b.dev&&a.ino===b.ino;
}

function withFileIdentity<T extends FileIdentity>(stat:T, handle?:{fd:number}) {
 const {dev,ino}=process.platform==='win32'&&handle?fstatIdentity(handle.fd):stat;
 return Object.assign(stat,{identity:{dev,ino}});
}

async function statNamedFile(filename:string) {
 if(process.platform!=='win32')return withFileIdentity(await fs.lstat(filename));
 const handle=await openNoFollow(filename,constants.O_RDONLY|constants.O_NONBLOCK);
 try{return withFileIdentity(await handle.stat(),handle);}
 finally{await handle.close();}
}

type IdentifiedStat = Stats & {identity:FileIdentity};
const sameFile=(a:IdentifiedStat,b:IdentifiedStat)=>sameFileIdentity(a.identity,b.identity)&&a.mode===b.mode&&a.size===b.size&&a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs;

export async function readApprovedCopy(options:{gitCommonDir:string;copyPath:string;contentHash:string}){
 try{
  const {gitCommonDir,copyPath,contentHash}=options;
  if(!absolute(gitCommonDir)||!absolute(copyPath))return {ok:false};
  const relative=path.relative(gitCommonDir,copyPath);
  const [arc,handoff,slug,revisions,name,...extra]=relative.split(path.sep);
  if(arc!=='arc'||handoff!=='handoff'||!validRevisionSlug(slug)||revisions!=='plan-revisions'||!validRevisionName(name)||extra.length)return {ok:false};

  await inspectPath(copyPath);
  const named=await statNamedFile(copyPath);
  if(!named.isFile())return {ok:false};
  const handle=await openNoFollow(copyPath,constants.O_RDONLY|constants.O_NONBLOCK);
  try{
   const before=withFileIdentity(await handle.stat(),handle);
   if(!sameFile(named,before))return {ok:false};
   const bytes=await handle.readFile() as Buffer;
   if(!sameFile(before,withFileIdentity(await handle.stat(),handle)))return {ok:false};
   await inspectPath(copyPath);
   if(!sameFile(before,await statNamedFile(copyPath))||hash(bytes)!==contentHash)return {ok:false};
   text(bytes);
   return {ok:true,bytes};
  }finally{await handle.close();}
 }catch{return {ok:false};}
}

function planTreeEntries(bytes:Uint8Array){
 const output=text(bytes);
 if(!output)return [];
 if(!output.endsWith('\0'))throw Error('Incomplete plan document tree');
 return output.slice(0,-1).split('\0').map(entry=>{
  const match=/^([0-7]{6}) (blob|tree|commit) ([a-f0-9]+)\t([\s\S]+)$/.exec(entry);
  if(!match||!oid(match[3]))throw Error('Invalid plan document tree entry');
  return {mode:match[1],type:match[2],path:match[4]};
 });
}

/** Observe approved plan documents using read-only Git queries and raw file bytes. */
export async function readPlanDocumentEvidence(options?:PlanOptions){
 const {worktree,documents,gitRunner=defaultRunner}=options??{} as PlanOptions;
 const input=Array.isArray(documents)?documents:[];
 const results=input.map(document=>({path:document?.path,kind:document?.kind,status:'git_failed'}));
 let head:string|null=null;
 const run=async (args:string[])=>{
  const result=await gitRunner({args,cwd:worktree});
  if(result?.status!==0||result.error||!Buffer.isBuffer(result.stdout))throw Error('Plan document Git query failed: '+args[0]);
  return result.stdout;
 };
 const readHead=async()=>{
  const output=text(await run(['rev-parse','HEAD']));
  const object=output.slice(0,-1);
  if(!output.endsWith('\n')||!oid(object))throw Error('Invalid plan document HEAD');
  return object;
 };
 const readIndex=async()=>hash(await run(['diff','--cached','--binary','--no-ext-diff','--no-textconv','--']));
 const observeDocument=async ({path:file,kind,approvedSha256,pendingSha256}:Dict)=>{
  const digest=/^sha256:[a-f0-9]{64}$/;
  if(!['spec','plan','design'].includes(kind)||typeof file!=='string'||!file||file.length>1024||file.includes('\0')||file.startsWith('/')||/^[A-Za-z]:/.test(file)||file.replace(/\/$/,'').split('/').some(part=>!part||part==='..')||(path.sep==='\\'&&file.includes('\\')))throw Error('Invalid plan document path or kind');
  if(typeof approvedSha256!=='string'||!digest.test(approvedSha256)||(pendingSha256!==undefined&&(typeof pendingSha256!=='string'||!digest.test(pendingSha256))))throw Error('Invalid plan document hash');
  const treePath=path.posix.normalize(file).replace(/\/$/,'');
  const entries=planTreeEntries(await run(['ls-tree','-z','HEAD','--',file]));
  if(entries.length!==1)return 'not_committed';
  const entry=entries[0];
  if(entry.path!==treePath)throw Error('Unexpected plan document tree path');
  if(!['100644','100755'].includes(entry.mode)||entry.type!=='blob')return 'not_committed';

  const staged=text(await run(['diff','--cached','--no-renames','--name-only','-z','--',file]));
  if(staged){
   if(!staged.endsWith('\0')||staged.slice(0,-1).split('\0').some(name=>name!==treePath&&!name.startsWith(treePath+'/')))throw Error('Invalid staged plan document paths');
   return 'staged';
  }
  const headBytes=await run(['show','HEAD:'+file]);
  const headHash=hash(headBytes);
  if(headHash!==approvedSha256){
   const history=text(await run(['rev-list','--max-count=257','HEAD','--',file]));
   const commits=history?history.slice(0,-1).split('\n'):[];
   if(history&&(!history.endsWith('\n')||commits.some(commit=>!oid(commit)||commit.length!==head!.length)))throw Error('Invalid plan document history');
   if(commits.length>=257)return 'approved_not_found';
   let approvedBytes;
   for(const commit of commits){
    const previous=planTreeEntries(await run(['ls-tree','-z',commit,'--',file]));
    if(!previous.length)continue;
    if(previous.length!==1||previous[0].path!==treePath)throw Error('Unexpected historical plan document tree');
    const bytes=await run(['show',`${commit}:${file}`]);
    if(hash(bytes)===approvedSha256){approvedBytes=bytes;break;}
   }
   if(approvedBytes===undefined)return 'approved_not_found';
   if(!progressRecordsOnly(approvedBytes,headBytes))return 'not_progress_only';
  }
  let workingHash;
  try{
   const workingFile=path.join(worktree,file);
   await inspectPath(workingFile);
   workingHash=hash(await fs.readFile(workingFile));
  }catch{return 'working_tree_changed';}
  if(workingHash===headHash)return 'ok';
  return workingHash===pendingSha256?'pending':'working_tree_changed';
 };

 try{
  if(!absolute(worktree))throw Error('Invalid plan document worktree');
  head=await readHead();
  const index=await readIndex();
  for(const [i,document] of input.entries())results[i].status=await observeDocument(document);
  const finalHead=await readHead();
  const finalIndex=await readIndex();
  if(finalHead!==head||finalIndex!==index)throw Error('Git changed during plan document observation');
 }catch{
  for(const result of results)result.status='git_failed';
 }
 return {head,documents:results};
}

async function readRetiredCopies(gitCommonDir:string,copies:{copyPath:string;contentHash:string}[]){
 const retired:Buffer[]=[];
 for(const {copyPath,contentHash} of copies){
  const {ok,bytes}=await readApprovedCopy({gitCommonDir,copyPath,contentHash});
  if(ok)retired.push(bytes!);
 }
 return retired;
}

/** Assignment observation additionally compares regular current files to Git objects.
 * No Git facts or transport override are accepted from workflow command JSON. */
export async function readAssignmentGitEvidence({target,documents,revisions=[]}:{target:Dict;documents:Dict[];revisions?:Dict[]}){
 const evidence=await readGitEvidence({target,documents});
 const baseline=structuredClone(evidence),changed:{document:Dict;bytes:Buffer;revision?:Dict}[]=[];
 const byPath=new Map<string,Dict>(revisions.map(revision=>[revision.gitPath,revision]));
 for(const document of evidence.documents){
  await inspectPath(document.path);
  const bytes=await fs.readFile(document.path);
  document.currentHash=hash(bytes);
  const revision=byPath.get(document.gitPath);
  if(revision||evidence.docsCommit&&document.currentHash!==document.contentHash)changed.push({document,bytes,revision});
 }
 if(!changed.length)return evidence;

 const run=async (args:string[])=>{
  const result=await defaultRunner({args,cwd:target.realpath});
  if(result?.status!==0||result.error||!Buffer.isBuffer(result.stdout))throw Error('Git evidence query failed: '+args[0]);
  return result.stdout;
 };
 const {commit}=evidence.docsCommit!;
 const history=text(await run(['rev-list','--parents','--max-count=257',commit+'..'+target.head]));
 if(history&&!history.endsWith('\n'))throw Error('Invalid Git commit history');
 const commits=history?history.slice(0,-1).split('\n').map(line=>line.split(' ')):[];
 if(commits.length>=257)throw Error('Too many commits since the approved document commit');
 if(commits.some(row=>!row.every(oid)))throw Error('Invalid Git commit history');

 const selectedPaths=changed.map(({document})=>document.gitPath);
 const trees=new Map<string,Map<string,string>>();
 for(const object of new Set([...commits.flat(),target.head])){
  const output=await run(['ls-tree','-z',object,'--',...selectedPaths]);
  const rows=output.length?pathsForTree(output):[];
  if(rows.some(row=>!selectedPaths.includes(row.path))||!unique(rows.map(row=>row.path)))throw Error('Invalid document tree paths');
  trees.set(object,new Map(rows.map(({path,mode,type,object})=>[path,`${mode} ${type} ${object}`])));
 }
 for(const {document,bytes,revision} of changed){
  const file=document.gitPath;
  document.touchingCommits=commits.filter(([object,...parents])=>{
   const entry=trees.get(object)!.get(file);
   return parents.length?parents.some(parent=>trees.get(parent)!.get(file)!==entry):entry!==undefined;
  }).map(([object])=>object);
  document.headHash=trees.get(target.head)!.has(file)?hash(await run(['show',target.head+':'+file])):null;
  if(revision){
   const {copyPath,contentHash,retiredCopies=[]}=revision;
   const blob=await run(['show',commit+':'+file]);
   if(hash(blob)!==document.contentHash)throw Error('Approved document hash mismatch');
   const {ok,bytes:approved}=await readApprovedCopy({gitCommonDir:target.gitCommonDir,copyPath,contentHash});
   const retired=[blob,...await readRetiredCopies(target.gitCommonDir,retiredCopies)];
   document.copyValid=ok;
   document.progressOnly=ok&&progressRecordsOnly(approved!,bytes,{retired});
   continue;
  }
  const approved=await run(['show',commit+':'+file]);
  if(hash(approved)!==document.contentHash)throw Error('Approved document hash mismatch');
  document.progressOnly=progressRecordsOnly(approved,bytes);
 }
 if(!equal(baseline,await readGitEvidence({target,documents})))throw Error('Git changed during assignment observation');
 return evidence;
}

/** Cooperative observations come only from local read-only Git queries. */
export async function readCooperativeCommitGitEvidence({target,commit,gitRunner=defaultRunner,documents=[],stagedChanges=false}:{target:Dict;commit?:string;gitRunner?:GitRunner;documents?:Dict[];stagedChanges?:boolean}){
 if(commit!==undefined&&!oid(commit))throw Error('Invalid commit object ID');
 const evidence=await readGitEvidence({target,gitRunner});
 if(commit===undefined&&!documents.length&&!stagedChanges)return evidence;
 const run=async (args:string[])=>{const r=await gitRunner({args,cwd:target.realpath});if(r?.status!==0||r.error||!(Buffer.isBuffer(r.stdout)||typeof r.stdout==='string'))throw Error('Commit evidence query failed');return Buffer.from(r.stdout);};
 const objectHash=async (object:string,file:string)=>{
  const output=await run(['ls-tree','-z',object,'--',file]);
  if(!output.length)return null;
  const rows=pathsForTree(output);
  if(rows.length!==1||rows[0].path!==file)throw Error('Invalid document tree paths');
  return hash(await run(['show',object+':'+file]));
 };
 const observations:Dict={};
 if(!documents.every(document=>gitPath(document?.gitPath)))throw Error('Invalid approved document path');
 if(stagedChanges)observations.stagedChanges=fileChanges(await run(['diff','--cached',...rawDiffArgs,'--']));
 if(commit===undefined&&documents.length){
  const index=await run(['ls-files','--stage','-z']);
  if(indexTree(index,target.head.length)!==evidence.indexTree)throw Error('Git changed during commit observation');
  const modes=new Map(text(index).split('\0').filter(Boolean).map(entry=>{
   const tab=entry.indexOf('\t');
   return [entry.slice(tab+1),entry.slice(0,6)];
  }));
  observations.indexDocuments=[];
  for(const document of documents){
   const {gitPath:file,copyPath,approvedHash}=document;
   const mode=modes.get(file);
   const regular=mode==='100644'||mode==='100755';
   const staged=mode===undefined?null:await run(['show',':'+file]);
   const headHash=await objectHash(target.head,file);
   let original,progressOptions;
   if(copyPath!==null){
    if(!oid(document.commit))throw Error('Invalid document commit');
    const blob=await run(['show',document.commit+':'+file]);
    if(hash(blob)!==document.originalHash)throw Error('Approved document hash mismatch');
    original=await readApprovedCopy({gitCommonDir:target.gitCommonDir,copyPath,contentHash:approvedHash});
    const retiredCopies=await readRetiredCopies(target.gitCommonDir,document.retiredCopies??[]);
    progressOptions={retired:[blob,...retiredCopies]};
   }else{
    if(!oid(document.commit))throw Error('Invalid document commit');
    const bytes=await run(['show',document.commit+':'+file]);
    if(hash(bytes)!==approvedHash)throw Error('Approved document hash mismatch');
    original={ok:true,bytes};
   }
   observations.indexDocuments.push({
    gitPath:file,regular,stagedHash:staged===null?null:hash(staged),headHash,
    copyValid:original.ok,progressOnly:original.ok&&regular&&progressRecordsOnly(original.bytes!,staged!,progressOptions),
   });
  }
 }else if(commit!==undefined){
  const metadata=text(await run(['show','--no-patch','--format=%H%n%P%n%T',commit])).trimEnd().split('\n');
  if(metadata.length!==3||metadata[0]!==commit||!metadata.every(oid))throw Error('Expected exact single-parent commit');
  const committedPaths=paths(await run(['diff-tree','--no-commit-id','--name-only','-r','-z',commit,'--']));
  observations.commit={commit,parent:metadata[1],tree:metadata[2],paths:committedPaths,head:target.head};
  if(documents.length){
   observations.committedDocuments=[];
   for(const {gitPath:file} of documents){
    observations.committedDocuments.push({gitPath:file,contentHash:await objectHash(commit,file)});
   }
  }
 }
 // Reobserve both HEAD and index after the extra queries.
 const after=await readGitEvidence({target,gitRunner});
 if(!equal(evidence,after))throw Error('Git changed during commit observation');
 return {...evidence,...observations};
}

type GitRead=(args:string[])=>Promise<Buffer>;
/** Read worktree changes between two equal observations of the target, HEAD, index and changed paths. */
async function observeChanges<T>({target,gitRunner}:{target:Dict;gitRunner:GitRunner},read:(run:GitRead,evidence:Dict)=>Promise<T>):Promise<T>{
 const evidence=await readGitEvidence({target,gitRunner});
 const result=await read(async args=>{
  const r=await gitRunner({args,cwd:target.realpath});
  if(r?.status!==0||r.error||!Buffer.isBuffer(r.stdout))throw Error('Git change query failed');
  return r.stdout;
 },evidence);
 if(!equal(evidence,await readGitEvidence({target,gitRunner})))throw Error('Git changed during change observation');
 return result;
}
/** Kinds of change from HEAD to the worktree, with the paths that are not staged yet. */
export async function readFileSetChanges({target,gitRunner=defaultRunner}:{target:Dict;gitRunner?:GitRunner}):Promise<{changes:FileChange[];untracked:string[];unstaged:string[]}>{
 return observeChanges({target,gitRunner},async(run,evidence)=>({
  changes:fileChanges(await run(['diff',...rawDiffArgs,'HEAD','--'])),
  untracked:evidence.untrackedPaths,unstaged:evidence.workingPaths,
 }));
}
/** An untracked file in the form of a Git diff; a link shows its target and is never followed. */
async function newFileDiff(root:string,file:string){
 const filename=path.join(root,...file.split('/'));
 await inspectPath(path.dirname(filename),{directory:true});
 let mode='120000',bytes:Buffer;
 if((await fs.lstat(filename)).isSymbolicLink())bytes=Buffer.from(await fs.readlink(filename));
 else{
  const handle=await openNoFollow(filename,constants.O_RDONLY|constants.O_NONBLOCK);
  try{
   const stat=await handle.stat();
   if(!stat.isFile())throw Error('Review diff requires regular files');
   mode=stat.mode&0o100?'100755':'100644';
   bytes=await handle.readFile() as Buffer;
  }finally{await handle.close();}
 }
 const header=`diff --git a/${file} b/${file}\nnew file mode ${mode}\n`;
 if(!bytes.length)return header;
 if(bytes.includes(0))return header+`Binary file ${file}: ${bytes.length} bytes, ${hash(bytes)}\n`;
 const lines=bytes.toString('utf8').split('\n'),complete=lines.at(-1)==='';
 if(complete)lines.pop();
 const count=lines.length===1?'1':'1,'+lines.length;
 return header+`--- /dev/null\n+++ b/${file}\n@@ -0,0 +${count} @@\n`+lines.map(line=>'+'+line+'\n').join('')+(complete?'':'\\ No newline at end of file\n');
}
/** The diff from HEAD to the worktree inside the given paths. Other changes appear by path only. */
export async function readReviewDiff({target,paths:scopePaths,gitRunner:runner=defaultRunner}:{target:Dict;paths:string[];gitRunner?:GitRunner}):Promise<string>{
 const scope=Array.isArray(scopePaths)?scopePaths.map(entry=>typeof entry==='string'?entry.replace(/\/$/,''):entry):[];
 if(!scope.length||!scope.every(gitPath))throw Error('Invalid review paths');
 const inScope=(file:string)=>scope.some(entry=>file===entry||file.startsWith(entry+'/'));
 // A worktree diff rewrites the index when only the times of a file moved, even without optional locks.
 const gitRunner:GitRunner=({args,cwd})=>runner({args:args[0]==='diff'?['-c','diff.autoRefreshIndex=false','-c','core.quotePath=false',...args]:args,cwd});
 return observeChanges({target,gitRunner},async(run,evidence)=>{
  const diff=await run(['diff','HEAD','--no-renames','--no-ext-diff','--no-textconv','--no-color','--src-prefix=a/','--dst-prefix=b/','--',...scope]);
  const parts=[diff.toString('utf8')];
  for(const file of evidence.untrackedPaths.filter(inScope))parts.push(await newFileDiff(target.realpath,file));
  // Without that refresh, only a content comparison leaves out files whose times alone moved.
  const counted=text(await run(['diff','HEAD','--numstat','-z','--no-renames','--no-ext-diff','--no-textconv','--']));
  const changed=paths(Buffer.from(counted.replace(/(^|\0)(?:\d+|-)\t(?:\d+|-)\t/g,'$1')));
  const others=[...new Set<string>([...evidence.stagedPaths,...changed,...evidence.untrackedPaths])].filter(file=>!inScope(file)).sort();
  if(others.length)parts.push('Other changed paths (content not shown):\n'+others.map(file=>`- ${file}\n`).join(''));
  return parts.join('');
 });
}

const validGitPaths=(values:unknown)=>Array.isArray(values)&&values.every(gitPath)&&unique(values);
const within=(base:string,file:string)=>{const relative=path.relative(base,file);return relative===''||!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep);};
/** Provenance-neutral Git checks shared by trusted and cooperative callers.
 * The caller must establish role, approval and acceptance separately. */
export function validateGitPreflight({target,descriptor:d,scope,gitEvidence:g}:{target:Dict;descriptor:Dict;scope:string[];gitEvidence:Dict}){
 if(!g||!equal(g.target,target)||!oid(d?.parent)||d.parent!==target.head||!oid(d.indexTree)||!/^sha256:[a-f0-9]{64}$/.test(d.fingerprint)||!validGitPaths(d.paths)||!d.paths.length||g.indexTree!==d.indexTree||g.stagedFingerprint!==d.fingerprint||!samePaths(g.stagedPaths,d.paths)||!validGitPaths(g.workingPaths)||!validGitPaths(g.untrackedPaths))return 'Actual Git target index diff and exact paths required';
 if(d.paths.some((file:string)=>!scope.some(base=>within(base,path.join(target.realpath,...file.split('/'))))))return 'Commit contains another task or unrelated changes';
 if([...g.workingPaths,...g.untrackedPaths].some(file=>scope.some(base=>within(base,path.join(target.realpath,...file.split('/'))))))return 'Unstaged or untracked task changes invalidate acceptance';
 return null;
}
export function validateGitCommitResult({target,expected,result,scope}:{target:Dict;expected:Dict;result:Dict;scope:string[]}){
 if(!result||!oid(result.commit)||result.commit===expected.parent||result.commit.length!==expected.parent.length||result.parent!==expected.parent||result.tree!==expected.tree||!samePaths(result.paths,expected.paths)||result.head!==result.commit||!equal(result.target,{...target,head:result.commit})||!validGitPaths(result.remainingPaths))return 'Commit result unavailable or differs from expected parent tree paths and HEAD';
 if(result.remainingPaths.some((file:string)=>scope.some(base=>within(base,path.join(target.realpath,...file.split('/'))))))return 'Committed task still has remaining changes';
 if(expected.remainingPaths!==undefined&&!samePaths(result.remainingPaths,expected.remainingPaths))return 'Remaining changes differ from preflight observation';
 return null;
}
