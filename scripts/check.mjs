import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
const files = ['index.js'];
for (const folder of ['src', 'helper', 'scripts', 'test']) {
  for (const name of readdirSync(folder, { recursive: true })) {
    if (!name.includes('node_modules') && /\.m?js$/.test(name)) files.push(folder + '/' + name);
  }
}
for (const file of files) execFileSync(process.execPath, ['--check', file], { stdio: 'inherit' });
console.log(files.length + ' files checked');
