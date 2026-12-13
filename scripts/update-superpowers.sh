#!/bin/sh
set -eu
if [ "$#" -gt 0 ]; then
 echo 'usage: scripts/update-superpowers.sh (takes no arguments)' >&2
 exit 2
fi
script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
package_root=$(CDPATH= cd -- "$script_dir/.." && pwd)
# Refresh the local source payload manifest before the updater verifies it.
node "$script_dir/update-manifest.mjs"
exec node --input-type=module -e '
import {pathToFileURL} from "node:url";
const packageRoot=process.argv[1];
const {refreshPackageReferences}=await import(pathToFileURL(packageRoot+"/lib/installer/package-references.mjs").href);
const result=await refreshPackageReferences({packageRoot});
console.log(`Updated superpowers references (${result.provenance.revision})`);
' -- "$package_root"
