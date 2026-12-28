// Local only. Do not initialize the app or contact Firebase.
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const assert = require('node:assert/strict');
process.chdir(path.resolve(__dirname, '..'));
const read = p => fs.readFileSync(p, 'utf8');
const git = (...args) => execFileSync('git', args, {encoding:'utf8'}).trim();
const files = git('ls-files','-co','--exclude-standard').split('\n');
const config = read('_config.yml');
for (const item of ['output','tests','test.html','functions','backups','firebase.json','firestore.rules'])
  assert(config.split(/\r?\n/).includes('  - '+item), 'Pages exclusion missing: '+item);
for (const file of files) {
  assert(!/^(output|backups|functions\/node_modules|tests\/\.runtime)\/|\.(xlsx|ndjson|pem|p12|csv|log)$|(^|\/)\.env|firebase-adminsdk|serviceAccount/i.test(file), 'Private or generated file: '+file);
}
const app = ['index.html','class.html','manifest.webmanifest','sunday-worker.js',...files.filter(f=>/^(styles|scripts)\//.test(f))];
const versions = new Set();
for (const file of app) {
  assert(fs.existsSync(file),file);
  if (!/\.(html|js|css)$/.test(file)) continue;
  const src = read(file);
  assert(!/BEGIN (?:RSA )?PRIVATE KEY|connectFirestoreEmulator\(|window\.__seed|127\.0\.0\.1:8\d{3}/.test(src),file);
  for(const [,url] of src.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\b(?:href|src)=|url\(\s*)["']?((?:\.\/|scripts\/|styles\/)[\w./-]+(?:\?v=[\w-]+)?)/g)) {
    const [ref,version] = url.split('?v=');
    const target = path.posix.join(path.posix.dirname(file),ref);
    assert(app.includes(target),file+' references missing '+target);
    if (/\.(js|css)$/.test(ref) && ref!=='./sunday-worker.js') {
      assert(version,'Missing asset version: '+url);
      versions.add(version);
    }
  }
}
assert.equal(versions.size,1,'Mixed asset versions');
const names = Object.keys(require('../functions'));
for(const handler of ['issueInvitation','issueTemporaryPassword','changeTemporaryPassword','startAcademicYear','scanAttendance','preparePrivateQr','getMyClass','staffPush','sundayAtSix','sundayQueueResolved','sundayReportsPush','sundayPendingPush'])
  assert(names.includes(handler),'Missing function: '+handler);
assert.equal(JSON.parse(read('firebase.json')).functions.runtime,'nodejs'+JSON.parse(read('functions/package.json')).engines.node);
assert(read('scripts/firebase.js').includes('"skyhope-mileage"'));
assert.equal(JSON.parse(read('manifest.webmanifest')).scope,'./');
assert.equal(read('sunday-worker.js').length>0,true);
console.log('PASS',app.length,'web assets, version',...versions,',',names.length,'functions, project, runtime, Pages exclusions and Git file list');
