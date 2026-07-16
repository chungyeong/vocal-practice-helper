export const APP_LOCALES = ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const;

export type AppLocale = (typeof APP_LOCALES)[number];
export type LanguagePreference = 'system' | AppLocale;
export type PracticeRuntimeMessageKey = 'playing' | 'preparing-shift' | 'rest' | 'paused' | 'complete' | 'recording-limit';

export interface PracticeRuntimeMessageParameters {
  pass?: number;
  semitoneShift?: number;
  nextPass?: number;
}

export type UiFeedbackMessageKey =
  | 'microphone-recording'
  | 'recording-generic'
  | 'reference-preview-unavailable'
  | 'source-preview-unavailable'
  | 'invalid-range'
  | 'source-preview-play-failed'
  | 'source-required'
  | 'source-preparing'
  | 'source-open-failed'
  | 'template-open-failed'
  | 'template-save-failed'
  | 'template-delete-failed'
  | 'recording-recover-failed'
  | 'recording-discard-failed'
  | 'warmup-create-failed'
  | 'playback-start-failed'
  | 'microphone-pitch'
  | 'pitch-start-failed'
  | 'source-selected'
  | 'source-analyze-failed'
  | 'source-preview-resume-failed'
  | 'leave-recording-failed'
  | 'queued-key';

export interface UiFeedbackMessageParameters {
  sourceName?: string;
  semitoneShift?: number;
}

const bootstrapFailureMessages: Record<AppLocale, { title: string; body: string; retry: string }> = {
  ko: {
    title: '저장 공간을 열지 못했습니다.',
    body: '이 브라우저의 저장 공간을 허용한 뒤 다시 시도하세요. 기존 파일은 이 기기 밖으로 전송되지 않습니다.',
    retry: '다시 시도'
  },
  en: {
    title: 'We could not open local storage.',
    body: 'Allow this browser to use local storage, then try again. Your existing files are not sent off this device.',
    retry: 'Try again'
  },
  ja: {
    title: 'ローカルストレージを開けませんでした。',
    body: 'このブラウザでローカルストレージを許可してから、もう一度お試しください。既存のファイルがこのデバイス外へ送信されることはありません。',
    retry: '再試行'
  },
  'zh-CN': {
    title: '无法打开本地存储空间。',
    body: '请允许此浏览器使用本地存储空间后重试。现有文件不会被发送到此设备之外。',
    retry: '重试'
  },
  'zh-TW': {
    title: '無法開啟本機儲存空間。',
    body: '請允許此瀏覽器使用本機儲存空間後再試一次。現有檔案不會傳送到這台裝置以外。',
    retry: '再試一次'
  },
  es: {
    title: 'No se pudo abrir el almacenamiento local.',
    body: 'Permite que este navegador use el almacenamiento local y vuelve a intentarlo. Tus archivos existentes no se envían fuera de este dispositivo.',
    retry: 'Intentar de nuevo'
  }
};

const recordingRecoveryMessages: Record<AppLocale, string> = {
  ko: '녹음을 저장하지 못했지만 가능한 부분은 중단된 녹음으로 보관했습니다. 연습 노트에서 복구할 수 있습니다.',
  en: 'The recording could not be saved, but any available portion was kept as an interrupted recording. You can recover it from Practice notes.',
  ja: '録音を保存できませんでしたが、利用可能な部分は中断された録音として保持されています。練習ノートから復元できます。',
  'zh-CN': '无法保存录音，但可用部分已作为中断录音保留。你可以在练习笔记中恢复它。',
  'zh-TW': '無法儲存錄音，但可用部分已保留為中斷的錄音。你可以在練習筆記中復原它。',
  es: 'No se pudo guardar la grabación, pero la parte disponible se conservó como una grabación interrumpida. Puedes recuperarla desde Notas de práctica.'
};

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
    '피아노 기준음': 'Piano reference',
    '스케일 연습': 'Scale practice',
    '시작음, 최고음, 간격, 방향을 정해 내 음역에 맞는 피아노 스케일을 만듭니다.': 'Choose a start note, highest note, interval, and direction to build a piano scale for your range.',
    '스케일 만들기': 'Create scale',
    '스케일': 'Scale',
    '시작음과 최고음 사이를 선택한 간격으로 움직이는 피아노 스케일입니다. CC0 라이선스의 실제 피아노 샘플을 이 기기에서만 재생합니다.': 'A piano scale moving between your start and highest notes at the selected interval. Real CC0-licensed piano samples play only on this device.',
    '스케일 경로': 'Scale path',
    '시작음': 'Start note',
    '최고음': 'Highest note',
    '진행 간격': 'Interval',
    '진행 방향': 'Direction',
    '3도는 도→미→솔처럼 메이저 스케일 안에서 세 음 간격으로 이동합니다.': 'A third moves through a major scale in three-note steps, such as C→E→G.',
    '상행': 'Ascending',
    '하행': 'Descending',
    '상행 후 하행': 'Ascend then descend',
    '저장하고 스케일 시작': 'Save and start scale',
    '피아노 스케일': 'Piano scale',
    '기준음 재생': 'Play reference',
    '립트릴과 메이저 스케일을 이 기기의 기준음으로 연습합니다.': 'Practice lip trills and major scales with this device’s reference pitch.',
    '이 브라우저에만 저장': 'Saved only in this browser',
    '선택한 모드는 이 기기에만 저장되며, 원곡이나 녹음 파일에는 영향을 주지 않습니다.': 'The selected mode is saved only on this device and does not affect source or recording files.',
    '언어': 'Language',
    '기기 언어': 'Device language',
    '기준음과 표시 음정이 다를 때만 조절하세요. 이 값은 내 피치 표시에만 적용됩니다.': 'Adjust only when the reference note and displayed pitch differ. This affects only your pitch display.',
    '보정값': 'Calibration',
    '허용해도 광고는 앱을 열 때 한 번만 표시되며, 연습 기능에는 영향을 주지 않습니다.': 'Even when allowed, the ad appears only once when the app opens and never interrupts practice.',
    '업로드한 원곡, 녹음, 피치 기록은 이 브라우저의 저장 공간에만 남습니다.': 'Uploaded source audio, recordings, and pitch history stay only in this browser’s storage.',
    '직접 입력한 기준음': 'Manually entered reference notes',
    '파형은 소리 크기, 아래 레인은 직접 입력한 기준음입니다.': 'The waveform shows volume; the lane below shows manually entered reference notes.',
    '직접 입력한 원곡 기준음과 옥타브': 'Manually entered source reference notes and octave',
    '기준음 가이드 (선택)': 'Reference guide (optional)',
    '필요할 때만 직접 입력한 음으로 연습 기준선을 만듭니다.': 'Create a practice reference line with manually entered notes only when needed.',
    '기준음 가이드 추가 (선택)': 'Add reference guide (optional)',
    '기준음 가이드 편집': 'Edit reference guide',
    '기준음 가이드': 'Reference guide',
    '원곡 멜로디를 자동으로 분석하지 않습니다. 필요한 음만 직접 표시하세요.': 'The source melody is not analysed automatically. Add only the notes you need.',
    '닫기': 'Close',
    '반복 설정': 'Repeat settings',
    '반복': 'Repeat',
    '반복 전 휴식': 'Rest before repeat',
    '재생 중 변경한 설정은 현재 구간을 끝까지 재생한 뒤, 다음 반복부터 적용됩니다.': 'Changes while playing apply from the next repeat.',
    '자동 분석 기준선': 'Automatic reference estimate',
    '이 기기에서 원곡을 분석해 기준선을 만듭니다. 반주가 복잡하면 일부 음이 다를 수 있습니다.': 'This device estimates a reference line from the source. Dense accompaniment can make some notes inaccurate.',
    '자동 기준선 분석': 'Analyze reference locally',
    '분석 다시 하기': 'Analyze again',
    '저장하고 연습 시작을 누르면 이 템플릿에 저장됩니다.': 'Save and start practice to keep this in the template.',
    '분석 중…': 'Analyzing…',
    '파형은 소리 크기, 아래 레인은 이 기기에서 추정한 원곡 기준선입니다.': 'The waveform shows volume; the lane below is this device’s estimated source reference.',
    '자동 분석 기준선과 옥타브': 'Automatic reference estimate and octave',
    '자동 분석 결과와 별도로 필요한 음만 직접 표시하세요.': 'Add only the notes you need manually, separately from the automatic estimate.',
    '주황 점선은 자동 분석 기준선, 파란 선은 내 목소리입니다.': 'The orange dashed line is the automatic reference estimate; the blue line is your voice.'
  },
  ja: {
    '한 구간씩': '一節ずつ',
    '정확하게.': '正確に。',
    '내 파일을 불러와 키와 반복을 정하고, 목소리의 피치 변화를 확인하세요.': '自分のファイルを読み込み、キーと繰り返しを設定して、声のピッチ変化を確認しましょう。',
    '선택한 분류에 저장한 연습이 없습니다.': '選択した分類に保存した練習はありません。',
    '기준음': '基準音',
    '피아노 기준음': 'ピアノ基準音',
    '스케일 연습': 'スケール練習',
    '시작음, 최고음, 간격, 방향을 정해 내 음역에 맞는 피아노 스케일을 만듭니다.': '開始音・最高音・間隔・方向を選び、音域に合ったピアノスケールを作成します。',
    '스케일 만들기': 'スケールを作成',
    '스케일': 'スケール',
    '시작음과 최고음 사이를 선택한 간격으로 움직이는 피아노 스케일입니다. CC0 라이선스의 실제 피아노 샘플을 이 기기에서만 재생합니다.': '開始音と最高音の間を選択した間隔で動くピアノスケールです。CC0ライセンスの実際のピアノサンプルを、このデバイスだけで再生します。',
    '스케일 경로': 'スケールの経路',
    '시작음': '開始音',
    '최고음': '最高音',
    '진행 간격': '進行間隔',
    '진행 방향': '進行方向',
    '3도는 도→미→솔처럼 메이저 스케일 안에서 세 음 간격으로 이동합니다.': '3度はド→ミ→ソのように、メジャースケール内を3音間隔で移動します。',
    '상행': '上行',
    '하행': '下行',
    '상행 후 하행': '上行して下行',
    '저장하고 스케일 시작': '保存してスケール開始',
    '피아노 스케일': 'ピアノスケール',
    '기준음 재생': '基準音を再生',
    '립트릴과 메이저 스케일을 이 기기의 기준음으로 연습합니다.': 'このデバイスの基準音でリップトリルとメジャースケールを練習します。',
    '이 브라우저에만 저장': 'このブラウザにのみ保存',
    '선택한 모드는 이 기기에만 저장되며, 원곡이나 녹음 파일에는 영향을 주지 않습니다.': '選択したモードはこのデバイスにのみ保存され、原曲や録音ファイルには影響しません。',
    '언어': '言語',
    '기기 언어': 'デバイスの言語',
    '기준음과 표시 음정이 다를 때만 조절하세요. 이 값은 내 피치 표시에만 적용됩니다.': '基準音と表示音程が異なるときだけ調整してください。この値は自分のピッチ表示にのみ適用されます。',
    '보정값': '補正値',
    '허용해도 광고는 앱을 열 때 한 번만 표시되며, 연습 기능에는 영향을 주지 않습니다.': '許可しても広告はアプリを開くときに一度だけ表示され、練習機能には影響しません。',
    '업로드한 원곡, 녹음, 피치 기록은 이 브라우저의 저장 공간에만 남습니다.': 'アップロードした原曲、録音、ピッチ記録はこのブラウザの保存領域にのみ残ります。',
    '직접 입력한 기준음': '手入力した基準音',
    '파형은 소리 크기, 아래 레인은 직접 입력한 기준음입니다.': '波形は音量を示し、下のレーンは手入力した基準音を示します。',
    '직접 입력한 원곡 기준음과 옥타브': '手入力した原曲の基準音とオクターブ',
    '기준음 가이드 (선택)': '基準音ガイド（任意）',
    '필요할 때만 직접 입력한 음으로 연습 기준선을 만듭니다.': '必要なときだけ手入力した音で練習の基準線を作成します。',
    '기준음 가이드 추가 (선택)': '基準音ガイドを追加（任意）',
    '기준음 가이드 편집': '基準音ガイドを編集',
    '기준음 가이드': '基準音ガイド',
    '원곡 멜로디를 자동으로 분석하지 않습니다. 필요한 음만 직접 표시하세요.': '原曲メロディーは自動解析しません。必要な音だけを手入力してください。',
    '닫기': '閉じる',
    '반복 설정': '反復設定',
    '반복': '反復',
    '반복 전 휴식': '反復前の休憩',
    '재생 중 변경한 설정은 현재 구간을 끝까지 재생한 뒤, 다음 반복부터 적용됩니다.': '再生中の変更は、現在の区間が終わった後の次の反復から適用されます。',
    '자동 분석 기준선': '自動解析の基準線',
    '이 기기에서 원곡을 분석해 기준선을 만듭니다. 반주가 복잡하면 일부 음이 다를 수 있습니다.': 'このデバイスで原曲を解析し、基準線を作成します。伴奏が複雑な場合、一部の音が異なることがあります。',
    '자동 기준선 분석': '基準線を自動解析',
    '분석 다시 하기': '再解析',
    '저장하고 연습 시작을 누르면 이 템플릿에 저장됩니다.': '保存して練習開始を押すと、このテンプレートに保存されます。',
    '분석 중…': '解析中…',
    '파형은 소리 크기, 아래 레인은 이 기기에서 추정한 원곡 기준선입니다.': '波形は音量を示し、下のレーンはこのデバイスが推定した原曲の基準線です。',
    '자동 분석 기준선과 옥타브': '自動解析の基準線とオクターブ',
    '자동 분석 결과와 별도로 필요한 음만 직접 표시하세요.': '自動解析結果とは別に、必要な音だけを手入力してください。',
    '주황 점선은 자동 분석 기준선, 파란 선은 내 목소리입니다.': 'オレンジの破線は自動解析の基準線、青い線はあなたの声です。'
  },
  'zh-CN': {
    '한 구간씩': '逐段',
    '정확하게.': '精准练习。',
    '내 파일을 불러와 키와 반복을 정하고, 목소리의 피치 변화를 확인하세요.': '导入自己的文件，设置音调和重复次数，并查看声音音高的变化。',
    '선택한 분류에 저장한 연습이 없습니다.': '此分类中没有已保存的练习。',
    '기준음': '参考音',
    '피아노 기준음': '钢琴参考音',
    '스케일 연습': '音阶练习',
    '시작음, 최고음, 간격, 방향을 정해 내 음역에 맞는 피아노 스케일을 만듭니다.': '选择起始音、最高音、音程和方向，创建适合你音域的钢琴音阶。',
    '스케일 만들기': '创建音阶',
    '스케일': '音阶',
    '시작음과 최고음 사이를 선택한 간격으로 움직이는 피아노 스케일입니다. CC0 라이선스의 실제 피아노 샘플을 이 기기에서만 재생합니다.': '钢琴音阶会在起始音和最高音之间按所选音程移动。真实的 CC0 许可钢琴采样仅在此设备上播放。',
    '스케일 경로': '音阶路径',
    '시작음': '起始音',
    '최고음': '最高音',
    '진행 간격': '音程',
    '진행 방향': '进行方向',
    '3도는 도→미→솔처럼 메이저 스케일 안에서 세 음 간격으로 이동합니다.': '三度会像 C→E→G 一样，在大调音阶内每隔三个音移动。',
    '상행': '上行',
    '하행': '下行',
    '상행 후 하행': '先上行后下行',
    '저장하고 스케일 시작': '保存并开始音阶',
    '피아노 스케일': '钢琴音阶',
    '기준음 재생': '播放参考音',
    '립트릴과 메이저 스케일을 이 기기의 기준음으로 연습합니다.': '使用此设备的参考音练习唇颤音和大调音阶。',
    '이 브라우저에만 저장': '仅保存在此浏览器中',
    '선택한 모드는 이 기기에만 저장되며, 원곡이나 녹음 파일에는 영향을 주지 않습니다.': '所选模式仅保存在此设备上，不会影响原曲或录音文件。',
    '언어': '语言',
    '기기 언어': '设备语言',
    '기준음과 표시 음정이 다를 때만 조절하세요. 이 값은 내 피치 표시에만 적용됩니다.': '仅当参考音与显示音高不一致时调整。此值仅应用于你的音高显示。',
    '보정값': '校准值',
    '허용해도 광고는 앱을 열 때 한 번만 표시되며, 연습 기능에는 영향을 주지 않습니다.': '即使允许，广告也只会在打开应用时显示一次，不会影响练习功能。',
    '업로드한 원곡, 녹음, 피치 기록은 이 브라우저의 저장 공간에만 남습니다.': '上传的原曲、录音和音高记录仅保留在此浏览器的存储空间中。',
    '직접 입력한 기준음': '手动输入的参考音',
    '파형은 소리 크기, 아래 레인은 직접 입력한 기준음입니다.': '波形显示音量，下方音轨显示手动输入的参考音。',
    '직접 입력한 원곡 기준음과 옥타브': '手动输入的原曲参考音和八度',
    '기준음 가이드 (선택)': '参考音指南（可选）',
    '필요할 때만 직접 입력한 음으로 연습 기준선을 만듭니다.': '仅在需要时用手动输入的音符创建练习参考线。',
    '기준음 가이드 추가 (선택)': '添加参考音指南（可选）',
    '기준음 가이드 편집': '编辑参考音指南',
    '기준음 가이드': '参考音指南',
    '원곡 멜로디를 자동으로 분석하지 않습니다. 필요한 음만 직접 표시하세요.': '不会自动分析原曲旋律，请只手动添加需要的音符。',
    '닫기': '关闭',
    '반복 설정': '重复设置',
    '반복': '重复',
    '반복 전 휴식': '重复前休息',
    '재생 중 변경한 설정은 현재 구간을 끝까지 재생한 뒤, 다음 반복부터 적용됩니다.': '播放期间的更改会在当前片段结束后的下一次重复时生效。',
    '자동 분석 기준선': '自动分析参考线',
    '이 기기에서 원곡을 분석해 기준선을 만듭니다. 반주가 복잡하면 일부 음이 다를 수 있습니다.': '此设备会分析原曲并生成参考线。伴奏复杂时，部分音符可能不准确。',
    '자동 기준선 분석': '自动分析参考线',
    '분석 다시 하기': '重新分析',
    '저장하고 연습 시작을 누르면 이 템플릿에 저장됩니다.': '点击保存并开始练习后，将保存到此模板。',
    '분석 중…': '分析中…',
    '파형은 소리 크기, 아래 레인은 이 기기에서 추정한 원곡 기준선입니다.': '波形显示音量，下方音轨是此设备估计的原曲参考线。',
    '자동 분석 기준선과 옥타브': '自动分析参考线和八度',
    '자동 분석 결과와 별도로 필요한 음만 직접 표시하세요.': '请将所需音符与自动分析结果分开手动标记。',
    '주황 점선은 자동 분석 기준선, 파란 선은 내 목소리입니다.': '橙色虚线是自动分析参考线，蓝线是你的声音。'
  },
  'zh-TW': {
    '한 구간씩': '逐段',
    '정확하게.': '精準練習。',
    '내 파일을 불러와 키와 반복을 정하고, 목소리의 피치 변화를 확인하세요.': '匯入自己的檔案，設定音調與重複次數，並查看聲音音高的變化。',
    '선택한 분류에 저장한 연습이 없습니다.': '此分類中沒有已儲存的練習。',
    '기준음': '參考音',
    '피아노 기준음': '鋼琴參考音',
    '스케일 연습': '音階練習',
    '시작음, 최고음, 간격, 방향을 정해 내 음역에 맞는 피아노 스케일을 만듭니다.': '選擇起始音、最高音、音程與方向，建立適合你音域的鋼琴音階。',
    '스케일 만들기': '建立音階',
    '스케일': '音階',
    '시작음과 최고음 사이를 선택한 간격으로 움직이는 피아노 스케일입니다. CC0 라이선스의 실제 피아노 샘플을 이 기기에서만 재생합니다.': '鋼琴音階會在起始音和最高音之間依選定音程移動。真實的 CC0 授權鋼琴取樣只會在此裝置上播放。',
    '스케일 경로': '音階路徑',
    '시작음': '起始音',
    '최고음': '最高音',
    '진행 간격': '音程',
    '진행 방향': '進行方向',
    '3도는 도→미→솔처럼 메이저 스케일 안에서 세 음 간격으로 이동합니다.': '三度會像 C→E→G 一樣，在大調音階內每隔三個音移動。',
    '상행': '上行',
    '하행': '下行',
    '상행 후 하행': '先上行後下行',
    '저장하고 스케일 시작': '儲存並開始音階',
    '피아노 스케일': '鋼琴音階',
    '기준음 재생': '播放參考音',
    '립트릴과 메이저 스케일을 이 기기의 기준음으로 연습합니다.': '使用此裝置的參考音練習唇顫音和大調音階。',
    '이 브라우저에만 저장': '僅儲存在此瀏覽器中',
    '선택한 모드는 이 기기에만 저장되며, 원곡이나 녹음 파일에는 영향을 주지 않습니다.': '所選模式僅儲存在此裝置上，不會影響原曲或錄音檔案。',
    '언어': '語言',
    '기기 언어': '裝置語言',
    '기준음과 표시 음정이 다를 때만 조절하세요. 이 값은 내 피치 표시에만 적용됩니다.': '僅在參考音與顯示音高不同時調整。此值只會套用到你的音高顯示。',
    '보정값': '校正值',
    '허용해도 광고는 앱을 열 때 한 번만 표시되며, 연습 기능에는 영향을 주지 않습니다.': '即使允許，廣告也只會在開啟 App 時顯示一次，不會影響練習功能。',
    '업로드한 원곡, 녹음, 피치 기록은 이 브라우저의 저장 공간에만 남습니다.': '上傳的原曲、錄音與音高記錄僅保留在此瀏覽器的儲存空間中。',
    '직접 입력한 기준음': '手動輸入的參考音',
    '파형은 소리 크기, 아래 레인은 직접 입력한 기준음입니다.': '波形顯示音量，下方音軌顯示手動輸入的參考音。',
    '직접 입력한 원곡 기준음과 옥타브': '手動輸入的原曲參考音和八度',
    '기준음 가이드 (선택)': '參考音指南（選用）',
    '필요할 때만 직접 입력한 음으로 연습 기준선을 만듭니다.': '僅在需要時用手動輸入的音符建立練習參考線。',
    '기준음 가이드 추가 (선택)': '新增參考音指南（選用）',
    '기준음 가이드 편집': '編輯參考音指南',
    '기준음 가이드': '參考音指南',
    '원곡 멜로디를 자동으로 분석하지 않습니다. 필요한 음만 직접 표시하세요.': '不會自動分析原曲旋律，請只手動加入需要的音符。',
    '닫기': '關閉',
    '반복 설정': '重複設定',
    '반복': '重複',
    '반복 전 휴식': '重複前休息',
    '재생 중 변경한 설정은 현재 구간을 끝까지 재생한 뒤, 다음 반복부터 적용됩니다.': '播放期間的變更會在目前片段結束後的下一次重複時生效。',
    '자동 분석 기준선': '自動分析參考線',
    '이 기기에서 원곡을 분석해 기준선을 만듭니다. 반주가 복잡하면 일부 음이 다를 수 있습니다.': '此裝置會分析原曲並建立參考線。伴奏複雜時，部分音符可能不準確。',
    '자동 기준선 분석': '自動分析參考線',
    '분석 다시 하기': '重新分析',
    '저장하고 연습 시작을 누르면 이 템플릿에 저장됩니다.': '按下儲存並開始練習後，會儲存到此範本。',
    '분석 중…': '分析中…',
    '파형은 소리 크기, 아래 레인은 이 기기에서 추정한 원곡 기준선입니다.': '波形顯示音量，下方音軌是此裝置估計的原曲參考線。',
    '자동 분석 기준선과 옥타브': '自動分析參考線和八度',
    '자동 분석 결과와 별도로 필요한 음만 직접 표시하세요.': '請將所需音符與自動分析結果分開手動標記。',
    '주황 점선은 자동 분석 기준선, 파란 선은 내 목소리입니다.': '橙色虛線是自動分析參考線，藍線是你的聲音。'
  },
  es: {
    '한 구간씩': 'Una sección',
    '정확하게.': 'a la vez.',
    '내 파일을 불러와 키와 반복을 정하고, 목소리의 피치 변화를 확인하세요.': 'Carga tu archivo, elige la tonalidad y las repeticiones, y revisa los cambios de tono de tu voz.',
    '선택한 분류에 저장한 연습이 없습니다.': 'No hay prácticas guardadas en esta categoría.',
    '기준음': 'Tono de referencia',
    '피아노 기준음': 'Referencia de piano',
    '스케일 연습': 'Práctica de escala',
    '시작음, 최고음, 간격, 방향을 정해 내 음역에 맞는 피아노 스케일을 만듭니다.': 'Elige una nota inicial, nota más alta, intervalo y dirección para crear una escala de piano para tu registro.',
    '스케일 만들기': 'Crear escala',
    '스케일': 'Escala',
    '시작음과 최고음 사이를 선택한 간격으로 움직이는 피아노 스케일입니다. CC0 라이선스의 실제 피아노 샘플을 이 기기에서만 재생합니다.': 'Una escala de piano que se mueve entre la nota inicial y la más alta con el intervalo elegido. Muestras de piano reales con licencia CC0 se reproducen solo en este dispositivo.',
    '스케일 경로': 'Recorrido de la escala',
    '시작음': 'Nota inicial',
    '최고음': 'Nota más alta',
    '진행 간격': 'Intervalo',
    '진행 방향': 'Dirección',
    '3도는 도→미→솔처럼 메이저 스케일 안에서 세 음 간격으로 이동합니다.': 'Una tercera avanza por la escala mayor en saltos de tres notas, como C→E→G.',
    '상행': 'Ascendente',
    '하행': 'Descendente',
    '상행 후 하행': 'Subir y luego bajar',
    '저장하고 스케일 시작': 'Guardar e iniciar escala',
    '피아노 스케일': 'Escala de piano',
    '기준음 재생': 'Reproducir referencia',
    '립트릴과 메이저 스케일을 이 기기의 기준음으로 연습합니다.': 'Practica trinos de labios y escalas mayores con el tono de referencia de este dispositivo.',
    '이 브라우저에만 저장': 'Guardado solo en este navegador',
    '선택한 모드는 이 기기에만 저장되며, 원곡이나 녹음 파일에는 영향을 주지 않습니다.': 'El modo seleccionado se guarda solo en este dispositivo y no afecta los archivos de origen ni las grabaciones.',
    '언어': 'Idioma',
    '기기 언어': 'Idioma del dispositivo',
    '기준음과 표시 음정이 다를 때만 조절하세요. 이 값은 내 피치 표시에만 적용됩니다.': 'Ajusta solo si la nota de referencia y el tono mostrado son distintos. Este valor solo afecta tu visualización de tono.',
    '보정값': 'Calibración',
    '허용해도 광고는 앱을 열 때 한 번만 표시되며, 연습 기능에는 영향을 주지 않습니다.': 'Aunque lo permitas, el anuncio aparece una sola vez al abrir la app y no interrumpe la práctica.',
    '업로드한 원곡, 녹음, 피치 기록은 이 브라우저의 저장 공간에만 남습니다.': 'El audio de origen, las grabaciones y el historial de tono se conservan solo en el almacenamiento de este navegador.',
    '직접 입력한 기준음': 'Notas de referencia introducidas manualmente',
    '파형은 소리 크기, 아래 레인은 직접 입력한 기준음입니다.': 'La forma de onda muestra el volumen; la pista inferior muestra notas de referencia introducidas manualmente.',
    '직접 입력한 원곡 기준음과 옥타브': 'Notas de referencia y octava introducidas manualmente',
    '기준음 가이드 (선택)': 'Guía de referencia (opcional)',
    '필요할 때만 직접 입력한 음으로 연습 기준선을 만듭니다.': 'Crea una línea de referencia para practicar con notas introducidas manualmente solo cuando la necesites.',
    '기준음 가이드 추가 (선택)': 'Añadir guía de referencia (opcional)',
    '기준음 가이드 편집': 'Editar guía de referencia',
    '기준음 가이드': 'Guía de referencia',
    '원곡 멜로디를 자동으로 분석하지 않습니다. 필요한 음만 직접 표시하세요.': 'La melodía de origen no se analiza automáticamente. Añade solo las notas que necesites.',
    '닫기': 'Cerrar',
    '반복 설정': 'Ajustes de repetición',
    '반복': 'Repeticiones',
    '반복 전 휴식': 'Descanso antes de repetir',
    '재생 중 변경한 설정은 현재 구간을 끝까지 재생한 뒤, 다음 반복부터 적용됩니다.': 'Los cambios durante la reproducción se aplican desde la siguiente repetición.',
    '자동 분석 기준선': 'Línea de referencia automática',
    '이 기기에서 원곡을 분석해 기준선을 만듭니다. 반주가 복잡하면 일부 음이 다를 수 있습니다.': 'Este dispositivo estima una línea de referencia a partir de la canción. Un acompañamiento denso puede hacer que algunas notas sean imprecisas.',
    '자동 기준선 분석': 'Analizar referencia localmente',
    '분석 다시 하기': 'Analizar de nuevo',
    '저장하고 연습 시작을 누르면 이 템플릿에 저장됩니다.': 'Guarda e inicia la práctica para conservarlo en esta plantilla.',
    '분석 중…': 'Analizando…',
    '파형은 소리 크기, 아래 레인은 이 기기에서 추정한 원곡 기준선입니다.': 'La forma de onda muestra el volumen; la pista inferior es la referencia de la canción estimada por este dispositivo.',
    '자동 분석 기준선과 옥타브': 'Línea de referencia automática y octava',
    '자동 분석 결과와 별도로 필요한 음만 직접 표시하세요.': 'Marca manualmente solo las notas necesarias, por separado de la estimación automática.',
    '주황 점선은 자동 분석 기준선, 파란 선은 내 목소리입니다.': 'La línea naranja discontinua es la referencia automática; la línea azul es tu voz.'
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
  void locale;
  return 'Vocal Drill';
}

export function bootstrapFailureCopy(locale: AppLocale): { title: string; body: string; retry: string } {
  return bootstrapFailureMessages[locale];
}

export function recordingRecoveryMessage(locale: AppLocale): string {
  return recordingRecoveryMessages[locale];
}

export function practiceRuntimeMessage(
  locale: AppLocale,
  key: PracticeRuntimeMessageKey,
  parameters: PracticeRuntimeMessageParameters = {}
): string {
  const pass = parameters.pass ?? 0;
  const nextPass = parameters.nextPass ?? 0;
  const semitoneShift = parameters.semitoneShift ?? 0;
  const shift = `${semitoneShift > 0 ? '+' : semitoneShift < 0 ? '−' : ''}${Math.abs(semitoneShift)}`;

  const messages: Record<AppLocale, Record<PracticeRuntimeMessageKey, string>> = {
    ko: {
      playing: `${pass}회차 재생 중`,
      'preparing-shift': `키 ${shift}반음 준비 중`,
      rest: `다음 ${nextPass}회차 전 휴식`,
      paused: '연습을 일시정지했습니다.',
      complete: '설정한 반복 연습이 끝났습니다.',
      'recording-limit': '최대 10분에 도달해 녹음을 저장합니다.'
    },
    en: {
      playing: `Playing pass ${pass}.`,
      'preparing-shift': `Preparing ${shift}-semitone key shift.`,
      rest: `Rest before pass ${nextPass}.`,
      paused: 'Practice is paused.',
      complete: 'The scheduled practice repeats are complete.',
      'recording-limit': 'The 10-minute limit was reached. Saving the recording.'
    },
    ja: {
      playing: `${pass}回目を再生中です。`,
      'preparing-shift': `キーを${shift}半音に準備中です。`,
      rest: `次の${nextPass}回目まで休憩`,
      paused: '練習を一時停止しました。',
      complete: '設定した反復練習が終了しました。',
      'recording-limit': '10分の上限に達したため、録音を保存します。'
    },
    'zh-CN': {
      playing: `正在播放第 ${pass} 次。`,
      'preparing-shift': `正在准备 ${shift} 半音移调。`,
      rest: `第 ${nextPass} 次前休息`,
      paused: '练习已暂停。',
      complete: '设定的重复练习已完成。',
      'recording-limit': '已达到 10 分钟上限，正在保存录音。'
    },
    'zh-TW': {
      playing: `正在播放第 ${pass} 次。`,
      'preparing-shift': `正在準備 ${shift} 半音移調。`,
      rest: `第 ${nextPass} 次前休息`,
      paused: '練習已暫停。',
      complete: '設定的重複練習已完成。',
      'recording-limit': '已達 10 分鐘上限，正在儲存錄音。'
    },
    es: {
      playing: `Reproduciendo repetición ${pass}.`,
      'preparing-shift': `Preparando cambio de tono de ${shift} semitonos.`,
      rest: `Descanso antes de la repetición ${nextPass}.`,
      paused: 'La práctica está en pausa.',
      complete: 'Las repeticiones programadas terminaron.',
      'recording-limit': 'Se alcanzó el límite de 10 minutos. Guardando la grabación.'
    }
  };
  return messages[locale][key];
}

export function uiFeedbackMessage(
  locale: AppLocale,
  key: UiFeedbackMessageKey,
  parameters: UiFeedbackMessageParameters = {}
): string {
  const sourceName = parameters.sourceName ?? '';
  const semitoneShift = parameters.semitoneShift ?? 0;
  const shift = `${semitoneShift > 0 ? '+' : semitoneShift < 0 ? '−' : ''}${Math.abs(semitoneShift)}`;
  const messages: Record<AppLocale, Record<UiFeedbackMessageKey, string>> = {
    ko: {
      'microphone-recording': '마이크 권한을 허용하면 녹음할 수 있습니다.',
      'recording-generic': '녹음 권한 또는 이 기기의 로컬 저장 공간을 확인하세요.',
      'reference-preview-unavailable': '원곡 미리듣기를 준비한 뒤 기준음을 추가하세요.',
      'source-preview-unavailable': '원곡 미리듣기를 준비하지 못했습니다.',
      'invalid-range': '0.5초 이상인 시작과 끝 시간을 먼저 정하세요.',
      'source-preview-play-failed': '이 브라우저에서 원곡 미리듣기를 시작할 수 없습니다.',
      'source-required': '재생할 원곡 파일을 선택하세요.',
      'source-preparing': '원곡과 키 조절을 준비하는 중입니다.',
      'source-open-failed': '원곡 파일을 이 기기에서 열 수 없습니다.',
      'template-open-failed': '저장된 템플릿을 열 수 없습니다. 다시 시도하세요.',
      'template-save-failed': '템플릿을 저장할 수 없습니다.',
      'template-delete-failed': '템플릿을 삭제할 수 없습니다.',
      'recording-recover-failed': '중단된 녹음을 복구할 수 없습니다.',
      'recording-discard-failed': '중단된 녹음을 삭제할 수 없습니다.',
      'warmup-create-failed': '워밍업을 만들 수 없습니다.',
      'playback-start-failed': '원곡 재생을 시작할 수 없습니다.',
      'microphone-pitch': '마이크 권한을 허용하면 실시간 피치를 볼 수 있습니다.',
      'pitch-start-failed': '피치 보기를 시작할 수 없습니다. 잠시 후 다시 시도하세요.',
      'source-selected': `${sourceName} 파일을 선택했습니다. 파형에서 연습 구간을 고를 수 있습니다.`,
      'source-analyze-failed': '원곡 파일을 이 기기에서 분석할 수 없습니다.',
      'source-preview-resume-failed': '이 브라우저에서 원곡 미리듣기를 이어갈 수 없습니다.',
      'leave-recording-failed': '진행 중인 로컬 녹음을 저장하지 못했습니다. 다시 시도하세요.',
      'queued-key': `${shift}반음은 다음 반복에 적용됩니다.`
    },
    en: {
      'microphone-recording': 'Allow microphone access to record.',
      'recording-generic': 'Check recording permission or local storage on this device.',
      'reference-preview-unavailable': 'Prepare the source preview before adding a reference note.',
      'source-preview-unavailable': 'The source preview is not ready.',
      'invalid-range': 'Set a start and end at least 0.5 seconds apart.',
      'source-preview-play-failed': 'This browser could not start the source preview.',
      'source-required': 'Choose a source audio file to play.',
      'source-preparing': 'Preparing the source audio and key shift.',
      'source-open-failed': 'This device could not open the source audio file.',
      'template-open-failed': 'Could not open the saved practice template. Try again.',
      'template-save-failed': 'Could not save the practice template.',
      'template-delete-failed': 'Could not delete the practice template.',
      'recording-recover-failed': 'Could not recover the interrupted recording.',
      'recording-discard-failed': 'Could not delete the interrupted recording.',
      'warmup-create-failed': 'Could not create the warm-up.',
      'playback-start-failed': 'Could not start source playback.',
      'microphone-pitch': 'Allow microphone access to view live pitch.',
      'pitch-start-failed': 'Could not start pitch monitoring. Try again shortly.',
      'source-selected': `${sourceName} is ready. Choose a practice range on the waveform.`,
      'source-analyze-failed': 'This device could not analyze the source audio file.',
      'source-preview-resume-failed': 'This browser could not continue the source preview.',
      'leave-recording-failed': 'Could not save the active local recording. Try again.',
      'queued-key': `${shift} semitones will apply on the next repeat.`
    },
    ja: {
      'microphone-recording': '録音するにはマイクの権限を許可してください。',
      'recording-generic': '録音権限またはこのデバイスのローカルストレージを確認してください。',
      'reference-preview-unavailable': '基準音を追加する前に原曲プレビューを準備してください。',
      'source-preview-unavailable': '原曲プレビューを準備できませんでした。',
      'invalid-range': '開始と終了を0.5秒以上離して設定してください。',
      'source-preview-play-failed': 'このブラウザでは原曲プレビューを開始できません。',
      'source-required': '再生する原曲ファイルを選択してください。',
      'source-preparing': '原曲とキー調整を準備しています。',
      'source-open-failed': 'このデバイスで原曲ファイルを開けません。',
      'template-open-failed': '保存した練習テンプレートを開けません。再試行してください。',
      'template-save-failed': '練習テンプレートを保存できません。',
      'template-delete-failed': '練習テンプレートを削除できません。',
      'recording-recover-failed': '中断された録音を復元できません。',
      'recording-discard-failed': '中断された録音を削除できません。',
      'warmup-create-failed': 'ウォームアップを作成できません。',
      'playback-start-failed': '原曲の再生を開始できません。',
      'microphone-pitch': 'リアルタイムピッチを見るにはマイクの権限を許可してください。',
      'pitch-start-failed': 'ピッチ表示を開始できません。しばらくしてから再試行してください。',
      'source-selected': `${sourceName} を選択しました。波形で練習区間を選べます。`,
      'source-analyze-failed': 'このデバイスで原曲ファイルを解析できません。',
      'source-preview-resume-failed': 'このブラウザでは原曲プレビューを続けられません。',
      'leave-recording-failed': '進行中のローカル録音を保存できません。再試行してください。',
      'queued-key': `${shift}半音は次の反復から適用されます。`
    },
    'zh-CN': {
      'microphone-recording': '允许麦克风权限后即可录音。',
      'recording-generic': '请检查录音权限或此设备的本地存储空间。',
      'reference-preview-unavailable': '添加参考音前请先准备原曲预览。',
      'source-preview-unavailable': '无法准备原曲预览。',
      'invalid-range': '请先设置相隔至少 0.5 秒的开始和结束时间。',
      'source-preview-play-failed': '此浏览器无法开始原曲预览。',
      'source-required': '请选择要播放的原曲文件。',
      'source-preparing': '正在准备原曲和移调。',
      'source-open-failed': '此设备无法打开原曲文件。',
      'template-open-failed': '无法打开已保存的练习模板，请重试。',
      'template-save-failed': '无法保存练习模板。',
      'template-delete-failed': '无法删除练习模板。',
      'recording-recover-failed': '无法恢复中断的录音。',
      'recording-discard-failed': '无法删除中断的录音。',
      'warmup-create-failed': '无法创建热身。',
      'playback-start-failed': '无法开始原曲播放。',
      'microphone-pitch': '允许麦克风权限后即可查看实时音高。',
      'pitch-start-failed': '无法开始音高监测，请稍后重试。',
      'source-selected': `已选择 ${sourceName}。可在波形中选择练习区间。`,
      'source-analyze-failed': '此设备无法分析原曲文件。',
      'source-preview-resume-failed': '此浏览器无法继续原曲预览。',
      'leave-recording-failed': '无法保存正在进行的本地录音，请重试。',
      'queued-key': `${shift} 半音将在下一次重复时应用。`
    },
    'zh-TW': {
      'microphone-recording': '允許麥克風權限後即可錄音。',
      'recording-generic': '請檢查錄音權限或此裝置的本機儲存空間。',
      'reference-preview-unavailable': '新增參考音前請先準備原曲預覽。',
      'source-preview-unavailable': '無法準備原曲預覽。',
      'invalid-range': '請先設定相隔至少 0.5 秒的開始和結束時間。',
      'source-preview-play-failed': '此瀏覽器無法開始原曲預覽。',
      'source-required': '請選擇要播放的原曲檔案。',
      'source-preparing': '正在準備原曲和移調。',
      'source-open-failed': '此裝置無法開啟原曲檔案。',
      'template-open-failed': '無法開啟已儲存的練習範本，請再試一次。',
      'template-save-failed': '無法儲存練習範本。',
      'template-delete-failed': '無法刪除練習範本。',
      'recording-recover-failed': '無法復原中斷的錄音。',
      'recording-discard-failed': '無法刪除中斷的錄音。',
      'warmup-create-failed': '無法建立暖身。',
      'playback-start-failed': '無法開始原曲播放。',
      'microphone-pitch': '允許麥克風權限後即可查看即時音高。',
      'pitch-start-failed': '無法開始音高監測，請稍後再試。',
      'source-selected': `已選擇 ${sourceName}。可在波形中選擇練習區間。`,
      'source-analyze-failed': '此裝置無法分析原曲檔案。',
      'source-preview-resume-failed': '此瀏覽器無法繼續原曲預覽。',
      'leave-recording-failed': '無法儲存正在進行的本機錄音，請再試一次。',
      'queued-key': `${shift} 半音將在下一次重複時套用。`
    },
    es: {
      'microphone-recording': 'Permite el acceso al micrófono para grabar.',
      'recording-generic': 'Revisa el permiso de grabación o el almacenamiento local de este dispositivo.',
      'reference-preview-unavailable': 'Prepara la vista previa de la canción antes de añadir una nota de referencia.',
      'source-preview-unavailable': 'La vista previa de la canción no está lista.',
      'invalid-range': 'Define un inicio y un final separados por al menos 0,5 segundos.',
      'source-preview-play-failed': 'Este navegador no pudo iniciar la vista previa de la canción.',
      'source-required': 'Elige un archivo de audio para reproducir.',
      'source-preparing': 'Preparando el audio y el cambio de tono.',
      'source-open-failed': 'Este dispositivo no pudo abrir el archivo de audio.',
      'template-open-failed': 'No se pudo abrir la plantilla de práctica guardada. Inténtalo de nuevo.',
      'template-save-failed': 'No se pudo guardar la plantilla de práctica.',
      'template-delete-failed': 'No se pudo eliminar la plantilla de práctica.',
      'recording-recover-failed': 'No se pudo recuperar la grabación interrumpida.',
      'recording-discard-failed': 'No se pudo eliminar la grabación interrumpida.',
      'warmup-create-failed': 'No se pudo crear el calentamiento.',
      'playback-start-failed': 'No se pudo iniciar la reproducción.',
      'microphone-pitch': 'Permite el acceso al micrófono para ver el tono en tiempo real.',
      'pitch-start-failed': 'No se pudo iniciar el monitor de tono. Inténtalo de nuevo en breve.',
      'source-selected': `Se seleccionó ${sourceName}. Elige un tramo de práctica en la forma de onda.`,
      'source-analyze-failed': 'Este dispositivo no pudo analizar el archivo de audio.',
      'source-preview-resume-failed': 'Este navegador no pudo continuar la vista previa de la canción.',
      'leave-recording-failed': 'No se pudo guardar la grabación local activa. Inténtalo de nuevo.',
      'queued-key': `${shift} semitonos se aplicarán en la siguiente repetición.`
    }
  };
  return messages[locale][key];
}
