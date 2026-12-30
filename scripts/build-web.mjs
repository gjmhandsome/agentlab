import { execFileSync } from 'node:child_process';
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { samples } from './samples.mjs';

const root = new URL('../', import.meta.url);
execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.web.json'], {
  cwd: root, stdio: 'inherit',
});
for (const name of ['mark.svg', 'style.css']) {
  copyFileSync(new URL('web/' + name, root), new URL('dist/' + name, root));
}
// Chrome can otherwise request the favicon again on every sample change.
const icon = readFileSync(new URL('web/mark.svg', root)).toString('base64');
const html = readFileSync(new URL('web/index.html', root),'utf8')
  .replace('href="./mark.svg"', 'href="data:image/svg+xml;base64,' + icon + '"');
writeFileSync(new URL('dist/index.html', root), html);
const start = "import { boot } from './web/app.js';\nboot(" + JSON.stringify(samples) + ");\n";
writeFileSync(new URL('dist/start.js', root), start);
console.log('Trace Review built in dist/ with five checked samples.');
