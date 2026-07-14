export const APP_LOCALES = ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const;

export type AppLocale = (typeof APP_LOCALES)[number];
export type LanguagePreference = 'system' | AppLocale;

const catalog = {
  ko: { navigation: { settings: '설정' }, language: { label: '언어', system: '기기 언어', ko: '한국어', en: 'English', ja: '日本語', 'zh-CN': '简体中文', 'zh-TW': '繁體中文', es: 'Español' } },
  en: { navigation: { settings: 'Settings' }, language: { label: 'Language', system: 'Device language', ko: '한국어', en: 'English', ja: '日本語', 'zh-CN': '简体中文', 'zh-TW': '繁體中文', es: 'Español' } },
  ja: { navigation: { settings: '設定' }, language: { label: '言語', system: 'デバイスの言語', ko: '한국어', en: 'English', ja: '日本語', 'zh-CN': '简体中文', 'zh-TW': '繁體中文', es: 'Español' } },
  'zh-CN': { navigation: { settings: '设置' }, language: { label: '语言', system: '设备语言', ko: '한국어', en: 'English', ja: '日本語', 'zh-CN': '简体中文', 'zh-TW': '繁體中文', es: 'Español' } },
  'zh-TW': { navigation: { settings: '設定' }, language: { label: '語言', system: '裝置語言', ko: '한국어', en: 'English', ja: '日本語', 'zh-CN': '简体中文', 'zh-TW': '繁體中文', es: 'Español' } },
  es: { navigation: { settings: 'Configuración' }, language: { label: 'Idioma', system: 'Idioma del dispositivo', ko: '한국어', en: 'English', ja: '日本語', 'zh-CN': '简体中文', 'zh-TW': '繁體中文', es: 'Español' } }
} as const;

const legacyCopy: Record<AppLocale, Record<string, string>> = {
  ko: {},
  en: { '설정': 'Settings', '보컬 연습': 'Vocal Practice', '오늘의 연습': "Today's practice", '새 연습 만들기': 'New practice', '연습 노트': 'Practice notes', '저장한 연습': 'Saved practices', '전체': 'All', '노래': 'Song', '워밍업': 'Warm-up', '최근': 'Recent', '목 풀기': 'Warm up', '워밍업 만들기': 'Create warm-up', '화면 모드': 'Display mode', '테마 선택': 'Theme', '시스템': 'System', '라이트': 'Light', '다크': 'Dark', '마이크 기준 보정': 'Microphone calibration', '첫 실행 광고': 'Launch ad', '허용': 'Allow', '허용 안 함': 'Do not allow', '로컬 처리': 'Local processing' },
  ja: { '설정': '設定', '보컬 연습': 'ボーカル練習', '오늘의 연습': '今日の練習', '새 연습 만들기': '新しい練習を作成', '연습 노트': '練習ノート', '저장한 연습': '保存した練習', '전체': 'すべて', '노래': '曲', '워밍업': 'ウォームアップ', '최근': '最近', '목 풀기': 'ウォームアップ', '워밍업 만들기': 'ウォームアップを作成', '화면 모드': '表示モード', '테마 선택': 'テーマ', '시스템': 'システム', '라이트': 'ライト', '다크': 'ダーク', '마이크 기준 보정': 'マイク基準補正', '첫 실행 광고': '起動時の広告', '허용': '許可', '허용 안 함': '許可しない', '로컬 처리': 'ローカル処理' },
  'zh-CN': { '설정': '设置', '보컬 연습': '声乐练习', '오늘의 연습': '今日练习', '새 연습 만들기': '新建练习', '연습 노트': '练习笔记', '저장한 연습': '已保存练习', '전체': '全部', '노래': '歌曲', '워밍업': '热身', '최근': '最近', '목 풀기': '热身', '워밍업 만들기': '创建热身练习', '화면 모드': '显示模式', '테마 선택': '主题', '시스템': '系统', '라이트': '浅色', '다크': '深色', '마이크 기준 보정': '麦克风校准', '첫 실행 광고': '启动广告', '허용': '允许', '허용 안 함': '不允许', '로컬 처리': '本地处理' },
  'zh-TW': { '설정': '設定', '보컬 연습': '聲樂練習', '오늘의 연습': '今日練習', '새 연습 만들기': '建立練習', '연습 노트': '練習筆記', '저장한 연습': '已儲存練習', '전체': '全部', '노래': '歌曲', '워밍업': '暖身', '최근': '最近', '목 풀기': '暖身', '워밍업 만들기': '建立暖身練習', '화면 모드': '顯示模式', '테마 선택': '主題', '시스템': '系統', '라이트': '淺色', '다크': '深色', '마이크 기준 보정': '麥克風校正', '첫 실행 광고': '啟動廣告', '허용': '允許', '허용 안 함': '不允許', '로컬 처리': '本機處理' },
  es: { '설정': 'Configuración', '보컬 연습': 'Práctica vocal', '오늘의 연습': 'Práctica de hoy', '새 연습 만들기': 'Crear práctica', '연습 노트': 'Notas de práctica', '저장한 연습': 'Prácticas guardadas', '전체': 'Todas', '노래': 'Canción', '워밍업': 'Calentamiento', '최근': 'Recientes', '목 풀기': 'Calentamiento', '워밍업 만들기': 'Crear calentamiento', '화면 모드': 'Modo de pantalla', '테마 선택': 'Tema', '시스템': 'Sistema', '라이트': 'Claro', '다크': 'Oscuro', '마이크 기준 보정': 'Calibración del micrófono', '첫 실행 광고': 'Anuncio de inicio', '허용': 'Permitir', '허용 안 함': 'No permitir', '로컬 처리': 'Procesamiento local' }
};

const supplementaryCopy: Record<AppLocale, Record<string, string>> = {
  ko: {},
  en: {
    '한 구간씩': 'Practice one section',
    '정확하게.': 'at a time.',
    '내 파일을 불러와 키와 반복을 정하고, 목소리의 피치 변화를 확인하세요.': 'Load your file, choose the key and repetitions, and check changes in your vocal pitch.',
    '선택한 분류에 저장한 연습이 없습니다.': 'There are no saved practices in this category.',
    '기준음': 'Reference pitch',
    '립트릴과 메이저 스케일을 이 기기의 기준음으로 연습합니다.': 'Practice lip trills and major scales with this device’s reference pitch.',
    '이 브라우저에만 저장': 'Saved only in this browser',
    '선택한 모드는 이 기기에만 저장되며, 원곡이나 녹음 파일에는 영향을 주지 않습니다.': 'The selected mode is saved only on this device and does not affect source or recording files.',
    '언어': 'Language',
    '기기 언어': 'Device language',
    '기준음과 표시 음정이 다를 때만 조절하세요. 이 값은 내 피치 표시에만 적용됩니다.': 'Adjust only when the reference note and displayed pitch differ. This affects only your pitch display.',
    '보정값': 'Calibration',
    '허용해도 광고는 앱을 열 때 한 번만 표시되며, 연습 기능에는 영향을 주지 않습니다.': 'Even when allowed, the ad appears only once when the app opens and never interrupts practice.',
    '업로드한 원곡, 녹음, 피치 기록은 이 브라우저의 저장 공간에만 남습니다.': 'Uploaded source audio, recordings, and pitch history stay only in this browser’s storage.'
  },
  ja: {
    '한 구간씩': '一節ずつ',
    '정확하게.': '正確に。',
    '내 파일을 불러와 키와 반복을 정하고, 목소리의 피치 변화를 확인하세요.': '自分のファイルを読み込み、キーと繰り返しを設定して、声のピッチ変化を確認しましょう。',
    '선택한 분류에 저장한 연습이 없습니다.': '選択した分類に保存した練習はありません。',
    '기준음': '基準音',
    '립트릴과 메이저 스케일을 이 기기의 기준음으로 연습합니다.': 'このデバイスの基準音でリップトリルとメジャースケールを練習します。',
    '이 브라우저에만 저장': 'このブラウザにのみ保存',
    '선택한 모드는 이 기기에만 저장되며, 원곡이나 녹음 파일에는 영향을 주지 않습니다.': '選択したモードはこのデバイスにのみ保存され、原曲や録音ファイルには影響しません。',
    '언어': '言語',
    '기기 언어': 'デバイスの言語',
    '기준음과 표시 음정이 다를 때만 조절하세요. 이 값은 내 피치 표시에만 적용됩니다.': '基準音と表示音程が異なるときだけ調整してください。この値は自分のピッチ表示にのみ適用されます。',
    '보정값': '補正値',
    '허용해도 광고는 앱을 열 때 한 번만 표시되며, 연습 기능에는 영향을 주지 않습니다.': '許可しても広告はアプリを開くときに一度だけ表示され、練習機能には影響しません。',
    '업로드한 원곡, 녹음, 피치 기록은 이 브라우저의 저장 공간에만 남습니다.': 'アップロードした原曲、録音、ピッチ記録はこのブラウザの保存領域にのみ残ります。'
  },
  'zh-CN': {
    '한 구간씩': '逐段',
    '정확하게.': '精准练习。',
    '내 파일을 불러와 키와 반복을 정하고, 목소리의 피치 변화를 확인하세요.': '导入自己的文件，设置音调和重复次数，并查看声音音高的变化。',
    '선택한 분류에 저장한 연습이 없습니다.': '此分类中没有已保存的练习。',
    '기준음': '参考音',
    '립트릴과 메이저 스케일을 이 기기의 기준음으로 연습합니다.': '使用此设备的参考音练习唇颤音和大调音阶。',
    '이 브라우저에만 저장': '仅保存在此浏览器中',
    '선택한 모드는 이 기기에만 저장되며, 원곡이나 녹음 파일에는 영향을 주지 않습니다.': '所选模式仅保存在此设备上，不会影响原曲或录音文件。',
    '언어': '语言',
    '기기 언어': '设备语言',
    '기준음과 표시 음정이 다를 때만 조절하세요. 이 값은 내 피치 표시에만 적용됩니다.': '仅当参考音与显示音高不一致时调整。此值仅应用于你的音高显示。',
    '보정값': '校准值',
    '허용해도 광고는 앱을 열 때 한 번만 표시되며, 연습 기능에는 영향을 주지 않습니다.': '即使允许，广告也只会在打开应用时显示一次，不会影响练习功能。',
    '업로드한 원곡, 녹음, 피치 기록은 이 브라우저의 저장 공간에만 남습니다.': '上传的原曲、录音和音高记录仅保留在此浏览器的存储空间中。'
  },
  'zh-TW': {
    '한 구간씩': '逐段',
    '정확하게.': '精準練習。',
    '내 파일을 불러와 키와 반복을 정하고, 목소리의 피치 변화를 확인하세요.': '匯入自己的檔案，設定音調與重複次數，並查看聲音音高的變化。',
    '선택한 분류에 저장한 연습이 없습니다.': '此分類中沒有已儲存的練習。',
    '기준음': '參考音',
    '립트릴과 메이저 스케일을 이 기기의 기준음으로 연습합니다.': '使用此裝置的參考音練習唇顫音和大調音階。',
    '이 브라우저에만 저장': '僅儲存在此瀏覽器中',
    '선택한 모드는 이 기기에만 저장되며, 원곡이나 녹음 파일에는 영향을 주지 않습니다.': '所選模式僅儲存在此裝置上，不會影響原曲或錄音檔案。',
    '언어': '語言',
    '기기 언어': '裝置語言',
    '기준음과 표시 음정이 다를 때만 조절하세요. 이 값은 내 피치 표시에만 적용됩니다.': '僅在參考音與顯示音高不同時調整。此值只會套用到你的音高顯示。',
    '보정값': '校正值',
    '허용해도 광고는 앱을 열 때 한 번만 표시되며, 연습 기능에는 영향을 주지 않습니다.': '即使允許，廣告也只會在開啟 App 時顯示一次，不會影響練習功能。',
    '업로드한 원곡, 녹음, 피치 기록은 이 브라우저의 저장 공간에만 남습니다.': '上傳的原曲、錄音與音高記錄僅保留在此瀏覽器的儲存空間中。'
  },
  es: {
    '한 구간씩': 'Una sección',
    '정확하게.': 'a la vez.',
    '내 파일을 불러와 키와 반복을 정하고, 목소리의 피치 변화를 확인하세요.': 'Carga tu archivo, elige la tonalidad y las repeticiones, y revisa los cambios de tono de tu voz.',
    '선택한 분류에 저장한 연습이 없습니다.': 'No hay prácticas guardadas en esta categoría.',
    '기준음': 'Tono de referencia',
    '립트릴과 메이저 스케일을 이 기기의 기준음으로 연습합니다.': 'Practica trinos de labios y escalas mayores con el tono de referencia de este dispositivo.',
    '이 브라우저에만 저장': 'Guardado solo en este navegador',
    '선택한 모드는 이 기기에만 저장되며, 원곡이나 녹음 파일에는 영향을 주지 않습니다.': 'El modo seleccionado se guarda solo en este dispositivo y no afecta los archivos de origen ni las grabaciones.',
    '언어': 'Idioma',
    '기기 언어': 'Idioma del dispositivo',
    '기준음과 표시 음정이 다를 때만 조절하세요. 이 값은 내 피치 표시에만 적용됩니다.': 'Ajusta solo si la nota de referencia y el tono mostrado son distintos. Este valor solo afecta tu visualización de tono.',
    '보정값': 'Calibración',
    '허용해도 광고는 앱을 열 때 한 번만 표시되며, 연습 기능에는 영향을 주지 않습니다.': 'Aunque lo permitas, el anuncio aparece una sola vez al abrir la app y no interrumpe la práctica.',
    '업로드한 원곡, 녹음, 피치 기록은 이 브라우저의 저장 공간에만 남습니다.': 'El audio de origen, las grabaciones y el historial de tono se conservan solo en el almacenamiento de este navegador.'
  }
};

type TranslationKey = 'navigation.settings' | 'language.label' | 'language.system' | `language.${AppLocale}`;

export function normalizeLanguagePreference(value: unknown): LanguagePreference {
  if (value === 'system') {
    return 'system';
  }
  return APP_LOCALES.includes(value as AppLocale) ? value as AppLocale : 'system';
}

function localeFromBrowserTag(tag: string): AppLocale | null {
  const normalized = tag.trim().replace(/_/g, '-').toLowerCase();
  if (normalized === 'ko' || normalized.startsWith('ko-')) return 'ko';
  if (normalized === 'ja' || normalized.startsWith('ja-')) return 'ja';
  if (normalized === 'es' || normalized.startsWith('es-')) return 'es';
  if (normalized === 'en' || normalized.startsWith('en-')) return 'en';
  if (normalized === 'zh-tw' || normalized.includes('hant') || normalized.includes('tw') || normalized.includes('hk')) return 'zh-TW';
  if (normalized === 'zh' || normalized === 'zh-cn' || normalized.includes('hans') || normalized.includes('cn') || normalized.includes('sg')) return 'zh-CN';
  return null;
}

export function resolveAppLocale(preference: LanguagePreference | unknown, browserLanguages: readonly string[]): AppLocale {
  const normalizedPreference = normalizeLanguagePreference(preference);
  if (normalizedPreference !== 'system') return normalizedPreference;
  for (const browserLanguage of browserLanguages) {
    const candidate = localeFromBrowserTag(browserLanguage);
    if (candidate) return candidate;
  }
  return 'ko';
}

export function createTranslator(locale: AppLocale) {
  const messages = catalog[locale];
  const t = (key: TranslationKey): string => {
    const [group, item] = key.split('.') as ['navigation' | 'language', string];
    return messages[group][item as keyof (typeof messages)[typeof group]];
  };
  return {
    locale,
    t,
    noteLabel(note: string): string {
      const solfege: Record<string, string> = locale === 'ko'
        ? { C: '도', D: '레', E: '미', F: '파', G: '솔', A: '라', B: '시' }
        : locale === 'ja'
          ? { C: 'ド', D: 'レ', E: 'ミ', F: 'ファ', G: 'ソ', A: 'ラ', B: 'シ' }
          : {};
      const letter = note[0];
      return solfege[letter] ? `${solfege[letter]} ${note}` : note;
    }
  };
}

export function localizeAppCopy(locale: AppLocale, source: string): string {
  const exact = legacyCopy[locale][source] ?? supplementaryCopy[locale][source];
  if (exact) {
    return exact;
  }
  const counted = /^(\d+)(개|회|초|옥타브)$/.exec(source);
  if (!counted || locale === 'ko') {
    return source;
  }
  const [, amount, unit] = counted;
  const unitLabels: Record<Exclude<AppLocale, 'ko'>, Record<string, string>> = {
    en: { '개': 'items', '회': 'repetitions', '초': 'seconds', '옥타브': 'octave' },
    ja: { '개': '件', '회': '回', '초': '秒', '옥타브': 'オクターブ' },
    'zh-CN': { '개': '项', '회': '次', '초': '秒', '옥타브': '八度' },
    'zh-TW': { '개': '項', '회': '次', '초': '秒', '옥타브': '八度' },
    es: { '개': 'elementos', '회': 'repeticiones', '초': 'segundos', '옥타브': 'octava' }
  };
  if (locale === 'zh-TW' && unit === '옥타브') {
    return `第 ${amount} ${unitLabels[locale][unit]}`;
  }
  return `${amount}${locale === 'ja' ? '' : ' '}${unitLabels[locale][unit]}`;
}

export function localizedDocumentTitle(locale: AppLocale): string {
  return {
    ko: '보컬 연습 도우미',
    en: 'Vocal Practice Helper',
    ja: 'ボーカル練習ヘルパー',
    'zh-CN': '声乐练习助手',
    'zh-TW': '聲樂練習助手',
    es: 'Asistente de práctica vocal'
  }[locale];
}
