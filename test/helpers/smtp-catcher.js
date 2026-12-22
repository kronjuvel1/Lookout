// A tiny SMTP server for tests: accepts mail (or refuses it on purpose) and keeps what it got.
// Speaks just enough of RFC 5321 for Alertmanager's email notifier and server/smtp-check.js:
// EHLO/HELO, AUTH PLAIN and LOGIN, MAIL, RCPT, DATA, RSET, NOOP and QUIT. No STARTTLS.
//
//   node test/helpers/smtp-catcher.js 2525      run on its own and print every message
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

/**
 * @param {object} [o]
 * @param {string} [o.user] when set, AUTH is offered and required with this user and o.password
 * @param {string} [o.password]
 * @param {'auth' | 'rcpt' | 'data' | null} [o.refuse] answer this step with a permanent error
 */
export function createSmtpCatcher({ user, password, refuse = null } = {}) {
  /** @type {{ from: string, to: string[], data: string, user: string | null }[]} */
  const messages = [];
  const waiters = [];
  const server = createServer((sock) => {
    sock.setEncoding('utf8');
    let buf = '', mode = 'cmd', from = '', to = [], data = [], who = null, loginStep = 0, loginUser = '';
    const say = (s) => sock.write(`${s}\r\n`);
    const authOk = (u, p) => {
      if (refuse === 'auth' || u !== user || p !== password) return say('535 5.7.8 Authentication credentials invalid');
      who = u; return say('235 2.7.0 Authentication successful');
    };
    say('220 catcher.test ESMTP ready');
    sock.on('data', (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (mode === 'data') {
          if (line === '.') {
            mode = 'cmd';
            if (refuse === 'data') { say('554 5.7.1 Message refused by policy'); continue; }
            const m = { from, to, data: data.join('\r\n'), user: who };
            messages.push(m); waiters.splice(0).forEach((w) => w(m));
            say('250 2.0.0 Ok: queued as TEST1');
          } else data.push(line.startsWith('..') ? line.slice(1) : line);
          continue;
        }
        if (mode === 'plain') {
          mode = 'cmd';
          const [, u, p] = Buffer.from(line, 'base64').toString().split('\0');
          authOk(u, p);
          continue;
        }
        if (mode === 'login') {
          const v = Buffer.from(line, 'base64').toString();
          if (loginStep === 1) { loginUser = v; loginStep = 2; say('334 UGFzc3dvcmQ6'); } else { mode = 'cmd'; authOk(loginUser, v); }
          continue;
        }
        const [verb, ...rest] = line.split(' ');
        const arg = rest.join(' ');
        switch (verb.toUpperCase()) {
          case 'EHLO': sock.write(`250-catcher.test\r\n250-8BITMIME\r\n${user ? '250-AUTH PLAIN LOGIN\r\n' : ''}250 SMTPUTF8\r\n`); break;
          case 'HELO': say('250 catcher.test'); break;
          case 'AUTH': {
            const [mech, initial] = arg.split(' ');
            if (mech.toUpperCase() === 'PLAIN') {
              if (!initial) { mode = 'plain'; say('334 '); break; }
              const [, u, p] = Buffer.from(initial, 'base64').toString().split('\0');
              authOk(u, p);
            } else if (mech.toUpperCase() === 'LOGIN') { mode = 'login'; loginStep = 1; say('334 VXNlcm5hbWU6'); } else say('504 5.5.4 Unrecognized authentication type');
            break;
          }
          case 'MAIL':
            if (user && !who) { say('530 5.7.0 Authentication required'); break; }
            from = arg.replace(/^FROM:\s*/i, '').replace(/[<>]/g, '').split(' ')[0]; to = []; say('250 2.1.0 Ok'); break;
          case 'RCPT':
            if (refuse === 'rcpt') { say('550 5.1.1 Recipient address rejected: relay not permitted'); break; }
            to.push(arg.replace(/^TO:\s*/i, '').replace(/[<>]/g, '')); say('250 2.1.5 Ok'); break;
          case 'DATA': mode = 'data'; data = []; say('354 End data with <CR><LF>.<CR><LF>'); break;
          case 'RSET': from = ''; to = []; say('250 2.0.0 Ok'); break;
          case 'NOOP': say('250 2.0.0 Ok'); break;
          case 'QUIT': say('221 2.0.0 Bye'); sock.end(); break;
          default: say('502 5.5.2 Command not recognized');
        }
      }
    });
    sock.on('error', () => {});
  });
  return {
    messages,
    /** Resolves with the next message that arrives. */
    next: (timeoutMs = 20000) => new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('no mail arrived')), timeoutMs);
      waiters.push((m) => { clearTimeout(t); resolve(m); });
    }),
    /** @param {number} [port] 0 picks a free port */
    listen: (port = 0) => new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(/** @type {any} */ (server.address()).port))),
    close: () => new Promise((resolve) => server.close(() => resolve(undefined))),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const c = createSmtpCatcher({ user: process.env.CATCHER_USER, password: process.env.CATCHER_PASSWORD, refuse: /** @type {any} */ (process.env.CATCHER_REFUSE || null) });
  const port = await c.listen(Number(process.argv[2] || 2525));
  console.log(`SMTP catcher on 127.0.0.1:${port}`);
  for (;;) { const m = await c.next(1e9); console.log(`--- from ${m.from} to ${m.to.join(', ')}${m.user ? ` (signed in as ${m.user})` : ''}\n${m.data}\n`); }
}
