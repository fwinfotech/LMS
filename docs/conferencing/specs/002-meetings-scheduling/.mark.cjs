const fs = require('node:fs');
const path = require('node:path');
const f = path.join(__dirname, 'tasks.md');
let s = fs.readFileSync(f, 'utf8');
const before = s;
const done = process.argv.slice(2);
let n = 0;
for (const t of done) {
  // Match "- [ ] T123 " or "- [ ] T123b " exactly (id followed by space).
  const re = new RegExp('- \\[ \\] ' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?= )');
  const next = s.replace(re, '- [X] ' + t);
  if (next !== s) {
    n += 1;
    s = next;
  }
}
fs.writeFileSync(f, s);
console.log('changed:', before !== s, 'marked:', n);
