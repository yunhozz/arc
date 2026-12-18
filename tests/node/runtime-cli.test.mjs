import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {executeWorkflowRequest} from '../../lib/runtime/command.mjs';
import {createLease} from '../../lib/runtime/role-dispatch-store.mjs';
import {createTempGitRepo, isolatedGitEnv} from './fixtures/temp-git-repo.mjs';
import {createRoutingFixture} from './role-fixtures.mjs';

function routingStatus(fixture, env, ioEnv) {
 const script = `
  import {executeWorkflowRequest} from './lib/runtime/command.mjs';
  const [cwd, ioEnv] = process.argv.slice(1);
  const response = await executeWorkflowRequest({
   command: 'routing-status', cwd, input: {hostPlatform: 'claude', executionEnvironment: 'claude-cli'},
  }, {env: ioEnv === undefined ? undefined : JSON.parse(ioEnv)});
  console.log(JSON.stringify(response.result));
  process.exitCode = response.exitCode;
 `;
 const args = ['--input-type=module', '-e', script, '--', fixture.cwd];
 if (ioEnv !== undefined) args.push(JSON.stringify(ioEnv));
 const result = spawnSync(process.execPath, args, {encoding: 'utf8', env});
 assert.equal(result.status, 0, result.stderr || result.stdout);
 return JSON.parse(result.stdout);
}

test('routing commands use io.env when provided', async t => {
 const fixture = await createRoutingFixture(t);
 await fixture.cli('claude', {version: '2.1.322'});
 const env = {...fixture.env, PATH: fixture.cwd};
 const withProcessEnv = routingStatus(fixture, env);
 const withIoEnv = routingStatus(fixture, env, fixture.env);
 assert.notDeepEqual(withIoEnv.platforms, withProcessEnv.platforms);
 assert.deepEqual(withIoEnv.platforms.claude.cliVersion, {version: '2.1.322'});
});

test('routing commands default to process.env', async t => {
 const fixture = await createRoutingFixture(t);
 await fixture.cli('claude', {version: '2.1.322'});
 const status = routingStatus(fixture, fixture.env);
 assert.deepEqual(status.platforms.claude.cliVersion, {version: '2.1.322'});
});

test('workflow API emits structured input errors with exit one',async()=>{
 for(const request of [{},{command:'status',cwd:'relative',workflowId:'x'},
  {command:'record',cwd:process.cwd(),workflowId:'x'}, {command:'status',cwd:process.cwd(),workflowId:'../x'}]){
  const {exitCode,result}=await executeWorkflowRequest(request);
  assert.equal(exitCode,1);assert.equal(result.persisted,false);assert.equal(result.decision,'hold');assert.ok(Array.isArray(result.ruleIds));
 }
});
test('workflow API unsupported no-plan emits hold exit three without document demand',async()=>{
 const r=await executeWorkflowRequest({command:'init',cwd:process.cwd(),workflowId:'unsupported-cli',input:{mode:'no-plan',actor:{id:'operator'},selection:{messageRef:'target',contentHash:'sha256:'+'a'.repeat(64)}}});
 assert.equal(r.exitCode,3);const body=r.result;assert.equal(body.decision,'hold');assert.deepEqual(body.requiredEvidence,[]);assert.equal(body.persisted,false);
 for(const key of ['workflowId','taskId','requestId','revision','coverage','nextActions'])assert.ok(Object.hasOwn(body,key));
});

test('workflow API initializes records queries and holds unsupported actions with Git metadata unchanged',async t=>{
 const fs=await import('node:fs/promises');const path=await import('node:path');
 const cwd=await createTempGitRepo(t);
 const git=args=>{const r=spawnSync('git',args,{cwd,env:isolatedGitEnv(),encoding:'utf8'});assert.equal(r.status,0,r.stderr);return r.stdout.trim();};
 const common=git(['rev-parse','--path-format=absolute','--git-common-dir']);const before={head:git(['rev-parse','HEAD']),branch:git(['branch','--show-current']),index:await fs.readFile(path.join(common,'index'))};
 const workflow='cli-test-'+process.pid;const directory=path.join(common,'arc','workflows',workflow);t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 const base={cwd,workflowId:workflow},input={mode:'plan',actor:{id:'operator'},selection:{messageRef:'user:target',contentHash:'sha256:'+'a'.repeat(64)}};
 let r=await executeWorkflowRequest({command:'init',...base,input});assert.equal(r.exitCode,0,JSON.stringify(r.result));assert.equal(r.result.persisted,true);
 r=await executeWorkflowRequest({command:'record',...base,input:{requestId:'record1',expectedRevision:0,actor:{id:'operator'},evidence:{kind:'note',messageRef:'note',data:{value:1}}}});assert.equal(r.exitCode,0,JSON.stringify(r.result));assert.equal(r.result.revision,1);
 r=await executeWorkflowRequest({command:'status',...base});assert.equal(r.exitCode,0,JSON.stringify(r.result));assert.ok(r.result.state,'status must return stored state');assert.equal(r.result.state.records[0].source,'operator-attested');
 r=await executeWorkflowRequest({command:'prepare',...base,input:{requestId:'unsupported',expectedRevision:1,actor:{id:'operator'},operation:'assign-agent'}});assert.equal(r.exitCode,3,JSON.stringify(r.result));assert.equal(r.result.persisted,true);
 r=await executeWorkflowRequest({command:'result',...base,input:{requestId:'unsupported-result',expectedRevision:2,actor:{id:'operator'},operation:'unsupported'}});assert.equal(r.exitCode,3,JSON.stringify(r.result));
 r=await executeWorkflowRequest({command:'init',...base,input});assert.equal(r.exitCode,1,JSON.stringify(r.result));assert.equal(r.result.persisted,false);
 assert.equal(git(['rev-parse','HEAD']),before.head);assert.equal(git(['branch','--show-current']),before.branch);assert.deepEqual(await fs.readFile(path.join(common,'index')),before.index);
});

test('workflow API persists task check failure correction and fresh recheck; scope changes invalidate dependent evidence',async t=>{
 const fs=await import('node:fs/promises'),path=await import('node:path');
 const cwd=await createTempGitRepo(t,{files:{'bin/arc.mjs':'// Fixture\n'}});
 const common=spawnSync('git',['rev-parse','--path-format=absolute','--git-common-dir'],{cwd,env:isolatedGitEnv(),encoding:'utf8'}).stdout.trim();
 const workflow='verification-cli-'+process.pid;t.after(()=>fs.rm(path.join(common,'arc','workflows',workflow),{recursive:true,force:true}));
 const base={cwd,workflowId:workflow},actor={id:'operator',role:'orchestrator'};let revision=0;
 const invoke=async(command,input,want=0)=>{const {exitCode,result}=await executeWorkflowRequest({command,...base,input});assert.equal(exitCode,want,JSON.stringify(result));return result;};
 const mutate=async(command,input,want=0)=>{const result=await invoke(command,{requestId:'r'+revision,expectedRevision:revision,actor,...input},want);revision=result.revision;return result;};
 await invoke('init',{mode:'plan',actor,selection:{messageRef:'target',contentHash:'sha256:'+'a'.repeat(64)}});
 await mutate('record',{evidence:{kind:'approval',messageRef:'approved',data:{approvalVersion:1,documentVersion:1}}});
 const descriptor={executable:'/usr/bin/true',args:[],cwd,env:{},outputs:[]};
 const task={id:'T1',paths:[path.join(cwd,'bin/arc.mjs')],criteria:['works'],requiredChecks:[descriptor],dependencies:[],approvalRef:'approved',approvalVersion:1,documentVersion:1,scopeVersion:0,targetVersion:1};
 await mutate('record',{evidence:{kind:'acceptance-evidence',messageRef:'task',data:{kind:'task',task}}});
 let status=await invoke('status');assert.equal(status.state.tasks.length,1);const fingerprint=status.changeFingerprints.tasks.T1;
 const arguments_={scope:'task',actor:{id:'fresh-tester',role:'tester'},descriptor,changeFingerprint:fingerprint};
 const intentId='r'+revision;await mutate('prepare',{operation:'check',taskId:'T1',arguments:arguments_});
 await mutate('result',{intentId,result:{status:'failed',messageRef:'check:failed',data:{actor:arguments_.actor,scope:'task',taskId:'T1',descriptor,changeFingerprint:fingerprint,verdict:'unmet'}}},3);
 status=await invoke('status',undefined,3);assert.equal(status.state.findings[0].status,'open');assert.equal(status.state.checks[0].status,'failed');
 // Resolution needs an actual assigned Implementer statement, never an arbitrary actor.
 await mutate('record',{evidence:{kind:'finding',messageRef:'forged:fix',data:{action:'resolve',id:intentId+':failure',actor:{id:'unassigned',role:'implementer'},changeFingerprint:fingerprint}}},3);
 await mutate('record',{evidence:{kind:'scope',messageRef:'expanded',data:{paths:[cwd],affectedTaskIds:['T1']}}});
 status=await invoke('status',undefined,3);assert.equal(status.state.tasks[0].status,'held');assert.equal(status.state.checks[0].stale,true);assert.equal(status.state.records.find(r=>r.kind==='approval').scopeVersion,0);
 await mutate('prepare',{operation:'check',taskId:'T1',arguments:arguments_},3);
});

test('workflow API cannot accept a passing report without exact current task evidence and staged index',async t=>{
 const fs=await import('node:fs/promises'),path=await import('node:path');
 const cwd=await createTempGitRepo(t);
 const common=spawnSync('git',['rev-parse','--path-format=absolute','--git-common-dir'],{cwd,env:isolatedGitEnv(),encoding:'utf8'}).stdout.trim();
 const workflow='acceptance-cli-'+process.pid;t.after(()=>fs.rm(path.join(common,'arc','workflows',workflow),{recursive:true,force:true}));
 const base={cwd,workflowId:workflow},actor={id:'operator',role:'orchestrator'};
 let r=await executeWorkflowRequest({command:'init',...base,input:{mode:'plan',actor,selection:{messageRef:'target',contentHash:'sha256:'+'a'.repeat(64)}}});assert.equal(r.exitCode,0,JSON.stringify(r.result));
 r=await executeWorkflowRequest({command:'record',...base,input:{requestId:'report',expectedRevision:0,actor,evidence:{kind:'note',messageRef:'implementer:passed',data:{status:'passed'}}}});assert.equal(r.exitCode,0,JSON.stringify(r.result));
 r=await executeWorkflowRequest({command:'prepare',...base,input:{requestId:'accept',expectedRevision:1,actor,operation:'accept',taskId:'T1',arguments:{messageRef:'accepted',criteria:['works'],checkIds:[],findingIds:[],changeFingerprint:'sha256:'+'a'.repeat(64)}}});assert.equal(r.exitCode,3,JSON.stringify(r.result));
 r=await executeWorkflowRequest({command:'status',...base});const state=r.result.state;assert.equal(state.acceptances.length,0);assert.equal(state.commits.length,0);assert.equal(state.intents.length,0);
});
test('workflow API refuses credential-bearing external approval before persistence',async()=>{
 const secret='https://user:private-value@example.com/repo';const r=await executeWorkflowRequest({command:'record',cwd:process.cwd(),workflowId:'external-secret',input:{requestId:'secret',expectedRevision:0,actor:{id:'operator',role:'orchestrator'},evidence:{kind:'external-approval',messageRef:'approval',data:{destination:secret}}}});
 assert.equal(r.exitCode,1);assert.match(r.result.error,/Secret-free/);assert.ok(!JSON.stringify(r.result).includes('private-value'));
});

test('generated entry export sets are unchanged', async () => {
 for(const name of ['command','cli'])assert.deepEqual(Object.keys(await import(`../../lib/runtime/${name}.mjs`)).sort(),name==='command'?['executeWorkflowRequest','runWorkflowCommand']:['runWorkflowCommand']);
});

test('argv observe honours the bridge child guard', async () => {
 const {runWorkflowCommand} = await import('../../lib/runtime/command.mjs');
 let out = '';
 const code = await runWorkflowCommand(['observe'], {env: {ARC_BRIDGE_CHILD: '1'}, output: {write: chunk => { out += chunk; }}});
 assert.equal(code, 2);
 assert.equal(JSON.parse(out).message, 'Routing commands are not available inside a bridge child.');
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
 const run = spawnSync(process.execPath, ['lib/runtime/cli.mjs', 'observe', '--cwd', fixture.cwd, '--workflow', 'wf-1', '--input', '-'], {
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
 const expected = '{"workflowId":null,"decision":"deny","reasonCode":"cli_command_not_supported","message":"Use the ARC MCP tools on server arc."}\n';
 for (const command of [['status'], ['record'], ['cancel'], ['run-dispatch'], ['handoff-record', 'write'], ['observe']]) {
  const isHandoff = command[0] === 'handoff-record';
  const args = [...command, '--cwd', cwd, isHandoff ? '--slug' : '--workflow', 'wf-1'];
  if (command[0] !== 'status') args.push('--input', '-');
  const input = command[0] === 'observe'
   ? JSON.stringify({hostPlatform: 'claude', executionEnvironment: 'claude-cli', dispatchId: 'dispatch', event: 'started'})
   : '{}';
  const result = spawnSync(process.execPath, ['lib/runtime/cli.mjs', ...args], {input, encoding: 'utf8', env: {}});
  assert.ifError(result.error);
  assert.equal(result.stdout, expected, command.join(' '));
  assert.equal(result.status, 2);
 }
});

test('argv observe option errors keep invalid_request', async () => {
 const {runWorkflowCommand} = await import('../../lib/runtime/command.mjs');
 let out = '';
 const exitCode = await runWorkflowCommand(['observe', '--cwd', process.cwd(), '--workflow', 'wf-1', '--input', '-', '--bogus', 'x'], {
  env: {}, input: '{}', output: {write: chunk => { out += chunk; }},
 });
 const {reasons, invalidFields} = JSON.parse(out);
 assert.equal(exitCode, 2);
 assert.deepEqual(reasons.map(({code}) => code), ['invalid_request']);
 assert.ok(invalidFields.some(({field, problem}) => field === 'bogus' && problem === 'not_allowed'));
});
