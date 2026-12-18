import { execFile } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { promisify } from 'node:util';
import { hashPin } from '../worker/crypto.ts';

const database = 'theresa-nursing-db';
const run = promisify(execFile);

async function query(sql) {
  const { stdout } = await run(process.execPath, [
    'node_modules/wrangler/bin/wrangler.js', 'd1', 'execute', database,
    '--remote', '--json', '--command', sql,
  ], { timeout: 60_000 });
  const [response] = JSON.parse(stdout);
  if (!response?.success || !Array.isArray(response.results)) {
    throw new Error('Cloudflare did not confirm the query result.');
  }
  return response.results;
}

async function resetPin() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('Run this command in an interactive terminal.');
  }
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const phone = (await terminal.question('Super Admin mobile number: ')).trim();
    if (!/^[6-9]\d{9}$/.test(phone)) throw new Error('Enter the registered 10-digit mobile number.');

    const accountFilter = `phone = '${phone}' AND user_type = 'ADMIN' AND is_super_admin = 1 AND is_active = 1`;
    let accounts;
    try {
      accounts = await query(`SELECT session_version FROM users WHERE ${accountFilter}`);
    } catch {
      throw new Error('Could not read the remote database. Check your Cloudflare login and D1 access, then retry.');
    }
    if (accounts.length !== 1 || !Number.isSafeInteger(accounts[0].session_version)) {
      throw new Error('No matching active Super Admin account was found.');
    }

    const confirmation = await terminal.question(`Reset the PIN for ${phone} on ${database}? Type RESET to continue: `);
    if (confirmation !== 'RESET') {
      console.log('Reset cancelled.');
      return;
    }

    const pin = String(randomInt(100_000, 1_000_000));
    const hash = await hashPin(pin);
    let updated;
    try {
      updated = await query(`UPDATE users
        SET pin_hash = '${hash}', must_change_pin = 1,
            session_version = session_version + 1, status = 'ACTIVE',
            failed_attempts = 0, locked_at = NULL
        WHERE ${accountFilter} AND session_version = ${accounts[0].session_version}
        RETURNING phone`);
    } catch {
      throw new Error('Cloudflare did not confirm the reset. Rerun this command to issue a new temporary PIN.');
    }
    if (updated.length !== 1 || updated[0].phone !== phone) {
      throw new Error('The account changed before the reset. Run the command again.');
    }
    console.log(`Temporary PIN: ${pin}`);
    console.log('Sign in with this PIN and choose a new six-digit PIN when prompted.');
  } finally {
    terminal.close();
  }
}

try {
  await resetPin();
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Could not reset the PIN.');
  process.exitCode = 1;
}
