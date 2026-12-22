// Creates an Lookout for i user line for LOOKOUT_USERS.
//   npm run add-user -- roberto
// Asks for the password without showing it, then prints the line to add to .env.
import { createInterface } from 'node:readline';
import { hashPassword, USERNAME } from '../server/auth.js';

const name = process.argv[2];
if (!name || !USERNAME.test(name)) {
  console.error('Usage: npm run add-user -- <name>   (letters, digits, dot, dash or underscore; up to 32)');
  process.exit(1);
}

function ask(question) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
    if (process.stdin.isTTY) {
      /** @type {any} */ (rl)._writeToOutput = (s) => { if (s.includes(question)) process.stdout.write(s); };
    }
    rl.question(question, (answer) => { rl.close(); if (process.stdin.isTTY) process.stdout.write('\n'); resolve(answer); });
  });
}

const pw = await ask(`Password for ${name}: `);
if (pw.length < 10) {
  console.error('Use at least 10 characters.');
  process.exit(1);
}
if (process.stdin.isTTY) {
  const again = await ask('Same password again: ');
  if (again !== pw) { console.error('The passwords do not match.'); process.exit(1); }
}

const line = `${name}=${await hashPassword(pw)}`;
console.log('\nAdd this to LOOKOUT_USERS in .env (separate several users with commas):\n');
console.log(line);
