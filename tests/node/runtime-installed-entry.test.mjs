import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawnSync,spawn} from 'node:child_process';
import {createLease} from '../../lib/runtime/role-dispatch-store.mjs';
import {createTempGitRepo, isolatedGitEnv} from './fixtures/temp-git-repo.mjs';
import {createRoutingFixture} from './role-fixtures.mjs';
import {renderRuntimeEntry} from '../../lib/installer/runtime-core.mjs';

for(const platform of ['codex','claude'])test(`${platform} installed runtime API preserves workflow guards without package dependencies`,async t=>{
 const cwd=await createTempGitRepo(t,{files:{'README.md':'# Fixture\n'}});
 const home=await fs.mkdtemp(path.join(os.tmpdir(),"arc home '$ (installed)-"));t.after(()=>fs.rm(home,{recursive:true,force:true}));
 // The home keeps only the entry shim; the full runtime lives in the shared core under <userHome>/.arc/runtime (AC-2).
 const runtime=path.join(home,'.arc/runtime');await fs.mkdir(path.dirname(runtime),{recursive:true});await fs.cp('shared/skill/runtime',runtime,{recursive:true});
 const entry=path.join(home,'skills/arc/runtime/cli.mjs');await fs.mkdir(path.dirname(entry),{recursive:true});await fs.writeFile(entry,renderRuntimeEntry(home));assert.equal(await fs.stat(entry).then(s=>s.isFile()).catch(()=>false),true);
 const git=args=>{const r=spawnSync('git',args,{cwd,env:isolatedGitEnv(),encoding:'utf8'});assert.equal(r.status,0,r.stderr);return r.stdout.trim();};
 const common=git(['rev-parse','--path-format=absolute','--git-common-dir']);
 const metadata=async()=>({head:git(['rev-parse','HEAD']),branch:git(['branch','--show-current']),index:await fs.readFile(path.join(common,'index'))});
 const before=await metadata(),workflow=`installed-${platform}-${process.pid}`;t.after(()=>fs.rm(path.join(common,'arc/workflows',workflow),{recursive:true,force:true}));
 const {executeWorkflowRequest}=await import(pathToFileURL(path.join(runtime,'command.mjs')));
 const invoke=async(command,input,status)=>{
  const response=await executeWorkflowRequest({command,cwd,workflowId:workflow,input});
  assert.equal(response.exitCode,status,JSON.stringify(response.result));
  return response.result;
 };
 assert.equal((await invoke('record',undefined,1)).decision,'hold');
 assert.equal((await invoke('init',{mode:'no-plan',actor:{id:'operator'},selection:{messageRef:'target',contentHash:'sha256:'+'a'.repeat(64)}},3)).persisted,false);
 assert.equal((await invoke('init',{mode:'plan',actor:{id:'operator'},selection:{messageRef:'target',contentHash:'sha256:'+'a'.repeat(64)}},0)).persisted,true);
 assert.equal((await invoke('status',undefined,0)).revision,0);
 const record={requestId:'note',expectedRevision:0,actor:{id:'operator'},evidence:{kind:'note',messageRef:'note',data:{value:1}}};
 assert.equal((await invoke('record',record,0)).revision,1);
 assert.equal((await invoke('record',{...record,requestId:'stale'},3)).decision,'hold');
 const secret='https://user:private-value@example.com/repo';
 const rejected=await invoke('record',{...record,requestId:'secret',expectedRevision:1,evidence:{kind:'external-approval',messageRef:'approval',data:{destination:secret}}},1);
 assert.match(rejected.error,/Secret-free/);assert.ok(!JSON.stringify(rejected).includes('private-value'));
 const unsupported=await invoke('prepare',{requestId:'unsupported',expectedRevision:1,actor:{id:'operator'},operation:'assign-agent'},3);assert.equal(unsupported.decision,'hold');
 let revision=unsupported.revision;const actor={id:'operator',role:'orchestrator'},contract={document:{path:path.join(cwd,'README.md'),kind:'spec',phase:'draft'},inputVersion:1,criteriaVersion:1,scopeVersion:0};
 const put=async(kind,ref,data)=>{const r=await invoke('record',{requestId:ref,expectedRevision:revision,actor,evidence:{kind,messageRef:ref,data}},0);revision=r.revision;return r;};
 await put('approval','planner:approval',{plannerStage:contract});await put('planner-stage','planner:stage',{id:'stage',...contract,approvalRef:'planner:approval',criteria:[{id:'C1',status:'open',judgmentRef:'criterion'}]});
 const planner={requestId:'planner:first',expectedRevision:revision,actor,operation:'planner-call',arguments:{stageId:'stage',kind:'initial',intent:'substantive',criterionIds:[],evidenceRefs:[]}};
 const prepared=await invoke('prepare',planner,0);revision=prepared.revision;assert.equal(prepared.persisted,true);assert.equal(prepared.coverage.nativeVerified,false);assert.equal((await invoke('prepare',planner,3)).replayed,true);
 const denied=await invoke('prepare',{...planner,requestId:'planner:patch',expectedRevision:revision,arguments:{...planner.arguments,intent:'patch-error-only'}},2);revision=denied.revision;assert.equal(denied.decision,'deny');
 const pending=await invoke('status',undefined,3);assert.equal(pending.state.plannerLedger.stages[0].calls.length,1);assert.equal(pending.state.plannerLedger.stages[0].pending,'planner:first');
 await fs.appendFile(path.join(runtime,'command.mjs'),'\n// runtime drift\n');
 const drift=await invoke('status',undefined,3);
 assert.equal(drift.decision,'hold');
 assert.deepEqual(drift.ruleIds,['cooperative.versions']);
 const {from,to}=drift.versionChange;
 assert.deepEqual(from,pending.state.versions);
 assert.notEqual(to.runtimeHash,from.runtimeHash);
 assert.deepEqual(to,{...from,runtimeHash:to.runtimeHash});
 assert.deepEqual(await metadata(),before);
 // Leave stdin open: an import must neither read it nor terminate the caller.
 const child=spawn(process.execPath,['--input-type=module','-e',`await import(${JSON.stringify(pathToFileURL(entry).href)}); console.log('imported');`],{cwd:home,stdio:['pipe','pipe','pipe'],env:{...process.env,NODE_NO_WARNINGS:'1'}});
 t.after(()=>{child.stdin.destroy();child.kill();});let stdout='',stderr='';child.stdout.on('data',v=>stdout+=v);child.stderr.on('data',v=>stderr+=v);
 const outcome=await Promise.race([new Promise(resolve=>child.on('close',code=>resolve({code}))),new Promise(resolve=>setTimeout(()=>resolve({timeout:true}),2000))]);
 assert.deepEqual(outcome,{code:0});assert.equal(stdout,'imported\n');assert.equal(stderr,'');
});

test('argv observe without event matches the pinned result', async t => {
 const fixture = await createRoutingFixture(t, {roles: {arc_planner: 'codex'}});
 const timestamp = new Date().toISOString();
 await createLease(fixture.claudeHome, {
  version: 1, dispatchId: 'observe-fixture', workflowId: 'wf-1', taskId: 'task', requestId: 'request',
  role: 'arc_planner', route: 'bridge', hostPlatform: 'claude', executionEnvironment: 'claude-cli',
  revision: fixture.revision, profileHash: null, argsDigest: null, state: 'running',
  supervisor: null, child: null, sessionId: null, timeoutMinutes: 20, claims: null, reasons: [],
  allowedPaths: [], resultPath: null, segment: 0, nativeAgentId: null, createdAt: timestamp, updatedAt: timestamp,
 });
 const runtime = path.join(fixture.userHome, '.arc/runtime');
 await fs.mkdir(path.dirname(runtime), {recursive: true});
 await fs.cp('shared/skill/runtime', runtime, {recursive: true});
 const entry = path.join(fixture.codexHome, 'skills/arc/runtime/cli.mjs');
 await fs.writeFile(entry, renderRuntimeEntry(fixture.userHome));
 const run = spawnSync(process.execPath, [entry, 'observe', '--cwd', fixture.cwd, '--workflow', 'wf-1', '--input', '-'], {
  input: JSON.stringify({hostPlatform: 'claude', executionEnvironment: 'claude-cli', dispatchId: 'observe-fixture', waitMs: 0}),
  env: fixture.env, encoding: 'utf8',
 });
 assert.ifError(run.error);
 const {decision, routeStatus, ruleIds, reasonCode} = JSON.parse(run.stdout);
 assert.deepEqual({decision, routeStatus, ruleIds, reasonCode, exitCode: run.status},
  {decision: 'allow', routeStatus: 'running', ruleIds: undefined, reasonCode: undefined, exitCode: 0});
});

test('argv rejects every command except observe', async t => {
 const cwd = await createTempGitRepo(t);
 const home = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-reject-'));
 t.after(() => fs.rm(home, {recursive: true, force: true}));
 const runtime = path.join(home, '.arc/runtime');
 await fs.mkdir(path.dirname(runtime), {recursive: true});
 await fs.cp('shared/skill/runtime', runtime, {recursive: true});
 const entry = path.join(home, 'cli.mjs');
 await fs.writeFile(entry, renderRuntimeEntry(home));
 const expected = '{"workflowId":null,"decision":"deny","reasonCode":"cli_command_not_supported","message":"Use the ARC MCP tools on server arc."}\n';
 for (const command of [['status'], ['record'], ['cancel'], ['run-dispatch'], ['handoff-record', 'write'], ['observe']]) {
  const isHandoff = command[0] === 'handoff-record';
  const args = [...command, '--cwd', cwd, isHandoff ? '--slug' : '--workflow', 'wf-1'];
  if (command[0] !== 'status') args.push('--input', '-');
  const input = command[0] === 'observe'
   ? JSON.stringify({hostPlatform: 'claude', executionEnvironment: 'claude-cli', dispatchId: 'dispatch', event: 'started'})
   : '{}';
  const result = spawnSync(process.execPath, [entry, ...args], {input, encoding: 'utf8', env: {}});
  assert.ifError(result.error);
  assert.equal(result.stdout, expected, command.join(' '));
  assert.equal(result.status, 2);
 }
});
