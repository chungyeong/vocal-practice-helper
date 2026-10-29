export interface AdIds {
  androidAppId: string;
  bannerAdUnitId: string;
  appOpenAdUnitId: string;
}

// Google's published Android test IDs: https://developers.google.com/admob/android/test-ads
export const GOOGLE_TEST_IDS: Readonly<AdIds> = {
  androidAppId: 'ca-app-pub-3940256099942544~3347511713',
  bannerAdUnitId: 'ca-app-pub-3940256099942544/9214589741',
  appOpenAdUnitId: 'ca-app-pub-3940256099942544/9257395921'
};

const RELEASE_MODE = 'android-release';
// Every Google sample app ID and ad unit ID belongs to this publisher.
const GOOGLE_TEST_PUBLISHER = '3940256099942544';
const APP_ID_FORMAT = { pattern: /^ca-app-pub-[0-9]{16}~[0-9]{10}$/, name: 'app ID' };
const AD_UNIT_ID_FORMAT = { pattern: /^ca-app-pub-[0-9]{16}\/[0-9]{10}$/, name: 'ad unit ID' };
const AD_ID_FORMATS = {
  androidAppId: APP_ID_FORMAT,
  bannerAdUnitId: AD_UNIT_ID_FORMAT,
  appOpenAdUnitId: AD_UNIT_ID_FORMAT
} as const;
const AD_ID_FIELDS = ['androidAppId', 'bannerAdUnitId', 'appOpenAdUnitId'] as const;

// Returns the values unchanged; validateReleaseAdIds is the release gate.
export function resolveAdIds(mode: string, config: AdIds): AdIds {
  const source = mode === RELEASE_MODE ? config : GOOGLE_TEST_IDS;
  return { androidAppId: source.androidAppId, bannerAdUnitId: source.bannerAdUnitId, appOpenAdUnitId: source.appOpenAdUnitId };
}

export function validateReleaseAdIds(config: AdIds): string[] {
  const problems: string[] = [];
  for (const field of AD_ID_FIELDS) {
    const problem = adIdProblem(field, config[field]);
    if (problem) {
      problems.push(problem);
    }
  }
  return problems;
}

function adIdProblem(field: keyof AdIds, value: string): string | null {
  if (value.trim() === '') {
    return `${field} is empty`;
  }
  if (value !== value.trim()) {
    return `${field} has surrounding whitespace`;
  }
  if (value.includes(GOOGLE_TEST_PUBLISHER)) {
    return `${field} is a Google test ID (${value})`;
  }
  const format = AD_ID_FORMATS[field];
  return format.pattern.test(value) ? null : `${field} does not match the AdMob ${format.name} format`;
}
