import nodePath from 'node:path';
import {isHostRoot} from './host-path.mjs';

export type HomeContext={userHome?:string;env?:NodeJS.ProcessEnv;cwd?:string;hostOS?:NodeJS.Platform};
export type PlatformDescriptor={
  id:string;label:string;displayOrder:number;anchorOrder:number;
  home:{env:string;resolve:(context:HomeContext)=>string};
  cli:{command:string;supportedVersions:readonly string[]|null};
  auth:{kind:string};
  models:{effortField:string};
  profile:{ext:string;standaloneName:(role:string)=>string;routingName:(role:string)=>string};
  executionEnvironments:readonly string[];
  routing:{validatePair:(model:unknown,effort:unknown)=>boolean};
  capabilities:Record<string,{state:string;reason?:string}>;
};
export type PlatformRegistry={
  platforms:readonly PlatformDescriptor[];
  platformIds:()=>readonly string[];
  getPlatform:(id:unknown)=>PlatformDescriptor|null;
  byDisplayOrder:()=>readonly PlatformDescriptor[];
  byAnchorOrder:()=>readonly PlatformDescriptor[];
  isPlatformId:(value:unknown)=>value is string;
};
export type RegistryContext={runtimePlatforms?:PlatformRegistry};
type PlatformDescriptorInput=Omit<PlatformDescriptor,'capabilities'>&{capabilities?:Record<string,{state:string;reason?:string}>};

export const CAPABILITY_KEYS = Object.freeze([
  'install', 'standalone', 'compositeRole', 'compositeHost', 'bridge',
  'nativeProfile', 'authProbe', 'catalog', 'watch',
]);

export const CAPABILITY_PREREQUISITES = Object.freeze({
  install: Object.freeze([]), nativeProfile: Object.freeze(['install']),
  catalog: Object.freeze(['install']), standalone: Object.freeze(['install', 'nativeProfile', 'catalog']),
  bridge: Object.freeze(['install', 'catalog']), compositeRole: Object.freeze(['bridge']),
  compositeHost: Object.freeze(['install', 'nativeProfile']), authProbe: Object.freeze([]), watch: Object.freeze([]),
});

function frozenCopy(value:unknown):unknown {
  if (Array.isArray(value)) return Object.freeze(value.map(frozenCopy));
  if (value && typeof value === 'object') return Object.freeze(Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, frozenCopy(entry)])));
  return value;
}

export function createPlatformRegistry(descriptors:PlatformDescriptorInput[]) {
  const ids = new Set(), anchors = new Set(), displays = new Set();
  const platforms = Object.freeze(descriptors.map(descriptor => {
    const {id, anchorOrder, displayOrder} = descriptor;
    if (ids.has(id)) throw Error(`Duplicate platform id: ${id}`);
    if (anchors.has(anchorOrder)) throw Error(`Duplicate platform anchorOrder: ${anchorOrder}`);
    if (displays.has(displayOrder)) throw Error(`Duplicate platform displayOrder: ${displayOrder}`);
    ids.add(id); anchors.add(anchorOrder); displays.add(displayOrder);
    const capabilities = Object.fromEntries(CAPABILITY_KEYS.map(key => [key, descriptor.capabilities?.[key] ?? {state: 'off'}]));
    for (const [key, prerequisites] of Object.entries(CAPABILITY_PREREQUISITES)) {
      if (capabilities[key].state !== 'verified') continue;
      for (const prerequisite of prerequisites) if (capabilities[prerequisite].state !== 'verified') throw Error(`${id} capability ${key} requires ${prerequisite}`);
    }
    return frozenCopy({...descriptor, capabilities}) as PlatformDescriptor;
  }).sort((a, b) => a.anchorOrder - b.anchorOrder));
  const byId = new Map<unknown,PlatformDescriptor>(platforms.map(platform => [platform.id, platform]));
  const platformIds = Object.freeze(platforms.map(platform => platform.id));
  const displayOrder = Object.freeze([...platforms].sort((a, b) => a.displayOrder - b.displayOrder));
  return Object.freeze({
    platforms,
    platformIds: () => platformIds,
    getPlatform: (id:unknown) => byId.get(id) ?? null,
    byDisplayOrder: () => displayOrder,
    byAnchorOrder: () => platforms,
    isPlatformId: (value:unknown):value is string => byId.has(value),
  });
}

function resolveHome(platform:string, {userHome, env = {}, cwd, hostOS = process.platform}:HomeContext = {}) {
  const path = hostOS === 'win32' ? nodePath.win32 : nodePath.posix;
  if (typeof userHome !== 'string' || !path.isAbsolute(userHome) || !userHome.trim()) throw Error('userHome must be an absolute user directory');
  userHome = path.resolve(userHome);
  if (!env || typeof env !== 'object') throw Error('env must be an environment object');
  const expand = (value:string) => value === '~' ? userHome : value.startsWith('~/') ? path.join(userHome, value.slice(2)) : value;
  let home;
  if (platform === 'codex') {
    const raw = env.CODEX_HOME;
    if (raw !== undefined && (typeof raw !== 'string' || !raw.trim())) throw Error('CODEX_HOME is empty or invalid');
    const expanded = expand(raw ?? path.join(userHome, '.codex'));
    if (path.isAbsolute(expanded)) home = path.resolve(expanded);
    else { const base = cwd ?? process.cwd(); if (typeof base !== 'string' || !path.isAbsolute(base)) throw Error('cwd must be absolute for relative CODEX_HOME'); home = path.resolve(base, expanded); }
  } else if (platform === 'grok') {
    if (env.GROK_HOME !== undefined) throw Error('GROK_HOME is not verified');
    home = path.join(userHome, '.grok');
  } else if (platform === 'gemini') {
    if (env.GEMINI_CLI_HOME !== undefined) throw Error('GEMINI_CLI_HOME is not verified');
    home = path.join(userHome, '.gemini');
  } else {
    home = path.join(userHome, '.claude'); const raw = env.CLAUDE_CONFIG_DIR;
    if (raw !== undefined && (typeof raw !== 'string' || !raw.trim() || !path.isAbsolute(expand(raw)) || path.resolve(expand(raw)) !== home)) throw Error('CLAUDE_CONFIG_DIR must select the default ~/.claude directory');
  }
  if (home === '/' || home === userHome || (hostOS === 'win32' && home.toLowerCase() === userHome.toLowerCase()) || (hostOS === 'win32' && isHostRoot(home, 'win32'))) throw Error('Target home must not be the filesystem or user-home root');
  return home;
}

const validText = (value:unknown):value is string => typeof value === 'string' && value.length > 0 && value === value.trim() && !/[\p{Cc}\u2028\u2029]/u.test(value);
const verifiedCapabilities = Object.fromEntries(CAPABILITY_KEYS.map(key => [key, {state: 'verified'}]));

export const DEFAULT_PLATFORM_REGISTRY = createPlatformRegistry([
  {
    id: 'codex', label: 'Codex', displayOrder: 1, anchorOrder: 1,
    home: {env: 'CODEX_HOME', resolve: context => resolveHome('codex', context)},
    cli: {command: 'codex', supportedVersions: null},
    auth: {kind: 'codex-refresh'},
    models: {effortField: 'model_reasoning_effort'},
    profile: {
      ext: 'toml',
      standaloneName: role => role,
      routingName: role => `arc_routing_${role.slice(4)}`,
    },
    executionEnvironments: ['codex-cli', 'codex-desktop'],
    routing: {validatePair: (model, effort) => validText(model) && validText(effort)},
    capabilities: verifiedCapabilities,
  },
  {
    id: 'claude', label: 'Claude', displayOrder: 0, anchorOrder: 0,
    home: {env: 'CLAUDE_CONFIG_DIR', resolve: context => resolveHome('claude', context)},
    cli: {command: 'claude', supportedVersions: null},
    auth: {kind: 'cli-status-json'},
    models: {effortField: 'effort'},
    profile: {
      ext: 'md',
      standaloneName: role => `arc-${role.slice(4)}`,
      routingName: role => `arc-routing-${role.slice(4)}`,
    },
    executionEnvironments: ['claude-cli', 'claude-desktop'],
    routing: {validatePair: (model, effort) => validText(model) && validText(effort) && /^[A-Za-z0-9][A-Za-z0-9._:/@+\-]*$/.test(model) && ['low', 'medium', 'high', 'xhigh', 'max'].includes(effort)},
    capabilities: verifiedCapabilities,
  },
  {
    id: 'gemini', label: 'Gemini', displayOrder: 2, anchorOrder: 2,
    home: {env: 'GEMINI_CLI_HOME', resolve: context => resolveHome('gemini', context)},
    cli: {command: 'gemini', supportedVersions: null},
    auth: {kind: 'none'},
    models: {effortField: 'effort'},
    profile: {
      ext: 'md',
      standaloneName: role => `arc-${role.slice(4)}`,
      routingName: role => `arc-routing-${role.slice(4)}`,
    },
    executionEnvironments: ['gemini-cli'],
    routing: {validatePair: (model, effort) => validText(model) && /^[A-Za-z0-9][A-Za-z0-9._:/@+\-]*$/.test(model) && effort === 'default'},
    capabilities: {install: {state: 'verified'}, nativeProfile: {state: 'verified'}, catalog: {state: 'verified'}, standalone: {state: 'verified'}, bridge: {state: 'verified'}, compositeRole: {state: 'verified'}, ...Object.fromEntries(Object.entries({
      compositeHost: 'composite host not verified',
      authProbe: 'no official auth status command', watch: 'watch support out of scope',
    }).map(([key, reason]) => [key, {state: 'off', reason}]))},
  },
  {
    id: 'grok', label: 'Grok', displayOrder: 3, anchorOrder: 3,
    home: {env: 'GROK_HOME', resolve: context => resolveHome('grok', context)},
    cli: {command: 'grok', supportedVersions: null},
    auth: {kind: 'none'},
    models: {effortField: 'effort'},
    profile: {
      ext: 'md',
      standaloneName: role => `arc-${role.slice(4)}`,
      routingName: role => `arc-routing-${role.slice(4)}`,
    },
    executionEnvironments: ['grok-cli'],
    routing: {validatePair: (model, effort) => validText(model) && /^[A-Za-z0-9][A-Za-z0-9._:/@+\-]*$/.test(model) && effort === 'default'},
    capabilities: {install: {state: 'verified'}, nativeProfile: {state: 'verified'}, catalog: {state: 'verified'}, standalone: {state: 'verified'}, bridge: {state: 'verified'}, compositeRole: {state: 'verified'}, compositeHost: {state: 'verified'}, ...Object.fromEntries(Object.entries({
      authProbe: 'no official auth status command',
      watch: 'watch support out of scope',
    }).map(([key, reason]) => [key, {state: 'off', reason}]))},
  },
]);

export const RUNTIME_PLATFORMS = DEFAULT_PLATFORM_REGISTRY.platforms;
export const {platformIds, getPlatform, byDisplayOrder, byAnchorOrder, isPlatformId} = DEFAULT_PLATFORM_REGISTRY;
export const runtimeRegistryOf = (context?:RegistryContext|null) => context?.runtimePlatforms ?? DEFAULT_PLATFORM_REGISTRY;
export const standaloneProfileFile = (descriptor:PlatformDescriptor, role:string) => `arc-${role.slice(4)}.${descriptor.profile.ext}`;
export const routingProfileFile = (descriptor:PlatformDescriptor, role:string) => `arc-routing-${role.slice(4)}.${descriptor.profile.ext}`;
