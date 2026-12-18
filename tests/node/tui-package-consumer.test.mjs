import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createNpmSandbox} from './fixtures/npm-sandbox.mjs';
import {referenceFixture} from './fixtures/fake-git.mjs';

const source=fs.realpathSync('.');
const workspace=process.env.ARC_TEST_TUI_WORKSPACE?fs.realpathSync(process.env.ARC_TEST_TUI_WORKSPACE):null;
function command(file,args,options={}){
 const result=spawnSync(process.execPath,[file,...args],{encoding:'utf8',timeout:30000,...options});
 assert.equal(result.status,0,result.stdout+result.stderr);return result;
}

test('release consumer opens TUI only on explicit launch and installs independent platform endpoints',async t=>{
 const s=await createNpmSandbox(t),artifact=await s.packReleaseFixture(source);s.addPackage(artifact);
 const original=JSON.parse(fs.readFileSync(source+'/package.json'));
 assert.deepEqual(original.bin,{arc:'bin/arc.mjs'});assert.equal(original.scripts.postinstall,undefined);
 assert.equal(artifact.metadata.scripts.postinstall,'node scripts/postinstall.mjs');
 const installed=await s.runNpm(['i','-g','@yunhozz/arc','--foreground-scripts']);
 assert.equal(installed.code,0,installed.stdout+installed.stderr);assert.match(installed.stdout,/ARC installed successfully! Run arc to set up the harness\./);
 assert.doesNotMatch(installed.stdout,/Configure|\x1b\[\?1049h/);assert.deepEqual(fs.readdirSync(s.home),[]);
 const root=s.prefix+'/lib/node_modules/@yunhozz/arc',isolated=s.root+'/isolated package';fs.cpSync(root,isolated,{recursive:true});
 assert.equal(fs.existsSync(isolated+'/node_modules'),false);
 t.diagnostic('generated tarball '+artifact.tarball+' copied installed package '+isolated);
 const pty=await s.runPty(['exec','--offline','--','arc'],[{wait:'Configure',send:'\x03'}],{extraEnv:{PATH:s.prefix+'/bin'+path.delimiter+s.env.PATH}});
 assert.equal(pty.code,130,pty.text);assert.match(pty.text,/ARC_TERMINAL_RESTORED/);assert.doesNotMatch(pty.text,/ARC_TERMINAL_CHANGED/);
 assert.deepEqual(fs.readdirSync(s.home),[]);
 const api=await import(pathToFileURL(isolated+'/lib/management/operations.mjs'));
 const ctx=await api.createManagementContext({packageRoot:isolated,userHome:s.home,cwd:s.cwd,env:s.env,acquisition:async()=>({references:referenceFixture()})});
 const fresh=await api.executeOperation(ctx,await api.prepareOperation(ctx,{kind:'install',target:'all',language:'en'}));
 assert.equal(fresh.code,0,JSON.stringify(fresh));assert.equal(fs.existsSync(s.home+'/.zshrc'),false);
 const shell='export KEEP_ME=1\n# >>> arc completion >>>\neval "$(arc completion zsh)"\n# <<< arc completion <<<\nexport AFTER=1\n';
 fs.writeFileSync(s.home+'/.zshrc',shell);
 const prepared=await api.prepareOperation(ctx,{kind:'install',target:'all',language:'en'});
 assert.equal(fs.readFileSync(s.home+'/.zshrc','utf8'),shell);
 const updated=await api.executeOperation(ctx,prepared);assert.equal(updated.code,0,JSON.stringify(updated));
 assert.equal(fs.readFileSync(s.home+'/.zshrc','utf8'),'export KEEP_ME=1\nexport AFTER=1\n');
 const {resultRows}=await import(pathToFileURL(isolated+'/lib/tui/app.mjs'));
 await t.test('installed workflow status in Orchestrator-prepared isolated Git workspace',{skip:!workspace?'Set ARC_TEST_TUI_WORKSPACE to an Orchestrator-prepared Git fixture for endpoint acceptance':false},async()=>{
 const core=s.home+'/.arc/runtime/command.mjs';
 const {executeWorkflowRequest}=await import(pathToFileURL(core));
 for(const platform of ['codex','claude']){
  const runtime=s.home+'/.'+platform+'/skills/arc/runtime',entry=runtime+'/cli.mjs',workflow='consumer-'+platform+'-'+process.pid;
  assert.ok(fs.existsSync(entry));
  const request={cwd:workspace,workflowId:workflow};
  const initialized=await executeWorkflowRequest({...request,command:'init',input:{mode:'plan',actor:{id:'operator'},selection:{messageRef:'target',contentHash:'sha256:'+'a'.repeat(64)}}});
  assert.equal(initialized.exitCode,0,JSON.stringify(initialized.result));
  const status=await executeWorkflowRequest({...request,command:'status'});
  assert.equal(status.exitCode,0,JSON.stringify(status.result));
  assert.equal(status.result.persisted,true);
  assert.equal(status.result.revision,0);
  const pristine=fs.readFileSync(core);
  try{
   fs.appendFileSync(core,'\n// tampered runtime\n');
   const tampered=await executeWorkflowRequest({...request,command:'status'});
   assert.equal(tampered.exitCode,3);
   assert.equal(tampered.result.decision,'hold');
  }finally{
   fs.writeFileSync(core,pristine);
  }
 }
 });
 const previousStates=Object.fromEntries(fresh.results.map(({platform,status})=>[platform,status]));
 const rows=resultRows(updated,undefined,{previousStates});
 assert.deepEqual(rows.slice(0,2),['🔧 Settings applied to Claude, Codex, Gemini, Grok.','Restart ARC to check.']);assert.doesNotMatch(rows.join('\n'),/rollback|Open a new agent session/i);
 const shellBefore=fs.readFileSync(s.home+'/.zshrc');ctx.inspectGlobalArc=async()=>assert.fail('Settings cannot inspect CLI');const settings=await api.executeOperation(ctx,await api.prepareOperation(ctx,{kind:'uninstall',target:'codex',removeCli:false}));assert.equal(settings.code,0);assert.equal(fs.existsSync(s.home+'/.codex/skills/arc'),false);assert.equal(fs.existsSync(s.home+'/.claude/skills/arc'),true);assert.deepEqual(fs.readFileSync(s.home+'/.zshrc'),shellBefore);
 const {verifyPayload}=await import(pathToFileURL(isolated+'/lib/installer/manifest.mjs'));
 for(const name of ['shared/skill/runtime/cli.mjs','shared/skill/runtime/command.mjs','shared/skill/runtime/role-policy.json','lib/tui/setup.mjs','lib/management/workflow.mjs']){
  const filename=isolated+'/'+name,bytes=fs.readFileSync(filename),manifest=fs.readFileSync(isolated+'/MANIFEST.sha256');
  fs.appendFileSync(filename,'\nchanged\n');assert.throws(()=>verifyPayload(ctx),/Payload|hash|mismatch/i);fs.writeFileSync(filename,bytes);
  fs.unlinkSync(filename);
  // Rebuilding a manifest must not make a missing required dependency acceptable.
  command(isolated+'/scripts/update-manifest.mjs',['--root',isolated,'--prune-generated']);
  assert.throws(()=>verifyPayload(ctx),/missing|Payload/i,name);
  fs.writeFileSync(filename,bytes);fs.writeFileSync(isolated+'/MANIFEST.sha256',manifest);
 }
});
