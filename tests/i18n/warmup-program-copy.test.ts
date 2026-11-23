import { describe, expect, it } from 'vitest';
import { APP_LOCALES, warmupProgramCopy, type AppLocale } from '../../src/i18n/catalog';

// redesign-2026-11.md §6 "R4 구현 기준": the copy of the warm-up program in six languages, with no score, grade or praise.
const HANGUL = /[ㄱ-ㅎㅏ-ㅣ가-힣]/;
const STEPS = ['breathing', 'lip-trill', 'humming', 'siren', 'five-tone', 'cooldown'] as const;
const VERDICTS = ['on', 'high', 'low', 'octave-above', 'octave-below'] as const;

function lines(locale: AppLocale): string[] {
  const copy = warmupProgramCopy(locale);
  const { steps, remaining, breathCount, keyCount, verdict, rangeLine, highestLine, capChange, ...plain } = copy;
  return [
    ...Object.values(plain),
    ...STEPS.flatMap((id) => [steps[id].name, steps[id].title, steps[id].hint]),
    ...VERDICTS.map((state) => verdict[state]),
    remaining('6:10'), breathCount(2, 5), keyCount(3, 6), rangeLine('C3 ~ D4'), highestLine('E4'), capChange('F4', 'F♯4')
  ] as string[];
}

// The lines as each language ships them, written out: a table that was swapped between two languages, or a line that
// was changed, cannot pass by being read through the function it is compared with.
const SHIPPED: Record<AppLocale, Record<string, unknown>> = {
  ko: {
    title: '목 풀기 · 취미반 8분',
    breathIn: '들이쉬기',
    breathOut: '내쉬기',
    callLabel: '들려주는 중',
    responseLabel: '따라 불러요',
    targetLabel: '목표',
    stopHint: '힘들면 “여기서 멈추기” — 그 음을 내 상한으로 기억해요.',
    skip: '건너뛰기',
    stopHere: '여기서 멈추기',
    pause: '일시정지',
    resume: '이어서 하기',
    pausedLine: '멈췄어요. 이어서 하면 이 키를 처음부터 들려 드려요.',
    skippedStep: '이 단계는 지금 음역에 맞지 않아 건너뛰었어요',
    earphones: '이어폰을 끼면 반주가 마이크로 새지 않아 음정이 더 정확해요.',
    micDeniedLine: '마이크를 허용해 주세요.',
    micFailedLine: '마이크 연결을 확인하고 다시 시도하세요.',
    rangeNone: '음역을 찾으면 내 목소리에 맞춰 드려요',
    findRange: '음역 찾기',
    startButton: '시작',
    stepsHeading: '오늘의 순서',
    loading: '준비하고 있어요',
    audioFailed: '피아노 소리를 불러오지 못했어요',
    audioRetry: '다시 시도',
    quitQuestion: '목 풀기를 그만할까요?',
    quitYes: '그만하기',
    quitNo: '계속하기',
    finishedTitle: '오늘 목 풀기를 마쳤어요',
    homeButton: '홈으로',
    practiceButton: '연습하러 가기',
    saveFailed: '기록을 저장하지 못했어요',
    closeLabel: '목 풀기 닫기',
    ladderLabel: '패턴 사다리',
    steps: {
      breathing: {
        name: '호흡',
        title: '호흡',
        hint: '4초 들이쉬고, 8초 ‘스—’ 하고 내쉬어요',
      },
      'lip-trill': {
        name: '립트릴',
        title: '립트릴 내려오기',
        hint: '입술을 “부르르” 떨면서 솔-파-미-레-도. 소리는 작게.',
      },
      humming: {
        name: '허밍',
        title: '허밍',
        hint: '입을 다물고 “음—”으로.',
      },
      siren: {
        name: '사이렌',
        title: '사이렌',
        hint: '“우—”로 미끄러지듯 올라갔다 내려와요.',
      },
      'five-tone': {
        name: '5음',
        title: '5음',
        hint: '“아”로 또박또박.',
      },
      cooldown: {
        name: '마무리',
        title: '마무리',
        hint: '편하게 내려오며 마무리해요.',
      },
    },
    remaining: '남은 시간 6:10',
    breathCount: '2 / 5회',
    keyCount: '키 3/6',
    verdict: { on: '✓ 맞아요', high: '↑ 높아요', low: '↓ 낮아요', 'octave-above': '↑ 한 옥타브 위', 'octave-below': '↓ 한 옥타브 아래' },
    rangeLine: '내 음역 C3 ~ D4',
    highestLine: '가장 높이 부른 음 E4',
    capChange: '내 상한 F4 → F♯4',
  },
  en: {
    title: 'Warm-up · Hobby 8 min',
    breathIn: 'Breathe in',
    breathOut: 'Breathe out',
    callLabel: 'Listen',
    responseLabel: 'Sing along',
    targetLabel: 'Target',
    stopHint: 'If it is hard, press “Stop here” — that note is kept as your limit.',
    skip: 'Skip',
    stopHere: 'Stop here',
    pause: 'Pause',
    resume: 'Resume',
    pausedLine: 'Paused. Resuming plays this key again from the start.',
    skippedStep: 'This step does not fit your range now, so it was skipped.',
    earphones: 'Earphones keep the piano out of the microphone.',
    micDeniedLine: 'Allow microphone access.',
    micFailedLine: 'Check the microphone and try again.',
    rangeNone: 'Find your range and the program fits your voice.',
    findRange: 'Find my range',
    startButton: 'Start',
    stepsHeading: 'Today’s steps',
    loading: 'Getting ready…',
    audioFailed: 'The piano sound could not be loaded.',
    audioRetry: 'Try again',
    quitQuestion: 'Stop the warm-up?',
    quitYes: 'Stop',
    quitNo: 'Keep going',
    finishedTitle: 'Warm-up done for today',
    homeButton: 'Home',
    practiceButton: 'Go practise',
    saveFailed: 'The record could not be saved.',
    closeLabel: 'Close the warm-up',
    ladderLabel: 'Pattern',
    steps: {
      breathing: {
        name: 'Breath',
        title: 'Breathing',
        hint: 'Breathe in for 4 s, out for 8 s on a long “sss”',
      },
      'lip-trill': {
        name: 'Trill',
        title: 'Lip trill, coming down',
        hint: 'Buzz your lips on sol-fa-mi-re-do. Keep it quiet.',
      },
      humming: {
        name: 'Hum',
        title: 'Humming',
        hint: 'Mouth closed, on “mm”.',
      },
      siren: {
        name: 'Siren',
        title: 'Siren',
        hint: 'Slide up and back down on “oo”.',
      },
      'five-tone': {
        name: 'Five',
        title: 'Five notes',
        hint: 'On “ah”, one clear note at a time.',
      },
      cooldown: {
        name: 'Finish',
        title: 'Cool-down',
        hint: 'Come down gently to finish.',
      },
    },
    remaining: '6:10 left',
    breathCount: '2 / 5',
    keyCount: 'Key 3/6',
    verdict: { on: '✓ On pitch', high: '↑ High', low: '↓ Low', 'octave-above': '↑ Octave high', 'octave-below': '↓ Octave low' },
    rangeLine: 'Your range C3 ~ D4',
    highestLine: 'Highest note you sang: E4',
    capChange: 'Your limit F4 → F♯4',
  },
  ja: {
    title: 'ウォームアップ · 趣味8分',
    breathIn: '吸う',
    breathOut: '吐く',
    callLabel: '聞く',
    responseLabel: '続けて歌う',
    targetLabel: '目標',
    stopHint: 'つらいときは「ここで止める」で、その音が上限に。',
    skip: 'スキップ',
    stopHere: 'ここで止める',
    pause: '一時停止',
    resume: '続ける',
    pausedLine: '止めました。続けるとこのキーの最初から聞かせます。',
    skippedStep: 'この段階は今の音域に合わないため飛ばしました',
    earphones: 'イヤホンならピアノがマイクに入りません。',
    micDeniedLine: 'マイクを許可してください。',
    micFailedLine: 'マイクの接続を確認してください。',
    rangeNone: '音域を測ると声に合わせます',
    findRange: '音域を測る',
    startButton: '始める',
    stepsHeading: '今日の順番',
    loading: '準備しています',
    audioFailed: 'ピアノの音を読み込めませんでした',
    audioRetry: 'もう一度',
    quitQuestion: 'ウォームアップをやめますか？',
    quitYes: 'やめる',
    quitNo: '続ける',
    finishedTitle: '今日のウォームアップが終わりました',
    homeButton: 'ホームへ',
    practiceButton: '練習へ',
    saveFailed: '記録を保存できませんでした',
    closeLabel: 'ウォームアップを閉じる',
    ladderLabel: 'パターン',
    steps: {
      breathing: {
        name: '呼吸',
        title: '呼吸',
        hint: '4秒吸って、8秒「スー」と吐きます',
      },
      'lip-trill': {
        name: 'リップ',
        title: 'リップトリル（下降）',
        hint: '唇を「ブルル」でソ-ファ-ミ-レ-ド。小さな声で。',
      },
      humming: {
        name: 'ハミング',
        title: 'ハミング',
        hint: '口を閉じて「んー」で。',
      },
      siren: {
        name: 'サイレン',
        title: 'サイレン',
        hint: '「うー」で滑らかに上がって下ります。',
      },
      'five-tone': {
        name: '5音',
        title: '5音',
        hint: '「あ」ではっきりと。',
      },
      cooldown: {
        name: '仕上げ',
        title: '仕上げ',
        hint: '楽に下りながら終えます。',
      },
    },
    remaining: '残り 6:10',
    breathCount: '2 / 5回',
    keyCount: 'キー 3/6',
    verdict: { on: '✓ 合っています', high: '↑ 高め', low: '↓ 低め', 'octave-above': '↑ 1オクターブ上', 'octave-below': '↓ 1オクターブ下' },
    rangeLine: '私の音域 C3 ~ D4',
    highestLine: '一番高く歌った音 E4',
    capChange: '上限 F4 → F♯4',
  },
  'zh-CN': {
    title: '暖嗓 · 业余班 8 分钟',
    breathIn: '吸气',
    breathOut: '呼气',
    callLabel: '先听',
    responseLabel: '跟着唱',
    targetLabel: '目标',
    stopHint: '觉得吃力就按“停在这里”，这个音会记为你的上限。',
    skip: '跳过',
    stopHere: '停在这里',
    pause: '暂停',
    resume: '继续',
    pausedLine: '已暂停。继续会从这个调的开头重听。',
    skippedStep: '这一步不适合你现在的音域，已跳过',
    earphones: '戴耳机可避免伴奏漏进麦克风，音准更准确。',
    micDeniedLine: '请允许使用麦克风。',
    micFailedLine: '请检查麦克风连接后重试。',
    rangeNone: '测出音域后会按你的声音调整',
    findRange: '测音域',
    startButton: '开始',
    stepsHeading: '今天的步骤',
    loading: '正在准备',
    audioFailed: '无法加载钢琴音',
    audioRetry: '重试',
    quitQuestion: '要结束暖嗓吗？',
    quitYes: '结束',
    quitNo: '继续',
    finishedTitle: '今天的暖嗓完成了',
    homeButton: '回首页',
    practiceButton: '去练习',
    saveFailed: '无法保存记录',
    closeLabel: '关闭暖嗓',
    ladderLabel: '音型',
    steps: {
      breathing: {
        name: '呼吸',
        title: '呼吸',
        hint: '吸气 4 秒，呼气 8 秒并发“嘶——”',
      },
      'lip-trill': {
        name: '唇颤',
        title: '唇颤音（下行）',
        hint: '双唇“嘟嘟”振动，唱 5-4-3-2-1。声音要小。',
      },
      humming: {
        name: '哼鸣',
        title: '哼鸣',
        hint: '闭上嘴，用“嗯—”唱。',
      },
      siren: {
        name: '警笛',
        title: '警笛音',
        hint: '用“呜—”滑上去再滑下来。',
      },
      'five-tone': {
        name: '五音',
        title: '五音',
        hint: '用“啊”一个音一个音唱清楚。',
      },
      cooldown: {
        name: '收尾',
        title: '收尾',
        hint: '轻松地下行来收尾。',
      },
    },
    remaining: '剩余 6:10',
    breathCount: '第 2 / 5 次',
    keyCount: '第 3/6 个调',
    verdict: { on: '✓ 准确', high: '↑ 偏高', low: '↓ 偏低', 'octave-above': '↑ 高八度', 'octave-below': '↓ 低八度' },
    rangeLine: '我的音域 C3 ~ D4',
    highestLine: '唱到的最高音 E4',
    capChange: '我的上限 F4 → F♯4',
  },
  'zh-TW': {
    title: '暖嗓 · 興趣班 8 分鐘',
    breathIn: '吸氣',
    breathOut: '吐氣',
    callLabel: '先聽',
    responseLabel: '跟著唱',
    targetLabel: '目標',
    stopHint: '覺得吃力就按「停在這裡」，這個音會記為你的上限。',
    skip: '跳過',
    stopHere: '停在這裡',
    pause: '暫停',
    resume: '繼續',
    pausedLine: '已暫停。繼續會從這個調的開頭重聽。',
    skippedStep: '這一步不適合你現在的音域，已跳過',
    earphones: '戴耳機可避免伴奏漏進麥克風，音準更準確。',
    micDeniedLine: '請允許使用麥克風。',
    micFailedLine: '請檢查麥克風連接後重試。',
    rangeNone: '測出音域後會依你的聲音調整',
    findRange: '測音域',
    startButton: '開始',
    stepsHeading: '今天的步驟',
    loading: '正在準備',
    audioFailed: '無法載入鋼琴音',
    audioRetry: '重試',
    quitQuestion: '要結束暖嗓嗎？',
    quitYes: '結束',
    quitNo: '繼續',
    finishedTitle: '今天的暖嗓完成了',
    homeButton: '回首頁',
    practiceButton: '去練習',
    saveFailed: '無法儲存紀錄',
    closeLabel: '關閉暖嗓',
    ladderLabel: '音型',
    steps: {
      breathing: {
        name: '呼吸',
        title: '呼吸',
        hint: '吸氣 4 秒，吐氣 8 秒並發出「嘶——」',
      },
      'lip-trill': {
        name: '唇顫',
        title: '唇顫音（下行）',
        hint: '雙唇「嘟嘟」振動，唱 5-4-3-2-1。聲音要小。',
      },
      humming: {
        name: '哼鳴',
        title: '哼鳴',
        hint: '閉上嘴，用「嗯—」唱。',
      },
      siren: {
        name: '警笛',
        title: '警笛音',
        hint: '用「嗚—」滑上去再滑下來。',
      },
      'five-tone': {
        name: '五音',
        title: '五音',
        hint: '用「啊」一個音一個音唱清楚。',
      },
      cooldown: {
        name: '收尾',
        title: '收尾',
        hint: '輕鬆地下行來收尾。',
      },
    },
    remaining: '剩餘 6:10',
    breathCount: '第 2 / 5 次',
    keyCount: '第 3/6 個調',
    verdict: { on: '✓ 準確', high: '↑ 偏高', low: '↓ 偏低', 'octave-above': '↑ 高八度', 'octave-below': '↓ 低八度' },
    rangeLine: '我的音域 C3 ~ D4',
    highestLine: '唱到的最高音 E4',
    capChange: '我的上限 F4 → F♯4',
  },
  es: {
    title: 'Calentamiento · Hobby 8 min',
    breathIn: 'Inspira',
    breathOut: 'Espira',
    callLabel: 'Escucha',
    responseLabel: 'Canta',
    targetLabel: 'Objetivo',
    stopHint: 'Si cuesta, pulsa «Parar aquí»: esa nota queda como tu límite.',
    skip: 'Saltar',
    stopHere: 'Parar aquí',
    pause: 'Pausa',
    resume: 'Seguir',
    pausedLine: 'En pausa. Al seguir, repite este tono desde el inicio.',
    skippedStep: 'Este paso no encaja en tu rango ahora y se omitió.',
    earphones: 'Con auriculares el piano no entra en el micrófono.',
    micDeniedLine: 'Permite el micrófono.',
    micFailedLine: 'Revisa el micrófono y reinténtalo.',
    rangeNone: 'Busca tu rango y el programa se ajusta a tu voz.',
    findRange: 'Buscar mi rango',
    startButton: 'Empezar',
    stepsHeading: 'Pasos de hoy',
    loading: 'Preparando…',
    audioFailed: 'No se pudo cargar el sonido del piano.',
    audioRetry: 'Reintentar',
    quitQuestion: '¿Parar el calentamiento?',
    quitYes: 'Parar',
    quitNo: 'Seguir',
    finishedTitle: 'Calentamiento de hoy completado',
    homeButton: 'Inicio',
    practiceButton: 'A practicar',
    saveFailed: 'No se pudo guardar el registro.',
    closeLabel: 'Cerrar el calentamiento',
    ladderLabel: 'Patrón',
    steps: {
      breathing: {
        name: 'Respiro',
        title: 'Respiración',
        hint: 'Inspira 4 s y espira 8 s con una “sss” larga',
      },
      'lip-trill': {
        name: 'Trino',
        title: 'Trino de labios',
        hint: 'Vibra los labios en sol-fa-mi-re-do. Con voz suave.',
      },
      humming: {
        name: 'Tarareo',
        title: 'Tarareo',
        hint: 'Boca cerrada, con “mm”.',
      },
      siren: {
        name: 'Sirena',
        title: 'Sirena',
        hint: 'Desliza hacia arriba y abajo con “uu”.',
      },
      'five-tone': {
        name: 'Cinco',
        title: 'Cinco notas',
        hint: 'Con “ah”, una nota clara cada vez.',
      },
      cooldown: {
        name: 'Final',
        title: 'Final',
        hint: 'Baja con calma para terminar.',
      },
    },
    remaining: 'Quedan 6:10',
    breathCount: '2 de 5',
    keyCount: 'Tono 3/6',
    verdict: { on: '✓ Afinado', high: '↑ Alto', low: '↓ Bajo', 'octave-above': '↑ Octava arriba', 'octave-below': '↓ Octava abajo' },
    rangeLine: 'Tu rango C3 ~ D4',
    highestLine: 'Nota más alta cantada: E4',
    capChange: 'Tu límite F4 → F♯4',
  },
};

function shipped(locale: AppLocale): Record<string, unknown> {
  const { steps, remaining, breathCount, keyCount, rangeLine, highestLine, capChange, ...plain } = warmupProgramCopy(locale);
  return { ...plain, steps, remaining: remaining('6:10'), breathCount: breathCount(2, 5), keyCount: keyCount(3, 6), rangeLine: rangeLine('C3 ~ D4'), highestLine: highestLine('E4'), capChange: capChange('F4', 'F♯4') };
}

describe('the warm-up program copy', () => {
  it.each(APP_LOCALES)('has every line in %s, in its language', (locale) => {
    for (const text of lines(locale)) {
      expect(text.length).toBeGreaterThan(0);
      expect(text).not.toMatch(/undefined|NaN|\[object|\$\{/);
      expect(locale === 'ko' ? HANGUL.test(text) : !HANGUL.test(text), `${locale}: ${text}`).toBe(true);
    }
  });

  it.each(APP_LOCALES.filter((locale) => locale !== 'en'))('is not the English text in %s', (locale) => {
    const english = lines('en');
    lines(locale).forEach((text, index) => {
      expect(text, `${locale} ${index}`).not.toBe(english[index]);
    });
  });

  it.each(APP_LOCALES)('tells the five verdicts and the two questions apart, and counts the key with both numbers, in %s', (locale) => {
    const copy = warmupProgramCopy(locale);
    expect(new Set(VERDICTS.map((state) => copy.verdict[state])).size).toBe(5);
    expect(copy.quitYes).not.toBe(copy.quitNo);
    expect(copy.keyCount(3, 6)).toContain('3/6');
    expect(copy.keyCount(10, 11)).toContain('10/11');
  });

  // Owner feedback 6: a short sign first, so the state reads at a glance; the direction is in the sign.
  it.each(APP_LOCALES)('starts each verdict with its sign in %s', (locale) => {
    const { verdict } = warmupProgramCopy(locale);
    expect(VERDICTS.map((state) => verdict[state].slice(0, 2))).toEqual(['✓ ', '↑ ', '↓ ', '↑ ', '↓ ']);
  });

  it.each(APP_LOCALES)('has no score, grade or praise in %s', (locale) => {
    expect(lines(locale).join(' ')).not.toMatch(/점수|등급|잘했|훌륭|score|grade|great|good job|excellent|perfect|スコア|点|等級|评分|分数|成績|calificaci|puntuaci|¡bien|genial/i);
  });

  it.each(APP_LOCALES)('ships exactly the written lines in %s', (locale) => {
    expect(shipped(locale)).toEqual(SHIPPED[locale]);
  });

  it('has a different quit question in every language', () => {
    expect(new Set(APP_LOCALES.map((locale) => SHIPPED[locale].quitQuestion)).size).toBe(APP_LOCALES.length);
  });

  it('words the Korean lines as the SDD gives them', () => {
    const copy = warmupProgramCopy('ko');
    expect(copy.title).toBe('목 풀기 · 취미반 8분');
    expect(copy.remaining('6:10')).toBe('남은 시간 6:10');
    expect(STEPS.map((id) => copy.steps[id].name)).toEqual(['호흡', '립트릴', '허밍', '사이렌', '5음', '마무리']);
    expect(copy.steps.breathing.hint).toBe('4초 들이쉬고, 8초 ‘스—’ 하고 내쉬어요');
    expect(copy.steps['lip-trill'].hint).toBe('입술을 “부르르” 떨면서 솔-파-미-레-도. 소리는 작게.');
    expect(copy.steps.humming.hint).toBe('입을 다물고 “음—”으로.');
    expect(copy.steps.siren.hint).toBe('“우—”로 미끄러지듯 올라갔다 내려와요.');
    expect(copy.steps['five-tone'].hint).toBe('“아”로 또박또박.');
    expect(copy.steps.cooldown.hint).toBe('편하게 내려오며 마무리해요.');
    expect(copy.keyCount(4, 9)).toBe('키 4/9');
    expect(copy.verdict).toEqual({ on: '✓ 맞아요', high: '↑ 높아요', low: '↓ 낮아요', 'octave-above': '↑ 한 옥타브 위', 'octave-below': '↓ 한 옥타브 아래' });
    expect(copy.stopHint).toBe('힘들면 “여기서 멈추기” — 그 음을 내 상한으로 기억해요.');
    expect(copy.skip).toBe('건너뛰기');
    expect(copy.stopHere).toBe('여기서 멈추기');
    expect(copy.resume).toBe('이어서 하기');
    expect(copy.skippedStep).toBe('이 단계는 지금 음역에 맞지 않아 건너뛰었어요');
    expect(copy.rangeNone).toBe('음역을 찾으면 내 목소리에 맞춰 드려요');
    expect(copy.findRange).toBe('음역 찾기');
    expect(copy.quitQuestion).toBe('목 풀기를 그만할까요?');
    expect(copy.finishedTitle).toBe('오늘 목 풀기를 마쳤어요');
    expect(copy.highestLine('2옥 미')).toBe('가장 높이 부른 음 2옥 미');
    expect(copy.capChange('2옥 파', '2옥 파#')).toBe('내 상한 2옥 파 → 2옥 파#');
    expect(copy.homeButton).toBe('홈으로');
    expect(copy.practiceButton).toBe('연습하러 가기');
  });
});
