// Cooperative workflow state, request, evidence and record JSON; schema validation checks each field before use.
type JsonInput=any;
// Cooperative workflow state and command input JSON passed to commandResult; schema validation checks each field before use.
type Dict=Record<string,any>;
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {legacyCooperativeRoleDenial,validateCooperativeCommand,validateCooperativeState} from './cooperative-schema.mjs';
import {observeCooperativeTarget,validateObservedTarget,validateWorkflowId,workflowStatePath,inspectPath} from './scope.mjs';
import {saveDurableState} from './store.mjs';
export const COOPERATIVE_RUNTIME_MODULES=Object.freeze([
 'cli.mjs','command.mjs','bootstrap.mjs','cooperative-schema.mjs','cooperative.mjs','evaluate.mjs',
 'scope.mjs','store.mjs','git-evidence.mjs','assignment.mjs','verification.mjs','acceptance.mjs','external.mjs','schema.mjs','operations.mjs','gate.mjs','adapters/codex.mjs','adapters/claude.mjs','capabilities.mjs','identity.mjs','git-query.mjs','target-preparation.mjs',
 'local-cli.mjs','role-routing-config.mjs','role-routing.mjs','role-bridge.mjs',
 'role-dispatch-policy.mjs','role-dispatch-store.mjs','role-bridge-args.mjs','role-observe.mjs','role-supervisor.mjs','platform-registry.mjs','gemini-stream.mjs','grok-stream.mjs','grok-sandbox.mjs','tool-access.mjs','host-native.mjs', 'host-path.mjs', 'host-service.mjs', 'native-host-service.mjs', 'ui-evidence.mjs', 'ui-skills.mjs', 'pair-store.mjs', 'pair-reference.mjs', 'pair-relay.mjs', 'pair-service.mjs', 'windows-sandbox.mjs', 'sandbox-command-server.mjs'
]);
export const cooperativeCoverage=()=>({enforcement:'cooperative',provenance:'operator-attested',nativeVerified:false});
export function commandResult({workflowId,state,input,decision='allow',ruleId='cooperative.recorded',persisted=false,...extra}:{workflowId?:string|null;state?:Dict;input?:Dict;decision?:string;ruleId?:string;persisted?:boolean;[key:string]:unknown}){
 return {decision,ruleIds:[ruleId],workflowId,taskId:input?.taskId??null,requestId:input?.requestId??null,revision:state?.revision??0,coverage:cooperativeCoverage(),requiredEvidence:[],nextActions:[],persisted,...extra};
}
export async function cooperativeVersions(){
 const hash=(bytes:JsonInput)=>'sha256:'+crypto.createHash('sha256').update(bytes).digest('hex');
 let policy;try{policy=await fs.readFile(new URL('../policy/role-policy.json',import.meta.url));}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;policy=await fs.readFile(new URL('./role-policy.json',import.meta.url));}
 const runtime=await Promise.all(COOPERATIVE_RUNTIME_MODULES.map(file=>fs.readFile(new URL(file,import.meta.url))));
 return {policy:'1',runtime:'cooperative-9',policyHash:hash(policy),runtimeHash:hash(Buffer.concat(runtime))};
}
export async function initializeCooperativeWorkflow({cwd,workflowId,input,observe=observeCooperativeTarget,storage={}}:{cwd:string;workflowId:JsonInput;input:JsonInput;observe?:typeof observeCooperativeTarget;storage?:{link?:typeof fs.link;rename?:typeof fs.rename}}){
 validateWorkflowId(workflowId);validateCooperativeCommand({command:'init',input});
 const denial=legacyCooperativeRoleDenial(input);
 if(denial)return commandResult({workflowId,input,...denial});
 if(input.mode!=='plan')return commandResult({workflowId,input,decision:'hold',ruleId:'cooperative.unsupported'});
 const target=await validateObservedTarget(cwd,await observe(cwd));const statePath=await workflowStatePath(target as {gitCommonDir:string},workflowId);
 const parent=path.dirname(statePath);await fs.mkdir(parent,{recursive:true,mode:0o700});await inspectPath(parent,{directory:true});
 const lockPath=statePath+'.lock';let lock;
 try{
  lock=await fs.open(lockPath,'wx',0o600);await inspectPath(statePath,{missing:true});
  const state:Dict={schemaVersion:1,workflowKind:'cooperative',contractVersion:1,workflowId,revision:0,mode:'plan',coverage:cooperativeCoverage(),versions:await cooperativeVersions(),target,targetVersion:1,scopeVersion:0};
  if(input.planningDepth!==undefined)state.planningDepth=input.planningDepth;
  for(const key of ['actors','selections','assignments','identities','leases','scopes','approvals','documents','tasks','requests','intents','results','checks','findings','acceptances','commits','audit','unresolved','records','targetHistory'])state[key]=[];
  state.plannerLedger={version:1,stages:[]};
  state.actors.push({actor:input.actor,source:'operator-attested'});state.selections.push({...input.selection,actor:input.actor,source:'operator-attested',targetVersion:1});
  state.audit.push({command:'init',revision:0,source:'operator-attested',actor:input.actor});validateCooperativeState(state);
  await saveDurableState({statePath,state,create:true,storage});return commandResult({workflowId,state,input,persisted:true,ruleId:'cooperative.initialized'});
 }finally{if(lock){await lock.close();await fs.unlink(lockPath);}}
}
