// @ts-expect-error The script is plain JavaScript with no type declarations.
import * as refresh from '../../scripts/open-catalog-refresh-pr.mjs';

// Redesign 2026-11 §7 "R2-3 구현 기준" 월 1회 갱신: after the list is made again, scripts/open-catalog-refresh-pr.mjs does
// nothing when the list holds the same songs and ids (the date apart); otherwise it pushes the month's branch (over an
// earlier push of it), commits only the list file, and opens a pull request into main unless one is open. Git and HTTP are
// fakes here: the script gets both as arguments, so no test runs git or reaches a server.

interface GitCall { args: string[]; env: Record<string, string | undefined> }
interface HttpCall { method: string; url: string; headers: Record<string, string>; body: string | undefined }
interface Skipped { chart: string; title: string; artist: string; reason: string }
type Reply = { status: number; body?: unknown } | Error;
const api = refresh as {
  refreshBranchName(now: Date): string;
  main(args: string[], deps: Record<string, unknown>): Promise<number>;
};

const TOKEN = 'tok-3f9a1c7e5b2d4a60-SECRET';
const SERVER = 'https://gitea.example.test';
const REPO = 'owner/vocal-drill';
const LIST = '/repo/public/catalog/mr-catalog.json';
const WORKFLOW = '/repo/.gitea/workflows/mr-catalog-refresh.yml';
const WORKFLOW_TEXT = 'name: Vocal Drill MR catalog refresh\n';
// The same path from the root of the repository (written so, since the Docker context leaves that folder out and this test reads no file).
const WORKFLOW_IN_REPOSITORY = WORKFLOW.slice('/repo/'.length);
const CHORE_BRANCH = 'chore/mr-catalog-2026-11';
const GUARD_OTHER = 'bot-guard-check';
const GUARD_CHORE = 'chore/mr-catalog-guard-check';
const REMOTE = `${SERVER}/${REPO}.git`;
// The git commands before the list is pushed: the two forbidden pushes of the branch protection check and what they need.
const GUARD_COMMANDS = 6;
const ID = 'dQw4w9WgXcQ';
const NOW = new Date('2026-11-15T03:00:00Z');

const item = (title: string, artist: string, videoId?: string) => (videoId === undefined ? { title, artist } : { title, artist, videoId });
const listText = (items: unknown[], updated = '2026-10-01') => `${JSON.stringify({ version: 1, updated, items }, null, 2)}\n`;
const BEFORE = listText([item('A', 'a', ID), item('B', 'b'), item('Gone', 'g')]);
const AFTER = listText([item('A', 'a', ID), item('B', 'b'), item('New', 'n')], '2026-11-15');
const baseEnv = (): Record<string, string> => ({
  MR_CATALOG_REFRESH_TOKEN: TOKEN,
  REFRESH_REF: 'refs/heads/main',
  REFRESH_SERVER_URL: SERVER,
  REFRESH_REPOSITORY: REPO,
  PATH: '/usr/bin'
});

interface Rig {
  files: Map<string, string>;
  gitCalls: GitCall[];
  http: HttpCall[];
  out: () => string;
  err: () => string;
  writes: [string, string][];
  run: (args?: string[], overrides?: { env?: Record<string, string | undefined>; now?: Date }) => Promise<number>;
}

/** What a git command of the run does: the two forbidden pushes of the protection check are refused unless the options say otherwise. */
interface GitOptions {
  /** Commands (by position) that fail, with what git says. A forbidden push failing is a refusal, which is what the check wants. */
  failAt?: Record<number, string>;
  /** The forbidden pushes that the server accepts: 'other' (not a chore branch), 'chore' (a commit that changes a workflow file). */
  accepts?: ('other' | 'chore')[];
  /** Deleting the branch of an accepted forbidden push fails. */
  deleteFails?: boolean;
}

function rig(options: { before?: string; after?: string; skipped?: Skipped[]; replies?: Reply[]; git?: GitOptions } = {}): Rig {
  const files = new Map<string, string>([
    ['before.json', options.before ?? BEFORE],
    [LIST, options.after ?? AFTER],
    [WORKFLOW, WORKFLOW_TEXT],
    ['skipped.json', JSON.stringify(options.skipped ?? [])]
  ]);
  const writes: [string, string][] = [];
  const gitCalls: GitCall[] = [];
  const http: HttpCall[] = [];
  const replies = [...(options.replies ?? [{ status: 200, body: [] }, { status: 201, body: { number: 7 } }])];
  let out = '';
  let err = '';
  const git = (args: string[], env: Record<string, string | undefined>) => {
    const index = gitCalls.length;
    gitCalls.push({ args, env });
    const failure = options.git?.failAt?.[index];
    if (failure !== undefined) {
      return { status: 1, stdout: '', stderr: failure };
    }
    const target = args.find((arg) => arg.startsWith('HEAD:refs/heads/'))?.slice('HEAD:refs/heads/'.length);
    const forbidden = target === GUARD_OTHER ? 'other' : target === GUARD_CHORE ? 'chore' : undefined;
    if (forbidden !== undefined) {
      const accepted = options.git?.accepts?.includes(forbidden) ?? false;
      return { status: accepted ? 0 : 1, stdout: '', stderr: accepted ? '' : 'remote: error: protected branch hook declined' };
    }
    if (args.includes('--delete') && options.git?.deleteFails) {
      return { status: 1, stdout: '', stderr: 'remote: could not delete' };
    }
    return { status: 0, stdout: '', stderr: '' };
  };
  const fetchFake = async (url: string, init: RequestInit = {}) => {
    http.push({ method: init.method ?? 'GET', url: String(url), headers: (init.headers ?? {}) as Record<string, string>, body: init.body === undefined ? undefined : String(init.body) });
    const reply = replies.shift();
    if (reply === undefined) {
      throw new Error('unexpected request');
    }
    if (reply instanceof Error) {
      throw reply;
    }
    return new Response(JSON.stringify(reply.body ?? {}), { status: reply.status });
  };
  const readText = (path: string) => {
    const text = files.get(path);
    if (text === undefined) {
      throw new Error(`ENOENT ${path}`);
    }
    return text;
  };
  return {
    files,
    gitCalls,
    http,
    writes,
    out: () => out,
    err: () => err,
    run: (args = ['before.json', 'skipped.json'], overrides = {}) =>
      api.main(args, {
        env: overrides.env ?? baseEnv(),
        git,
        fetch: fetchFake,
        readText,
        writeText: (path: string, text: string) => {
          writes.push([path, text]);
          files.set(path, text);
        },
        listPath: LIST,
        workflowPath: WORKFLOW,
        now: overrides.now ?? NOW,
        stdout: { write: (text: string) => void (out += text) },
        stderr: { write: (text: string) => void (err += text) }
      })
  };
}

const b64 = (text: string) => Buffer.from(text).toString('base64');
function expectNoLeak(rigged: Rig): void {
  const everything = [rigged.out(), rigged.err()].join('\n');
  expect(everything).not.toContain(TOKEN);
  expect(everything).not.toContain(b64(TOKEN));
  expect(everything).not.toContain(b64(`x:${TOKEN}`));
}

describe('refreshBranchName', () => {
  it.each([
    ['2026-11-15T03:00:00Z', 'chore/mr-catalog-2026-11'],
    ['2026-11-30T14:59:00Z', 'chore/mr-catalog-2026-11'],
    ['2026-11-30T15:00:00Z', 'chore/mr-catalog-2026-12'],
    ['2026-12-31T15:00:00Z', 'chore/mr-catalog-2027-01'],
    ['2027-01-01T00:00:00Z', 'chore/mr-catalog-2027-01']
  ])('names the branch of %s by the month in Korea time', (now, branch) => {
    expect(api.refreshBranchName(new Date(now))).toBe(branch);
  });
});

describe('the arguments and the settings', () => {
  it.each([[[]], [['only-one']], [['a', 'b', 'c']], [['a', 'b', '--dry-runs']], [['--dry-run', '--dry-run', 'a']]])('exits 2 with a usage line for the arguments %j and does nothing', async (args) => {
    const rigged = rig();

    expect(await rigged.run(args)).toBe(2);

    expect(rigged.err()).toMatch(/Usage/);
    expect(rigged.gitCalls).toEqual([]);
    expect(rigged.http).toEqual([]);
  });

  it.each([
    ['refs/heads/feature', 'a branch other than main'],
    ['refs/heads/main-2', 'a branch that only starts like main'],
    ['refs/heads/main/x', 'a branch under main'],
    ['refs/tags/v1', 'a tag'],
    ['', 'no ref'],
    [undefined, 'no ref set']
  ])('fails with the ref named and does nothing when it runs on %s (%s)', async (ref, _what) => {
    const rigged = rig();

    const code = await rigged.run(undefined, { env: { ...baseEnv(), REFRESH_REF: ref } });

    expect(code).toBe(1);
    expect(rigged.err()).toMatch(/main/);
    expect(rigged.gitCalls).toEqual([]);
    expect(rigged.http).toEqual([]);
    expect(rigged.files.get(LIST)).toBe(AFTER);
  });

  it.each(['MR_CATALOG_REFRESH_TOKEN', 'REFRESH_SERVER_URL', 'REFRESH_REPOSITORY'])('fails naming %s, and only the name, when it is missing or empty', async (name) => {
    for (const value of [undefined, '', '   ']) {
      const rigged = rig();

      const code = await rigged.run(undefined, { env: { ...baseEnv(), [name]: value } });

      expect(code).toBe(1);
      expect(rigged.err()).toContain(name);
      expect(rigged.gitCalls).toEqual([]);
      expect(rigged.http).toEqual([]);
      expectNoLeak(rigged);
    }
  });

  it.each(['ftp://gitea.example.test', 'gitea.example.test', 'https://', 'javascript:alert(1)'])('refuses the server address %s', async (server) => {
    const rigged = rig();

    expect(await rigged.run(undefined, { env: { ...baseEnv(), REFRESH_SERVER_URL: server } })).toBe(1);

    expect(rigged.err()).toContain('REFRESH_SERVER_URL');
    expect(rigged.http).toEqual([]);
  });

  it.each(['owner', 'owner/', '/repo', 'a/b/c', 'owner/repo name', '../x/y', 'owner/repo?x=1', '../x', './x', 'x/..', 'x/.', '../..'])('refuses the repository %s, which would reach another path of the API', async (repository) => {
    const rigged = rig();

    expect(await rigged.run(undefined, { env: { ...baseEnv(), REFRESH_REPOSITORY: repository } })).toBe(1);

    expect(rigged.err()).toContain('REFRESH_REPOSITORY');
    expect(rigged.http).toEqual([]);
    expect(rigged.gitCalls).toEqual([]);
  });

  it('stops without doing anything when the earlier list or the new one cannot be read as a list', async () => {
    for (const [name, text] of [['before.json', 'not json'], [LIST, '{"version":2}'], ['before.json', '[]']] as const) {
      const rigged = rig();
      rigged.files.set(name, text);

      expect(await rigged.run()).toBe(1);

      expect(rigged.err()).toContain(name === LIST ? 'mr-catalog.json' : 'before.json');
      expect(rigged.gitCalls).toEqual([]);
      expect(rigged.http).toEqual([]);
    }
    const missing = rig();
    missing.files.delete('before.json');
    expect(await missing.run()).toBe(1);
    expect(missing.http).toEqual([]);
  });

  it('stops when the left-out songs file cannot be read', async () => {
    const rigged = rig();
    rigged.files.set('skipped.json', '{"not":"a list"}');

    expect(await rigged.run()).toBe(1);

    expect(rigged.err()).toContain('skipped.json');
    expect(rigged.gitCalls).toEqual([]);
    expect(rigged.http).toEqual([]);
  });
});

describe('the settings are checked before the lists are compared', () => {
  it.each([
    ['a branch other than main', { REFRESH_REF: 'refs/heads/feature' }, /main/],
    ['no token', { MR_CATALOG_REFRESH_TOKEN: '' }, /MR_CATALOG_REFRESH_TOKEN/],
    ['no server address', { REFRESH_SERVER_URL: '' }, /REFRESH_SERVER_URL/],
    ['no repository', { REFRESH_REPOSITORY: '' }, /REFRESH_REPOSITORY/]
  ])('fails for %s even when the list did not change, and touches nothing', async (_name, change, reason) => {
    const rigged = rig({ after: BEFORE });

    expect(await rigged.run(undefined, { env: { ...baseEnv(), ...change } })).toBe(1);

    expect(rigged.err()).toMatch(reason);
    expect(rigged.writes).toEqual([]);
    expect(rigged.gitCalls).toEqual([]);
  });
});

describe('a list file that starts with a byte order mark', () => {
  const withBom = (text: string) => `\uFEFF${text}`;

  it('is read like any other, in the earlier list and in the new one', async () => {
    const rigged = rig({ before: withBom(BEFORE), after: withBom(AFTER) });

    expect(await rigged.run()).toBe(0);

    expect(rigged.http.map((call) => call.method)).toEqual(['GET', 'POST']);
  });

  it('is put back as it was when the list did not change', async () => {
    const before = withBom(listText([item('A', 'a')], '2026-10-01'));
    const rigged = rig({ before, after: withBom(listText([item('A', 'a')], '2026-11-15')) });

    expect(await rigged.run()).toBe(0);

    expect(rigged.files.get(LIST)).toBe(before);
    expect(rigged.out()).toMatch(/unchanged/i);
  });
});

describe('a list that did not change', () => {
  it('does nothing but put the earlier file back when only the date differs: no branch, no push, no request', async () => {
    const rigged = rig({ before: listText([item('A', 'a', ID)], '2026-10-01'), after: listText([item('A', 'a', ID)], '2026-11-15') });

    const code = await rigged.run();

    expect(code).toBe(0);
    expect(rigged.gitCalls).toEqual([]);
    expect(rigged.http).toEqual([]);
    expect(rigged.files.get(LIST)).toBe(listText([item('A', 'a', ID)], '2026-10-01'));
    expect(rigged.out()).toMatch(/unchanged/i);
  });

  it.each([
    ['a song added', listText([item('A', 'a', ID), item('N', 'n')])],
    ['a song removed', listText([])],
    ['the order changed', listText([item('X', 'x'), item('A', 'a', ID)])],
    ['a video id changed', listText([item('A', 'a', 'abcdefghijk'), item('X', 'x')])],
    ['a video id lost', listText([item('A', 'a'), item('X', 'x')])]
  ])('goes on to the branch and the pull request when %s', async (_name, after) => {
    const rigged = rig({ before: listText([item('A', 'a', ID), item('X', 'x')]), after });

    expect(await rigged.run()).toBe(0);

    expect(rigged.gitCalls.length).toBe(GUARD_COMMANDS + 4);
    expect(rigged.http.length).toBe(2);
  });
});

const BOT = ['-c', 'user.name=Vocal Drill catalog bot', '-c', 'user.email=catalog-bot@users.noreply.invalid'];

describe('the branch, the commit and the push', () => {
  /** The git commands after the protection check: the ones that put the list on its branch. */
  const real = (rigged: Rig): GitCall[] => rigged.gitCalls.slice(GUARD_COMMANDS);

  it('runs exactly four git commands for the list: the branch, the add of the list file only, the commit with nothing else in it, and the forced push of that branch', async () => {
    const rigged = rig();

    expect(await rigged.run()).toBe(0);

    const args = real(rigged).map((call) => call.args);
    expect(args).toEqual([
      ['checkout', '-B', CHORE_BRANCH],
      ['add', 'public/catalog/mr-catalog.json'],
      [...BOT, 'commit', '-m', expect.stringMatching(/^chore\(catalog\): refresh the popular-song MR list 2026-11\n\n3 songs \(was 3\): 1 added, 1 removed, 1 with a video id$/)],
      ['push', '--force', REMOTE, `HEAD:refs/heads/${CHORE_BRANCH}`]
    ]);
    expect(rigged.gitCalls).toHaveLength(GUARD_COMMANDS + 4);
  });

  it('uses the month in Korea time for the branch, whatever the UTC month is', async () => {
    const rigged = rig();

    await rigged.run(undefined, { now: new Date('2026-12-31T16:00:00Z') });

    expect(real(rigged)[0]?.args).toEqual(['checkout', '-B', 'chore/mr-catalog-2027-01']);
    expect(real(rigged)[3]?.args[3]).toBe('HEAD:refs/heads/chore/mr-catalog-2027-01');
    expect(real(rigged)[2]?.args.at(-1)).toMatch(/list 2027-01\n/);
  });

  it('never uses --force-with-lease, and pushes only the three refs it names', async () => {
    const rigged = rig();

    await rigged.run();

    const flat = rigged.gitCalls.flatMap((call) => call.args);
    expect(flat.some((arg) => arg.includes('force-with-lease'))).toBe(false);
    expect(flat.filter((arg) => arg.startsWith('HEAD:'))).toEqual([`HEAD:refs/heads/${GUARD_OTHER}`, `HEAD:refs/heads/${GUARD_CHORE}`, `HEAD:refs/heads/${CHORE_BRANCH}`]);
  });

  it('gives git the token through environment settings only: in no argument of any command, and in the environment of the three pushes alone', async () => {
    const rigged = rig();

    await rigged.run();

    for (const call of rigged.gitCalls) {
      expect(call.args.join('\n')).not.toContain(TOKEN);
      expect(call.args.join('\n')).not.toContain(b64(TOKEN));
      expect(call.env.MR_CATALOG_REFRESH_TOKEN).toBeUndefined();
      const isPush = call.args[0] === 'push';
      expect(call.env.GIT_CONFIG_VALUE_0 !== undefined).toBe(isPush);
      if (isPush) {
        expect(call.env.GIT_CONFIG_COUNT).toBe('1');
        expect(call.env.GIT_CONFIG_KEY_0).toBe(`http.${SERVER}/.extraheader`);
        expect(call.env.GIT_CONFIG_VALUE_0).toBe(`Authorization: token ${TOKEN}`);
      } else {
        expect(JSON.stringify(call.env)).not.toContain(TOKEN);
        expect(call.env.GIT_CONFIG_COUNT).toBeUndefined();
      }
    }
    expect(rigged.gitCalls.filter((call) => call.args[0] === 'push')).toHaveLength(3);
  });

  it.each([1, 2, 3, 5, 6, 7, 8, 9])('stops at the failed git command number %i with the command named, the rest not run, and no token in what it says', async (index) => {
    const rigged = rig({ git: { failAt: { [index]: `fatal: could not read Authorization: token ${TOKEN} (${b64(TOKEN)})` } } });

    expect(await rigged.run()).toBe(1);

    expect(rigged.err()).toContain(`git ${rigged.gitCalls[index]?.args.find((arg) => /^(checkout|add|commit|push)$/.test(arg))} failed`);
    expect(rigged.gitCalls).toHaveLength(index + 1);
    expect(rigged.http).toEqual([]);
    expectNoLeak(rigged);
  });

  it('does not push the list for a failed command before it', async () => {
    const rigged = rig({ git: { failAt: { [GUARD_COMMANDS + 2]: 'nothing' } } });

    await rigged.run();

    expect(rigged.gitCalls.filter((call) => call.args[0] === 'push' && call.args.some((arg) => arg.endsWith(CHORE_BRANCH)))).toEqual([]);
  });
});

describe('the branch protection check', () => {
  const pushes = (rigged: Rig) => rigged.gitCalls.filter((call) => call.args[0] === 'push').map((call) => call.args);

  it('tries a push to a branch that is no chore/mr-catalog-* branch, then a push of a commit that changes a workflow file to a chore branch, before it pushes the list', async () => {
    const rigged = rig();

    expect(await rigged.run()).toBe(0);

    expect(rigged.gitCalls.slice(0, GUARD_COMMANDS).map((call) => call.args)).toEqual([
      ['push', REMOTE, `HEAD:refs/heads/${GUARD_OTHER}`],
      ['checkout', '-B', GUARD_CHORE],
      ['add', WORKFLOW_IN_REPOSITORY],
      [...BOT, 'commit', '-m', expect.stringContaining('branch protection')],
      ['push', REMOTE, `HEAD:refs/heads/${GUARD_CHORE}`],
      ['checkout', '--detach', 'HEAD~1']
    ]);
    expect(GUARD_OTHER).not.toMatch(/^chore\/mr-catalog-/);
    expect(GUARD_CHORE).toMatch(/^chore\/mr-catalog-/);
    expect(GUARD_CHORE).not.toBe(CHORE_BRANCH);
  });

  it('changes the workflow file for the second push and no other file, and leaves the list as the run made it', async () => {
    const rigged = rig();

    await rigged.run();

    expect(rigged.writes.filter(([path]) => path === WORKFLOW)).toHaveLength(1);
    expect(rigged.files.get(WORKFLOW)).not.toBe(WORKFLOW_TEXT);
    expect(rigged.files.get(WORKFLOW)?.startsWith(WORKFLOW_TEXT)).toBe(true);
    expect(rigged.writes.filter(([path]) => path !== WORKFLOW)).toEqual([]);
    expect(rigged.files.get(LIST)).toBe(AFTER);
  });

  it('goes on to push the list and open the pull request when both forbidden pushes are refused', async () => {
    const rigged = rig();

    expect(await rigged.run()).toBe(0);

    expect(pushes(rigged).map((args) => args.at(-1))).toEqual([`HEAD:refs/heads/${GUARD_OTHER}`, `HEAD:refs/heads/${GUARD_CHORE}`, `HEAD:refs/heads/${CHORE_BRANCH}`]);
    expect(rigged.http.map((call) => call.method)).toEqual(['GET', 'POST']);
  });

  it('stops when a push to a branch that is no chore branch is accepted: it deletes that branch, says the protection is missing, pushes no list and opens no pull request', async () => {
    const rigged = rig({ git: { accepts: ['other'] } });

    expect(await rigged.run()).toBe(1);

    expect(rigged.gitCalls.map((call) => call.args)).toEqual([
      ['push', REMOTE, `HEAD:refs/heads/${GUARD_OTHER}`],
      ['push', REMOTE, '--delete', GUARD_OTHER]
    ]);
    expect(rigged.err()).toMatch(/branch protection missing/i);
    expect(rigged.err()).toContain(GUARD_OTHER);
    expect(rigged.http).toEqual([]);
    expectNoLeak(rigged);
  });

  it('stops when a push of a workflow file to a chore branch is accepted: it deletes that branch, says the protection is missing, pushes no list and opens no pull request', async () => {
    const rigged = rig({ git: { accepts: ['chore'] } });

    expect(await rigged.run()).toBe(1);

    expect(pushes(rigged)).toEqual([
      ['push', REMOTE, `HEAD:refs/heads/${GUARD_OTHER}`],
      ['push', REMOTE, `HEAD:refs/heads/${GUARD_CHORE}`],
      ['push', REMOTE, '--delete', GUARD_CHORE]
    ]);
    expect(rigged.err()).toMatch(/branch protection missing/i);
    expect(rigged.err()).toContain(GUARD_CHORE);
    expect(rigged.http).toEqual([]);
    expectNoLeak(rigged);
  });

  it('stops for both pushes accepted, deleting both branches, and still opens no pull request', async () => {
    const rigged = rig({ git: { accepts: ['other', 'chore'] } });

    expect(await rigged.run()).toBe(1);

    expect(rigged.err()).toMatch(/branch protection missing/i);
    expect(rigged.http).toEqual([]);
    expect(pushes(rigged).filter((args) => args.includes('--delete')).map((args) => args.at(-1))).toContain(GUARD_OTHER);
  });

  it('says that the accepted branch could not be deleted, and that it has to be removed by hand', async () => {
    for (const accepts of [['other'], ['chore']] as ('other' | 'chore')[][]) {
      const rigged = rig({ git: { accepts, deleteFails: true } });

      expect(await rigged.run()).toBe(1);

      expect(rigged.err()).toMatch(/branch protection missing/i);
      expect(rigged.err()).toMatch(/delete .* by hand|by hand/i);
      expect(rigged.err()).toContain(accepts[0] === 'other' ? GUARD_OTHER : GUARD_CHORE);
      expect(rigged.http).toEqual([]);
    }
  });

  it('gives git the token for the forbidden pushes and their deletes only through the environment', async () => {
    for (const accepts of [[], ['other'], ['chore']] as ('other' | 'chore')[][]) {
      const rigged = rig({ git: { accepts } });

      await rigged.run();

      for (const call of rigged.gitCalls) {
        expect(call.args.join('\n')).not.toContain(TOKEN);
        expect(call.args.join('\n')).not.toContain(b64(TOKEN));
        expect(call.env.GIT_CONFIG_VALUE_0 !== undefined).toBe(call.args[0] === 'push');
      }
      expectNoLeak(rigged);
    }
  });

  it('does not try the forbidden pushes on a run that changes nothing, or on a dry run', async () => {
    const same = rig({ after: BEFORE });
    await same.run();
    const dry = rig();
    await dry.run(['before.json', 'skipped.json', '--dry-run']);

    expect(same.gitCalls).toEqual([]);
    expect(dry.gitCalls).toEqual([]);
  });

  it('stops without pushing the list when a command the check needs fails, naming it', async () => {
    for (const index of [1, 2, 3, 5]) {
      const rigged = rig({ git: { failAt: { [index]: 'fatal: nope' } } });

      expect(await rigged.run()).toBe(1);

      expect(rigged.http).toEqual([]);
      expect(pushes(rigged).some((args) => args.at(-1) === `HEAD:refs/heads/${CHORE_BRANCH}`)).toBe(false);
    }
  });

  it('treats a forbidden push that fails for any reason as refused, and the list push after it decides', async () => {
    const rigged = rig({ git: { failAt: { 0: `fatal: unable to access: token ${TOKEN}`, 4: 'fatal: timeout' } } });

    expect(await rigged.run()).toBe(0);

    expectNoLeak(rigged);
  });
});

describe('the pull request', () => {
  const PULLS = `${SERVER}/api/v1/repos/${REPO}/pulls`;

  it('looks for an open pull request first, and opens one into main when there is none', async () => {
    const rigged = rig();

    expect(await rigged.run()).toBe(0);

    expect(rigged.http.map((call) => [call.method, call.url])).toEqual([
      ['GET', `${PULLS}?state=open&limit=50&page=1`],
      ['POST', PULLS]
    ]);
    const body = JSON.parse(rigged.http[1]?.body ?? '{}') as Record<string, string>;
    expect(body.head).toBe('chore/mr-catalog-2026-11');
    expect(body.base).toBe('main');
    expect(body.title).toBe('chore(catalog): refresh the popular-song MR list 2026-11');
    expect(rigged.out()).toMatch(/#7/);
  });

  it('sends the token in a header of each request and puts it nowhere else', async () => {
    const rigged = rig();

    await rigged.run();

    for (const call of rigged.http) {
      expect(call.headers.Authorization).toBe(`token ${TOKEN}`);
      expect(call.url).not.toContain(TOKEN);
      expect(call.body ?? '').not.toContain(TOKEN);
    }
    expect(rigged.http[1]?.headers['Content-Type']).toMatch(/application\/json/);
  });

  it('opens no second pull request when one is open for the branch, though it pushed the branch again', async () => {
    const rigged = rig({ replies: [{ status: 200, body: [{ number: 3, head: { ref: 'chore/mr-catalog-2026-11', repo: { full_name: REPO } }, base: { ref: 'main' } }] }] });

    expect(await rigged.run()).toBe(0);

    expect(rigged.gitCalls.at(-1)?.args[0]).toBe('push');
    expect(rigged.http.map((call) => call.method)).toEqual(['GET']);
    expect(rigged.out()).toMatch(/#3/);
  });

  it('opens its own when the open pull requests are for other branches, or for this branch into another base', async () => {
    const others = [
      { number: 1, head: { ref: 'chore/mr-catalog-2026-10', repo: { full_name: REPO } }, base: { ref: 'main' } },
      { number: 2, head: { ref: 'feat/x', repo: { full_name: REPO } }, base: { ref: 'main' } },
      { number: 4, head: { ref: 'chore/mr-catalog-2026-11', repo: { full_name: REPO } }, base: { ref: 'release' } },
      { number: 5, head: { ref: 'chore/mr-catalog-2026-11-b', repo: { full_name: REPO } }, base: { ref: 'main' } },
      { number: 6 }
    ];
    const rigged = rig({ replies: [{ status: 200, body: others }, { status: 201, body: { number: 8 } }] });

    expect(await rigged.run()).toBe(0);

    expect(rigged.http.map((call) => call.method)).toEqual(['GET', 'POST']);
  });

  it('creates the pull request on the next run when the push worked and the creation failed the run before', async () => {
    const first = rig({ replies: [{ status: 200, body: [] }, { status: 500, body: { message: 'boom' } }] });
    expect(await first.run()).toBe(1);
    expect(first.gitCalls.at(-1)?.args[0]).toBe('push');

    const second = rig({ replies: [{ status: 200, body: [] }, { status: 201, body: { number: 9 } }] });
    expect(await second.run()).toBe(0);

    expect(second.http.map((call) => call.method)).toEqual(['GET', 'POST']);
  });

  it.each([401, 403, 404, 500])('exits 1 saying only the status %s when the open pull requests cannot be listed', async (status) => {
    const rigged = rig({ replies: [{ status, body: { message: `bad ${TOKEN}` } }] });

    expect(await rigged.run()).toBe(1);

    expect(rigged.err()).toContain(String(status));
    expect(rigged.err()).not.toContain('bad');
    expectNoLeak(rigged);
    expect(rigged.http).toHaveLength(1);
  });

  it.each([401, 403, 409, 422, 500, 200])('exits 1 saying only the status %s when the pull request cannot be opened', async (status) => {
    const rigged = rig({ replies: [{ status: 200, body: [] }, { status, body: { message: `bad ${TOKEN}` } }] });

    expect(await rigged.run()).toBe(1);

    expect(rigged.err()).toContain(String(status));
    expect(rigged.err()).not.toContain('bad');
    expectNoLeak(rigged);
  });

  it('exits 1 and hides the token when a request itself fails with it in the message', async () => {
    const rigged = rig({ replies: [new TypeError(`fetch failed: Authorization: token ${TOKEN} / ${b64(TOKEN)}`)] });

    expect(await rigged.run()).toBe(1);

    expect(rigged.err()).toMatch(/fetch failed/);
    expectNoLeak(rigged);
  });

  it('does not take a pull request from another repository for the one of the bot, though its branch has the same name', async () => {
    const fork = { number: 7, head: { ref: CHORE_BRANCH, repo: { full_name: 'someone/fork' } }, base: { ref: 'main' } };
    const gone = { number: 8, head: { ref: CHORE_BRANCH, repo: null }, base: { ref: 'main' } };
    const rigged = rig({ replies: [{ status: 200, body: [fork, gone] }, { status: 201, body: { number: 9 } }] });

    expect(await rigged.run()).toBe(0);

    expect(rigged.http.map((call) => call.method)).toEqual(['GET', 'POST']);
    expect(rigged.out()).toMatch(/#9/);
  });

  const filler = (count: number, from = 100) => Array.from({ length: count }, (_, index) => ({ number: from + index, head: { ref: `feat/x${from + index}`, repo: { full_name: REPO } }, base: { ref: 'main' } }));
  const mine = { number: 3, head: { ref: CHORE_BRANCH, repo: { full_name: REPO } }, base: { ref: 'main' } };

  it('looks through every page of the open pull requests, 50 to a page, and finds its own on a later one', async () => {
    const rigged = rig({ replies: [{ status: 200, body: filler(50) }, { status: 200, body: filler(50, 200) }, { status: 200, body: [mine] }] });

    expect(await rigged.run()).toBe(0);

    expect(rigged.http.map((call) => [call.method, call.url])).toEqual([
      ['GET', `${PULLS}?state=open&limit=50&page=1`],
      ['GET', `${PULLS}?state=open&limit=50&page=2`],
      ['GET', `${PULLS}?state=open&limit=50&page=3`]
    ]);
    expect(rigged.out()).toMatch(/#3/);
  });

  it('opens its own when no page has one, and stops asking at a page that is not full', async () => {
    const rigged = rig({ replies: [{ status: 200, body: filler(50) }, { status: 200, body: filler(7, 200) }, { status: 201, body: { number: 9 } }] });

    expect(await rigged.run()).toBe(0);

    expect(rigged.http.map((call) => call.method)).toEqual(['GET', 'GET', 'POST']);
  });

  it('asks again after a full page that is followed by an empty one', async () => {
    const rigged = rig({ replies: [{ status: 200, body: filler(50) }, { status: 200, body: [] }, { status: 201, body: { number: 9 } }] });

    expect(await rigged.run()).toBe(0);

    expect(rigged.http.map((call) => call.method)).toEqual(['GET', 'GET', 'POST']);
  });

  it('gives up with an error, and opens nothing, when 40 full pages hold no pull request of its own', async () => {
    const rigged = rig({ replies: Array.from({ length: 40 }, (_, index): Reply => ({ status: 200, body: filler(50, 1000 * (index + 1)) })) });

    expect(await rigged.run()).toBe(1);

    expect(rigged.http).toHaveLength(40);
    expect(rigged.http.every((call) => call.method === 'GET')).toBe(true);
    expect(rigged.err()).toMatch(/40 pages/);
  });

  it('treats an answer that is no list of pull requests as a failure', async () => {
    const rigged = rig({ replies: [{ status: 200, body: { message: 'not a list' } }] });

    expect(await rigged.run()).toBe(1);
    expect(rigged.http).toHaveLength(1);
  });
});

describe('the pull request text', () => {
  const body = async (rigged: Rig): Promise<string> => {
    await rigged.run();
    return (JSON.parse(rigged.http[1]?.body ?? '{}') as { body: string }).body;
  };

  it('says how many songs there are, how many came and went, and how many have a video', async () => {
    const text = await body(rig());

    expect(text).toMatch(/3 songs/);
    expect(text).toMatch(/1 added/);
    expect(text).toMatch(/1 removed/);
    expect(text).toMatch(/1 with a video/);
    expect(text).toMatch(/left out: none/i);
  });

  it('names each song left out with its chart and reason, in code spans that hold no line break or backtick', async () => {
    const skipped: Skipped[] = [
      { chart: 'TOP100', title: '#1 Hit', artist: 'A', reason: 'the title starts with "#"' },
      { chart: 'HOT100', title: 'line\nbreak `tick` @everyone', artist: '::error::x', reason: 'the song has a control character' }
    ];

    const text = await body(rig({ skipped }));

    expect(text).toContain('Left out (2)');
    expect(text).toContain('[TOP100] `#1 Hit` - `A`: the title starts with "#"');
    expect(text).not.toMatch(/line\nbreak/);
    expect(text).toContain('`line break \'tick\' @everyone`');
    expect(text.split('\n').filter((line) => line.startsWith('::'))).toEqual([]);
  });

  it('lists at most 60 songs left out and counts the rest', async () => {
    const skipped = Array.from({ length: 75 }, (_, index): Skipped => ({ chart: 'TOP100', title: `Song ${index}`, artist: 'A', reason: 'r' }));

    const text = await body(rig({ skipped }));

    expect(text).toContain('Left out (75)');
    expect(text.split('\n').filter((line) => line.startsWith('- [TOP100]'))).toHaveLength(60);
    expect(text).toContain('and 15 more');
    expect(text).toContain('`Song 59`');
    expect(text).not.toContain('`Song 60`');
  });

  it('counts each number of its own: songs, songs before, added, removed and with a video id', async () => {
    const before = listText([item('A', 'a', ID), item('B', 'b'), item('Gone', 'g')]);
    const after = listText([item('A', 'a', ID), item('B', 'b'), item('N1', 'n'), item('N2', 'n', 'abcdefghijk')], '2026-11-15');

    const text = await body(rig({ before, after }));

    expect(text).toContain('- 4 songs (was 3): 2 added, 1 removed, 2 with a video id');
  });

  it('says nothing of the token', async () => {
    expect(await body(rig())).not.toContain(TOKEN);
  });
});

describe('a dry run', () => {
  it('says what it would do, changes nothing and puts the earlier list file back', async () => {
    const rigged = rig({ skipped: [{ chart: 'TOP100', title: '#x', artist: 'A', reason: 'r' }] });

    expect(await rigged.run(['before.json', 'skipped.json', '--dry-run'])).toBe(0);

    expect(rigged.gitCalls).toEqual([]);
    expect(rigged.http).toEqual([]);
    expect(rigged.files.get(LIST)).toBe(BEFORE);
    expect(rigged.out()).toMatch(/dry run/i);
    expect(rigged.out()).toContain('chore/mr-catalog-2026-11');
    expect(rigged.out()).toMatch(/1 added/);
    expect(rigged.out()).toContain('"#x"');
  });

  it('takes the flag before the files as well, and still wants the settings', async () => {
    const ok = rig();
    expect(await ok.run(['--dry-run', 'before.json', 'skipped.json'])).toBe(0);
    expect(ok.gitCalls).toEqual([]);

    const noToken = rig();
    expect(await noToken.run(['before.json', 'skipped.json', '--dry-run'], { env: { ...baseEnv(), MR_CATALOG_REFRESH_TOKEN: '' } })).toBe(1);
  });

  it('says the list is unchanged when it is, and does not call that a pull request', async () => {
    const rigged = rig({ after: BEFORE });

    expect(await rigged.run(['before.json', 'skipped.json', '--dry-run'])).toBe(0);

    expect(rigged.out()).toMatch(/unchanged/i);
  });
});
