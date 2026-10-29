import { GOOGLE_TEST_IDS, resolveAdIds, validateReleaseAdIds, type AdIds } from '../../src/ads/admob-ids';

// Native app ads 7: debug builds use Google's published test IDs; the
// android-release mode uses admob.config.json and fails when an ID is empty,
// has surrounding whitespace, is a Google test ID or does not match the SDK format.

const RELEASE_IDS: AdIds = {
  androidAppId: 'ca-app-pub-1111111111111111~2222222222',
  bannerAdUnitId: 'ca-app-pub-1111111111111111/3333333333',
  appOpenAdUnitId: 'ca-app-pub-1111111111111111/4444444444'
};
const FIELDS = ['androidAppId', 'bannerAdUnitId', 'appOpenAdUnitId'] as const;
const UNIT_FIELDS = ['bannerAdUnitId', 'appOpenAdUnitId'] as const;

describe('GOOGLE_TEST_IDS', () => {
  it('holds the IDs Google publishes for Android test ads', () => {
    expect(GOOGLE_TEST_IDS).toEqual({
      androidAppId: 'ca-app-pub-3940256099942544~3347511713',
      bannerAdUnitId: 'ca-app-pub-3940256099942544/9214589741',
      appOpenAdUnitId: 'ca-app-pub-3940256099942544/9257395921'
    });
  });
});

describe('resolveAdIds', () => {
  it('uses the configured IDs in the android-release mode', () => {
    expect(resolveAdIds('android-release', RELEASE_IDS)).toEqual(RELEASE_IDS);
  });

  it('returns the configured values unchanged, leaving rejection to validateReleaseAdIds', () => {
    const padded: AdIds = { androidAppId: ` ${RELEASE_IDS.androidAppId}`, bannerAdUnitId: `${RELEASE_IDS.bannerAdUnitId}\n`, appOpenAdUnitId: '' };
    expect(resolveAdIds('android-release', padded)).toEqual(padded);
  });

  it.each(['development', 'production', 'test', 'android'])('uses the Google test IDs in the %s mode', (mode) => {
    expect(resolveAdIds(mode, RELEASE_IDS)).toEqual(GOOGLE_TEST_IDS);
  });

  it('uses the Google test IDs outside the release mode even when the config is empty', () => {
    expect(resolveAdIds('production', { androidAppId: '', bannerAdUnitId: '', appOpenAdUnitId: '' })).toEqual(GOOGLE_TEST_IDS);
  });
});

describe('validateReleaseAdIds', () => {
  it('accepts real (non-test) IDs in the SDK format', () => {
    expect(validateReleaseAdIds(RELEASE_IDS)).toEqual([]);
  });

  it.each(FIELDS)('flags an empty %s by name', (field) => {
    expect(validateReleaseAdIds({ ...RELEASE_IDS, [field]: '' })).toEqual([`${field} is empty`]);
  });

  it('flags a whitespace-only ID as empty', () => {
    expect(validateReleaseAdIds({ ...RELEASE_IDS, bannerAdUnitId: '   ' })).toEqual(['bannerAdUnitId is empty']);
  });

  it.each(FIELDS)('flags surrounding whitespace in %s instead of trimming it', (field) => {
    expect(validateReleaseAdIds({ ...RELEASE_IDS, [field]: ` ${RELEASE_IDS[field]}` })).toEqual([`${field} has surrounding whitespace`]);
    expect(validateReleaseAdIds({ ...RELEASE_IDS, [field]: `${RELEASE_IDS[field]}\n` })).toEqual([`${field} has surrounding whitespace`]);
  });

  it.each(FIELDS)('flags the Google test ID in %s by name', (field) => {
    expect(validateReleaseAdIds({ ...RELEASE_IDS, [field]: GOOGLE_TEST_IDS[field] })).toEqual([`${field} is a Google test ID (${GOOGLE_TEST_IDS[field]})`]);
  });

  it('flags any other ID of the Google test publisher (the fixed-size banner test unit)', () => {
    expect(validateReleaseAdIds({ ...RELEASE_IDS, bannerAdUnitId: 'ca-app-pub-3940256099942544/6300978111' }))
      .toEqual(['bannerAdUnitId is a Google test ID (ca-app-pub-3940256099942544/6300978111)']);
  });

  it('flags the Google test publisher in the app ID of a different test app', () => {
    expect(validateReleaseAdIds({ ...RELEASE_IDS, androidAppId: 'ca-app-pub-3940256099942544~1458002511' }))
      .toEqual(['androidAppId is a Google test ID (ca-app-pub-3940256099942544~1458002511)']);
  });

  it.each(UNIT_FIELDS)('flags an app ID pasted as %s', (field) => {
    expect(validateReleaseAdIds({ ...RELEASE_IDS, [field]: RELEASE_IDS.androidAppId })).toEqual([`${field} does not match the AdMob ad unit ID format`]);
  });

  it('flags an ad unit ID pasted as androidAppId', () => {
    expect(validateReleaseAdIds({ ...RELEASE_IDS, androidAppId: RELEASE_IDS.bannerAdUnitId })).toEqual(['androidAppId does not match the AdMob app ID format']);
  });

  it.each([
    ['too few publisher digits', 'ca-app-pub-111111111111111/3333333333'],
    ['too many publisher digits', 'ca-app-pub-11111111111111111/3333333333'],
    ['too few unit digits', 'ca-app-pub-1111111111111111/333333333'],
    ['too many unit digits', 'ca-app-pub-1111111111111111/33333333333'],
    ['a non-digit', 'ca-app-pub-1111111111111111/33333x3333'],
    ['a wrong prefix', 'ca-app-pab-1111111111111111/3333333333'],
    ['trailing text', 'ca-app-pub-1111111111111111/3333333333/x']
  ])('flags an ad unit ID with %s', (_case, value) => {
    expect(validateReleaseAdIds({ ...RELEASE_IDS, appOpenAdUnitId: value })).toEqual(['appOpenAdUnitId does not match the AdMob ad unit ID format']);
  });

  it.each([
    ['too few app digits', 'ca-app-pub-1111111111111111~222222222'],
    ['too many app digits', 'ca-app-pub-1111111111111111~22222222222'],
    ['too few publisher digits', 'ca-app-pub-111111111111111~2222222222']
  ])('flags an app ID with %s', (_case, value) => {
    expect(validateReleaseAdIds({ ...RELEASE_IDS, androidAppId: value })).toEqual(['androidAppId does not match the AdMob app ID format']);
  });

  it('reports every problem at once', () => {
    expect(validateReleaseAdIds({ androidAppId: '', bannerAdUnitId: GOOGLE_TEST_IDS.bannerAdUnitId, appOpenAdUnitId: 'x' })).toHaveLength(3);
  });
});
