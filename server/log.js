// Structured logging: one JSON object per line on stdout, ready for Loki, ELK or `jq`.
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const threshold = LEVELS[process.env.LOG_LEVEL || 'info'] ?? LEVELS.info;

function write(level, msg, fields = {}) {
  if (LEVELS[level] < threshold) return;
  const line = { time: new Date().toISOString(), level, msg, service: 'lookout', ...fields };
  (level === 'error' ? process.stderr : process.stdout).write(`${JSON.stringify(line)}\n`);
}

/**
 * The logger shape every server part accepts. Parts take any object with these methods (tests pass stubs).
 * @typedef {{ debug?: (msg: string, fields?: object) => void, info?: (msg: string, fields?: object) => void, warn?: (msg: string, fields?: object) => void, error?: (msg: string, fields?: object) => void }} Logger
 */

export const log = {
  debug: (msg, f) => write('debug', msg, f),
  info: (msg, f) => write('info', msg, f),
  warn: (msg, f) => write('warn', msg, f),
  error: (msg, f) => write('error', msg, f),
};
