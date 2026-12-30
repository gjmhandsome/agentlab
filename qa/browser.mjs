import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { samples } from '../scripts/samples.mjs';

const live = process.argv.includes('--live');
const server = !live && spawn(process.execPath, ['scripts/serve.mjs'], {
  cwd: new URL('../',import.meta.url), stdio:['ignore','pipe','inherit'], env: { PORT:'0' }
});
const url = server ? await new Promise((resolve,reject) => {
  server.once('error',reject);
  server.once('exit',() => reject(new Error('Preview stopped early')));
  server.stdout.once('data',data => resolve(String(data).trim().slice(5)));
}) : 'https://gjmhandsome.github.io/trace-review/';
const errors = [];
const axe = fileURLToPath(import.meta.resolve('axe-core/axe.min.js'));
const mode = process.argv.includes('--capture');
const widths = [1440, 1280, 1024, 840, 680, 480, 390, 320];
let browser;
async function check(page, name) {
  const result = await page.evaluate(async () => {
    const { violations } = await axe.run(document, { runOnly: ['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa'] });
    return violations.map(v => [v.id, v.nodes.map(n => n.target).slice(0,3), v.nodes[0].failureSummary]);
  });
  if (result.length) errors.push([name,result]);
}
async function bounds(page, label) {
  const overflow = await page.evaluate(() => [...document.querySelectorAll('body, main, #tracks, .row, #inspector, dialog[open], .filters, .strip')]
    .filter(n => n.scrollWidth > n.clientWidth + 1).map(n => [n.id || n.className, n.scrollWidth,n.clientWidth]));
  if (overflow.length) errors.push([label, overflow.slice(0,4)]);
}
async function download(page, id) {
  const next = page.waitForEvent('download');
  await page.click(id);
  const file = await next;
  return JSON.parse(readFileSync(await file.path(), 'utf8'));
}
try {
  browser = await chromium.launch({channel:'chrome', headless:true});
  for (const width of widths) {
    const page = await browser.newPage({viewport:{width, height:900}, colorScheme: width === 840 || width === 390 ? 'dark' : 'light'});
    page.setDefaultTimeout(5000);
    page.on('pageerror',e => errors.push([width, e.message]));
    page.on('console',msg => { if (msg.type()==='error') errors.push([width,msg.text()]); });
    await page.addInitScript({path:axe});
    await page.goto(url, {waitUntil:'networkidle'});
    assert.match(await page.innerText('#headline'), /event 12/);
    await bounds(page,width);
    if (mode && [1440,390,840].includes(width)) {
      await page.screenshot({path:width === 1440 ? 'trace-review.png' : 'preview-' + width + '.png'});
    }
    const calls = [];
    page.on('request',req => { if (/^https?:/.test(req.url())) calls.push(req.url()); });
    if ([1440,390,320].includes(width)) await check(page, 'start ' + width);
    await page.focus('.point[aria-pressed=true]');
    await page.keyboard.press('ArrowRight');
    assert.match(await page.innerText('#index'), /13.*tools/);
    await page.keyboard.press('Home');
    assert.equal(await page.innerText('#counter'),'1 / 18');
    await page.keyboard.press('End');
    assert.equal(await page.innerText('#counter'),'18 / 18');
    await page.click('#jump');
    assert.equal(await page.innerText('#headline'), 'Order valid · run completed');
    assert.match(await page.getAttribute('#timing','href'), /#agentlab-parallel$/);
    await page.click('#parents button:nth-of-type(1)');
    assert.match(await page.innerText('#index'), /09.*engine/);
    for (const key of ['serial','reordered','rejected']) {
      await page.click('[data-sample=' + key + ']');
      assert.match(await page.innerText('#headline'), /Order valid/);
      await bounds(page,key + width);
    }
    assert.match(await page.innerText('#headline'),/rejected/);
    await page.check('#only');
    assert.equal(await page.locator('.row[aria-pressed]').count(), 2);
    await page.selectOption('#filter','engine');
    assert.match(await page.innerText('#rows'), /No events/);
    await page.click('#help');
    await bounds(page, 'help ' + width);
    await page.keyboard.press('Escape');
    await page.click('#import');
    await page.fill('#pasted', '{"secret":"do-not-echo"}');
    await page.click('#apply');
    assert.match(await page.innerText('#error'), /Expected only/);
    assert.doesNotMatch(await page.innerText('#error'), /do-not-echo/);
    await bounds(page, 'paste ' + width);
    if (width === 390) await check(page, 'import');
    await page.fill('#pasted', JSON.stringify(samples.early));
    await page.click('#apply');
    assert.equal(await page.inputValue('#pasted'), '');
    assert.equal(await page.locator('[data-sample][aria-pressed=true]').count(), 0);
    assert.equal(await page.isVisible('#timing'),false);
    assert.deepEqual(await download(page,'#saveTrace'),samples.early);
    assert.equal((await download(page,'#saveReport')).issue.blockedBy,'tools');
    await page.click('#import');
    const upload = data => page.setInputFiles('#file',{name:'example.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
    const longId = 'T' + 'u'.repeat(63);
    const task = { id:longId, dependsOn:[], approval:false };
    const trace = {schema:'agentlab.trace.v1',status:'completed',tasks:[task],events:[
      {taskId:longId,event:'task.started'}, ...Array(9998).fill({taskId:longId,event:'agent.event'}),
      {taskId:longId,event:'task.completed'},
    ]};
    await upload(trace);
    await page.waitForSelector('#load',{state:'hidden'});
    assert.equal(await page.innerText('#counter'), '10000 / 10000');
    await bounds(page,'long id ' + width);
    await page.click('#back');
    await page.click('#forward');
    await page.click('#import');
    await upload({...trace, events:[]});
    await page.waitForSelector('#load',{state:'hidden'});
    assert.match(await page.innerText('#headline'), /end of the trace/);
    await bounds(page,'empty ' + width);
    if (width === 1440) await check(page,'empty');
    assert.deepEqual(calls, []);
    assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length),0);
    await page.close();
    console.log('Checked ' + width + 'px');
  }
} finally {
  if (browser) await browser.close();
  if (server) server.kill();
  if (errors.length) console.error(JSON.stringify(errors,null,2));
}
assert.equal(errors.length,0);
console.log('All trace review checks passed.');
