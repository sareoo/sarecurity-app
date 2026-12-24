// Emergency recovery: switch email sign-in off (e.g. if the mail server stops working and
// nobody can sign in). Stop the server first, run `npm run auth-off`, then start it again.
// Alternatively, start the server with the environment variable AUTH_DISABLED=1.
const fs = require('fs');
const path = require('path');

const dataDir = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const file = path.join(dataDir, 'system.json');
if (!fs.existsSync(file)) {
  console.log(`No ${file} found: sign-in has never been switched on, nothing to do.`);
  process.exit(0);
}
const sys = JSON.parse(fs.readFileSync(file, 'utf8'));
if (!sys.auth || !sys.auth.enabled) {
  console.log('Email sign-in is already off.');
  process.exit(0);
}
sys.auth.enabled = false;
fs.writeFileSync(file + '.tmp', JSON.stringify(sys));
fs.renameSync(file + '.tmp', file);
console.log('Email sign-in is now OFF. Start the server and turn it back on in Settings → Team once email works.');
