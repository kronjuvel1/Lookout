// Talk to the mail server the way Alertmanager will, without sending anything: connect, encrypt,
// sign in, and ask whether it takes mail from SMTP_FROM to each address in ALERT_EMAIL_TO.
// Used when a test email fails, to say in plain words which step failed and why.
import { connect as tcpConnect } from 'node:net';
import { connect as tlsConnect } from 'node:tls';

/**
 * @typedef {{ host: string, port: number, from: string, to: string[], user: string, password: string,
 *   requireTls: boolean, skipVerify: boolean, hello?: string }} SmtpSettings
 * @typedef {{ step: string, ok: boolean, detail: string }} Step
 */

/** The bare address from "Name <a@b>" or "a@b". */
export const bareAddress = (s) => (String(s).match(/<([^>]+)>/)?.[1] || String(s)).trim();

/**
 * @param {SmtpSettings} s
 * @param {{ timeoutMs?: number }} [o]
 * @returns {Promise<{ ok: boolean, steps: Step[], problem: string | null }>}
 */
export async function checkSmtp(s, { timeoutMs = 10000 } = {}) {
  /** @type {Step[]} */
  const steps = [];
  const where = `${s.host}:${s.port}`;
  let sock = null, buf = '', waiting = null, closed = null;

  const fail = (step, detail, problem) => { steps.push({ step, ok: false, detail }); return { ok: false, steps, problem }; };
  const pass = (step, detail) => { steps.push({ step, ok: true, detail }); };

  // One SMTP reply, which can span several "250-" lines.
  const reply = () => new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })), timeoutMs);
    waiting = { resolve: (r) => { clearTimeout(t); resolve(r); }, reject: (e) => { clearTimeout(t); reject(e); } };
    drain();
  });
  function drain() {
    if (!waiting) return;
    if (closed) { const w = waiting; waiting = null; w.reject(closed); return; }
    const lines = buf.split('\r\n');
    for (let i = 0; i < lines.length - 1; i++) {
      if (/^\d{3} /.test(lines[i]) || /^\d{3}$/.test(lines[i])) {
        const text = lines.slice(0, i + 1);
        buf = lines.slice(i + 1).join('\r\n');
        const w = waiting; waiting = null;
        w.resolve({ code: Number(text[i].slice(0, 3)), text: text.map((l) => l.slice(4)).join(' ').trim(), lines: text.map((l) => l.slice(4)) });
        return;
      }
    }
  }
  const attach = (so) => {
    so.setEncoding('utf8');
    so.on('data', (d) => { buf += d; drain(); });
    so.on('error', (e) => { closed = e; drain(); });
    so.on('close', () => { closed ||= Object.assign(new Error('closed'), { code: 'ECONNRESET' }); drain(); });
  };
  const send = async (line) => { sock.write(`${line}\r\n`); return reply(); };
  const open = (implicitTls) => new Promise((resolve, reject) => {
    const so = implicitTls
      ? tlsConnect({ host: s.host, port: s.port, servername: s.host, rejectUnauthorized: !s.skipVerify })
      : tcpConnect({ host: s.host, port: s.port });
    const t = setTimeout(() => { so.destroy(); reject(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })); }, timeoutMs);
    so.once(implicitTls ? 'secureConnect' : 'connect', () => { clearTimeout(t); so.removeAllListeners('error'); resolve(so); });
    so.once('error', (e) => { clearTimeout(t); reject(e); });
  });
  const networkProblem = (e) => ({
    ENOTFOUND: `The name ${s.host} is not known to this server's DNS. Check SMTP_HOST with IT.`,
    EAI_AGAIN: `The name ${s.host} could not be looked up just now (DNS did not answer).`,
    ECONNREFUSED: `${where} refused the connection: nothing takes mail on that port. Check SMTP_PORT with IT (usually 587, 465 or 25).`,
    ETIMEDOUT: `${where} did not answer within ${timeoutMs / 1000} seconds. A firewall between this server and the mail server is the usual cause; ask IT to allow it.`,
    EHOSTUNREACH: `${where} cannot be reached from this server (no route). Ask IT whether this server may reach it.`,
    ECONNRESET: `${where} closed the connection.`,
  }[e.code] || tlsProblem(e) || `${where}: ${e.message}`);
  const tlsProblem = (e) => (/CERT|SELF_SIGNED|UNABLE_TO|ERR_TLS|certificate/i.test(`${e.code} ${e.message}`)
    ? `The mail server's certificate is not trusted (${e.code || e.message}). Ask IT for the right server name, or, if IT confirms it is their own internal certificate, set SMTP_TLS_SKIP_VERIFY=true.`
    : null);

  const implicitTls = s.port === 465;
  try {
    sock = await open(implicitTls);
  } catch (e) { return fail('Connect', `${where}: ${e.code || e.message}`, networkProblem(e)); }
  attach(sock);
  try {
    const hi = await reply();
    if (hi.code !== 220) return fail('Connect', `${hi.code} ${hi.text}`, `${where} answered but is not ready to take mail: ${hi.code} ${hi.text}`);
    pass('Connect', `${where}${implicitTls ? ' (encrypted)' : ''}: ${hi.text}`);

    let ehlo = await send(`EHLO ${s.hello || 'lookout'}`);
    if (ehlo.code !== 250) return fail('Greeting', `${ehlo.code} ${ehlo.text}`, `The mail server did not accept the greeting: ${ehlo.code} ${ehlo.text}`);
    const has = (cap) => ehlo.lines.some((l) => l.toUpperCase().startsWith(cap));

    if (!implicitTls) {
      if (has('STARTTLS')) {
        const r = await send('STARTTLS');
        if (r.code !== 220) return fail('Encryption', `${r.code} ${r.text}`, `The mail server offered encryption but then refused it: ${r.code} ${r.text}`);
        sock.removeAllListeners('data'); sock.removeAllListeners('error'); sock.removeAllListeners('close');
        const plain = sock;
        try {
          sock = await new Promise((resolve, reject) => {
            const t = tlsConnect({ socket: plain, servername: s.host, rejectUnauthorized: !s.skipVerify });
            t.once('secureConnect', () => { t.removeAllListeners('error'); resolve(t); });
            t.once('error', reject);
          });
        } catch (e) { return fail('Encryption', e.code || e.message, tlsProblem(e) || `Encryption with the mail server failed: ${e.message}`); }
        buf = ''; attach(sock);
        pass('Encryption', 'STARTTLS');
        ehlo = await send(`EHLO ${s.hello || 'lookout'}`);
      } else if (s.requireTls) {
        return fail('Encryption', 'STARTTLS not offered', `${where} does not offer encryption (STARTTLS), and SMTP_REQUIRE_TLS is on. Ask IT for the encrypted port (often 587). Set SMTP_REQUIRE_TLS=false only if IT says this server is meant to be used without it.`);
      } else pass('Encryption', 'None (SMTP_REQUIRE_TLS=false)');
    }

    const auth = ehlo.lines.find((l) => l.toUpperCase().startsWith('AUTH'))?.toUpperCase() || '';
    if (s.user) {
      if (!auth) pass('Sign-in', 'The server does not ask for one; SMTP_USER is not used');
      else {
        let r;
        if (auth.includes('PLAIN')) r = await send(`AUTH PLAIN ${Buffer.from(`\0${s.user}\0${s.password}`).toString('base64')}`);
        else if (auth.includes('LOGIN')) {
          r = await send('AUTH LOGIN');
          if (r.code === 334) r = await send(Buffer.from(s.user).toString('base64'));
          if (r.code === 334) r = await send(Buffer.from(s.password).toString('base64'));
        } else return fail('Sign-in', auth, `The mail server only offers sign-in methods Lookout for i cannot check (${auth}). Alertmanager may still manage; ask IT which method to use.`);
        if (r.code !== 235) return fail('Sign-in', `${r.code} ${r.text}`, `The mail server refused the user name or password for ${s.user}: ${r.code} ${r.text}. Check SMTP_USER and SMTP_PASSWORD, and whether the account may send by SMTP (some Microsoft 365 accounts have SMTP sign-in turned off).`);
        pass('Sign-in', `${s.user}: ${r.text}`);
      }
    } else pass('Sign-in', auth ? 'None set (SMTP_USER is empty)' : 'Not needed');

    const from = bareAddress(s.from);
    let r = await send(`MAIL FROM:<${from}>`);
    if (r.code !== 250) {
      const needsAuth = r.code === 530 || /auth/i.test(r.text);
      return fail('Sender', `${r.code} ${r.text}`, needsAuth
        ? `The mail server wants a sign-in before it takes mail: ${r.code} ${r.text}. Set SMTP_USER and SMTP_PASSWORD.`
        : `The mail server will not send as ${from}: ${r.code} ${r.text}. Ask IT which sender address this account may use.`);
    }
    pass('Sender', from);
    for (const to of s.to) {
      r = await send(`RCPT TO:<${bareAddress(to)}>`);
      if (r.code !== 250 && r.code !== 251) return fail('Recipient', `${to}: ${r.code} ${r.text}`, `The mail server will not deliver to ${bareAddress(to)}: ${r.code} ${r.text}. It may not be allowed to send to that address or domain; ask IT.`);
      pass('Recipient', `${bareAddress(to)} accepted`);
    }
    await send('RSET').catch(() => {});
    await send('QUIT').catch(() => {});
    return { ok: true, steps, problem: null };
  } catch (e) {
    return fail('Conversation', e.code || e.message, networkProblem(e));
  } finally { sock?.destroy(); }
}
