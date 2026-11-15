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
  run: (args?: string[], overrides?: { env?: Record<string, string | undefined>; now?: Date }) => Promise<number>;
}

function rig(options: { before?: string; after?: string; skipped?: Skipped[]; replies?: Reply[]; gitFails?: { subcommand: string; stderr: string } } = {}): Rig {
  const files = new Map<string, string>([
    ['before.json', options.before ?? BEFORE],
    [LIST, options.after ?? AFTER],
    ['skipped.json', JSON.stringify(options.skipped ?? [])]
  ]);
  const gitCalls: GitCall[] = [];
  const http: HttpCall[] = [];
  const replies = [...(options.replies ?? [{ status: 200, body: [] }, { status: 201, body: { number: 7 } }])];
  let out = '';
  let err = '';
  const git = (args: string[], env: Record<string, string | undefined>) => {
    gitCalls.push({ args, env });
    const failing = options.gitFails !== undefined && args.includes(options.gitFails.subcommand);
    return { status: failing ? 1 : 0, stdout: '', stderr: failing ? options.gitFails?.stderr ?? '' : '' };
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
    out: () => out,
    err: () => err,
    run: (args = ['before.json', 'skipped.json'], overrides = {}) =>
      api.main(args, {
        env: overrides.env ?? baseEnv(),
        git,
        fetch: fetchFake,
        readText,
        writeText: (path: string, text: string) => void files.set(path, text),
        listPath: LIST,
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

    expect(rigged.gitCalls.length).toBe(4);
    expect(rigged.http.length).toBe(2);
  });
});

describe('the branch, the commit and the push', () => {
  it('runs exactly four git commands: the branch, the add of the list file only, the commit and the forced push of that branch', async () => {
    const rigged = rig();

    expect(await rigged.run()).toBe(0);

    const args = rigged.gitCalls.map((call) => call.args);
    expect(args[0]).toEqual(['checkout', '-B', 'chore/mr-catalog-2026-11']);
    expect(args[1]).toEqual(['add', 'public/catalog/mr-catalog.json']);
    expect(args[2]).toEqual(expect.arrayContaining(['commit', '-m']));
    expect(args[2]?.filter((arg) => arg.startsWith('user.'))).toHaveLength(2);
    expect(args[3]).toEqual(['push', '--force', `${SERVER}/${REPO}.git`, 'HEAD:refs/heads/chore/mr-catalog-2026-11']);
    expect(args).toHaveLength(4);
  });

  it('commits as a bot identity of its own, with the month in the message', async () => {
    const rigged = rig();

    await rigged.run();

    const commit = rigged.gitCalls[2]?.args.join(' ') ?? '';
    expect(commit).toMatch(/-c user\.name=[^ ]/);
    expect(commit).toMatch(/-c user\.email=\S+@\S+/);
    expect(commit).toContain('2026-11');
  });

  it('uses the month in Korea time for the branch, whatever the UTC month is', async () => {
    const rigged = rig();

    await rigged.run(undefined, { now: new Date('2026-12-31T16:00:00Z') });

    expect(rigged.gitCalls[0]?.args).toEqual(['checkout', '-B', 'chore/mr-catalog-2027-01']);
    expect(rigged.gitCalls[3]?.args[3]).toBe('HEAD:refs/heads/chore/mr-catalog-2027-01');
  });

  it('never uses --force-with-lease and never pushes any other ref', async () => {
    const rigged = rig();

    await rigged.run();

    const flat = rigged.gitCalls.flatMap((call) => call.args);
    expect(flat.some((arg) => arg.includes('force-with-lease'))).toBe(false);
    expect(flat.filter((arg) => arg.startsWith('HEAD:'))).toEqual(['HEAD:refs/heads/chore/mr-catalog-2026-11']);
  });

  it('gives git the token through environment settings only: in no argument, and in no command but the push', async () => {
    const rigged = rig();

    await rigged.run();

    for (const call of rigged.gitCalls) {
      expect(call.args.join('\n')).not.toContain(TOKEN);
      expect(call.args.join('\n')).not.toContain(b64(TOKEN));
    }
    const push = rigged.gitCalls[3];
    expect(push?.env.GIT_CONFIG_COUNT).toBe('1');
    expect(push?.env.GIT_CONFIG_KEY_0).toBe(`http.${SERVER}/.extraheader`);
    expect(push?.env.GIT_CONFIG_VALUE_0).toBe(`Authorization: token ${TOKEN}`);
    expect(push?.env.MR_CATALOG_REFRESH_TOKEN).toBeUndefined();
    for (const call of rigged.gitCalls.slice(0, 3)) {
      expect(JSON.stringify(call.env)).not.toContain(TOKEN);
      expect(call.env.GIT_CONFIG_COUNT).toBeUndefined();
    }
  });

  it('stops at a failed git command with the command named, the rest not run, and no token in what it says', async () => {
    for (const subcommand of ['checkout', 'add', 'commit', 'push']) {
      const rigged = rig({ gitFails: { subcommand, stderr: `fatal: could not read Authorization: token ${TOKEN} (${b64(TOKEN)})` } });

      expect(await rigged.run()).toBe(1);

      expect(rigged.err()).toContain(subcommand);
      expect(rigged.http).toEqual([]);
      expectNoLeak(rigged);
    }
  });

  it('does not push for a failed command before it', async () => {
    const rigged = rig({ gitFails: { subcommand: 'commit', stderr: 'nothing' } });

    await rigged.run();

    expect(rigged.gitCalls.some((call) => call.args[0] === 'push')).toBe(false);
  });
});

describe('the pull request', () => {
  const PULLS = `${SERVER}/api/v1/repos/${REPO}/pulls`;

  it('looks for an open pull request first, and opens one into main when there is none', async () => {
    const rigged = rig();

    expect(await rigged.run()).toBe(0);

    expect(rigged.http.map((call) => [call.method, call.url])).toEqual([
      ['GET', `${PULLS}?state=open&limit=50`],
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
    const rigged = rig({ replies: [{ status: 200, body: [{ number: 3, head: { ref: 'chore/mr-catalog-2026-11' }, base: { ref: 'main' } }] }] });

    expect(await rigged.run()).toBe(0);

    expect(rigged.gitCalls.at(-1)?.args[0]).toBe('push');
    expect(rigged.http.map((call) => call.method)).toEqual(['GET']);
    expect(rigged.out()).toMatch(/#3/);
  });

  it('opens its own when the open pull requests are for other branches, or for this branch into another base', async () => {
    const others = [
      { number: 1, head: { ref: 'chore/mr-catalog-2026-10' }, base: { ref: 'main' } },
      { number: 2, head: { ref: 'feat/x' }, base: { ref: 'main' } },
      { number: 4, head: { ref: 'chore/mr-catalog-2026-11' }, base: { ref: 'release' } },
      { number: 5, head: { ref: 'chore/mr-catalog-2026-11-b' }, base: { ref: 'main' } },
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
