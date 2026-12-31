import {currentOwner, isOwnedByCurrentUser, mkdirPrivate, openDirectoryNoFollowSync, openNoFollow, fstatIdentity} from './host-native.mjs';
import path from 'node:path';
import {closeSync, constants} from 'node:fs';
import {randomUUID} from 'node:crypto';
import fsp from 'node:fs/promises';
import {isDeepStrictEqual} from 'node:util';
import {resolveWorktree} from './role-observe.mjs';
import {arcTempRoot, hostDirFor, hostServicePreflight} from './host-service.mjs';
import type {TempOptions} from './host-service.mjs';
import type {RoutingPolicy} from './role-dispatch-policy.mjs';
import type {Stats} from 'node:fs';

// Tool access request JSON (network, domains, unixSockets, paths, services, envPresets) and the grants derived from it; validateToolAccess checks the fields before use.
type Dict=Record<string,any>;
type FsIo=typeof fsp;
type Homes=Record<string,string>;
type PathEntry={path:string;kind:string};
type HostPathDefinition={env:string|null;default:string|Record<string,string>};
type GatePolicy=(RoutingPolicy&{toolAccessGates?:Record<string,Record<string,string>>})|null;
type PreflightContext={grants:Dict;userHome:string;homes:Homes;env?:NodeJS.ProcessEnv;worktree:string;io:FsIo};
type OwnershipOptions = NonNullable<Parameters<typeof mkdirPrivate>[2]> & NonNullable<Parameters<typeof openNoFollow>[3]>
  & NonNullable<Parameters<typeof isOwnedByCurrentUser>[1]>;
type ScratchCleanup={artifactDir?:string;fallbackDir?:string;quarantineKey?:string};
type EvidenceLimits={totalBytes:number;fileBytes:number;entries:number;depth:number};
type Identity={dev:number|bigint;ino:number|bigint};
type EntryStat=Omit<Stats,'dev'|'ino'>&Identity;
type Adapter={
  scratchRoot:null|((value:{id8:string;uid:number|string;platform?:NodeJS.Platform;temp?:TempOptions})=>string);scratchParent:null|((value:{uid:number|string;platform?:NodeJS.Platform;temp?:TempOptions})=>string|null);
  extraMechanisms:(grants:Dict,hostOs:NodeJS.Platform)=>string[];preflight:Array<(context:PreflightContext,options?:Dict)=>unknown>;
  gates:Record<string,string>;conditions:Record<string,string>;win32Mechanisms?:readonly string[];
};

function deepFreeze<T extends object>(value:T):Readonly<T> {
  for (const child of Object.values(value)) {
    if (child !== null && typeof child === 'object') deepFreeze(child);
  }
  return Object.freeze(value);
}

export const DEFAULT_TOOL_ACCESS = deepFreeze({
  network: 'loopback', domains: [], unixSockets: [], paths: [], services: [], envPresets: [],
});
// 2026-12-13 실측: dotnet preset 사용 시 Codex가 api.nuget.org 접속 차단으로 명령 종료(2/2). 후속 F1
export const DEFAULT_EXCLUDED_ENV_PRESETS = Object.freeze(['dotnet']);

export function defaultToolAccess({role, route}:{role:string;route:string}) {
  if (role !== 'arc_implementer' && role !== 'arc_tester') return {reason: 'role_excluded'};
  if (route !== 'bridge') return {reason: 'route_native'};
  return {access: DEFAULT_TOOL_ACCESS};
}

export const TOOL_ACCESS_KEYS = Object.freeze(['network', 'domains', 'unixSockets', 'paths', 'services', 'envPresets']);
export const TOOL_ACCESS_SERVICES = Object.freeze([
  'browser-cdp', 'browser-playwright-chromium', 'browser-playwright-firefox', 'browser-playwright-webkit',
]);
export const ALWAYS_ENV_PRESETS = Object.freeze(['base', 'caches']);
export const REQUESTABLE_ENV_PRESETS = Object.freeze(['bundler', 'cargo', 'ci', 'daemon-off', 'deno', 'dotnet', 'go', 'gradle', 'maven', 'pnpm', 'poetry', 'polling', 'uv']);
export const TOOL_PATHS: Readonly<Record<string,string>> = Object.freeze({});
export const TOOL_UNIX_SOCKETS: Readonly<Record<string,string>> = Object.freeze({});

export const TOOL_ENV_PRESETS = deepFreeze<Record<string,Record<string,string>>>({
  base: {
    TMPDIR: '<S>/tmp', XDG_CACHE_HOME: '<S>/cache/xdg', GIT_TERMINAL_PROMPT: '0', DO_NOT_TRACK: '1',
    NEXT_TELEMETRY_DISABLED: '1', NPM_CONFIG_UPDATE_NOTIFIER: 'false', HOMEBREW_NO_AUTO_UPDATE: '1',
    HOMEBREW_NO_ANALYTICS: '1', AGENT_BROWSER_NO_VERSION_CHECK: '1', AGENT_BROWSER_SOCKET_DIR: '<S>/sock',
    ARC_SCRATCH_DIR: '<S>', ARC_EVIDENCE_DIR: '<S>/evidence', ARC_HOST_SERVICES_FILE: '<S>/services.json',
  },
  caches: {
    npm_config_cache: '<S>/cache/npm', PYTHONPYCACHEPREFIX: '<S>/cache/pyc', UV_CACHE_DIR: '<S>/cache/uv',
    YARN_CACHE_FOLDER: '<S>/cache/yarn', PIP_CACHE_DIR: '<S>/cache/pip', POETRY_CACHE_DIR: '<S>/cache/poetry',
    GOCACHE: '<S>/cache/go-build', HOMEBREW_CACHE: '<S>/cache/brew',
  },
  ci: {CI: '1', NO_COLOR: '1', PIP_NO_INPUT: '1'},
  'daemon-off': {NX_DAEMON: 'false', GRADLE_OPTS: '-Dorg.gradle.daemon=false'},
  polling: {
    CHOKIDAR_USEPOLLING: '1', WATCHPACK_POLLING: 'true',
    TSC_WATCHFILE: 'DynamicPriorityPolling', TSC_WATCHDIRECTORY: 'DynamicPriorityPolling',
  },
  gradle: {GRADLE_USER_HOME: '<S>/cache/gradle', GRADLE_RO_DEP_CACHE: '<H:gradle>/caches'},
  maven: {
    MAVEN_OPTS: '-Dmaven.repo.local=<S>/cache/m2 -Dmaven.repo.local.tail=<H:m2>/repository',
    MAVEN_USER_HOME: '<S>/cache/maven',
  },
  go: {GOFLAGS: '-mod=readonly', GOPROXY: 'off', GOTOOLCHAIN: 'local'},
  cargo: {CARGO_HOME: '<S>/cache/cargo', CARGO_NET_OFFLINE: 'true'},
  dotnet: {
    DOTNET_CLI_HOME: '<S>/cache/dotnet', NUGET_PACKAGES: '<H:nuget>', NUGET_HTTP_CACHE_PATH: '<S>/cache/nuget-http',
    DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_NOLOGO: '1', DOTNET_SKIP_FIRST_TIME_EXPERIENCE: '1', MSBUILDDISABLENODEREUSE: '1',
  },
  bundler: {BUNDLE_USER_CACHE: '<S>/cache/bundle', BUNDLE_USER_PLUGIN: '<S>/cache/bundle-plugin', GEM_SPEC_CACHE: '<S>/cache/gem-spec'},
  deno: {DENO_DIR: '<S>/cache/deno', DENO_NO_UPDATE_CHECK: '1', DENO_NO_PROMPT: '1'},
  pnpm: {
    COREPACK_HOME: '<S>/cache/corepack', COREPACK_ENABLE_NETWORK: '0', COREPACK_ENABLE_AUTO_PIN: '0',
    COREPACK_ENABLE_DOWNLOAD_PROMPT: '0', XDG_STATE_HOME: '<S>/state',
  },
  poetry: {POETRY_NO_INTERACTION: '1', PYTHON_KEYRING_BACKEND: 'keyring.backends.null.Keyring'},
  uv: {UV_OFFLINE: '1', UV_FROZEN: '1', UV_PYTHON_DOWNLOADS: 'never'},
});

export const TOOL_HOST_PATHS = deepFreeze<Record<string,HostPathDefinition>>({
  gradle: {env: 'GRADLE_USER_HOME', default: '~/.gradle'},
  m2: {env: null, default: '~/.m2'},
  cargo: {env: 'CARGO_HOME', default: '~/.cargo'},
  nuget: {env: 'NUGET_PACKAGES', default: '~/.nuget/packages'},
  corepack: {env: 'COREPACK_HOME', default: '~/.cache/node/corepack'},
  'poetry-venvs': {env: 'POETRY_VIRTUALENVS_PATH', default: {darwin: '~/Library/Caches/pypoetry/virtualenvs', linux: '~/.cache/pypoetry/virtualenvs'}},
  deno: {env: 'DENO_DIR', default: {darwin: '~/Library/Caches/deno', linux: '~/.cache/deno'}},
});
const SHIM_HOST_PATH_IDS = deepFreeze<Record<string,string[]>>({gradle: ['gradle'], maven: ['m2'], cargo: ['cargo']});
export const OPTIONAL_SHIM_HOST_PATH_IDS = deepFreeze<Record<string,string[]>>({pnpm: ['corepack'], poetry: ['poetry-venvs'], deno: ['deno']});
export const TOOL_ENV_PRESET_NETWORK: Readonly<Record<string,string>> = Object.freeze({gradle: 'loopback', dotnet: 'loopback'});

const dir = (path:string) => ({path, kind: 'dir'});
const file = (path:string) => ({path, kind: 'file'});
const externalReads = [
  dir('~/.ssh'), dir('~/.aws'), dir('~/.config/gh'), dir('~/.config/gcloud'), file('~/.npmrc'),
  file('~/.netrc'), dir('~/.docker'), dir('~/.kube'), dir('~/.gnupg'), file('~/.gitconfig'), dir('<cli-homes>'),
  file('~/.gradle/gradle.properties'), file('~/.m2/settings.xml'), file('~/.m2/settings-security.xml'),
  file('~/.cargo/credentials.toml'), file('~/.cargo/credentials'), file('~/.nuget/NuGet/NuGet.Config'),
  file('~/.gem/credentials'), file('~/.bundle/config'),
  file('~/Library/Application Support/pypoetry/auth.toml'), file('~/.config/pypoetry/auth.toml'),
  file('~/Library/Preferences/pnpm/rc'), file('~/.config/pnpm/rc'), dir('~/.local/share/uv/credentials'),
];
export const FORBIDDEN = deepFreeze({
  write: [
    dir('<wt>/.git'), dir('<wt>/.codex'), ...externalReads,
    file('~/.zshrc'), file('~/.zprofile'), file('~/.zshenv'), file('~/.bashrc'), file('~/.bash_profile'), file('~/.profile'),
    dir('~/Library/LaunchAgents'), dir('~/Library/Keychains'),
    dir('~/.gradle/init.d'), dir('~/.cargo/bin'), dir('~/.rustup'), dir('~/.sbt'), dir('~/.nuget/NuGet'),
    file('~/.gradle/init.gradle'), file('~/.gradle/init.gradle.kts'), file('~/.mavenrc'),
    file('~/.cargo/config.toml'), file('~/.gemrc'),
    dir('~/Library/Application Support/pypoetry'), dir('~/.config/pypoetry'), dir('~/.config/uv'),
    dir('~/Library/Preferences/pnpm'), dir('~/.config/pnpm'),
  ],
  sockets: ['/var/run/docker.sock', '~/.docker', '~/.colima', '$SSH_AUTH_SOCK', '~/.gnupg'],
  readWhenExternal: externalReads,
  envWhenExternal: [
    '*TOKEN*', '*SECRET*', '*PASSWORD*', '*PASSWD*', '*API_KEY*', '*ACCESS_KEY*', '*PRIVATE_KEY*', '*CREDENTIAL*',
    'AWS_*', 'GH_*', 'GITHUB_*', 'SSH_AUTH_SOCK', 'GPG_AGENT_INFO',
  ],
});

const isNormalizedAbsolute = (value:unknown):value is string => typeof value === 'string' && path.isAbsolute(value) && path.resolve(value) === value;

function uniquePathEntries(entries:PathEntry[]) {
  const seen = new Set();
  return entries.filter(({path, kind}) => {
    const key = JSON.stringify([path, kind]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function resolveForbidden({worktree, userHome, homes, env}:{worktree:string;userHome:string;homes:Homes;env?:NodeJS.ProcessEnv}) {
  const resolvePath = (value:string) => {
    if (value.startsWith('<wt>/')) return path.resolve(worktree, value.slice(5));
    if (value.startsWith('~/')) return path.resolve(userHome, value.slice(2));
    return path.resolve(worktree, value);
  };
  const resolveEntries = (entries:PathEntry[]) => entries.flatMap(({path, kind}) =>
    (path === '<cli-homes>' ? Object.values(homes) : [path]).map(value => ({path: resolvePath(value), kind})));
  const hostPaths = resolveHostPaths({env, userHome});
  const gradle = typeof hostPaths.gradle === 'string' && path.isAbsolute(hostPaths.gradle) ? path.resolve(hostPaths.gradle) : null;
  const cargo = typeof hostPaths.cargo === 'string' && path.isAbsolute(hostPaths.cargo) ? path.resolve(hostPaths.cargo) : null;
  const movedReads = [], movedWrites = [];
  if (gradle) {
    movedReads.push(file(path.join(gradle, 'gradle.properties')));
    movedWrites.push(dir(path.join(gradle, 'init.d')), file(path.join(gradle, 'init.gradle')), file(path.join(gradle, 'init.gradle.kts')));
  }
  if (cargo) {
    movedReads.push(file(path.join(cargo, 'credentials.toml')), file(path.join(cargo, 'credentials')));
    movedWrites.push(file(path.join(cargo, 'config.toml')), dir(path.join(cargo, 'bin')));
  }
  const sockets = FORBIDDEN.sockets.flatMap(value => value === '$SSH_AUTH_SOCK' ? (env?.SSH_AUTH_SOCK ? [env.SSH_AUTH_SOCK] : []) : [value]);
  return {
    write: uniquePathEntries([...resolveEntries(FORBIDDEN.write), ...movedReads, ...movedWrites]),
    sockets: sockets.map(resolvePath),
    readWhenExternal: uniquePathEntries([...resolveEntries(FORBIDDEN.readWhenExternal), ...movedReads]),
    envWhenExternal: [...FORBIDDEN.envWhenExternal],
  };
}

const writingGates = {
  // Codex 0.170.0 / Claude 2.1.327, 2026-11-24, T0·T0b SX3, SC0·SC2
  scratch: 'pass',
  // Codex 0.170.0 / Claude 2.1.327, 2026-11-24, T0·T0b SX3, SC2, B4
  'env.base': 'pass',
  'env.caches': 'pass',
  // Codex 0.170.0 / Claude 2.1.327, 2026-11-24, T0·T0b SX3, SC2, B9 (mechanism only)
  'env.ci': 'pass',
  'env.daemon-off': 'pass',
  'env.polling': 'pass',
  'env.gradle': 'unmeasured',
  'env.maven': 'unmeasured',
  'env.go': 'unmeasured',
  'env.cargo': 'unmeasured',
  'env.dotnet': 'unmeasured',
  'env.bundler': 'unmeasured',
  'env.deno': 'unmeasured',
  'env.pnpm': 'unmeasured',
  'env.poetry': 'unmeasured',
  'env.uv': 'unmeasured',
  // Codex 0.170.0 / Claude 2.1.327, 2026-11-24, T0·T0b SX1, SC1, B3
  'network.loopback': 'pass',
  // Codex 0.170.0 / Claude 2.1.327, 2026-11-24, T0·T0b SX4, SC3, B5
  'unixSockets.scratch': 'pass',
  'unixSockets.registered': 'pass',
  // Codex 0.170.0 / Claude 2.1.327, 2026-11-24, T0·T0b B13
  paths: 'pass',
  // Codex 0.170.0 / Claude 2.1.327, 2026-11-24, T0·T0b B2, B6, B7
  'network.domains': 'conditional',
  // Codex 0.170.0 / Claude 2.1.327, 2026-11-24, T0·T0b SX1
  'network.full': 'held',
  // Chrome 158.0.8127.37, 2026-11-24, MI-A
  'service.browser-cdp': 'conditional',
  // Playwright 1.65.2 / Chromium headless shell 1255, 2026-12-03, MI-B
  'service.browser-playwright-chromium': 'conditional',
  // Chrome 158.0.8127.37, 2026-11-24, MI-B
  'service.browser-playwright-firefox': 'held',
  'service.browser-playwright-webkit': 'held',
};
const uniformGates = (state:string) => Object.fromEntries(Object.keys(writingGates).map(mechanism => [mechanism, state]));

const playwrightChromiumCondition = 'home and ~/Library reads denied except the Chromium bundle and global Playwright package directories and the Node executable file (MI-B); additional reads allowed: metadata-only reads of home ancestor directories of allowed paths (D-f); files outside home such as /etc remain readable through file://; the browser can reach every host loopback port; the wsEndpoint has a GUID path but no authentication; the server Playwright version must match the measured major.minor (mismatch holds at preflight) and the client must use the same major.minor (a client mismatch fails at connect)';
const playwrightUnmeasuredCondition = 'not measured (chromium only scope)';
const browserConditions = {
  'service.browser-cdp': 'home and ~/Library reads denied (MI-A); files outside home such as /etc remain readable through file://; concurrent loopback dispatches can connect to the unauthenticated CDP port (R-1); Linux: Landlock allowlist denies home and other unlisted paths; seccomp denies all sockets except NETLINK_ROUTE, AF_UNIX stream/seqpacket creation and socketpair, and denies every connect() inside the browser; the host relay exposes an unauthenticated loopback CDP port that rejects requests with an Origin header or a foreign Host (R-1). Windows: held (isolation_unavailable).',
  'service.browser-playwright-chromium': playwrightChromiumCondition,
  'service.browser-playwright-firefox': playwrightUnmeasuredCondition,
  'service.browser-playwright-webkit': playwrightUnmeasuredCondition,
};

function configHasEntry(config:string, section:RegExp, entry:RegExp) {
  // The installed runtime has no TOML parser. Match both tokens anywhere outside comments.
  // A multiline string may end with up to two quotes of its own, so it closes with three to five.
  const uncommented = config.replace(/("""(?:\\[\s\S]|"{1,2}(?!")|[^"\\])*"{3,5}|'''(?:'{1,2}(?!')|[^'])*'{3,5}|"(?:[^"\\\r\n]|\\.)*"|'[^'\r\n]*')|#[^\r\n]*/g, (_match, quoted) => {
    if (!quoted) return '';
    if (!quoted.startsWith('"')) return quoted;
    return quoted.replace(/\\(?:x([\da-fA-F]{2})|u([\da-fA-F]{4})|U([\da-fA-F]{8})|.)/g, (escape:string, ...digits:Array<string|undefined>) => {
      const hex = digits.slice(0, 3).find(Boolean);
      return hex ? String.fromCodePoint(Number.parseInt(hex, 16)) : escape;
    });
  });
  return section.test(uncommented) && entry.test(uncommented);
}

async function codexUserProfileConflict({grants, worktree, homes, io}:PreflightContext) {
  if (!grants.mechanisms.includes('codexProfile')) return null;
  const hold = 'permission_scope_unverified';
  if (typeof worktree !== 'string') return hold;
  try {
    // Prepare receives the caller's cwd, which can be below the worktree root.
    const {realpath} = await resolveWorktree(worktree);
    const configs = [path.join(homes.codex, 'config.toml'), path.join(realpath!, '.codex', 'config.toml')];
    for (const filename of configs) {
      let config;
      try { config = await io.readFile(filename, 'utf8'); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
        return hold;
      }
      // Codex merges a trusted config into a profile of the same name; Windows dispatches use arc_bridge_<32 hex digits>.
      if (configHasEntry(config, /(?<![\w-])permissions(?![\w-])/, /(?<![\w-])arc_bridge(?:_[0-9a-f]{32})?(?![\w-])/)) return hold;
      if (grants.network === 'domains' && configHasEntry(config,
        /(?<![\w-])shell_environment_policy(?![\w-])/, /(?<![\w-])exclude(?![\w-])/)) return hold;
    }
  } catch { return hold; }
  return null;
}

async function claudeAllowWriteDirsExist({grants, io}:PreflightContext, {toolPaths = TOOL_PATHS}:{toolPaths?:Readonly<Record<string,string>>} = {}) {
  const hold = 'permission_scope_unverified';
  for (const id of grants.paths) {
    if (!Object.hasOwn(toolPaths, id)) return hold;
    try {
      if (!(await io.lstat(toolPaths[id])).isDirectory()) return hold;
    } catch { return hold; }
  }
  return null;
}

// The one place that joins a scratch name onto the OS-specific Temp root.
const scratchPathIn = (platform:NodeJS.Platform, temp:TempOptions|undefined, name:string) =>
  path[platform === 'win32' ? 'win32' : 'posix'].join(arcTempRoot(platform, temp), name);
const noAdapter: Omit<Adapter,'gates'> = {scratchRoot: null, scratchParent: null, extraMechanisms: () => [], preflight: [], conditions: {}};
// Windows needs no folder between: its Temp already belongs to one user.
const claudeScratchParent = ({uid, platform = process.platform, temp}:{uid:number|string;platform?:NodeJS.Platform;temp?:TempOptions}) =>
  platform === 'win32' ? null : platform === 'linux' ? scratchPathIn(platform, temp, `claude-${uid}`) : `/private/tmp/claude-${uid}`;
const toolchainConditions = {
  'env.gradle': 'host caches must be pre-warmed (extracted wrapper distribution with its .ok marker, dependencies in the host Gradle caches); run with --offline; host gradle.properties, init.d and init scripts are not applied; Gradle needs network loopback, also with --no-daemon (G1c); scratch gradle.properties sets org.gradle.vfs.watch=false and kotlin.compiler.execution.strategy=in-process (vfs.watch=false suppresses the FSEvents watcher warning; Kotlin JVM plugin builds measured, G1b-K)',
  'env.maven': 'host caches must be pre-warmed (dependencies and plugins in the host ~/.m2/repository; wrapper distributions extracted under ~/.m2/wrapper/dists in bin or only-script layout); Maven 3.9+ (maven.repo.local.tail); run with -o; host settings.xml, settings-security.xml and .mavenrc are not applied',
  'env.go': 'all modules must already be in the host module cache with a complete go.sum; GOPROXY=off, -mod=readonly and GOTOOLCHAIN=local are set',
  'env.cargo': 'crates must already be cached in the host registry; run with --offline; host Cargo config.toml and credentials are not applied',
  'env.dotnet': 'packages must already be restored on the host; run with --no-restore; host NuGet.Config is not applied; needs network loopback (the vstest runner talks to the test host over loopback)',
  'env.bundler': 'gems must already be installed on the host (bundle install is host-only)',
  'env.deno': 'dependencies must already be cached in the host DENO_DIR or vendored; run with --cached-only; measured on macOS only',
  'env.pnpm': 'node_modules must already be installed on the host (pnpm install is host-only); corepack runs offline from the host corepack cache; host pnpm rc is not applied',
  'env.poetry': 'the project virtualenv must already exist on the host (poetry install is host-only), as in-project .venv or in the default host virtualenvs directory created from the same project path; host poetry config is not read; keyring is disabled; measured on macOS only',
  'env.uv': 'the project environment must already be synced on the host (uv sync is host-only); offline and frozen',
};

// The only non-service mechanisms a Windows bridge may use; every other one is unmeasured there.
const win32Mechanisms = [
  'scratch', 'env.base', 'env.caches', 'env.ci', 'env.daemon-off', 'env.polling', 'network.loopback', 'unixSockets.scratch', 'codexProfile',
];

export const TOOL_ACCESS_ADAPTERS = deepFreeze<Record<string,Adapter>>({
  codex: {
    ...noAdapter,
    win32Mechanisms,
    gates: {
      ...writingGates,
      // Codex 0.170.0, 2026-11-24, MI-1, MI-3
      codexProfile: 'conditional',
      // Codex 0.170.0, 2026-11-24, MI-9
      'network.domains': 'conditional',
      // Codex 0.174.0, 2026-12-08, G1b-K
      // Codex 0.174.0, 2026-12-08, G1c
      'env.gradle': 'conditional',
      // Codex 0.174.0, 2026-12-08, G2r
      'env.maven': 'conditional',
      // Codex 0.174.0, 2026-12-08, G3
      'env.go': 'conditional',
      // Codex 0.174.0, 2026-12-08, G4
      'env.cargo': 'conditional',
      // Codex 0.174.0, 2026-12-08, G5
      'env.dotnet': 'conditional',
      // Codex 0.174.0, 2026-12-08, G6
      'env.bundler': 'conditional',
      // Codex 0.174.0, 2026-12-08, G7a
      'env.deno': 'conditional',
      // Codex 0.174.0, 2026-12-08, G9
      'env.pnpm': 'conditional',
      // Codex 0.174.0, 2026-12-08, G10
      'env.poetry': 'conditional',
      // Codex 0.174.0, 2026-12-08, G11
      'env.uv': 'conditional',
    },
    conditions: {
      ...browserConditions,
      ...toolchainConditions,
      codexProfile: 'profile mode requires worktree .git and .codex read entries (verified by MI-1/MI-3)',
      'network.domains': 'tools that ignore the network proxy (for example npm) fail (B2); external read denials verified by MI-9',
    },
    scratchRoot: ({id8, platform = process.platform, temp}) => scratchPathIn(platform, temp, `arc-bridge-${id8}`),
    extraMechanisms: (grants, hostOs) => (hostOs === 'win32' || grants.network !== null || grants.paths.length || grants.unixSockets.length) ? ['codexProfile'] : [],
    preflight: [codexUserProfileConflict, checkHostServices, hostPathPreflight],
  },
  claude: {
    ...noAdapter,
    win32Mechanisms,
    gates: {
      ...writingGates,
      // Claude 2.1.327, 2026-11-24, MI-5
      'network.loopback': 'pass',
      // Claude 2.1.327, 2026-11-24, MI-6
      // Claude 2.1.327, 2026-11-24, MI-7
      // Claude 2.1.327, 2026-11-24, MI-9
      'network.domains': 'conditional',
      // Claude 2.1.337, 2026-12-08, G1b-K
      // Claude 2.1.337, 2026-12-08, G1
      'env.gradle': 'conditional',
      // Claude 2.1.337, 2026-12-08, G2r
      'env.maven': 'conditional',
      // Claude 2.1.337, 2026-12-08, G3
      'env.go': 'conditional',
      // Claude 2.1.337, 2026-12-08, G4
      'env.cargo': 'conditional',
      // Claude 2.1.337, 2026-12-08, G5
      'env.dotnet': 'conditional',
      // Claude 2.1.337, 2026-12-08, G6
      'env.bundler': 'conditional',
      // Claude 2.1.337, 2026-12-08, G7a
      'env.deno': 'conditional',
      // Claude 2.1.337, 2026-12-08, G9
      'env.pnpm': 'conditional',
      // Claude 2.1.337, 2026-12-08, G10
      'env.poetry': 'conditional',
      // Claude 2.1.337, 2026-12-08, G11
      'env.uv': 'conditional',
    },
    conditions: {
      ...browserConditions,
      ...toolchainConditions,
      'network.domains': 'tools that ignore the network proxy (for example npm) fail (B2); Read tool denial verified by MI-7, directory denyRead by MI-9',
    },
    scratchRoot: ({id8, uid, platform = process.platform, temp}) => {
      const parent = claudeScratchParent({uid, platform, temp}), name = `arc-bridge-${id8}`;
      return parent === null ? scratchPathIn(platform, temp, name) : `${parent}/${name}`;
    },
    scratchParent: claudeScratchParent,
    preflight: [claudeAllowWriteDirsExist, checkHostServices, hostPathPreflight],
  },
  grok: {...noAdapter, gates: uniformGates('unmeasured')},
  gemini: {...noAdapter, gates: uniformGates('held')},
});

function checkHostServices({grants, userHome, env, io}:PreflightContext) {
  return hostServicePreflight({services: grants.services ?? [], userHome, env, io});
}

function mechanismView(field:'gates'|'conditions') {
  const view: Record<string,Record<string,string>> = {};
  for (const [platform, adapter] of Object.entries(TOOL_ACCESS_ADAPTERS)) {
    for (const [mechanism, value] of Object.entries(adapter[field])) {
      (view[mechanism] ??= {})[platform] = value;
    }
  }
  return deepFreeze(view);
}

export const TOOL_ACCESS_GATES = mechanismView('gates');
export const TOOL_ACCESS_CONDITIONS = mechanismView('conditions');

function gateFor(mechanism:string, platform:string, overrides?:Record<string,Record<string,string>>, hostOs:NodeJS.Platform = process.platform) {
  const measured = hostOs === 'win32' ? TOOL_ACCESS_ADAPTERS[platform]?.win32Mechanisms : undefined;
  if (measured && !mechanism.startsWith('service.') && !measured.includes(mechanism)) return 'unmeasured';
  return overrides == null ? TOOL_ACCESS_ADAPTERS[platform]?.gates?.[mechanism] : overrides[mechanism]?.[platform];
}

export const TOOL_ENV_PRESET_MARKERS = Object.freeze({
  gradle: new Set(['gradlew', 'build.gradle', 'build.gradle.kts', 'settings.gradle', 'settings.gradle.kts']),
  maven: new Set(['pom.xml', 'mvnw']),
  go: new Set(['go.mod']),
  cargo: new Set(['Cargo.toml']),
  dotnet: Object.freeze(['.csproj', '.fsproj', '.sln']),
  bundler: new Set(['Gemfile']),
  deno: new Set(['deno.json', 'deno.jsonc']),
  pnpm: new Set(['pnpm-lock.yaml', 'pnpm-workspace.yaml']),
  poetry: new Set(['poetry.lock']),
  uv: new Set(['uv.lock']),
});

export function markerPreset(name:string) {
  for (const [preset, markers] of Object.entries(TOOL_ENV_PRESET_MARKERS)) {
    if (markers instanceof Set ? markers.has(name) : markers.some(suffix => name.endsWith(suffix))) return preset;
  }
  return null;
}

export function defaultEnvPresetCandidates({platform, markers, policy, hostOs = process.platform}:{platform:string;markers:Array<{envPreset:string}>;policy?:GatePolicy;hostOs?:NodeJS.Platform}) {
  const presets = [...new Set(markers.map(({envPreset}) => envPreset))].sort();
  return presets.filter(preset => {
    if (DEFAULT_EXCLUDED_ENV_PRESETS.includes(preset)) return false;
    const gate = gateFor(`env.${preset}`, platform, policy?.toolAccessGates, hostOs);
    return gate === 'pass' || gate === 'conditional';
  });
}

export function suggestToolAccess({platform, baseAccess, markers, policy, hostOs = process.platform}:{platform:string;baseAccess?:Dict|null;markers:Array<{envPreset:string;path:string}>;policy?:GatePolicy;hostOs?:NodeJS.Platform}) {
  const access = baseAccess ?? {network: null, domains: [], unixSockets: [], paths: [], services: [], envPresets: []};
  const missingEnvPresets = [], unavailable = [];
  const presets = [...new Set(markers.map(({envPreset}) => envPreset))].sort();
  for (const envPreset of presets) {
    if (access.envPresets.includes(envPreset)) continue;
    const gate = gateFor(`env.${envPreset}`, platform, policy?.toolAccessGates, hostOs) ?? 'unmeasured';
    if (gate === 'pass' || gate === 'conditional') missingEnvPresets.push(envPreset);
    else unavailable.push({envPreset, gate});
  }
  if (!missingEnvPresets.length && !unavailable.length) return null;
  const network = access.network ?? missingEnvPresets.map(preset => TOOL_ENV_PRESET_NETWORK[preset]).find(Boolean) ?? null;
  const toolAccess = missingEnvPresets.length
    ? {...access, network, envPresets: [...access.envPresets, ...missingEnvPresets].sort()}
    : null;
  return {
    markers: [...markers].sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0),
    missingEnvPresets, toolAccess, unavailable,
  };
}

const domainPattern = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;
const internalDomain = /\.(?:localhost|local|internal|home\.arpa)$/;
export const isValidDomain = (name:unknown) => typeof name === 'string' && domainPattern.test(name) && !internalDomain.test(name);

const roleAccess = deepFreeze<Record<string,{networks:Array<string|null>;services:readonly string[]}>>({
  arc_implementer: {networks: [null, 'loopback'], services: []},
  arc_tester: {networks: [null, 'loopback', 'domains', 'full'], services: TOOL_ACCESS_SERVICES},
});
const arrayKeys = TOOL_ACCESS_KEYS.slice(1);

export function validateToolAccess(role:string, value:Dict|null) {
  if (!Object.hasOwn(roleAccess, role) || !value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).length !== TOOL_ACCESS_KEYS.length || !TOOL_ACCESS_KEYS.every(key => Object.hasOwn(value, key))) return null;
  const allowed = roleAccess[role];
  if (!allowed.networks.includes(value.network)) return null;
  const normalized: Dict = {network: value.network};
  for (const key of arrayKeys) {
    if (!Array.isArray(value[key])) return null;
    const items = [...value[key]];
    if (items.some(item => typeof item !== 'string') || new Set(items).size !== items.length) return null;
    normalized[key] = items.sort();
  }
  const {network, domains, unixSockets, paths, services, envPresets} = normalized;
  if (network === 'domains' ? domains.length < 1 || domains.length > 16 || !domains.every(isValidDomain) : domains.length !== 0) return null;
  if (!unixSockets.every((id:string) => Object.hasOwn(TOOL_UNIX_SOCKETS, id)) || !paths.every((id:string) => Object.hasOwn(TOOL_PATHS, id))
    || !services.every((id:string) => allowed.services.includes(id)) || !envPresets.every((id:string) => REQUESTABLE_ENV_PRESETS.includes(id))) return null;
  return normalized;
}

const alwaysMechanisms = ['scratch', ...ALWAYS_ENV_PRESETS.map(id => `env.${id}`)];
const networkMechanisms: Record<string,string[]> = {loopback: ['network.loopback'], domains: ['network.loopback', 'network.domains'], full: ['network.full']};

export function effectiveGrants(platform:string, role:string, toolAccess:Dict|null, hostOs:NodeJS.Platform = process.platform): (Dict&{mechanisms:string[]})|null {
  if (!Object.hasOwn(roleAccess, role)) return null;
  if (toolAccess === null && !alwaysMechanisms.every(id => gateFor(id, platform, undefined, hostOs) === 'pass')) return null;
  const access: Dict = toolAccess ?? {network: null, domains: [], unixSockets: [], paths: [], services: [], envPresets: []};
  const network = access.network ?? (access.services.length ? 'loopback' : null);
  const grants: Dict = {...access, network, envPresets: [...ALWAYS_ENV_PRESETS, ...access.envPresets]};
  const mechanisms: string[] = [
    ...alwaysMechanisms,
    ...access.envPresets.map((id:string) => `env.${id}`),
    ...(TOOL_ACCESS_ADAPTERS[platform]?.extraMechanisms?.(grants, hostOs) ?? []),
    ...(networkMechanisms[network] ?? []),
  ];
  if (network !== null) mechanisms.push('unixSockets.scratch');
  if (access.unixSockets.length) mechanisms.push('unixSockets.registered');
  if (access.paths.length) mechanisms.push('paths');
  mechanisms.push(...access.services.map((id:string) => `service.${id}`));
  return {...grants, mechanisms: [...new Set(mechanisms)]};
}

export type ToolGrants=NonNullable<ReturnType<typeof effectiveGrants>>;

export const NATIVE_CLIENT_CONDITION = 'only the browser process is isolated; the native Tester client runs outside any ARC sandbox (Claude: host Bash; Codex: each browser command needs escalation approval, otherwise report an environment constraint (host only))';
const nativeHostService = 'browser-playwright-chromium';
export const NATIVE_HOST_SERVICE_ACCESS = deepFreeze({
  network: null, domains: [], unixSockets: [], paths: [], services: [nativeHostService], envPresets: [],
});

export function toolAccessReasons({platform, role, route, toolAccess, policy, hostOs = process.platform}:{platform:string;role:string;route:string;toolAccess?:Dict|null;policy?:GatePolicy;hostOs?:NodeJS.Platform}) {
  if (toolAccess === undefined) return {reasons: [], conditions: []};
  const normalized = validateToolAccess(role, toolAccess);
  if (normalized === null) return {reasons: ['invalid_request'], conditions: []};
  const native = route === 'native';
  if (native && !isDeepStrictEqual(normalized, NATIVE_HOST_SERVICE_ACCESS)) {
    return {reasons: ['permission_scope_unverified'], conditions: []};
  }
  const mechanisms = native ? [`service.${nativeHostService}`] : effectiveGrants(platform, role, normalized, hostOs)!.mechanisms;
  const conditions: Array<{mechanism:string;condition:string}> = [];
  for (const mechanism of mechanisms) {
    const gate = gateFor(mechanism, platform, policy?.toolAccessGates, hostOs);
    if (gate === 'conditional') conditions.push({mechanism, condition: TOOL_ACCESS_ADAPTERS[platform]?.conditions?.[mechanism] ?? ''});
    else if (gate !== 'pass') return {reasons: ['permission_scope_unverified'], conditions: []};
  }
  if (native) conditions.push({mechanism: 'route.native', condition: NATIVE_CLIENT_CONDITION});
  return {reasons: [], conditions};
}

export async function toolAccessPreflight(context:PreflightContext&{route?:string;platform:string}, options?:Dict) {
  if (context.route === 'native') return checkHostServices(context);
  for (const check of TOOL_ACCESS_ADAPTERS[context.platform]?.preflight ?? []) {
    const preflight = await check(context, options);
    if (typeof preflight === 'string') return {reason: preflight, unavailable: []};
    if (preflight !== null) return preflight;
  }
  return null;
}

export const EVIDENCE_LIMITS = Object.freeze({totalBytes: 67108864, fileBytes: 16777216, entries: 256, depth: 8});

function replaceEnvTokens(value:string, scratch:string, hostPath:(id:string)=>string) {
  return value.replace(/<S>|<H:([a-z][a-z0-9-]*)>|[<>]/g, (token, id) => {
    if (token === '<S>') return scratch;
    if (id === undefined || !Object.hasOwn(TOOL_HOST_PATHS, id)) throw Error(`Invalid tool environment token: ${token}`);
    return hostPath(id);
  });
}

export function hostPathTokens(presetIds:readonly string[], presets:Record<string,Record<string,string>> = TOOL_ENV_PRESETS) {
  const tokens = new Set<string>();
  for (const preset of presetIds) {
    for (const value of Object.values(presets[preset])) {
      replaceEnvTokens(value, '', id => {
        tokens.add(id);
        return '';
      });
    }
  }
  return [...tokens].sort();
}

export function resolveHostPaths({env, userHome, platform = process.platform}:{env?:NodeJS.ProcessEnv;userHome:string;platform?:string}) {
  return Object.fromEntries(Object.entries(TOOL_HOST_PATHS).map(([id, definition]) => {
    const override = definition.env === null ? undefined : env?.[definition.env];
    const fallback = typeof definition.default === 'string' ? definition.default
      : Object.hasOwn(definition.default, platform) ? definition.default[platform] : undefined;
    return [id, override ?? (fallback === undefined ? undefined : `${userHome}${fallback.slice(1)}`)];
  }));
}

export async function hostPathPreflight({grants, userHome, homes, env, worktree, io}:PreflightContext) {
  const presets = grants.envPresets ?? [];
  const tokens = new Set(hostPathTokens(presets));
  for (const [preset, ids] of Object.entries(SHIM_HOST_PATH_IDS)) {
    if (presets.includes(preset)) for (const id of ids) tokens.add(id);
  }
  const optional = new Set<string>(presets.flatMap((preset:string) => OPTIONAL_SHIM_HOST_PATH_IDS[preset] ?? []));
  if (tokens.size === 0 && optional.size === 0) return null;
  const hold = 'permission_scope_unverified';
  const hostPaths = resolveHostPaths({env, userHome});
  const cliHomes = Object.values(homes);
  const {write, readWhenExternal} = resolveForbidden({worktree, userHome, homes, env});
  const protectedPaths = [...write, ...readWhenExternal];
  for (const id of new Set([...tokens, ...optional])) {
    const value = hostPaths[id];
    const isOptional = !tokens.has(id);
    if (isOptional && value === undefined) continue;
    if (!isNormalizedAbsolute(value) || /[^A-Za-z0-9._/@+-]/.test(value)) return hold;
    if (isOptional) {
      try {
        if (!(await io.lstat(value)).isDirectory()) return hold;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
        return hold;
      }
    }
    if (value === userHome || cliHomes.some(home => containsPath(home, value) || containsPath(value, home))
      || protectedPaths.some(entry => containsPath(entry.path, value))) return hold;
    try {
      if (await io.realpath(value) !== value || !(await io.stat(value)).isDirectory()) return hold;
    } catch { return hold; }
  }
  return null;
}

export function renderEnv(presetIds:readonly string[], scratch:string, hostPaths:Record<string,string|undefined|null> = {}) {
  const values = new Map<string,string>();
  for (const id of presetIds) {
    for (const [key, value] of Object.entries(TOOL_ENV_PRESETS[id])) {
      if (values.has(key)) throw Error(`Duplicate tool environment key: ${key}`);
      values.set(key, replaceEnvTokens(value, scratch, hostId => {
        if (!Object.hasOwn(hostPaths, hostId) || hostPaths[hostId] == null) throw Error(`Missing host path: ${hostId}`);
        return hostPaths[hostId];
      }));
    }
  }
  return [...values.keys()].sort().map(key => [key, values.get(key)]);
}

export const nativeScratchFor = (dispatchId:string, platform:NodeJS.Platform = process.platform, temp?:TempOptions) =>
  scratchPathIn(platform, temp, `arc-native-${dispatchId.replaceAll('-', '').slice(0, 8)}`);

export function protectedWriteOverlap(forbidden:{write:PathEntry[]}, directory:string) {
  return forbidden.write.some(({path: filename}) => containsPath(filename, directory) || containsPath(directory, filename));
}

export async function validateToolPaths(toolPaths:Record<string,unknown>, {forbidden, hostPaths, userHome, homes, io = fsp}:{forbidden:{write:PathEntry[];readWhenExternal:PathEntry[]};hostPaths:Record<string,string>;userHome:string;homes:Homes;io?:FsIo}) {
  const violations: Array<{id:string;rule:number}> = [];
  const protectedPaths = {write: [...forbidden.write, ...forbidden.readWhenExternal]};
  const configOrExecutable = /^(?:init\.d$|bin$|wrapper$|.*\.properties$|config|settings|credentials)/;
  for (const [id, value] of Object.entries(toolPaths)) {
    if (typeof value !== 'string' || !path.isAbsolute(value) || path.resolve(value) !== value || containsPath(value, userHome)) {
      violations.push({id, rule: 4});
      continue;
    }
    // A host path that has no default on this platform is undefined and cannot contain anything.
    const roots = Object.values(hostPaths).filter(root => typeof root === 'string' && containsPath(root, value));
    if (roots.length === 0 || roots.includes(value)) violations.push({id, rule: 1});
    else if (Object.values(homes).some(home => containsPath(home, value) || containsPath(value, home))) {
      violations.push({id, rule: 4});
    }
    else if (protectedWriteOverlap(protectedPaths, value)) violations.push({id, rule: 2});
    else if (roots.some(root => configOrExecutable.test(path.relative(root, value).split(path.sep)[0]))) {
      violations.push({id, rule: 3});
    } else {
      try {
        if (await io.realpath(value) === value && (await io.lstat(value)).isDirectory()) continue;
      } catch {
        // An unverified path cannot be registered.
      }
      violations.push({id, rule: 4});
    }
  }
  return violations;
}

export function buildToolContext({platform, role, dispatchId, toolAccess, uid, userHome, homes, env, envNames = [], worktree, gitDir, gitCommonDir, policy, hostPlatform = process.platform, temp}:{platform:string;hostPlatform?:NodeJS.Platform;temp?:TempOptions;role:string;dispatchId:string;toolAccess?:Dict|null;uid:number|string;userHome:string;homes:Homes;env?:NodeJS.ProcessEnv;envNames?:string[];worktree:string;gitDir?:string;gitCommonDir?:string;policy?:GatePolicy}) {
  const grants = effectiveGrants(platform, role, toolAccess ?? null, hostPlatform);
  if (grants === null) return null;
  const adapter = TOOL_ACCESS_ADAPTERS[platform];
  const scratch = adapter.scratchRoot!({id8: dispatchId.replaceAll('-', '').slice(0, 8), uid, platform: hostPlatform, temp});
  const forbidden = resolveForbidden({worktree, userHome, homes, env});
  const hostDir = grants.services.length ? hostDirFor(dispatchId) : null;
  if (hostDir && protectedWriteOverlap(forbidden, hostDir)) {
    throw Object.assign(Error('Host service directory overlaps a protected path'), {reasonCode: 'permission_scope_unverified'});
  }
  const {conditions} = toolAccessReasons({platform, role, route: 'bridge', toolAccess, policy, hostOs: hostPlatform});
  const secretPatterns = grants.network === 'domains' ? forbidden.envWhenExternal.map(glob => new RegExp(`^${glob.replaceAll('*', '.*')}$`)) : [];
  const hostPaths = resolveHostPaths({env, userHome});
  const toolEnv = renderEnv(grants.envPresets, scratch, hostPaths);
  if (hostPlatform === 'win32') toolEnv.push(['TEMP', scratch], ['TMP', scratch]);
  return {
    scratch, parent: adapter.scratchParent?.({uid, platform: hostPlatform, temp}) ?? null, env: toolEnv.sort(([left], [right]) => left! < right! ? -1 : 1), hostPaths, grants, forbidden,
    secretEnvNames: envNames.filter(name => secretPatterns.some(pattern => pattern.test(name))).sort(),
    hostDir, worktree, gitDir, gitCommonDir, conditions,
  };
}

export type ToolContext=NonNullable<ReturnType<typeof buildToolContext>>;

function containsPath(parent:string, child:string) {
  const relative = path.relative(parent, child);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

async function lstatIfPresent(filename:string) {
  try { return await fsp.lstat(filename); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return null;
  }
}

// On win32 a directory's identity is BigInt read from its open handle, never lstat's Number.
async function entryStatStrict(filename:string, options?:OwnershipOptions):Promise<EntryStat> {
  const stat = await fsp.lstat(filename);
  if (!stat.isDirectory() || (options?.platform ?? process.platform) !== 'win32') return stat;
  const fd = openDirectoryNoFollowSync(filename, options);
  try {
    const {dev, ino} = fstatIdentity(fd, options);
    return Object.assign(stat, {dev, ino}) as unknown as EntryStat;
  } finally { closeSync(fd); }
}

async function entryStat(filename:string, options?:OwnershipOptions):Promise<EntryStat|null> {
  try { return await entryStatStrict(filename, options); } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT' && code !== 'ENOTDIR') throw error;
    return null;
  }
}

export async function createScratch({scratch, parent, uid, artifactDir = path.dirname(scratch), fallbackDir, quarantineKey}:{scratch:string;parent?:string|null;uid:number|string}&ScratchCleanup, options?:OwnershipOptions) {
  const windows = (options?.platform ?? process.platform) === 'win32';
  const makeDirectory = (directory:string) => windows ? mkdirPrivate(directory, {}, options) : fsp.mkdir(directory, {mode: 0o700});
  let identity;
  try {
    if (parent) {
      let madeParent = false;
      try { await makeDirectory(parent); madeParent = true; } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
      if (!await ownedDirectoryStat(parent, uid, options).catch(error => {
        if (!windows) throw error;
        return null;
      })) {
        throw Object.assign(Error('Scratch parent must be an owned directory'), {reasonCode: 'permission_scope_unverified'});
      }
      if (madeParent && !windows) await fsp.chmod(parent, 0o700);
    }
    await makeDirectory(scratch);
    const stat = await ownedDirectoryStat(scratch, uid, options);
    if (!stat) throw Error('Scratch directory changed during creation');
    identity = {dev: stat.dev, ino: stat.ino};
    if (!windows) await fsp.chmod(scratch, 0o700);
    for (const name of ['tmp', 'cache', 'sock', 'evidence']) {
      const directory = path.join(scratch, name);
      await makeDirectory(directory);
      if (!windows) await fsp.chmod(directory, 0o700);
    }
    return identity;
  } catch (error) {
    if (identity) await removeScratch(scratch, {identity, artifactDir, fallbackDir, quarantineKey}, options);
    throw Object.assign(error as {reasonCode?:string}, {reasonCode: (error as {reasonCode?:string}).reasonCode ?? 'execution_failed'});
  }
}

async function ownedDirectoryStat(directory:string, uid:number|string, options?:OwnershipOptions) {
  if ((options?.platform ?? process.platform) === 'win32') return windowsOwnedDirectoryStat(directory, options);
  const stat = await fsp.lstat(directory);
  return stat.isDirectory() && stat.uid === uid ? stat : null;
}

function windowsOwnedDirectoryStat(directory:string, options?:OwnershipOptions) {
  const fd = openDirectoryNoFollowSync(directory, options);
  try {
    if (!isOwnedByCurrentUser(fd, options)) return null;
    const {dev, ino} = fstatIdentity(fd, options);
    return {dev, ino};
  } finally { closeSync(fd); }
}

export const TOOLCHAIN_SHIM_LIMIT = 64;

type Shim={preset:string;hostId:string;name:RegExp;dist:RegExp;needsMarker:boolean};
const wrapperShims: Shim[] = [
  {preset: 'gradle', hostId: 'gradle', name: /^gradle-[A-Za-z0-9.+-]+-(bin|all)$/, dist: /^gradle-[A-Za-z0-9.+-]+$/, needsMarker: true},
  {preset: 'maven', hostId: 'm2', name: /^apache-maven-[A-Za-z0-9.+-]+-bin$/, dist: /^apache-maven-[A-Za-z0-9.+-]+$/, needsMarker: false},
];

async function shimDirectory(io:FsIo, filename:string, root:string) {
  try {
    if (!(await io.lstat(filename)).isDirectory()) return null;
    const resolved = await io.realpath(filename);
    return resolved === filename && containsPath(root, resolved) ? resolved : null;
  } catch {
    return null;
  }
}

async function shimDirectoryNames(io:FsIo, filename:string, root:string) {
  if (!await shimDirectory(io, filename, root)) return [];
  try { return (await io.readdir(filename)).sort(); } catch { return []; }
}

async function shimMarkerExists(io:FsIo, filename:string) {
  try { return (await io.lstat(filename)).isFile(); } catch { return false; }
}

async function mirrorWrapperDists({shim, root, cache, io}:{shim:Shim;root?:string;cache:string;io:FsIo}) {
  const created: string[] = [];
  if (!root || !await shimDirectory(io, root, root)) return created;
  const wrapper = path.join(root, 'wrapper');
  if (!await shimDirectory(io, wrapper, root)) return created;
  const dists = path.join(wrapper, 'dists');
  for (const name of await shimDirectoryNames(io, dists, root)) {
    const onlyScript = shim.preset === 'maven' && shim.dist.test(name) && !name.endsWith('-bin');
    if (!onlyScript && !shim.name.test(name)) continue;
    const named = path.join(dists, name);
    for (const hash of await shimDirectoryNames(io, named, root)) {
      if (!/^[a-z0-9]+$/.test(hash)) continue;
      const hashed = path.join(named, hash);
      const relative = path.join('wrapper', 'dists', name, hash);
      const destination = path.join(cache, relative);
      if (onlyScript) {
        const target = await shimDirectory(io, hashed, root);
        if (!target || !await shimMarkerExists(io, path.join(target, 'bin/mvn'))) continue;
        await linkShim(io, destination, target);
        created.push(relative);
        if (created.length === TOOLCHAIN_SHIM_LIMIT) return created;
        continue;
      }
      const entries = await shimDirectoryNames(io, hashed, root);
      const marker = name + '.zip.ok';
      if (shim.needsMarker && !await shimMarkerExists(io, path.join(hashed, marker))) continue;
      let prepared = false;
      for (const dist of entries) {
        if (shim.preset === 'maven' && dist.endsWith('.zip')) continue;
        if (!shim.dist.test(dist)) continue;
        const target = await shimDirectory(io, path.join(hashed, dist), root);
        if (!target) continue;
        if (!prepared) {
          await io.mkdir(destination, {recursive: true, mode: 0o700});
          if (shim.needsMarker) await io.writeFile(path.join(destination, marker), '', {mode: 0o600, flag: 'wx'});
          prepared = true;
        }
        await io.symlink(target, path.join(destination, dist), 'dir');
        created.push(path.join(relative, dist));
        if (created.length === TOOLCHAIN_SHIM_LIMIT) return created;
      }
      if (prepared && shim.preset === 'maven') {
        const zip = name + '.zip';
        const target = await shimFile(io, path.join(hashed, zip), root);
        if (!target) continue;
        await io.symlink(target, path.join(destination, zip), 'file');
        created.push(path.join(relative, zip));
        if (created.length === TOOLCHAIN_SHIM_LIMIT) return created;
      }
    }
  }
  return created;
}

async function shimFile(io:FsIo, filename:string, root:string) {
  try {
    if (!(await io.lstat(filename)).isFile()) return null;
    const resolved = await io.realpath(filename);
    return resolved === filename && containsPath(root, resolved) ? resolved : null;
  } catch {
    return null;
  }
}

async function linkShim(io:FsIo, destination:string, target:string) {
  await io.mkdir(path.dirname(destination), {recursive: true, mode: 0o700});
  await io.symlink(target, destination, 'dir');
}

async function mirrorCorepackVersions({scratch, root, io, created}:{scratch:string;root:string;io:FsIo;created:string[]}) {
  const versions = path.join(root, 'v1');
  let count = 0;
  for (const pm of ['npm', 'pnpm', 'yarn']) {
    const manager = path.join(versions, pm);
    for (const version of await shimDirectoryNames(io, manager, root)) {
      if (!/^[0-9A-Za-z.+-]+$/.test(version)) continue;
      const target = await shimDirectory(io, path.join(manager, version), root);
      if (!target) continue;
      const relative = path.join('cache/corepack/v1', pm, version);
      await linkShim(io, path.join(scratch, relative), target);
      created.push(relative);
      if (++count === TOOLCHAIN_SHIM_LIMIT) return;
    }
  }
}

async function corepackVersionTable(io:FsIo, root:string) {
  const filename = path.join(root, 'lastKnownGood.json');
  const limit = 65536;
  try {
    const stat = await io.lstat(filename);
    if (!stat.isFile() || stat.size > limit) return null;
    const handle = await openNoFollow(filename, constants.O_RDONLY);
    try {
      const bytes = await handle.readFile();
      return bytes.length <= limit ? bytes : null;
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}

export async function prepareToolchainScratch({scratch, grants, hostPaths, io = fsp}:{scratch:string;grants:Dict;hostPaths:Record<string,string|undefined>;io?:FsIo}) {
  const created: string[] = [];
  for (const shim of wrapperShims) {
    if (!grants.envPresets.includes(shim.preset)) continue;
    const relative = path.join('cache', shim.preset);
    const cache = path.join(scratch, relative);
    const mirrored = await mirrorWrapperDists({shim, root: hostPaths[shim.hostId], cache, io});
    created.push(...mirrored.map(filename => path.join(relative, filename)));
    if (shim.preset === 'gradle') {
      await io.mkdir(cache, {recursive: true, mode: 0o700});
      await io.writeFile(path.join(cache, 'gradle.properties'),
        'org.gradle.vfs.watch=false\nkotlin.compiler.execution.strategy=in-process\n', {mode: 0o600, flag: 'wx'});
    }
  }
  if (grants.envPresets.includes('cargo') && hostPaths.cargo && await shimDirectory(io, hostPaths.cargo, hostPaths.cargo)) {
    const relative = path.join('cache', 'cargo');
    const cache = path.join(scratch, relative);
    for (const name of ['registry', 'git']) {
      const target = await shimDirectory(io, path.join(hostPaths.cargo, name), hostPaths.cargo);
      if (!target) continue;
      await io.mkdir(cache, {recursive: true, mode: 0o700});
      await io.symlink(target, path.join(cache, name), 'dir');
      created.push(path.join(relative, name));
    }
  }
  const corepack = hostPaths.corepack;
  if (grants.envPresets.includes('pnpm') && corepack && await shimDirectory(io, corepack, corepack)) {
    await mirrorCorepackVersions({scratch, root: corepack, io, created});
    const bytes = await corepackVersionTable(io, corepack);
    if (bytes !== null) {
      const relative = 'cache/corepack/lastKnownGood.json';
      const destination = path.join(scratch, relative);
      await io.mkdir(path.dirname(destination), {recursive: true, mode: 0o700});
      await io.writeFile(destination, bytes, {mode: 0o600, flag: 'wx'});
      created.push(relative);
    }
  }
  const venvs = hostPaths['poetry-venvs'];
  if (grants.envPresets.includes('poetry') && venvs) {
    const target = await shimDirectory(io, venvs, venvs);
    if (target) {
      const relative = 'cache/poetry/virtualenvs';
      await linkShim(io, path.join(scratch, relative), target);
      created.push(relative);
    }
  }
  const deno = hostPaths.deno;
  if (grants.envPresets.includes('deno') && deno && await shimDirectory(io, deno, deno)) {
    for (const name of ['remote', 'npm']) {
      const target = await shimDirectory(io, path.join(deno, name), deno);
      if (!target) continue;
      const relative = path.join('cache/deno', name);
      await linkShim(io, path.join(scratch, relative), target);
      created.push(relative);
    }
  }
  return {created: created.sort()};
}

function verifyQuarantineRoot(root:string, stat:EntryStat|null, options?:OwnershipOptions) {
  if (!directoryOwnerMatches(root, stat, options)) throw Error('Unverified quarantine root');
}

async function hasRetainedQuarantine(root:string, prefix:string, options?:OwnershipOptions) {
  const stat = await entryStat(root, options);
  if (!stat) return false;
  verifyQuarantineRoot(root, stat, options);
  return (await fsp.readdir(root)).some(name => name.startsWith(prefix));
}

const quarantinePrefix = (source:string, key?:string) => key ? `.cleanup-${key}-${path.basename(source)}-` : '.cleanup-';

export async function hasRetainedCleanup(source:string, {artifactDir, fallbackDir, quarantineKey}:{artifactDir:string;fallbackDir?:string;quarantineKey?:string}, options?:OwnershipOptions) {
  const prefix = quarantinePrefix(source, quarantineKey);
  return await hasRetainedQuarantine(artifactDir, prefix, options)
    || Boolean(fallbackDir && await hasRetainedQuarantine(fallbackDir, prefix, options));
}

async function quarantineAndRemove(source:string, identity:Identity|null|undefined, root:string, prefix:string, options?:OwnershipOptions) {
  if (containsPath(source, root) || !ownedDirectory(source, await entryStat(source, options), identity, options)) return false;
  verifyQuarantineRoot(root, await entryStatStrict(root, options), options);
  const prefixPath = path.join(root, prefix);
  const windows = (options?.platform ?? process.platform) === 'win32';
  const quarantine = windows ? prefixPath + randomUUID() : await fsp.mkdtemp(prefixPath);
  if (windows) await mkdirPrivate(quarantine, {}, options);
  try {
    const moved = path.join(quarantine, 'tree');
    try { await fsp.rename(source, moved); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EXDEV') return 'cross-device';
      throw error;
    }
    if (!ownedDirectory(moved, await entryStatStrict(moved, options), identity, options)) return false;
    await fsp.rm(moved, {recursive: true, force: false});
    return true;
  } finally {
    // A moved directory which failed verification stays in the protected quarantine.
    await fsp.rmdir(quarantine).catch(() => {});
  }
}

export async function removeScratch(scratch:string, options?:ScratchCleanup&{missingOk?:boolean;identity?:Identity|null}, ownership?:OwnershipOptions) {
  const {artifactDir = path.dirname(scratch), fallbackDir, quarantineKey, missingOk = false} = options ?? {} as ScratchCleanup&{missingOk?:boolean;identity?:Identity|null};
  const prefix = quarantinePrefix(scratch, quarantineKey);
  try {
    const source = await entryStat(scratch, ownership);
    if (missingOk && await hasRetainedCleanup(scratch, {artifactDir, fallbackDir, quarantineKey}, ownership)) return false;
    if (!source) return missingOk;
    const identity = options ? options.identity : source;
    const removed = await quarantineAndRemove(scratch, identity, artifactDir, prefix, ownership);
    if (removed === 'cross-device' && fallbackDir) {
      return await quarantineAndRemove(scratch, identity, fallbackDir, prefix, ownership) === true;
    }
    return removed === true;
  } catch {
    return false;
  }
}

const sameEntry = (a:Identity|null|undefined, b:Identity) => a && a.dev === b.dev && a.ino === b.ino;
const sameVersion = (a:EntryStat|null|undefined, b:EntryStat) => sameEntry(a, b) && a!.size === b.size && a!.mtimeMs === b.mtimeMs && a!.ctimeMs === b.ctimeMs;
function directoryOwnerMatches(directory:string, stat:EntryStat|null|undefined, options?:OwnershipOptions) {
  if (!stat?.isDirectory()) return false;
  if ((options?.platform ?? process.platform) === 'win32') return sameEntry(windowsOwnedDirectoryStat(directory, options), stat);
  return stat.uid === currentOwner();
}

const ownedDirectory = (directory:string, stat:EntryStat|null|undefined, identity?:Identity|null, options?:OwnershipOptions) =>
  directoryOwnerMatches(directory, stat, options) && identity && sameEntry(stat, identity);

type FileIdentity = {dev: number | bigint; ino: number | bigint};

function sameFileIdentity(a:FileIdentity, b:FileIdentity) {
 return a.dev===b.dev&&a.ino===b.ino;
}

function withFileIdentity<T extends FileIdentity>(stat:T, handle?:{fd:number}) {
 const {dev,ino}=process.platform==='win32'&&handle?fstatIdentity(handle.fd):stat;
 return Object.assign(stat,{identity:{dev,ino}});
}

async function asyncEvidenceFileStat(filename:string) {
 const handle=await openNoFollow(filename,constants.O_RDONLY|constants.O_NONBLOCK);
 try{return withFileIdentity(await handle.stat(),handle);}
 finally{await handle.close();}
}

type EvidenceFileStat = ReturnType<typeof withFileIdentity<EntryStat>>;

const evidenceFileStat = (filename:string, stat:EntryStat) =>
  process.platform === 'win32' ? asyncEvidenceFileStat(filename) : withFileIdentity(stat);

async function readEvidenceFile(filename:string, stat:EvidenceFileStat, maxBytes:number, parentIntact:()=>Promise<unknown>, verifyOwner = false) {
  const source = await openNoFollow(filename, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const current = withFileIdentity(await source.stat(), source);
    if (!current.isFile() || !sameFileIdentity(current.identity, stat.identity) || !await parentIntact()) return {skipped: true};
    if (verifyOwner && !isOwnedByCurrentUser(source.fd)) return {skipped: true};
    if (current.size > maxBytes) return {truncated: true};
    // Read at most one extra byte so a file that grows during collection cannot bypass the limits.
    const buffer = Buffer.alloc(current.size + 1);
    let length = 0;
    while (length < buffer.length) {
      const {bytesRead} = await source.read(buffer, length, buffer.length - length, length);
      if (bytesRead === 0) break;
      length += bytesRead;
    }
    if (length > current.size) return {truncated: true};
    return {bytes: buffer.subarray(0, length)};
  } finally {
    await source.close();
  }
}

export async function collectEvidence({scratch, artifactDir, limits = EVIDENCE_LIMITS, identity, recovery = false}:{scratch:string;artifactDir:string;limits?:EvidenceLimits;identity?:Identity|null;recovery?:boolean}, ownership?:OwnershipOptions) {
  const result: {copied:number;skipped:string[];truncated:boolean} = {copied: 0, skipped: [], truncated: false};
  const skip = (relative:string, truncated = false) => {
    if (result.skipped.length < EVIDENCE_LIMITS.entries) result.skipped.push(relative);
    if (truncated) result.truncated = true;
  };
  const sourceRoot = path.join(scratch, 'evidence');
  const scratchStat = await entryStat(scratch, ownership);
  if (identity && scratchStat && !ownedDirectory(scratch, scratchStat, identity, ownership)) throw Error('Scratch directory changed before evidence collection');
  if (!scratchStat?.isDirectory()) return result;
  const sourceStat = await entryStat(sourceRoot, ownership);
  if (!sourceStat) return result;
  if (!sourceStat.isDirectory()) { skip('.'); return result; }
  if (!(await fsp.lstat(artifactDir)).isDirectory()) throw Error('Evidence artifact directory is not a directory');
  let destinationRoot = path.join(artifactDir, 'evidence');
  let verifyExisting = false;
  const unverified = () => Error('Existing recovery evidence could not be verified');
  const verifyDirectory = async (filename:string) => {
    const stat = await entryStat(filename, ownership);
    if (!directoryOwnerMatches(filename, stat, ownership)) throw unverified();
  };
  const makeDirectory = async (filename:string) => {
    if ((ownership?.platform ?? process.platform) === 'win32') return mkdirPrivate(filename, {}, ownership);
    await fsp.mkdir(filename, {mode: 0o700});
    await fsp.chmod(filename, 0o700);
  };
  if (recovery) {
    const copies = (await fsp.readdir(artifactDir)).filter(name => name.startsWith('evidence-recovery-'));
    if (copies.length > 1) throw unverified();
    if (copies.length === 1) {
      destinationRoot = path.join(artifactDir, copies[0]);
      verifyExisting = true;
    }
  }
  if (!verifyExisting) {
    try { await makeDirectory(destinationRoot); }
    catch (error) {
      if (!recovery || (error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      // An exclusive fixed name also prevents concurrent recovery from creating extra copies.
      destinationRoot = path.join(artifactDir, 'evidence-recovery-1');
      try { await makeDirectory(destinationRoot); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        verifyExisting = true;
      }
    }
  }
  if (verifyExisting) await verifyDirectory(destinationRoot);
  const compareSource = verifyExisting ? sameVersion : sameEntry;
  let visited = 0, totalBytes = 0;
  const walk = async (directory:string, stat:EntryStat, parentIntact:()=>Promise<unknown>, depth:number): Promise<void> => {
    const intact = async () => {
      const matches = await parentIntact() && compareSource(await entryStat(directory, ownership), stat);
      if (verifyExisting && !matches) throw unverified();
      return matches;
    };
    if (!await intact()) return;
    const names = (await fsp.readdir(directory)).sort();
    if (!await intact()) return;
    for (const name of names) {
      if (!await intact()) return;
      const source = path.join(directory, name);
      const relative = path.relative(sourceRoot, source);
      const destination = path.join(destinationRoot, relative);
      if (path.relative(destinationRoot, destination).startsWith('..')) { skip(relative); continue; }
      if (visited >= limits.entries) { skip(relative, true); return; }
      visited++;
      if (depth > limits.depth) { skip(relative, true); return; }
      const entry = await entryStat(source, ownership);
      if (entry?.isDirectory()) {
        await (verifyExisting ? verifyDirectory(destination) : makeDirectory(destination));
        await walk(source, entry, intact, depth + 1);
        if (result.truncated) return;
      } else if (entry?.isFile()) {
        const file = await evidenceFileStat(source, entry);
        if (!file.isFile()) { skip(relative); continue; }
        const maxBytes = Math.min(limits.fileBytes, limits.totalBytes - totalBytes);
        if (file.size > maxBytes) { skip(relative, true); return; }
        const {bytes, truncated} = await readEvidenceFile(source, file, maxBytes, intact);
        if (truncated) { skip(relative, true); return; }
        if (!bytes) { skip(relative); continue; }
        if (verifyExisting) {
          const namedCopy = await lstatIfPresent(destination);
          const copy = namedCopy?.isFile() ? await evidenceFileStat(destination, namedCopy) : null;
          if (!copy?.isFile() || (process.platform !== 'win32' && copy.uid !== currentOwner()) || copy.size !== bytes.length) throw unverified();
          const {bytes: copied} = await readEvidenceFile(destination, copy, bytes.length, intact, process.platform === 'win32');
          const current = await lstatIfPresent(source);
          const version = current?.isFile() ? await evidenceFileStat(source, current) : null;
          if (!copied?.equals(bytes) || !version || !sameFileIdentity(version.identity, file.identity) ||
              version.size !== file.size || version.mtimeMs !== file.mtimeMs || version.ctimeMs !== file.ctimeMs) throw unverified();
        } else {
          const output = process.platform === 'win32'
            ? await openNoFollow(destination, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600)
            : await fsp.open(destination, 'wx', 0o600);
          try {
            await output.writeFile(bytes);
            if ('chmod' in output) await output.chmod(0o600);
          } finally { await output.close(); }
        }
        totalBytes += bytes.length;
        result.copied++;
      } else {
        skip(relative);
      }
    }
    if (verifyExisting) await intact();
  };
  await walk(sourceRoot, sourceStat, async () => sameEntry(await entryStat(scratch, ownership), scratchStat), 1);
  if (verifyExisting && (result.truncated || result.skipped.length)) throw unverified();
  return result;
}
