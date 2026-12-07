import { spawn } from 'child_process';

import { tailscaleBin } from '../lib/tailscale';

export interface SshTestResult {
  ok     : boolean;
  /** ok | timeout | error: lets the dashboard word the result in the team language */
  kind   : 'ok' | 'timeout' | 'error';
  /** The machine's SSH server (e.g. OpenSSH_for_Windows_9.5) when ok; the error otherwise */
  detail : string;
  message: string;
}

const TIMEOUT_MS = 10_000;

/**
 * Checks that the machine's SSH server answers, through Tailscale itself (`tailscale nc <host> 22`)
 * and reading the SSH banner. It needs no SSH key and works wherever nodehub runs, including a
 * server with Tailscale in userspace mode, where programs like ssh can't reach the tailnet.
 * Each technician's key is checked from their own PC when a session starts (CLAUDE.md, step 2).
 */
export function testSsh(host: string): Promise<SshTestResult> {
  return new Promise((resolve) => {
    let output = '';
    let errors = '';
    let done = false;

    const child = spawn(tailscaleBin(), ['nc', host, '22'], { stdio: ['pipe', 'pipe', 'pipe'] });
    const finish = (result: SshTestResult) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child.kill();
      resolve(result);
    };
    const timer = setTimeout(
      () => finish({ ok: false, kind: 'timeout', detail: '', message: 'No response (timeout).' }),
      TIMEOUT_MS,
    );

    child.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString('latin1');
      const banner = output.split(/\r?\n/).find((l) => l.startsWith('SSH-'));
      if (banner) {
        // "SSH-2.0-OpenSSH_for_Windows_9.5" -> "OpenSSH_for_Windows_9.5"
        const software = banner.trim().split('-').slice(2).join('-').slice(0, 100);
        finish({ ok: true, kind: 'ok', detail: software, message: `SSH server answers (${software}).` });
      } else if (output.length > 4096) {
        finish({ ok: false, kind: 'error', detail: 'Port 22 answered, but not with SSH.', message: 'Port 22 answered, but not with SSH.' });
      }
    });
    child.stderr.on('data', (chunk: Buffer) => { errors += chunk.toString(); });
    child.on('error', (err) => {
      const detail = `Could not run Tailscale (${err.message}).`;
      finish({ ok: false, kind: 'error', detail, message: detail });
    });
    child.on('close', () => {
      const lines = errors.split(/\r?\n/).filter((l) => l.trim());
      const detail = lines[lines.length - 1]?.slice(0, 300) ?? 'The connection closed without an SSH answer.';
      finish({ ok: false, kind: 'error', detail, message: detail });
    });
  });
}
