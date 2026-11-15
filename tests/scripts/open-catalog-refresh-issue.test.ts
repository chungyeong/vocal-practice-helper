// @ts-expect-error The script is plain JavaScript with no type declarations.
import * as refresh from '../../scripts/open-catalog-refresh-issue.mjs';

// Redesign 2026-11 §7 "R2-3 구현 기준" 월 1회 갱신 (이슈로 알리기, 2026-11-16): after the list is made again in the workspace,
// scripts/open-catalog-refresh-issue.mjs does nothing when it holds the same songs and ids as the earlier list (the date
// apart); otherwise it opens the issue "인기곡 MR 목록 갱신 YYYY-MM", or changes the body of the open issue with that title.
// It pushes nothing and opens no pull request. HTTP is a fake here: the script gets fetch as an argument.

interface HttpCall { method: string; url: string; headers: Record<string, string>; body: string | undefined }
interface Skipped { chart: string; title: string; artist: string; reason: string }
interface Song { title: string; artist: string; videoId?: string }
type Reply = { status: number; body?: unknown } | Error;
const api = refresh as {
  issueTitle(now: Date): string;
  main(args: string[], deps: Record<string, unknown>): Promise<number>;
};

const TOKEN = 'tok-3f9a1c7e5b2d4a60-SECRET';
const SERVER = 'https://gitea.example.test';
const REPO = 'owner/vocal-drill';
const LIST = '/repo/public/catalog/mr-catalog.json';
const ID = 'dQw4w9WgXcQ';
const NOW = new Date('2026-11-15T03:00:00Z');
const TITLE = '인기곡 MR 목록 갱신 2026-11';
const ISSUES = `${SERVER}/api/v1/repos/${REPO}/issues`;

const song = (title: string, artist: string, videoId?: string): Song => (videoId === undefined ? { title, artist } : { title, artist, videoId });
const listText = (items: Song[], updated = '2026-10-01') => `${JSON.stringify({ version: 1, updated, items }, null, 2)}\n`;
const CHART = '# TJ Media TOP100 (2026-10-01..2026-10-31) then HOT100 additions, fetched 2026-11-15\nA\ta\n';
const BEFORE = listText([song('A', 'a', ID), song('B', 'b'), song('Gone', 'g')]);
const AFTER = listText([song('A', 'a', ID), song('B', 'b'), song('New', 'n')], '2026-11-15');
const baseEnv = (): Record<string, string> => ({
  MR_CATALOG_REFRESH_TOKEN: TOKEN,
  REFRESH_REF: 'refs/heads/main',
  REFRESH_SERVER_URL: SERVER,
  REFRESH_REPOSITORY: REPO,
  PATH: '/usr/bin'
});
const b64 = (text: string) => Buffer.from(text).toString('base64');

interface Rig {
  files: Map<string, string>;
  http: HttpCall[];
  out: () => string;
  err: () => string;
  run: (args?: string[], overrides?: { env?: Record<string, string | undefined>; now?: Date }) => Promise<number>;
}

function rig(options: { before?: string; after?: string; chart?: string; skipped?: Skipped[]; replies?: Reply[] } = {}): Rig {
  const files = new Map<string, string>([
    ['before.json', options.before ?? BEFORE],
    [LIST, options.after ?? AFTER],
    ['chart.txt', options.chart ?? CHART],
    ['skipped.json', JSON.stringify(options.skipped ?? [])]
  ]);
  const http: HttpCall[] = [];
  const replies = [...(options.replies ?? [{ status: 200, body: [] }, { status: 201, body: { number: 7 } }])];
  let out = '';
  let err = '';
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
    http,
    out: () => out,
    err: () => err,
    run: (args = ['before.json', 'chart.txt', 'skipped.json'], overrides = {}) =>
      api.main(args, {
        env: overrides.env ?? baseEnv(),
        fetch: fetchFake,
        readText,
        listPath: LIST,
        now: overrides.now ?? NOW,
        stdout: { write: (text: string) => void (out += text) },
        stderr: { write: (text: string) => void (err += text) }
      })
  };
}

function expectNoLeak(rigged: Rig): void {
  const everything = [rigged.out(), rigged.err()].join('\n');
  expect(everything).not.toContain(TOKEN);
  expect(everything).not.toContain(b64(TOKEN));
}

/** The body the run sent (the second request of a first-time run), or the one a dry run printed. */
async function issueBody(rigged: Rig): Promise<string> {
  await rigged.run();
  return (JSON.parse(rigged.http[1]?.body ?? '{}') as { body: string }).body;
}

describe('issueTitle', () => {
  it.each([
    ['2026-11-15T03:00:00Z', '인기곡 MR 목록 갱신 2026-11'],
    ['2026-11-30T14:59:00Z', '인기곡 MR 목록 갱신 2026-11'],
    ['2026-11-30T15:00:00Z', '인기곡 MR 목록 갱신 2026-12'],
    ['2026-12-31T15:00:00Z', '인기곡 MR 목록 갱신 2027-01']
  ])('is the month of %s in Korea time: %s', (now, title) => {
    expect(api.issueTitle(new Date(now))).toBe(title);
  });
});

describe('the arguments and the settings', () => {
  it.each([[[]], [['a', 'b']], [['a', 'b', 'c', 'd']], [['a', 'b', 'c', '--dry-runs']], [['--dry-run', '--dry-run', 'a', 'b', 'c']]])('exits 2 with a usage line for the arguments %j and does nothing', async (args) => {
    const rigged = rig();

    expect(await rigged.run(args)).toBe(2);

    expect(rigged.err()).toMatch(/Usage/);
    expect(rigged.http).toEqual([]);
  });

  it.each([
    ['refs/heads/feature'],
    ['refs/heads/main-2'],
    ['refs/heads/main/x'],
    ['refs/tags/v1'],
    [''],
    [undefined]
  ])('fails with main named and does nothing when it runs on %s, for a changed list, an unchanged one and a dry run', async (ref) => {
    for (const [after, args] of [[AFTER, undefined], [BEFORE, undefined], [AFTER, ['before.json', 'chart.txt', 'skipped.json', '--dry-run']]] as const) {
      const rigged = rig({ after });

      expect(await rigged.run(args === undefined ? undefined : [...args], { env: { ...baseEnv(), REFRESH_REF: ref } })).toBe(1);

      expect(rigged.err()).toMatch(/main/);
      expect(rigged.http).toEqual([]);
    }
  });

  it.each(['MR_CATALOG_REFRESH_TOKEN', 'REFRESH_SERVER_URL', 'REFRESH_REPOSITORY'])('fails naming %s, and only the name, when it is missing or empty, for a changed and for an unchanged list', async (name) => {
    for (const value of [undefined, '', '   ']) {
      for (const after of [AFTER, BEFORE]) {
        const rigged = rig({ after });

        expect(await rigged.run(undefined, { env: { ...baseEnv(), [name]: value } })).toBe(1);

        expect(rigged.err()).toContain(name);
        expect(rigged.http).toEqual([]);
        expectNoLeak(rigged);
      }
    }
  });

  it('needs none of the token, the server and the repository for a dry run, which touches no server', async () => {
    const rigged = rig();

    const code = await rigged.run(['before.json', 'chart.txt', 'skipped.json', '--dry-run'], { env: { REFRESH_REF: 'refs/heads/main', PATH: '/usr/bin' } });

    expect(code).toBe(0);
    expect(rigged.http).toEqual([]);
    expect(rigged.out()).toContain(TITLE);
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
  });

  it('stops without any request when the earlier list, the new list, the chart or the left-out songs cannot be read', async () => {
    const cases: [string, string | undefined, string][] = [
      ['before.json', 'not json', 'before.json'],
      ['before.json', '[]', 'before.json'],
      ['before.json', undefined, 'before.json'],
      [LIST, '{"version":2}', 'mr-catalog.json'],
      ['chart.txt', undefined, 'chart.txt'],
      ['skipped.json', '{"not":"a list"}', 'skipped.json'],
      ['skipped.json', '[{"title":1}]', 'skipped.json'],
      ['skipped.json', 'not json', 'skipped.json']
    ];
    for (const [file, text, named] of cases) {
      const rigged = rig();
      if (text === undefined) {
        rigged.files.delete(file);
      } else {
        rigged.files.set(file, text);
      }

      expect(await rigged.run(), `${file} ${text}`).toBe(1);

      expect(rigged.err(), `${file} ${text}`).toContain(named);
      expect(rigged.http).toEqual([]);
    }
  });
});

describe('a list that did not change', () => {
  it('does nothing when only the date differs: no request, and it says so, for a real run and for a dry run', async () => {
    for (const args of [undefined, ['before.json', 'chart.txt', 'skipped.json', '--dry-run']]) {
      const rigged = rig({ before: listText([song('A', 'a', ID)], '2026-10-01'), after: listText([song('A', 'a', ID)], '2026-11-15') });

      expect(await rigged.run(args)).toBe(0);

      expect(rigged.http).toEqual([]);
      expect(rigged.out()).toMatch(/unchanged/i);
    }
  });

  it.each([
    ['a song added', listText([song('A', 'a', ID), song('N', 'n')])],
    ['a song removed', listText([])],
    ['the order changed', listText([song('X', 'x'), song('A', 'a', ID)])],
    ['a video id changed', listText([song('A', 'a', 'abcdefghijk'), song('X', 'x')])],
    ['a video id lost', listText([song('A', 'a'), song('X', 'x')])]
  ])('goes on to the issue when %s', async (_name, after) => {
    const rigged = rig({ before: listText([song('A', 'a', ID), song('X', 'x')]), after });

    expect(await rigged.run()).toBe(0);

    expect(rigged.http.map((call) => call.method)).toEqual(['GET', 'POST']);
  });
});

describe('the issue', () => {
  it('looks for an open issue with the title, and opens one with the title and the body when there is none', async () => {
    const rigged = rig();

    expect(await rigged.run()).toBe(0);

    expect(rigged.http.map((call) => [call.method, call.url])).toEqual([
      ['GET', `${ISSUES}?state=open&type=issues&limit=50&page=1`],
      ['POST', ISSUES]
    ]);
    const sent = JSON.parse(rigged.http[1]?.body ?? '{}') as Record<string, unknown>;
    expect(Object.keys(sent).sort()).toEqual(['body', 'title']);
    expect(sent.title).toBe(TITLE);
    expect(rigged.out()).toMatch(/opened .*#7/i);
  });

  it('names the issue by the month in Korea time, whatever the UTC month is', async () => {
    const rigged = rig();

    await rigged.run(undefined, { now: new Date('2026-12-31T16:00:00Z') });

    expect((JSON.parse(rigged.http[1]?.body ?? '{}') as { title: string }).title).toBe('인기곡 MR 목록 갱신 2027-01');
  });

  it('changes only the body of the open issue with that title, and opens no second one', async () => {
    const rigged = rig({ replies: [{ status: 200, body: [{ number: 3, title: TITLE }] }, { status: 201, body: { number: 3 } }] });

    expect(await rigged.run()).toBe(0);

    expect(rigged.http.map((call) => [call.method, call.url])).toEqual([
      ['GET', `${ISSUES}?state=open&type=issues&limit=50&page=1`],
      ['PATCH', `${ISSUES}/3`]
    ]);
    const sent = JSON.parse(rigged.http[1]?.body ?? '{}') as Record<string, unknown>;
    expect(Object.keys(sent)).toEqual(['body']);
    expect(String(sent.body)).toContain('```json');
    expect(rigged.out()).toMatch(/updated .*#3/i);
  });

  it.each([200, 201])('takes a status of %i for the change of a body', async (status) => {
    const rigged = rig({ replies: [{ status: 200, body: [{ number: 3, title: TITLE }] }, { status, body: {} }] });

    expect(await rigged.run()).toBe(0);
  });

  it('does not take for its own an issue whose title only looks like it, or a pull request with the title', async () => {
    const others = [
      { number: 1, title: '인기곡 MR 목록 갱신 2026-10' },
      { number: 2, title: `${TITLE} (again)` },
      { number: 4, title: `x ${TITLE}` },
      { number: 5, title: TITLE.toLowerCase().replace('mr', 'Mr') },
      { number: 6, title: `${TITLE} `.trimEnd().replace('2026-11', '2026-1') },
      { number: 8, title: TITLE, pull_request: { merged: false } },
      { number: 9 },
      { number: 11, title: ` ${TITLE} ` }
    ];
    const rigged = rig({ replies: [{ status: 200, body: others }, { status: 201, body: { number: 12 } }] });

    expect(await rigged.run()).toBe(0);

    expect(rigged.http.map((call) => call.method)).toEqual(['GET', 'POST']);
    expect(rigged.out()).toMatch(/#12/);
  });

  const filler = (count: number, from = 100) => Array.from({ length: count }, (_, index) => ({ number: from + index, title: `issue ${from + index}` }));
  const mine = { number: 3, title: TITLE };

  it('looks through every page of the open issues, 50 to a page, and finds its own on a later one', async () => {
    const rigged = rig({ replies: [{ status: 200, body: filler(50) }, { status: 200, body: filler(50, 200) }, { status: 200, body: [mine] }, { status: 201, body: {} }] });

    expect(await rigged.run()).toBe(0);

    expect(rigged.http.map((call) => [call.method, call.url])).toEqual([
      ['GET', `${ISSUES}?state=open&type=issues&limit=50&page=1`],
      ['GET', `${ISSUES}?state=open&type=issues&limit=50&page=2`],
      ['GET', `${ISSUES}?state=open&type=issues&limit=50&page=3`],
      ['PATCH', `${ISSUES}/3`]
    ]);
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

  it('gives up with an error, and writes nothing, when 40 full pages hold no issue of its own', async () => {
    const rigged = rig({ replies: Array.from({ length: 40 }, (_, index): Reply => ({ status: 200, body: filler(50, 1000 * (index + 1)) })) });

    expect(await rigged.run()).toBe(1);

    expect(rigged.http).toHaveLength(40);
    expect(rigged.http.every((call) => call.method === 'GET')).toBe(true);
    expect(rigged.err()).toMatch(/40 pages/);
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

  it.each([401, 403, 404, 500])('exits 1 saying only the status %s when the open issues cannot be listed', async (status) => {
    const rigged = rig({ replies: [{ status, body: { message: `bad ${TOKEN}` } }] });

    expect(await rigged.run()).toBe(1);

    expect(rigged.err()).toContain(String(status));
    expect(rigged.err()).not.toContain('bad');
    expectNoLeak(rigged);
    expect(rigged.http).toHaveLength(1);
  });

  it.each([401, 403, 409, 422, 500, 200])('exits 1 saying only the status %s when the issue cannot be opened', async (status) => {
    const rigged = rig({ replies: [{ status: 200, body: [] }, { status, body: { message: `bad ${TOKEN}` } }] });

    expect(await rigged.run()).toBe(1);

    expect(rigged.err()).toContain(String(status));
    expect(rigged.err()).not.toContain('bad');
    expectNoLeak(rigged);
  });

  it.each([401, 403, 404, 500])('exits 1 saying only the status %s when the body cannot be changed', async (status) => {
    const rigged = rig({ replies: [{ status: 200, body: [mine] }, { status, body: { message: `bad ${TOKEN}` } }] });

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

  it('hides the token from every place of a message that holds it, in both forms', async () => {
    const rigged = rig({ replies: [new TypeError(`${TOKEN} then ${TOKEN}, ${b64(TOKEN)} then ${b64(TOKEN)}`)] });

    expect(await rigged.run()).toBe(1);

    expect(rigged.err()).toMatch(/then/);
    expectNoLeak(rigged);
  });

  it('treats an answer that is no list of issues as a failure', async () => {
    const rigged = rig({ replies: [{ status: 200, body: { message: 'not a list' } }] });

    expect(await rigged.run()).toBe(1);
    expect(rigged.http).toHaveLength(1);
  });

  it('runs no git command, pushes nothing, and asks for no pull request, branch or tag', async () => {
    const rigged = rig();

    await rigged.run();

    for (const call of rigged.http) {
      expect(call.url.startsWith(`${ISSUES}`)).toBe(true);
      expect(call.url).not.toMatch(/pulls|branches|tags|contents|git\//);
    }
  });
});

describe('the issue body', () => {
  it('says the period of the chart, and how many songs there are, how many came and went, and how many have a video', async () => {
    const text = await issueBody(rig());

    expect(text).toContain('기간: 2026-10-01 ~ 2026-10-31');
    expect(text).toContain('곡 수: 3곡 (이전 3곡), 새로 1곡, 빠진 1곡, 영상 ID가 있는 곡 1곡');
  });

  it('counts each number of its own: songs, songs before, added, removed and with a video id', async () => {
    const before = listText([song('A', 'a', ID), song('B', 'b'), song('Gone', 'g')]);
    const after = listText([song('A', 'a', ID), song('B', 'b'), song('N1', 'n'), song('N2', 'n', 'abcdefghijk')], '2026-11-15');

    const text = await issueBody(rig({ before, after }));

    expect(text).toContain('곡 수: 4곡 (이전 3곡), 새로 2곡, 빠진 1곡, 영상 ID가 있는 곡 2곡');
  });

  it('lists the songs that came and the songs that went, as title and artist, each in a code span', async () => {
    const text = await issueBody(rig());

    expect(text).toContain('## 새로 들어온 곡 (1)\n- `New` — `n`');
    expect(text).toContain('## 빠진 곡 (1)\n- `Gone` — `g`');
  });

  it('says none when no song came or went (the order or an id changed)', async () => {
    const before = listText([song('A', 'a'), song('B', 'b')]);
    const after = listText([song('B', 'b'), song('A', 'a')], '2026-11-15');

    const text = await issueBody(rig({ before, after }));

    expect(text).toContain('## 새로 들어온 곡 (0)\n- 없음');
    expect(text).toContain('## 빠진 곡 (0)\n- 없음');
  });

  it('names each song left out with its chart and reason, and says none when there is none', async () => {
    const skipped: Skipped[] = [{ chart: 'TOP100', title: '#1 Hit', artist: 'A', reason: 'the title starts with "#"' }];

    const text = await issueBody(rig({ skipped }));
    const none = await issueBody(rig());

    expect(text).toContain('## 뺀 곡 (1)\n- [TOP100] `#1 Hit` — `A`: the title starts with "#"');
    expect(none).toContain('## 뺀 곡 (0)\n- 없음');
  });

  it('puts every word of a song in a code span that holds no line break or backtick, so that it can start no line and mention nobody', async () => {
    const skipped: Skipped[] = [{ chart: 'HOT100', title: 'line\nbreak `tick` @everyone', artist: '::error::x', reason: 'r' }];

    const text = await issueBody(rig({ skipped }));

    expect(text).not.toMatch(/line\nbreak/);
    expect(text).toContain("`line break 'tick' @everyone`");
    expect(text.split('\n').filter((line) => line.startsWith('::'))).toEqual([]);
  });

  it('lists at most 100 songs that came, 100 that went and 60 left out, and counts the rest', async () => {
    const many = (prefix: string, count: number) => Array.from({ length: count }, (_, index) => song(`${prefix} ${index}`, 'x'));
    const skipped = Array.from({ length: 75 }, (_, index): Skipped => ({ chart: 'TOP100', title: `Song ${index}`, artist: 'A', reason: 'r' }));

    const text = await issueBody(rig({ before: listText(many('Old', 130)), after: listText(many('New', 120), '2026-11-15'), skipped }));

    expect(text).toContain('## 새로 들어온 곡 (120)');
    expect(text.split('\n').filter((line) => line.startsWith('- `New ')).length).toBe(100);
    expect(text).toContain('- 외 20곡');
    expect(text).toContain('## 빠진 곡 (130)');
    expect(text.split('\n').filter((line) => line.startsWith('- `Old ')).length).toBe(100);
    expect(text).toContain('- 외 30곡');
    expect(text.split('\n').filter((line) => line.startsWith('- [TOP100]')).length).toBe(60);
    expect(text).toContain('- 외 15곡');
    expect(text).toContain('`Song 59`');
    expect(text).not.toContain('`Song 60`');
  });

  it('holds the whole new list file in a collapsed json block, as the file reads', async () => {
    const text = await issueBody(rig());

    const block = text.match(/<details>\n<summary>[^\n]*<\/summary>\n\n```json\n([\s\S]*)\n```\n\n<\/details>/);
    expect(block).not.toBeNull();
    expect(`${block?.[1]}\n`).toBe(AFTER);
    expect(text).toContain('public/catalog/mr-catalog.json');
  });

  it('fences the json with more backticks than any run of them in a song, so that a song cannot close it', async () => {
    const after = listText([song('A ```` b', 'a'), song('C ``` d', 'c')], '2026-11-15');

    const text = await issueBody(rig({ after }));

    expect(text).toContain('`````json\n');
    expect(text).toContain('\n`````\n');
  });

  it('says how the list is taken over: a pull request that changes the list file with the json', async () => {
    const text = await issueBody(rig());

    expect(text).toContain('반영하는 방법');
    expect(text).toMatch(/PR/);
  });

  it('reads the period from a chart file that starts with a byte order mark', async () => {
    const text = await issueBody(rig({ chart: `\uFEFF${CHART}` }));

    expect(text).toContain('기간: 2026-10-01 ~ 2026-10-31');
  });

  it('cuts a left-out song of the page at 80 characters, whole characters, not in the middle of a pair', async () => {
    const long: Skipped = { chart: 'HOT100', title: '😀'.repeat(100), artist: `${'a'.repeat(79)}😀😀`, reason: 'the title is too long' };

    const text = await issueBody(rig({ skipped: [long] }));

    expect(text).toContain(`\`${'😀'.repeat(80)}\``);
    expect(text).not.toContain('😀'.repeat(81));
    expect(text).toContain(`\`${'a'.repeat(79)}😀\``);
    expect(text).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
  });

  it('says that the chart has no period when its first line gives none', async () => {
    const text = await issueBody(rig({ chart: 'A\ta\n' }));

    expect(text).toContain('기간: 차트에 기간이 없음');
  });

  const sized = (prefix: string, count: number, titleLength: number, artistLength: number) => Array.from({ length: count }, (_, index) => song(`${prefix} ${index} ${'가'.repeat(titleLength)}`, '나'.repeat(artistLength)));

  it('stays under 60000 characters for a list of 500 songs of ordinary length, all new, with 500 gone and the most of what is named', async () => {
    const skipped = Array.from({ length: 80 }, (_, index): Skipped => ({ chart: 'TOP100', title: `Song ${index} ${'x'.repeat(60)}`, artist: 'A'.repeat(30), reason: 'the title has a control character' }));

    const text = await issueBody(rig({ before: listText(sized('Old', 500, 12, 10)), after: listText(sized('New', 500, 12, 10), '2026-11-15'), skipped }));

    expect(text.length).toBeLessThan(60_000);
    expect(text).toContain('- 외 400곡');
  });

  it('leaves the names of the songs that came and went out, and says so, when the body would run over 60000 characters with them', async () => {
    const rigged = rig({ before: listText(sized('Old', 300, 66, 80)), after: listText(sized('New', 400, 25, 30), '2026-11-15') });

    const text = await issueBody(rigged);

    expect(text.length).toBeLessThan(60_000);
    expect(text).toContain('## 새로 들어온 곡 (400)');
    expect(text).toContain('이름은 적지 않았다');
    expect(text).not.toContain('- `Old ');
    expect(text).not.toContain('- `New ');
    expect(text).toContain('```json');
  });

  it('stops with the size said, before it asks anybody, when the list itself would make a body of 60000 characters or more', async () => {
    const rigged = rig({ before: listText(sized('Old', 10, 5, 5)), after: listText(sized('New', 500, 70, 80), '2026-11-15') });

    expect(await rigged.run()).toBe(1);

    expect(rigged.err()).toMatch(/60000/);
    expect(rigged.http).toEqual([]);
  });

  it('says nothing of the token', async () => {
    expect(await issueBody(rig())).not.toContain(TOKEN);
  });

  describe('at the limit of 60000 characters', () => {
    const attempt = async (before: Song[], after: Song[], reasonLength: number) => {
      const skipped: Skipped[] = [{ chart: 'TOP100', title: 't', artist: 'a', reason: 'z'.repeat(reasonLength) }];
      const rigged = rig({ before: listText(before), after: listText(after, '2026-11-15'), skipped });
      const code = await rigged.run();
      const text = code === 0 ? (JSON.parse(rigged.http[1]?.body ?? '{}') as { body: string }).body : null;
      return { code, text, rigged };
    };
    const oldSongs = sized('Old', 250, 40, 40);
    const newSongs = sized('New', 250, 40, 40);

    it('takes the body with the names when it is 59999 characters, and leaves the names out when it is exactly 60000', async () => {
      const first = await attempt(oldSongs, newSongs, 1);
      expect(first.text).not.toBeNull();
      const room = 60_000 - (first.text?.length ?? 0);
      expect(room).toBeGreaterThan(1);

      const under = await attempt(oldSongs, newSongs, 1 + room - 1);
      const exact = await attempt(oldSongs, newSongs, 1 + room);

      expect(under.text?.length).toBe(59_999);
      expect(under.text).toContain('- `New 0 ');
      expect(exact.code).toBe(0);
      expect(exact.text?.length).toBeLessThan(60_000);
      expect(exact.text).toContain('이름은 적지 않았다');
      expect(exact.text).not.toContain('- `New 0 ');
    });

    it('takes the body without the names when it is 59999 characters, and stops when it is exactly 60000', async () => {
      const probe = await attempt(oldSongs, newSongs, 9000);
      expect(probe.text).toContain('이름은 적지 않았다');
      const room = 60_000 - (probe.text?.length ?? 0);
      expect(room).toBeGreaterThan(1);

      const under = await attempt(oldSongs, newSongs, 9000 + room - 1);
      const exact = await attempt(oldSongs, newSongs, 9000 + room);

      expect(under.text?.length).toBe(59_999);
      expect(under.text).toContain('이름은 적지 않았다');
      expect(exact.code).toBe(1);
      expect(exact.rigged.err()).toMatch(/60000/);
      expect(exact.rigged.http).toEqual([]);
    });
  });
});

describe('a dry run', () => {
  it('writes the title and the body to stdout, asks nobody and changes nothing', async () => {
    const rigged = rig({ skipped: [{ chart: 'TOP100', title: '#x', artist: 'A', reason: 'r' }] });

    expect(await rigged.run(['before.json', 'chart.txt', 'skipped.json', '--dry-run'])).toBe(0);

    expect(rigged.http).toEqual([]);
    expect(rigged.files.get(LIST)).toBe(AFTER);
    expect(rigged.out()).toMatch(/dry run/i);
    expect(rigged.out()).toContain(TITLE);
    expect(rigged.out()).toContain('곡 수: 3곡 (이전 3곡), 새로 1곡, 빠진 1곡');
    expect(rigged.out()).toContain('`#x`');
    expect(rigged.out()).toContain('```json');
  });

  it('takes the flag before the files as well', async () => {
    const rigged = rig();

    expect(await rigged.run(['--dry-run', 'before.json', 'chart.txt', 'skipped.json'])).toBe(0);

    expect(rigged.http).toEqual([]);
  });
});
