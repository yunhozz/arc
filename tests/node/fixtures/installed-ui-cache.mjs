import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {verifyPayload} from '../../../lib/installer/manifest.mjs';
import {buildInstallPlan} from '../../../lib/installer/plan.mjs';
import {resolveTarget} from '../../../lib/installer/targets.mjs';
import {applyTransaction} from '../../../lib/installer/transaction.mjs';
import {staticPackageFixture} from './static-references.mjs';

export function installedUiCacheFixture(t, safeFs) {
 const userHome = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'arc-ui-cache-')));
 t.after(() => fs.rmSync(userHome, {recursive: true, force: true}));
 const packageRoot = staticPackageFixture(t);
 const target = resolveTarget('codex', {userHome, env: {}, cwd: userHome});
 const payload = verifyPayload({packageRoot, safeFs});
 const plan = buildInstallPlan({payload, target, language: 'en', skipGlobal: true, safeFs});
 applyTransaction(plan, {safeFs});

 const arc = path.join(target.home, 'skills/arc');
 const cache = path.join(arc, 'references/ui-ux-pro-max/scripts/__pycache__');
 fs.mkdirSync(cache);
 fs.writeFileSync(path.join(cache, 'core.cpython-312.pyc'), 'cache sentinel');
 return {userHome, packageRoot, target, arc, cache};
}
