/**
 * nodehub CLI: read and record machine history from the terminal (used by Claude Code).
 *
 *   nodehub login                      connect this PC (approve it in the browser)
 *   nodehub machine <host>             configuration, profile and recent sessions
 *   nodehub history <host>             full session history
 *   nodehub log <host> --file s.json   record a session
 *   nodehub update <id> --file s.json  correct a recorded session (only the fields given)
 *   nodehub profile <host> --file p.md replace the machine profile
 *   nodehub keys [sync]                list the team's SSH keys / apply them to every client PC
 *
 * Run through nodehub.cmd at the repository root. See docs/cli.md.
 */
import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import readline from 'readline';

import { keyBody, ownPublicKeys, syncKeys, syncOs, SyncTarget } from './keys-sync';
import { apiErrorText, cliLanguage, clientTagFromServer, m, resultWord, setClientTag, setCliLanguage } from './messages';

// ---------------------------------------------------------------------------
// Config: %APPDATA%\nodehub\cli.json (or ~/.config/nodehub/cli.json)
// ---------------------------------------------------------------------------

interface CliConfig {
  url  : string;
  token: string;
}

const CONFIG_DIR = path.join(process.env.APPDATA ?? path.join(os.homedir(), '.config'), 'nodehub');
const CONFIG_FILE = path.join(CONFIG_DIR, 'cli.json');
const DEFAULT_URL = 'http://127.0.0.1:8737';

function loadConfig(): CliConfig | null {
  try {
    return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf-8'));
  } catch {
    return null;
  }
}

function saveConfig(config: CliConfig): void {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2), { encoding: 'utf-8', mode: 0o600 });
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

class CliError extends Error {}

function parseArgs(argv: string[]): { positional: string[]; flags: Record<string, string | true> } {
  const positional: string[] = [];
  const flags: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) { flags[arg.slice(2)] = next; i++; }
      else flags[arg.slice(2)] = true;
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

function flag(flags: Record<string, string | true>, name: string): string | undefined {
  const v = flags[name];
  return typeof v === 'string' ? v : undefined;
}

function requireHost(positional: string[]): string {
  const host = positional[1];
  if (!host || !/^[A-Za-z0-9-]{1,63}$/.test(host)) throw new CliError(m().badHost);
  return host;
}

/** Low-level request; returns the status and parsed body, throwing only on network errors. */
async function request(url: string, method: string, route: string, body?: unknown, token?: string) {
  let res: Response;
  try {
    res = await fetch(`${url}${route}`, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new CliError(m().cannotReach(url));
  }
  const data = res.status === 204 ? undefined : await res.json().catch(() => ({ error: res.statusText }));
  return { status: res.status, ok: res.ok, data };
}

function errorMessage(
  data: { error?: string; code?: string; details?: Array<{ message: string; path: string[] }> } | undefined, status: number,
): string {
  const details = Array.isArray(data?.details) ? ` ${data!.details.map((d) => `${d.path.join('.')}: ${d.message}`).join('; ')}` : '';
  return `${apiErrorText(data?.code, data?.error ?? `HTTP ${status}`)}${details}`;
}

/** Authenticated API call with the saved token. */
async function api<T>(method: string, route: string, body?: unknown): Promise<T> {
  const config = loadConfig();
  if (!config) throw new CliError(m().notConnected);
  const res = await request(config.url, method, route, body, config.token);
  if (res.status === 401) throw new CliError(m().disconnected);
  if (!res.ok) throw new CliError(errorMessage(res.data, res.status));
  return res.data as T;
}

function openBrowser(url: string): void {
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url]]
    : process.platform === 'darwin' ? ['open', [url]]
    : ['xdg-open', [url]];
  spawn(cmd, args, { stdio: 'ignore', detached: true, windowsVerbatimArguments: true }).unref();
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const date = (iso: string) => new Date(iso).toISOString().slice(0, 16).replace('T', ' ');

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------

interface Session {
  id: number; host: string; client: string | null; technician: { name: string } | null;
  summary: string; problem: string; diagnosis: string; actions: string; result: string; pending: string;
  createdAt: string; updatedAt: string | null;
}

function printSession(s: Session): void {
  const t = m();
  console.log(`\n### #${s.id} ${date(s.createdAt)}: ${s.summary}${s.updatedAt ? ` ${t.edited(date(s.updatedAt))}` : ''}`);
  console.log(`- ${t.technician}: ${s.technician?.name ?? t.deletedUser}`);
  for (const [label, value] of [[t.problem, s.problem], [t.diagnosis, s.diagnosis], [t.actions, s.actions]] as const) {
    if (value) console.log(`- ${label}: ${value}`);
  }
  console.log(`- ${t.result}: ${resultWord(s.result)}`);
  if (s.pending) console.log(`- ${t.pending}: ${s.pending}`);
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

/**
 * Connects this PC: asks the server for a connection request, opens the browser on the
 * dashboard's approval page and waits until a signed-in user approves it.
 */
async function cmdLogin(flags: Record<string, string | true>) {
  const url = (flag(flags, 'url') ?? loadConfig()?.url ?? DEFAULT_URL).replace(/\/+$/, '');
  const deviceName = (flag(flags, 'name') ?? os.hostname()).slice(0, 64);

  const start = await request(url, 'POST', '/api/cli-login', { deviceName });
  if (!start.ok) throw new CliError(errorMessage(start.data, start.status));
  const { deviceCode, userCode, expiresIn, interval } = start.data as
    { deviceCode: string; userCode: string; expiresIn: number; interval: number };

  const approveUrl = `${url}/connect?code=${userCode}`;
  console.log(`${m().connecting(deviceName)}\n`);
  console.log(m().approveAt(approveUrl));
  console.log(`${m().code(userCode)}\n`);
  if (!flags['no-browser']) openBrowser(approveUrl);
  console.log(m().waiting);

  const deadline = Date.now() + expiresIn * 1000;
  while (Date.now() < deadline) {
    await sleep(interval * 1000);
    const res = await request(url, 'POST', '/api/cli-login/poll', { deviceCode });
    if (res.status === 202) continue;
    if (!res.ok) throw new CliError(errorMessage(res.data, res.status));

    const { token, user } = res.data as { token: string; user: { name: string; username: string } };
    saveConfig({ url, token });
    console.log(`\n${m().connected(user.name, user.username)}`);
    return;
  }
  throw new CliError(m().expired);
}

/** Exit code 0 if this PC is connected (used by the launcher with --quiet). */
async function cmdWhoami(quiet: boolean) {
  if (quiet) {
    const config = loadConfig();
    const res = config ? await request(config.url, 'GET', '/api/auth/me', undefined, config.token).catch(() => null) : null;
    process.exitCode = res?.ok ? 0 : 1; // not process.exit(): it can crash on Windows while sockets close
    return;
  }
  const me = await api<{ name: string; username: string; role: string }>('GET', '/api/auth/me');
  console.log(m().whoami(me.name, me.username, me.role.toLowerCase(), loadConfig()!.url));
  console.log(m().teamLanguage);
}

async function cmdMachine(host: string, json: boolean) {
  const machine = await api<{
    host: string; displayName: string; client: string; sshUser: string; notes: string; profile: string; os: string | null;
    recentSessions: Session[]; totalSessions: number;
  }>('GET', `/api/machines/${encodeURIComponent(host)}`);
  if (json) return console.log(JSON.stringify(machine, null, 2));

  const t = m();
  console.log(`# ${machine.host}\n`);
  console.log(`${t.recordsLanguage}\n`);
  if (machine.displayName) console.log(`${t.name}: ${machine.displayName}`);
  console.log(`${t.client}: ${machine.client}`);
  console.log(`${t.sshUser}: ${machine.sshUser}`);
  if (machine.os) console.log(`${t.os}: ${machine.os}`);
  if (machine.notes) console.log(`${t.notes}: ${machine.notes}`);
  console.log(`\n## ${t.profile}\n\n${machine.profile || t.emptyProfile}`);
  console.log(`\n## ${t.recentSessions(machine.recentSessions.length, machine.totalSessions)}`);
  if (machine.recentSessions.length === 0) console.log(`\n${t.noSessions}`);
  machine.recentSessions.forEach(printSession);
}

async function cmdHistory(host: string, flags: Record<string, string | true>) {
  const limit = Number(flag(flags, 'limit') ?? 50);
  const { sessions, total } = await api<{ sessions: Session[]; total: number }>(
    'GET', `/api/machines/${encodeURIComponent(host)}/sessions?limit=${limit}`);
  if (flags.json) return console.log(JSON.stringify({ sessions, total }, null, 2));
  console.log(m().historyTitle(host, sessions.length, total));
  sessions.forEach(printSession);
}

async function cmdLog(host: string, flags: Record<string, string | true>) {
  const body = sessionFields(flags);
  const s = await api<Session>('POST', `/api/machines/${encodeURIComponent(host)}/sessions`, body);
  console.log(m().recorded(s.id, s.host, resultWord(s.result)));
}

/** Session fields from --file (JSON) or from flags; only what's given is sent. */
function sessionFields(flags: Record<string, string | true>): Record<string, string> {
  const file = flag(flags, 'file');
  if (file) return JSON.parse(fs.readFileSync(file, 'utf-8').replace(/^\uFEFF/, ''));
  return Object.fromEntries(['summary', 'problem', 'diagnosis', 'actions', 'result', 'pending']
    .flatMap((k) => (flag(flags, k) !== undefined ? [[k, flag(flags, k)!]] : [])));
}

async function cmdUpdate(positional: string[], flags: Record<string, string | true>) {
  const id = Number(String(positional[1] ?? '').replace(/^#/, ''));
  if (!Number.isInteger(id) || id < 1) throw new CliError(m().badSessionId);
  const s = await api<Session>('PATCH', `/api/sessions/${id}`, sessionFields(flags));
  console.log(m().updated(s.id, s.host, resultWord(s.result), s.pending));
}

interface TeamKey {
  fingerprint: string; name: string; comment: string; key: string; effective: boolean;
  owner: { name: string; username: string; active: boolean } | null;
}

/** Asks a yes/no question on the terminal (y/s = yes). */
function confirm(question: string): Promise<boolean> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(question, (answer) => { rl.close(); resolve(/^[ys]/i.test(answer.trim())); }));
}
interface MachineRow { host: string; displayName: string; sshUser: string | null; configured: boolean; online: boolean; os: string | null }

/**
 * nodehub keys: the team list.
 * nodehub keys sync [--host h] [--dry-run] [--yes] [--force]: apply the effective keys to client PCs.
 * In a terminal it first shows what would change and asks before applying (--yes skips the question).
 */
async function cmdKeys(positional: string[], flags: Record<string, string | true>) {
  const t = m();
  const all = await api<TeamKey[]>('GET', '/api/keys');

  if (positional[1] !== 'sync') {
    if (all.length === 0) return console.log(t.keysNone);
    console.log(t.keysTitle(all.length));
    for (const k of all) {
      const who = k.owner ? `${k.owner.name} (${k.owner.username})` : t.keysService;
      console.log(`  ${k.fingerprint}  ${who} · ${k.name}${k.effective ? '' : `  [${t.keysInactive}]`}`);
    }
    return console.log(`\n${t.keysHint}`);
  }

  // Only effective keys: owners whose account is active, plus service keys
  const keys = all.filter((k) => k.effective);

  // Safety: never empty the machines, and never cut off the PC doing the sync
  if (keys.length === 0) throw new CliError(t.syncNoKeys);
  const team = new Set(keys.map((k) => keyBody(k.key)));
  if (!flags.force && !ownPublicKeys().some((k) => team.has(k))) throw new CliError(t.syncOwnMissing);

  const onlyHost = flag(flags, 'host')?.toLowerCase();
  const { machines } = await api<{ machines: MachineRow[] }>('GET', '/api/machines');
  const configured = machines.filter((mc) => mc.configured && (!onlyHost || mc.host.toLowerCase() === onlyHost));
  const targets: SyncTarget[] = configured.filter((mc) => mc.online)
    .map((mc) => ({ host: mc.host, label: mc.displayName ? `${mc.displayName} (${mc.host})` : mc.host, sshUser: mc.sshUser ?? 'nodehub', os: syncOs(mc.os) }));
  const offline = configured.length - targets.length;

  if (targets.length === 0) {
    console.log(t.syncNothing);
  } else {
    let dryRun = Boolean(flags['dry-run']);
    let toApply = targets;

    // Interactive: preview first, then ask (the dashboard's "Sync keys" button opens this in a window)
    if (!dryRun && !flags.yes && process.stdin.isTTY) {
      console.log(t.syncPreview);
      const preview = await syncKeys(targets, keys.map((k) => k.key), true, (r) => console.log(
        r.status === 'failed' ? t.syncFailed(r.target.label, r.error ?? '')
          : r.status === 'unchanged' ? t.syncUnchanged(r.target.label)
          : t.syncWouldUpdate(r.target.label, r.added, r.removed)));
      toApply = preview.filter((r) => r.status === 'updated').map((r) => r.target);
      if (toApply.length === 0) {
        console.log(`\n${t.syncSummary(0, preview.filter((r) => r.status === 'unchanged').length, preview.filter((r) => r.status === 'failed').length)}`);
        if (offline > 0) console.log(t.syncSkipped(offline));
        return;
      }
      if (!(await confirm(`\n${t.syncConfirm}`))) return console.log(t.syncCancelled);
      dryRun = false;
    }

    console.log(t.syncStart(toApply.length, keys.length, dryRun));
    const results = await syncKeys(toApply, keys.map((k) => k.key), dryRun, (r) => console.log(
      r.status === 'failed' ? t.syncFailed(r.target.label, r.error ?? '')
        : r.status === 'unchanged' ? t.syncUnchanged(r.target.label)
        : dryRun ? t.syncWouldUpdate(r.target.label, r.added, r.removed)
        : t.syncUpdated(r.target.label, r.added, r.removed)));
    const count = (s: string) => results.filter((r) => r.status === s).length;
    console.log(`\n${t.syncSummary(count('updated'), count('unchanged'), count('failed'))}`);
    if (count('failed') > 0) process.exitCode = 1;
  }
  if (offline > 0) console.log(t.syncSkipped(offline));
}

async function cmdProfile(host: string, flags: Record<string, string | true>) {
  const file = flag(flags, 'file');
  const text = flag(flags, 'text');
  if (!file && text === undefined) throw new CliError(m().profileUsage);
  const profile = file ? fs.readFileSync(file, 'utf-8').replace(/^﻿/, '') : text!;
  await api('PUT', `/api/machines/${encodeURIComponent(host)}/profile`, { profile });
  console.log(m().profileUpdated(host));
}

const HELP = `nodehub CLI

  nodehub login [--url http://127.0.0.1:8737] [--name PC-NAME] [--no-browser]
                                           connect this PC (approve it in the browser)
  nodehub logout                           forget this PC's token
  nodehub whoami [--quiet]
  nodehub machine <host> [--json]          configuration, profile and recent sessions
  nodehub history <host> [--limit 50] [--json]
  nodehub log <host> --file session.json   record a session (JSON with summary, problem,
                                           diagnosis, actions, result, pending)
  nodehub log <host> --summary "..." --result fixed|partial|unresolved [--problem ...] ...
  nodehub update <id> --file changes.json  correct a recorded session: only the fields given
                                           change (e.g. {"pending": "", "result": "fixed"})
  nodehub update <id> --pending "" --result fixed
  nodehub profile <host> --file profile.md replace the machine profile (Markdown)
  nodehub keys                             list the team's SSH public keys
  nodehub keys sync [--host h] [--dry-run] [--yes]
                                           make every online client PC accept exactly the
                                           team's active keys (run on a PC that already has
                                           access); asks before applying unless --yes

Docs: docs/cli.md`;

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

/** Team language for the CLI's messages (public endpoint; English if the server can't be reached). */
async function loadLanguage(flags: Record<string, string | true>): Promise<void> {
  const url = (flag(flags, 'url') ?? loadConfig()?.url ?? DEFAULT_URL).replace(/\/+$/, '');
  try {
    const res = await fetch(`${url}/api/settings`, { signal: AbortSignal.timeout(3000) });
    if (res.ok) {
      const settings = (await res.json()) as { language?: string; clientTag?: string };
      setCliLanguage(settings.language);
      setClientTag(settings.clientTag);
    }
  } catch { /* keep English; the command itself reports connection problems */ }
}

async function main() {
  const { positional, flags } = parseArgs(process.argv.slice(2));
  if (positional[0] && !(positional[0] === 'whoami' && flags.quiet)) await loadLanguage(flags);
  switch (positional[0]) {
    case 'login'  : return cmdLogin(flags);
    case 'logout' : fs.rmSync(CONFIG_FILE, { force: true }); return console.log(m().loggedOut);
    case 'whoami' : return cmdWhoami(Boolean(flags.quiet));
    case 'machine': return cmdMachine(requireHost(positional), Boolean(flags.json));
    case 'history': return cmdHistory(requireHost(positional), flags);
    case 'log'    : return cmdLog(requireHost(positional), flags);
    case 'update' : return cmdUpdate(positional, flags);
    case 'language': return console.log(cliLanguage());   // team language (en | pt)
    // For launcher/open.ps1 on technician PCs: "<language> <clientTag>" from the server
    case 'launcher-info': return console.log(`${cliLanguage()} ${clientTagFromServer()}`.trim());
    case 'profile': return cmdProfile(requireHost(positional), flags);
    case 'keys'   : return cmdKeys(positional, flags);
    default       : return console.log(HELP);
  }
}

main().catch((err) => {
  console.error(`${m().error}: ${err instanceof CliError ? err.message : (err as Error).stack}`);
  process.exitCode = 1;
});
