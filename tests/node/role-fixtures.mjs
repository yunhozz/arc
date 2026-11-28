// Shared helpers for composite role dispatch tests. Not a test file.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {installPsStub, psAvailable, psStubPath, realPs} from './fixtures/ps-stub.mjs';
import {readAgentTemplate} from './fixtures/agent-source.mjs';
import {loadModelConfig, renderProfiles, resolveModelSettings} from '../../lib/models/index.mjs';
import {renameCompositeProfile} from '../../lib/installer/role-routing.mjs';
import {ROUTING_ROLES, serializeRoleRoutingConfig, validateRoleRoutingConfig} from '../../lib/runtime/role-routing-config.mjs';
import {cooperativeVersions} from '../../lib/runtime/bootstrap.mjs';
import {runtimeRegistryOf} from '../../lib/runtime/platform-registry.mjs';
import {dispatchDirectory} from '../../lib/runtime/role-dispatch-store.mjs';

const root = new URL('../../', import.meta.url).pathname;
const digest = bytes => 'sha256:' + crypto.createHash('sha256').update(bytes).digest('hex');
const VALUES = {claude: {model: 'haiku', effort: 'low'}, codex: {model: 'gpt-6-luna', effort: 'low'}};

export const legacyDispatchCases = [
  {hostPlatform: 'claude', targetPlatform: 'codex', profileName: 'arc_routing_tester'},
  {hostPlatform: 'codex', targetPlatform: 'gemini', profileName: 'arc-routing-tester'},
  {hostPlatform: 'gemini', targetPlatform: 'grok', profileName: 'arc-routing-tester'},
  {hostPlatform: 'grok', targetPlatform: 'claude', profileName: 'arc-routing-tester'},
];

export async function legacyDispatchFixture(t) {
  const f = await createRoutingFixture(t);
  const markerFile = 'arc-role-platform-routing.prepared.json';
  const marker = JSON.parse(await fs.readFile(path.join(f.claudeHome, markerFile), 'utf8'));
  for (const platform of ['gemini', 'grok']) {
    const targetHome = path.join(f.userHome, '.' + platform);
    await fs.mkdir(targetHome);
    await fs.writeFile(path.join(targetHome, markerFile), JSON.stringify({...marker, platform, targetHome, profiles: {}}));
  }
  const storeDir = dispatchDirectory(f.claudeHome);
  await fs.mkdir(storeDir);
  return {...f, storeDir, async seed({hostPlatform, targetPlatform, role, dispatchId, ...fields}) {
    const time = new Date().toISOString();
    const lease = {
      version: 2, dispatchId, workflowId: 'wf-1', taskId: dispatchId, requestId: dispatchId, role,
      route: 'bridge', hostPlatform, targetPlatform, executionEnvironment: hostPlatform + '-cli',
      revision: f.revision, profileHash: 'sha256:' + 'a'.repeat(64), argsDigest: null, state: 'reserved',
      supervisor: null, child: null, sessionId: null, timeoutMinutes: 60, claims: null, reasons: [],
      allowedPaths: [], resultPath: null, segment: 0, nativeAgentId: null, createdAt: time, updatedAt: time,
      ...fields
    };
    const file = path.join(storeDir, dispatchId + '.json');
    await fs.writeFile(file, JSON.stringify(lease));
    return file;
  }};
}

// Keep PID records outside snapshots rooted at the fixture's base directory.
export const fixturePidFile = base => base + '.pids';

function fixtureProcessTable() {
  const result = realPs(['-axo', 'pid=,pgid=,lstart=,command=']);
  if (result.status !== 0) throw result.error ?? new Error(result.stderr || 'Unable to read process table');
  const processes = new Map();
  for (const line of result.stdout.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+((?:\S+\s+){4}\S+)(?:\s+(.*))?$/.exec(line);
    if (!match) continue;
    const [, rawPid, rawPgid, lstart, command = ''] = match;
    const pid = Number(rawPid);
    if (pid <= 1 || pid === process.pid || pid === result.pid) continue;
    processes.set(pid, {pid, pgid: Number(rawPgid), lstart, command});
  }
  return processes;
}

function trySignal(pid, signal) {
  try {
    return process.kill(pid, signal);
  } catch {
    return false;
  }
}

export async function reapFixtureProcesses(base, {graceMs = 200, timeoutMs = 3000} = {}) {
  const signalled = new Set();
  let survivors = [];
  const signalProcess = (pid, signal, groupLeader) => {
    const sent = trySignal(pid, signal);
    const sentToGroup = groupLeader && trySignal(-pid, signal);
    if (sent || sentToGroup) signalled.add(pid);
  };
  const refreshSurvivors = () => {
    const current = fixtureProcessTable();
    survivors = survivors.filter(({pid, lstart}) => current.get(pid)?.lstart === lstart);
    return current;
  };

  try {
    if (!psAvailable()) return {skipped: true};
    if (!path.isAbsolute(base) || base === path.parse(base).root) return {signalled: [], survived: []};
    const pidFile = await fs.readFile(fixturePidFile(base), 'utf8').catch(() => '');
    const registered = new Set(pidFile.split(/\s+/).filter(value => /^\d+$/.test(value)).map(Number));
    // The PID registry only prioritizes confirmed fixture processes.
    survivors = [...fixtureProcessTable().values()]
      .filter(({command}) => command.includes(base))
      .sort((a, b) => Number(registered.has(b.pid)) - Number(registered.has(a.pid)));
    if (survivors.length) {
      for (const {pid, pgid} of survivors) signalProcess(pid, 'SIGTERM', pgid === pid);
      await delay(graceMs);
      const current = refreshSurvivors();
      for (const {pid, pgid} of survivors) {
        const {command, pgid: currentPgid} = current.get(pid);
        if (command.includes(base)) signalProcess(pid, 'SIGKILL', pgid === pid && currentPgid === pid);
      }
      const deadline = Date.now() + timeoutMs;
      while (survivors.length) {
        refreshSurvivors();
        const remaining = deadline - Date.now();
        if (!survivors.length || remaining <= 0) break;
        await delay(Math.min(25, remaining));
      }
    }
  } catch {
    // Cleanup is best effort. Preserve the last known survivors if a ps snapshot fails.
  }
  return {signalled: [...signalled], survived: survivors.map(({pid}) => pid)};
}

async function copyRuntime(home) {
  const target = path.join(home, 'skills', 'arc', 'runtime');
  await fs.mkdir(target, {recursive: true});
  await fs.cp(path.join(root, 'lib/runtime'), target, {recursive: true});
  await fs.copyFile(path.join(root, 'lib/policy/role-policy.json'), path.join(target, 'role-policy.json'));
}

async function renderPlatform(platform, config) {
  const ext = platform === 'codex' ? 'toml' : 'md', field = platform === 'codex' ? 'model_reasoning_effort' : 'effort';
  const inputs = {};
  for (const role of ['scouter', 'architect', 'planner', 'implementer', 'tester', 'reviewer']) {
    const name = `arc-${role}.${ext}`;
    inputs[name] = readAgentTemplate(platform, name);
  }
  const base = loadModelConfig(await fs.readFile(path.join(root, platform, 'skill/models.toml'), 'utf8'), platform);
  const settings = resolveModelSettings(base);
  for (const role of ROUTING_ROLES) if (config.roles[role].platform === platform) settings.roles[role] = {model: config.roles[role].model, [field]: config.roles[role].effort};
  const rendered = renderProfiles(inputs, settings), result = {};
  for (const role of ROUTING_ROLES) if (config.roles[role].platform === platform) result[role] = renameCompositeProfile(rendered.get(`${role.replace('_', '-')}.${ext}`), platform, role, config.revision);
  return result;
}

/** roles: {arc_tester:'codex'} assigns that role to a platform; every other role stays on hostPlatform. */
export async function createRoutingFixture(t, {roles = {}, hostPlatform = 'claude', limits = {total: 100, concurrent: 5}, revision = 'rev-1', runtimePlatforms} = {}) {
  installPsStub();
  const base = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'arc-route-'));
  // Tests may chmod directories; restore permissions before removing so a failing test leaves nothing behind.
  t.after(async () => {
    await reapFixtureProcesses(base);
    await fs.rm(fixturePidFile(base), {force: true});
    spawnSync('chmod', ['-R', 'u+rwx', base]);
    await fs.rm(base, {recursive: true, force: true});
  });
  const userHome = path.join(base, 'home'), codexHome = path.join(userHome, '.codex'), claudeHome = path.join(userHome, '.claude');
  const cwd = path.join(base, 'repo'), binDir = path.join(base, 'bin');
  for (const dir of [codexHome, claudeHome, cwd, binDir]) await fs.mkdir(dir, {recursive: true});
  for (const args of [['init', '-q'], ['config', 'user.email', 't@example.com'], ['config', 'user.name', 't'], ['commit', '-q', '--allow-empty', '-m', 'init']]) {
    const r = spawnSync('git', args, {cwd, encoding: 'utf8'}); if (r.status !== 0) throw Error(r.stderr);
  }
  const homes = {codex: codexHome, claude: claudeHome};
  const platforms = runtimeRegistryOf({runtimePlatforms}).byAnchorOrder().map(platform => platform.id).filter(id => Object.hasOwn(homes, id));
  const config = {version: 2, revision, platforms, roles: {}};
  for (const role of ROUTING_ROLES) { const platform = roles[role] ?? hostPlatform; config.roles[role] = {platform, ...VALUES[platform]}; }
  const configBytes = Buffer.from(serializeRoleRoutingConfig(validateRoleRoutingConfig(config, {runtimePlatforms}))), activePath = path.join(platforms[0] === 'claude' ? claudeHome : codexHome, 'arc-role-platform-routing.json');
  await fs.writeFile(activePath, configBytes);
  const versions = await cooperativeVersions();
  for (const platform of ['codex', 'claude']) {
    const home = homes[platform];
    await copyRuntime(home);
    await fs.mkdir(path.join(home, 'agents'), {recursive: true});
    const profiles = {}, rendered = await renderPlatform(platform, config);
    for (const [role, bytes] of Object.entries(rendered)) {
      const relative = `agents/arc-routing-${role.slice(4)}.${platform === 'codex' ? 'toml' : 'md'}`;
      await fs.writeFile(path.join(home, relative), bytes);
      profiles[role] = {path: relative, hash: digest(bytes)};
    }
    const policy = await fs.readFile(path.join(home, 'skills/arc/runtime/role-policy.json'));
    const marker = {version: 1, revision, platform, targetHome: home, activeConfigPath: activePath, configHash: digest(configBytes), runtime: {version: versions.runtime, hash: versions.runtimeHash, policyHash: digest(policy)}, profiles};
    await fs.writeFile(path.join(home, 'arc-role-platform-routing.prepared.json'), JSON.stringify(marker, null, 2) + '\n');
  }
  const {serializeLimits} = await import('../../lib/installer/limits.mjs');
  await fs.mkdir(path.join(homes[hostPlatform], 'skills/arc'), {recursive: true});
  await fs.writeFile(path.join(homes[hostPlatform], 'skills/arc/limits.toml'), serializeLimits({version: 1, max_total_subagents: limits.total, max_concurrent_subagents: limits.concurrent}));
  const env = {PATH: psStubPath(`${binDir}${path.delimiter}/usr/bin${path.delimiter}/bin`), HOME: userHome, CODEX_HOME: codexHome};
  const fixture = {base, userHome, codexHome, claudeHome, cwd, binDir, env, revision, config, hostPlatform, activePath, homes,
    context: (overrides = {}) => ({cwd, userHome, env: fixture.env, ...(runtimePlatforms ? {runtimePlatforms} : {}), hostPlatform, executionEnvironment: `${hostPlatform}-cli`, workflowId: 'wf-1', ...overrides}),
    cli(platform, scenario = {}) { const cli = installFakeCli(t, binDir, platform, scenario); return cli.then(value => { fixture.env = {...fixture.env, [value.envName]: value.scenarioPath}; return value; }); }
  };
  return fixture;
}

export const FAKE_CODEX_APP_SERVER = String.raw`
function appServer(scenario) {
 const fs=require('node:fs');
 const mode=scenario.authStatus??({ok:'chatgpt-ok',unauthorized:'logged-out',error:'error',hang:'hang'}[scenario.auth??'ok']);
 const record=value=>{if(scenario.appServerRecordPath)fs.appendFileSync(scenario.appServerRecordPath,JSON.stringify({...value,pid:process.pid})+'\n');};
 record({event:'start'});
 if(scenario.sideFileOnStart)fs.writeFileSync(require('node:path').join(process.env.CODEX_HOME,'logs_2.sqlite-wal.'+process.pid),'fixture');
 if(mode==='exit')return process.exit(1);
 const rl=require('node:readline').createInterface({input:process.stdin});
 rl.on('close',()=>process.exit(0));
 rl.on('line',line=>{
  const request=JSON.parse(line);record(request);
  if(mode==='hang')return;
  const send=value=>process.stdout.write(JSON.stringify(value)+'\n');
  if(request.method==='initialize')return send({id:request.id,result:{userAgent:'fake',platformFamily:'unix',platformOs:'macos'}});
  if(request.method!=='getAuthStatus')return;
  if(scenario.replaceAuthOnRefresh&&request.params.refreshToken===true){
   const path=require('node:path'),home=process.env.CODEX_HOME;
   const temporary=path.join(home,'auth.json.'+process.pid+'.tmp');
   fs.writeFileSync(temporary,JSON.stringify({fixture:true}));
   fs.renameSync(temporary,path.join(home,'auth.json'));
  }
  if(mode==='malformed')return process.stdout.write('not json\n');
  if(mode==='oversize')return process.stdout.write('x'.repeat(2*1048576)+'\n');
  if(mode==='error')return send({id:request.id,error:{code:-32603,message:'Your access token could not be refreshed because your refresh token was revoked. Please log out and sign in again.'}});
  if(mode==='notify-first'){send({method:'notification',params:{}});send({id:99,method:'server/request',params:{}});}
  const values={
   'chatgpt-ok':['chatgpt','fixture-token-SECRET',true],
   'apikey-ok':['apikey','fixture-token-SECRET',true],
   'pat-null':['personalAccessToken',null,true],
   revoked:['chatgpt',null,true],
   'logged-out':[null,null,true],
   'no-auth-required':[null,null,false],
   'other-null':['bedrockApiKey',null,true],
   'notify-first':['chatgpt','fixture-token-SECRET',true]
  };
  const [authMethod,authToken,requiresOpenaiAuth]=values[mode]??values['chatgpt-ok'];
  send({id:request.id,result:{authMethod,authToken,requiresOpenaiAuth}});
 });
}
`;

const FAKE_SOURCE = `#!${process.execPath}
const fs=require('node:fs'),cp=require('node:child_process'),path=require('node:path');
const binDir=path.dirname(process.argv[1]);
const pidFile=path.dirname(binDir)+'.pids';
const recordPid=pid=>fs.appendFileSync(pidFile,String(pid)+'\\n');
recordPid(process.pid);
const platform=process.env.ARC_FAKE_CLI_PLATFORM_NAME||path.basename(process.argv[1]);
const scenarioFile=process.env['ARC_FAKE_CLI_SCENARIO_'+platform.toUpperCase()];
const scenario=scenarioFile&&fs.existsSync(scenarioFile)?JSON.parse(fs.readFileSync(scenarioFile,'utf8')):{};
const args=process.argv.slice(2);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
${FAKE_CODEX_APP_SERVER}
(async()=>{
 if(args[0]==='app-server')return appServer(scenario);
 const auth=args[0]==='auth'&&args[1]==='status'||args[0]==='login'&&args[1]==='status';
 if(auth){
  if(platform==='codex'&&scenario.appServerRecordPath)fs.appendFileSync(scenario.appServerRecordPath,JSON.stringify({event:'login-status',argv:args,pid:process.pid,cwd:process.cwd(),configHome:process.env.CODEX_HOME})+'\\n');
  if(platform==='codex'&&scenario.loginStatusExitCode!==undefined){process.stderr.write(scenario.loginStatusStderr??'');process.exit(scenario.loginStatusExitCode);}
  const mode=scenario.auth??'ok';
  if(mode==='hang')return setInterval(()=>{},1000);
  if(mode==='error'){process.stderr.write('boom');process.exit(2);}
  if(platform==='codex'){if(mode==='ok'){process.stdout.write('Logged in');process.exit(0);}process.stderr.write('Not logged in');process.exit(1);}
  process.stdout.write(JSON.stringify({loggedIn:mode==='ok'}));process.exit(mode==='ok'?0:1);
 }
 if(args.length===1&&args[0]==='--version'){process.stdout.write(String(scenario.version??'0.0.0'));process.exit(0);}
 let stdin='';try{stdin=fs.readFileSync(0,'utf8');}catch{}
 if(scenario.recordPath)fs.appendFileSync(scenario.recordPath,JSON.stringify({argv:args,stdin,cwd:process.cwd(),pid:process.pid,bridgeChild:process.env.ARC_BRIDGE_CHILD||null})+'\\n');
 if(scenario.outputFile!==undefined){const at=args.indexOf('-o');if(at>=0)fs.writeFileSync(args[at+1],scenario.outputFile);}
 if(scenario.ignoreSigterm)process.on('SIGTERM',()=>{});
 for(const file of scenario.writes??[])fs.mkdirSync(require('node:path').dirname(file.path),{recursive:true}),fs.writeFileSync(file.path,file.content);
 if(scenario.grandchild){
  const child=cp.spawn(process.execPath,['-e','setInterval(()=>{},1000)','--',binDir],{stdio:'ignore'});
  if(child.pid!==undefined)recordPid(child.pid);
  if(scenario.grandchildPidFile)fs.writeFileSync(scenario.grandchildPidFile,String(child.pid));
 }
 const {ARC_FAKE_ESCAPE_PID_FILE: escapePid, ARC_FAKE_ESCAPE_RELEASE_FILE: escapeRelease}=process.env;
 if(escapePid){
  const child=cp.spawn(process.execPath,['-e','setInterval(()=>{},1000)','--',binDir],{detached:true,stdio:'ignore'});
  recordPid(child.pid);
  child.unref();
  fs.writeFileSync(escapePid,String(child.pid));
  while(escapeRelease&&!fs.existsSync(escapeRelease))await sleep(20);
 }
 if(scenario.delayMs)await sleep(scenario.delayMs);
 for(const line of scenario.events??[])process.stdout.write((typeof line==='string'?line:JSON.stringify(line))+'\\n');
 if(scenario.stderr)process.stderr.write(scenario.stderr);
 await new Promise(r=>process.stdout.write('',r));await new Promise(r=>process.stderr.write('',r));
 if(scenario.hang)return setInterval(()=>{},1000);
 process.exit(scenario.exitCode??0);
})();
`;

/** Installs a fake CLI executable. Scenario JSON is re-read on each call from ARC_FAKE_CLI_SCENARIO_<PLATFORM>. */
export async function installFakeCli(t, binDir, platform, scenario = {}) {
  t.after(() => fs.rm(fixturePidFile(path.dirname(binDir)), {force: true}));
  await fs.mkdir(binDir, {recursive: true});
  const scenarioPath = path.join(binDir, `.scenario-${platform}.json`), recordPath = path.join(binDir, `.record-${platform}.jsonl`);
  const setScenario = async value => fs.writeFile(scenarioPath, JSON.stringify({...value, recordPath}));
  await setScenario(scenario);
  await fs.writeFile(path.join(binDir, platform), FAKE_SOURCE, {mode: 0o755});
  return {recordPath, scenarioPath, envName: `ARC_FAKE_CLI_SCENARIO_${platform.toUpperCase()}`, setScenario};
}
