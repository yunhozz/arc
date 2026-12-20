#!/bin/sh
set -eu
if [ "$#" -gt 0 ]; then
 echo 'usage: scripts/update-skills.sh (takes no arguments)' >&2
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
const controller=new AbortController();
const cancel=()=>controller.abort();
process.on("SIGINT",cancel);
process.on("SIGTERM",cancel);
try{
 const result=await refreshPackageReferences({packageRoot,signal:controller.signal});
 console.log(`Updated superpowers (${result.provenance.revision})`);
 console.log(`Updated ui-ux-pro-max (${result.uiSkills["ui-ux-pro-max"].revision})`);
 console.log(`Updated agent-browser (${result.uiSkills["agent-browser"].version})`);
 console.log("Run npm ci --ignore-scripts to install the updated dependency in this repository.");
}catch(error){
 console.error(error);
 if(error.residualPaths?.length)console.error("Preserve residual paths:",...error.residualPaths);
 process.exitCode=error.exitCode??(controller.signal.aborted?130:1);
}finally{
 process.off("SIGINT",cancel);
 process.off("SIGTERM",cancel);
}
' -- "$package_root"
