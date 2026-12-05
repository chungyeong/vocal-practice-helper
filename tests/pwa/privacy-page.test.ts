// @vitest-environment jsdom

import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { URL as NodeURL } from 'node:url';
import { settingsDataCopy } from '../../src/i18n/catalog';

// Node's URL: jsdom's URL is no file URL for readFile.
const PAGE_URL = new NodeURL('../../public/privacy/index.html', import.meta.url);
const STYLESHEET_URL = new NodeURL('../../public/privacy/privacy.css', import.meta.url);
const VITE_CONFIG_URL = new NodeURL('../../vite.config.ts', import.meta.url);
const PUBLIC_PAGE = 'https://vocal-drill.pages.dev/privacy/';
const STYLESHEET_PATH = '/privacy/privacy.css';
const CONTACT_ADDRESS = 'owner@example.com';
const GOOGLE_PARTNER_POLICY = 'https://policies.google.com/technologies/partner-sites';
// Redesign §7 R2-1 개인정보처리방침: playing a YouTube video falls under these two (YouTube API Services developer policies).
const YOUTUBE_TERMS = 'https://www.youtube.com/t/terms';
const GOOGLE_PRIVACY_POLICY = 'https://policies.google.com/privacy';
// Redesign 2026-12-05 §7 R2-3d: the app fetches the popular-song list from Cloudflare, a new request, so the effective date
// moves to the day it was added (after 2026-11-29, the thumbnail request of §12-3 H2b).
const EFFECTIVE_DATE = '2026-12-05';
const HANGUL = /[ㄱ-ㅎㅏ-ㅣ가-힣]/;

type PolicyLanguage = 'ko' | 'en';

// Privacy policy page items 1–8 (specs/local-vocal-practice-pwa.md, "Advertisements and privacy"):
// every phrase must appear inside the section element marked with the item number.
const REQUIRED_PHRASES: Record<PolicyLanguage, Record<number, readonly string[]>> = {
  ko: {
    1: ['개인 개발자', CONTACT_ADDRESS],
    2: [
      '원곡 오디오', '녹음', '영상', '피치 데이터', '템플릿', '설정', '기기에만 저장', '계정이 없', '서버도 없',
      // Redesign §7 R2-1: YouTube (Google) receives what playing a video needs; links, titles and sections stay on the device.
      'YouTube 곡을 열면 YouTube(Google)가 영상 재생에 필요한 데이터를 받습니다',
      '영상 제목도 YouTube에서 가져옵니다',
      'YouTube 곡의 링크, 제목, 구간은 기기에만 저장',
      'YouTube API 서비스(IFrame 플레이어, oEmbed)를 사용',
      'YouTube 서비스 약관',
      'Google 개인정보처리방침',
      // Redesign 2026-11 share revision: nothing is uploaded; a shared file goes only to the app the user picks.
      '공유 버튼을 누르면 만든 이미지나 영상 파일과 문구를 Android의 공유 창으로 넘깁니다',
      '앱은 아무것도 업로드하지 않으며',
      '직접 고른 앱으로만 전달됩니다',
      // Redesign 2026-11 §12-3: Home and My songs fetch a YouTube song's thumbnail from Google's image server; no referrer is sent.
      // The whole sentences, so a page that says the opposite ("받지 않습니다") does not pass on loose fragments.
      '홈이나 내 곡에 YouTube 곡이 보이면 앱이 그 영상 ID로 YouTube(Google)의 이미지 서버(i.ytimg.com)에서 썸네일을 받아 옵니다.',
      'Google은 기기의 IP 주소와 브라우저 정보를 받으며, 앱은 리퍼러를 보내지 않습니다.',
      // Redesign 2026-12-05 §7 R2-3d: the popular-song list is a file the app fetches from Cloudflare Pages, which receives the request.
      '인기곡 MR 목록 화면을 열면 앱이 Cloudflare Pages(vocal-drill-catalog.pages.dev)에서 목록 파일을 받아 옵니다.',
      '이때 Cloudflare는 기기의 IP 주소와 브라우저 정보를 받으며, 앱은 쿠키나 로그인 정보를 보내지 않습니다.'
    ],
    3: [
      '마이크는 연습하는 목소리의 음높이를 분석',
      '카메라는 영상 녹음을 선택했을 때',
      // Redesign §4 R1-5 onboarding ②: one permission request, the microphone closed at once.
      '처음 실행할 때 안내 화면에서 마이크 권한을 한 번 요청할 수 있으며',
      '받은 마이크는 바로 닫습니다',
      '연습하거나 녹음하는 동안에만 분석하거나 녹음'
    ],
    4: [
      'Android 앱은 Google AdMob 광고를 표시합니다',
      'Google 모바일 광고 SDK는 다음 데이터를 자동으로 수집하고 공유합니다',
      'IP 주소(기기의 대략적인 위치 추정에 사용)',
      '앱 실행',
      '탭',
      '동영상 조회',
      '진단 정보(앱 실행 시간, 멈춤 비율, 에너지 사용량)',
      '기기 및 계정 식별자',
      'Android 광고 ID',
      '앱 세트 ID',
      '광고, 분석, 사기 방지',
      '전송 중에 암호화됩니다',
      '맞춤형 광고와 비맞춤형 광고 중 무엇을 볼지는 앱에서 직접 선택',
      '이 선택은 앱의 설정에서 언제든지 바꿀 수 있습니다',
      '동의가 필요한 지역의 사용자에게는 Google의 동의 양식이 표시됩니다',
      'Android 설정에서 재설정하거나 삭제',
      // Native app ads 2, 5 and redesign §4 R1-5: the banner is on Home only, and the privacy options button.
      '배너 광고는 홈 화면 하단에만 표시',
      '연습, 녹음, 결과 화면에는 광고가 없습니다',
      'Google이 요구하는 경우 설정에 개인정보 옵션 버튼이 표시'
    ],
    5: ['웹 버전', '격리된 광고 프레임이 설정된 경우에만 광고를 표시', '그렇지 않으면 광고를 표시하지 않습니다', '미디어도 보내지 않'],
    6: [
      settingsDataCopy('ko').deleteAllAction,
      '앱을 삭제',
      '사이트 데이터를 삭제',
      // Native app ads 11: delete-all resets the ad consent; what the Google SDKs keep goes only with the app's storage.
      '광고 동의 정보도 초기화',
      '광고 선택을 다시 묻습니다',
      // Redesign §4 R1-5: the choice is asked after the first practice, not at the start.
      '첫 연습을 마치면',
      'Google SDK가 자체적으로 보관하는 데이터',
      '앱을 삭제하거나 Android 설정에서 앱의 저장공간을 지워야만 삭제됩니다'
    ],
    7: ['만 13세 미만 아동을 대상으로 하지 않습니다'],
    8: ['시행', '이 페이지에 게시']
  },
  en: {
    1: ['individual developer', CONTACT_ADDRESS],
    2: [
      'source audio', 'recordings', 'video', 'pitch data', 'templates', 'settings', 'stay on your device', 'no account', 'no server',
      'When you open a YouTube song, YouTube (Google) receives the data it needs to play the video',
      'The video title is also read from YouTube',
      'link, title and sections are stored only on your device',
      'uses YouTube API Services (the IFrame player and oEmbed)',
      'YouTube Terms of Service',
      'Google Privacy Policy',
      // Redesign 2026-11 share revision: nothing is uploaded; a shared file goes only to the app the user picks.
      'When you press Share, the app hands the image or video file it made, with a short text, to the Android share sheet',
      'The app uploads nothing',
      'goes only to the app you pick',
      // Redesign 2026-11 §12-3: Home and My songs fetch a YouTube song's thumbnail from Google's image server; no referrer is sent.
      // The whole sentences, so a page that says the opposite does not pass on loose fragments.
      'When Home or My songs shows a YouTube song, the app fetches that video’s thumbnail by its ID from YouTube’s (Google’s) image server, i.ytimg.com.',
      'Google then receives your device’s IP address and browser information, and the app sends no referrer.',
      // Redesign 2026-12-05 §7 R2-3d: the popular-song list is a file the app fetches from Cloudflare Pages, which receives the request.
      'When you open the popular-song MR list screen, the app fetches the list file from Cloudflare Pages (vocal-drill-catalog.pages.dev).',
      'Cloudflare then receives your device’s IP address and browser information, and the app sends no cookies or credentials.'
    ],
    3: [
      'requests the microphone to analyse the pitch of your voice',
      'requests the camera to film your practice when you choose a video recording',
      // Redesign §4 R1-5 onboarding ②: one permission request, the microphone closed at once.
      'may also ask for microphone permission once during first-run onboarding',
      'closes the microphone right away',
      'analysed or recorded only while you practise or record'
    ],
    4: [
      'The Android app shows ads from Google AdMob',
      'The Google Mobile Ads SDK in the app automatically collects and shares',
      "IP address (used to estimate the device's general location)",
      'app launches',
      'taps',
      'video views',
      'diagnostic information (app launch time, hang rate and energy usage)',
      'device and account identifiers',
      'Android advertising ID',
      'app set ID',
      'advertising, analytics and fraud prevention',
      'it is encrypted in transit',
      'You choose personalised or non-personalised ads in the app',
      "change the choice at any time in the app's Settings",
      "Users in regions that require it see Google's consent form",
      'reset or delete your advertising ID in Android settings',
      // Native app ads 2, 5 and redesign §4 R1-5: the banner is on Home only, and the privacy options button.
      'A banner ad appears only at the bottom of Home;',
      'Practice, Recording and Result show no ads',
      'When Google requires it, Settings shows a privacy options button'
    ],
    5: ['web version shows no ads unless an isolated ad frame', 'sends no media'],
    6: [
      settingsDataCopy('en').deleteAllAction,
      'uninstalling the app',
      'clearing the site data',
      // Native app ads 11: delete-all resets the ad consent; what the Google SDKs keep goes only with the app's storage.
      'also resets your ad consent',
      'asks for your ad choice again',
      'once you finish your first practice',
      'Data the Google SDKs in the Android app keep for themselves',
      "is removed only by uninstalling the app or by clearing the app's storage in Android settings"
    ],
    7: ['is not directed to children under 13'],
    8: ['effective', 'posted on this page']
  }
};

// Phrases that would invert a required statement, and the app open ad removed by specs/redesign-2026-11.md §8.
const FORBIDDEN_PHRASES: Record<PolicyLanguage, readonly RegExp[]> = {
  ko: [
    /암호화되지 않/, /수집하지 않/, /공유하지 않/, /AdMob 광고를 표시하지 않/,
    /배너 광고는 표시되지 않/, /앱\s*오프닝|앱\s*오픈|오프닝\s*광고/, /비맞춤형 광고를 선택한 경우에도/, /개인정보 옵션 버튼이 표시되지 않/,
    /홈과 설정 화면/, /다시 시작되면 광고 선택을 다시 묻/
  ],
  en: [
    /not encrypted/i, /unencrypted/i, /does not collect/i, /does not share/i, /no ads from/i,
    /banner ads? (does|do) not appear/i, /app\s+open/i, /full[-\s]?screen\s+ads?\b/i, /when\s+you\s+return\s+to\s+the\s+app/i,
    /even with non-personalised ads/i,
    /never shows a privacy options button/i,
    /Home and Settings/, /asks for your ad choice again when it restarts/
  ]
};

const SECTION_IDS: Record<PolicyLanguage, string> = { ko: 'privacy-ko', en: 'privacy-en' };

const ENGLISH_MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

// The ISO date a <time> element's visible text names, or null when the text is no date in that language.
function visibleDate(language: PolicyLanguage, text: string): string | null {
  const iso = (year: string, month: number, day: string): string =>
    `${year}-${String(month).padStart(2, '0')}-${day.padStart(2, '0')}`;
  if (language === 'ko') {
    const match = text.trim().match(/^(\d{4})년 (\d{1,2})월 (\d{1,2})일$/);
    return match ? iso(match[1] ?? '', Number(match[2]), match[3] ?? '') : null;
  }
  const match = text.trim().match(/^(\d{1,2}) ([A-Z][a-z]+) (\d{4})$/);
  const month = ENGLISH_MONTHS.indexOf(match?.[2] ?? '') + 1;
  return match && month > 0 ? iso(match[3] ?? '', month, match[1] ?? '') : null;
}

async function loadPage(): Promise<{ document: Document }> {
  const html = await readFile(PAGE_URL, 'utf8');
  return { document: new DOMParser().parseFromString(html, 'text/html') };
}

async function productionCsp(): Promise<string> {
  const config = await readFile(VITE_CONFIG_URL, 'utf8');
  const csp = config.match(/const PRODUCTION_CSP = "([^"]+)";/)?.[1];
  expect(csp, 'vite.config.ts must define PRODUCTION_CSP').toBeDefined();
  return csp ?? '';
}

function policySection(document: Document, language: PolicyLanguage): Element {
  const section = document.querySelector(`section[lang="${language}"]`);
  expect(section, `${language} section`).not.toBeNull();
  return section ?? document.createElement('section');
}

function isSameOrigin(reference: string): boolean {
  return new URL(reference, PUBLIC_PAGE).origin === new URL(PUBLIC_PAGE).origin;
}

// Every url(...), @import and image-set() string reference in a stylesheet, quoted or not.
function stylesheetReferences(css: string): string[] {
  const urls = [...css.matchAll(/url\(\s*(['"]?)([^'")]*)\1\s*\)/gi)].map((match) => match[2] ?? '');
  const imports = [...css.matchAll(/@import\s+(['"])([^'"]*)\1/gi)].map((match) => match[2] ?? '');
  const imageSets = [...css.matchAll(/image-set\(((?:[^()]|\([^()]*\))*)\)/gi)].flatMap((match) => (
    [...(match[1] ?? '').matchAll(/(['"])(.*?)\1/g)].map((candidate) => candidate[2] ?? '')
  ));
  return [...urls, ...imports, ...imageSets];
}

describe('static privacy policy page', () => {
  it('runs no script, carries no inline style or event handler, and embeds no frame or object', async () => {
    const { document } = await loadPage();

    expect(document.querySelectorAll('script, style, iframe, frame, object, embed, base')).toHaveLength(0);
    expect(document.querySelectorAll('meta[http-equiv="refresh" i]')).toHaveLength(0);
    for (const element of document.querySelectorAll('*')) {
      const attributes = [...element.attributes].map((attribute) => attribute.name.toLowerCase());
      expect(attributes.filter((name) => name === 'style' || name.startsWith('on')), element.outerHTML).toEqual([]);
    }
    expect(document.querySelectorAll('[href^="javascript:" i], [src^="javascript:" i]')).toHaveLength(0);
  });

  it('carries the production CSP as a meta policy right after the charset and before any stylesheet', async () => {
    const { document } = await loadPage();
    const csp = await productionCsp();

    const policies = document.querySelectorAll('meta[http-equiv="Content-Security-Policy"]');
    expect(policies).toHaveLength(1);
    const policy = policies[0];
    expect(policy?.getAttribute('content')).toBe(csp);
    expect(policy?.parentElement).toBe(document.head);
    const charset = document.querySelector('meta[charset]');
    expect(charset).not.toBeNull();
    const follows = (earlier: Node | null | undefined, later: Node | null | undefined): boolean =>
      Boolean(earlier && later && (earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING));
    expect(follows(charset, policy)).toBe(true);
    // Every element that can load or point at a resource comes after the policy.
    for (const element of document.querySelectorAll('link, [src], [srcset]')) {
      expect(follows(policy, element), element.outerHTML).toBe(true);
    }
  });

  it('loads only same-origin resources, its only stylesheet included', async () => {
    const { document } = await loadPage();

    const resources = [...document.querySelectorAll('[src], [srcset], link[href], [poster], [action], [data]')];
    for (const element of resources) {
      for (const name of ['src', 'href', 'poster', 'action', 'data']) {
        const reference = element.getAttribute(name);
        if (reference !== null) {
          expect(isSameOrigin(reference), `${name}="${reference}"`).toBe(true);
        }
      }
      for (const candidate of (element.getAttribute('srcset') ?? '').split(',').filter((entry) => entry.trim() !== '')) {
        expect(isSameOrigin(candidate.trim().split(/\s+/)[0] ?? ''), candidate).toBe(true);
      }
    }
    const stylesheets = [...document.querySelectorAll('link[rel~="stylesheet"]')].map((link) => link.getAttribute('href'));
    expect(stylesheets.every((href) => href === STYLESHEET_PATH), stylesheets.join(', ')).toBe(true);
    if (stylesheets.length > 0) {
      expect(existsSync(STYLESHEET_URL), `${STYLESHEET_PATH} must exist`).toBe(true);
      const css = await readFile(STYLESHEET_URL, 'utf8');
      for (const reference of stylesheetReferences(css)) {
        expect(isSameOrigin(reference), `stylesheet reference ${reference}`).toBe(true);
      }
    }
  });

  it('links out only to its own sections, the contact address, Google partner policy, the YouTube Terms and the Google Privacy Policy', async () => {
    const { document } = await loadPage();
    const allowed = new Set([`mailto:${CONTACT_ADDRESS}`, GOOGLE_PARTNER_POLICY, YOUTUBE_TERMS, GOOGLE_PRIVACY_POLICY]);

    for (const element of document.querySelectorAll('a[href], area[href], link[href], form[action]')) {
      const reference = element.getAttribute(element.localName === 'form' ? 'action' : 'href') ?? '';
      if (reference.startsWith('#')) {
        expect(document.getElementById(reference.slice(1)), `${reference} must resolve`).not.toBeNull();
        continue;
      }
      if (element.localName === 'a' || element.localName === 'area') {
        expect(allowed.has(reference), reference).toBe(true);
      } else {
        expect(isSameOrigin(reference), `${element.localName} ${reference}`).toBe(true);
      }
    }
  });

  it('cross-links the Korean and English sections', async () => {
    const { document } = await loadPage();
    const korean = policySection(document, 'ko');
    const english = policySection(document, 'en');

    expect(korean.id).toBe(SECTION_IDS.ko);
    expect(english.id).toBe(SECTION_IDS.en);
    expect(korean.querySelector(`a[href="#${SECTION_IDS.en}"]`)).not.toBeNull();
    expect(english.querySelector(`a[href="#${SECTION_IDS.ko}"]`)).not.toBeNull();
    expect(english.contains(korean)).toBe(false);
    expect(korean.contains(english)).toBe(false);
  });

  it.each<PolicyLanguage>(['ko', 'en'])('states every required item in the %s section', async (language) => {
    const { document } = await loadPage();
    const section = policySection(document, language);

    for (const [item, phrases] of Object.entries(REQUIRED_PHRASES[language])) {
      const items = section.querySelectorAll(`[data-policy-item="${item}"]`);
      expect(items, `${language} item ${item}`).toHaveLength(1);
      const text = (items[0]?.textContent ?? '').replace(/\s+/g, ' ');
      for (const phrase of phrases) {
        expect(text, `${language} item ${item}`).toContain(phrase);
      }
    }
    const item = (number: number): Element | null => section.querySelector(`[data-policy-item="${number}"]`);
    expect(item(1)?.querySelector(`a[href="mailto:${CONTACT_ADDRESS}"]`)).not.toBeNull();
    expect(item(4)?.querySelector(`a[href="${GOOGLE_PARTNER_POLICY}"]`)).not.toBeNull();
    expect(item(2)?.querySelector(`a[href="${YOUTUBE_TERMS}"]`), `${language} YouTube Terms link`).not.toBeNull();
    expect(item(2)?.querySelector(`a[href="${GOOGLE_PRIVACY_POLICY}"]`), `${language} Google Privacy Policy link`).not.toBeNull();
    expect(item(8)?.querySelector(`time[datetime="${EFFECTIVE_DATE}"]`)).not.toBeNull();
    const times = [...section.querySelectorAll('time')];
    expect(times.length).toBeGreaterThan(0);
    for (const time of times) {
      expect(time.getAttribute('datetime'), time.outerHTML).toBe(EFFECTIVE_DATE);
      expect(visibleDate(language, time.textContent ?? ''), time.outerHTML).toBe(EFFECTIVE_DATE);
    }
    for (const forbidden of FORBIDDEN_PHRASES[language]) {
      expect(section.textContent ?? '').not.toMatch(forbidden);
    }
  });

  it('keeps the English section free of Hangul apart from its link to the Korean section', async () => {
    const { document } = await loadPage();
    const english = policySection(document, 'en');
    const koreanLink = english.querySelector(`a[href="#${SECTION_IDS.ko}"]`);

    expect(koreanLink).not.toBeNull();
    expect((english.textContent ?? '').replace(koreanLink?.textContent ?? '', '')).not.toMatch(HANGUL);
    expect(policySection(document, 'ko').textContent ?? '').toMatch(HANGUL);
  });
});
