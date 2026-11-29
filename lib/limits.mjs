export function parsePositiveLimit(raw,label='limit') {
 if(typeof raw!=='string'||! /^[0-9]+$/.test(raw.trim())||!Number.isSafeInteger(Number(raw.trim()))||Number(raw.trim())<1)throw new Error(`${label} must be a positive safe ASCII decimal integer`);
 return Number(raw.trim());
}
export function resolveLimits({existing=null,overrides={}}={}) {
 const max_concurrent_subagents=overrides.max_concurrent_subagents??existing?.max_concurrent_subagents??5;
 if(!Number.isSafeInteger(max_concurrent_subagents)||max_concurrent_subagents<1)throw new Error('Invalid max_concurrent_subagents');
 return {version:2,max_concurrent_subagents};
}
