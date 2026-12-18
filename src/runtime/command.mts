import fs from 'node:fs';
import os from 'node:os';
import {initializeCooperativeWorkflow,commandResult} from './bootstrap.mjs';
import {runCooperativeCommand} from './cooperative.mjs';
import {absolute,validateWorkflowId} from './scope.mjs';
import {saveRevisionCopy,writeHandoffRecord} from './handoff-record.mjs';
import {prepareRoleDispatch,routingStatus,invalidRoutingRequest,cleanupDispatches,assignmentProblems} from './role-routing.mjs';
import {shapeStartHostServiceResult,startNativeHostServices} from './native-host-service.mjs';
import {runBridgeDispatch,recordRoleObservation,resumeRoleDispatch,cancelRoleDispatch,heldRoutingResult,observationProblems} from './role-bridge.mjs';
// Command input JSON and the workflow or dispatch records built from it.
type Dict=Record<string,any>;
// Command input as parsed from stdin; it may not be an object.
type JsonInput=any;
const HANDOFF_RECORD_COMMANDS = ['write','save-revision'] as const;
const COOPERATIVE_COMMANDS = ['init','record','status','reconcile','prepare','result'] as const;
const ROUTING_COMMANDS = ['routing-status','prepare-dispatch','run-dispatch','observe','resume','cancel','cleanup-dispatches','start-host-service'] as const;
type Output={write(chunk:string):unknown};
type CommandIo={input?:string;env?:NodeJS.ProcessEnv;output?:Output};
type Problem={field:string;problem:string;expected:string};
type Shape=(result:Dict)=>Dict;
export type WorkflowRequest={command:string;cwd:unknown;workflowId?:unknown;slug?:unknown;input?:JsonInput};
export type WorkflowResponse={exitCode:0|1|2|3;result:Dict};

function response(result:Dict,shape:Shape=unshaped):WorkflowResponse{
 return {exitCode:result.decision==='deny'?2:result.decision==='hold'?3:0,result:shape(result)};
}

const unshaped:Shape=result=>result;
const resultShape=(command:string)=>command==='start-host-service'?shapeStartHostServiceResult:unshaped;
const isRoutingCommand=(command:unknown)=> (ROUTING_COMMANDS as readonly unknown[]).includes(command);
const isCooperativeCommand=(command:unknown)=> (COOPERATIVE_COMMANDS as readonly unknown[]).includes(command);

function handoffFailure(saveRevision:boolean,error:unknown):WorkflowResponse{
 const result:Dict={decision:'hold',reasonCode:'handoff_write_failed',message:(error as Error).message};
 if(!saveRevision)result.fallback='inline';
 return {exitCode:1,result};
}

function handoffSlug(command:string,slug:unknown,workflowId?:unknown):string{
 if(typeof slug!=='string')throw Error(`Handoff record ${command} requires --slug and --input -`);
 if(workflowId!==undefined)throw Error('Handoff record does not accept a workflow ID');
 return slug;
}

async function executeHandoffRecord(command:string,request:WorkflowRequest):Promise<WorkflowResponse>{
 const saveRevision=command==='save-revision';
 const {cwd,input}=request;
 try{
  if(!absolute(cwd))throw Error('Absolute workspace required');
  const slug=handoffSlug(command,request.slug,request.workflowId);
  let result;
  if(saveRevision){
   const keys=['sourcePath','contentHash','name'];
   if(!input||typeof input!=='object'||Object.keys(input).length!==keys.length||
      !keys.every(key=>Object.hasOwn(input,key)&&typeof input[key]==='string'))throw Error('Expected sourcePath, contentHash and name strings');
   const {sourcePath,contentHash,name}=input;
   result=await saveRevisionCopy({cwd,slug,sourcePath,contentHash,name});
  }else{
   if(typeof input?.content!=='string'||!input.content.length)throw Error('Expected nonempty handoff content');
   result=await writeHandoffRecord({cwd,slug,content:input.content});
  }
  return response(result);
 }catch(error){
  return handoffFailure(saveRevision,error);
 }
}

async function runHandoffRecordCommand([command,...args]:string[],io:CommandIo,output:Output){
 const options:Dict={};
 const saveRevision=command==='save-revision';
 try{
  if(!saveRevision&&command!=='write')throw Error('Expected handoff-record write');
  for(let i=0;i<args.length;i+=2){
   const key=args[i];
   if(!['--cwd','--slug','--input'].includes(key)||options[key]!==undefined||typeof args[i+1]!=='string')throw Error('Invalid handoff-record option');
   options[key]=args[i+1];
  }
  const cwd=options['--cwd'];
  if(!absolute(cwd))throw Error('Absolute workspace required');
  const slug=handoffSlug(command,options['--slug']);
  if(options['--input']!=='-')throw Error(`Handoff record ${command} requires --slug and --input -`);
  const rawInput=io.input??fs.readFileSync(0,'utf8');
  let input;
  try{input=JSON.parse(rawInput);}catch{throw Error('Expected JSON handoff input');}
  return writeResponse(output,await executeWorkflowRequest({command:`handoff-record ${command}`,cwd,slug,input},{env:io.env}));
 }catch(error){
  return writeResponse(output,handoffFailure(saveRevision,error));
 }
}

function routingOptions(command:string,args:string[]){
 const options:Dict={},problems:Problem[]=[];
 const add=(field:string,problem:string,expected:string)=>problems.push({field,problem,expected});
 for(let i=0;i<args.length;i+=2){
  const key=args[i],value=args[i+1];
  if(!['--cwd','--workflow','--input'].includes(key)){
   const field=typeof key==='string'&&/^--[A-Za-z][A-Za-z0-9_.]{0,63}$/.test(key)?key.slice(2):'<unrecognized option>';
   add(field,'not_allowed','option not accepted by this command');
  }else if(Object.hasOwn(options,key)){
   add(key.slice(2),'invalid_value','specified once');
  }else{
   options[key]=typeof value==='string'?value:undefined;
   if(options[key]===undefined)add(key.slice(2),'missing','option value');
  }
 }
 const cwd=options['--cwd'],workflow=options['--workflow'],input=options['--input'];
 const {workflowId,problems:fieldProblems}=routingFields(command,cwd,workflow);
 problems.push(...fieldProblems);
 if(input===undefined)add('input','missing','-');
 else if(input!=='-')add('input','invalid_value','-');
 return {cwd,workflow,workflowId,problems};
}

function routingFields(command:string,cwd:unknown,workflow:unknown,slug?:unknown){
 const problems:Problem[]=[];
 const add=(field:string,problem:string,expected:string)=>problems.push({field,problem,expected});
 if(cwd===undefined)add('cwd','missing','absolute normalized path');
 else if(!absolute(cwd))add('cwd','invalid_value','absolute normalized path');
 let workflowId=null;
 if(workflow!==undefined){
  try{workflowId=validateWorkflowId(workflow);}catch{add('workflow','invalid_value','workflow ID');}
 }else if(command!=='routing-status'&&command!=='cleanup-dispatches'){
  add('workflow','missing','workflow ID');
 }
 if(slug!==undefined)add('slug','not_allowed','option not accepted by this command');
 return {workflowId,problems};
}

function denyRoutingInput(workflowId:string|null,problems:Problem[],shape:Shape):WorkflowResponse{
 return response({workflowId,...invalidRoutingRequest({},problems)},shape);
}

function commandFailure(error:unknown,workflowId:string|null|undefined,isRouting:boolean,shape:Shape):WorkflowResponse{
 const result=isRouting?{workflowId,...heldRoutingResult('activation_unverified','Verify the active configuration and installed markers.')}:commandResult({workflowId,decision:'hold',ruleId:'cooperative.error',error:(error as Error).message});
 return {exitCode:1,result:shape(result)};
}

function cooperativeCwd(cwd:unknown):asserts cwd is string{
 if(!absolute(cwd))throw Error('Absolute workspace required');
}

function writeResponse(output:Output,{result,exitCode}:WorkflowResponse){
 output.write(JSON.stringify(result)+'\n');
 return exitCode;
}

export async function executeWorkflowRequest(request:WorkflowRequest,options?:{env?:NodeJS.ProcessEnv}):Promise<WorkflowResponse>{
 let workflowId:string|null|undefined=null,isRouting=false;
 let shape=unshaped;
 try{
  if(!request||typeof request!=='object'||Array.isArray(request))throw Error('Expected workflow command');
  const {command,cwd,input,slug}=request;
  const handoffCommand=HANDOFF_RECORD_COMMANDS.find(name=>command===`handoff-record ${name}`);
  if(handoffCommand)return executeHandoffRecord(handoffCommand,request);
  isRouting=isRoutingCommand(command);
  if(!isRouting&&!isCooperativeCommand(command))throw Error('Expected workflow command');
  shape=resultShape(command);
  const env=options?.env??process.env;
  // The supervisor sets ARC_BRIDGE_CHILD for the child CLI process tree.
  if(isRouting&&env.ARC_BRIDGE_CHILD){
   return response({workflowId:null,...invalidRoutingRequest({}),message:'Routing commands are not available inside a bridge child.'},shape);
  }
  let result:Dict;
  if(isRouting){
   const parsed=routingFields(command,cwd,request.workflowId,slug);
   workflowId=parsed.workflowId;
   if(parsed.problems.length)return denyRoutingInput(workflowId,parsed.problems,shape);
   const nativeStart=command==='start-host-service';
   const objectInput=input&&typeof input==='object'&&!Array.isArray(input);
   if(!objectInput&&command!=='cleanup-dispatches')return denyRoutingInput(workflowId,[{field:'input',problem:'invalid_value',expected:'one JSON object on stdin'}],shape);
   const context={cwd:cwd as string,userHome:os.homedir(),env,workflowId,hostPlatform:input?.hostPlatform,executionEnvironment:input?.executionEnvironment};
   const keys=Object.keys(input??{}),allowed=({'routing-status':[['hostPlatform','executionEnvironment'],[]],'prepare-dispatch':[['hostPlatform','executionEnvironment','role','expectedRevision','requestId','taskId'],['allowedPaths','toolAccess','planRef','mode','finalScope']],'run-dispatch':[['hostPlatform','executionEnvironment','dispatchId','brief'],[]],observe:[['hostPlatform','executionEnvironment','dispatchId'],['waitMs','event','nativeAgentId']],resume:[['hostPlatform','executionEnvironment','dispatchId','brief'],[]],cancel:[['hostPlatform','executionEnvironment','dispatchId'],[]],'start-host-service':[['hostPlatform','executionEnvironment','dispatchId'],[]],'cleanup-dispatches':[['hostPlatform','executionEnvironment','approvalRef','dispatches'],[]]} as Record<string,string[][]>)[command];
   const missing=objectInput?allowed[0].filter(key=>!Object.hasOwn(input,key)):[];
   const unknown=keys.filter((key:string)=>!allowed[0].includes(key)&&!allowed[1].includes(key));
   const validKeys=objectInput&&!missing.length&&!unknown.length;
   const assignment=command==='prepare-dispatch'?{
    role:input.role,requestId:input.requestId,taskId:input.taskId,
    ...(Object.hasOwn(input,'allowedPaths')?{allowedPaths:input.allowedPaths}:{}),
    ...(Object.hasOwn(input,'toolAccess')?{toolAccess:input.toolAccess}:{}),
    ...(Object.hasOwn(input,'planRef')?{planRef:input.planRef}:{}),
    ...(Object.hasOwn(input,'mode')?{mode:input.mode}:{}),
    ...(Object.hasOwn(input,'finalScope')?{finalScope:input.finalScope}:{}),
   }:null;
   const observation=command==='observe'?{context,dispatchId:input.dispatchId,waitMs:input.waitMs,event:input.event,nativeAgentId:input.nativeAgentId}:null;
   if(command==='cleanup-dispatches')result=await cleanupDispatches({context,input:validKeys?input:undefined});
   else if(!validKeys){
    const invalidFields=missing.map(field=>({field,problem:'missing',expected:'required key'}));
    for(const key of unknown){
     const field=/^[A-Za-z][A-Za-z0-9_.]{0,63}$/.test(key)?key:'<unrecognized key>';
     invalidFields.push({field,problem:'not_allowed',expected:'key not accepted by this command'});
    }
    if(assignment)invalidFields.push(...assignmentProblems({context,assignment,expectedRevision:input.expectedRevision}));
    if(observation)invalidFields.push(...observationProblems({...observation,denied:true}));
    result=invalidRoutingRequest(context,invalidFields);
   }else{
    result=command==='routing-status'?await routingStatus({context})
     :assignment?await prepareRoleDispatch({context,assignment,expectedRevision:input.expectedRevision})
     :command==='run-dispatch'?await runBridgeDispatch({context,dispatchId:input.dispatchId,brief:input.brief})
     :observation?await recordRoleObservation(observation)
     :command==='resume'?await resumeRoleDispatch({context,dispatchId:input.dispatchId,brief:input.brief})
     :nativeStart?await startNativeHostServices({context,dispatchId:input.dispatchId})
     :await cancelRoleDispatch({context,dispatchId:input.dispatchId});
   }
   result={workflowId,...result};
  }else{
   workflowId=typeof request.workflowId==='string'?request.workflowId:undefined;
   validateWorkflowId(request.workflowId);
   cooperativeCwd(cwd);
   if(slug!==undefined)throw Error('Workflow commands do not accept a slug');
   if(command==='status'?input!==undefined:input===undefined)throw Error('Mutations require --input -; status takes no input');
   // Git mutations remain Orchestrator actions; reconciliation observes their results.
   result=await(command==='init'?initializeCooperativeWorkflow({cwd,workflowId,input}):runCooperativeCommand({cwd,workflowId,command,input}));
  }
  return response(result,shape);
 }catch(error){
  return commandFailure(error,workflowId,isRouting,shape);
 }
}

export async function runWorkflowCommand(args:string[],io:CommandIo={}){
 const output=io.output??process.stdout;
 const [command,...rest]=args;
 if(command==='handoff-record')return runHandoffRecordCommand(rest,io,output);
 const isRouting=isRoutingCommand(command),shape=resultShape(command),env=io.env??process.env;
 let workflowId:string|null|undefined=null;
 try{
  if(isRouting&&env.ARC_BRIDGE_CHILD)return writeResponse(output,await executeWorkflowRequest({command,cwd:undefined},{env}));
  if(!isRouting&&!isCooperativeCommand(command))return writeResponse(output,await executeWorkflowRequest({command,cwd:undefined},{env}));
  let cwd:string,workflow:unknown;
  if(isRouting){
   const parsed=routingOptions(command,rest);
   cwd=parsed.cwd;workflow=parsed.workflow;workflowId=parsed.workflowId;
   if(parsed.problems.length)return writeResponse(output,denyRoutingInput(workflowId,parsed.problems,shape));
  }else{
   const options:Dict={};
   for(let i=0;i<rest.length;i+=2){const key=rest[i];if(!['--cwd','--workflow','--input'].includes(key)||options[key]!==undefined||typeof rest[i+1]!=='string')throw Error('Invalid workflow option');options[key]=rest[i+1];}
   cwd=options['--cwd'];workflow=workflowId=options['--workflow'];
   validateWorkflowId(workflow);
   cooperativeCwd(cwd);
   if(command==='status'?options['--input']!==undefined:options['--input']!=='-')throw Error('Mutations require --input -; status takes no input');
  }
  let input:JsonInput;
  if(command!=='status'){
   const rawInput=io.input??fs.readFileSync(0,'utf8');
   try{input=JSON.parse(rawInput);}catch(error){
    if(!isRouting||!(error instanceof SyntaxError))throw error;
   }
  }
  return writeResponse(output,await executeWorkflowRequest({command,cwd,workflowId:workflow,input},{env}));
 }catch(error){
  return writeResponse(output,commandFailure(error,workflowId,isRouting,shape));
 }
}
