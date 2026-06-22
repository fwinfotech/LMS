// Generate valid base64-encoded Yjs ops for the CRDT routes, using the built @novaflow/crdt.
// Three sequential edits on one doc => three ops that reconstruct to "Hello NovaFlow!".
// Usage: node .claude/skills/run-app/scripts/gen-ops.mjs   ->  {"op1":"...","op2":"...","op3":"..."}
import { createDoc, captureUpdate, text, applyUpdate } from '/Users/fwinfotech/NovaFlow/packages/crdt/dist/index.js';

const b64 = (u) => Buffer.from(u).toString('base64');
const d = createDoc();
const op1 = captureUpdate(d, () => text(d).insert(0, 'Hello '));
const op2 = captureUpdate(d, () => text(d).insert(6, 'NovaFlow'));
const op3 = captureUpdate(d, () => text(d).insert(text(d).length, '!'));

// sanity check on stderr (does not pollute the JSON on stdout)
const r = createDoc();
[op1, op2, op3].forEach((o) => applyUpdate(r, o));
console.error('reconstructed text =', JSON.stringify(text(r).toString()));

console.log(JSON.stringify({ op1: b64(op1), op2: b64(op2), op3: b64(op3) }));
