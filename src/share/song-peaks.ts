// redesign-2026-11.md 12-9 (H6): the benchmark songs of the range card. Each entry is the highest note of the lead vocal in the
// original key of a Korean song that is often used as a karaoke high-note benchmark. A value is listed only when two or more
// independent sources agree within a semitone (a copy of the same write-up counts once); where the sources split between the
// chest voice and the falsetto, the chest-voice top is the value and the note says what the falsetto reaches. The sources are
// kept with every song. Titles and artists are plain facts; no artist photo or album art is used anywhere.

export type SongVoice = 'female' | 'male';

export interface SongPeak {
  title: string;
  artist: string;
  voice: SongVoice;
  /** The highest note of the lead vocal in the original key, as a MIDI number (60 = C4, which is "2옥 도"). */
  topMidi: number;
  /** True when the song is in the app's MR catalog. It is information only; it takes no part in choosing a song. */
  inCatalog: boolean;
  /** The pages that give this top note; at least two. */
  sources: readonly string[];
  /** Where the sources disagree or the top is only reached in one place, in the researcher's words; empty when there is nothing to add. */
  note: string;
}

/**
 * The benchmark songs from the lowest top note to the highest. Among songs with the same top note the list puts the best known
 * first (박효신, 김범수, 나얼/브라운아이즈, 이수/MC THE MAX, 아이유 '좋은 날', 소찬휘, 임재범, 더원, 윤도현, 버즈, 거미, 에일리), then
 * the rest in the order of the research. The order only documents the data: `compareWithSongs` does not use it to pick a song.
 */
export const SONG_PEAKS: readonly SongPeak[] = [
  {
    title: '옛사랑',
    artist: '이문세',
    voice: 'male',
    topMidi: 61,
    inCatalog: false,
    sources: [
      'https://blog.naver.com/dvysm2/224475524449',
      'https://blog.naver.com/adhdhsp/223891237603'
    ],
    note: 'Very low benchmark for beginners. A dcinside post says D4 (one semitone higher).'
  },
  {
    title: '스토커',
    artist: '10cm',
    voice: 'male',
    topMidi: 66,
    inCatalog: false,
    sources: [
      'https://blog.naver.com/ms_carrick/221169449768',
      'https://blog.naver.com/wjs1985/223043613079'
    ],
    note: 'Chest top F#4; falsetto top G#4 (both sources). Easy benchmark.'
  },
  {
    title: '사랑합니다',
    artist: 'Tim',
    voice: 'male',
    topMidi: 67,
    inCatalog: true,
    sources: [
      'https://blog.naver.com/2octavegod/224336715765',
      'https://blog.naver.com/ms_carrick/221169449768',
      'https://blog.naver.com/l6687a7156d/120016804485',
      'https://pann.nate.com/talk/113816303'
    ],
    note: 'Easy benchmark.'
  },
  {
    title: '너의 모든 순간',
    artist: '성시경',
    voice: 'male',
    topMidi: 68,
    inCatalog: true,
    sources: [
      'https://namu.moe/w/%EB%84%88%EC%9D%98%20%EB%AA%A8%EB%93%A0%20%EC%88%9C%EA%B0%84',
      'https://blog.naver.com/ms_carrick/221169449768',
      'https://blog.naver.com/wjs1985/223043613079'
    ],
    note: 'Chest top G#4; falsetto top B4 (all three sources).'
  },
  {
    title: '모든 날, 모든 순간',
    artist: '폴킴',
    voice: 'male',
    topMidi: 68,
    inCatalog: true,
    sources: [
      'https://m.blog.naver.com/dvysm2/224314980821',
      'https://m.blog.naver.com/todaymusic_yatap/224269354411'
    ],
    note: 'One source (namstarvocalstudio/224393428999) says G4. Namu low-note list gives F3 (single source).'
  },
  {
    title: '눈의 꽃',
    artist: '박효신',
    voice: 'male',
    topMidi: 69,
    inCatalog: true,
    sources: [
      'https://namu.moe/w/%EB%88%88%EC%9D%98%20%EA%BD%83%28%EB%B0%95%ED%9A%A8%EC%8B%A0%29',
      'https://gall.dcinside.com/board/view/?id=disc&no=49611',
      'https://blog.naver.com/nwcistmendes/50173514395',
      'https://blog.naver.com/ms_carrick/221169449768',
      'https://pann.nate.com/talk/113816303'
    ],
    note: 'chest A4 (namu, DC list); falsetto B4 cited by namu, nwcistmendes \'(가성)\', ms_carrick \'(가성 2옥시)\', pann list files it at B4'
  },
  {
    title: '사랑했나봐',
    artist: '윤도현',
    voice: 'male',
    topMidi: 69,
    inCatalog: false,
    sources: [
      'https://namu.moe/w/%EC%82%AC%EB%9E%91%ED%96%88%EB%82%98%EB%B4%90%28%EC%9C%A4%EB%8F%84%ED%98%84%29',
      'https://pann.nate.com/talk/113816303'
    ],
    note: 'A4 repeated throughout the chorus.'
  },
  {
    title: '가시',
    artist: '버즈',
    voice: 'male',
    topMidi: 69,
    inCatalog: true,
    sources: [
      'https://namu.moe/w/%EA%B0%80%EC%8B%9C%28%EB%B2%84%EC%A6%88%29',
      'https://blog.naver.com/ormak123/223908397128',
      'https://blog.naver.com/jhb6380/223517627456',
      'https://kcinta1760.tistory.com/1842',
      'https://blog.naver.com/nwcistmendes/220589730718',
      'https://blog.naver.com/okfix/224424355942',
      'https://pann.nate.com/talk/113816303'
    ],
    note: 'A4 in the bridge; G#4 repeats in the chorus.'
  },
  {
    title: '너였다면',
    artist: '정승환',
    voice: 'male',
    topMidi: 69,
    inCatalog: true,
    sources: [
      'https://namu.moe/w/%EB%84%88%EC%98%80%EB%8B%A4%EB%A9%B4',
      'https://blog.naver.com/qqwweerr129/221226705879',
      'https://blog.naver.com/wjs1985/223297176126'
    ],
    note: ''
  },
  {
    title: '중독된 사랑',
    artist: '조장혁',
    voice: 'male',
    topMidi: 69,
    inCatalog: true,
    sources: [
      'https://namu.moe/w/%EC%A4%91%EB%8F%85%EB%90%9C%20%EC%82%AC%EB%9E%91',
      'https://blog.naver.com/violet9017/223511251738',
      'https://blog.naver.com/diegoco/223900216349',
      'https://blog.naver.com/tv_story/222901553389',
      'https://lagomgogogo.tistory.com/2316',
      'https://pann.nate.com/talk/113816303'
    ],
    note: 'Original key F (TJ defaults 2 keys lower).'
  },
  {
    title: '보고 싶다',
    artist: '김범수',
    voice: 'male',
    topMidi: 70,
    inCatalog: false,
    sources: [
      'https://namu.moe/w/%EB%B3%B4%EA%B3%A0%20%EC%8B%B6%EB%8B%A4%28%EA%B9%80%EB%B2%94%EC%88%98%29',
      'https://blog.naver.com/jsksoft65/224402006902',
      'https://blog.naver.com/okfix/224424355942'
    ],
    note: 'Chest top A#4; falsetto top C5 (namu, ormak123 blog; the old pann octave list files it under C5).'
  },
  {
    title: '사랑아',
    artist: '더원',
    voice: 'male',
    topMidi: 70,
    inCatalog: false,
    sources: [
      'https://namu.moe/w/%EC%82%AC%EB%9E%91%EC%95%84%28%EB%8D%94%EC%9B%90%29',
      'https://blog.naver.com/ydm6216/221049116077',
      'https://blog.naver.com/ms_carrick/221169449768'
    ],
    note: 'namu lyric color legend tops out at A#4 (red); list blog files it under 2옥 라#/시b'
  },
  {
    title: '거리에서',
    artist: '성시경',
    voice: 'male',
    topMidi: 70,
    inCatalog: true,
    sources: [
      'https://namu.moe/w/%EA%B1%B0%EB%A6%AC%EC%97%90%EC%84%9C%28%EC%84%B1%EC%8B%9C%EA%B2%BD%29',
      'https://namu.moe/w/%EC%84%B1%EC%8B%9C%EA%B2%BD',
      'https://pann.nate.com/talk/314692854'
    ],
    note: 'Chest A#4 per namu (song and artist pages); a community post says B4; the commonly quoted \'3옥 도\' (news-ade, dcinside issuefeed) is falsetto C5.'
  },
  {
    title: '눈사람',
    artist: '정승환',
    voice: 'male',
    topMidi: 70,
    inCatalog: true,
    sources: [
      'https://namu.moe/w/%EB%88%88%EC%82%AC%EB%9E%8C%28%EC%A0%95%EC%8A%B9%ED%99%98%29',
      'https://blog.naver.com/qqwweerr129/221235172056',
      'https://blog.naver.com/sjr5586/221357167250'
    ],
    note: 'Chest top A#4; falsetto D5 (namu, qqwweerr129, vision31822 list).'
  },
  {
    title: '응급실',
    artist: 'izi',
    voice: 'male',
    topMidi: 70,
    inCatalog: true,
    sources: [
      'https://namu.moe/w/%EC%9D%91%EA%B8%89%EC%8B%A4%28%EB%85%B8%EB%9E%98%29',
      'https://blog.naver.com/dvysm2/224459435012',
      'https://pann.nate.com/talk/113816303'
    ],
    note: 'A#4 appears once near the end; the rest tops out at G#4. Other blogs say A4 or G4.'
  },
  {
    title: '좋니',
    artist: '윤종신',
    voice: 'male',
    topMidi: 70,
    inCatalog: true,
    sources: [
      'https://namu.moe/w/%EC%A2%8B%EB%8B%88',
      'https://blog.naver.com/dvysm2/224459435012',
      'https://blog.naver.com/choogie94/224465576378'
    ],
    note: 'Chest top A#4; falsetto ad-lib D#5 at the end.'
  },
  {
    title: '밤편지',
    artist: '아이유',
    voice: 'female',
    topMidi: 71,
    inCatalog: false,
    sources: [
      'https://namu.moe/w/%EB%B0%A4%ED%8E%B8%EC%A7%80',
      'https://blog.naver.com/takcademy/224445375337',
      'https://cboard.net/q/%EB%B0%A4%ED%8E%B8%EC%A7%80%EB%9E%91-%EB%B9%84%EC%8A%B7%ED%95%9C-%EC%9D%8C%EC%97%AD%EB%8C%80-%EB%85%B8%EB%9E%98-M18z'
    ],
    note: 'Chest top B4; falsetto/light-mix top C5 (\'보낼 게요\').'
  },
  {
    title: '가을 안부',
    artist: '먼데이키즈',
    voice: 'male',
    topMidi: 71,
    inCatalog: true,
    sources: [
      'https://namu.moe/w/%EA%B0%80%EC%9D%84%20%EC%95%88%EB%B6%80',
      'https://blog.naver.com/nwcistmendes/221159206985',
      'https://blog.naver.com/choogie94/222916375167',
      'https://blog.naver.com/lime2017/221215840765',
      'https://blog.naver.com/bugzero8279/221304035933'
    ],
    note: 'Chest top B4; falsetto C#5 (namu, nwcistmendes); ad-lib D#5. Namu low B2 (single source).'
  },
  {
    title: '말리꽃',
    artist: '이승철',
    voice: 'male',
    topMidi: 71,
    inCatalog: true,
    sources: [
      'https://namu.moe/w/%EB%A7%90%EB%A6%AC%EA%BD%83',
      'https://blog.naver.com/ca7735/224205994683',
      'https://blog.naver.com/choogie94/222936842125',
      'https://blog.naver.com/nwcistmendes/221356198558',
      'https://pann.nate.com/talk/113816303'
    ],
    note: 'Eb minor; one ruliweb list says 3옥 레 (outlier)'
  },
  {
    title: '소주 한잔',
    artist: '임창정',
    voice: 'male',
    topMidi: 71,
    inCatalog: true,
    sources: [
      'https://namu.moe/w/%EC%86%8C%EC%A3%BC%20%ED%95%9C%EC%9E%94',
      'https://blog.naver.com/grkayo/224477933992',
      'https://pann.nate.com/talk/113816303'
    ],
    note: 'One blog (workingdaddylog/224489028486) says C5; majority B4. Namu low F#2 (single source).'
  },
  {
    title: '하늘을 달리다',
    artist: '이적',
    voice: 'male',
    topMidi: 71,
    inCatalog: false,
    sources: [
      'https://namu.moe/w/%ED%95%98%EB%8A%98%EC%9D%84%20%EB%8B%AC%EB%A6%AC%EB%8B%A4',
      'https://blog.naver.com/takcademy/224452358191',
      'https://pann.nate.com/talk/113816303'
    ],
    note: 'B4 at \'마른 하늘을\' in the 2nd chorus; A4 held in the first. One blog says G#4.'
  },
  {
    title: '야생화',
    artist: '박효신',
    voice: 'male',
    topMidi: 72,
    inCatalog: false,
    sources: [
      'https://namu.moe/w/%EC%95%BC%EC%83%9D%ED%99%94%28%EB%B0%95%ED%9A%A8%EC%8B%A0%29',
      'https://blog.naver.com/nwcistmendes/50193860635',
      'https://mlbpark.donga.com/mp/b.php?id=202409100097200033',
      'https://m.cafe.naver.com/jinsoone/416'
    ],
    note: 'Chest C5 at the climax (\'날아가\'); namu gives low C3 but another source says A2, so lowNote left null.'
  },
  {
    title: '벌써 일년',
    artist: '브라운아이즈',
    voice: 'male',
    topMidi: 72,
    inCatalog: true,
    sources: [
      'https://namu.moe/w/%EB%B2%8C%EC%8D%A8%20%EC%9D%BC%EB%85%84',
      'https://blog.naver.com/ronix/223740947871',
      'https://blog.naver.com/jyhgood77/220894930144',
      'https://blog.naver.com/nwcistmendes/50184513055'
    ],
    note: 'Main vocal 나얼. Repeated chorus tops at A#4 (Bb4); C5 is 나얼\'s own ad-lib on the last \'그 일 년 뒤에도\' (namu). Old octave list (pann) files it under C#5.'
  },
  {
    title: '행복하지 말아요',
    artist: 'MC THE MAX',
    voice: 'male',
    topMidi: 72,
    inCatalog: true,
    sources: [
      'https://namu.moe/w/%ED%96%89%EB%B3%B5%ED%95%98%EC%A7%80%20%EB%A7%90%EC%95%84%EC%9A%94',
      'https://blog.naver.com/nwcistmendes/50182730688',
      'https://blog.naver.com/ormak123/224327861729'
    ],
    note: 'One blog (rlacksgur0) says D5; majority C5.'
  },
  {
    title: '기다리다',
    artist: '윤하',
    voice: 'female',
    topMidi: 72,
    inCatalog: true,
    sources: [
      'https://blog.naver.com/yeppfriend/220303407948',
      'https://blog.naver.com/james_satoshi/222781504321',
      'https://blog.naver.com/wjs1985/223013958435',
      'https://namu.moe/w/%EA%B8%B0%EB%8B%A4%EB%A6%AC%EB%8B%A4%28%EC%9C%A4%ED%95%98%29'
    ],
    note: 'Chest C5 per the chest-voice rule (namu: chest C5, falsetto C#5; most blogs cite C#5 unqualified). Others say falsetto C5 (voice_nanacl/223592703434, ck_vocal/223209743385).'
  },
  {
    title: '삭제',
    artist: '이승기',
    voice: 'male',
    topMidi: 72,
    inCatalog: true,
    sources: [
      'https://blog.naver.com/soeasyliving/223859462902',
      'https://blog.naver.com/myresearchroom/223764033799',
      'https://blog.naver.com/ronix/223745934997',
      'https://blog.naver.com/chobul92/220918586169',
      'https://pann.nate.com/talk/113816303'
    ],
    note: 'C5 on final \'너무 잔(인한)\'; 1·2절 same spot B4. Outlier akljh123 post claims \'3옥 라\' (not credible).'
  },
  {
    title: '포장마차',
    artist: '황인욱',
    voice: 'male',
    topMidi: 72,
    inCatalog: true,
    sources: [
      'https://namu.moe/w/%ED%8F%AC%EC%9E%A5%EB%A7%88%EC%B0%A8%28%ED%99%A9%EC%9D%B8%EC%9A%B1%29',
      'https://blog.naver.com/ms_carrick/221169449768'
    ],
    note: 'D major -> Eb major modulation; C5 at the final chorus, verses stay in high 2옥.'
  },
  {
    title: 'One Love',
    artist: 'MC THE MAX',
    voice: 'male',
    topMidi: 73,
    inCatalog: true,
    sources: [
      'https://namu.moe/w/One%20Love',
      'https://blog.naver.com/qqwweerr129/221216263171',
      'https://gall.dcinside.com/board/view/?id=mcthemax&no=638191',
      'https://pann.nate.com/talk/113816303'
    ],
    note: 'last chorus up a key (G->Ab); \'함께 할 수 없음이\''
  },
  {
    title: '너를 위해',
    artist: '임재범',
    voice: 'male',
    topMidi: 73,
    inCatalog: false,
    sources: [
      'https://blog.naver.com/diegoco/223900083121',
      'https://blog.naver.com/artjin1004/221512416934',
      'https://pann.nate.com/talk/113816303'
    ],
    note: 'C#5 at \'난 위험하니까 사랑하니까\'. One list (wjs1985) labels it falsetto with chest top A4; one blog says C5.'
  },
  {
    title: '인연',
    artist: '이선희',
    voice: 'female',
    topMidi: 73,
    inCatalog: false,
    sources: [
      'https://namu.moe/w/%EC%9D%B8%EC%97%B0%28%EC%9D%B4%EC%84%A0%ED%9D%AC%29',
      'https://blog.naver.com/takcademy/224463886670',
      'https://blog.naver.com/yeppfriend/220303407948'
    ],
    note: 'F#m key.'
  },
  {
    title: '이미 슬픈 사랑',
    artist: '야다',
    voice: 'male',
    topMidi: 73,
    inCatalog: true,
    sources: [
      'https://namu.moe/w/%EC%9D%B4%EB%AF%B8%20%EC%8A%AC%ED%94%88%20%EC%82%AC%EB%9E%91',
      'https://m.blog.naver.com/ormak123/223938367967',
      'https://m.blog.naver.com/diegoco/223971326369',
      'https://m.blog.naver.com/chang-770/224487018245',
      'https://pann.nate.com/talk/113816303',
      'https://bbs.ruliweb.com/community/board/300230/read/690917'
    ],
    note: '\'내 사랑 그대가\'; pann list and a ruliweb list say C5 (1-semitone split, minority); low C#3 from namu + chang-770'
  },
  {
    title: '헤어지자 말해요',
    artist: '박재정',
    voice: 'male',
    topMidi: 73,
    inCatalog: true,
    sources: [
      'https://namu.moe/w/%ED%97%A4%EC%96%B4%EC%A7%80%EC%9E%90%20%EB%A7%90%ED%95%B4%EC%9A%94',
      'https://blog.naver.com/peridotacademy_/224195889138',
      'https://lifewithmusic.tistory.com/755',
      'https://blog.naver.com/choogie94/223441046279',
      'https://blog.naver.com/bolgkim/223137829167',
      'https://blog.naver.com/wjs1985/223202124384'
    ],
    note: 'Keys F->Ab->Gb. One blog says B4~C5 (minority). Namu lists low C3 (single source, so lowNote null).'
  },
  {
    title: 'My Way',
    artist: '이수',
    voice: 'male',
    topMidi: 74,
    inCatalog: false,
    sources: [
      'https://namu.moe/w/My%20Way%28%EC%9D%B4%EC%88%98%29',
      'https://blog.naver.com/ms_carrick/221169449768',
      'https://blog.naver.com/namstarvocalstudio/224399808111',
      'https://blog.naver.com/choogie94/223757624715',
      'https://blog.naver.com/cdmvocal/223669905562'
    ],
    note: 'Key Bb. D5 on \'행여 그댈 맴돌아 붙잡지 못하게\', then sustained C5 section; 35 notes in 3옥.'
  },
  {
    title: '어디에도',
    artist: 'MC THE MAX',
    voice: 'male',
    topMidi: 74,
    inCatalog: true,
    sources: [
      'https://namu.moe/w/%EC%96%B4%EB%94%94%EC%97%90%EB%8F%84',
      'https://blog.naver.com/namstarvocalstudio/224399808111',
      'https://blog.naver.com/ormak123/224327861729'
    ],
    note: 'One list blog (sinsa654) gives B4, apparently a copy-paste error; ignored.'
  },
  {
    title: '친구라도 될 걸 그랬어',
    artist: '거미',
    voice: 'female',
    topMidi: 74,
    inCatalog: false,
    sources: [
      'https://namu.moe/w/%EA%B3%A0%EC%9D%8C/%EB%85%B8%EB%9E%98%20%EB%AA%A9%EB%A1%9D/%ED%95%9C%EA%B5%AD/3%EC%98%A5%ED%83%80%EB%B8%8C',
      'https://blog.naver.com/yeppfriend/220303408447'
    ],
    note: 'namu 3옥타브 list D5 section + yeppfriend D5 list.'
  },
  {
    title: '사건의 지평선',
    artist: '윤하',
    voice: 'female',
    topMidi: 74,
    inCatalog: false,
    sources: [
      'https://namu.moe/w/%EC%82%AC%EA%B1%B4%EC%9D%98%20%EC%A7%80%ED%8F%89%EC%84%A0%28%EC%9C%A4%ED%95%98%29',
      'https://blog.naver.com/takcademy/224452358191',
      'https://blog.naver.com/diegoco/223852430475',
      'https://m.inven.co.kr/board/maple/5974/5267918'
    ],
    note: 'Chest top D5; falsetto top F#5 (namu, takcademy, diegoco).'
  },
  {
    title: '오르막길',
    artist: '윤종신',
    voice: 'female',
    topMidi: 74,
    inCatalog: true,
    sources: [
      'https://namu.moe/w/%EC%98%A4%EB%A5%B4%EB%A7%89%EA%B8%B8',
      'https://blog.naver.com/ehdals3599/224330853932'
    ],
    note: 'Original is sung solo by 정인 (female) on 월간 윤종신; catalog lists it under 윤종신. the original (월간 윤종신 2012.06) is sung solo by 정인 (female); namu lyric coloring tops at D5 on \'소리쳐\' after A->Bb modulation. Karaoke also has a separate 윤종신 entry (TJ 81601); one blog says 윤종신\'s own version is chest C5 / falsetto D5 (single source, unconfirmed). Treat as female original.'
  },
  {
    title: '바람기억',
    artist: '나얼',
    voice: 'male',
    topMidi: 75,
    inCatalog: false,
    sources: [
      'https://namu.moe/w/%EB%B0%94%EB%9E%8C%EA%B8%B0%EC%96%B5',
      'https://blog.naver.com/estj600pro/223271712710',
      'https://blog.naver.com/archiup/223204814094',
      'https://blog.naver.com/mbcswallow/224130546925',
      'https://blog.naver.com/namstarvocalstudio/224399808111'
    ],
    note: '\'그 바래진 기억이\'; one blog (namstarvocalstudio) says D5; two blogs quote namu text'
  },
  {
    title: '형',
    artist: '노라조',
    voice: 'male',
    topMidi: 75,
    inCatalog: true,
    sources: [
      'https://blog.naver.com/violet9017/223676424921',
      'https://blog.naver.com/choogie94/223066407160',
      'https://blog.naver.com/nwcistmendes/50168024146',
      'https://blog.naver.com/raintaro/222284236084'
    ],
    note: 'Vocal 이혁. Key F#. One list (wjs1985/223044917211) files it under D5.'
  },
  {
    title: '첫눈처럼 너에게 가겠다',
    artist: '에일리',
    voice: 'female',
    topMidi: 76,
    inCatalog: true,
    sources: [
      'https://namu.moe/w/%EA%B3%A0%EC%9D%8C/%EB%85%B8%EB%9E%98%20%EB%AA%A9%EB%A1%9D/%ED%95%9C%EA%B5%AD/3%EC%98%A5%ED%83%80%EB%B8%8C',
      'https://blog.naver.com/wjs1985/223261027491',
      'https://blog.naver.com/direction0108/224041730364',
      'https://blog.naver.com/takcademy/224463886670',
      'https://blog.naver.com/jyhgood77/220929311584'
    ],
    note: 'E5 reached in last chorus after half-step key change; earlier phrase peaks Eb5 (direction0108).'
  },
  {
    title: '꿈에',
    artist: '박정현',
    voice: 'female',
    topMidi: 77,
    inCatalog: false,
    sources: [
      'https://namu.moe/w/%EA%BF%88%EC%97%90%28%EB%B0%95%EC%A0%95%ED%98%84%29',
      'https://blog.naver.com/direction0108/224041730364',
      'https://blog.naver.com/yeppfriend/220303410166'
    ],
    note: 'Climax range D5–F5; high notes largely in head/falsetto-mix (direction0108).'
  },
  {
    title: '체념',
    artist: '빅마마',
    voice: 'female',
    topMidi: 77,
    inCatalog: true,
    sources: [
      'https://namu.moe/w/%EA%B3%A0%EC%9D%8C/%EB%85%B8%EB%9E%98%20%EB%AA%A9%EB%A1%9D/%ED%95%9C%EA%B5%AD/3%EC%98%A5%ED%83%80%EB%B8%8C',
      'https://blog.naver.com/yeppfriend/220303410166',
      'https://blog.naver.com/majesty0117/222710321003',
      'https://blog.naver.com/yahopower/222320339124'
    ],
    note: 'Lead vocal 이영현. One karaoke blog (okfix/224424355942) says C5 — outlier.'
  },
  {
    title: '좋은 날',
    artist: '아이유',
    voice: 'female',
    topMidi: 78,
    inCatalog: false,
    sources: [
      'https://namu.moe/w/%EC%A2%8B%EC%9D%80%20%EB%82%A0',
      'https://enews.imbc.com/News/RetrieveNewsInfo/380466',
      'https://blog.naver.com/nwcistmendes/50172180135',
      'https://www.instiz.net/clip/114966'
    ],
    note: '3단고음 E5→F5→F#5 (top of 3단고음 = F#5); namu also lists song in F#5 section. One karaoke blog (okfix) lists E5 (first step only).'
  },
  {
    title: '그런 일은',
    artist: '박화요비',
    voice: 'female',
    topMidi: 78,
    inCatalog: true,
    sources: [
      'https://blog.naver.com/nwcistmendes/220666814499',
      'https://blog.naver.com/choogie94/223338077598',
      'https://blog.naver.com/pelics2002/222225480817'
    ],
    note: 'Original key (A#). Not on namu list (only Paul Blanco cover).'
  },
  {
    title: 'Tears',
    artist: '소찬휘',
    voice: 'female',
    topMidi: 79,
    inCatalog: true,
    sources: [
      'https://namu.moe/w/Tears%28%EC%86%8C%EC%B0%AC%ED%9C%98%29',
      'https://blog.naver.com/grkayo/224452496159',
      'https://blog.naver.com/96miniblog/222801903441',
      'https://blog.naver.com/moonwithstar-/224454264643',
      'https://blog.naver.com/bellarou/223935421245'
    ],
    note: 'One profile blog says G#5; majority G5.'
  }
];

export interface SongComparison {
  /** The song with the highest top note at or below mine; null when mine is below every benchmark song. */
  reached: SongPeak | null;
  /** The song with the lowest top note above mine and how many semitones above it is; null when no song is higher than mine. */
  next: { song: SongPeak; semitones: number } | null;
}

// Two different salts, so that the reached song and the next song of one measurement are not at the same place in their groups.
const REACHED_SALT = 0x9e3779b1;
const NEXT_SALT = 0x85ebca77;

/** A 32-bit integer mix (the finalizer of MurmurHash3), so that nearby inputs give unrelated outputs. */
function mix(value: number): number {
  let hash = value >>> 0;
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return (hash ^ (hash >>> 16)) >>> 0;
}

/** The place in a group of `size` songs for a measurement time and a salt: the same time always gives the same place, and the times spread over every place. */
function pickIndex(measuredAt: number, salt: number, size: number): number {
  const low = measuredAt >>> 0;
  const high = Math.floor(measuredAt / 2 ** 32) >>> 0;
  return mix(mix(salt ^ low) ^ high) % size;
}

/**
 * Picks the benchmark songs for the highest note a singer has (the note sung with effort when there is one, else the highest
 * comfortable note): the song they reach (highest top note not above theirs) and the next song to try (lowest top note above theirs).
 * Among songs with the same top note the pick rotates with the time of the measurement: the same `measuredAt` always gives the same
 * songs, different ones spread over the whole group, and a group of one song never changes.
 */
export function compareWithSongs(topMidi: number, measuredAt: number, songs: readonly SongPeak[] = SONG_PEAKS): SongComparison {
  const atOrBelow = songs.filter((song) => song.topMidi <= topMidi);
  const above = songs.filter((song) => song.topMidi > topMidi);
  const reachedTop = Math.max(...atOrBelow.map((song) => song.topMidi));
  const nextTop = Math.min(...above.map((song) => song.topMidi));
  const reachedGroup = atOrBelow.filter((song) => song.topMidi === reachedTop);
  const nextGroup = above.filter((song) => song.topMidi === nextTop);
  return {
    reached: reachedGroup.length === 0 ? null : reachedGroup[pickIndex(measuredAt, REACHED_SALT, reachedGroup.length)],
    next: nextGroup.length === 0 ? null : { song: nextGroup[pickIndex(measuredAt, NEXT_SALT, nextGroup.length)], semitones: nextTop - topMidi }
  };
}
