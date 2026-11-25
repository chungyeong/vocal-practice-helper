import type { PlaybackFailureReason } from '../app-runtime';
import type { PitchShiftFailureReason } from '../audio/pitch-shift';
import type { LiveVerdict } from '../practice/live-verdict';
import type { OctaveNotice, TakeSection, TargetPitchStatus } from '../practice/target-pitch';

export const APP_LOCALES = ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const;

export type AppLocale = (typeof APP_LOCALES)[number];
export type LanguagePreference = 'system' | AppLocale;
export type PracticeRuntimeMessageKey = 'playing' | 'preparing-shift' | 'rest' | 'paused' | 'interrupted' | 'backgrounded' | 'complete' | 'recording-limit' | 'take-armed' | 'take-recording' | 'record-on-idle' | 'take-not-saved' | 'take-start-too-slow' | 'take-write-failed';

export interface PracticeRuntimeMessageParameters {
  pass?: number;
  semitoneShift?: number;
  nextPass?: number;
  /** The recording mode is the camera: the lines about what is recorded say "녹화" (redesign §6 녹음·녹화 문구 개정). */
  video?: boolean;
}

export interface RecordingOverlayPitch {
  note: string;
  cents: number;
  voiced: boolean;
  inputLevel?: number;
}

export interface RecordingOverlayCopy {
  note: string;
  status: string;
}

export type MicrophoneGateStatus = 'requesting' | 'denied' | 'failed';

export interface MicrophoneGateCopy {
  stage: string;
  kicker: string;
  title: string;
  description: string;
  busy: string;
  retry: string;
}

export type UiFeedbackMessageKey =
  | 'microphone-recording'
  | 'recording-generic'
  | 'recording-video-unsupported'
  | 'recording-camera-denied'
  | 'recording-camera-unavailable'
  | 'recording-write-failed'
  | 'source-open-failed'
  | 'template-open-failed'
  | 'repeat-settings-save-failed'
  | 'repeat-settings-list-stale'
  | 'template-delete-failed'
  | 'recording-recover-failed'
  | 'recording-discard-failed'
  | 'playback-start-failed'
  | 'leave-recording-failed'
  | 'queued-key'
  | 'queued-tempo'
  | 'queued-range'
  | 'practice-range-save-failed'
  | 'practice-range-list-stale'
  | 'template-delete-list-stale'
  | 'recording-discard-list-stale'
  | 'recovery-list-failed'
  | 'settings-theme-save-failed'
  | 'settings-language-save-failed'
  | 'settings-ad-consent-save-failed'
  | 'settings-calibration-save-failed'
  | 'settings-notation-save-failed'
  | 'settings-reference-display-save-failed'
  | 'settings-save-failed'
  | 'recording-storage-low'
  | 'template-source-missing'
  | 'recording-delete-missing'
  | 'source-too-large'
  | 'source-too-long'
  | 'segment-times-required'
  | 'segment-outside-source'
  | 'segment-too-short'
  | 'recording-format-unsupported'
  | 'recording-open-missing'
  | 'recording-open-unreadable'
  | 'recording-open-failed'
  | 'section-too-short'
  | 'section-save-failed'
  | 'key-save-failed'
  | 'tempo-save-failed'
  | 'last-practice-save-failed'
  | 'last-practice-read-failed'
  | 'last-practiced-save-failed'
  | 'reference-save-failed'
  | 'reference-analysis-failed'
  | 'reference-analysis-progress'
  | 'take-list-failed'
  | 'song-add-list-stale'
  | 'song-rename-failed'
  | 'song-rename-list-stale'
  | 'range-open-save-failed'
  | 'song-preparing';

export interface UiFeedbackMessageParameters {
  semitoneShift?: number;
  tempoPercent?: number;
  /** The whole percent of an automatic reference analysis done so far. */
  percent?: number;
  /** The recording the message is about has video: it is a "녹화" (redesign §6 녹음·녹화 문구 개정). */
  video?: boolean;
}

const bootstrapFailureMessages: Record<AppLocale, { title: string; body: string; retry: string }> = {
  ko: {
    title: '저장 공간을 열지 못했습니다.',
    body: '저장 공간 사용이 허용되어 있고 여유 공간이 있는지 확인한 뒤 다시 시도하세요. 기존 파일은 이 기기 밖으로 전송되지 않습니다.',
    retry: '다시 시도'
  },
  en: {
    title: 'We could not open local storage.',
    body: 'Check that storage is allowed and there is free space, then try again. Your existing files are not sent off this device.',
    retry: 'Try again'
  },
  ja: {
    title: 'ローカルストレージを開けませんでした。',
    body: 'ストレージの使用が許可され、空き容量があることを確認してから、もう一度お試しください。既存のファイルがこのデバイス外へ送信されることはありません。',
    retry: '再試行'
  },
  'zh-CN': {
    title: '无法打开本地存储空间。',
    body: '请确认已允许使用存储空间且有可用空间后重试。现有文件不会被发送到此设备之外。',
    retry: '重试'
  },
  'zh-TW': {
    title: '無法開啟本機儲存空間。',
    body: '請確認已允許使用儲存空間且仍有可用空間後再試一次。現有檔案不會傳送到這台裝置以外。',
    retry: '再試一次'
  },
  es: {
    title: 'No se pudo abrir el almacenamiento local.',
    body: 'Comprueba que el almacenamiento esté permitido y que haya espacio libre, y vuelve a intentarlo. Tus archivos existentes no se envían fuera de este dispositivo.',
    retry: 'Intentar de nuevo'
  }
};

const recordingRecoveryMessages: Record<AppLocale, string> = {
  ko: '녹음·녹화를 저장하지 못했지만 가능한 부분은 중단된 녹음·녹화로 보관했습니다. 연습 노트에서 복구할 수 있습니다.',
  en: 'The recording could not be saved, but any available portion was kept as an interrupted recording. You can recover it from Practice notes.',
  ja: '録音・録画を保存できませんでしたが、利用可能な部分は中断された録音・録画として保持されています。練習ノートから復元できます。',
  'zh-CN': '无法保存录音/录像，但可用部分已作为中断录音/录像保留。你可以在练习笔记中恢复它。',
  'zh-TW': '無法儲存錄音/錄影，但可用部分已保留為中斷的錄音/錄影。你可以在練習筆記中復原它。',
  es: 'No se pudo guardar la grabación, pero la parte disponible se conservó como una grabación interrumpida. Puedes recuperarla desde Notas de práctica.'
};

const microphoneGateMessages: Record<AppLocale, Record<MicrophoneGateStatus, MicrophoneGateCopy>> = {
  ko: {
    requesting: {
      stage: '마이크 준비',
      kicker: '마이크 필수',
      title: '마이크를 연결하고 있습니다',
      description: '피치 분석을 준비한 뒤 연습 화면을 엽니다.',
      busy: '연결 중…',
      retry: '마이크 다시 연결'
    },
    denied: {
      stage: '마이크 준비',
      kicker: '마이크 필수',
      title: '마이크 권한이 필요합니다',
      description: '마이크를 허용해야 피치 분석과 연습을 시작할 수 있습니다.',
      busy: '연결 중…',
      retry: '마이크 다시 연결'
    },
    failed: {
      stage: '마이크 준비',
      kicker: '마이크 필수',
      title: '마이크를 시작하지 못했습니다',
      description: '마이크 연결을 확인한 뒤 다시 시도하세요.',
      busy: '연결 중…',
      retry: '마이크 다시 연결'
    }
  },
  en: {
    requesting: {
      stage: 'Microphone setup',
      kicker: 'Microphone required',
      title: 'Connecting the microphone',
      description: 'Practice opens after pitch analysis is ready.',
      busy: 'Connecting…',
      retry: 'Reconnect microphone'
    },
    denied: {
      stage: 'Microphone setup',
      kicker: 'Microphone required',
      title: 'Microphone access is required',
      description: 'Allow microphone access to start pitch analysis and practice.',
      busy: 'Connecting…',
      retry: 'Reconnect microphone'
    },
    failed: {
      stage: 'Microphone setup',
      kicker: 'Microphone required',
      title: 'Could not start the microphone',
      description: 'Check your microphone connection and try again.',
      busy: 'Connecting…',
      retry: 'Reconnect microphone'
    }
  },
  ja: {
    requesting: {
      stage: 'マイクの準備',
      kicker: 'マイクが必要です',
      title: 'マイクに接続しています',
      description: 'ピッチ分析の準備ができると練習画面が開きます。',
      busy: '接続中…',
      retry: 'マイクに再接続'
    },
    denied: {
      stage: 'マイクの準備',
      kicker: 'マイクが必要です',
      title: 'マイクの許可が必要です',
      description: 'ピッチ分析と練習を始めるにはマイクを許可してください。',
      busy: '接続中…',
      retry: 'マイクに再接続'
    },
    failed: {
      stage: 'マイクの準備',
      kicker: 'マイクが必要です',
      title: 'マイクを開始できませんでした',
      description: 'マイクの接続を確認して、もう一度お試しください。',
      busy: '接続中…',
      retry: 'マイクに再接続'
    }
  },
  'zh-CN': {
    requesting: {
      stage: '麦克风设置',
      kicker: '需要麦克风',
      title: '正在连接麦克风',
      description: '音高分析准备完成后将打开练习页面。',
      busy: '正在连接…',
      retry: '重新连接麦克风'
    },
    denied: {
      stage: '麦克风设置',
      kicker: '需要麦克风',
      title: '需要麦克风权限',
      description: '请允许使用麦克风以开始音高分析和练习。',
      busy: '正在连接…',
      retry: '重新连接麦克风'
    },
    failed: {
      stage: '麦克风设置',
      kicker: '需要麦克风',
      title: '无法启动麦克风',
      description: '请检查麦克风连接后重试。',
      busy: '正在连接…',
      retry: '重新连接麦克风'
    }
  },
  'zh-TW': {
    requesting: {
      stage: '麥克風設定',
      kicker: '需要麥克風',
      title: '正在連接麥克風',
      description: '音高分析準備完成後將開啟練習頁面。',
      busy: '正在連接…',
      retry: '重新連接麥克風'
    },
    denied: {
      stage: '麥克風設定',
      kicker: '需要麥克風',
      title: '需要麥克風權限',
      description: '請允許使用麥克風以開始音高分析與練習。',
      busy: '正在連接…',
      retry: '重新連接麥克風'
    },
    failed: {
      stage: '麥克風設定',
      kicker: '需要麥克風',
      title: '無法啟動麥克風',
      description: '請檢查麥克風連接後再試一次。',
      busy: '正在連接…',
      retry: '重新連接麥克風'
    }
  },
  es: {
    requesting: {
      stage: 'Configuración del micrófono',
      kicker: 'Micrófono obligatorio',
      title: 'Conectando el micrófono',
      description: 'La práctica se abrirá cuando el análisis de tono esté listo.',
      busy: 'Conectando…',
      retry: 'Reconectar micrófono'
    },
    denied: {
      stage: 'Configuración del micrófono',
      kicker: 'Micrófono obligatorio',
      title: 'Se necesita acceso al micrófono',
      description: 'Permite el micrófono para iniciar el análisis de tono y la práctica.',
      busy: 'Conectando…',
      retry: 'Reconectar micrófono'
    },
    failed: {
      stage: 'Configuración del micrófono',
      kicker: 'Micrófono obligatorio',
      title: 'No se pudo iniciar el micrófono',
      description: 'Comprueba la conexión del micrófono e inténtalo de nuevo.',
      busy: 'Conectando…',
      retry: 'Reconectar micrófono'
    }
  }
};

const pitchShiftCapabilityMessages: Record<AppLocale, Record<PitchShiftFailureReason, string>> = {
  ko: {
    'audio-worklet-unavailable': '이 기기는 템포 유지 키 조절을 지원하지 않습니다. 원키 재생은 가능합니다.',
    'insufficient-memory': '이 기기의 메모리에서는 안정적인 키 조절을 지원하지 않습니다. 원키 재생은 가능합니다.',
    'preflight-failed': '이 기기에서 키 조절 사전 검증을 완료하지 못했습니다. 원키 재생은 가능합니다.',
    'render-failed': '이 기기에서 안정적인 키 조절 음원을 준비하지 못했습니다. 원키 재생은 가능합니다.'
  },
  en: {
    'audio-worklet-unavailable': 'This device does not support tempo-preserving key changes. Original key playback remains available.',
    'insufficient-memory': 'This device does not have enough memory for stable key changes. Original key playback remains available.',
    'preflight-failed': 'This device could not complete the key-change preflight. Original key playback remains available.',
    'render-failed': 'This device could not prepare a stable key-shifted version. Original key playback remains available.'
  },
  ja: {
    'audio-worklet-unavailable': 'このデバイスはテンポを保ったキー変更に対応していません。原キーでの再生は利用できます。',
    'insufficient-memory': 'このデバイスのメモリでは安定したキー変更を利用できません。原キーでの再生は利用できます。',
    'preflight-failed': 'このデバイスでキー変更の事前確認を完了できませんでした。原キーでの再生は利用できます。',
    'render-failed': 'このデバイスで安定したキー変更音源を準備できませんでした。原キーでの再生は利用できます。'
  },
  'zh-CN': {
    'audio-worklet-unavailable': '此设备不支持保持速度的移调。仍可按原调播放。',
    'insufficient-memory': '此设备的内存不足以稳定移调。仍可按原调播放。',
    'preflight-failed': '此设备未能完成移调预检。仍可按原调播放。',
    'render-failed': '此设备未能准备稳定的移调音频。仍可按原调播放。'
  },
  'zh-TW': {
    'audio-worklet-unavailable': '此裝置不支援保持速度的移調。仍可按原調播放。',
    'insufficient-memory': '此裝置的記憶體不足以穩定移調。仍可按原調播放。',
    'preflight-failed': '此裝置未能完成移調預先檢查。仍可按原調播放。',
    'render-failed': '此裝置未能準備穩定的移調音訊。仍可按原調播放。'
  },
  es: {
    'audio-worklet-unavailable': 'Este dispositivo no admite cambios de tono sin alterar el tempo. La reproducción en el tono original sigue disponible.',
    'insufficient-memory': 'Este dispositivo no tiene memoria suficiente para cambiar el tono de forma estable. La reproducción en el tono original sigue disponible.',
    'preflight-failed': 'Este dispositivo no pudo completar la comprobación del cambio de tono. La reproducción en el tono original sigue disponible.',
    'render-failed': 'Este dispositivo no pudo preparar una versión estable con el tono cambiado. La reproducción en el tono original sigue disponible.'
  }
};

const playbackFailureMessages: Record<AppLocale, Record<PlaybackFailureReason, string>> = {
  ko: {
    'audio-worklet-unavailable': '이 기기에서 키를 바꾼 원곡 재생을 시작할 수 없습니다.',
    'insufficient-memory': '이 기기의 메모리에서는 키를 바꾼 원곡 재생을 시작할 수 없습니다.',
    'preflight-failed': '키 조절 사전 검증에 실패해 원곡 재생을 시작할 수 없습니다.',
    'render-failed': '안정적인 키 조절 음원을 만들지 못해 원곡 재생을 시작할 수 없습니다.',
    'source-not-loaded': '먼저 원곡 파일을 불러오세요.',
    'audio-unavailable': '오디오 출력을 시작할 수 없어 원곡을 재생하지 못했습니다. 다른 앱의 소리를 멈춘 뒤 다시 시도하세요.',
    'unknown': '원곡 재생을 시작할 수 없습니다.'
  },
  en: {
    'audio-worklet-unavailable': 'Could not start key-shifted playback on this device.',
    'insufficient-memory': 'Could not start key-shifted playback with this device’s available memory.',
    'preflight-failed': 'Could not start playback because key-change preflight failed.',
    'render-failed': 'Could not start playback because a stable key-shifted version was unavailable.',
    'source-not-loaded': 'Load the source audio before starting playback.',
    'audio-unavailable': 'Could not start playback because audio output is unavailable. Stop audio in other apps and try again.',
    'unknown': 'Could not start source playback.'
  },
  ja: {
    'audio-worklet-unavailable': 'このデバイスではキーを変更した原曲の再生を開始できません。',
    'insufficient-memory': 'このデバイスのメモリではキーを変更した原曲の再生を開始できません。',
    'preflight-failed': 'キー変更の事前確認に失敗したため、原曲の再生を開始できません。',
    'render-failed': '安定したキー変更音源を準備できなかったため、原曲の再生を開始できません。',
    'source-not-loaded': '再生を始める前に原曲を読み込んでください。',
    'audio-unavailable': 'オーディオ出力を開始できないため、原曲を再生できません。他のアプリの音声を止めてから、もう一度お試しください。',
    'unknown': '原曲の再生を開始できません。'
  },
  'zh-CN': {
    'audio-worklet-unavailable': '此设备无法开始播放移调后的原曲。',
    'insufficient-memory': '此设备的可用内存不足，无法开始播放移调后的原曲。',
    'preflight-failed': '移调预检失败，无法开始播放原曲。',
    'render-failed': '无法准备稳定的移调音频，因此无法开始播放原曲。',
    'source-not-loaded': '请先加载原曲，再开始播放。',
    'audio-unavailable': '无法启动音频输出，因此无法播放原曲。请停止其他应用的声音后重试。',
    'unknown': '无法开始播放原曲。'
  },
  'zh-TW': {
    'audio-worklet-unavailable': '此裝置無法開始播放移調後的原曲。',
    'insufficient-memory': '此裝置的可用記憶體不足，無法開始播放移調後的原曲。',
    'preflight-failed': '移調預先檢查失敗，無法開始播放原曲。',
    'render-failed': '無法準備穩定的移調音訊，因此無法開始播放原曲。',
    'source-not-loaded': '請先載入原曲，再開始播放。',
    'audio-unavailable': '無法啟動音訊輸出，因此無法播放原曲。請停止其他應用程式的聲音後再試一次。',
    'unknown': '無法開始播放原曲。'
  },
  es: {
    'audio-worklet-unavailable': 'No se pudo iniciar la reproducción con el tono cambiado en este dispositivo.',
    'insufficient-memory': 'No se pudo iniciar la reproducción con el tono cambiado con la memoria disponible.',
    'preflight-failed': 'No se pudo iniciar la reproducción porque falló la comprobación del cambio de tono.',
    'render-failed': 'No se pudo iniciar la reproducción porque no había una versión estable con el tono cambiado.',
    'source-not-loaded': 'Carga el audio original antes de iniciar la reproducción.',
    'audio-unavailable': 'No se pudo iniciar la reproducción porque la salida de audio no está disponible. Detén el audio de otras aplicaciones e inténtalo de nuevo.',
    'unknown': 'No se pudo iniciar la reproducción.'
  }
};

// The target label, verdict words and octave notices of a targeted pitch
// status (Target-note feedback 2): only an automatic-analysis estimate is
// labelled as one.
const targetPitchStatusWords: Record<AppLocale, { target: string; estimate: string } & Record<TargetPitchStatus['verdict'] | OctaveNotice, string>> = {
  ko: { target: '목표', estimate: '추정 기준', 'on-target': '맞음', high: '높음', low: '낮음', 'octave-above': '한 옥타브 위로 부르고 있어요', 'octave-below': '한 옥타브 아래로 부르고 있어요' },
  en: { target: 'Target', estimate: 'Estimated reference', 'on-target': 'on pitch', high: 'high', low: 'low', 'octave-above': 'an octave high', 'octave-below': 'an octave low' },
  ja: { target: '目標', estimate: '推定基準', 'on-target': '合っています', high: '高め', low: '低め', 'octave-above': '1オクターブ上で歌っています', 'octave-below': '1オクターブ下で歌っています' },
  'zh-CN': { target: '目标', estimate: '估计参考', 'on-target': '准确', high: '偏高', low: '偏低', 'octave-above': '唱高了一个八度', 'octave-below': '唱低了一个八度' },
  'zh-TW': { target: '目標', estimate: '估計參考', 'on-target': '準確', high: '偏高', low: '偏低', 'octave-above': '唱高了一個八度', 'octave-below': '唱低了一個八度' },
  es: { target: 'Objetivo', estimate: 'Referencia estimada', 'on-target': 'afinado', high: 'alto', low: 'bajo', 'octave-above': 'una octava arriba', 'octave-below': 'una octava abajo' }
};

// The four Practice verdict steps (redesign §5-3 "R1-2 구현 기준"), the same in all six languages; "other" has
// one word for both directions. English and Spanish name the steps by size, so the longest pill (estimate,
// target and step) stays on one line at 320 px.
type LiveVerdictWordKey = 'on' | 'slightly-high' | 'slightly-low' | 'semitone-high' | 'semitone-low' | 'other';
const liveVerdictWordTable: Record<AppLocale, Record<LiveVerdictWordKey, string>> = {
  ko: { on: '맞아요', 'slightly-high': '살짝 높아요', 'slightly-low': '살짝 낮아요', 'semitone-high': '반음쯤 높아요', 'semitone-low': '반음쯤 낮아요', other: '다른 음이에요' },
  en: { on: 'on pitch', 'slightly-high': 'a bit high', 'slightly-low': 'a bit low', 'semitone-high': 'quite high', 'semitone-low': 'quite low', other: 'other note' },
  ja: { on: '合っています', 'slightly-high': '少し高いです', 'slightly-low': '少し低いです', 'semitone-high': '半音ほど高いです', 'semitone-low': '半音ほど低いです', other: '違う音です' },
  'zh-CN': { on: '准确', 'slightly-high': '略高', 'slightly-low': '略低', 'semitone-high': '高了约半音', 'semitone-low': '低了约半音', other: '是另一个音' },
  'zh-TW': { on: '準確', 'slightly-high': '略高', 'slightly-low': '略低', 'semitone-high': '高了約半音', 'semitone-low': '低了約半音', other: '是另一個音' },
  es: { on: 'afinado', 'slightly-high': 'algo alto', 'slightly-low': 'algo bajo', 'semitone-high': 'muy alto', 'semitone-low': 'muy bajo', other: 'otra nota' }
};

export interface PracticeTargetStatusInput {
  /** The target note in the notation of the screen. */
  targetName: string;
  /** The target is an automatic-analysis estimate. */
  estimate: boolean;
  /** The held verdict; null before the first one. */
  verdict: LiveVerdict | null;
  /** Shown in place of the verdict while it lasts. */
  octave: OctaveNotice | null;
}

export interface TakeSummaryCopy {
  title: string;
  /** The voiced time in seconds, one decimal; "0.6" is written 0.6 (0,6 in Spanish). */
  shortVoice(seconds: number): string;
  shortTargetedVoice(seconds: number): string;
  noReference: string;
  onTarget(percent: number): string;
  meanDeviation(cents: number): string;
  sectionsTitle: string;
  section(side: TakeSection['side'], start: string, end: string): string;
  noSections: string;
  estimateNote: string;
}

const takeSummaryMessages: Record<AppLocale, TakeSummaryCopy> = {
  ko: {
    title: '테이크 요약',
    shortVoice: (seconds) => `목소리가 잡힌 시간이 짧았어요(${seconds.toFixed(1)}초). 이어폰을 끼고 마이크에 가까이 다시 해 볼까요?`,
    shortTargetedVoice: (seconds) => `기준선이 있는 부분에서 목소리가 잡힌 시간이 짧았어요(${seconds.toFixed(1)}초). 이어폰을 끼고 마이크에 가까이 다시 해 볼까요?`,
    noReference: '기준선이 없어 음 높이는 요약하지 않았어요',
    onTarget: (percent) => `목표음 ±25센트 이내: ${percent}%`,
    meanDeviation: (cents) => `평균 차이: ${cents}센트`,
    sectionsTitle: '계속 높거나 낮았던 구간',
    section: (side, start, end) => `${start}–${end} ${side === 'high' ? '높음' : '낮음'}`,
    noSections: '0.5초 이상 계속 높거나 낮았던 구간은 없습니다.',
    estimateNote: '원곡 자동 분석 추정치를 기준으로 측정한 결과이며 정확한 채점이 아닙니다.'
  },
  en: {
    title: 'Take summary',
    shortVoice: (seconds) => `Your voice was picked up for only a short time (${seconds.toFixed(1)} s). Put earphones in, move closer to the microphone and try again?`,
    shortTargetedVoice: (seconds) => `Your voice was picked up for only a short time where the song has a reference line (${seconds.toFixed(1)} s). Put earphones in, move closer to the microphone and try again?`,
    noReference: 'This song has no reference line, so the pitch was not summarized.',
    onTarget: (percent) => `Within ±25 cents of the target: ${percent}%`,
    meanDeviation: (cents) => `Average deviation: ${cents} cents`,
    sectionsTitle: 'Sections that stayed high or low',
    section: (side, start, end) => `${start}–${end} ${side}`,
    noSections: 'No section stayed high or low for 0.5 s or longer.',
    estimateNote: 'Measured against an automatic estimate of the song, not an exact grade.'
  },
  ja: {
    title: 'テイクの要約',
    shortVoice: (seconds) => `声が拾えた時間が短かったです(${seconds.toFixed(1)}秒)。イヤホンをつけて、マイクに近づけてもう一度試してみませんか？`,
    shortTargetedVoice: (seconds) => `基準線のある部分で声が拾えた時間が短かったです(${seconds.toFixed(1)}秒)。イヤホンをつけて、マイクに近づけてもう一度試してみませんか？`,
    noReference: '基準線がないため、音の高さは要約しませんでした',
    onTarget: (percent) => `目標音から±25セント以内: ${percent}%`,
    meanDeviation: (cents) => `平均のずれ: ${cents}セント`,
    sectionsTitle: '高め・低めが続いた区間',
    section: (side, start, end) => `${start}–${end} ${side === 'high' ? '高め' : '低め'}`,
    noSections: '0.5秒以上高め・低めが続いた区間はありません。',
    estimateNote: '曲の自動解析による推定に対して測ったもので、正確な採点ではありません。'
  },
  'zh-CN': {
    title: '本次录音小结',
    shortVoice: (seconds) => `拾取到声音的时间很短（${seconds.toFixed(1)} 秒）。戴上耳机、靠近麦克风再试一次吧？`,
    shortTargetedVoice: (seconds) => `有基准线的部分拾取到声音的时间很短（${seconds.toFixed(1)} 秒）。戴上耳机、靠近麦克风再试一次吧？`,
    noReference: '没有基准线，所以没有总结音高',
    onTarget: (percent) => `与目标音相差 ±25 音分以内：${percent}%`,
    meanDeviation: (cents) => `平均偏差：${cents} 音分`,
    sectionsTitle: '持续偏高或偏低的段落',
    section: (side, start, end) => `${start}–${end} ${side === 'high' ? '偏高' : '偏低'}`,
    noSections: '没有持续偏高或偏低 0.5 秒以上的段落。',
    estimateNote: '这是对照歌曲自动分析估计值的测量，并非精确评分。'
  },
  'zh-TW': {
    title: '本次錄音摘要',
    shortVoice: (seconds) => `收到聲音的時間很短（${seconds.toFixed(1)} 秒）。戴上耳機、靠近麥克風再試一次吧？`,
    shortTargetedVoice: (seconds) => `有基準線的部分收到聲音的時間很短（${seconds.toFixed(1)} 秒）。戴上耳機、靠近麥克風再試一次吧？`,
    noReference: '沒有基準線，所以沒有總結音高',
    onTarget: (percent) => `與目標音相差 ±25 音分以內：${percent}%`,
    meanDeviation: (cents) => `平均偏差：${cents} 音分`,
    sectionsTitle: '持續偏高或偏低的段落',
    section: (side, start, end) => `${start}–${end} ${side === 'high' ? '偏高' : '偏低'}`,
    noSections: '沒有持續偏高或偏低 0.5 秒以上的段落。',
    estimateNote: '這是對照歌曲自動分析估計值的測量，並非精確評分。'
  },
  es: {
    title: 'Resumen de la toma',
    shortVoice: (seconds) => `Se captó tu voz solo un momento (${seconds.toFixed(1).replace('.', ',')} s). ¿Probamos de nuevo con auriculares y más cerca del micrófono?`,
    shortTargetedVoice: (seconds) => `Se captó tu voz solo un momento en la parte con línea de referencia (${seconds.toFixed(1).replace('.', ',')} s). ¿Probamos de nuevo con auriculares y más cerca del micrófono?`,
    noReference: 'La canción no tiene línea de referencia, así que no se resumió la afinación.',
    onTarget: (percent) => `Dentro de ±25 cents del objetivo: ${percent} %`,
    meanDeviation: (cents) => `Desviación media: ${cents} cents`,
    sectionsTitle: 'Secciones que se mantuvieron altas o bajas',
    section: (side, start, end) => `${start}–${end} ${side === 'high' ? 'alto' : 'bajo'}`,
    noSections: 'Ninguna sección se mantuvo alta o baja durante 0,5 s o más.',
    estimateNote: 'Medido frente a una estimación automática de la canción; no es una calificación exacta.'
  }
};

/** The take result sheet and screen (redesign §6 R3-2); steps are in the past tense and never score or praise. */
export interface TakeReviewCopy {
  sheetLabel: string;
  /** The section name (or its A–B times) and the take number; no number when the takes could not be read. */
  title(name: string, ordinal: number | null): string;
  /**
   * The headline in three parts read as one line, the middle part the count the result shows large (redesign §6 S5
   * mockup); `previous` is the spot count of the last take of the same section and key, or null.
   */
  headline(previous: number | null, current: number): readonly [string, string, string];
  /** The change in spots since the last take: negative is fewer. */
  compareLine(delta: number): string;
  noSpots: string;
  spotWord(step: 'semitone' | 'other', direction: 'high' | 'low'): string;
  playFrom(time: string): string;
  stopPlaying: string;
  longNotes(counted: number, steady: number): string;
  droop(time: string): string;
  singAgain: string;
  practiceSpot(time: string): string;
  detailsToggle: string;
  estimateLine: string;
  noReferenceLine: string;
  graphLabel: string;
  temporarySection: string;
  backToSection: string;
}

const takeReviewMessages: Record<AppLocale, TakeReviewCopy> = {
  ko: {
    sheetLabel: '이번 테이크 결과',
    title: (name, ordinal) => (ordinal === null ? name : `${name} · ${ordinal}번째로 부른 것`),
    headline: (previous, current) => ['벗어난 곳 ', previous === null ? `${current}곳` : `${previous} → ${current}곳`, ''],
    compareLine: (delta) => (delta === 0 ? '지난번과 같아요' : `지난번보다 ${Math.abs(delta)}곳 ${delta < 0 ? '줄었어요' : '늘었어요'}`),
    noSpots: '반음 넘게 벗어난 곳은 없었어요',
    spotWord: (step, direction) => (step === 'other' ? '다른 음이었어요' : direction === 'low' ? '반음쯤 낮았어요' : '반음쯤 높았어요'),
    playFrom: (time) => `${time}부터 듣기`,
    stopPlaying: '듣기 멈춤',
    longNotes: (counted, steady) => `긴 음 ${counted}개 중 ${steady}개 안정적이었어요`,
    droop: (time) => `${time} 끝에서 처졌어요`,
    singAgain: '다시 부르기',
    practiceSpot: (time) => `${time} 부분만 연습`,
    detailsToggle: '자세히 보기',
    estimateLine: '기준선은 자동 분석 추정이에요',
    noReferenceLine: '기준선이 없는 곡이라 음 높이는 비교하지 않았어요',
    graphLabel: '구간 시간에 따른 기준선과 내 음 높이',
    temporarySection: '임시 구간',
    backToSection: '원래 구간으로'
  },
  en: {
    sheetLabel: 'Result of this take',
    title: (name, ordinal) => (ordinal === null ? name : `${name} · take ${ordinal}`),
    headline: (previous, current) => (previous === null ? ['', `${current}`, ` ${current === 1 ? 'spot' : 'spots'} off pitch`] : ['Off-pitch spots ', `${previous} → ${current}`, '']),
    compareLine: (delta) => (delta === 0 ? 'Same as last time' : `${Math.abs(delta)} ${delta < 0 ? 'fewer' : 'more'} than last time`),
    noSpots: 'Nothing strayed by more than a semitone',
    spotWord: (step, direction) => (step === 'other' ? 'was another note' : direction === 'low' ? 'was quite low' : 'was quite high'),
    playFrom: (time) => `Play from ${time}`,
    stopPlaying: 'Stop playing',
    longNotes: (counted, steady) => `${steady} of ${counted} long notes were steady`,
    droop: (time) => `${time} sagged at the end`,
    singAgain: 'Sing again',
    practiceSpot: (time) => `Practice only ${time}`,
    detailsToggle: 'Show details',
    estimateLine: 'The reference line is an automatic estimate',
    noReferenceLine: 'This song has no reference line, so pitch was not compared',
    graphLabel: 'Reference line and my pitch over the section',
    temporarySection: 'Temporary range',
    backToSection: 'Back to the range'
  },
  ja: {
    sheetLabel: 'このテイクの結果',
    title: (name, ordinal) => (ordinal === null ? name : `${name} · ${ordinal}回目`),
    headline: (previous, current) => ['外れた箇所 ', previous === null ? `${current}か所` : `${previous} → ${current}か所`, ''],
    compareLine: (delta) => (delta === 0 ? '前回と同じです' : `前回より${Math.abs(delta)}か所${delta < 0 ? '減りました' : '増えました'}`),
    noSpots: '半音を超えて外れた箇所はありませんでした',
    spotWord: (step, direction) => (step === 'other' ? '違う音でした' : direction === 'low' ? '半音ほど低かったです' : '半音ほど高かったです'),
    playFrom: (time) => `${time}から再生`,
    stopPlaying: '再生を止める',
    longNotes: (counted, steady) => `長い音 ${counted}個中 ${steady}個が安定していました`,
    droop: (time) => `${time} 終わりで下がりました`,
    singAgain: 'もう一度歌う',
    practiceSpot: (time) => `${time}の部分だけ練習`,
    detailsToggle: '詳しく見る',
    estimateLine: '基準線は自動解析の推定です',
    noReferenceLine: '基準線がない曲のため、音の高さは比べていません',
    graphLabel: '区間の時間に沿った基準線と自分の音の高さ',
    temporarySection: '一時区間',
    backToSection: '元の区間に戻る'
  },
  'zh-CN': {
    sheetLabel: '本次录音的结果',
    title: (name, ordinal) => (ordinal === null ? name : `${name} · 第 ${ordinal} 次`),
    headline: (previous, current) => ['偏离处 ', previous === null ? `${current} 处` : `${previous} → ${current} 处`, ''],
    compareLine: (delta) => (delta === 0 ? '与上次相同' : `比上次${delta < 0 ? '少' : '多'}了 ${Math.abs(delta)} 处`),
    noSpots: '没有偏离超过半音的地方',
    spotWord: (step, direction) => (step === 'other' ? '当时是另一个音' : direction === 'low' ? '当时低了约半音' : '当时高了约半音'),
    playFrom: (time) => `从 ${time} 播放`,
    stopPlaying: '停止播放',
    longNotes: (counted, steady) => `${counted} 个长音中有 ${steady} 个稳定`,
    droop: (time) => `${time} 结尾下沉了`,
    singAgain: '再唱一次',
    practiceSpot: (time) => `只练 ${time} 这段`,
    detailsToggle: '查看详情',
    estimateLine: '基准线是自动分析的估计',
    noReferenceLine: '这首歌没有基准线，所以没有比较音高',
    graphLabel: '整个段落中的基准线和我的音高',
    temporarySection: '临时段落',
    backToSection: '回到原段落'
  },
  'zh-TW': {
    sheetLabel: '本次錄音的結果',
    title: (name, ordinal) => (ordinal === null ? name : `${name} · 第 ${ordinal} 次`),
    headline: (previous, current) => ['偏離處 ', previous === null ? `${current} 處` : `${previous} → ${current} 處`, ''],
    compareLine: (delta) => (delta === 0 ? '與上次相同' : `比上次${delta < 0 ? '少' : '多'}了 ${Math.abs(delta)} 處`),
    noSpots: '沒有偏離超過半音的地方',
    spotWord: (step, direction) => (step === 'other' ? '當時是另一個音' : direction === 'low' ? '當時低了約半音' : '當時高了約半音'),
    playFrom: (time) => `從 ${time} 播放`,
    stopPlaying: '停止播放',
    longNotes: (counted, steady) => `${counted} 個長音中有 ${steady} 個穩定`,
    droop: (time) => `${time} 結尾下沉了`,
    singAgain: '再唱一次',
    practiceSpot: (time) => `只練 ${time} 這段`,
    detailsToggle: '查看詳情',
    estimateLine: '基準線是自動分析的估計',
    noReferenceLine: '這首歌沒有基準線，所以沒有比較音高',
    graphLabel: '整個段落中的基準線和我的音高',
    temporarySection: '臨時段落',
    backToSection: '回到原段落'
  },
  es: {
    sheetLabel: 'Resultado de esta toma',
    title: (name, ordinal) => (ordinal === null ? name : `${name} · toma ${ordinal}`),
    headline: (previous, current) => (previous === null ? ['', `${current}`, ` ${current === 1 ? 'punto desviado' : 'puntos desviados'}`] : ['Puntos desviados ', `${previous} → ${current}`, '']),
    compareLine: (delta) => (delta === 0 ? 'Igual que la última vez' : `${Math.abs(delta)} ${delta < 0 ? 'menos' : 'más'} que la última vez`),
    noSpots: 'Nada se desvió más de un semitono',
    spotWord: (step, direction) => (step === 'other' ? 'fue otra nota' : direction === 'low' ? 'estuvo muy bajo' : 'estuvo muy alto'),
    playFrom: (time) => `Reproducir desde ${time}`,
    stopPlaying: 'Parar',
    longNotes: (counted, steady) => `${steady} de ${counted} notas largas estables`,
    droop: (time) => `En ${time} cayó al final`,
    singAgain: 'Cantar otra vez',
    practiceSpot: (time) => `Practicar solo ${time}`,
    detailsToggle: 'Ver detalles',
    estimateLine: 'La línea de referencia es una estimación automática',
    noReferenceLine: 'La canción no tiene línea de referencia; no se comparó la afinación',
    graphLabel: 'Línea de referencia y mi afinación en la sección',
    temporarySection: 'Tramo temporal',
    backToSection: 'Volver al tramo'
  }
};

export function takeReviewCopy(locale: AppLocale): TakeReviewCopy {
  return takeReviewMessages[locale];
}

/** The comparison of two takes of one section (redesign §6 R3-3, S6). */
export interface TakeCompareCopy {
  openButton: string;
  title: string;
  closeLabel: string;
  subtitle(song: string, section: string, semitones: number): string;
  now: string;
  then: string;
  cardLine(date: string, ordinal: number): string;
  noReference: string;
  listenGroup: string;
  listenNow: string;
  listenThen: string;
  listenAlternate: string;
  restart: string;
  play: string;
  pause: string;
  repeat: string;
  pickThen: string;
  pickerTitle: string;
  choiceLine(date: string, ordinal: number, spots: string): string;
  graphLabel: string;
  position(time: string): string;
  changesTitle: string;
  spotFixed(time: string, note: string, step: 'semitone' | 'other', direction: 'high' | 'low'): string;
  spotStill(time: string, note: string, step: 'semitone' | 'other', direction: 'high' | 'low'): string;
  longNotes(from: number, to: number): string;
}

/** "Original key", "-2 keys", "+2 keys" of a take's key shift. */
const keyWords: Record<AppLocale, (semitones: number) => string> = {
  ko: (n) => (n === 0 ? '원키' : `${n < 0 ? '−' : '+'}${Math.abs(n)}키`),
  en: (n) => (n === 0 ? 'Original key' : `${n < 0 ? '−' : '+'}${Math.abs(n)} key${Math.abs(n) === 1 ? '' : 's'}`),
  ja: (n) => (n === 0 ? '原キー' : `${n < 0 ? '−' : '+'}${Math.abs(n)}キー`),
  'zh-CN': (n) => (n === 0 ? '原调' : `${n < 0 ? '−' : '+'}${Math.abs(n)} 调`),
  'zh-TW': (n) => (n === 0 ? '原調' : `${n < 0 ? '−' : '+'}${Math.abs(n)} 調`),
  es: (n) => (n === 0 ? 'Tono original' : `${n < 0 ? '−' : '+'}${Math.abs(n)} ${Math.abs(n) === 1 ? 'tono' : 'tonos'}`)
};

export function keyLabel(locale: AppLocale, semitones: number): string {
  return keyWords[locale](semitones);
}

/** The key as the search of an MR video writes it, in every language alike: "-2키", "+3키" (ASCII sign); none for the original key. */
export function mrSearchKeyWord(semitones: number): string {
  return semitones === 0 ? '' : `${semitones < 0 ? '-' : '+'}${Math.abs(semitones)}키`;
}

const takeCompareMessages: Record<AppLocale, TakeCompareCopy> = {
  ko: {
    openButton: '지난번과 비교',
    title: '테이크 비교',
    closeLabel: '비교 닫기',
    subtitle: (song, section, semitones) => `${song} — ${section} · ${keyWords.ko(semitones)}`,
    now: '이번',
    then: '그때',
    cardLine: (date, ordinal) => `${date}·#${ordinal}`,
    noReference: '기준선 없음',
    listenGroup: '듣기',
    listenNow: '이번 듣기',
    listenThen: '그때 듣기',
    listenAlternate: '번갈아',
    restart: '구간 처음으로',
    play: '재생',
    pause: '일시정지',
    repeat: '반복',
    pickThen: '그때 테이크 고르기',
    pickerTitle: '그때 테이크',
    choiceLine: (date, ordinal, spots) => `${date}·#${ordinal} · ${spots}`,
    graphLabel: '두 테이크의 음 높이를 구간 시간에 맞춰 겹친 그래프',
    position: (time) => `위치 ${time}`,
    changesTitle: '바뀐 점',
    spotFixed: (time, note, step, direction) => `${time} ${note} — ${step === 'other' ? '다른 음이었던' : direction === 'low' ? '반음쯤 낮았던' : '반음쯤 높았던'} 곳이 맞았어요`,
    spotStill: (time, note, step, direction) => `${time} ${note} — 아직 ${step === 'other' ? '다른 음이었어요' : direction === 'low' ? '반음쯤 낮았어요' : '반음쯤 높았어요'}`,
    longNotes: (from, to) => `긴 음 안정 ${from}개 → ${to}개`
  },
  en: {
    openButton: 'Compare with last time',
    title: 'Compare takes',
    closeLabel: 'Close comparison',
    subtitle: (song, section, semitones) => `${song} — ${section} · ${keyWords.en(semitones)}`,
    now: 'This',
    then: 'Then',
    cardLine: (date, ordinal) => `${date} · #${ordinal}`,
    noReference: 'No reference',
    listenGroup: 'Listen',
    listenNow: 'Hear this',
    listenThen: 'Hear then',
    listenAlternate: 'Alternate',
    restart: 'Back to the start',
    play: 'Play',
    pause: 'Pause',
    repeat: 'Repeat',
    pickThen: 'Choose another take',
    pickerTitle: 'Takes to compare with',
    choiceLine: (date, ordinal, spots) => `${date} · #${ordinal} · ${spots}`,
    graphLabel: 'Pitch of both takes over the section time',
    position: (time) => `Position ${time}`,
    changesTitle: 'What changed',
    spotFixed: (time, note, step, direction) => `${time} ${note} — the part that was ${step === 'other' ? 'another note' : direction === 'low' ? 'quite low' : 'quite high'} is right now`,
    spotStill: (time, note, step, direction) => `${time} ${note} — was still ${step === 'other' ? 'another note' : direction === 'low' ? 'quite low' : 'quite high'}`,
    longNotes: (from, to) => `Steady long notes ${from} → ${to}`
  },
  ja: {
    openButton: '前回と比べる',
    title: 'テイクの比較',
    closeLabel: '比較を閉じる',
    subtitle: (song, section, semitones) => `${song} — ${section} · ${keyWords.ja(semitones)}`,
    now: '今回',
    then: 'あのとき',
    cardLine: (date, ordinal) => `${date}·${ordinal}回`,
    noReference: '基準線なし',
    listenGroup: '聴く',
    listenNow: '今回',
    listenThen: 'あのとき',
    listenAlternate: '交互に',
    restart: '区間の最初へ',
    play: '再生',
    pause: '一時停止',
    repeat: 'くり返し',
    pickThen: 'あのときのテイクを選ぶ',
    pickerTitle: 'あのときのテイク',
    choiceLine: (date, ordinal, spots) => `${date}·${ordinal}回 · ${spots}`,
    graphLabel: '2つのテイクの音の高さを区間の時間に合わせた図',
    position: (time) => `位置 ${time}`,
    changesTitle: '変わったところ',
    spotFixed: (time, note, step, direction) => `${time} ${note} — ${step === 'other' ? '違う音だった' : direction === 'low' ? '半音ほど低かった' : '半音ほど高かった'}ところが合いました`,
    spotStill: (time, note, step, direction) => `${time} ${note} — まだ${step === 'other' ? '違う音でした' : direction === 'low' ? '半音ほど低かったです' : '半音ほど高かったです'}`,
    longNotes: (from, to) => `安定した長い音 ${from}個 → ${to}個`
  },
  'zh-CN': {
    openButton: '与上次比较',
    title: '录音对比',
    closeLabel: '关闭对比',
    subtitle: (song, section, semitones) => `${song} — ${section} · ${keyWords['zh-CN'](semitones)}`,
    now: '这次',
    then: '当时',
    cardLine: (date, ordinal) => `${date}·${ordinal}次`,
    noReference: '没有基准线',
    listenGroup: '试听',
    listenNow: '听这次',
    listenThen: '听当时',
    listenAlternate: '交替听',
    restart: '回到段落开头',
    play: '播放',
    pause: '暂停',
    repeat: '重复',
    pickThen: '选择当时的录音',
    pickerTitle: '当时的录音',
    choiceLine: (date, ordinal, spots) => `${date}·${ordinal}次 · ${spots}`,
    graphLabel: '两次录音的音高按段落时间对齐',
    position: (time) => `位置 ${time}`,
    changesTitle: '变化',
    spotFixed: (time, note, step, direction) => `${time} ${note} — 当时${step === 'other' ? '是另一个音' : direction === 'low' ? '低了约半音' : '高了约半音'}的地方现在准了`,
    spotStill: (time, note, step, direction) => `${time} ${note} — 仍然${step === 'other' ? '是另一个音' : direction === 'low' ? '低了约半音' : '高了约半音'}`,
    longNotes: (from, to) => `稳定的长音 ${from} 个 → ${to} 个`
  },
  'zh-TW': {
    openButton: '與上次比較',
    title: '錄音對比',
    closeLabel: '關閉對比',
    subtitle: (song, section, semitones) => `${song} — ${section} · ${keyWords['zh-TW'](semitones)}`,
    now: '這次',
    then: '當時',
    cardLine: (date, ordinal) => `${date}·${ordinal}次`,
    noReference: '沒有基準線',
    listenGroup: '試聽',
    listenNow: '聽這次',
    listenThen: '聽當時',
    listenAlternate: '交替聽',
    restart: '回到段落開頭',
    play: '播放',
    pause: '暫停',
    repeat: '重複',
    pickThen: '選擇當時的錄音',
    pickerTitle: '當時的錄音',
    choiceLine: (date, ordinal, spots) => `${date}·${ordinal}次 · ${spots}`,
    graphLabel: '兩次錄音的音高按段落時間對齊',
    position: (time) => `位置 ${time}`,
    changesTitle: '變化',
    spotFixed: (time, note, step, direction) => `${time} ${note} — 當時${step === 'other' ? '是另一個音' : direction === 'low' ? '低了約半音' : '高了約半音'}的地方現在準了`,
    spotStill: (time, note, step, direction) => `${time} ${note} — 仍然${step === 'other' ? '是另一個音' : direction === 'low' ? '低了約半音' : '高了約半音'}`,
    longNotes: (from, to) => `穩定的長音 ${from} 個 → ${to} 個`
  },
  es: {
    openButton: 'Comparar con la última',
    title: 'Comparar tomas',
    closeLabel: 'Cerrar comparación',
    subtitle: (song, section, semitones) => `${song} — ${section} · ${keyWords.es(semitones)}`,
    now: 'Esta',
    then: 'Entonces',
    cardLine: (date, ordinal) => `${date} · #${ordinal}`,
    noReference: 'Sin referencia',
    listenGroup: 'Escuchar',
    listenNow: 'Esta',
    listenThen: 'Entonces',
    listenAlternate: 'Alternar',
    restart: 'Al inicio del tramo',
    play: 'Reproducir',
    pause: 'Pausa',
    repeat: 'Repetir',
    pickThen: 'Elegir otra toma',
    pickerTitle: 'Tomas con las que comparar',
    choiceLine: (date, ordinal, spots) => `${date} · #${ordinal} · ${spots}`,
    graphLabel: 'Afinación de las dos tomas a lo largo del tramo',
    position: (time) => `Posición ${time}`,
    changesTitle: 'Qué cambió',
    spotFixed: (time, note, step, direction) => `${time} ${note} — lo que ${step === 'other' ? 'fue otra nota' : direction === 'low' ? 'estuvo muy bajo' : 'estuvo muy alto'} ya está afinado`,
    spotStill: (time, note, step, direction) => `${time} ${note} — seguía ${step === 'other' ? 'siendo otra nota' : direction === 'low' ? 'muy bajo' : 'muy alto'}`,
    longNotes: (from, to) => `Notas largas estables ${from} → ${to}`
  }
};

export function takeCompareCopy(locale: AppLocale): TakeCompareCopy {
  return takeCompareMessages[locale];
}

/** The history tab (redesign §6 R3-3, S8). */
export interface HistoryCopy {
  title(count: number): string;
  empty: string;
  emptyHint: string;
  deletedSong: string;
  warmup: string;
  free: string;
  wholeLine(duration: string): string;
  freeLine(duration: string): string;
  sectionLine(section: string, key: string, summary: string): string;
  spots(count: number): string;
  noReference: string;
  shortVoice: string;
  more: string;
  /** The aria label of a row: song, then the second line. */
  rowLabel(song: string, line: string, time: string): string;
}

const historyMessages: Record<AppLocale, HistoryCopy> = {
  ko: {
    title: (count) => `기록 · 테이크 ${count}개`,
    empty: '아직 녹음·녹화한 테이크가 없어요',
    emptyHint: '연습 화면에서 녹음 버튼을 눌러 보세요',
    deletedSong: '지운 곡',
    warmup: '목 풀기',
    free: '그냥 불러 보기',
    wholeLine: (duration) => `곡 전체 · ${duration}`,
    freeLine: (duration) => `그냥 불러 보기 · ${duration}`,
    sectionLine: (section, key, summary) => `${section} · ${key} · ${summary}`,
    spots: (count) => `벗어난 곳 ${count}곳`,
    noReference: '기준선 없음',
    shortVoice: '목소리 짧음',
    more: '더 보기',
    rowLabel: (song, line, time) => `${song}, ${line}, ${time}`
  },
  en: {
    title: (count) => `History · ${count} ${count === 1 ? 'take' : 'takes'}`,
    empty: 'No takes recorded yet',
    emptyHint: 'Press the record button on the practice screen',
    deletedSong: 'Deleted song',
    warmup: 'Warm-up',
    free: 'Free sing',
    wholeLine: (duration) => `Whole song · ${duration}`,
    freeLine: (duration) => `Free sing · ${duration}`,
    sectionLine: (section, key, summary) => `${section} · ${key} · ${summary}`,
    spots: (count) => `${count} ${count === 1 ? 'spot' : 'spots'} off`,
    noReference: 'No reference',
    shortVoice: 'Voice too short',
    more: 'Show more',
    rowLabel: (song, line, time) => `${song}, ${line}, ${time}`
  },
  ja: {
    title: (count) => `記録 · テイク${count}件`,
    empty: 'まだ録音・録画したテイクがありません',
    emptyHint: '練習画面で録音ボタンを押してみましょう',
    deletedSong: '削除した曲',
    warmup: 'ウォームアップ',
    free: 'フリー歌唱',
    wholeLine: (duration) => `曲全体 · ${duration}`,
    freeLine: (duration) => `フリー歌唱 · ${duration}`,
    sectionLine: (section, key, summary) => `${section} · ${key} · ${summary}`,
    spots: (count) => `外れた箇所 ${count}か所`,
    noReference: '基準線なし',
    shortVoice: '声が短い',
    more: 'もっと見る',
    rowLabel: (song, line, time) => `${song}、${line}、${time}`
  },
  'zh-CN': {
    title: (count) => `记录 · ${count} 条录音/录像`,
    empty: '还没有录音/录像记录',
    emptyHint: '在练习页面按录音按钮试试',
    deletedSong: '已删除的歌曲',
    warmup: '热身',
    free: '随便唱唱',
    wholeLine: (duration) => `整首歌 · ${duration}`,
    freeLine: (duration) => `随便唱唱 · ${duration}`,
    sectionLine: (section, key, summary) => `${section} · ${key} · ${summary}`,
    spots: (count) => `偏离处 ${count} 处`,
    noReference: '没有基准线',
    shortVoice: '声音太短',
    more: '显示更多',
    rowLabel: (song, line, time) => `${song}，${line}，${time}`
  },
  'zh-TW': {
    title: (count) => `記錄 · ${count} 筆錄音/錄影`,
    empty: '還沒有錄音/錄影記錄',
    emptyHint: '在練習頁面按錄音按鈕試試',
    deletedSong: '已刪除的歌曲',
    warmup: '熱身',
    free: '隨便唱唱',
    wholeLine: (duration) => `整首歌 · ${duration}`,
    freeLine: (duration) => `隨便唱唱 · ${duration}`,
    sectionLine: (section, key, summary) => `${section} · ${key} · ${summary}`,
    spots: (count) => `偏離處 ${count} 處`,
    noReference: '沒有基準線',
    shortVoice: '聲音太短',
    more: '顯示更多',
    rowLabel: (song, line, time) => `${song}，${line}，${time}`
  },
  es: {
    title: (count) => `Historial · ${count} ${count === 1 ? 'toma' : 'tomas'}`,
    empty: 'Aún no hay tomas grabadas',
    emptyHint: 'Pulsa el botón de grabar en la pantalla de práctica',
    deletedSong: 'Canción borrada',
    warmup: 'Calentamiento',
    free: 'Canto libre',
    wholeLine: (duration) => `Canción completa · ${duration}`,
    freeLine: (duration) => `Canto libre · ${duration}`,
    sectionLine: (section, key, summary) => `${section} · ${key} · ${summary}`,
    spots: (count) => `${count} ${count === 1 ? 'desvío' : 'desvíos'}`,
    noReference: 'Sin referencia',
    shortVoice: 'Voz muy corta',
    more: 'Ver más',
    rowLabel: (song, line, time) => `${song}, ${line}, ${time}`
  }
};

export function historyCopy(locale: AppLocale): HistoryCopy {
  return historyMessages[locale];
}

/** The words of the range test S10 (redesign §6 R3-4), the Settings row, the S4a chip and the History group. */
export interface RangeTestCopy {
  title: string;
  closeLabel: string;
  stage(stage: 1 | 2): string;
  instruction(stage: 1 | 2): string;
  hint(stage: 1 | 2): string;
  ladderLabel: string;
  nowLabel: string;
  /** The seconds a note was held, already formatted for the language. */
  held(seconds: string): string;
  comfortLabel: string;
  strainLabel: string;
  none: string;
  range(low: string, high: string): string;
  strain(note: string): string;
  recordNote: string;
  safetyNote: string;
  done: string;
  noNotes: string;
  inverted: string;
  saveFailed: string;
  requesting: string;
  paused: string;
  resume: string;
  savedTitle: string;
  comfortSummary(range: string): string;
  /** "This section is comfortable at −2 keys" and the button that applies it; `key` is the key as the app writes it. */
  recommendLine(semitones: number, key: string): string;
  practiceWith(semitones: number, key: string): string;
  close: string;
  /** The S4a chip that applies the recommended key, and the one that starts the test. */
  recommendChip(semitones: number): string;
  recommendChipLabel(key: string): string;
  findChip: string;
  /** The Settings row and the History group. */
  groupTitle: string;
  settingsSummary(range: string): string;
  find: string;
  again: string;
  /** The line of a measured range; `strainNote` is the highest note sung with effort, when there is one. */
  historyLine(date: string, range: string, strainNote: string | null): string;
  historyEmpty: string;
}

const signed = (semitones: number): string => `${semitones < 0 ? '−' : '+'}${Math.abs(semitones)}`;

const rangeTestMessages: Record<AppLocale, RangeTestCopy> = {
  ko: {
    title: '음역 찾기',
    closeLabel: '음역 찾기 닫기',
    stage: (stage) => (stage === 1 ? '1 / 2 낮은 쪽' : '2 / 2 높은 쪽'),
    instruction: (stage) => (stage === 1 ? '“아—” 하고 천천히 내려가 보세요' : '“아—” 하고 천천히 올라가 보세요'),
    hint: (stage) => (stage === 1 ? '편하게 나는 데까지만요. 억지로 내리지 않아도 돼요.' : '편하게 나는 데까지만요. 억지로 올리지 않아도 돼요.'),
    ladderLabel: '음 사다리',
    nowLabel: '지금 내는 음',
    held: (seconds) => `${seconds}초 유지`,
    comfortLabel: '편하게 낸 음',
    strainLabel: '힘주면 나는 음',
    none: '—',
    range: (low, high) => `${low} ~ ${high}`,
    strain: (note) => `~ ${note}`,
    recordNote: '0.5초 이상 흔들림 없이 낸 음만 기록해요.',
    safetyNote: '목이 조이거나 아프면 바로 멈추세요.',
    done: '여기까지가 편해요',
    noNotes: '아직 기록한 음이 없어요. 한 음을 1초쯤 길게 내 보세요',
    inverted: '높은 쪽을 다시 해 볼까요?',
    saveFailed: '저장하지 못했어요. 다시 눌러 주세요',
    requesting: '마이크를 연결하고 있어요',
    paused: '측정을 멈췄어요. 기록한 음은 그대로 있어요.',
    resume: '이어서 하기',
    savedTitle: '편한 음역을 저장했어요',
    comfortSummary: (range) => `편한 음역 ${range}`,
    recommendLine: (_semitones, key) => `이 구간은 ${key}가 편해요`,
    practiceWith: (_semitones, key) => `${key}로 연습하기`,
    close: '닫기',
    recommendChip: (semitones) => (semitones === 0 ? '권장 원키' : `권장 ${signed(semitones)}`),
    recommendChipLabel: (key) => `권장 키 ${key} 적용`,
    findChip: '음역 찾기',
    groupTitle: '음역',
    settingsSummary: (range) => `편한 음역 ${range}`,
    find: '음역 찾기',
    again: '다시 찾기',
    historyLine: (date, range, strainNote) => `${date} · ${range}${strainNote === null ? '' : ` · 힘주면 ~${strainNote}`}`,
    historyEmpty: '아직 음역을 찾지 않았어요'
  },
  en: {
    title: 'Your range',
    closeLabel: 'Close the range test',
    stage: (stage) => (stage === 1 ? '1 / 2 Low' : '2 / 2 High'),
    instruction: (stage) => (stage === 1 ? 'Slide slowly down on “ah—”' : 'Slide slowly up on “ah—”'),
    hint: (stage) => (stage === 1 ? 'Only as far as feels easy. No need to push lower.' : 'Only as far as feels easy. No need to push higher.'),
    ladderLabel: 'Note ladder',
    nowLabel: 'Note now',
    held: (seconds) => `held ${seconds} s`,
    comfortLabel: 'Comfortable notes',
    strainLabel: 'Notes with effort',
    none: '—',
    range: (low, high) => `${low} ~ ${high}`,
    strain: (note) => `~ ${note}`,
    recordNote: 'Only notes held steady for 0.5 s or more are recorded.',
    safetyNote: 'Stop right away if your throat feels tight or hurts.',
    done: 'Comfortable up to here',
    noNotes: 'No notes recorded yet. Hold one note for about 1 second.',
    inverted: 'Shall we redo the high side?',
    saveFailed: 'Could not save. Press again.',
    requesting: 'Connecting the microphone…',
    paused: 'Measuring stopped. Your recorded notes are kept.',
    resume: 'Resume',
    savedTitle: 'Comfortable range saved',
    comfortSummary: (range) => `Comfortable range ${range}`,
    recommendLine: (semitones, key) => (semitones === 0 ? 'This section is comfortable in the original key' : `This section is comfortable at ${key}`),
    practiceWith: (semitones, key) => (semitones === 0 ? 'Practise in the original key' : `Practise at ${key}`),
    close: 'Close',
    recommendChip: (semitones) => (semitones === 0 ? 'Suggested original' : `Suggested ${signed(semitones)}`),
    recommendChipLabel: (key) => `Apply the suggested key, ${key}`,
    findChip: 'Find range',
    groupTitle: 'Range',
    settingsSummary: (range) => `Comfortable range ${range}`,
    find: 'Find range',
    again: 'Find again',
    historyLine: (date, range, strainNote) => `${date} · ${range}${strainNote === null ? '' : ` · with effort ~${strainNote}`}`,
    historyEmpty: 'You have not found your range yet'
  },
  ja: {
    title: '音域を探す',
    closeLabel: '音域探しを閉じる',
    stage: (stage) => (stage === 1 ? '1 / 2 低い方' : '2 / 2 高い方'),
    instruction: (stage) => (stage === 1 ? '「あー」でゆっくり下げて' : '「あー」でゆっくり上げて'),
    hint: (stage) => (stage === 1 ? '楽に出る所までで大丈夫。無理に下げなくていいですよ。' : '楽に出る所までで大丈夫。無理に上げなくていいですよ。'),
    ladderLabel: '音のはしご',
    nowLabel: '今の音',
    held: (seconds) => `${seconds}秒キープ`,
    comfortLabel: '楽に出た音',
    strainLabel: '力むと出る音',
    none: '—',
    range: (low, high) => `${low} ~ ${high}`,
    strain: (note) => `~ ${note}`,
    recordNote: '0.5秒以上ぶれずに出した音だけ記録します。',
    safetyNote: '喉が締まる、または痛いときはすぐ止めてください。',
    done: 'ここまでが楽です',
    noNotes: 'まだ記録した音がありません。1つの音を1秒ほど長く出してみましょう',
    inverted: '高い方をもう一度やってみましょうか？',
    saveFailed: '保存できませんでした。もう一度押してください',
    requesting: 'マイクに接続しています',
    paused: '測定を止めました。記録した音はそのままです。',
    resume: '続ける',
    savedTitle: '楽な音域を保存しました',
    comfortSummary: (range) => `楽な音域 ${range}`,
    recommendLine: (_semitones, key) => `この区間は${key}が楽です`,
    practiceWith: (_semitones, key) => `${key}で練習する`,
    close: '閉じる',
    recommendChip: (semitones) => (semitones === 0 ? 'おすすめ 原キー' : `おすすめ ${signed(semitones)}`),
    recommendChipLabel: (key) => `おすすめのキー ${key} を適用`,
    findChip: '音域を探す',
    groupTitle: '音域',
    settingsSummary: (range) => `楽な音域 ${range}`,
    find: '音域を探す',
    again: 'もう一度探す',
    historyLine: (date, range, strainNote) => `${date} · ${range}${strainNote === null ? '' : ` · 力むと ~${strainNote}`}`,
    historyEmpty: 'まだ音域を探していません'
  },
  'zh-CN': {
    title: '寻找音域',
    closeLabel: '关闭音域测量',
    stage: (stage) => (stage === 1 ? '1 / 2 低音侧' : '2 / 2 高音侧'),
    instruction: (stage) => (stage === 1 ? '请用“啊—”慢慢往下唱' : '请用“啊—”慢慢往上唱'),
    hint: (stage) => (stage === 1 ? '唱到轻松的地方就好，不用勉强往下。' : '唱到轻松的地方就好，不用勉强往上。'),
    ladderLabel: '音阶梯',
    nowLabel: '当前音',
    held: (seconds) => `保持 ${seconds} 秒`,
    comfortLabel: '轻松唱出的音',
    strainLabel: '用力才能唱出的音',
    none: '—',
    range: (low, high) => `${low} ~ ${high}`,
    strain: (note) => `~ ${note}`,
    recordNote: '只记录稳定保持 0.5 秒以上的音。',
    safetyNote: '如果喉咙发紧或疼痛，请立即停止。',
    done: '到这里就舒服了',
    noNotes: '还没有记录到音。请把一个音唱长一些，约 1 秒',
    inverted: '要不要重新唱高音侧？',
    saveFailed: '未能保存，请再按一次',
    requesting: '正在连接麦克风',
    paused: '测量已暂停，已记录的音保持不变。',
    resume: '继续',
    savedTitle: '已保存舒适音域',
    comfortSummary: (range) => `舒适音域 ${range}`,
    recommendLine: (semitones, key) => (semitones === 0 ? '这一段用原调比较舒服' : `这一段用 ${key}比较舒服`),
    practiceWith: (semitones, key) => (semitones === 0 ? '用原调练习' : `用 ${key}练习`),
    close: '关闭',
    recommendChip: (semitones) => (semitones === 0 ? '推荐 原调' : `推荐 ${signed(semitones)}`),
    recommendChipLabel: (key) => `应用推荐调 ${key}`,
    findChip: '寻找音域',
    groupTitle: '音域',
    settingsSummary: (range) => `舒适音域 ${range}`,
    find: '寻找音域',
    again: '重新寻找',
    historyLine: (date, range, strainNote) => `${date} · ${range}${strainNote === null ? '' : ` · 用力时 ~${strainNote}`}`,
    historyEmpty: '还没有寻找过音域'
  },
  'zh-TW': {
    title: '尋找音域',
    closeLabel: '關閉音域測量',
    stage: (stage) => (stage === 1 ? '1 / 2 低音側' : '2 / 2 高音側'),
    instruction: (stage) => (stage === 1 ? '請用「啊—」慢慢往下唱' : '請用「啊—」慢慢往上唱'),
    hint: (stage) => (stage === 1 ? '唱到輕鬆的地方就好，不用勉強往下。' : '唱到輕鬆的地方就好，不用勉強往上。'),
    ladderLabel: '音階梯',
    nowLabel: '目前的音',
    held: (seconds) => `維持 ${seconds} 秒`,
    comfortLabel: '輕鬆唱出的音',
    strainLabel: '用力才唱得出的音',
    none: '—',
    range: (low, high) => `${low} ~ ${high}`,
    strain: (note) => `~ ${note}`,
    recordNote: '只記錄穩定維持 0.5 秒以上的音。',
    safetyNote: '如果喉嚨緊繃或疼痛，請立刻停止。',
    done: '到這裡就舒服了',
    noNotes: '還沒有記錄到音。請把一個音唱長一點，約 1 秒',
    inverted: '要不要重新唱高音側？',
    saveFailed: '未能儲存，請再按一次',
    requesting: '正在連接麥克風',
    paused: '測量已暫停，已記錄的音保持不變。',
    resume: '繼續',
    savedTitle: '已儲存舒適音域',
    comfortSummary: (range) => `舒適音域 ${range}`,
    recommendLine: (semitones, key) => (semitones === 0 ? '這一段用原調比較舒服' : `這一段用 ${key}比較舒服`),
    practiceWith: (semitones, key) => (semitones === 0 ? '用原調練習' : `用 ${key}練習`),
    close: '關閉',
    recommendChip: (semitones) => (semitones === 0 ? '建議 原調' : `建議 ${signed(semitones)}`),
    recommendChipLabel: (key) => `套用建議調 ${key}`,
    findChip: '尋找音域',
    groupTitle: '音域',
    settingsSummary: (range) => `舒適音域 ${range}`,
    find: '尋找音域',
    again: '重新尋找',
    historyLine: (date, range, strainNote) => `${date} · ${range}${strainNote === null ? '' : ` · 用力時 ~${strainNote}`}`,
    historyEmpty: '還沒有尋找過音域'
  },
  es: {
    title: 'Tu rango',
    closeLabel: 'Cerrar la medición del rango',
    stage: (stage) => (stage === 1 ? '1 / 2 Graves' : '2 / 2 Agudos'),
    instruction: (stage) => (stage === 1 ? 'Baja despacio con “aaah”' : 'Sube despacio con “aaah”'),
    hint: (stage) => (stage === 1 ? 'Solo hasta donde te sea cómodo. No hace falta forzar hacia abajo.' : 'Solo hasta donde te sea cómodo. No hace falta forzar hacia arriba.'),
    ladderLabel: 'Escalera de notas',
    nowLabel: 'Nota actual',
    held: (seconds) => `${seconds} s sostenida`,
    comfortLabel: 'Notas cómodas',
    strainLabel: 'Notas con esfuerzo',
    none: '—',
    range: (low, high) => `${low} ~ ${high}`,
    strain: (note) => `~ ${note}`,
    recordNote: 'Solo se registran notas firmes de 0,5 s o más.',
    safetyNote: 'Si notas la garganta tensa o te duele, para enseguida.',
    done: 'Hasta aquí es cómodo',
    noNotes: 'Aún no hay notas. Sostén una nota durante 1 segundo.',
    inverted: '¿Repetimos la parte aguda?',
    saveFailed: 'No se pudo guardar. Vuelve a pulsar.',
    requesting: 'Conectando el micrófono…',
    paused: 'Medición detenida. Las notas registradas se conservan.',
    resume: 'Continuar',
    savedTitle: 'Rango cómodo guardado',
    comfortSummary: (range) => `Rango cómodo ${range}`,
    recommendLine: (semitones, key) => (semitones === 0 ? 'Este tramo es cómodo con el tono original' : `Este tramo es cómodo con ${key}`),
    practiceWith: (semitones, key) => (semitones === 0 ? 'Practicar con el tono original' : `Practicar con ${key}`),
    close: 'Cerrar',
    recommendChip: (semitones) => (semitones === 0 ? 'Sugerido: original' : `Sugerido ${signed(semitones)}`),
    recommendChipLabel: (key) => `Aplicar el tono sugerido, ${key}`,
    findChip: 'Encontrar rango',
    groupTitle: 'Rango',
    settingsSummary: (range) => `Rango cómodo ${range}`,
    find: 'Encontrar rango',
    again: 'Volver a buscar',
    historyLine: (date, range, strainNote) => `${date} · ${range}${strainNote === null ? '' : ` · con esfuerzo ~${strainNote}`}`,
    historyEmpty: 'Aún no has buscado tu rango'
  }
};

export function rangeTestCopy(locale: AppLocale): RangeTestCopy {
  return rangeTestMessages[locale];
}

/** The copy of the warm-up program S9 (redesign §6 R4). Step ids are those of the program. */
/** The states of the warm-up verdict chip that have a word (redesign §6 R4, owner feedback 6). */
export type WarmupVerdictWord = 'on' | 'high' | 'low' | 'octave-above' | 'octave-below';

export interface WarmupProgramCopy {
  title: string;
  /** "남은 시간 6:10"; `time` is already formatted. */
  remaining(time: string): string;
  /** `name` is the label in the progress bar, `title` the heading, `hint` the one-sentence instruction. */
  steps: Record<'breathing' | 'lip-trill' | 'humming' | 'siren' | 'five-tone' | 'cooldown', { name: string; title: string; hint: string }>;
  breathIn: string;
  breathOut: string;
  breathCount(cycle: number, cycles: number): string;
  callLabel: string;
  responseLabel: string;
  targetLabel: string;
  /** The count of the key on the step's title line (owner feedback 4), "키 4/9". */
  keyCount(index: number, total: number): string;
  /** The short verdict of the warm-up chip (owner feedback 6): a sign, then one or two words. */
  verdict: Record<WarmupVerdictWord, string>;
  stopHint: string;
  skip: string;
  stopHere: string;
  pause: string;
  resume: string;
  pausedLine: string;
  skippedStep: string;
  earphones: string;
  /** The line under the title of the microphone gate of the program (its own, shorter than the shared gate copy). */
  micDeniedLine: string;
  micFailedLine: string;
  rangeLine(range: string): string;
  rangeNone: string;
  findRange: string;
  startButton: string;
  stepsHeading: string;
  loading: string;
  audioFailed: string;
  audioRetry: string;
  quitQuestion: string;
  quitYes: string;
  quitNo: string;
  finishedTitle: string;
  highestLine(note: string): string;
  capChange(from: string, to: string): string;
  homeButton: string;
  practiceButton: string;
  saveFailed: string;
  closeLabel: string;
  ladderLabel: string;
}

const warmupProgramMessages: Record<AppLocale, WarmupProgramCopy> = {
  ko: {
    title: '목 풀기 · 취미반 8분',
    remaining: (time) => `남은 시간 ${time}`,
    steps: {
      'breathing': { name: '호흡', title: '호흡', hint: '4초 들이쉬고, 8초 ‘스—’ 하고 내쉬어요' },
      'lip-trill': { name: '립트릴', title: '립트릴 내려오기', hint: '입술을 “부르르” 떨면서 솔-파-미-레-도. 소리는 작게.' },
      'humming': { name: '허밍', title: '허밍', hint: '입을 다물고 “음—”으로.' },
      'siren': { name: '사이렌', title: '사이렌', hint: '“우—”로 미끄러지듯 올라갔다 내려와요.' },
      'five-tone': { name: '5음', title: '5음', hint: '“아”로 또박또박.' },
      'cooldown': { name: '마무리', title: '마무리', hint: '편하게 내려오며 마무리해요.' }
    },
    breathIn: '들이쉬기',
    breathOut: '내쉬기',
    breathCount: (cycle, cycles) => `${cycle} / ${cycles}회`,
    callLabel: '들려주는 중',
    responseLabel: '따라 불러요',
    targetLabel: '목표',
    keyCount: (index, total) => `키 ${index}/${total}`,
    verdict: { on: '✓ 맞아요', high: '↑ 높아요', low: '↓ 낮아요', 'octave-above': '↑ 한 옥타브 위', 'octave-below': '↓ 한 옥타브 아래' },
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
    rangeLine: (range) => `내 음역 ${range}`,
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
    highestLine: (note) => `가장 높이 부른 음 ${note}`,
    capChange: (from, to) => `내 상한 ${from} → ${to}`,
    homeButton: '홈으로',
    practiceButton: '연습하러 가기',
    saveFailed: '기록을 저장하지 못했어요',
    closeLabel: '목 풀기 닫기',
    ladderLabel: '패턴 사다리'
  },
  en: {
    title: 'Warm-up · Hobby 8 min',
    remaining: (time) => `${time} left`,
    steps: {
      'breathing': { name: 'Breath', title: 'Breathing', hint: 'Breathe in for 4 s, out for 8 s on a long “sss”' },
      'lip-trill': { name: 'Trill', title: 'Lip trill, coming down', hint: 'Buzz your lips on sol-fa-mi-re-do. Keep it quiet.' },
      'humming': { name: 'Hum', title: 'Humming', hint: 'Mouth closed, on “mm”.' },
      'siren': { name: 'Siren', title: 'Siren', hint: 'Slide up and back down on “oo”.' },
      'five-tone': { name: 'Five', title: 'Five notes', hint: 'On “ah”, one clear note at a time.' },
      'cooldown': { name: 'Finish', title: 'Cool-down', hint: 'Come down gently to finish.' }
    },
    breathIn: 'Breathe in',
    breathOut: 'Breathe out',
    breathCount: (cycle, cycles) => `${cycle} / ${cycles}`,
    callLabel: 'Listen',
    responseLabel: 'Sing along',
    targetLabel: 'Target',
    keyCount: (index, total) => `Key ${index}/${total}`,
    verdict: { on: '✓ On pitch', high: '↑ High', low: '↓ Low', 'octave-above': '↑ Octave high', 'octave-below': '↓ Octave low' },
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
    rangeLine: (range) => `Your range ${range}`,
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
    highestLine: (note) => `Highest note you sang: ${note}`,
    capChange: (from, to) => `Your limit ${from} → ${to}`,
    homeButton: 'Home',
    practiceButton: 'Go practise',
    saveFailed: 'The record could not be saved.',
    closeLabel: 'Close the warm-up',
    ladderLabel: 'Pattern'
  },
  ja: {
    title: 'ウォームアップ · 趣味8分',
    remaining: (time) => `残り ${time}`,
    steps: {
      'breathing': { name: '呼吸', title: '呼吸', hint: '4秒吸って、8秒「スー」と吐きます' },
      'lip-trill': { name: 'リップ', title: 'リップトリル（下降）', hint: '唇を「ブルル」でソ-ファ-ミ-レ-ド。小さな声で。' },
      'humming': { name: 'ハミング', title: 'ハミング', hint: '口を閉じて「んー」で。' },
      'siren': { name: 'サイレン', title: 'サイレン', hint: '「うー」で滑らかに上がって下ります。' },
      'five-tone': { name: '5音', title: '5音', hint: '「あ」ではっきりと。' },
      'cooldown': { name: '仕上げ', title: '仕上げ', hint: '楽に下りながら終えます。' }
    },
    breathIn: '吸う',
    breathOut: '吐く',
    breathCount: (cycle, cycles) => `${cycle} / ${cycles}回`,
    callLabel: '聞く',
    responseLabel: '続けて歌う',
    targetLabel: '目標',
    keyCount: (index, total) => `キー ${index}/${total}`,
    verdict: { on: '✓ 合っています', high: '↑ 高め', low: '↓ 低め', 'octave-above': '↑ 1オクターブ上', 'octave-below': '↓ 1オクターブ下' },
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
    rangeLine: (range) => `私の音域 ${range}`,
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
    highestLine: (note) => `一番高く歌った音 ${note}`,
    capChange: (from, to) => `上限 ${from} → ${to}`,
    homeButton: 'ホームへ',
    practiceButton: '練習へ',
    saveFailed: '記録を保存できませんでした',
    closeLabel: 'ウォームアップを閉じる',
    ladderLabel: 'パターン'
  },
  'zh-CN': {
    title: '暖嗓 · 业余班 8 分钟',
    remaining: (time) => `剩余 ${time}`,
    steps: {
      'breathing': { name: '呼吸', title: '呼吸', hint: '吸气 4 秒，呼气 8 秒并发“嘶——”' },
      'lip-trill': { name: '唇颤', title: '唇颤音（下行）', hint: '双唇“嘟嘟”振动，唱 5-4-3-2-1。声音要小。' },
      'humming': { name: '哼鸣', title: '哼鸣', hint: '闭上嘴，用“嗯—”唱。' },
      'siren': { name: '警笛', title: '警笛音', hint: '用“呜—”滑上去再滑下来。' },
      'five-tone': { name: '五音', title: '五音', hint: '用“啊”一个音一个音唱清楚。' },
      'cooldown': { name: '收尾', title: '收尾', hint: '轻松地下行来收尾。' }
    },
    breathIn: '吸气',
    breathOut: '呼气',
    breathCount: (cycle, cycles) => `第 ${cycle} / ${cycles} 次`,
    callLabel: '先听',
    responseLabel: '跟着唱',
    targetLabel: '目标',
    keyCount: (index, total) => `第 ${index}/${total} 个调`,
    verdict: { on: '✓ 准确', high: '↑ 偏高', low: '↓ 偏低', 'octave-above': '↑ 高八度', 'octave-below': '↓ 低八度' },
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
    rangeLine: (range) => `我的音域 ${range}`,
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
    highestLine: (note) => `唱到的最高音 ${note}`,
    capChange: (from, to) => `我的上限 ${from} → ${to}`,
    homeButton: '回首页',
    practiceButton: '去练习',
    saveFailed: '无法保存记录',
    closeLabel: '关闭暖嗓',
    ladderLabel: '音型'
  },
  'zh-TW': {
    title: '暖嗓 · 興趣班 8 分鐘',
    remaining: (time) => `剩餘 ${time}`,
    steps: {
      'breathing': { name: '呼吸', title: '呼吸', hint: '吸氣 4 秒，吐氣 8 秒並發出「嘶——」' },
      'lip-trill': { name: '唇顫', title: '唇顫音（下行）', hint: '雙唇「嘟嘟」振動，唱 5-4-3-2-1。聲音要小。' },
      'humming': { name: '哼鳴', title: '哼鳴', hint: '閉上嘴，用「嗯—」唱。' },
      'siren': { name: '警笛', title: '警笛音', hint: '用「嗚—」滑上去再滑下來。' },
      'five-tone': { name: '五音', title: '五音', hint: '用「啊」一個音一個音唱清楚。' },
      'cooldown': { name: '收尾', title: '收尾', hint: '輕鬆地下行來收尾。' }
    },
    breathIn: '吸氣',
    breathOut: '吐氣',
    breathCount: (cycle, cycles) => `第 ${cycle} / ${cycles} 次`,
    callLabel: '先聽',
    responseLabel: '跟著唱',
    targetLabel: '目標',
    keyCount: (index, total) => `第 ${index}/${total} 個調`,
    verdict: { on: '✓ 準確', high: '↑ 偏高', low: '↓ 偏低', 'octave-above': '↑ 高八度', 'octave-below': '↓ 低八度' },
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
    rangeLine: (range) => `我的音域 ${range}`,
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
    highestLine: (note) => `唱到的最高音 ${note}`,
    capChange: (from, to) => `我的上限 ${from} → ${to}`,
    homeButton: '回首頁',
    practiceButton: '去練習',
    saveFailed: '無法儲存紀錄',
    closeLabel: '關閉暖嗓',
    ladderLabel: '音型'
  },
  es: {
    title: 'Calentamiento · Hobby 8 min',
    remaining: (time) => `Quedan ${time}`,
    steps: {
      'breathing': { name: 'Respiro', title: 'Respiración', hint: 'Inspira 4 s y espira 8 s con una “sss” larga' },
      'lip-trill': { name: 'Trino', title: 'Trino de labios', hint: 'Vibra los labios en sol-fa-mi-re-do. Con voz suave.' },
      'humming': { name: 'Tarareo', title: 'Tarareo', hint: 'Boca cerrada, con “mm”.' },
      'siren': { name: 'Sirena', title: 'Sirena', hint: 'Desliza hacia arriba y abajo con “uu”.' },
      'five-tone': { name: 'Cinco', title: 'Cinco notas', hint: 'Con “ah”, una nota clara cada vez.' },
      'cooldown': { name: 'Final', title: 'Final', hint: 'Baja con calma para terminar.' }
    },
    breathIn: 'Inspira',
    breathOut: 'Espira',
    breathCount: (cycle, cycles) => `${cycle} de ${cycles}`,
    callLabel: 'Escucha',
    responseLabel: 'Canta',
    targetLabel: 'Objetivo',
    keyCount: (index, total) => `Tono ${index}/${total}`,
    verdict: { on: '✓ Afinado', high: '↑ Alto', low: '↓ Bajo', 'octave-above': '↑ Octava arriba', 'octave-below': '↓ Octava abajo' },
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
    rangeLine: (range) => `Tu rango ${range}`,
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
    highestLine: (note) => `Nota más alta cantada: ${note}`,
    capChange: (from, to) => `Tu límite ${from} → ${to}`,
    homeButton: 'Inicio',
    practiceButton: 'A practicar',
    saveFailed: 'No se pudo guardar el registro.',
    closeLabel: 'Cerrar el calentamiento',
    ladderLabel: 'Patrón'
  }
};

export function warmupProgramCopy(locale: AppLocale): WarmupProgramCopy {
  return warmupProgramMessages[locale];
}

/** The copy of a take used as the guide reference of a YouTube section (redesign §6 R3-5). */
export interface GuideCopy {
  /** The button in the take result, and the line that replaces it when no note was held long enough. */
  useAsGuide: string;
  /** The same button in the comparison, where it applies to the current take only. */
  useCurrentAsGuide: string;
  noNotes: string;
  /** The question asked before a guide replaces notes already in the section, and its two buttons. */
  replaceQuestion: string;
  replaceYes: string;
  replaceNo: string;
  saved: string;
  saveFailed: string;
  /** The S4a row that tells the section's guide is a take, its button, and the question before it is released. */
  releaseRow: string;
  releaseButton: string;
  releaseQuestion: string;
  releaseYes: string;
  releaseNo: string;
  /** The S4a chip of a YouTube song that suggests a key and opens the file picker. */
  keyChip(semitones: number): string;
}

const guideMessages: Record<AppLocale, GuideCopy> = {
  ko: {
    useAsGuide: '이 테이크를 기준으로',
    useCurrentAsGuide: '이번 테이크를 기준으로',
    noNotes: '기준으로 쓸 만큼 길게 머문 음이 없었어요',
    replaceQuestion: '이 구간의 기준을 이 테이크로 바꿀까요?',
    replaceYes: '바꾸기',
    replaceNo: '취소',
    saved: '이 구간의 기준으로 저장했어요',
    saveFailed: '기준을 저장하지 못했어요',
    releaseRow: '기준: 내 테이크',
    releaseButton: '해제',
    releaseQuestion: '이 구간의 내 테이크 기준을 해제할까요?',
    releaseYes: '해제',
    releaseNo: '취소',
    keyChip: (semitones) => `권장 키 ${signed(semitones)} → 내 파일로 연습`
  },
  en: {
    useAsGuide: 'Use this take as the guide',
    useCurrentAsGuide: 'Use the current take as guide',
    noNotes: 'No note was held long enough to use as a guide',
    replaceQuestion: 'Replace the guide here with this take?',
    replaceYes: 'Replace',
    replaceNo: 'Cancel',
    saved: 'Saved as this section’s guide',
    saveFailed: 'Could not save the guide',
    releaseRow: 'Guide: my take',
    releaseButton: 'Release',
    releaseQuestion: 'Release your take as this section’s guide?',
    releaseYes: 'Release',
    releaseNo: 'Cancel',
    keyChip: (semitones) => `Suggested ${signed(semitones)} → use my file`
  },
  ja: {
    useAsGuide: 'このテイクを基準にする',
    useCurrentAsGuide: '今回のテイクを基準にする',
    noNotes: '基準にできるほど長く保った音がありませんでした',
    replaceQuestion: 'この区間の基準をこのテイクにしますか？',
    replaceYes: '置換する',
    replaceNo: 'やめる',
    saved: 'この区間の基準として保存しました',
    saveFailed: '基準を保存できませんでした',
    releaseRow: '基準：自分のテイク',
    releaseButton: '解除',
    releaseQuestion: 'この区間のテイクの基準を解除しますか？',
    releaseYes: '解除する',
    releaseNo: 'やめる',
    keyChip: (semitones) => `おすすめ ${signed(semitones)} → ファイルで練習`
  },
  'zh-CN': {
    useAsGuide: '以此录音为基准',
    useCurrentAsGuide: '以这次录音为基准',
    noNotes: '没有停留得足够久、可作基准的音',
    replaceQuestion: '把这一段的基准换成这条录音吗？',
    replaceYes: '替换',
    replaceNo: '取消',
    saved: '已保存为这一段的基准',
    saveFailed: '无法保存基准',
    releaseRow: '基准：我的录音',
    releaseButton: '解除',
    releaseQuestion: '解除这一段以我的录音为基准吗？',
    releaseYes: '解除',
    releaseNo: '取消',
    keyChip: (semitones) => `推荐调 ${signed(semitones)} → 用我的文件练习`
  },
  'zh-TW': {
    useAsGuide: '以此錄音為基準',
    useCurrentAsGuide: '以這次錄音為基準',
    noNotes: '沒有停留得足夠久、可作基準的音',
    replaceQuestion: '把這一段的基準換成這則錄音嗎？',
    replaceYes: '取代',
    replaceNo: '取消',
    saved: '已儲存為這一段的基準',
    saveFailed: '無法儲存基準',
    releaseRow: '基準：我的錄音',
    releaseButton: '解除',
    releaseQuestion: '解除這一段以我的錄音為基準嗎？',
    releaseYes: '解除',
    releaseNo: '取消',
    keyChip: (semitones) => `建議調 ${signed(semitones)} → 用我的檔案練習`
  },
  es: {
    useAsGuide: 'Usar esta toma como guía',
    useCurrentAsGuide: 'Usar la toma actual como guía',
    noNotes: 'Ninguna nota se mantuvo lo bastante para usarla de guía',
    replaceQuestion: '¿Cambiar la guía del tramo por esta toma?',
    replaceYes: 'Cambiar',
    replaceNo: 'Cancelar',
    saved: 'Guardada como guía de este tramo',
    saveFailed: 'No se pudo guardar la guía',
    releaseRow: 'Guía: mi toma',
    releaseButton: 'Quitar',
    releaseQuestion: '¿Quitar mi toma como guía del tramo?',
    releaseYes: 'Quitar',
    releaseNo: 'Cancelar',
    keyChip: (semitones) => `Sugerido ${signed(semitones)} → usar mi archivo`
  }
};

export function guideCopy(locale: AppLocale): GuideCopy {
  return guideMessages[locale];
}

export interface SettingsDataCopy {
  recordingsTitle: string;
  recordingsDescription: string;
  recordingsEmpty: string;
  recordingsLoadFailed: string;
  /** The name of a take sung without a song (free sing). */
  recordingFreeSingName: string;
  /** The name of a take whose song was deleted. */
  recordingNameFallback: string;
  recordingVideoLabel: string;
  recordingAudioLabel: string;
  recordingOpenAction: string;
  recordingOpening: string;
  recordingDeleteAction: string;
  recordingDeleteDialogTitle: string;
  recordingDeleteDialogBody: string;
  /** The delete window of one recording that has video. */
  recordingVideoDeleteDialogTitle: string;
  recordingVideoDeleteDialogBody: string;
  recordingDeleteFailed: string;
  /** The failed delete of one recording that has video. */
  recordingVideoDeleteFailed: string;
  deleteAllTitle: string;
  deleteAllDescription: string;
  deleteAllAction: string;
  deleteAllDialogTitle: string;
  deleteAllDialogBody: string;
  deleteAllFailed: string;
  deleteAllBlocked: string;
  cancelAction: string;
  confirmDeleteAction: string;
  noticesLinkLabel: string;
  /** The notices sheet's title, one line at 320 px (redesign §4 S11 정보). */
  noticesSheetTitle: string;
  /** The notices sheet while the notices file is read. */
  noticesLoading: string;
  /** The notices sheet when the notices file could not be read. */
  noticesLoadFailed: string;
  noticesRetryAction: string;
  privacyPolicyLinkLabel: string;
  contactTitle: string;
  contactDescription: string;
  contactAction: string;
}

const settingsDataMessages: Record<AppLocale, SettingsDataCopy> = {
  ko: {
    recordingsTitle: '저장된 녹음·녹화',
    recordingsDescription: '확정한 녹음·녹화는 이 기기에만 저장됩니다. 필요 없는 녹음·녹화는 여기에서 삭제하세요.',
    recordingsEmpty: '저장된 녹음·녹화가 없습니다.',
    recordingsLoadFailed: '저장된 녹음·녹화 목록을 불러오지 못했습니다.',
    recordingFreeSingName: '그냥 불러 보기',
    recordingNameFallback: '삭제된 곡',
    recordingVideoLabel: '영상 녹화',
    recordingAudioLabel: '오디오 녹음',
    recordingOpenAction: '열기',
    recordingOpening: '여는 중…',
    recordingDeleteAction: '삭제',
    recordingDeleteDialogTitle: '이 녹음을 삭제할까요?',
    recordingDeleteDialogBody: '이 녹음과 피치 기록은 이 기기에서 삭제되며 되돌릴 수 없습니다.',
    recordingVideoDeleteDialogTitle: '이 녹화를 삭제할까요?',
    recordingVideoDeleteDialogBody: '이 녹화와 피치 기록은 이 기기에서 삭제되며 되돌릴 수 없습니다.',
    recordingDeleteFailed: '녹음을 삭제하지 못했습니다. 다시 시도하세요.',
    recordingVideoDeleteFailed: '녹화를 삭제하지 못했습니다. 다시 시도하세요.',
    deleteAllTitle: '모든 로컬 데이터 삭제',
    deleteAllDescription: '저장한 템플릿, 원곡 파일, 녹음·녹화, 설정을 이 기기에서 모두 지웁니다.',
    deleteAllAction: '모든 로컬 데이터 삭제',
    deleteAllDialogTitle: '모든 로컬 데이터를 삭제할까요?',
    deleteAllDialogBody: '저장한 템플릿, 원곡 파일, 녹음·녹화, 설정이 모두 삭제되며 되돌릴 수 없습니다. 삭제 후 앱이 초기 상태로 다시 시작됩니다.',
    deleteAllFailed: '로컬 데이터를 삭제하지 못했습니다. 다시 시도하세요.',
    deleteAllBlocked: '다른 탭에서 이 앱을 닫은 뒤 다시 시도해 주세요.',
    cancelAction: '취소',
    confirmDeleteAction: '삭제',
    noticesLinkLabel: '오픈소스 라이선스 고지',
    noticesSheetTitle: '오픈소스 라이선스',
    noticesLoading: '불러오는 중…',
    noticesLoadFailed: '고지를 불러오지 못했어요. 다시 시도해 주세요.',
    noticesRetryAction: '다시 시도',
    privacyPolicyLinkLabel: '개인정보처리방침',
    contactTitle: '문의 / 버그 신고',
    contactDescription: '문제나 제안이 있으면 이메일로 보내주세요. 녹음·녹화나 파일은 자동으로 첨부되지 않습니다.',
    contactAction: '이메일 보내기'
  },
  en: {
    recordingsTitle: 'Saved recordings',
    recordingsDescription: 'Confirmed recordings are stored only on this device. Delete the ones you no longer need here.',
    recordingsEmpty: 'There are no saved recordings.',
    recordingsLoadFailed: 'Could not load the saved recording list.',
    recordingFreeSingName: 'Just sing',
    recordingNameFallback: 'Deleted song',
    recordingVideoLabel: 'Video recording',
    recordingAudioLabel: 'Audio recording',
    recordingOpenAction: 'Open',
    recordingOpening: 'Opening…',
    recordingDeleteAction: 'Delete',
    recordingDeleteDialogTitle: 'Delete this recording?',
    recordingDeleteDialogBody: 'This recording and its pitch history will be deleted from this device and cannot be restored.',
    recordingVideoDeleteDialogTitle: 'Delete this recording?',
    recordingVideoDeleteDialogBody: 'This recording and its pitch history will be deleted from this device and cannot be restored.',
    recordingDeleteFailed: 'Could not delete the recording. Try again.',
    recordingVideoDeleteFailed: 'Could not delete the recording. Try again.',
    deleteAllTitle: 'Delete all local data',
    deleteAllDescription: 'Removes every saved template, source file, recording, and setting from this device.',
    deleteAllAction: 'Delete all local data',
    deleteAllDialogTitle: 'Delete all local data?',
    deleteAllDialogBody: 'Every saved template, source file, recording, and setting will be deleted and cannot be restored. The app restarts in its initial state afterwards.',
    deleteAllFailed: 'Could not delete the local data. Try again.',
    deleteAllBlocked: 'Close this app in your other tabs, then try deleting again.',
    cancelAction: 'Cancel',
    confirmDeleteAction: 'Delete',
    noticesLinkLabel: 'Open-source license notices',
    noticesSheetTitle: 'Licenses',
    noticesLoading: 'Loading…',
    noticesLoadFailed: 'The notices could not be loaded. Try again.',
    noticesRetryAction: 'Try again',
    privacyPolicyLinkLabel: 'Privacy policy',
    contactTitle: 'Contact / bug reports',
    contactDescription: 'Send problems or suggestions by email. Recordings and files are never attached automatically.',
    contactAction: 'Send email'
  },
  ja: {
    recordingsTitle: '保存した録音・録画',
    recordingsDescription: '確定した録音・録画はこのデバイスにのみ保存されます。不要な録音・録画はここで削除してください。',
    recordingsEmpty: '保存した録音・録画はありません。',
    recordingsLoadFailed: '保存した録音・録画の一覧を読み込めませんでした。',
    recordingFreeSingName: '自由に歌う',
    recordingNameFallback: '削除した曲',
    recordingVideoLabel: '動画録画',
    recordingAudioLabel: '音声録音',
    recordingOpenAction: '開く',
    recordingOpening: '開いています…',
    recordingDeleteAction: '削除',
    recordingDeleteDialogTitle: 'この録音を削除しますか？',
    recordingDeleteDialogBody: 'この録音とピッチ記録はこのデバイスから削除され、元に戻せません。',
    recordingVideoDeleteDialogTitle: 'この録画を削除しますか？',
    recordingVideoDeleteDialogBody: 'この録画とピッチ記録はこのデバイスから削除され、元に戻せません。',
    recordingDeleteFailed: '録音を削除できませんでした。もう一度お試しください。',
    recordingVideoDeleteFailed: '録画を削除できませんでした。もう一度お試しください。',
    deleteAllTitle: 'すべてのローカルデータを削除',
    deleteAllDescription: '保存したテンプレート、原曲ファイル、録音・録画、設定をこのデバイスからすべて消去します。',
    deleteAllAction: 'すべてのローカルデータを削除',
    deleteAllDialogTitle: 'すべてのローカルデータを削除しますか？',
    deleteAllDialogBody: '保存したテンプレート、原曲ファイル、録音・録画、設定がすべて削除され、元に戻せません。削除後、アプリは初期状態で再起動します。',
    deleteAllFailed: 'ローカルデータを削除できませんでした。もう一度お試しください。',
    deleteAllBlocked: '他のタブでこのアプリを閉じてから、もう一度お試しください。',
    cancelAction: 'キャンセル',
    confirmDeleteAction: '削除',
    noticesLinkLabel: 'オープンソースライセンス表記',
    noticesSheetTitle: 'ライセンス',
    noticesLoading: '読み込み中…',
    noticesLoadFailed: '表記を読み込めませんでした。もう一度お試しください。',
    noticesRetryAction: '再試行',
    privacyPolicyLinkLabel: 'プライバシーポリシー',
    contactTitle: 'お問い合わせ / バグ報告',
    contactDescription: '問題や提案はメールでお送りください。録音・録画やファイルが自動で添付されることはありません。',
    contactAction: 'メールを送る'
  },
  'zh-CN': {
    recordingsTitle: '已保存的录音/录像',
    recordingsDescription: '确认保存的录音/录像仅存储在此设备中。可以在这里删除不需要的录音/录像。',
    recordingsEmpty: '没有已保存的录音/录像。',
    recordingsLoadFailed: '无法加载已保存的录音/录像列表。',
    recordingFreeSingName: '自由演唱',
    recordingNameFallback: '已删除的歌曲',
    recordingVideoLabel: '视频录像',
    recordingAudioLabel: '音频录音',
    recordingOpenAction: '打开',
    recordingOpening: '正在打开…',
    recordingDeleteAction: '删除',
    recordingDeleteDialogTitle: '要删除此录音吗？',
    recordingDeleteDialogBody: '此录音及其音高记录将从此设备中删除，且无法恢复。',
    recordingVideoDeleteDialogTitle: '要删除此录像吗？',
    recordingVideoDeleteDialogBody: '此录像及其音高记录将从此设备中删除，且无法恢复。',
    recordingDeleteFailed: '无法删除录音，请重试。',
    recordingVideoDeleteFailed: '无法删除录像，请重试。',
    deleteAllTitle: '删除所有本地数据',
    deleteAllDescription: '将从此设备中清除所有已保存的模板、原曲文件、录音/录像和设置。',
    deleteAllAction: '删除所有本地数据',
    deleteAllDialogTitle: '要删除所有本地数据吗？',
    deleteAllDialogBody: '所有已保存的模板、原曲文件、录音/录像和设置都将被删除，且无法恢复。删除后应用将以初始状态重新启动。',
    deleteAllFailed: '无法删除本地数据，请重试。',
    deleteAllBlocked: '请先在其他标签页关闭此应用，然后重试。',
    cancelAction: '取消',
    confirmDeleteAction: '删除',
    noticesLinkLabel: '开源许可证声明',
    noticesSheetTitle: '开源许可证',
    noticesLoading: '正在加载…',
    noticesLoadFailed: '无法加载声明，请重试。',
    noticesRetryAction: '重试',
    privacyPolicyLinkLabel: '隐私政策',
    contactTitle: '联系 / 错误报告',
    contactDescription: '如有问题或建议，请通过电子邮件发送。录音/录像和文件不会被自动附加。',
    contactAction: '发送邮件'
  },
  'zh-TW': {
    recordingsTitle: '已儲存的錄音/錄影',
    recordingsDescription: '確認儲存的錄音/錄影僅保存在此裝置中。可以在這裡刪除不需要的錄音/錄影。',
    recordingsEmpty: '沒有已儲存的錄音/錄影。',
    recordingsLoadFailed: '無法載入已儲存的錄音/錄影清單。',
    recordingFreeSingName: '自由演唱',
    recordingNameFallback: '已刪除的歌曲',
    recordingVideoLabel: '影片錄影',
    recordingAudioLabel: '音訊錄音',
    recordingOpenAction: '開啟',
    recordingOpening: '正在開啟…',
    recordingDeleteAction: '刪除',
    recordingDeleteDialogTitle: '要刪除此錄音嗎？',
    recordingDeleteDialogBody: '此錄音及其音高記錄將從此裝置中刪除，且無法復原。',
    recordingVideoDeleteDialogTitle: '要刪除此錄影嗎？',
    recordingVideoDeleteDialogBody: '此錄影及其音高記錄將從此裝置中刪除，且無法復原。',
    recordingDeleteFailed: '無法刪除錄音，請再試一次。',
    recordingVideoDeleteFailed: '無法刪除錄影，請再試一次。',
    deleteAllTitle: '刪除所有本機資料',
    deleteAllDescription: '將從此裝置中清除所有已儲存的範本、原曲檔案、錄音/錄影與設定。',
    deleteAllAction: '刪除所有本機資料',
    deleteAllDialogTitle: '要刪除所有本機資料嗎？',
    deleteAllDialogBody: '所有已儲存的範本、原曲檔案、錄音/錄影與設定都將被刪除，且無法復原。刪除後 App 將以初始狀態重新啟動。',
    deleteAllFailed: '無法刪除本機資料，請再試一次。',
    deleteAllBlocked: '請先在其他分頁關閉此 App，然後再試一次。',
    cancelAction: '取消',
    confirmDeleteAction: '刪除',
    noticesLinkLabel: '開源授權聲明',
    noticesSheetTitle: '開源授權',
    noticesLoading: '載入中…',
    noticesLoadFailed: '無法載入聲明，請再試一次。',
    noticesRetryAction: '再試一次',
    privacyPolicyLinkLabel: '隱私權政策',
    contactTitle: '聯絡 / 錯誤回報',
    contactDescription: '如有問題或建議，請透過電子郵件寄送。錄音/錄影和檔案不會被自動附加。',
    contactAction: '寄送郵件'
  },
  es: {
    recordingsTitle: 'Grabaciones guardadas',
    recordingsDescription: 'Las grabaciones confirmadas se guardan solo en este dispositivo. Elimina aquí las que ya no necesites.',
    recordingsEmpty: 'No hay grabaciones guardadas.',
    recordingsLoadFailed: 'No se pudo cargar la lista de grabaciones guardadas.',
    recordingFreeSingName: 'Canto libre',
    recordingNameFallback: 'Canción eliminada',
    recordingVideoLabel: 'Grabación de vídeo',
    recordingAudioLabel: 'Grabación de audio',
    recordingOpenAction: 'Abrir',
    recordingOpening: 'Abriendo…',
    recordingDeleteAction: 'Eliminar',
    recordingDeleteDialogTitle: '¿Eliminar esta grabación?',
    recordingDeleteDialogBody: 'Esta grabación y su historial de tono se eliminarán de este dispositivo y no se podrán restaurar.',
    recordingVideoDeleteDialogTitle: '¿Eliminar esta grabación?',
    recordingVideoDeleteDialogBody: 'Esta grabación y su historial de tono se eliminarán de este dispositivo y no se podrán restaurar.',
    recordingDeleteFailed: 'No se pudo eliminar la grabación. Inténtalo de nuevo.',
    recordingVideoDeleteFailed: 'No se pudo eliminar la grabación. Inténtalo de nuevo.',
    deleteAllTitle: 'Borrar todos los datos',
    deleteAllDescription: 'Borra de este dispositivo todas las plantillas, archivos de origen, grabaciones y ajustes guardados.',
    deleteAllAction: 'Eliminar todos los datos',
    deleteAllDialogTitle: '¿Eliminar todos los datos locales?',
    deleteAllDialogBody: 'Todas las plantillas, archivos de origen, grabaciones y ajustes guardados se eliminarán y no se podrán restaurar. Después, la app se reinicia en su estado inicial.',
    deleteAllFailed: 'No se pudieron eliminar los datos locales. Inténtalo de nuevo.',
    deleteAllBlocked: 'Cierra esta app en las demás pestañas y vuelve a intentarlo.',
    cancelAction: 'Cancelar',
    confirmDeleteAction: 'Eliminar',
    noticesLinkLabel: 'Avisos de licencias de código abierto',
    noticesSheetTitle: 'Licencias',
    noticesLoading: 'Cargando…',
    noticesLoadFailed: 'No se pudieron cargar los avisos. Inténtalo de nuevo.',
    noticesRetryAction: 'Reintentar',
    privacyPolicyLinkLabel: 'Política de privacidad',
    contactTitle: 'Contacto / errores',
    contactDescription: 'Envía problemas o sugerencias por correo electrónico. Las grabaciones y los archivos nunca se adjuntan automáticamente.',
    contactAction: 'Enviar correo'
  }
};

export function settingsDataCopy(locale: AppLocale): SettingsDataCopy {
  return settingsDataMessages[locale];
}

/**
 * The Android app's ad copy (Native app ads 5): the ad choice sheet after the first practice (redesign §4 R1-5 S12)
 * and its Settings controls.
 */
export interface NativeAdCopy {
  sheetTitle: string;
  /** How the app stays free: a banner at the bottom of Home, no ads in Practice. */
  sheetFreeBody: string;
  /** The two choices told apart, practice media on the device and the device data Google AdMob may process. */
  sheetChoiceBody: string;
  /** Where the choice can be changed later. */
  sheetChangeLater: string;
  choiceGroupLabel: string;
  personalisedOption: string;
  nonPersonalisedOption: string;
  settingsLegend: string;
  settingsHint: string;
  privacyOptionsAction: string;
}

const nativeAdMessages: Record<AppLocale, NativeAdCopy> = {
  ko: {
    sheetTitle: '첫 연습을 마쳤어요',
    sheetFreeBody: 'Vocal Drill은 광고로 무료로 운영돼요. 광고는 홈 화면 아래 배너로만 나오고, 연습 화면에는 광고가 없어요.',
    sheetChoiceBody: '맞춤형 광고는 관심사에 맞춘 광고를, 비맞춤형 광고는 과거 활동을 쓰지 않는 광고를 보여 줍니다. 연습 녹음·녹화와 곡 파일은 이 기기에만 저장됩니다. Google AdMob은 광고를 표시하고 측정하기 위해 광고 ID 같은 기기 데이터를 처리할 수 있습니다.',
    sheetChangeLater: '설정 → 광고·개인정보에서 언제든 바꿀 수 있어요',
    choiceGroupLabel: '광고 맞춤 설정',
    personalisedOption: '맞춤형 광고',
    nonPersonalisedOption: '비맞춤형 광고',
    settingsLegend: '광고',
    settingsHint: 'Google AdMob 광고는 홈 화면 하단에만 표시됩니다. 비맞춤형 광고는 과거 활동을 기반으로 하지 않지만, 노출 빈도 제한과 부정 행위 방지를 위해 기기 데이터를 사용합니다.',
    privacyOptionsAction: '광고 개인정보 옵션'
  },
  en: {
    sheetTitle: 'First practice done',
    sheetFreeBody: 'Vocal Drill is free thanks to ads: a banner at the bottom of Home, and no ads in Practice.',
    sheetChoiceBody: 'Personalised ads are picked for your interests; non-personalised ads are not based on your past activity. Your practice recordings and song files stay on this device. Google AdMob may process device data such as an advertising ID to show and measure ads.',
    sheetChangeLater: 'You can change this anytime in Settings → Ads & privacy',
    choiceGroupLabel: 'Ad personalisation',
    personalisedOption: 'Personalised ads',
    nonPersonalisedOption: 'Non-personalised ads',
    settingsLegend: 'Ads',
    settingsHint: 'Ads from Google AdMob appear only at the bottom of Home. Non-personalised ads are not based on your past activity, but still use device data to limit how often an ad is shown and to prevent fraud.',
    privacyOptionsAction: 'Ad privacy options'
  },
  ja: {
    sheetTitle: '初めての練習が終わりました',
    sheetFreeBody: 'Vocal Drill は広告で無料提供しています。広告はホーム画面下部のバナーだけで、練習画面には広告はありません。',
    sheetChoiceBody: 'パーソナライズド広告は興味に合わせた広告、非パーソナライズド広告は過去の行動に基づかない広告です。練習の録音・録画と曲のファイルはこのデバイスにのみ保存されます。Google AdMob は広告の表示と測定のため、広告 ID などのデバイスデータを処理することがあります。',
    sheetChangeLater: '設定 → 広告とプライバシーでいつでも変更できます',
    choiceGroupLabel: '広告のパーソナライズ',
    personalisedOption: 'パーソナライズド広告',
    nonPersonalisedOption: '非パーソナライズド広告',
    settingsLegend: '広告',
    settingsHint: 'Google AdMob の広告はホーム画面の下部にのみ表示されます。非パーソナライズド広告は過去の行動に基づきませんが、表示回数の制限や不正防止のためにデバイスデータを使用します。',
    privacyOptionsAction: '広告のプライバシー設定'
  },
  'zh-CN': {
    sheetTitle: '你完成了第一次练习',
    sheetFreeBody: 'Vocal Drill 依靠广告免费提供：广告只是首页底部的横幅，练习界面没有广告。',
    sheetChoiceBody: '个性化广告会根据你的兴趣展示，非个性化广告不基于你过去的活动。练习录音/录像和歌曲文件只保存在此设备上。Google AdMob 可能会处理广告 ID 等设备数据，用于展示和衡量广告。',
    sheetChangeLater: '可随时在 设置 → 广告与隐私 中更改',
    choiceGroupLabel: '广告个性化',
    personalisedOption: '个性化广告',
    nonPersonalisedOption: '非个性化广告',
    settingsLegend: '广告',
    settingsHint: 'Google AdMob 广告只显示在首页底部。非个性化广告不基于你过去的活动，但仍会使用设备数据来限制展示频率和防止欺诈。',
    privacyOptionsAction: '广告隐私选项'
  },
  'zh-TW': {
    sheetTitle: '你完成了第一次練習',
    sheetFreeBody: 'Vocal Drill 靠廣告免費提供：廣告只是首頁底部的橫幅，練習畫面沒有廣告。',
    sheetChoiceBody: '個人化廣告會依你的興趣顯示，非個人化廣告不會根據你過去的活動。練習錄音/錄影和歌曲檔案只會儲存在這部裝置上。Google AdMob 可能會處理廣告 ID 等裝置資料，用於顯示和評估廣告。',
    sheetChangeLater: '可隨時在 設定 → 廣告與隱私 中變更',
    choiceGroupLabel: '廣告個人化',
    personalisedOption: '個人化廣告',
    nonPersonalisedOption: '非個人化廣告',
    settingsLegend: '廣告',
    settingsHint: 'Google AdMob 廣告只會顯示在首頁底部。非個人化廣告不會根據你過去的活動，但仍會使用裝置資料來限制顯示頻率及防範詐騙。',
    privacyOptionsAction: '廣告隱私權選項'
  },
  es: {
    sheetTitle: '¡Primera práctica lista!',
    sheetFreeBody: 'Vocal Drill es gratis gracias a los anuncios: un banner al pie de Inicio y ningún anuncio en la práctica.',
    sheetChoiceBody: 'Los anuncios personalizados se eligen según tus intereses; los no personalizados no se basan en tu actividad anterior. Tus grabaciones de práctica y archivos de canciones se quedan en este dispositivo. Google AdMob puede tratar datos del dispositivo, como un ID de publicidad, para mostrar y medir anuncios.',
    sheetChangeLater: 'Puedes cambiarlo cuando quieras en Configuración → Anuncios y privacidad',
    choiceGroupLabel: 'Personalización de anuncios',
    personalisedOption: 'Anuncios personalizados',
    nonPersonalisedOption: 'Anuncios no personalizados',
    settingsLegend: 'Anuncios',
    settingsHint: 'Los anuncios de Google AdMob solo aparecen en la parte inferior de Inicio. Los anuncios no personalizados no se basan en tu actividad anterior, pero siguen usando datos del dispositivo para limitar la frecuencia y prevenir el fraude.',
    privacyOptionsAction: 'Privacidad de anuncios'
  }
};

export function nativeAdCopy(locale: AppLocale): NativeAdCopy {
  return nativeAdMessages[locale];
}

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
  en: { '설정': 'Settings', '보컬 연습': 'Vocal Practice', '오늘의 연습': "Today's practice", '연습 노트': 'Practice notes', '목 풀기': 'Warm up', '워밍업 만들기': 'Create warm-up', '테마 선택': 'Theme', '시스템': 'System', '라이트': 'Light', '다크': 'Dark', '마이크 기준 보정': 'Microphone calibration', '첫 실행 광고': 'Launch ad', '허용': 'Allow', '허용 안 함': 'Do not allow', '로컬 처리': 'Local processing' },
  ja: { '설정': '設定', '보컬 연습': 'ボーカル練習', '오늘의 연습': '今日の練習', '연습 노트': '練習ノート', '목 풀기': 'ウォームアップ', '워밍업 만들기': 'ウォームアップを作成', '테마 선택': 'テーマ', '시스템': 'システム', '라이트': 'ライト', '다크': 'ダーク', '마이크 기준 보정': 'マイク基準補正', '첫 실행 광고': '起動時の広告', '허용': '許可', '허용 안 함': '許可しない', '로컬 처리': 'ローカル処理' },
  'zh-CN': { '설정': '设置', '보컬 연습': '声乐练习', '오늘의 연습': '今日练习', '연습 노트': '练习笔记', '목 풀기': '热身', '워밍업 만들기': '创建热身练习', '테마 선택': '主题', '시스템': '系统', '라이트': '浅色', '다크': '深色', '마이크 기준 보정': '麦克风校准', '첫 실행 광고': '启动广告', '허용': '允许', '허용 안 함': '不允许', '로컬 처리': '本地处理' },
  'zh-TW': { '설정': '設定', '보컬 연습': '聲樂練習', '오늘의 연습': '今日練習', '연습 노트': '練習筆記', '목 풀기': '暖身', '워밍업 만들기': '建立暖身練習', '테마 선택': '主題', '시스템': '系統', '라이트': '淺色', '다크': '深色', '마이크 기준 보정': '麥克風校正', '첫 실행 광고': '啟動廣告', '허용': '允許', '허용 안 함': '不允許', '로컬 처리': '本機處理' },
  es: { '설정': 'Configuración', '보컬 연습': 'Práctica vocal', '오늘의 연습': 'Práctica de hoy', '연습 노트': 'Notas de práctica', '목 풀기': 'Calentamiento', '워밍업 만들기': 'Crear calentamiento', '테마 선택': 'Tema', '시스템': 'Sistema', '라이트': 'Claro', '다크': 'Oscuro', '마이크 기준 보정': 'Calibración del micrófono', '첫 실행 광고': 'Anuncio de inicio', '허용': 'Permitir', '허용 안 함': 'No permitir', '로컬 처리': 'Procesamiento local' }
};

const supplementaryCopy: Record<AppLocale, Record<string, string>> = {
  ko: {},
  en: {
    '연습 끝내기': 'End practice',
    '현재 키 조절': 'Current key controls',
    '키 한 반음 낮춤': 'Lower key by one semitone',
    '키 한 반음 높임': 'Raise key by one semitone',
    '로컬 녹음 안내': 'Local recording notice',
    '이어폰을 사용하고 있나요?': 'Are you using headphones?',
    '원곡 소리가 스피커에서 마이크로 들어가면 녹음에 섞일 수 있습니다. 녹음에는 내 목소리와 피치 화면만 저장되며, 원곡은 포함되지 않습니다.': 'If source audio from your speakers enters the microphone, it may be mixed into the recording. Only your voice and the pitch display are saved; the source audio is not included.',
    '취소': 'Cancel',
    '부터': 'to',
    '도': 'C', '레': 'D', '미': 'E', '파': 'F', '솔': 'G', '라': 'A', '시': 'B',
    '녹음·녹화 방식': 'Recording mode',
    '음성 + 피치': 'Voice + pitch',
    '카메라 포함': 'Include camera',
    '기본: 내 목소리와 큰 피치 그래프를 저장합니다.': 'Default: saves your voice with a full-size pitch graph.',
    '카메라 영상과 목소리, 피치 오버레이를 함께 저장합니다.': 'Saves camera video, your voice, and a pitch overlay together.',
    '기준음': 'Reference pitch',
    '상행': 'Ascending',
    '하행': 'Descending',
    '피아노 스케일': 'Piano scale',
    '기준음 재생': 'Play reference',
    '립트릴과 메이저 스케일을 이 기기의 기준음으로 연습합니다.': 'Practice lip trills and major scales with this device’s reference pitch.',
    '언어': 'Language',
    '기기 언어': 'Device language',
    '기준음과 표시 음정이 다를 때만 조절하세요. 이 값은 내 피치 표시에만 적용됩니다.': 'Adjust only when the reference note and displayed pitch differ. This affects only your pitch display.',
    '보정값': 'Calibration',
    '허용해도 광고는 앱을 열 때 한 번만 표시되며, 연습 기능에는 영향을 주지 않습니다.': 'Even when allowed, the ad appears only once when the app opens and never interrupts practice.',
    '업로드한 원곡, 녹음·녹화, 피치 기록은 이 기기의 저장 공간에만 남습니다.': 'Uploaded source audio, recordings, and pitch history stay only in this device’s storage.',
    '반복 설정': 'Repeat settings',
    '반복': 'Repeat',
    '반복 전 휴식': 'Rest before repeat',
    '그래프 높이 고정': 'Lock chart height',
    '연습 최고음': 'Practice high note',
    '자동 조절': 'Auto adjust',
    '그래프 상단': 'Chart top',
    '에 고정됩니다.': ' is locked.',
    '현재 음에 맞춰 자동으로 움직입니다.': 'It moves automatically with your current note.',
    '이번 연습 전체 음역': 'Full range this practice',
    '재생 중 변경한 설정은 현재 구간을 끝까지 재생한 뒤, 다음 반복부터 적용됩니다.': 'Changes while playing apply from the next repeat.',
    '로컬 보컬 연습': 'Local vocal practice',
    '연습을 시작합니다.': 'Let’s start practicing.',
    '원곡, 목소리, 녹음·녹화는 이 기기 밖으로 전송하지 않습니다.': 'Source audio, your voice, and recordings never leave this device.',
    '광고': 'Ad',
    '연습 시작': 'Start practice',
    '속도': 'Tempo',
    '재생 속도 조절': 'Playback speed control',
    '재생 속도 낮춤': 'Lower playback speed',
    '재생 속도 높임': 'Raise playback speed',
    '반복 줄이기': 'Fewer repeats',
    '반복 늘리기': 'More repeats',
    '휴식 줄이기': 'Shorter rest',
    '휴식 늘리기': 'Longer rest',
    '연습 최고음 낮춤': 'Lower the practice high note',
    '연습 최고음 높임': 'Raise the practice high note',
    '자동': 'Auto',
    '원래 속도': 'Original speed',
    '연습 구간': 'Practice range',
    '구간 시작': 'Range start',
    '구간 끝': 'Range end',
    '구간 시작을 0.1초 앞으로': 'Move range start 0.1 s earlier',
    '구간 시작을 0.1초 뒤로': 'Move range start 0.1 s later',
    '구간 끝을 0.1초 앞으로': 'Move range end 0.1 s earlier',
    '구간 끝을 0.1초 뒤로': 'Move range end 0.1 s later',
    '−0.1초': '−0.1 s',
    '+0.1초': '+0.1 s',
    '삭제': 'Delete',
    '로컬 파일 삭제': 'Delete local file',
    '이 연습을 삭제할까요?': 'Delete this practice?',
    '템플릿과 이 기기에 저장된 원곡 파일이 삭제됩니다. 이 곡의 녹음·녹화도 함께 삭제됩니다.': 'template and its source file stored on this device will be deleted. Recordings of this song are deleted too.',
    '로컬 녹음 삭제': 'Delete local recording',
    '녹음 결과를 삭제할까요?': 'Delete this recording?',
    '이 녹음과 피치 기록은 이 기기에서 삭제되며 되돌릴 수 없습니다.': 'This recording and its pitch history will be deleted from this device and cannot be restored.',
    '로컬 녹화 삭제': 'Delete local recording',
    '녹화 결과를 삭제할까요?': 'Delete this recording?',
    '이 녹화와 피치 기록은 이 기기에서 삭제되며 되돌릴 수 없습니다.': 'This recording and its pitch history will be deleted from this device and cannot be restored.',
    '안전 복구': 'Safe recovery',
    '중단된 녹음·녹화': 'Interrupted recordings',
    '녹음·녹화가 정상 종료되지 않았습니다. 남아 있는 부분을 먼저 확인하거나 직접 삭제할 수 있습니다.': 'A recording did not finish normally. Review the remaining portion first or delete it yourself.',
    '영상': 'Video',
    '오디오': 'Audio',
    '복구': 'Recover',
    '로컬 비디오 녹화': 'Local video recording',
    '로컬 오디오 녹음': 'Local audio recording',
    '복구 원본 삭제': 'Delete recovered original',
    '연습 결과': 'Practice result',
    '카메라와 피치 결과': 'Camera and pitch result',
    '오디오 전용 결과': 'Audio-only result',
    '방금 부른 흐름': 'Your take',
    '카메라 영상, 목소리, 피치 오버레이를 이 기기에 저장하고 재생 준비를 확인합니다.': 'Saves the camera video, your voice, and the pitch overlay on this device and checks playback readiness.',
    '카메라를 허용하지 않아 목소리와 피치 정보를 이 기기에 저장하고 재생 준비를 확인합니다.': 'Camera access was not allowed, so your voice and pitch data are saved on this device and playback readiness is checked.',
    '파일로 내보내기': 'Export as file',
    '결과 재생을 확인하는 중입니다.': 'Checking result playback.',
    '내 피치 기록': 'My pitch history',
    '시간에 따른 음정': 'Pitch over time',
    '녹음된 내 피치 변화': 'Recorded pitch changes',
    '감지 음역': 'Detected range',
    '마이크 기준 보정 cents': 'Microphone calibration in cents',
    '첫 실행 광고 선택': 'Launch ad preference',
    '새 노래 연습': 'New song practice',
    '저장된 템플릿을 찾을 수 없습니다.': 'Could not find the saved template.'
  },
  ja: {
    '연습 끝내기': '練習を終了',
    '현재 키 조절': '現在のキー調整',
    '키 한 반음 낮춤': 'キーを1半音下げる',
    '키 한 반음 높임': 'キーを1半音上げる',
    '로컬 녹음 안내': 'ローカル録音の案内',
    '이어폰을 사용하고 있나요?': 'イヤホンを使用していますか？',
    '원곡 소리가 스피커에서 마이크로 들어가면 녹음에 섞일 수 있습니다. 녹음에는 내 목소리와 피치 화면만 저장되며, 원곡은 포함되지 않습니다.': 'スピーカーから流れた原曲がマイクに入ると、録音に混ざることがあります。保存されるのは声とピッチ表示だけで、原曲は含まれません。',
    '취소': 'キャンセル',
    '부터': 'から',
    '도': 'ド', '레': 'レ', '미': 'ミ', '파': 'ファ', '솔': 'ソ', '라': 'ラ', '시': 'シ',
    '녹음·녹화 방식': '録音・録画方式',
    '음성 + 피치': '音声＋ピッチ',
    '카메라 포함': 'カメラを含める',
    '기본: 내 목소리와 큰 피치 그래프를 저장합니다.': '標準では、声と大きなピッチグラフを保存します。',
    '카메라 영상과 목소리, 피치 오버레이를 함께 저장합니다.': 'カメラ映像、声、ピッチオーバーレイを一緒に保存します。',
    '기준음': '基準音',
    '상행': '上行',
    '하행': '下行',
    '피아노 스케일': 'ピアノスケール',
    '기준음 재생': '基準音を再生',
    '립트릴과 메이저 스케일을 이 기기의 기준음으로 연습합니다.': 'このデバイスの基準音でリップトリルとメジャースケールを練習します。',
    '언어': '言語',
    '기기 언어': 'デバイスの言語',
    '기준음과 표시 음정이 다를 때만 조절하세요. 이 값은 내 피치 표시에만 적용됩니다.': '基準音と表示音程が異なるときだけ調整してください。この値は自分のピッチ表示にのみ適用されます。',
    '보정값': '補正値',
    '허용해도 광고는 앱을 열 때 한 번만 표시되며, 연습 기능에는 영향을 주지 않습니다.': '許可しても広告はアプリを開くときに一度だけ表示され、練習機能には影響しません。',
    '업로드한 원곡, 녹음·녹화, 피치 기록은 이 기기의 저장 공간에만 남습니다.': 'アップロードした原曲、録音・録画、ピッチ記録はこのデバイスの保存領域にのみ残ります。',
    '반복 설정': '反復設定',
    '반복': '反復',
    '반복 전 휴식': '反復前の休憩',
    '그래프 높이 고정': 'グラフの高さを固定',
    '연습 최고음': '練習の最高音',
    '자동 조절': '自動調整',
    '그래프 상단': 'グラフ上端',
    '에 고정됩니다.': 'に固定されます。',
    '현재 음에 맞춰 자동으로 움직입니다.': '現在の音に合わせて自動で動きます。',
    '이번 연습 전체 음역': '今回の練習全体の音域',
    '재생 중 변경한 설정은 현재 구간을 끝까지 재생한 뒤, 다음 반복부터 적용됩니다.': '再生中の変更は、現在の区間が終わった後の次の反復から適用されます。',
    '로컬 보컬 연습': 'ローカルボーカル練習',
    '연습을 시작합니다.': '練習を始めます。',
    '원곡, 목소리, 녹음·녹화는 이 기기 밖으로 전송하지 않습니다.': '原曲、声、録音・録画がこのデバイス外へ送信されることはありません。',
    '광고': '広告',
    '연습 시작': '練習を開始',
    '속도': '速度',
    '재생 속도 조절': '再生速度の調節',
    '재생 속도 낮춤': '再生速度を下げる',
    '재생 속도 높임': '再生速度を上げる',
    '반복 줄이기': '反復を減らす',
    '반복 늘리기': '反復を増やす',
    '휴식 줄이기': '休憩を短く',
    '휴식 늘리기': '休憩を長く',
    '연습 최고음 낮춤': '練習の最高音を下げる',
    '연습 최고음 높임': '練習の最高音を上げる',
    '자동': '自動',
    '원래 속도': '元の速度',
    '연습 구간': '練習区間',
    '구간 시작': '区間の開始',
    '구간 끝': '区間の終了',
    '구간 시작을 0.1초 앞으로': '区間の開始を0.1秒早める',
    '구간 시작을 0.1초 뒤로': '区間の開始を0.1秒遅らせる',
    '구간 끝을 0.1초 앞으로': '区間の終了を0.1秒早める',
    '구간 끝을 0.1초 뒤로': '区間の終了を0.1秒遅らせる',
    '−0.1초': '−0.1秒',
    '+0.1초': '+0.1秒',
    '삭제': '削除',
    '로컬 파일 삭제': 'ローカルファイルの削除',
    '이 연습을 삭제할까요?': 'この練習を削除しますか？',
    '템플릿과 이 기기에 저장된 원곡 파일이 삭제됩니다. 이 곡의 녹음·녹화도 함께 삭제됩니다.': 'のテンプレートと、このデバイスに保存された原曲ファイルが削除されます。この曲の録音・録画も一緒に削除されます。',
    '로컬 녹음 삭제': 'ローカル録音の削除',
    '녹음 결과를 삭제할까요?': '録音結果を削除しますか？',
    '이 녹음과 피치 기록은 이 기기에서 삭제되며 되돌릴 수 없습니다.': 'この録音とピッチ記録はこのデバイスから削除され、元に戻せません。',
    '로컬 녹화 삭제': 'ローカル録画の削除',
    '녹화 결과를 삭제할까요?': '録画結果を削除しますか？',
    '이 녹화와 피치 기록은 이 기기에서 삭제되며 되돌릴 수 없습니다.': 'この録画とピッチ記録はこのデバイスから削除され、元に戻せません。',
    '안전 복구': '安全復元',
    '중단된 녹음·녹화': '中断された録音・録画',
    '녹음·녹화가 정상 종료되지 않았습니다. 남아 있는 부분을 먼저 확인하거나 직접 삭제할 수 있습니다.': '録音・録画が正常に終了しませんでした。残っている部分を先に確認するか、直接削除できます。',
    '영상': '動画',
    '오디오': '音声',
    '복구': '復元',
    '로컬 비디오 녹화': 'ローカル動画録画',
    '로컬 오디오 녹음': 'ローカル音声録音',
    '복구 원본 삭제': '復元用データを削除',
    '연습 결과': '練習結果',
    '카메라와 피치 결과': 'カメラとピッチの結果',
    '오디오 전용 결과': '音声のみの結果',
    '방금 부른 흐름': 'いま歌った流れ',
    '카메라 영상, 목소리, 피치 오버레이를 이 기기에 저장하고 재생 준비를 확인합니다.': 'カメラ映像、声、ピッチオーバーレイをこのデバイスに保存し、再生の準備を確認します。',
    '카메라를 허용하지 않아 목소리와 피치 정보를 이 기기에 저장하고 재생 준비를 확인합니다.': 'カメラが許可されていないため、声とピッチ情報をこのデバイスに保存し、再生の準備を確認します。',
    '파일로 내보내기': 'ファイルに書き出し',
    '결과 재생을 확인하는 중입니다.': '結果の再生を確認しています。',
    '내 피치 기록': '自分のピッチ記録',
    '시간에 따른 음정': '時間ごとのピッチ',
    '녹음된 내 피치 변화': '録音されたピッチ変化',
    '감지 음역': '検出した音域',
    '마이크 기준 보정 cents': 'マイク基準補正（cents）',
    '첫 실행 광고 선택': '起動時広告の選択',
    '새 노래 연습': '新しい曲の練習',
    '저장된 템플릿을 찾을 수 없습니다.': '保存されたテンプレートが見つかりません。'
  },
  'zh-CN': {
    '연습 끝내기': '结束练习',
    '현재 키 조절': '当前移调控制',
    '키 한 반음 낮춤': '降低一个半音',
    '키 한 반음 높임': '升高一个半音',
    '로컬 녹음 안내': '本地录音提示',
    '이어폰을 사용하고 있나요?': '你正在使用耳机吗？',
    '원곡 소리가 스피커에서 마이크로 들어가면 녹음에 섞일 수 있습니다. 녹음에는 내 목소리와 피치 화면만 저장되며, 원곡은 포함되지 않습니다.': '如果扬声器播放的原曲进入麦克风，声音可能会混入录音。只会保存你的声音和音高画面，不会包含原曲。',
    '취소': '取消',
    '부터': '到',
    '도': 'C', '레': 'D', '미': 'E', '파': 'F', '솔': 'G', '라': 'A', '시': 'B',
    '녹음·녹화 방식': '录音/录像方式',
    '음성 + 피치': '声音 + 音高',
    '카메라 포함': '包含摄像头',
    '기본: 내 목소리와 큰 피치 그래프를 저장합니다.': '默认保存你的声音和完整尺寸的音高图。',
    '카메라 영상과 목소리, 피치 오버레이를 함께 저장합니다.': '同时保存摄像头画面、你的声音和音高叠加层。',
    '기준음': '参考音',
    '상행': '上行',
    '하행': '下行',
    '피아노 스케일': '钢琴音阶',
    '기준음 재생': '播放参考音',
    '립트릴과 메이저 스케일을 이 기기의 기준음으로 연습합니다.': '使用此设备的参考音练习唇颤音和大调音阶。',
    '언어': '语言',
    '기기 언어': '设备语言',
    '기준음과 표시 음정이 다를 때만 조절하세요. 이 값은 내 피치 표시에만 적용됩니다.': '仅当参考音与显示音高不一致时调整。此值仅应用于你的音高显示。',
    '보정값': '校准值',
    '허용해도 광고는 앱을 열 때 한 번만 표시되며, 연습 기능에는 영향을 주지 않습니다.': '即使允许，广告也只会在打开应用时显示一次，不会影响练习功能。',
    '업로드한 원곡, 녹음·녹화, 피치 기록은 이 기기의 저장 공간에만 남습니다.': '上传的原曲、录音/录像和音高记录仅保留在此设备的存储空间中。',
    '반복 설정': '重复设置',
    '반복': '重复',
    '반복 전 휴식': '重复前休息',
    '그래프 높이 고정': '固定图表高度',
    '연습 최고음': '练习最高音',
    '자동 조절': '自动调整',
    '그래프 상단': '图表顶部',
    '에 고정됩니다.': '将固定在此处。',
    '현재 음에 맞춰 자동으로 움직입니다.': '会随当前音高自动移动。',
    '이번 연습 전체 음역': '本次练习完整音域',
    '재생 중 변경한 설정은 현재 구간을 끝까지 재생한 뒤, 다음 반복부터 적용됩니다.': '播放期间的更改会在当前片段结束后的下一次重复时生效。',
    '로컬 보컬 연습': '本地声乐练习',
    '연습을 시작합니다.': '开始练习吧。',
    '원곡, 목소리, 녹음·녹화는 이 기기 밖으로 전송하지 않습니다.': '原曲、你的声音和录音/录像不会被发送到此设备之外。',
    '광고': '广告',
    '연습 시작': '开始练习',
    '속도': '速度',
    '재생 속도 조절': '播放速度调节',
    '재생 속도 낮춤': '降低播放速度',
    '재생 속도 높임': '提高播放速度',
    '반복 줄이기': '减少重复次数',
    '반복 늘리기': '增加重复次数',
    '휴식 줄이기': '缩短休息',
    '휴식 늘리기': '延长休息',
    '연습 최고음 낮춤': '降低练习最高音',
    '연습 최고음 높임': '提高练习最高音',
    '자동': '自动',
    '원래 속도': '原速',
    '연습 구간': '练习区间',
    '구간 시작': '区间开始',
    '구간 끝': '区间结束',
    '구간 시작을 0.1초 앞으로': '区间开始提前0.1秒',
    '구간 시작을 0.1초 뒤로': '区间开始推后0.1秒',
    '구간 끝을 0.1초 앞으로': '区间结束提前0.1秒',
    '구간 끝을 0.1초 뒤로': '区间结束推后0.1秒',
    '−0.1초': '−0.1秒',
    '+0.1초': '+0.1秒',
    '삭제': '删除',
    '로컬 파일 삭제': '删除本地文件',
    '이 연습을 삭제할까요?': '要删除此练习吗？',
    '템플릿과 이 기기에 저장된 원곡 파일이 삭제됩니다. 이 곡의 녹음·녹화도 함께 삭제됩니다.': '模板及此设备中保存的原曲文件将被删除。这首歌的录音/录像也会一并删除。',
    '로컬 녹음 삭제': '删除本地录音',
    '녹음 결과를 삭제할까요?': '要删除录音结果吗？',
    '이 녹음과 피치 기록은 이 기기에서 삭제되며 되돌릴 수 없습니다.': '此录音及其音高记录将从此设备中删除，且无法恢复。',
    '로컬 녹화 삭제': '删除本地录像',
    '녹화 결과를 삭제할까요?': '要删除录像结果吗？',
    '이 녹화와 피치 기록은 이 기기에서 삭제되며 되돌릴 수 없습니다.': '此录像及其音高记录将从此设备中删除，且无法恢复。',
    '안전 복구': '安全恢复',
    '중단된 녹음·녹화': '中断的录音/录像',
    '녹음·녹화가 정상 종료되지 않았습니다. 남아 있는 부분을 먼저 확인하거나 직접 삭제할 수 있습니다.': '录音/录像未正常结束。你可以先查看剩余部分，或直接删除。',
    '영상': '视频',
    '오디오': '音频',
    '복구': '恢复',
    '로컬 비디오 녹화': '本地视频录像',
    '로컬 오디오 녹음': '本地音频录音',
    '복구 원본 삭제': '删除恢复原始数据',
    '연습 결과': '练习结果',
    '카메라와 피치 결과': '摄像头与音高结果',
    '오디오 전용 결과': '仅音频结果',
    '방금 부른 흐름': '你刚唱的片段',
    '카메라 영상, 목소리, 피치 오버레이를 이 기기에 저장하고 재생 준비를 확인합니다.': '将摄像头画面、你的声音和音高叠加层保存到此设备，并确认播放准备情况。',
    '카메라를 허용하지 않아 목소리와 피치 정보를 이 기기에 저장하고 재생 준비를 확인합니다.': '未允许使用摄像头，因此将你的声音和音高信息保存到此设备，并确认播放准备情况。',
    '파일로 내보내기': '导出为文件',
    '결과 재생을 확인하는 중입니다.': '正在确认结果播放。',
    '내 피치 기록': '我的音高记录',
    '시간에 따른 음정': '随时间变化的音高',
    '녹음된 내 피치 변화': '录制的音高变化',
    '감지 음역': '检测到的音域',
    '마이크 기준 보정 cents': '麦克风校准（cents）',
    '첫 실행 광고 선택': '启动广告选择',
    '새 노래 연습': '新歌曲练习',
    '저장된 템플릿을 찾을 수 없습니다.': '找不到已保存的模板。'
  },
  'zh-TW': {
    '연습 끝내기': '結束練習',
    '현재 키 조절': '目前移調控制',
    '키 한 반음 낮춤': '降低一個半音',
    '키 한 반음 높임': '升高一個半音',
    '로컬 녹음 안내': '本機錄音提示',
    '이어폰을 사용하고 있나요?': '你正在使用耳機嗎？',
    '원곡 소리가 스피커에서 마이크로 들어가면 녹음에 섞일 수 있습니다. 녹음에는 내 목소리와 피치 화면만 저장되며, 원곡은 포함되지 않습니다.': '如果揚聲器播放的原曲進入麥克風，聲音可能會混入錄音。只會儲存你的聲音和音高畫面，不會包含原曲。',
    '취소': '取消',
    '부터': '到',
    '도': 'C', '레': 'D', '미': 'E', '파': 'F', '솔': 'G', '라': 'A', '시': 'B',
    '녹음·녹화 방식': '錄音/錄影方式',
    '음성 + 피치': '聲音 + 音高',
    '카메라 포함': '包含相機',
    '기본: 내 목소리와 큰 피치 그래프를 저장합니다.': '預設儲存你的聲音和完整尺寸的音高圖。',
    '카메라 영상과 목소리, 피치 오버레이를 함께 저장합니다.': '同時儲存相機畫面、你的聲音和音高疊加層。',
    '기준음': '參考音',
    '상행': '上行',
    '하행': '下行',
    '피아노 스케일': '鋼琴音階',
    '기준음 재생': '播放參考音',
    '립트릴과 메이저 스케일을 이 기기의 기준음으로 연습합니다.': '使用此裝置的參考音練習唇顫音和大調音階。',
    '언어': '語言',
    '기기 언어': '裝置語言',
    '기준음과 표시 음정이 다를 때만 조절하세요. 이 값은 내 피치 표시에만 적용됩니다.': '僅在參考音與顯示音高不同時調整。此值只會套用到你的音高顯示。',
    '보정값': '校正值',
    '허용해도 광고는 앱을 열 때 한 번만 표시되며, 연습 기능에는 영향을 주지 않습니다.': '即使允許，廣告也只會在開啟 App 時顯示一次，不會影響練習功能。',
    '업로드한 원곡, 녹음·녹화, 피치 기록은 이 기기의 저장 공간에만 남습니다.': '上傳的原曲、錄音/錄影與音高記錄僅保留在此裝置的儲存空間中。',
    '반복 설정': '重複設定',
    '반복': '重複',
    '반복 전 휴식': '重複前休息',
    '그래프 높이 고정': '固定圖表高度',
    '연습 최고음': '練習最高音',
    '자동 조절': '自動調整',
    '그래프 상단': '圖表頂端',
    '에 고정됩니다.': '將固定在此處。',
    '현재 음에 맞춰 자동으로 움직입니다.': '會隨目前音高自動移動。',
    '이번 연습 전체 음역': '本次練習完整音域',
    '재생 중 변경한 설정은 현재 구간을 끝까지 재생한 뒤, 다음 반복부터 적용됩니다.': '播放期間的變更會在目前片段結束後的下一次重複時生效。',
    '로컬 보컬 연습': '本機聲樂練習',
    '연습을 시작합니다.': '開始練習吧。',
    '원곡, 목소리, 녹음·녹화는 이 기기 밖으로 전송하지 않습니다.': '原曲、你的聲音和錄音/錄影不會傳送到這台裝置以外。',
    '광고': '廣告',
    '연습 시작': '開始練習',
    '속도': '速度',
    '재생 속도 조절': '播放速度調節',
    '재생 속도 낮춤': '調慢播放速度',
    '재생 속도 높임': '調快播放速度',
    '반복 줄이기': '減少重複次數',
    '반복 늘리기': '增加重複次數',
    '휴식 줄이기': '縮短休息',
    '휴식 늘리기': '延長休息',
    '연습 최고음 낮춤': '降低練習最高音',
    '연습 최고음 높임': '提高練習最高音',
    '자동': '自動',
    '원래 속도': '原速',
    '연습 구간': '練習區間',
    '구간 시작': '區間開始',
    '구간 끝': '區間結束',
    '구간 시작을 0.1초 앞으로': '區間開始提前0.1秒',
    '구간 시작을 0.1초 뒤로': '區間開始延後0.1秒',
    '구간 끝을 0.1초 앞으로': '區間結束提前0.1秒',
    '구간 끝을 0.1초 뒤로': '區間結束延後0.1秒',
    '−0.1초': '−0.1秒',
    '+0.1초': '+0.1秒',
    '삭제': '刪除',
    '로컬 파일 삭제': '刪除本機檔案',
    '이 연습을 삭제할까요?': '要刪除此練習嗎？',
    '템플릿과 이 기기에 저장된 원곡 파일이 삭제됩니다. 이 곡의 녹음·녹화도 함께 삭제됩니다.': '範本及此裝置中儲存的原曲檔案將被刪除。這首歌的錄音/錄影也會一併刪除。',
    '로컬 녹음 삭제': '刪除本機錄音',
    '녹음 결과를 삭제할까요?': '要刪除錄音結果嗎？',
    '이 녹음과 피치 기록은 이 기기에서 삭제되며 되돌릴 수 없습니다.': '此錄音及其音高記錄將從此裝置中刪除，且無法復原。',
    '로컬 녹화 삭제': '刪除本機錄影',
    '녹화 결과를 삭제할까요?': '要刪除錄影結果嗎？',
    '이 녹화와 피치 기록은 이 기기에서 삭제되며 되돌릴 수 없습니다.': '此錄影及其音高記錄將從此裝置中刪除，且無法復原。',
    '안전 복구': '安全復原',
    '중단된 녹음·녹화': '中斷的錄音/錄影',
    '녹음·녹화가 정상 종료되지 않았습니다. 남아 있는 부분을 먼저 확인하거나 직접 삭제할 수 있습니다.': '錄音/錄影未正常結束。你可以先查看剩餘部分，或直接刪除。',
    '영상': '影片',
    '오디오': '音訊',
    '복구': '復原',
    '로컬 비디오 녹화': '本機影片錄影',
    '로컬 오디오 녹음': '本機音訊錄音',
    '복구 원본 삭제': '刪除復原原始資料',
    '연습 결과': '練習結果',
    '카메라와 피치 결과': '相機與音高結果',
    '오디오 전용 결과': '僅音訊結果',
    '방금 부른 흐름': '你剛唱的片段',
    '카메라 영상, 목소리, 피치 오버레이를 이 기기에 저장하고 재생 준비를 확인합니다.': '將相機畫面、你的聲音和音高疊加層儲存到此裝置，並確認播放準備情況。',
    '카메라를 허용하지 않아 목소리와 피치 정보를 이 기기에 저장하고 재생 준비를 확인합니다.': '未允許使用相機，因此將你的聲音和音高資訊儲存到此裝置，並確認播放準備情況。',
    '파일로 내보내기': '匯出為檔案',
    '결과 재생을 확인하는 중입니다.': '正在確認結果播放。',
    '내 피치 기록': '我的音高記錄',
    '시간에 따른 음정': '隨時間變化的音高',
    '녹음된 내 피치 변화': '錄製的音高變化',
    '감지 음역': '偵測到的音域',
    '마이크 기준 보정 cents': '麥克風校正（cents）',
    '첫 실행 광고 선택': '啟動廣告選擇',
    '새 노래 연습': '新歌曲練習',
    '저장된 템플릿을 찾을 수 없습니다.': '找不到已儲存的範本。'
  },
  es: {
    '연습 끝내기': 'Terminar práctica',
    '현재 키 조절': 'Controles de tono actuales',
    '키 한 반음 낮춤': 'Bajar el tono un semitono',
    '키 한 반음 높임': 'Subir el tono un semitono',
    '로컬 녹음 안내': 'Aviso de grabación local',
    '이어폰을 사용하고 있나요?': '¿Estás usando auriculares?',
    '원곡 소리가 스피커에서 마이크로 들어가면 녹음에 섞일 수 있습니다. 녹음에는 내 목소리와 피치 화면만 저장되며, 원곡은 포함되지 않습니다.': 'Si el audio original de los altavoces entra en el micrófono, puede mezclarse con la grabación. Solo se guardan tu voz y la pantalla de tono; el audio original no se incluye.',
    '취소': 'Cancelar',
    '부터': 'a',
    '도': 'Do', '레': 'Re', '미': 'Mi', '파': 'Fa', '솔': 'Sol', '라': 'La', '시': 'Si',
    '녹음·녹화 방식': 'Modo de grabación',
    '음성 + 피치': 'Voz + tono',
    '카메라 포함': 'Incluir cámara',
    '기본: 내 목소리와 큰 피치 그래프를 저장합니다.': 'De forma predeterminada, guarda tu voz con un gráfico de tono grande.',
    '카메라 영상과 목소리, 피치 오버레이를 함께 저장합니다.': 'Guarda juntos el vídeo de cámara, tu voz y la superposición de tono.',
    '기준음': 'Tono de referencia',
    '상행': 'Ascendente',
    '하행': 'Descendente',
    '피아노 스케일': 'Escala de piano',
    '기준음 재생': 'Reproducir referencia',
    '립트릴과 메이저 스케일을 이 기기의 기준음으로 연습합니다.': 'Practica trinos de labios y escalas mayores con el tono de referencia de este dispositivo.',
    '언어': 'Idioma',
    '기기 언어': 'Idioma del dispositivo',
    '기준음과 표시 음정이 다를 때만 조절하세요. 이 값은 내 피치 표시에만 적용됩니다.': 'Ajusta solo si la nota de referencia y el tono mostrado son distintos. Este valor solo afecta tu visualización de tono.',
    '보정값': 'Calibración',
    '허용해도 광고는 앱을 열 때 한 번만 표시되며, 연습 기능에는 영향을 주지 않습니다.': 'Aunque lo permitas, el anuncio aparece una sola vez al abrir la app y no interrumpe la práctica.',
    '업로드한 원곡, 녹음·녹화, 피치 기록은 이 기기의 저장 공간에만 남습니다.': 'El audio de origen, las grabaciones y el historial de tono se conservan solo en el almacenamiento de este dispositivo.',
    '반복 설정': 'Ajustes de repetición',
    '반복': 'Repeticiones',
    '반복 전 휴식': 'Descanso antes de repetir',
    '그래프 높이 고정': 'Fijar altura del gráfico',
    '연습 최고음': 'Nota más alta de práctica',
    '자동 조절': 'Ajuste automático',
    '그래프 상단': 'Parte superior del gráfico',
    '에 고정됩니다.': ' queda fijada.',
    '현재 음에 맞춰 자동으로 움직입니다.': 'Se mueve automáticamente con tu nota actual.',
    '이번 연습 전체 음역': 'Rango completo de esta práctica',
    '재생 중 변경한 설정은 현재 구간을 끝까지 재생한 뒤, 다음 반복부터 적용됩니다.': 'Los cambios durante la reproducción se aplican desde la siguiente repetición.',
    '로컬 보컬 연습': 'Práctica vocal local',
    '연습을 시작합니다.': 'Empecemos a practicar.',
    '원곡, 목소리, 녹음·녹화는 이 기기 밖으로 전송하지 않습니다.': 'La canción, tu voz y las grabaciones nunca salen de este dispositivo.',
    '광고': 'Anuncio',
    '연습 시작': 'Iniciar práctica',
    '속도': 'Velocidad',
    '재생 속도 조절': 'Control de velocidad de reproducción',
    '재생 속도 낮춤': 'Reducir la velocidad de reproducción',
    '재생 속도 높임': 'Aumentar la velocidad de reproducción',
    '반복 줄이기': 'Menos repeticiones',
    '반복 늘리기': 'Más repeticiones',
    '휴식 줄이기': 'Descanso más corto',
    '휴식 늘리기': 'Descanso más largo',
    '연습 최고음 낮춤': 'Bajar la nota más alta de práctica',
    '연습 최고음 높임': 'Subir la nota más alta de práctica',
    '자동': 'Auto',
    '원래 속도': 'Velocidad original',
    '연습 구간': 'Tramo de práctica',
    '구간 시작': 'Inicio del tramo',
    '구간 끝': 'Fin del tramo',
    '구간 시작을 0.1초 앞으로': 'Adelantar 0,1 s el inicio del tramo',
    '구간 시작을 0.1초 뒤로': 'Retrasar 0,1 s el inicio del tramo',
    '구간 끝을 0.1초 앞으로': 'Adelantar 0,1 s el fin del tramo',
    '구간 끝을 0.1초 뒤로': 'Retrasar 0,1 s el fin del tramo',
    '−0.1초': '−0,1 s',
    '+0.1초': '+0,1 s',
    '삭제': 'Eliminar',
    '로컬 파일 삭제': 'Eliminar archivo local',
    '이 연습을 삭제할까요?': '¿Eliminar esta práctica?',
    '템플릿과 이 기기에 저장된 원곡 파일이 삭제됩니다. 이 곡의 녹음·녹화도 함께 삭제됩니다.': 'y su archivo de canción guardados en este dispositivo se eliminarán. Las grabaciones de esta canción también se eliminan.',
    '로컬 녹음 삭제': 'Eliminar grabación local',
    '녹음 결과를 삭제할까요?': '¿Eliminar el resultado de la grabación?',
    '이 녹음과 피치 기록은 이 기기에서 삭제되며 되돌릴 수 없습니다.': 'Esta grabación y su historial de tono se eliminarán de este dispositivo y no se podrán restaurar.',
    '로컬 녹화 삭제': 'Eliminar grabación local',
    '녹화 결과를 삭제할까요?': '¿Eliminar el resultado de la grabación?',
    '이 녹화와 피치 기록은 이 기기에서 삭제되며 되돌릴 수 없습니다.': 'Esta grabación y su historial de tono se eliminarán de este dispositivo y no se podrán restaurar.',
    '안전 복구': 'Recuperación segura',
    '중단된 녹음·녹화': 'Grabaciones interrumpidas',
    '녹음·녹화가 정상 종료되지 않았습니다. 남아 있는 부분을 먼저 확인하거나 직접 삭제할 수 있습니다.': 'Una grabación no terminó correctamente. Puedes revisar primero la parte restante o eliminarla directamente.',
    '영상': 'Vídeo',
    '오디오': 'Audio',
    '복구': 'Recuperar',
    '로컬 비디오 녹화': 'Grabación de vídeo local',
    '로컬 오디오 녹음': 'Grabación de audio local',
    '복구 원본 삭제': 'Eliminar el original recuperado',
    '연습 결과': 'Resultado',
    '카메라와 피치 결과': 'Resultado de cámara y tono',
    '오디오 전용 결과': 'Resultado solo de audio',
    '방금 부른 흐름': 'Tu toma',
    '카메라 영상, 목소리, 피치 오버레이를 이 기기에 저장하고 재생 준비를 확인합니다.': 'Guarda el vídeo de la cámara, tu voz y la superposición de tono en este dispositivo y comprueba que se pueda reproducir.',
    '카메라를 허용하지 않아 목소리와 피치 정보를 이 기기에 저장하고 재생 준비를 확인합니다.': 'No se permitió la cámara, así que tu voz y los datos de tono se guardan en este dispositivo y se comprueba que se puedan reproducir.',
    '파일로 내보내기': 'Exportar como archivo',
    '결과 재생을 확인하는 중입니다.': 'Comprobando la reproducción del resultado.',
    '내 피치 기록': 'Mi historial de tono',
    '시간에 따른 음정': 'Tono a lo largo del tiempo',
    '녹음된 내 피치 변화': 'Cambios de tono grabados',
    '감지 음역': 'Rango detectado',
    '마이크 기준 보정 cents': 'Calibración del micrófono en cents',
    '첫 실행 광고 선택': 'Preferencia de anuncio de inicio',
    '새 노래 연습': 'Nueva práctica de canción',
    '저장된 템플릿을 찾을 수 없습니다.': 'No se encontró la plantilla guardada.'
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

const runtimeCopy: Record<AppLocale, Record<string, string>> = {
  ko: {},
  en: {
    '일시정지': 'Pause', '이어 재생': 'Resume', '재생': 'Play', '감지 전': 'No pitch', '입력 대기': 'Listening', '음높이 분석 중': 'Analysing',
    '거의 맞음': 'Nearly in tune', '조금 높음': 'Slightly sharp', '조금 낮음': 'Slightly flat', '대기': 'Waiting',
    '녹음 켜기': 'Turn recording on', '녹음 끄기': 'Turn recording off',
    '녹음 저장': 'Save recording', '녹음 시작': 'Start recording',
    '녹화 켜기': 'Turn recording on', '녹화 끄기': 'Turn recording off',
    '녹화 저장': 'Save recording', '녹화 시작': 'Start recording', '키': 'Key', '원키': 'Original key', '반음': 'semitones', '휴식': 'rest',
    '이 기기에서 재생할 수 있는 결과입니다.': 'This result can be played on this device.',
    '공유 시트를 열었습니다.': 'Opened the share sheet.',
    '파일 다운로드를 시작했습니다.': 'Started the file download.',
    '이 기기에서 결과 파일을 내보낼 수 없습니다. 녹음·녹화는 이 기기에 그대로 남아 있습니다.': 'This device cannot export the result file. The recording remains on this device.',
    '이 결과는 이 기기에서 미리 재생할 수 없습니다. 파일로 내보내기를 시도하거나 결과를 삭제하지 말고 보관하세요.': 'This device cannot preview the result. Try exporting it and keep the result instead of deleting it.'
  },
  ja: {
    '일시정지': '一時停止', '이어 재생': '再開', '재생': '再生', '감지 전': '未検出', '입력 대기': '入力待ち', '음높이 분석 중': 'ピッチを分析中',
    '거의 맞음': 'ほぼ合っています', '조금 높음': '少し高め', '조금 낮음': '少し低め', '대기': '待機中',
    '녹음 켜기': '録音をオンにする', '녹음 끄기': '録音をオフにする',
    '녹음 저장': '録音を保存', '녹음 시작': '録音開始',
    '녹화 켜기': '録画をオンにする', '녹화 끄기': '録画をオフにする',
    '녹화 저장': '録画を保存', '녹화 시작': '録画開始', '키': 'キー', '원키': '原キー', '반음': '半音', '휴식': '休憩',
    '이 기기에서 재생할 수 있는 결과입니다.': 'このデバイスで再生できる結果です。',
    '공유 시트를 열었습니다.': '共有シートを開きました。', '파일 다운로드를 시작했습니다.': 'ファイルのダウンロードを開始しました。',
    '이 기기에서 결과 파일을 내보낼 수 없습니다. 녹음·녹화는 이 기기에 그대로 남아 있습니다.': 'このデバイスでは結果ファイルを書き出せません。録音・録画はこのデバイスに残ります。',
    '이 결과는 이 기기에서 미리 재생할 수 없습니다. 파일로 내보내기를 시도하거나 결과를 삭제하지 말고 보관하세요.': 'このデバイスでは結果をプレビューできません。書き出しを試し、削除せず保管してください。'
  },
  'zh-CN': {
    '일시정지': '暂停', '이어 재생': '继续播放', '재생': '播放', '감지 전': '尚未检测', '입력 대기': '等待输入', '음높이 분석 중': '正在分析音高',
    '거의 맞음': '音准接近', '조금 높음': '稍高', '조금 낮음': '稍低', '대기': '等待',
    '녹음 켜기': '开启录音', '녹음 끄기': '关闭录音',
    '녹음 저장': '保存录音', '녹음 시작': '开始录音',
    '녹화 켜기': '开启录像', '녹화 끄기': '关闭录像',
    '녹화 저장': '保存录像', '녹화 시작': '开始录像', '키': '调', '원키': '原调', '반음': '半音', '휴식': '休息',
    '이 기기에서 재생할 수 있는 결과입니다.': '此结果可在本设备上播放。',
    '공유 시트를 열었습니다.': '已打开共享面板。', '파일 다운로드를 시작했습니다.': '已开始下载文件。',
    '이 기기에서 결과 파일을 내보낼 수 없습니다. 녹음·녹화는 이 기기에 그대로 남아 있습니다.': '此设备无法导出结果文件，录音/录像仍保留在此设备中。',
    '이 결과는 이 기기에서 미리 재생할 수 없습니다. 파일로 내보내기를 시도하거나 결과를 삭제하지 말고 보관하세요.': '此设备无法预览该结果。请尝试导出文件并保留结果，不要删除。'
  },
  'zh-TW': {
    '일시정지': '暫停', '이어 재생': '繼續播放', '재생': '播放', '감지 전': '尚未偵測', '입력 대기': '等待輸入', '음높이 분석 중': '正在分析音高',
    '거의 맞음': '音準接近', '조금 높음': '稍高', '조금 낮음': '稍低', '대기': '等待',
    '녹음 켜기': '開啟錄音', '녹음 끄기': '關閉錄音',
    '녹음 저장': '儲存錄音', '녹음 시작': '開始錄音',
    '녹화 켜기': '開啟錄影', '녹화 끄기': '關閉錄影',
    '녹화 저장': '儲存錄影', '녹화 시작': '開始錄影', '키': '調', '원키': '原調', '반음': '半音', '휴식': '休息',
    '이 기기에서 재생할 수 있는 결과입니다.': '此結果可在本裝置上播放。',
    '공유 시트를 열었습니다.': '已開啟分享面板。', '파일 다운로드를 시작했습니다.': '已開始下載檔案。',
    '이 기기에서 결과 파일을 내보낼 수 없습니다. 녹음·녹화는 이 기기에 그대로 남아 있습니다.': '此裝置無法匯出結果檔案，錄音/錄影仍保留在此裝置中。',
    '이 결과는 이 기기에서 미리 재생할 수 없습니다. 파일로 내보내기를 시도하거나 결과를 삭제하지 말고 보관하세요.': '此裝置無法預覽該結果。請嘗試匯出檔案並保留結果，不要刪除。'
  },
  es: {
    '일시정지': 'Pausar', '이어 재생': 'Reanudar', '재생': 'Reproducir', '감지 전': 'Sin tono', '입력 대기': 'Esperando', '음높이 분석 중': 'Analizando',
    '거의 맞음': 'Casi afinado', '조금 높음': 'Un poco alto', '조금 낮음': 'Un poco bajo', '대기': 'En espera',
    '녹음 켜기': 'Activar la grabación', '녹음 끄기': 'Desactivar la grabación',
    '녹음 저장': 'Guardar grabación', '녹음 시작': 'Iniciar grabación',
    '녹화 켜기': 'Activar la grabación', '녹화 끄기': 'Desactivar la grabación',
    '녹화 저장': 'Guardar grabación', '녹화 시작': 'Iniciar grabación', '키': 'Tono', '원키': 'Tono original', '반음': 'semitonos', '휴식': 'descanso',
    '이 기기에서 재생할 수 있는 결과입니다.': 'Este resultado se puede reproducir en este dispositivo.',
    '공유 시트를 열었습니다.': 'Se abrió la hoja para compartir.', '파일 다운로드를 시작했습니다.': 'Se inició la descarga del archivo.',
    '이 기기에서 결과 파일을 내보낼 수 없습니다. 녹음·녹화는 이 기기에 그대로 남아 있습니다.': 'Este dispositivo no puede exportar el archivo de resultado. La grabación permanece en este dispositivo.',
    '이 결과는 이 기기에서 미리 재생할 수 없습니다. 파일로 내보내기를 시도하거나 결과를 삭제하지 말고 보관하세요.': 'Este dispositivo no puede previsualizar el resultado. Intenta exportarlo y consérvalo sin eliminarlo.'
  }
};

export function localizeAppCopy(locale: AppLocale, source: string): string {
  const exact = legacyCopy[locale][source] ?? supplementaryCopy[locale][source] ?? runtimeCopy[locale][source];
  if (exact) {
    return exact;
  }
  const counted = /^(\d+(?:\.\d+)?)(개|회|초)$/.exec(source);
  if (!counted || locale === 'ko') {
    return source;
  }
  const [, amount, unit] = counted;
  const unitLabels: Record<Exclude<AppLocale, 'ko'>, Record<string, string>> = {
    en: { '개': 'items', '회': 'repetitions', '초': 'seconds' },
    ja: { '개': '件', '회': '回', '초': '秒' },
    'zh-CN': { '개': '项', '회': '次', '초': '秒' },
    'zh-TW': { '개': '項', '회': '次', '초': '秒' },
    es: { '개': 'elementos', '회': 'repeticiones', '초': 'segundos' }
  };
  // English and Spanish name one of a unit in the singular ("1 repetition", "1 segundo").
  const singularLabels: Partial<Record<Exclude<AppLocale, 'ko'>, Record<string, string>>> = {
    en: { '개': 'item', '회': 'repetition', '초': 'second' },
    es: { '개': 'elemento', '회': 'repetición', '초': 'segundo' }
  };
  const label = (Number(amount) === 1 ? singularLabels[locale]?.[unit] : undefined) ?? unitLabels[locale][unit];
  return `${amount}${locale === 'ja' ? '' : ' '}${label}`;
}

/**
 * The overlay's note and status. A voiced frame with a target status shows
 * that frame's status against its target (Target-note feedback 2); Practice
 * shows its held verdict instead (practiceTargetStatus).
 */
export function recordingOverlayCopy(
  locale: AppLocale,
  pitch: RecordingOverlayPitch | null,
  targetStatus: TargetPitchStatus | null = null
): RecordingOverlayCopy {
  const voiced = Boolean(pitch?.voiced);
  const status = !voiced
    ? (pitch?.inputLevel ?? 0) >= 0.01 ? '음높이 분석 중' : '입력 대기'
    : Math.abs(pitch?.cents ?? 0) <= 10
      ? '거의 맞음'
      : (pitch?.cents ?? 0) > 0 ? '조금 높음' : '조금 낮음';
  return {
    note: voiced ? pitch!.note : localizeAppCopy(locale, '감지 전'),
    status: voiced && targetStatus ? targetPitchStatusMessage(locale, targetStatus) : localizeAppCopy(locale, status)
  };
}

/**
 * Names the target and says whether the frame is on it, high or low, or, with
 * an octave notice, that it is sung an octave above or below; an estimate is
 * labelled as one. The recording overlay words each frame with it; Practice
 * uses practiceTargetStatus.
 */
export function targetPitchStatusMessage(locale: AppLocale, status: TargetPitchStatus, octaveNotice: OctaveNotice | null = null): string {
  const words = targetPitchStatusWords[locale];
  return `${status.kind === 'estimate' ? words.estimate : words.target} ${status.targetNote} · ${words[octaveNotice ?? status.verdict]}`;
}

/** The words of a Practice verdict step. */
export function liveVerdictWords(locale: AppLocale, verdict: LiveVerdict): string {
  if (verdict.step === 'on' || verdict.step === 'other') {
    return liveVerdictWordTable[locale][verdict.step];
  }
  const key: LiveVerdictWordKey = verdict.direction === 'low' ? `${verdict.step}-low` : `${verdict.step}-high`;
  return liveVerdictWordTable[locale][key];
}

/**
 * The Practice verdict pill with a target (redesign §5-3 "R1-2 구현 기준"): the target alone before a verdict,
 * then the target and the step, or the octave notice in place of the step; an estimate is labelled as one.
 */
export function practiceTargetStatus(locale: AppLocale, status: PracticeTargetStatusInput): string {
  const words = targetPitchStatusWords[locale];
  const target = `${status.estimate ? words.estimate : words.target} ${status.targetName}`;
  if (status.octave !== null) {
    return `${target} · ${words[status.octave]}`;
  }
  return status.verdict === null ? target : `${target} · ${liveVerdictWords(locale, status.verdict)}`;
}

export function takeSummaryCopy(locale: AppLocale): TakeSummaryCopy {
  return takeSummaryMessages[locale];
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

const recordingShareTitles: Record<AppLocale, string> = {
  ko: '보컬 연습 녹음·녹화',
  en: 'Vocal practice recording',
  ja: 'ボーカル練習の録音・録画',
  'zh-CN': '声乐练习录音/录像',
  'zh-TW': '聲樂練習錄音/錄影',
  es: 'Grabación de práctica vocal'
};

/** The title of the system share sheet that offers a saved recording of either kind. */
export function recordingShareTitle(locale: AppLocale): string {
  return recordingShareTitles[locale];
}

export function microphoneGateCopy(
  locale: AppLocale,
  status: MicrophoneGateStatus
): MicrophoneGateCopy {
  return microphoneGateMessages[locale][status];
}

export function pitchShiftCapabilityMessage(locale: AppLocale, reason: PitchShiftFailureReason): string {
  return pitchShiftCapabilityMessages[locale][reason];
}

export function playbackFailureMessage(locale: AppLocale, reason: PlaybackFailureReason): string {
  return playbackFailureMessages[locale][reason];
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
      interrupted: '다른 앱이나 시스템이 오디오를 가져가 재생이 중단되었습니다.',
      backgrounded: '앱이 백그라운드로 전환되어 재생을 일시정지했습니다.',
      complete: '설정한 반복 연습이 끝났습니다.',
      'recording-limit': '최대 10분에 도달해 녹음을 저장합니다.',
      'take-armed': '다음 반복을 녹음해요',
      'take-recording': '녹음 중',
      'record-on-idle': '재생하면 A부터 녹음해요',
      'take-not-saved': '끝까지 부르지 않아 저장하지 않았어요',
      'take-start-too-slow': '녹음을 시작하지 못해 저장하지 않았어요',
      'take-write-failed': '녹음을 저장하지 못했어요'
    },
    en: {
      playing: `Playing pass ${pass}.`,
      'preparing-shift': `Preparing ${shift}-semitone key shift.`,
      rest: `Rest before pass ${nextPass}.`,
      paused: 'Practice is paused.',
      interrupted: 'Playback was interrupted by the system or another app.',
      backgrounded: 'Playback paused because the app went to the background.',
      complete: 'The scheduled practice repeats are complete.',
      'recording-limit': 'The 10-minute limit was reached. Saving the recording.',
      'take-armed': 'Recording the next repeat',
      'take-recording': 'Recording',
      'record-on-idle': 'Press play to record from A',
      'take-not-saved': 'Not saved: not sung to the end',
      'take-start-too-slow': 'Not saved: the recording did not start',
      'take-write-failed': 'Not saved: could not store the take'
    },
    ja: {
      playing: `${pass}回目を再生中です。`,
      'preparing-shift': `キーを${shift}半音に準備中です。`,
      rest: `次の${nextPass}回目まで休憩`,
      paused: '練習を一時停止しました。',
      interrupted: 'システムまたは他のアプリによって再生が中断されました。',
      backgrounded: 'アプリがバックグラウンドに移ったため、再生を一時停止しました。',
      complete: '設定した反復練習が終了しました。',
      'recording-limit': '10分の上限に達したため、録音を保存します。',
      'take-armed': '次の反復を録音します',
      'take-recording': '録音中',
      'record-on-idle': '再生するとAから録音します',
      'take-not-saved': '最後まで歌わず、保存しませんでした',
      'take-start-too-slow': '録音が始まらず、保存しませんでした',
      'take-write-failed': '録音を保存できませんでした'
    },
    'zh-CN': {
      playing: `正在播放第 ${pass} 次。`,
      'preparing-shift': `正在准备 ${shift} 半音移调。`,
      rest: `第 ${nextPass} 次前休息`,
      paused: '练习已暂停。',
      interrupted: '播放被系统或其他应用中断。',
      backgrounded: '应用已转到后台，播放已暂停。',
      complete: '设定的重复练习已完成。',
      'recording-limit': '已达到 10 分钟上限，正在保存录音。',
      'take-armed': '将录制下一次重复',
      'take-recording': '正在录音',
      'record-on-idle': '播放后从A开始录音',
      'take-not-saved': '没有唱到最后，所以没有保存',
      'take-start-too-slow': '录音没有开始，所以没有保存',
      'take-write-failed': '保存失败，这次录音没有保存'
    },
    'zh-TW': {
      playing: `正在播放第 ${pass} 次。`,
      'preparing-shift': `正在準備 ${shift} 半音移調。`,
      rest: `第 ${nextPass} 次前休息`,
      paused: '練習已暫停。',
      interrupted: '播放被系統或其他應用程式中斷。',
      backgrounded: '應用程式已移至背景，播放已暫停。',
      complete: '設定的重複練習已完成。',
      'recording-limit': '已達 10 分鐘上限，正在儲存錄音。',
      'take-armed': '將錄製下一次重複',
      'take-recording': '正在錄音',
      'record-on-idle': '播放後從A開始錄音',
      'take-not-saved': '沒有唱到最後，所以沒有儲存',
      'take-start-too-slow': '錄音沒有開始，所以沒有儲存',
      'take-write-failed': '儲存失敗，這次錄音沒有儲存'
    },
    es: {
      playing: `Reproduciendo repetición ${pass}.`,
      'preparing-shift': `Preparando cambio de tono de ${shift} semitonos.`,
      rest: `Descanso antes de la repetición ${nextPass}.`,
      paused: 'La práctica está en pausa.',
      interrupted: 'El sistema u otra aplicación interrumpió la reproducción.',
      backgrounded: 'La reproducción se pausó porque la aplicación pasó a segundo plano.',
      complete: 'Las repeticiones programadas terminaron.',
      'recording-limit': 'Se alcanzó el límite de 10 minutos. Guardando la grabación.',
      'take-armed': 'Se grabará la próxima repetición',
      'take-recording': 'Grabando',
      'record-on-idle': 'Reproduce para grabar desde A',
      'take-not-saved': 'No guardado: no llegaste al final',
      'take-start-too-slow': 'No guardado: la grabación no empezó',
      'take-write-failed': 'No guardado: no se pudo guardar'
    }
  };
  return (parameters.video ? videoPracticeRuntimeMessages[locale][key] : undefined) ?? messages[locale][key];
}

/**
 * The lines of a video recording that say what is recorded as "녹화" (redesign §6 녹음·녹화 문구 개정); a line left out
 * is the same for both kinds. English and Spanish name both with one word, so they have none.
 */
const videoPracticeRuntimeMessages: Record<AppLocale, Partial<Record<PracticeRuntimeMessageKey, string>>> = {
  ko: {
    'recording-limit': '최대 10분에 도달해 녹화를 저장합니다.',
    'take-armed': '다음 반복을 녹화해요',
    'take-recording': '녹화 중',
    'record-on-idle': '재생하면 A부터 녹화해요',
    'take-start-too-slow': '녹화를 시작하지 못해 저장하지 않았어요',
    'take-write-failed': '녹화를 저장하지 못했어요'
  },
  en: {},
  ja: {
    'recording-limit': '10分の上限に達したため、録画を保存します。',
    'take-armed': '次の反復を録画します',
    'take-recording': '録画中',
    'record-on-idle': '再生するとAから録画します',
    'take-start-too-slow': '録画が始まらず、保存しませんでした',
    'take-write-failed': '録画を保存できませんでした'
  },
  'zh-CN': {
    'recording-limit': '已达到 10 分钟上限，正在保存录像。',
    'take-recording': '正在录像',
    'record-on-idle': '播放后从A开始录像',
    'take-start-too-slow': '录像没有开始，所以没有保存',
    'take-write-failed': '保存失败，这次录像没有保存'
  },
  'zh-TW': {
    'recording-limit': '已達 10 分鐘上限，正在儲存錄影。',
    'take-recording': '正在錄影',
    'record-on-idle': '播放後從A開始錄影',
    'take-start-too-slow': '錄影沒有開始，所以沒有儲存',
    'take-write-failed': '儲存失敗，這次錄影沒有儲存'
  },
  es: {}
};

/** The repetition of the pass that plays or comes next, out of the passes of the run ("반복 n/N", redesign §5-1). */
export function practicePassLabel(locale: AppLocale, pass: number, totalPasses: number): string {
  const labels: Record<AppLocale, string> = {
    ko: `${pass}/${totalPasses}회`,
    en: `Rep ${pass}/${totalPasses}`,
    ja: `${pass}/${totalPasses}回`,
    'zh-CN': `${pass}/${totalPasses}次`,
    'zh-TW': `${pass}/${totalPasses}次`,
    es: `Rep. ${pass}/${totalPasses}`
  };
  return labels[locale];
}

/** The rest display between passes: the next repetition and the whole seconds until it starts (redesign §5-1). */
export function practiceRestLabel(locale: AppLocale, nextPass: number, totalPasses: number, seconds: number): string {
  const pass = practicePassLabel(locale, nextPass, totalPasses);
  const labels: Record<AppLocale, string> = {
    ko: `${pass} · 다음 시작까지 ${seconds}`,
    en: `${pass} · starts in ${seconds}`,
    ja: `${pass} · 開始まで${seconds}`,
    'zh-CN': `${pass} · ${seconds} 秒后开始`,
    'zh-TW': `${pass} · ${seconds} 秒後開始`,
    es: `${pass} · empieza en ${seconds}`
  };
  return labels[locale];
}

/**
 * A failure that carries catalog copy written for the student: either copy in
 * the locale it was raised in, or a feedback key the app resolves in the
 * current locale. Any other error is an internal detail and shows the failed
 * action's own copy instead (Failure visibility 1).
 */
export class CatalogCopyError extends Error {
  /** The feedback key of a module without a locale; the app shows it in the current locale. */
  readonly key: UiFeedbackMessageKey | null;

  constructor(message: string, options?: ErrorOptions & { key?: UiFeedbackMessageKey }) {
    super(message, options);
    this.name = 'CatalogCopyError';
    this.key = options?.key ?? null;
  }

  /** A failure named by its feedback key; its message is the Korean source copy. */
  static keyed(key: UiFeedbackMessageKey): CatalogCopyError {
    return new CatalogCopyError(uiFeedbackMessage('ko', key), { key });
  }
}

export function uiFeedbackMessage(
  locale: AppLocale,
  key: UiFeedbackMessageKey,
  parameters: UiFeedbackMessageParameters = {}
): string {
  const semitoneShift = parameters.semitoneShift ?? 0;
  const shift = `${semitoneShift > 0 ? '+' : semitoneShift < 0 ? '−' : ''}${Math.abs(semitoneShift)}`;
  const tempo = `${parameters.tempoPercent ?? 100}%`;
  const percent = `${parameters.percent ?? 0}%`;
  const messages: Record<AppLocale, Record<UiFeedbackMessageKey, string>> = {
    ko: {
      'microphone-recording': '마이크 권한을 허용하면 녹음할 수 있습니다.',
      'recording-generic': '녹음·녹화 권한 또는 이 기기의 로컬 저장 공간을 확인하세요.',
      'recording-video-unsupported': '비디오 녹화를 지원하지 않아 오디오 전용으로 계속합니다.',
      'recording-camera-denied': '카메라 권한이 없어 오디오 전용으로 계속합니다.',
      'recording-camera-unavailable': '카메라를 사용할 수 없어 오디오 전용으로 계속합니다.',
      'recording-write-failed': '로컬 저장 실패로 녹음을 중단했습니다. 저장된 부분은 이 기기에 남아 있습니다.',
      'source-open-failed': '원곡 파일을 이 기기에서 열 수 없습니다.',
      'template-open-failed': '저장된 템플릿을 열 수 없습니다. 다시 시도하세요.',
      'repeat-settings-save-failed': '반복 설정을 저장하지 못했습니다. 다시 시도하세요.',
      'repeat-settings-list-stale': '반복 설정을 저장했지만 목록을 새로 고치지 못했어요',
      'template-delete-failed': '템플릿을 삭제할 수 없습니다.',
      'recording-recover-failed': '중단된 녹음·녹화를 복구할 수 없습니다.',
      'recording-discard-failed': '중단된 녹음·녹화를 삭제할 수 없습니다.',
      'playback-start-failed': '원곡 재생을 시작할 수 없습니다.',
      'leave-recording-failed': '진행 중인 로컬 녹음을 저장하지 못했습니다. 다시 시도하세요.',
      'queued-key': `키 ${shift} 준비 중 · 다음 반복부터 적용`,
      'queued-tempo': `${tempo} 속도는 다음 반복에 적용됩니다.`,
      'queued-range': '바꾼 구간은 다음 반복부터 적용됩니다.',
      'practice-range-save-failed': '연습 구간을 저장하지 못해 이전 구간으로 되돌렸습니다. 다시 시도하세요.',
      'practice-range-list-stale': '연습 구간을 저장했지만 목록을 새로 고치지 못했습니다. 앱을 다시 열면 목록이 업데이트됩니다.',
      'template-delete-list-stale': '연습을 삭제했지만 목록을 새로 고치지 못했습니다. 앱을 다시 열면 목록이 업데이트됩니다.',
      'recording-discard-list-stale': '중단된 녹음·녹화를 삭제했지만 목록을 새로 고치지 못했습니다. 잠시 후 다시 열어 보세요.',
      'recovery-list-failed': '중단된 녹음·녹화 목록을 불러오지 못했습니다. 녹음·녹화는 이 기기에 그대로 있으니 연습 노트를 다시 열어 보세요.',
      'settings-theme-save-failed': '테마를 저장하지 못해 이전 설정으로 되돌렸습니다. 다시 시도하세요.',
      'settings-language-save-failed': '언어를 저장하지 못해 이전 설정으로 되돌렸습니다. 다시 시도하세요.',
      'settings-ad-consent-save-failed': '광고 선택을 저장하지 못해 이전 설정으로 되돌렸습니다. 다시 시도하세요.',
      'settings-calibration-save-failed': '마이크 보정을 저장하지 못해 이전 값으로 되돌렸습니다. 다시 시도하세요.',
      'settings-notation-save-failed': '음 표기를 저장하지 못해 이전 값으로 되돌렸습니다. 다시 시도하세요.',
      'settings-reference-display-save-failed': '기준 음 표시를 저장하지 못해 이전 값으로 되돌렸습니다. 다시 시도하세요.',
      'settings-save-failed': '설정을 저장하지 못했어요',
      'recording-storage-low': '녹음·녹화를 시작하려면 이 기기에 200MB 이상의 여유 공간이 필요합니다.',
      'template-source-missing': '저장된 원곡 파일을 찾을 수 없습니다. 새 파일로 템플릿을 다시 만드세요.',
      'recording-delete-missing': '삭제할 녹음·녹화를 찾을 수 없습니다. 녹음·녹화 목록을 다시 확인해 주세요.',
      'source-too-large': '원곡 파일은 50MB 이하만 사용할 수 있습니다.',
      'source-too-long': '원곡 파일은 10분 이하만 사용할 수 있습니다.',
      'segment-times-required': '구간 시작과 끝 시간을 모두 입력하세요.',
      'segment-outside-source': '구간은 원곡 길이 안에서 선택해야 합니다.',
      'segment-too-short': '연습 구간은 0.5초 이상이어야 합니다.',
      'recording-format-unsupported': '이 기기는 재생 가능한 오디오 전용 로컬 녹음을 지원하지 않습니다.',
      'recording-open-missing': '이 녹음을 찾을 수 없습니다. 다른 탭에서 삭제되었을 수 있어 목록에서 뺐습니다.',
      'recording-open-unreadable': '이 녹음은 이 기기에서 재생할 수 없습니다. 목록에서 삭제할 수 있습니다.',
      'recording-open-failed': '녹음을 열지 못했습니다. 다시 시도하세요.',
      'section-too-short': '구간은 0.5초 이상이어야 해요',
      'section-save-failed': '구간을 저장하지 못했어요',
      'key-save-failed': '키를 저장하지 못해 이전 키로 되돌렸어요',
      'tempo-save-failed': '속도를 저장하지 못해 이전 속도로 되돌렸어요',
      'last-practice-save-failed': '이어서 연습 정보를 저장하지 못했어요',
      'last-practice-read-failed': '이어서 연습 정보를 읽지 못했어요',
      'last-practiced-save-failed': '최근 연습 시각을 저장하지 못했어요',
      'reference-save-failed': '기준을 저장하지 못했어요',
      'reference-analysis-failed': '기준을 만들지 못했어요',
      'reference-analysis-progress': `기준 만드는 중 ${percent}`,
      'take-list-failed': '테이크 목록을 불러오지 못했어요',
      'song-add-list-stale': '곡을 추가했지만 목록을 새로 고치지 못했어요',
      'song-rename-failed': '이름을 바꾸지 못했어요',
      'song-rename-list-stale': '이름을 바꿨지만 목록을 새로 고치지 못했어요',
      'range-open-save-failed': '구간을 저장하지 못해 열지 않았어요',
      'song-preparing': '곡 준비 중…'
    },
    en: {
      'microphone-recording': 'Allow microphone access to record.',
      'recording-generic': 'Check recording permission or local storage on this device.',
      'recording-video-unsupported': 'Video recording is unavailable. Continuing with audio only.',
      'recording-camera-denied': 'Camera access was unavailable. Continuing with audio only.',
      'recording-camera-unavailable': 'The camera is unavailable. Continuing with audio only.',
      'recording-write-failed': 'Recording stopped because local saving failed. Any saved portion remains on this device.',
      'source-open-failed': 'This device could not open the source audio file.',
      'template-open-failed': 'Could not open the saved practice template. Try again.',
      'repeat-settings-save-failed': 'Could not save repeat settings. Try again.',
      'repeat-settings-list-stale': 'The repeat settings were saved, but the list could not be refreshed',
      'template-delete-failed': 'Could not delete the practice template.',
      'recording-recover-failed': 'Could not recover the interrupted recording.',
      'recording-discard-failed': 'Could not delete the interrupted recording.',
      'playback-start-failed': 'Could not start source playback.',
      'leave-recording-failed': 'Could not save the active local recording. Try again.',
      'queued-key': `Preparing key ${shift} · applies from the next repeat`,
      'queued-tempo': `Playback at ${tempo} speed will apply on the next repeat.`,
      'queued-range': 'The changed range will apply from the next repeat.',
      'practice-range-save-failed': 'Could not save the practice range, so it went back to the previous range. Try again.',
      'practice-range-list-stale': 'The practice range was saved, but the list could not be refreshed. It updates when you open the app again.',
      'template-delete-list-stale': 'The practice was deleted, but the list could not be refreshed. It updates when you open the app again.',
      'recording-discard-list-stale': 'The interrupted recording was deleted, but the list could not be refreshed. Reopen it in a moment.',
      'recovery-list-failed': 'Could not load the interrupted recordings. They are still on this device; reopen Practice notes to try again.',
      'settings-theme-save-failed': 'The theme was not saved and was set back. Try again.',
      'settings-language-save-failed': 'The language was not saved and was set back. Try again.',
      'settings-ad-consent-save-failed': 'The ad choice was not saved and was set back. Try again.',
      'settings-calibration-save-failed': 'The microphone calibration was not saved and was set back. Try again.',
      'settings-notation-save-failed': 'The note notation was not saved and was set back. Try again.',
      'settings-reference-display-save-failed': 'The reference note display was not saved and was set back. Try again.',
      'settings-save-failed': 'Your settings were not saved',
      'recording-storage-low': 'Recording needs at least 200 MB of free space on this device.',
      'template-source-missing': 'The saved song file could not be found. Create the template again with a new file.',
      'recording-delete-missing': 'The recording to delete could not be found. Check the recording list again.',
      'source-too-large': 'Song files must be 50 MB or smaller.',
      'source-too-long': 'Song files must be 10 minutes or shorter.',
      'segment-times-required': 'Enter both the start and end time of the range.',
      'segment-outside-source': 'Choose a range within the length of the song.',
      'segment-too-short': 'The practice range must be at least 0.5 seconds long.',
      'recording-format-unsupported': 'This device cannot make a playable audio-only local recording.',
      'recording-open-missing': 'This recording could not be found. It may have been deleted in another tab, so it was removed from the list.',
      'recording-open-unreadable': 'This recording cannot be played on this device. You can delete it from the list.',
      'recording-open-failed': 'Could not open the recording. Try again.',
      'section-too-short': 'A section must be at least 0.5 s long',
      'section-save-failed': 'Could not save the sections',
      'key-save-failed': 'Could not save the key, so it went back',
      'tempo-save-failed': 'Could not save the tempo, so it went back',
      'last-practice-save-failed': 'Could not save where to resume practice',
      'last-practice-read-failed': 'Could not read where to resume practice',
      'last-practiced-save-failed': 'Could not save when you last practiced',
      'reference-save-failed': 'Could not save the reference',
      'reference-analysis-failed': 'Could not build the reference',
      'reference-analysis-progress': `Building the reference ${percent}`,
      'take-list-failed': 'Could not load the takes',
      'song-add-list-stale': 'The song was added, but the list could not be refreshed',
      'song-rename-failed': 'Could not rename the song',
      'song-rename-list-stale': 'The song was renamed, but the list could not be refreshed',
      'range-open-save-failed': 'Could not save the section, so the song did not open',
      'song-preparing': 'Preparing the song…'
    },
    ja: {
      'microphone-recording': '録音するにはマイクの権限を許可してください。',
      'recording-generic': '録音・録画権限またはこのデバイスのローカルストレージを確認してください。',
      'recording-video-unsupported': '動画録画を利用できないため、音声のみで続行します。',
      'recording-camera-denied': 'カメラの権限がないため、音声のみで続行します。',
      'recording-camera-unavailable': 'カメラを利用できないため、音声のみで続行します。',
      'recording-write-failed': 'ローカル保存に失敗したため録音を停止しました。保存済みの部分はこのデバイスに残ります。',
      'source-open-failed': 'このデバイスで原曲ファイルを開けません。',
      'template-open-failed': '保存した練習テンプレートを開けません。再試行してください。',
      'repeat-settings-save-failed': '繰り返し設定を保存できませんでした。もう一度お試しください。',
      'repeat-settings-list-stale': '繰り返し設定を保存しましたが、一覧を更新できませんでした',
      'template-delete-failed': '練習テンプレートを削除できません。',
      'recording-recover-failed': '中断された録音・録画を復元できません。',
      'recording-discard-failed': '中断された録音・録画を削除できません。',
      'playback-start-failed': '原曲の再生を開始できません。',
      'leave-recording-failed': '進行中のローカル録音を保存できません。再試行してください。',
      'queued-key': `キー${shift}を準備中 · 次の反復から適用`,
      'queued-tempo': `${tempo}の速度は次の反復から適用されます。`,
      'queued-range': '変更した区間は次の反復から適用されます。',
      'practice-range-save-failed': '練習区間を保存できなかったため、前の区間に戻しました。もう一度お試しください。',
      'practice-range-list-stale': '練習区間は保存しましたが、一覧を更新できませんでした。アプリを開き直すと一覧が更新されます。',
      'template-delete-list-stale': '練習は削除しましたが、一覧を更新できませんでした。アプリを開き直すと一覧が更新されます。',
      'recording-discard-list-stale': '中断された録音・録画は削除しましたが、一覧を更新できませんでした。しばらくしてから開き直してください。',
      'recovery-list-failed': '中断された録音・録画の一覧を読み込めませんでした。録音・録画はこのデバイスに残っています。練習ノートを開き直してください。',
      'settings-theme-save-failed': 'テーマを保存できなかったため、元の設定に戻しました。もう一度お試しください。',
      'settings-language-save-failed': '言語を保存できなかったため、元の設定に戻しました。もう一度お試しください。',
      'settings-ad-consent-save-failed': '広告の選択を保存できなかったため、元の設定に戻しました。もう一度お試しください。',
      'settings-calibration-save-failed': 'マイク補正を保存できなかったため、元の値に戻しました。もう一度お試しください。',
      'settings-notation-save-failed': '音名の表記を保存できなかったため、元の値に戻しました。もう一度お試しください。',
      'settings-reference-display-save-failed': '基準音の表示を保存できなかったため、元の値に戻しました。もう一度お試しください。',
      'settings-save-failed': '設定を保存できませんでした',
      'recording-storage-low': '録音・録画を開始するには、このデバイスに200MB以上の空き容量が必要です。',
      'template-source-missing': '保存された原曲ファイルが見つかりません。新しいファイルでテンプレートを作り直してください。',
      'recording-delete-missing': '削除する録音・録画が見つかりません。録音・録画一覧をもう一度確認してください。',
      'source-too-large': '原曲ファイルは50MB以下のものだけ使用できます。',
      'source-too-long': '原曲ファイルは10分以下のものだけ使用できます。',
      'segment-times-required': '区間の開始時間と終了時間を両方入力してください。',
      'segment-outside-source': '区間は原曲の長さの範囲内で選んでください。',
      'segment-too-short': '練習区間は0.5秒以上にしてください。',
      'recording-format-unsupported': 'このデバイスは再生可能な音声のみのローカル録音に対応していません。',
      'recording-open-missing': 'この録音が見つかりません。別のタブで削除された可能性があるため、一覧から外しました。',
      'recording-open-unreadable': 'この録音はこのデバイスでは再生できません。一覧から削除できます。',
      'recording-open-failed': '録音を開けませんでした。もう一度お試しください。',
      'section-too-short': '区間は0.5秒以上にしてください',
      'section-save-failed': '区間を保存できませんでした',
      'key-save-failed': 'キーを保存できず、前のキーに戻しました',
      'tempo-save-failed': '速度を保存できず、前の速度に戻しました',
      'last-practice-save-failed': '続きから練習の情報を保存できませんでした',
      'last-practice-read-failed': '続きから練習の情報を読み込めませんでした',
      'last-practiced-save-failed': '最近の練習日時を保存できませんでした',
      'reference-save-failed': '基準を保存できませんでした',
      'reference-analysis-failed': '基準を作成できませんでした',
      'reference-analysis-progress': `基準を作成中 ${percent}`,
      'take-list-failed': 'テイクの一覧を読み込めませんでした',
      'song-add-list-stale': '曲を追加しましたが、一覧を更新できませんでした',
      'song-rename-failed': '名前を変更できませんでした',
      'song-rename-list-stale': '名前を変更しましたが、一覧を更新できませんでした',
      'range-open-save-failed': '区間を保存できなかったため、開きませんでした',
      'song-preparing': '曲を準備中…'
    },
    'zh-CN': {
      'microphone-recording': '允许麦克风权限后即可录音。',
      'recording-generic': '请检查录音/录像权限或此设备的本地存储空间。',
      'recording-video-unsupported': '无法使用视频录制，将继续仅录制音频。',
      'recording-camera-denied': '没有摄像头权限，将继续仅录制音频。',
      'recording-camera-unavailable': '摄像头不可用，将继续仅录制音频。',
      'recording-write-failed': '本地保存失败，录制已停止。已保存的部分仍保留在此设备上。',
      'source-open-failed': '此设备无法打开原曲文件。',
      'template-open-failed': '无法打开已保存的练习模板，请重试。',
      'repeat-settings-save-failed': '无法保存重复设置，请重试。',
      'repeat-settings-list-stale': '已保存重复设置，但无法刷新列表',
      'template-delete-failed': '无法删除练习模板。',
      'recording-recover-failed': '无法恢复中断的录音/录像。',
      'recording-discard-failed': '无法删除中断的录音/录像。',
      'playback-start-failed': '无法开始原曲播放。',
      'leave-recording-failed': '无法保存正在进行的本地录音，请重试。',
      'queued-key': `正在准备 ${shift} 调 · 下一次重复起应用`,
      'queued-tempo': `${tempo} 速度将在下一次重复时应用。`,
      'queued-range': '更改后的区间将从下一次重复开始应用。',
      'practice-range-save-failed': '无法保存练习区间，已恢复为之前的区间。请重试。',
      'practice-range-list-stale': '练习区间已保存，但无法刷新列表。重新打开应用后列表会更新。',
      'template-delete-list-stale': '练习已删除，但无法刷新列表。重新打开应用后列表会更新。',
      'recording-discard-list-stale': '中断的录音/录像已删除，但无法刷新列表。请稍后重新打开。',
      'recovery-list-failed': '无法加载中断的录音/录像列表。录音/录像仍保留在此设备上，请重新打开练习笔记。',
      'settings-theme-save-failed': '无法保存主题，已恢复为之前的设置。请重试。',
      'settings-language-save-failed': '无法保存语言，已恢复为之前的设置。请重试。',
      'settings-ad-consent-save-failed': '无法保存广告选择，已恢复为之前的设置。请重试。',
      'settings-calibration-save-failed': '无法保存麦克风校准，已恢复为之前的值。请重试。',
      'settings-notation-save-failed': '无法保存音名记法，已恢复为之前的值。请重试。',
      'settings-reference-display-save-failed': '无法保存参考音显示设置，已恢复为之前的值。请重试。',
      'settings-save-failed': '无法保存设置',
      'recording-storage-low': '开始录音/录像需要此设备至少有 200MB 可用空间。',
      'template-source-missing': '找不到已保存的原曲文件。请使用新文件重新创建模板。',
      'recording-delete-missing': '找不到要删除的录音/录像。请再次检查录音/录像列表。',
      'source-too-large': '原曲文件不能超过 50MB。',
      'source-too-long': '原曲文件不能超过 10 分钟。',
      'segment-times-required': '请同时输入区间的开始时间和结束时间。',
      'segment-outside-source': '请在原曲长度范围内选择区间。',
      'segment-too-short': '练习区间至少需要 0.5 秒。',
      'recording-format-unsupported': '此设备不支持可播放的纯音频本地录音。',
      'recording-open-missing': '找不到此录音。它可能已在其他标签页中删除，因此已从列表中移除。',
      'recording-open-unreadable': '此录音无法在此设备上播放。你可以从列表中删除它。',
      'recording-open-failed': '无法打开录音。请重试。',
      'section-too-short': '片段需至少 0.5 秒',
      'section-save-failed': '无法保存片段',
      'key-save-failed': '无法保存调，已恢复为之前的调',
      'tempo-save-failed': '无法保存速度，已恢复为之前的速度',
      'last-practice-save-failed': '无法保存继续练习的信息',
      'last-practice-read-failed': '无法读取继续练习的信息',
      'last-practiced-save-failed': '无法保存最近练习时间',
      'reference-save-failed': '无法保存参考',
      'reference-analysis-failed': '无法生成参考',
      'reference-analysis-progress': `正在生成参考 ${percent}`,
      'take-list-failed': '无法加载录音/录像列表',
      'song-add-list-stale': '已添加歌曲，但无法刷新列表',
      'song-rename-failed': '无法重命名歌曲',
      'song-rename-list-stale': '已重命名，但无法刷新列表',
      'range-open-save-failed': '无法保存片段，因此未打开',
      'song-preparing': '正在准备歌曲…'
    },
    'zh-TW': {
      'microphone-recording': '允許麥克風權限後即可錄音。',
      'recording-generic': '請檢查錄音/錄影權限或此裝置的本機儲存空間。',
      'recording-video-unsupported': '無法使用影片錄製，將繼續僅錄製音訊。',
      'recording-camera-denied': '沒有相機權限，將繼續僅錄製音訊。',
      'recording-camera-unavailable': '相機無法使用，將繼續僅錄製音訊。',
      'recording-write-failed': '本機儲存失敗，錄音已停止。已儲存的部分仍保留在此裝置上。',
      'source-open-failed': '此裝置無法開啟原曲檔案。',
      'template-open-failed': '無法開啟已儲存的練習範本，請再試一次。',
      'repeat-settings-save-failed': '無法儲存重複設定，請再試一次。',
      'repeat-settings-list-stale': '已儲存重複設定，但無法重新整理清單',
      'template-delete-failed': '無法刪除練習範本。',
      'recording-recover-failed': '無法復原中斷的錄音/錄影。',
      'recording-discard-failed': '無法刪除中斷的錄音/錄影。',
      'playback-start-failed': '無法開始原曲播放。',
      'leave-recording-failed': '無法儲存正在進行的本機錄音，請再試一次。',
      'queued-key': `正在準備 ${shift} 調 · 下一次重複起套用`,
      'queued-tempo': `${tempo} 速度將在下一次重複時套用。`,
      'queued-range': '變更後的區間將從下一次重複開始套用。',
      'practice-range-save-failed': '無法儲存練習區間，已恢復為先前的區間。請再試一次。',
      'practice-range-list-stale': '練習區間已儲存，但無法重新整理清單。重新開啟應用程式後清單會更新。',
      'template-delete-list-stale': '練習已刪除，但無法重新整理清單。重新開啟應用程式後清單會更新。',
      'recording-discard-list-stale': '中斷的錄音/錄影已刪除，但無法重新整理清單。請稍後再開啟。',
      'recovery-list-failed': '無法載入中斷的錄音/錄影清單。錄音/錄影仍保留在此裝置上，請重新開啟練習筆記。',
      'settings-theme-save-failed': '無法儲存主題，已恢復為先前的設定。請再試一次。',
      'settings-language-save-failed': '無法儲存語言，已恢復為先前的設定。請再試一次。',
      'settings-ad-consent-save-failed': '無法儲存廣告選擇，已恢復為先前的設定。請再試一次。',
      'settings-calibration-save-failed': '無法儲存麥克風校正，已恢復為先前的值。請再試一次。',
      'settings-notation-save-failed': '無法儲存音名記法，已恢復為先前的值。請再試一次。',
      'settings-reference-display-save-failed': '無法儲存參考音顯示設定，已恢復為先前的值。請再試一次。',
      'settings-save-failed': '無法儲存設定',
      'recording-storage-low': '開始錄音/錄影需要此裝置至少有 200MB 可用空間。',
      'template-source-missing': '找不到已儲存的原曲檔案。請使用新檔案重新建立範本。',
      'recording-delete-missing': '找不到要刪除的錄音/錄影。請再次檢查錄音/錄影清單。',
      'source-too-large': '原曲檔案不能超過 50MB。',
      'source-too-long': '原曲檔案不能超過 10 分鐘。',
      'segment-times-required': '請同時輸入區間的開始時間與結束時間。',
      'segment-outside-source': '請在原曲長度範圍內選擇區間。',
      'segment-too-short': '練習區間至少需要 0.5 秒。',
      'recording-format-unsupported': '此裝置不支援可播放的純音訊本機錄音。',
      'recording-open-missing': '找不到此錄音。它可能已在其他分頁中刪除，因此已從清單中移除。',
      'recording-open-unreadable': '此錄音無法在此裝置上播放。你可以從清單中刪除它。',
      'recording-open-failed': '無法開啟錄音。請再試一次。',
      'section-too-short': '片段需至少 0.5 秒',
      'section-save-failed': '無法儲存片段',
      'key-save-failed': '無法儲存調，已恢復為先前的調',
      'tempo-save-failed': '無法儲存速度，已恢復為先前的速度',
      'last-practice-save-failed': '無法儲存繼續練習的資訊',
      'last-practice-read-failed': '無法讀取繼續練習的資訊',
      'last-practiced-save-failed': '無法儲存最近練習時間',
      'reference-save-failed': '無法儲存參考',
      'reference-analysis-failed': '無法產生參考',
      'reference-analysis-progress': `正在產生參考 ${percent}`,
      'take-list-failed': '無法載入錄音/錄影清單',
      'song-add-list-stale': '已新增歌曲，但無法重新整理清單',
      'song-rename-failed': '無法重新命名歌曲',
      'song-rename-list-stale': '已重新命名，但無法重新整理清單',
      'range-open-save-failed': '無法儲存片段，因此未開啟',
      'song-preparing': '正在準備歌曲…'
    },
    es: {
      'microphone-recording': 'Permite el acceso al micrófono para grabar.',
      'recording-generic': 'Revisa el permiso de grabación o el almacenamiento local de este dispositivo.',
      'recording-video-unsupported': 'La grabación de vídeo no está disponible. Se continuará solo con audio.',
      'recording-camera-denied': 'No se pudo acceder a la cámara. Se continuará solo con audio.',
      'recording-camera-unavailable': 'La cámara no está disponible. Se continuará solo con audio.',
      'recording-write-failed': 'La grabación se detuvo porque falló el guardado local. La parte guardada permanece en este dispositivo.',
      'source-open-failed': 'Este dispositivo no pudo abrir el archivo de audio.',
      'template-open-failed': 'No se pudo abrir la plantilla de práctica guardada. Inténtalo de nuevo.',
      'repeat-settings-save-failed': 'No se pudo guardar la configuración de repetición. Inténtalo de nuevo.',
      'repeat-settings-list-stale': 'Se guardó la configuración de repetición, pero no se pudo actualizar la lista',
      'template-delete-failed': 'No se pudo eliminar la plantilla de práctica.',
      'recording-recover-failed': 'No se pudo recuperar la grabación interrumpida.',
      'recording-discard-failed': 'No se pudo eliminar la grabación interrumpida.',
      'playback-start-failed': 'No se pudo iniciar la reproducción.',
      'leave-recording-failed': 'No se pudo guardar la grabación local activa. Inténtalo de nuevo.',
      'queued-key': `Preparando tono ${shift} · próxima repetición`,
      'queued-tempo': `La velocidad de ${tempo} se aplicará en la siguiente repetición.`,
      'queued-range': 'El tramo cambiado se aplicará desde la siguiente repetición.',
      'practice-range-save-failed': 'No se pudo guardar el tramo de práctica, así que volvió al tramo anterior. Inténtalo de nuevo.',
      'practice-range-list-stale': 'El tramo de práctica se guardó, pero no se pudo actualizar la lista. Se actualizará cuando vuelvas a abrir la aplicación.',
      'template-delete-list-stale': 'La práctica se eliminó, pero no se pudo actualizar la lista. Se actualizará cuando vuelvas a abrir la aplicación.',
      'recording-discard-list-stale': 'La grabación interrumpida se eliminó, pero no se pudo actualizar la lista. Vuelve a abrirla en un momento.',
      'recovery-list-failed': 'No se pudieron cargar las grabaciones interrumpidas. Siguen en este dispositivo; vuelve a abrir las notas de práctica para intentarlo de nuevo.',
      'settings-theme-save-failed': 'No se guardó el tema y se restableció el anterior. Inténtalo de nuevo.',
      'settings-language-save-failed': 'No se guardó el idioma y se restableció el anterior. Inténtalo de nuevo.',
      'settings-ad-consent-save-failed': 'No se guardó la elección de anuncios y se restableció la anterior. Inténtalo de nuevo.',
      'settings-calibration-save-failed': 'No se guardó la calibración del micrófono y se restableció el valor anterior. Inténtalo de nuevo.',
      'settings-notation-save-failed': 'No se guardó la notación de las notas y se restableció el valor anterior. Inténtalo de nuevo.',
      'settings-reference-display-save-failed': 'No se guardó la visualización de la referencia y se restableció el valor anterior. Inténtalo de nuevo.',
      'settings-save-failed': 'No se guardó la configuración',
      'recording-storage-low': 'Para grabar, este dispositivo necesita al menos 200 MB de espacio libre.',
      'template-source-missing': 'No se encontró el archivo de origen guardado. Vuelve a crear la plantilla con un archivo nuevo.',
      'recording-delete-missing': 'No se encontró la grabación que quieres eliminar. Vuelve a revisar la lista de grabaciones.',
      'source-too-large': 'El archivo de origen debe ocupar 50 MB o menos.',
      'source-too-long': 'El archivo de origen debe durar 10 minutos o menos.',
      'segment-times-required': 'Introduce la hora de inicio y la de fin del tramo.',
      'segment-outside-source': 'Elige un tramo dentro de la duración de la canción.',
      'segment-too-short': 'El tramo de práctica debe durar al menos 0,5 segundos.',
      'recording-format-unsupported': 'Este dispositivo no puede hacer una grabación local solo de audio que se pueda reproducir.',
      'recording-open-missing': 'No se encontró esta grabación. Es posible que se haya eliminado en otra pestaña, así que se quitó de la lista.',
      'recording-open-unreadable': 'Esta grabación no se puede reproducir en este dispositivo. Puedes eliminarla de la lista.',
      'recording-open-failed': 'No se pudo abrir la grabación. Inténtalo de nuevo.',
      'section-too-short': 'El tramo debe durar al menos 0,5 s',
      'section-save-failed': 'No se pudieron guardar los tramos',
      'key-save-failed': 'No se pudo guardar el tono; volvió al anterior',
      'tempo-save-failed': 'No se pudo guardar la velocidad; volvió a la anterior',
      'last-practice-save-failed': 'No se pudo guardar dónde seguir practicando',
      'last-practice-read-failed': 'No se pudo leer dónde seguir practicando',
      'last-practiced-save-failed': 'No se pudo guardar cuándo practicaste por última vez',
      'reference-save-failed': 'No se pudo guardar la referencia',
      'reference-analysis-failed': 'No se pudo crear la referencia',
      'reference-analysis-progress': `Creando la referencia ${percent}`,
      'take-list-failed': 'No se pudieron cargar las tomas',
      'song-add-list-stale': 'Se añadió la canción, pero no se pudo actualizar la lista',
      'song-rename-failed': 'No se pudo cambiar el nombre',
      'song-rename-list-stale': 'Se cambió el nombre, pero no se pudo actualizar la lista',
      'range-open-save-failed': 'No se pudo guardar el tramo, así que no se abrió',
      'song-preparing': 'Preparando la canción…'
    }
  };
  return (parameters.video ? videoUiFeedbackMessages[locale][key] : undefined) ?? messages[locale][key];
}

/**
 * The messages about one recording that has video, which say "녹화" (redesign §6 녹음·녹화 문구 개정); a message left out
 * is the same for both kinds. English and Spanish name both with one word, so they have none.
 */
const videoUiFeedbackMessages: Record<AppLocale, Partial<Record<UiFeedbackMessageKey, string>>> = {
  ko: {
    'recording-open-missing': '이 녹화를 찾을 수 없습니다. 다른 탭에서 삭제되었을 수 있어 목록에서 뺐습니다.',
    'recording-open-unreadable': '이 녹화는 이 기기에서 재생할 수 없습니다. 목록에서 삭제할 수 있습니다.',
    'recording-open-failed': '녹화를 열지 못했습니다. 다시 시도하세요.'
  },
  en: {},
  ja: {
    'recording-open-missing': 'この録画が見つかりません。別のタブで削除された可能性があるため、一覧から外しました。',
    'recording-open-unreadable': 'この録画はこのデバイスでは再生できません。一覧から削除できます。',
    'recording-open-failed': '録画を開けませんでした。もう一度お試しください。'
  },
  'zh-CN': {
    'recording-open-missing': '找不到此录像。它可能已在其他标签页中删除，因此已从列表中移除。',
    'recording-open-unreadable': '此录像无法在此设备上播放。你可以从列表中删除它。',
    'recording-open-failed': '无法打开录像。请重试。'
  },
  'zh-TW': {
    'recording-open-missing': '找不到此錄影。它可能已在其他分頁中刪除，因此已從清單中移除。',
    'recording-open-unreadable': '此錄影無法在此裝置上播放。你可以從清單中刪除它。',
    'recording-open-failed': '無法開啟錄影。請再試一次。'
  },
  es: {}
};

// Korean source copy rendered by the app shell. Korean is the source locale:
// non-Korean locales are produced from these strings by localizeRenderedCopy
// (DOM walker) or by the parameterized label helpers below.
export const appSourceCopy = {
  unitRepeats: '회',
  unitSeconds: '초',
  launchKicker: '로컬 보컬 연습',
  launchTitle: '연습을 시작합니다.',
  launchPrivacy: '원곡, 목소리, 녹음·녹화는 이 기기 밖으로 전송하지 않습니다.',
  adFrameLabel: '광고',
  startPracticeAction: '연습 시작',
  settings: '설정',
  practiceNotes: '연습 노트',
  keyLabel: '키',
  deleteAction: '삭제',
  repeatLabel: '반복',
  restBeforeRepeatLabel: '반복 전 휴식',
  lowerKeyAction: '키 한 반음 낮춤',
  raiseKeyAction: '키 한 반음 높임',
  originalKey: '원키',
  semitoneUnit: '반음',
  playbackTempoControls: '재생 속도 조절',
  slowerTempoAction: '재생 속도 낮춤',
  fasterTempoAction: '재생 속도 높임',
  originalTempo: '원래 속도',
  fewerRepeatsAction: '반복 줄이기',
  moreRepeatsAction: '반복 늘리기',
  shorterRestAction: '휴식 줄이기',
  longerRestAction: '휴식 늘리기',
  lowerHighNoteAction: '연습 최고음 낮춤',
  higherHighNoteAction: '연습 최고음 높임',
  autoValue: '자동',
  practiceRangeLegend: '연습 구간',
  practiceRangeStartLabel: '구간 시작',
  practiceRangeEndLabel: '구간 끝',
  rangeStartEarlierAction: '구간 시작을 0.1초 앞으로',
  rangeStartLaterAction: '구간 시작을 0.1초 뒤로',
  rangeEndEarlierAction: '구간 끝을 0.1초 앞으로',
  rangeEndLaterAction: '구간 끝을 0.1초 뒤로',
  rangeEarlierStep: '−0.1초',
  rangeLaterStep: '+0.1초',
  tempoLabel: '속도',
  endPracticeAction: '연습 끝내기',
  pause: '일시정지',
  resume: '이어 재생',
  play: '재생',
  currentKeyControls: '현재 키 조절',
  playReferenceAction: '기준음 재생',
  waiting: '대기',
  notDetected: '감지 전',
  waitingForInput: '입력 대기',
  analysingPitch: '음높이 분석 중',
  nearlyInTune: '거의 맞음',
  slightlySharp: '조금 높음',
  slightlyFlat: '조금 낮음',
  fullPracticeRange: '이번 연습 전체 음역',
  rangeConnector: '부터',
  lockChartHeightLegend: '그래프 높이 고정',
  practiceHighNoteSelectLabel: '연습 최고음',
  autoAdjustOption: '자동 조절',
  viewportAutoStatus: '현재 음에 맞춰 자동으로 움직입니다.',
  chartTopLabel: '그래프 상단',
  chartTopLockedSuffix: '에 고정됩니다.',
  recordingModeLegend: '녹음·녹화 방식',
  voicePlusPitchOption: '음성 + 피치',
  includeCameraOption: '카메라 포함',
  audioModeHint: '기본: 내 목소리와 큰 피치 그래프를 저장합니다.',
  cameraModeHint: '카메라 영상과 목소리, 피치 오버레이를 함께 저장합니다.',
  saveRecordingAction: '녹음 저장',
  startRecordingAction: '녹음 시작',
  turnRecordingOnAction: '녹음 켜기',
  turnRecordingOffAction: '녹음 끄기',
  saveRecordingVideoAction: '녹화 저장',
  startRecordingVideoAction: '녹화 시작',
  turnRecordingOnVideoAction: '녹화 켜기',
  turnRecordingOffVideoAction: '녹화 끄기',
  repeatSettingsLegend: '반복 설정',
  repeatSettingsHint: '재생 중 변경한 설정은 현재 구간을 끝까지 재생한 뒤, 다음 반복부터 적용됩니다.',
  restLabel: '휴식',
  recordingNoticeKicker: '로컬 녹음 안내',
  headphonesQuestion: '이어폰을 사용하고 있나요?',
  headphonesBody: '원곡 소리가 스피커에서 마이크로 들어가면 녹음에 섞일 수 있습니다. 녹음에는 내 목소리와 피치 화면만 저장되며, 원곡은 포함되지 않습니다.',
  cancelAction: '취소',
  localVideoRecordingAria: '로컬 비디오 녹화',
  localAudioRecordingAria: '로컬 오디오 녹음',
  deleteRecoveredOriginalAction: '복구 원본 삭제',
  practiceResultHeader: '연습 결과',
  cameraPitchResultKicker: '카메라와 피치 결과',
  audioOnlyResultKicker: '오디오 전용 결과',
  resultTitle: '방금 부른 흐름',
  resultVideoIntro: '카메라 영상, 목소리, 피치 오버레이를 이 기기에 저장하고 재생 준비를 확인합니다.',
  resultAudioIntro: '카메라를 허용하지 않아 목소리와 피치 정보를 이 기기에 저장하고 재생 준비를 확인합니다.',
  exportAsFileAction: '파일로 내보내기',
  verifyingResultMessage: '결과 재생을 확인하는 중입니다.',
  myPitchHistory: '내 피치 기록',
  pitchOverTime: '시간에 따른 음정',
  recordedPitchAria: '녹음된 내 피치 변화',
  detectedRange: '감지 음역',
  resultPlayable: '이 기기에서 재생할 수 있는 결과입니다.',
  resultPreviewUnavailable: '이 결과는 이 기기에서 미리 재생할 수 없습니다. 파일로 내보내기를 시도하거나 결과를 삭제하지 말고 보관하세요.',
  exportUnavailable: '이 기기에서 결과 파일을 내보낼 수 없습니다. 녹음·녹화는 이 기기에 그대로 남아 있습니다.',
  exportShared: '공유 시트를 열었습니다.',
  exportDownloadStarted: '파일 다운로드를 시작했습니다.',
  deleteLocalFileKicker: '로컬 파일 삭제',
  deleteTemplateTitle: '이 연습을 삭제할까요?',
  deleteTemplateBody: '템플릿과 이 기기에 저장된 원곡 파일이 삭제됩니다. 이 곡의 녹음·녹화도 함께 삭제됩니다.',
  deleteLocalRecordingKicker: '로컬 녹음 삭제',
  deleteRecordingTitle: '녹음 결과를 삭제할까요?',
  deleteRecordingBody: '이 녹음과 피치 기록은 이 기기에서 삭제되며 되돌릴 수 없습니다.',
  deleteVideoRecordingKicker: '로컬 녹화 삭제',
  deleteVideoRecordingTitle: '녹화 결과를 삭제할까요?',
  deleteVideoRecordingBody: '이 녹화와 피치 기록은 이 기기에서 삭제되며 되돌릴 수 없습니다.',
  safeRecoveryKicker: '안전 복구',
  interruptedRecordings: '중단된 녹음·녹화',
  recoveryIntro: '녹음·녹화가 정상 종료되지 않았습니다. 남아 있는 부분을 먼저 확인하거나 직접 삭제할 수 있습니다.',
  videoLabel: '영상',
  audioLabel: '오디오',
  recoverAction: '복구',
  languageLegend: '언어',
  deviceLanguageOption: '기기 언어',
  koreanLanguageName: '한국어',
  themeLegend: '테마 선택',
  themeSystem: '시스템',
  themeLight: '라이트',
  themeDark: '다크',
  microphoneCalibrationLegend: '마이크 기준 보정',
  microphoneCalibrationHint: '기준음과 표시 음정이 다를 때만 조절하세요. 이 값은 내 피치 표시에만 적용됩니다.',
  calibrationValueLabel: '보정값',
  microphoneCalibrationAria: '마이크 기준 보정 cents',
  launchAdLegend: '첫 실행 광고',
  launchAdHint: '허용해도 광고는 앱을 열 때 한 번만 표시되며, 연습 기능에는 영향을 주지 않습니다.',
  launchAdChoiceAria: '첫 실행 광고 선택',
  allowOption: '허용',
  declineOption: '허용 안 함',
  localProcessingTitle: '로컬 처리',
  localProcessingHint: '업로드한 원곡, 녹음·녹화, 피치 기록은 이 기기의 저장 공간에만 남습니다.',
  newSongPracticeName: '새 노래 연습',
} as const;

export interface WarmupNameParts {
  startNote: string;
  highestNote: string;
  stepDegrees: number;
  direction: 'up' | 'down' | 'up-down';
}

/** The default name of a warm-up, composed in the locale active when it is created. */
export function warmupDefaultName(locale: AppLocale, parts: WarmupNameParts): string {
  const range = `${parts.startNote}–${parts.highestNote}`;
  const step = parts.stepDegrees;
  const words: Record<AppLocale, { scale: string; step: string; direction: Record<WarmupNameParts['direction'], string> }> = {
    ko: { scale: '피아노 스케일', step: `${step}도`, direction: { up: '상행', down: '하행', 'up-down': '왕복' } },
    en: {
      scale: 'Piano scale',
      step: ({ 2: 'by 2nds', 3: 'by 3rds', 4: 'by 4ths', 5: 'by 5ths', 8: 'by octaves' } as Record<number, string>)[step] ?? `by steps of ${step}`,
      direction: { up: 'ascending', down: 'descending', 'up-down': 'up and down' }
    },
    ja: { scale: 'ピアノスケール', step: `${step}度`, direction: { up: '上行', down: '下行', 'up-down': '往復' } },
    'zh-CN': { scale: '钢琴音阶', step: `${step}度`, direction: { up: '上行', down: '下行', 'up-down': '往返' } },
    'zh-TW': { scale: '鋼琴音階', step: `${step}度`, direction: { up: '上行', down: '下行', 'up-down': '往返' } },
    es: {
      scale: 'Escala de piano',
      step: ({ 2: 'por segundas', 3: 'por terceras', 4: 'por cuartas', 5: 'por quintas', 8: 'por octavas' } as Record<number, string>)[step] ?? `por intervalos de ${step}`,
      direction: { up: 'ascendente', down: 'descendente', 'up-down': 'ida y vuelta' }
    }
  };
  const copy = words[locale];
  return `${copy.scale} · ${range} · ${copy.step} · ${copy.direction[parts.direction]}`;
}

/** The name of a song added from a file whose name leaves nothing (redesign §4 R1-4 곡 추가). */
export function newSongName(locale: AppLocale): string {
  const names: Record<AppLocale, string> = {
    ko: '새 곡',
    en: 'New song',
    ja: '新しい曲',
    'zh-CN': '新歌曲',
    'zh-TW': '新歌曲',
    es: 'Canción nueva'
  };
  return names[locale];
}

const youtubeVideoNames: Record<AppLocale, string> = {
  ko: 'YouTube 영상',
  en: 'YouTube video',
  ja: 'YouTube動画',
  'zh-CN': 'YouTube 视频',
  'zh-TW': 'YouTube 影片',
  es: 'Vídeo de YouTube'
};

/** The name of a YouTube song whose title could not be read (redesign §7 R2-1 제목). */
export function youtubeVideoName(locale: AppLocale): string {
  return youtubeVideoNames[locale];
}

/** That name in all six languages: a song still named so was not renamed by the student. */
export const YOUTUBE_VIDEO_NAMES: readonly string[] = APP_LOCALES.map((locale) => youtubeVideoNames[locale]);

/** The name of the built-in warm-up (redesign §4 R1-4 목 풀기 시작). */
export function builtinWarmupName(locale: AppLocale): string {
  const names: Record<AppLocale, string> = {
    ko: '기본 목 풀기',
    en: 'Basic warm-up',
    ja: '基本のウォームアップ',
    'zh-CN': '基础热身',
    'zh-TW': '基礎暖身',
    es: 'Calentamiento básico'
  };
  return names[locale];
}

/** The copy of the tabs, Home (S2), My songs (S7), the add-song sheet (S3) and free sing (redesign §4 R1-4). */
export interface LibraryCopy {
  tabBarLabel: string;
  homeTab: string;
  mySongsTab: string;
  historyTab: string;
  homeTitle: string;
  settingsAction: string;
  resumeTitle: string;
  resumeAction: string;
  resumeEmpty: string;
  /** The key of a song: the original key, or the shift with its sign. */
  keySummary(semitoneShift: number): string;
  tempoSummary(percent: number): string;
  newStartTitle: string;
  fileTile: string;
  warmupTile: string;
  freeSingTile: string;
  recentTitle: string;
  seeAll: string;
  openSong(name: string): string;
  fileBadge: string;
  sectionCount(count: number): string;
  takeCount(count: number): string;
  /** The take count when the takes could not be read: never 0. */
  takeCountUnknown: string;
  /** The My songs title, and the line beside it with the song count and the order (redesign §4 S7). */
  mySongsTitle: string;
  mySongsMeta(count: number): string;
  addSong: string;
  pickFile: string;
  mySongsEmpty: string;
  sectionsTitle: string;
  noSections: string;
  wholeSongAction: string;
  takesTitle: string;
  noTakes: string;
  takeAudio: string;
  takeVideo: string;
  renameAction: string;
  renameLabel: string;
  deleteAction: string;
  warmupGroupTitle: string;
  today: string;
  yesterday: string;
  daysAgo(days: number): string;
  neverPractised: string;
  freeSingTitle: string;
  rerunReference: string;
}

// The plural category of a count in the languages that inflect it (English, Spanish).
const pluralOf = (locale: AppLocale, count: number) => new Intl.PluralRules(locale).select(count);
const signedShift = (semitoneShift: number) => `${semitoneShift > 0 ? '+' : '−'}${Math.abs(semitoneShift)}`;

const libraryMessages: Record<AppLocale, LibraryCopy> = {
  ko: {
    tabBarLabel: '주요 화면',
    homeTab: '홈',
    mySongsTab: '내 곡',
    historyTab: '기록',
    homeTitle: '오늘의 연습',
    settingsAction: '설정',
    resumeTitle: '이어서 연습',
    resumeAction: '이어서 부르기',
    resumeEmpty: '곡을 추가하거나 그냥 불러 보세요',
    keySummary: (shift) => (shift === 0 ? '원키' : `키 ${signedShift(shift)}`),
    tempoSummary: (percent) => `속도 ${percent}%`,
    newStartTitle: '새로 시작',
    fileTile: '내 파일',
    warmupTile: '목 풀기',
    freeSingTile: '그냥 불러 보기',
    recentTitle: '최근 곡',
    seeAll: '전체 보기',
    openSong: (name) => `${name} 열기`,
    fileBadge: '파일',
    sectionCount: (count) => `구간 ${count}개`,
    takeCount: (count) => `테이크 ${count}개`,
    takeCountUnknown: '테이크 —',
    mySongsTitle: '내 곡',
    mySongsMeta: (count) => `${count}곡 · 최근 연습 순`,
    addSong: '곡 추가',
    pickFile: '내 파일 고르기',
    mySongsEmpty: '아직 곡이 없어요. +를 눌러 곡을 추가하세요.',
    sectionsTitle: '구간',
    noSections: '저장한 구간이 없어요',
    wholeSongAction: '곡 전체로 연습',
    takesTitle: '테이크',
    noTakes: '아직 테이크가 없어요',
    takeAudio: '오디오',
    takeVideo: '영상',
    renameAction: '이름 바꾸기',
    renameLabel: '곡 이름',
    deleteAction: '지우기',
    warmupGroupTitle: '목 풀기',
    today: '오늘',
    yesterday: '어제',
    daysAgo: (days) => `${days}일 전`,
    neverPractised: '연습 전',
    freeSingTitle: '그냥 불러 보기',
    rerunReference: '기준 다시 만들기'
  },
  en: {
    tabBarLabel: 'Main screens',
    homeTab: 'Home',
    mySongsTab: 'My songs',
    historyTab: 'History',
    homeTitle: "Today's practice",
    settingsAction: 'Settings',
    resumeTitle: 'Continue practice',
    resumeAction: 'Keep singing',
    resumeEmpty: 'Add a song, or just sing.',
    keySummary: (shift) => (shift === 0 ? 'Original key' : `Key ${signedShift(shift)}`),
    tempoSummary: (percent) => `Tempo ${percent}%`,
    newStartTitle: 'Start something new',
    fileTile: 'My file',
    warmupTile: 'Warm up',
    freeSingTile: 'Just sing',
    recentTitle: 'Recent songs',
    seeAll: 'See all',
    openSong: (name) => `Open ${name}`,
    fileBadge: 'File',
    sectionCount: (count) => `${count} ${pluralOf('en', count) === 'one' ? 'section' : 'sections'}`,
    takeCount: (count) => `${count} ${pluralOf('en', count) === 'one' ? 'take' : 'takes'}`,
    takeCountUnknown: '— takes',
    mySongsTitle: 'My songs',
    mySongsMeta: (count) => `${count} · recent`,
    addSong: 'Add song',
    pickFile: 'Choose my file',
    mySongsEmpty: 'No songs yet. Tap + to add one.',
    sectionsTitle: 'Sections',
    noSections: 'No saved sections',
    wholeSongAction: 'Practise the whole song',
    takesTitle: 'Takes',
    noTakes: 'No takes yet',
    takeAudio: 'Audio',
    takeVideo: 'Video',
    renameAction: 'Rename',
    renameLabel: 'Song name',
    deleteAction: 'Delete',
    warmupGroupTitle: 'Warm-ups',
    today: 'Today',
    yesterday: 'Yesterday',
    daysAgo: (days) => `${days} days ago`,
    neverPractised: 'Not practised yet',
    freeSingTitle: 'Just sing',
    rerunReference: 'Build the reference again'
  },
  ja: {
    tabBarLabel: 'メイン画面',
    homeTab: 'ホーム',
    mySongsTab: '自分の曲',
    historyTab: '記録',
    homeTitle: '今日の練習',
    settingsAction: '設定',
    resumeTitle: '続きから練習',
    resumeAction: '続きを歌う',
    resumeEmpty: '曲を追加するか、そのまま歌ってみましょう',
    keySummary: (shift) => (shift === 0 ? '原曲キー' : `キー ${signedShift(shift)}`),
    tempoSummary: (percent) => `テンポ ${percent}%`,
    newStartTitle: '新しく始める',
    fileTile: '自分のファイル',
    warmupTile: 'ウォームアップ',
    freeSingTile: '自由に歌う',
    recentTitle: '最近の曲',
    seeAll: 'すべて表示',
    openSong: (name) => `${name}を開く`,
    fileBadge: 'ファイル',
    sectionCount: (count) => `区間${count}個`,
    takeCount: (count) => `テイク${count}件`,
    takeCountUnknown: 'テイク—件',
    mySongsTitle: '自分の曲',
    mySongsMeta: (count) => `${count}曲 · 最近順`,
    addSong: '曲を追加',
    pickFile: '自分のファイルを選ぶ',
    mySongsEmpty: 'まだ曲がありません。＋を押して曲を追加しましょう。',
    sectionsTitle: '区間',
    noSections: '保存した区間はありません',
    wholeSongAction: '曲全体で練習',
    takesTitle: 'テイク',
    noTakes: 'まだテイクはありません',
    takeAudio: '音声',
    takeVideo: '動画',
    renameAction: '名前を変更',
    renameLabel: '曲名',
    deleteAction: '削除',
    warmupGroupTitle: 'ウォームアップ',
    today: '今日',
    yesterday: '昨日',
    daysAgo: (days) => `${days}日前`,
    neverPractised: '未練習',
    freeSingTitle: '自由に歌う',
    rerunReference: '基準を作り直す'
  },
  'zh-CN': {
    tabBarLabel: '主要页面',
    homeTab: '首页',
    mySongsTab: '我的歌曲',
    historyTab: '记录',
    homeTitle: '今日练习',
    settingsAction: '设置',
    resumeTitle: '继续练习',
    resumeAction: '继续演唱',
    resumeEmpty: '添加一首歌，或直接开唱',
    keySummary: (shift) => (shift === 0 ? '原调' : `变调 ${signedShift(shift)}`),
    tempoSummary: (percent) => `速度 ${percent}%`,
    newStartTitle: '开始新练习',
    fileTile: '我的文件',
    warmupTile: '热身',
    freeSingTile: '自由演唱',
    recentTitle: '最近的歌曲',
    seeAll: '查看全部',
    openSong: (name) => `打开 ${name}`,
    fileBadge: '文件',
    sectionCount: (count) => `${count} 个片段`,
    takeCount: (count) => `${count} 条录音/录像`,
    takeCountUnknown: '— 条录音/录像',
    mySongsTitle: '我的歌曲',
    mySongsMeta: (count) => `${count} 首 · 最近练习`,
    addSong: '添加歌曲',
    pickFile: '选择我的文件',
    mySongsEmpty: '还没有歌曲。点 + 添加歌曲。',
    sectionsTitle: '片段',
    noSections: '没有保存的片段',
    wholeSongAction: '练习整首歌',
    takesTitle: '录音/录像',
    noTakes: '还没有录音/录像',
    takeAudio: '音频',
    takeVideo: '视频',
    renameAction: '重命名',
    renameLabel: '歌曲名称',
    deleteAction: '删除',
    warmupGroupTitle: '热身',
    today: '今天',
    yesterday: '昨天',
    daysAgo: (days) => `${days} 天前`,
    neverPractised: '未练习',
    freeSingTitle: '自由演唱',
    rerunReference: '重新生成参考'
  },
  'zh-TW': {
    tabBarLabel: '主要頁面',
    homeTab: '首頁',
    mySongsTab: '我的歌曲',
    historyTab: '記錄',
    homeTitle: '今日練習',
    settingsAction: '設定',
    resumeTitle: '繼續練習',
    resumeAction: '繼續演唱',
    resumeEmpty: '新增一首歌，或直接開唱',
    keySummary: (shift) => (shift === 0 ? '原調' : `變調 ${signedShift(shift)}`),
    tempoSummary: (percent) => `速度 ${percent}%`,
    newStartTitle: '開始新練習',
    fileTile: '我的檔案',
    warmupTile: '暖身',
    freeSingTile: '自由演唱',
    recentTitle: '最近的歌曲',
    seeAll: '查看全部',
    openSong: (name) => `開啟 ${name}`,
    fileBadge: '檔案',
    sectionCount: (count) => `${count} 個片段`,
    takeCount: (count) => `${count} 條錄音/錄影`,
    takeCountUnknown: '— 條錄音/錄影',
    mySongsTitle: '我的歌曲',
    mySongsMeta: (count) => `${count} 首 · 最近練習`,
    addSong: '新增歌曲',
    pickFile: '選擇我的檔案',
    mySongsEmpty: '還沒有歌曲。點 + 新增歌曲。',
    sectionsTitle: '片段',
    noSections: '沒有儲存的片段',
    wholeSongAction: '練習整首歌曲',
    takesTitle: '錄音/錄影',
    noTakes: '還沒有錄音/錄影',
    takeAudio: '音訊',
    takeVideo: '影片',
    renameAction: '重新命名',
    renameLabel: '歌曲名稱',
    deleteAction: '刪除',
    warmupGroupTitle: '暖身',
    today: '今天',
    yesterday: '昨天',
    daysAgo: (days) => `${days} 天前`,
    neverPractised: '未練習',
    freeSingTitle: '自由演唱',
    rerunReference: '重新產生參考'
  },
  es: {
    tabBarLabel: 'Pantallas principales',
    homeTab: 'Inicio',
    mySongsTab: 'Canciones',
    historyTab: 'Historial',
    homeTitle: 'Práctica de hoy',
    settingsAction: 'Ajustes',
    resumeTitle: 'Seguir practicando',
    resumeAction: 'Seguir cantando',
    resumeEmpty: 'Añade una canción o canta sin más',
    keySummary: (shift) => (shift === 0 ? 'Tono original' : `Tono ${signedShift(shift)}`),
    tempoSummary: (percent) => `Tempo ${percent} %`,
    newStartTitle: 'Empezar algo nuevo',
    fileTile: 'Mi archivo',
    warmupTile: 'Calentar',
    freeSingTile: 'Canto libre',
    recentTitle: 'Recientes',
    seeAll: 'Ver todas',
    openSong: (name) => `Abrir ${name}`,
    fileBadge: 'Archivo',
    sectionCount: (count) => `${count} ${pluralOf('es', count) === 'one' ? 'tramo' : 'tramos'}`,
    takeCount: (count) => `${count} ${pluralOf('es', count) === 'one' ? 'toma' : 'tomas'}`,
    takeCountUnknown: '— tomas',
    // The count alone: with its noun the line does not fit beside "+" at 320 px.
    mySongsTitle: 'Canciones',
    mySongsMeta: (count) => `${count} · recientes`,
    addSong: 'Añadir canción',
    pickFile: 'Elegir mi archivo',
    mySongsEmpty: 'Aún no hay canciones. Toca + para añadir una.',
    sectionsTitle: 'Tramos',
    noSections: 'No hay tramos guardados',
    wholeSongAction: 'Practicar la canción entera',
    takesTitle: 'Tomas',
    noTakes: 'Aún no hay tomas',
    takeAudio: 'Audio',
    takeVideo: 'Vídeo',
    renameAction: 'Cambiar nombre',
    renameLabel: 'Nombre de la canción',
    deleteAction: 'Eliminar',
    warmupGroupTitle: 'Calentamientos',
    today: 'Hoy',
    yesterday: 'Ayer',
    daysAgo: (days) => `hace ${days} días`,
    neverPractised: 'Sin practicar',
    freeSingTitle: 'Canto libre',
    rerunReference: 'Volver a crear la referencia'
  }
};

export function libraryCopy(locale: AppLocale): LibraryCopy {
  return libraryMessages[locale];
}

/** Onboarding (S1, redesign §4 R1-5): the value, the microphone and earphones, and how to start. */
export interface OnboardingCopy {
  /** The accessible name of the step marker n/3. */
  progressLabel(step: number, total: number): string;
  skip: string;
  valueTitle: string;
  valueLines: [string, string];
  next: string;
  microphoneTitle: string;
  /** Why the microphone is needed: measured on the device only, nothing saved before recording. */
  microphoneReasons: [string, string];
  earphoneGuide: string;
  allowMicrophone: string;
  later: string;
  startTitle: string;
  microphoneDenied: string;
  homeOption: string;
  /** The line under the YouTube item of ③ (redesign §7 R2-2), whose label is the Home tile's. */
  youtubeOptionNote: string;
  /** The lines under the file, warm-up and free sing items of ③ (redesign §4 S1 mockup). */
  fileOptionNote: string;
  warmupOptionNote: string;
  freeSingOptionNote: string;
}

const onboardingMessages: Record<AppLocale, OnboardingCopy> = {
  ko: {
    progressLabel: (step, total) => `${total}단계 중 ${step}단계`,
    skip: '건너뛰기',
    valueTitle: '내 음정을 보면서 연습해요',
    valueLines: ['반주에 맞춰 부르면 내 음높이와 기준이 함께 보여요.', '녹음해서 다시 들어 볼 수 있어요.'],
    next: '다음',
    microphoneTitle: '마이크와 이어폰',
    microphoneReasons: ['마이크로 내 목소리의 음높이를 이 기기 안에서만 재요.', '녹음 버튼을 누르기 전에는 아무것도 저장하지 않아요.'],
    earphoneGuide: '이어폰을 끼면 반주가 마이크로 새지 않아 음정이 더 정확해요.',
    allowMicrophone: '마이크 허용',
    later: '나중에',
    startTitle: '어떻게 시작할까요?',
    microphoneDenied: '연습 화면에서 다시 허용할 수 있어요',
    homeOption: '홈으로',
    youtubeOptionNote: 'YouTube에서 복사한 링크로 연습해요',
    fileOptionNote: 'MP3·녹음 파일 — 키 바꾸기와 기준 음 보기',
    warmupOptionNote: '립트릴·허밍·스케일을 따라 해요',
    freeSingOptionNote: '반주 없이 내 음정만 봐요'
  },
  en: {
    progressLabel: (step, total) => `Step ${step} of ${total}`,
    skip: 'Skip',
    valueTitle: 'See your pitch as you sing',
    valueLines: ['Sing along and see your pitch next to the reference.', 'Record yourself and listen back.'],
    next: 'Next',
    microphoneTitle: 'Mic & earphones',
    microphoneReasons: ['The microphone measures the pitch of your voice on this device only.', 'Nothing is saved until you press record.'],
    earphoneGuide: 'With earphones the backing track does not leak into the microphone, so your pitch is read more accurately.',
    allowMicrophone: 'Allow microphone',
    later: 'Later',
    startTitle: 'Choose how to start',
    microphoneDenied: 'You can allow it again in Practice',
    homeOption: 'Go to Home',
    youtubeOptionNote: 'Practise with a link copied from YouTube.',
    fileOptionNote: 'An MP3 or a recording: change the key, see the reference.',
    warmupOptionNote: 'Lip trills, humming and scales to follow.',
    freeSingOptionNote: 'See your pitch with no backing track.'
  },
  ja: {
    progressLabel: (step, total) => `${total}ステップ中${step}`,
    skip: 'スキップ',
    valueTitle: '自分の音程を見ながら練習',
    valueLines: ['伴奏に合わせて歌うと、自分の音の高さと基準が一緒に見えます。', '録音して聴き直せます。'],
    next: '次へ',
    microphoneTitle: 'マイクとイヤホン',
    microphoneReasons: ['マイクで声の高さをこのデバイスの中だけで測ります。', '録音ボタンを押すまで何も保存しません。'],
    earphoneGuide: 'イヤホンを使うと伴奏がマイクに入らず、音程がより正確に測れます。',
    allowMicrophone: 'マイクを許可',
    later: 'あとで',
    startTitle: 'はじめ方を選ぶ',
    microphoneDenied: '練習画面でもう一度許可できます',
    homeOption: 'ホームへ',
    youtubeOptionNote: 'YouTubeでコピーしたリンクで練習します。',
    fileOptionNote: 'MP3・録音ファイル。キーを変えて基準の音も見られます。',
    warmupOptionNote: 'リップロール・ハミング・スケールをまねします。',
    freeSingOptionNote: '伴奏なしで自分の音程だけを見ます。'
  },
  'zh-CN': {
    progressLabel: (step, total) => `第 ${step} 步，共 ${total} 步`,
    skip: '跳过',
    valueTitle: '看着音准来练习',
    valueLines: ['跟着伴奏唱，就能同时看到你的音高和参考音。', '可以录音后再回听。'],
    next: '下一步',
    microphoneTitle: '麦克风和耳机',
    microphoneReasons: ['麦克风只在此设备上测量你声音的音高。', '在你按下录音之前不会保存任何内容。'],
    earphoneGuide: '戴上耳机，伴奏不会漏进麦克风，音准测得更准确。',
    allowMicrophone: '允许使用麦克风',
    later: '稍后',
    startTitle: '选择开始方式',
    microphoneDenied: '可以在练习界面重新允许',
    homeOption: '前往首页',
    youtubeOptionNote: '用从 YouTube 复制的链接练习。',
    fileOptionNote: 'MP3 或录音文件，可变调并查看基准音。',
    warmupOptionNote: '跟着做唇颤音、哼鸣和音阶。',
    freeSingOptionNote: '不用伴奏，只看自己的音准。'
  },
  'zh-TW': {
    progressLabel: (step, total) => `第 ${step} 步，共 ${total} 步`,
    skip: '略過',
    valueTitle: '看著音準來練習',
    valueLines: ['跟著伴奏唱，就能同時看到你的音高和參考音。', '可以錄音後再回聽。'],
    next: '下一步',
    microphoneTitle: '麥克風和耳機',
    microphoneReasons: ['麥克風只在這部裝置上測量你聲音的音高。', '在你按下錄音之前不會儲存任何內容。'],
    earphoneGuide: '戴上耳機，伴奏不會漏進麥克風，音準測得更準確。',
    allowMicrophone: '允許使用麥克風',
    later: '稍後',
    startTitle: '選擇開始方式',
    microphoneDenied: '可以在練習畫面重新允許',
    homeOption: '前往首頁',
    youtubeOptionNote: '用從 YouTube 複製的連結練習。',
    fileOptionNote: 'MP3 或錄音檔，可變調並查看基準音。',
    warmupOptionNote: '跟著做唇顫音、哼鳴和音階。',
    freeSingOptionNote: '不用伴奏，只看自己的音準。'
  },
  es: {
    progressLabel: (step, total) => `Paso ${step} de ${total}`,
    skip: 'Omitir',
    valueTitle: 'Practica viendo tu tono',
    valueLines: ['Canta con la pista y verás tu tono junto a la referencia.', 'Grábate y vuelve a escucharte.'],
    next: 'Siguiente',
    microphoneTitle: 'Micro y cascos',
    microphoneReasons: ['El micrófono mide el tono de tu voz solo en este dispositivo.', 'No se guarda nada hasta que pulses grabar.'],
    earphoneGuide: 'Con auriculares la pista no se cuela en el micrófono y tu afinación se mide mejor.',
    allowMicrophone: 'Permitir micrófono',
    later: 'Más tarde',
    startTitle: '¿Cómo quieres empezar?',
    microphoneDenied: 'Puedes permitirlo de nuevo en la práctica',
    homeOption: 'Ir a Inicio',
    youtubeOptionNote: 'Practica con un enlace copiado de YouTube.',
    fileOptionNote: 'Un MP3 o una grabación: cambia el tono y ve la referencia.',
    warmupOptionNote: 'Vibración de labios, tarareo y escalas para seguir.',
    freeSingOptionNote: 'Ve tu afinación sin acompañamiento.'
  }
};

export function onboardingCopy(locale: AppLocale): OnboardingCopy {
  return onboardingMessages[locale];
}

/** The titles of the Settings groups (S11, redesign §4 R1-5), the earphone guide row and the saved recordings count. */
export interface SettingsGroupCopy {
  general: string;
  audio: string;
  privacy: string;
  data: string;
  about: string;
  earphoneGuideAction: string;
  recordingCount(count: number): string;
  /** The count when the saved recordings could not be read: never 0. */
  recordingCountUnknown: string;
}

const settingsGroupMessages: Record<AppLocale, SettingsGroupCopy> = {
  ko: {
    general: '일반',
    audio: '오디오',
    privacy: '광고·개인정보',
    data: '데이터',
    about: '정보',
    earphoneGuideAction: '이어폰 안내 다시 보기',
    recordingCount: (count) => `녹음·녹화 ${count}개`,
    recordingCountUnknown: '녹음·녹화 —'
  },
  en: {
    general: 'General',
    audio: 'Audio',
    privacy: 'Ads & privacy',
    data: 'Data',
    about: 'About',
    earphoneGuideAction: 'Show earphone guide again',
    recordingCount: (count) => `${count} ${pluralOf('en', count) === 'one' ? 'recording' : 'recordings'}`,
    recordingCountUnknown: '— recordings'
  },
  ja: {
    general: '一般',
    audio: 'オーディオ',
    privacy: '広告とプライバシー',
    data: 'データ',
    about: '情報',
    earphoneGuideAction: 'イヤホンの案内をもう一度見る',
    recordingCount: (count) => `録音・録画 ${count}件`,
    recordingCountUnknown: '録音・録画 —件'
  },
  'zh-CN': {
    general: '通用',
    audio: '音频',
    privacy: '广告与隐私',
    data: '数据',
    about: '关于',
    earphoneGuideAction: '再看一次耳机说明',
    recordingCount: (count) => `${count} 条录音/录像`,
    recordingCountUnknown: '— 条录音/录像'
  },
  'zh-TW': {
    general: '一般',
    audio: '音訊',
    privacy: '廣告與隱私',
    data: '資料',
    about: '關於',
    earphoneGuideAction: '再看一次耳機說明',
    recordingCount: (count) => `${count} 筆錄音/錄影`,
    recordingCountUnknown: '— 筆錄音/錄影'
  },
  es: {
    general: 'General',
    audio: 'Audio',
    privacy: 'Anuncios y privacidad',
    data: 'Datos',
    about: 'Información',
    earphoneGuideAction: 'Ver la guía de auriculares',
    recordingCount: (count) => `${count} ${pluralOf('es', count) === 'one' ? 'grabación' : 'grabaciones'}`,
    recordingCountUnknown: '— grabaciones'
  }
};

export function settingsGroupCopy(locale: AppLocale): SettingsGroupCopy {
  return settingsGroupMessages[locale];
}

const KOREAN_SOLFEGE_BY_PITCH_CLASS = ['도', '도♯', '레', '레♯', '미', '파', '파♯', '솔', '솔♯', '라', '라♯', '시'] as const;

/**
 * The Korean name of a whole MIDI note, "n옥 계이름" with n = scientific octave − 2 (redesign §5-2): E4 is
 * "2옥 미", F♯4 "2옥 파♯" and B1 "−1옥 시".
 */
export function koreanNoteName(midi: number): string {
  const octave = Math.floor(midi / 12) - 3;
  const octaveText = octave < 0 ? `−${Math.abs(octave)}` : String(octave);
  return `${octaveText}옥 ${KOREAN_SOLFEGE_BY_PITCH_CLASS[((midi % 12) + 12) % 12]}`;
}

export interface NoteNotationCopy {
  legend: string;
  hint: string;
  both: string;
  korean: string;
  scientific: string;
}

// The Settings choice of the note notation. Only a Korean screen shows it (redesign §5-2).
const noteNotationMessages: Record<AppLocale, NoteNotationCopy> = {
  ko: { legend: '음 표기', hint: '연습 화면과 결과 화면의 음 이름을 이렇게 씁니다.', both: '함께 (2옥 미 · E4)', korean: '한국식만 (2옥 미)', scientific: '국제식만 (E4)' },
  en: { legend: 'Note names', hint: 'How practice and result screens write note names.', both: 'Both (2옥 미 · E4)', korean: 'Korean only (2옥 미)', scientific: 'Letter names only (E4)' },
  ja: { legend: '音名の表記', hint: '練習画面と結果画面の音名をこの表記で表示します。', both: '両方 (2옥 미 · E4)', korean: '韓国式のみ (2옥 미)', scientific: '国際式のみ (E4)' },
  'zh-CN': { legend: '音名记法', hint: '练习和结果画面按此记法显示音名。', both: '两者 (2옥 미 · E4)', korean: '仅韩式 (2옥 미)', scientific: '仅国际式 (E4)' },
  'zh-TW': { legend: '音名記法', hint: '練習和結果畫面依此記法顯示音名。', both: '兩者 (2옥 미 · E4)', korean: '僅韓式 (2옥 미)', scientific: '僅國際式 (E4)' },
  es: { legend: 'Nombres de las notas', hint: 'Cómo se escriben las notas en la práctica y en los resultados.', both: 'Ambos (2옥 미 · E4)', korean: 'Solo coreano (2옥 미)', scientific: 'Solo letras (E4)' }
};

export function noteNotationCopy(locale: AppLocale): NoteNotationCopy {
  return noteNotationMessages[locale];
}

/** Copy of the practice screen, its transport and its sheets (redesign §5-1 R1-1), written per locale. */
export interface PracticeScreenCopy {
  transportLabel: string;
  sectionLabel: string;
  recordLabel: string;
  recordingLabel: string;
  /** The record button while it waits for the next repeat (redesign §6 R3-1). */
  recordOnLabel: string;
  /** The same three labels while the recording mode is the camera (redesign §6 녹음·녹화 문구 개정). */
  recordVideoLabel: string;
  recordingVideoLabel: string;
  recordOnVideoLabel: string;
  settingsLabel: string;
  settingsSheetTitle: string;
  rangeSheetTitle: string;
  closeSheet: string;
  keyHint: string;
  keyPending(shift: string): string;
  referenceDisplayLegend: string;
  referenceDisplayHint: string;
  graphRangeLegend: string;
  titleHint: string;
  estimateBadge: string;
  warmupTargetLabel: string;
  laneAria: string;
  mediaAria: string;
  /** The S4a row of rarely needed options (redesign §6 R3-1 곡 전체 녹음). */
}

const practiceScreenMessages: Record<AppLocale, PracticeScreenCopy> = {
  ko: {
    transportLabel: '연습 조작',
    sectionLabel: '구간',
    recordLabel: '녹음',
    recordingLabel: '녹음 중',
    recordOnLabel: '녹음 켬',
    recordVideoLabel: '녹화',
    recordingVideoLabel: '녹화 중',
    recordOnVideoLabel: '녹화 켬',
    settingsLabel: '설정',
    settingsSheetTitle: '연습 설정',
    rangeSheetTitle: '구간',
    closeSheet: '닫기',
    keyHint: '다음 반복부터 적용돼요. 지금 재생은 끊기지 않아요.',
    keyPending: (shift) => `키 ${shift} 준비 중`,
    referenceDisplayLegend: '기준 음 표시',
    referenceDisplayHint: '다가올 음을 블록으로 보여 줘요.',
    graphRangeLegend: '그래프 범위',
    titleHint: '시트를 닫을 때 저장돼요.',
    estimateBadge: '추정 기준',
    warmupTargetLabel: '지금 목표음',
    laneAria: '피치 레인: 지나온 내 목소리와 다가올 기준 음',
    mediaAria: '구간과 재생 위치'
  },
  en: {
    transportLabel: 'Practice controls',
    sectionLabel: 'Section',
    recordLabel: 'Record',
    recordingLabel: 'Recording',
    recordOnLabel: 'Rec on',
    recordVideoLabel: 'Record',
    recordingVideoLabel: 'Recording',
    recordOnVideoLabel: 'Rec on',
    settingsLabel: 'Settings',
    settingsSheetTitle: 'Practice settings',
    rangeSheetTitle: 'Section',
    closeSheet: 'Close',
    keyHint: 'Applies from the next repetition. Playback keeps going.',
    keyPending: (shift) => `Preparing key ${shift}`,
    referenceDisplayLegend: 'Reference notes',
    referenceDisplayHint: 'Shows the coming notes as blocks.',
    graphRangeLegend: 'Graph range',
    titleHint: 'Saved when the sheet closes.',
    estimateBadge: 'Estimated reference',
    warmupTargetLabel: 'Target now',
    laneAria: 'Pitch lane: your voice so far and the coming reference notes',
    mediaAria: 'Section and playback position'
  },
  ja: {
    transportLabel: '練習の操作',
    sectionLabel: '区間',
    recordLabel: '録音',
    recordingLabel: '録音中',
    recordOnLabel: '録音オン',
    recordVideoLabel: '録画',
    recordingVideoLabel: '録画中',
    recordOnVideoLabel: '録画オン',
    settingsLabel: '設定',
    settingsSheetTitle: '練習の設定',
    rangeSheetTitle: '区間',
    closeSheet: '閉じる',
    keyHint: '次の反復から適用されます。再生は止まりません。',
    keyPending: (shift) => `キー${shift}を準備中`,
    referenceDisplayLegend: '基準音の表示',
    referenceDisplayHint: 'これから歌う音をブロックで表示します。',
    graphRangeLegend: 'グラフの範囲',
    titleHint: 'シートを閉じると保存されます。',
    estimateBadge: '推定基準',
    warmupTargetLabel: '今の目標音',
    laneAria: 'ピッチレーン: これまでの声とこれからの基準音',
    mediaAria: '区間と再生位置'
  },
  'zh-CN': {
    transportLabel: '练习控制',
    sectionLabel: '片段',
    recordLabel: '录音',
    recordingLabel: '录音中',
    recordOnLabel: '录音已开',
    recordVideoLabel: '录像',
    recordingVideoLabel: '录像中',
    recordOnVideoLabel: '录像已开',
    settingsLabel: '设置',
    settingsSheetTitle: '练习设置',
    rangeSheetTitle: '片段',
    closeSheet: '关闭',
    keyHint: '从下一次重复开始生效，当前播放不会中断。',
    keyPending: (shift) => `正在准备 ${shift} 调`,
    referenceDisplayLegend: '参考音显示',
    referenceDisplayHint: '用方块显示接下来要唱的音。',
    graphRangeLegend: '图表范围',
    titleHint: '关闭面板时保存。',
    estimateBadge: '估计参考',
    warmupTargetLabel: '当前目标音',
    laneAria: '音高轨道：你唱过的音高和接下来的参考音',
    mediaAria: '片段和播放位置'
  },
  'zh-TW': {
    transportLabel: '練習控制',
    sectionLabel: '片段',
    recordLabel: '錄音',
    recordingLabel: '錄音中',
    recordOnLabel: '錄音已開',
    recordVideoLabel: '錄影',
    recordingVideoLabel: '錄影中',
    recordOnVideoLabel: '錄影已開',
    settingsLabel: '設定',
    settingsSheetTitle: '練習設定',
    rangeSheetTitle: '片段',
    closeSheet: '關閉',
    keyHint: '從下一次重複開始套用，目前播放不會中斷。',
    keyPending: (shift) => `正在準備 ${shift} 調`,
    referenceDisplayLegend: '參考音顯示',
    referenceDisplayHint: '用方塊顯示接下來要唱的音。',
    graphRangeLegend: '圖表範圍',
    titleHint: '關閉面板時儲存。',
    estimateBadge: '估計參考',
    warmupTargetLabel: '目前目標音',
    laneAria: '音高軌道：你唱過的音高和接下來的參考音',
    mediaAria: '片段和播放位置'
  },
  es: {
    transportLabel: 'Controles de práctica',
    sectionLabel: 'Tramo',
    recordLabel: 'Grabar',
    recordingLabel: 'Grabando',
    // "Grab. activa" does not fit the transport button at 320 px; the record button gives the context.
    recordOnLabel: 'Activada',
    recordVideoLabel: 'Grabar',
    recordingVideoLabel: 'Grabando',
    recordOnVideoLabel: 'Activada',
    settingsLabel: 'Ajustes',
    settingsSheetTitle: 'Ajustes de práctica',
    rangeSheetTitle: 'Tramo',
    closeSheet: 'Cerrar',
    keyHint: 'Se aplica desde la siguiente repetición. La reproducción sigue.',
    keyPending: (shift) => `Preparando tono ${shift}`,
    referenceDisplayLegend: 'Notas de referencia',
    referenceDisplayHint: 'Muestra las próximas notas como bloques.',
    graphRangeLegend: 'Rango del gráfico',
    titleHint: 'Se guarda al cerrar la hoja.',
    estimateBadge: 'Referencia estimada',
    warmupTargetLabel: 'Nota objetivo',
    laneAria: 'Carril de tono: tu voz hasta ahora y las próximas notas de referencia',
    mediaAria: 'Tramo y posición de reproducción'
  }
};

export function practiceScreenCopy(locale: AppLocale): PracticeScreenCopy {
  return practiceScreenMessages[locale];
}

/** The copy of the A/B row, the saved sections in the range sheet and the resume row (redesign §5-5 R1-3). */
export interface SectionCopy {
  /** The spoken labels of the A and B buttons, which set an edge at the play position now. */
  tapStartLabel: string;
  tapEndLabel: string;
  chipsLabel: string;
  unsavedRange: string;
  nameLabel: string;
  memoLabel: string;
  deleteAction: string;
  deleteConfirm: string;
  tapHint: string;
  saveAction: string;
  /** The name a section saved without one gets; the n is the smallest one no saved name uses. */
  defaultName(n: number): string;
  limitReached: string;
  /** A range length, given in seconds with one decimal. */
  length(seconds: string): string;
  resumeLabel: string;
  wholeSong: string;
}

const sectionMessages: Record<AppLocale, SectionCopy> = {
  ko: {
    tapStartLabel: '지금 위치를 구간 시작(A)으로',
    tapEndLabel: '지금 위치를 구간 끝(B)으로',
    chipsLabel: '저장된 구간',
    unsavedRange: '저장 안 된 구간',
    nameLabel: '구간 이름',
    memoLabel: '메모',
    deleteAction: '지우기',
    deleteConfirm: '지울까요?',
    tapHint: '재생 중에 A·B를 눌러도 바로 지정돼요',
    saveAction: '저장',
    defaultName: (n) => `구간 ${n}`,
    limitReached: '구간은 20개까지 저장할 수 있어요',
    length: (seconds) => `${seconds}초`,
    resumeLabel: '이어서 연습',
    wholeSong: '곡 전체'
  },
  en: {
    tapStartLabel: 'Set the start (A) here',
    tapEndLabel: 'Set the end (B) here',
    chipsLabel: 'Saved sections',
    unsavedRange: 'Unsaved section',
    nameLabel: 'Section name',
    memoLabel: 'Memo',
    deleteAction: 'Delete',
    deleteConfirm: 'Delete?',
    tapHint: 'Tap A or B while playing to set them right away',
    saveAction: 'Save',
    defaultName: (n) => `Section ${n}`,
    limitReached: 'You can save up to 20 sections',
    length: (seconds) => `${seconds} s`,
    resumeLabel: 'Continue practice',
    wholeSong: 'Whole song'
  },
  ja: {
    tapStartLabel: '今の位置を区間の開始(A)に',
    tapEndLabel: '今の位置を区間の終わり(B)に',
    chipsLabel: '保存した区間',
    unsavedRange: '未保存の区間',
    nameLabel: '区間の名前',
    memoLabel: 'メモ',
    deleteAction: '削除',
    deleteConfirm: '削除しますか？',
    tapHint: '再生中にA・Bを押してもすぐ設定できます',
    saveAction: '保存',
    defaultName: (n) => `区間 ${n}`,
    limitReached: '区間は20個まで保存できます',
    length: (seconds) => `${seconds}秒`,
    resumeLabel: '続きから練習',
    wholeSong: '曲全体'
  },
  'zh-CN': {
    tapStartLabel: '把当前位置设为片段开始 (A)',
    tapEndLabel: '把当前位置设为片段结束 (B)',
    chipsLabel: '已保存的片段',
    unsavedRange: '未保存的片段',
    nameLabel: '片段名称',
    memoLabel: '备注',
    deleteAction: '删除',
    deleteConfirm: '要删除吗？',
    tapHint: '播放时按 A·B 也能立即设定',
    saveAction: '保存',
    defaultName: (n) => `片段 ${n}`,
    limitReached: '最多可保存 20 个片段',
    length: (seconds) => `${seconds} 秒`,
    resumeLabel: '继续练习',
    wholeSong: '整首歌'
  },
  'zh-TW': {
    tapStartLabel: '把目前位置設為片段開始 (A)',
    tapEndLabel: '把目前位置設為片段結束 (B)',
    chipsLabel: '已儲存的片段',
    unsavedRange: '未儲存的片段',
    nameLabel: '片段名稱',
    memoLabel: '備註',
    deleteAction: '刪除',
    deleteConfirm: '要刪除嗎？',
    tapHint: '播放時按 A·B 也能立即設定',
    saveAction: '儲存',
    defaultName: (n) => `片段 ${n}`,
    limitReached: '最多可儲存 20 個片段',
    length: (seconds) => `${seconds} 秒`,
    resumeLabel: '繼續練習',
    wholeSong: '整首歌曲'
  },
  es: {
    tapStartLabel: 'Fijar el inicio (A) aquí',
    tapEndLabel: 'Fijar el final (B) aquí',
    chipsLabel: 'Tramos guardados',
    unsavedRange: 'Tramo sin guardar',
    nameLabel: 'Nombre del tramo',
    memoLabel: 'Nota',
    deleteAction: 'Eliminar',
    deleteConfirm: '¿Eliminar?',
    tapHint: 'Pulsa A o B mientras suena para fijarlos al momento',
    saveAction: 'Guardar',
    defaultName: (n) => `Tramo ${n}`,
    limitReached: 'Puedes guardar hasta 20 tramos',
    length: (seconds) => `${seconds} s`,
    resumeLabel: 'Seguir practicando',
    wholeSong: 'Canción entera'
  }
};

export function sectionCopy(locale: AppLocale): SectionCopy {
  return sectionMessages[locale];
}

/** Why a pasted link opens no video (redesign §7 R2-1 링크 검사), named as src/youtube/link.ts names it. */
export type YouTubeLinkRejectionKey = 'empty' | 'not-youtube' | 'playlist-only' | 'no-video-id';

/** The copy of YouTube songs (redesign §7 R2-1): the add-song sheet's link row, the Home tile, Practice and its panel. */
export interface YouTubeCopy {
  linkTile: string;
  linkLabel: string;
  linkPlaceholder: string;
  openLink: string;
  openCopied: string;
  /** The Android sheet's open of the copied text, read only when it is tapped, and its notice (redesign §7 R2-2). */
  openCopiedText: string;
  noCopiedText: string;
  karaokeHint: string;
  rejection: Record<YouTubeLinkRejectionKey, string>;
  badge: string;
  playerTitle: string;
  rangeHint: string;
  keyHint: string;
  blocked: string;
  removed: string;
  failed: string;
  unreachable: string;
  retry: string;
  searchMr: string;
  repasteHint: string;
  otherLink: string;
  practiceWithFile: string;
  tempoChoices: string;
  addFailed: string;
}

const youtubeMessages: Record<AppLocale, YouTubeCopy> = {
  ko: {
    linkTile: 'YouTube 링크',
    linkLabel: 'YouTube 링크',
    linkPlaceholder: '링크를 붙여넣으세요',
    openLink: '열기',
    openCopied: '복사한 영상 열기',
    openCopiedText: '복사한 링크로 열기',
    noCopiedText: '복사한 링크가 없어요',
    karaokeHint: '노래방 공식 채널 영상은 대부분 다른 앱에서 재생이 막혀 있어요',
    rejection: {
      empty: '링크를 붙여넣어 주세요',
      'not-youtube': 'YouTube 영상 링크가 아니에요',
      'playlist-only': '재생목록 말고 영상 링크를 붙여넣어 주세요',
      'no-video-id': '링크에서 영상을 찾지 못했어요'
    },
    badge: 'YouTube',
    playerTitle: 'YouTube 플레이어',
    rangeHint: '재생하면 구간을 고를 수 있어요',
    keyHint: '키를 바꾸려면 내 파일로 연습하세요',
    blocked: '이 영상은 올린 곳에서 다른 앱 재생을 막아 두었어요. 노래방 공식 채널은 대부분 막혀 있어요.',
    removed: '이 영상은 삭제되었거나 비공개예요',
    failed: '이 영상을 재생하지 못했어요',
    unreachable: 'YouTube에 연결하지 못했어요',
    retry: '다시 시도',
    searchMr: 'MR 영상 찾기',
    repasteHint: '영상 제목을 가져오지 못했어요. 링크를 다시 붙여넣어 보세요.',
    otherLink: '다른 링크 붙여넣기',
    practiceWithFile: '내 파일로 연습',
    tempoChoices: '재생 속도 선택',
    addFailed: '곡을 추가하지 못했어요. 다시 시도하세요.'
  },
  en: {
    linkTile: 'YouTube link',
    linkLabel: 'YouTube link',
    linkPlaceholder: 'Paste a link',
    openLink: 'Open',
    openCopied: 'Open copied video',
    openCopiedText: 'Open copied link',
    noCopiedText: 'There is no copied link.',
    karaokeHint: 'Most official karaoke channel videos cannot be played in other apps.',
    rejection: {
      empty: 'Paste a link first.',
      'not-youtube': 'This is not a YouTube video link.',
      'playlist-only': 'Paste a video link, not a playlist.',
      'no-video-id': 'No video was found in this link.'
    },
    badge: 'YouTube',
    playerTitle: 'YouTube player',
    rangeHint: 'Play it to choose a section.',
    keyHint: 'To change the key, practise with your own file.',
    blocked: 'The uploader blocked playback of this video in other apps. Most official karaoke channels do.',
    removed: 'This video was deleted or is private.',
    failed: 'This video could not be played.',
    unreachable: 'Could not connect to YouTube.',
    retry: 'Try again',
    searchMr: 'Find MR video',
    repasteHint: 'The video title could not be read. Try pasting the link again.',
    otherLink: 'Paste another link',
    practiceWithFile: 'Use my file',
    tempoChoices: 'Playback tempo',
    addFailed: 'The song could not be added. Try again.'
  },
  ja: {
    linkTile: 'YouTube',
    linkLabel: 'YouTubeリンク',
    linkPlaceholder: 'リンクを貼り付け',
    openLink: '開く',
    openCopied: 'コピーした動画を開く',
    openCopiedText: 'コピーしたリンクで開く',
    noCopiedText: 'コピーしたリンクがありません。',
    karaokeHint: 'カラオケ公式チャンネルの動画は、ほとんど他のアプリで再生できません。',
    rejection: {
      empty: 'リンクを貼り付けてください。',
      'not-youtube': 'YouTube動画のリンクではありません。',
      'playlist-only': '再生リストではなく動画のリンクを貼り付けてください。',
      'no-video-id': 'このリンクに動画が見つかりません。'
    },
    badge: 'YouTube',
    playerTitle: 'YouTubeプレーヤー',
    rangeHint: '再生すると区間を選べます。',
    keyHint: 'キーを変えるには自分のファイルで練習してください。',
    blocked: 'この動画は投稿者が他のアプリでの再生を制限しています。カラオケ公式チャンネルのほとんどは制限されています。',
    removed: 'この動画は削除されたか非公開です。',
    failed: 'この動画を再生できませんでした。',
    unreachable: 'YouTubeに接続できませんでした。',
    retry: 'もう一度',
    searchMr: 'MR動画を探す',
    repasteHint: '動画のタイトルを取得できませんでした。リンクをもう一度貼り付けてください。',
    otherLink: '別のリンクを貼る',
    practiceWithFile: '自分のファイルで練習',
    tempoChoices: '再生速度',
    addFailed: '曲を追加できませんでした。もう一度お試しください。'
  },
  'zh-CN': {
    linkTile: 'YouTube 链接',
    linkLabel: 'YouTube 链接',
    linkPlaceholder: '粘贴链接',
    openLink: '打开',
    openCopied: '打开复制的视频',
    openCopiedText: '打开复制的链接',
    noCopiedText: '没有复制的链接。',
    karaokeHint: '大多数卡拉OK官方频道的视频无法在其他应用中播放。',
    rejection: {
      empty: '请先粘贴链接。',
      'not-youtube': '这不是 YouTube 视频链接。',
      'playlist-only': '请粘贴视频链接，而不是播放列表。',
      'no-video-id': '在此链接中找不到视频。'
    },
    badge: 'YouTube',
    playerTitle: 'YouTube 播放器',
    rangeHint: '播放后即可选择片段。',
    keyHint: '要变调，请用自己的文件练习。',
    blocked: '上传者禁止在其他应用中播放此视频。大多数卡拉OK官方频道都是如此。',
    removed: '此视频已删除或为私享视频。',
    failed: '无法播放此视频。',
    unreachable: '无法连接到 YouTube。',
    retry: '重试',
    searchMr: '查找伴奏视频',
    repasteHint: '无法获取视频标题。请重新粘贴链接。',
    otherLink: '粘贴其他链接',
    practiceWithFile: '用我的文件练习',
    tempoChoices: '播放速度',
    addFailed: '无法添加歌曲。请重试。'
  },
  'zh-TW': {
    linkTile: 'YouTube 連結',
    linkLabel: 'YouTube 連結',
    linkPlaceholder: '貼上連結',
    openLink: '開啟',
    openCopied: '開啟複製的影片',
    openCopiedText: '開啟複製的連結',
    noCopiedText: '沒有複製的連結。',
    karaokeHint: '大多數卡拉OK官方頻道的影片無法在其他應用程式中播放。',
    rejection: {
      empty: '請先貼上連結。',
      'not-youtube': '這不是 YouTube 影片連結。',
      'playlist-only': '請貼上影片連結，而不是播放清單。',
      'no-video-id': '在此連結中找不到影片。'
    },
    badge: 'YouTube',
    playerTitle: 'YouTube 播放器',
    rangeHint: '播放後即可選擇片段。',
    keyHint: '要變調，請用自己的檔案練習。',
    blocked: '上傳者禁止在其他應用程式中播放此影片。大多數卡拉OK官方頻道都是如此。',
    removed: '此影片已刪除或為私人影片。',
    failed: '無法播放此影片。',
    unreachable: '無法連線到 YouTube。',
    retry: '再試一次',
    searchMr: '尋找伴奏影片',
    repasteHint: '無法取得影片標題。請重新貼上連結。',
    otherLink: '貼上其他連結',
    practiceWithFile: '用我的檔案練習',
    tempoChoices: '播放速度',
    addFailed: '無法新增歌曲。請再試一次。'
  },
  es: {
    linkTile: 'YouTube',
    linkLabel: 'Enlace de YouTube',
    linkPlaceholder: 'Pega un enlace',
    openLink: 'Abrir',
    openCopied: 'Abrir vídeo copiado',
    openCopiedText: 'Abrir enlace copiado',
    noCopiedText: 'No hay ningún enlace copiado.',
    karaokeHint: 'La mayoría de los vídeos de canales oficiales de karaoke no se pueden reproducir en otras apps.',
    rejection: {
      empty: 'Pega primero un enlace.',
      'not-youtube': 'No es un enlace de un vídeo de YouTube.',
      'playlist-only': 'Pega el enlace de un vídeo, no de una lista.',
      'no-video-id': 'No se encontró ningún vídeo en este enlace.'
    },
    badge: 'YouTube',
    playerTitle: 'Reproductor de YouTube',
    rangeHint: 'Reprodúcelo para elegir una sección.',
    keyHint: 'Para cambiar el tono, practica con tu archivo.',
    blocked: 'Quien subió este vídeo no permite reproducirlo en otras apps. La mayoría de los canales oficiales de karaoke lo bloquean.',
    removed: 'Este vídeo se eliminó o es privado.',
    failed: 'No se pudo reproducir este vídeo.',
    unreachable: 'No se pudo conectar con YouTube.',
    retry: 'Reintentar',
    searchMr: 'Buscar vídeo MR',
    repasteHint: 'No se pudo leer el título del vídeo. Prueba a pegar el enlace de nuevo.',
    otherLink: 'Pegar otro enlace',
    practiceWithFile: 'Usar mi archivo',
    tempoChoices: 'Velocidad de reproducción',
    addFailed: 'No se pudo añadir la canción. Inténtalo de nuevo.'
  }
};

export function youtubeCopy(locale: AppLocale): YouTubeCopy {
  return youtubeMessages[locale];
}

/** The copy of the popular-song MR list in the add-song sheet (redesign §7 R2-3). */
export interface MrCatalogCopy {
  /** The sheet's entry to the list, under the link row. */
  entry: string;
  /** The list screen's first line: back to the link screen. */
  back: string;
  /** Names the search field, and is its placeholder. */
  searchLabel: string;
  loading: string;
  loadFailed: string;
  retry: string;
  noMatch: string;
  /** Under the list on Android: a song without a video is found on YouTube and shared back. */
  hintAndroid: string;
  /** Under the list on the web and iOS: the link of the video found is copied and pasted. */
  hintWeb: string;
}

const mrCatalogMessages: Record<AppLocale, MrCatalogCopy> = {
  ko: {
    entry: '인기곡 MR에서 고르기',
    back: '← 링크로 추가',
    searchLabel: '곡 제목이나 가수 찾기',
    loading: '목록을 불러오는 중…',
    loadFailed: '목록을 불러오지 못했어요',
    retry: '다시 시도',
    noMatch: '찾는 곡이 없어요',
    hintAndroid: 'YouTube에서 고른 영상을 공유 → Vocal Drill로 보내면 바로 열려요',
    hintWeb: 'YouTube에서 영상 링크를 복사해 붙여넣으세요'
  },
  en: {
    entry: 'Popular MRs',
    back: '← Add by link',
    searchLabel: 'Search title or artist',
    loading: 'Loading the list…',
    loadFailed: 'The list could not be loaded',
    retry: 'Try again',
    noMatch: 'No songs found',
    hintAndroid: 'Share the video you pick on YouTube to Vocal Drill and it opens right away.',
    hintWeb: 'Copy the video link on YouTube and paste it here.'
  },
  ja: {
    entry: '人気曲のMRから選ぶ',
    back: '← リンクで追加',
    searchLabel: '曲名・アーティストで検索',
    loading: '一覧を読み込み中…',
    loadFailed: '一覧を読み込めませんでした',
    retry: '再試行',
    noMatch: '該当する曲がありません',
    hintAndroid: 'YouTubeで選んだ動画をVocal Drillに共有すると、すぐに開けます。',
    hintWeb: 'YouTubeで動画のリンクをコピーして貼り付けてください。'
  },
  'zh-CN': {
    entry: '从热门歌曲MR中选择',
    back: '← 用链接添加',
    searchLabel: '搜索歌名或歌手',
    loading: '正在加载列表…',
    loadFailed: '无法加载列表',
    retry: '重试',
    noMatch: '没有找到歌曲',
    hintAndroid: '在 YouTube 选好视频后分享到 Vocal Drill，即可直接打开。',
    hintWeb: '在 YouTube 复制视频链接后粘贴到这里。'
  },
  'zh-TW': {
    entry: '從熱門歌曲MR中選擇',
    back: '← 用連結新增',
    searchLabel: '搜尋歌名或歌手',
    loading: '正在載入清單…',
    loadFailed: '無法載入清單',
    retry: '重試',
    noMatch: '找不到歌曲',
    hintAndroid: '在 YouTube 選好影片後分享到 Vocal Drill，即可直接開啟。',
    hintWeb: '在 YouTube 複製影片連結後貼到這裡。'
  },
  es: {
    entry: 'MR populares',
    back: '← Añadir con enlace',
    searchLabel: 'Buscar título o artista',
    loading: 'Cargando la lista…',
    loadFailed: 'No se pudo cargar la lista',
    retry: 'Reintentar',
    noMatch: 'No se encontró ninguna canción',
    hintAndroid: 'Comparte con Vocal Drill el vídeo que elijas en YouTube y se abre al instante.',
    hintWeb: 'Copia el enlace del vídeo en YouTube y pégalo aquí.'
  }
};

export function mrCatalogCopy(locale: AppLocale): MrCatalogCopy {
  return mrCatalogMessages[locale];
}

/** The words of sharing the range card and the takes (redesign §6 "공유 개정"). "Vocal Drill" and "Google Play" stay as they are. */
export interface ShareCopy {
  shareAction: string;
  preparing: string;
  failed: string;
  savedImage: string;
  savedVideo: string;
  rangeCardTitle: string;
  rangeComfortLabel: string;
  rangeStrainLabel: string;
  /** The line at the foot of the card. */
  playLine: string;
  /** The text sent with the card, without the link; `range` is the card's range text. No particle follows the note names. */
  rangeShareText(range: string): string;
}

const shareMessages: Record<AppLocale, ShareCopy> = {
  ko: {
    shareAction: '공유',
    preparing: '준비 중…',
    failed: '공유하지 못했어요. 다시 해 보세요.',
    savedImage: '이미지를 저장했어요',
    savedVideo: '영상을 저장했어요',
    rangeCardTitle: '내 음역',
    rangeComfortLabel: '편한 음역',
    rangeStrainLabel: rangeTestMessages.ko.strainLabel,
    playLine: 'Google Play에서 Vocal Drill',
    rangeShareText: (range) => `내 편한 음역: ${range} · Vocal Drill로 찾았어요`
  },
  en: {
    shareAction: 'Share',
    preparing: 'Preparing…',
    failed: 'Couldn’t share. Please try again.',
    savedImage: 'Image saved',
    savedVideo: 'Video saved',
    rangeCardTitle: 'My range',
    rangeComfortLabel: 'Comfortable range',
    rangeStrainLabel: rangeTestMessages.en.strainLabel,
    playLine: 'Vocal Drill on Google Play',
    rangeShareText: (range) => `My comfortable range: ${range} · found with Vocal Drill`
  },
  ja: {
    shareAction: '共有',
    preparing: '準備中…',
    failed: '共有できませんでした。もう一度お試しください。',
    savedImage: '画像を保存しました',
    savedVideo: '動画を保存しました',
    rangeCardTitle: '私の音域',
    rangeComfortLabel: '楽な音域',
    rangeStrainLabel: rangeTestMessages.ja.strainLabel,
    playLine: 'Google Play の Vocal Drill',
    rangeShareText: (range) => `私の楽な音域：${range} · Vocal Drillで見つけました`
  },
  'zh-CN': {
    shareAction: '分享',
    preparing: '准备中…',
    failed: '分享失败，请重试。',
    savedImage: '图片已保存',
    savedVideo: '视频已保存',
    rangeCardTitle: '我的音域',
    rangeComfortLabel: '舒适音域',
    rangeStrainLabel: rangeTestMessages['zh-CN'].strainLabel,
    playLine: 'Google Play 上的 Vocal Drill',
    rangeShareText: (range) => `我的舒适音域：${range} · 用 Vocal Drill 找到的`
  },
  'zh-TW': {
    shareAction: '分享',
    preparing: '準備中…',
    failed: '分享失敗，請再試一次。',
    savedImage: '圖片已儲存',
    savedVideo: '影片已儲存',
    rangeCardTitle: '我的音域',
    rangeComfortLabel: '舒適音域',
    rangeStrainLabel: rangeTestMessages['zh-TW'].strainLabel,
    playLine: 'Google Play 上的 Vocal Drill',
    rangeShareText: (range) => `我的舒適音域：${range} · 用 Vocal Drill 找到的`
  },
  es: {
    shareAction: 'Compartir',
    preparing: 'Preparando…',
    failed: 'No se pudo compartir. Inténtalo de nuevo.',
    savedImage: 'Imagen guardada',
    savedVideo: 'Vídeo guardado',
    rangeCardTitle: 'Mi rango',
    rangeComfortLabel: 'Rango cómodo',
    rangeStrainLabel: rangeTestMessages.es.strainLabel,
    playLine: 'Vocal Drill en Google Play',
    rangeShareText: (range) => `Mi rango cómodo: ${range} · lo encontré con Vocal Drill`
  }
};

export function shareCopy(locale: AppLocale): ShareCopy {
  return shareMessages[locale];
}

export interface TakeShareCopy {
  /** The progress text while the take video is made; `percent` is 0–100. */
  making: (percent: number) => string;
  cancel: string;
  /** Shown when the take is longer than the 60 s the video uses. */
  firstMinuteOnly: string;
  endCardIntro: string;
  endCardGetIt: string;
  /** The title line of a free-singing take: the existing free-sing name. */
  freeSingingTitle: string;
  /** The text sent with the video, without the link. */
  takeShareText: string;
}

const takeShareMessages: Record<AppLocale, TakeShareCopy> = {
  ko: {
    making: (percent) => `영상 만드는 중 ${percent}%`,
    cancel: settingsDataMessages.ko.cancelAction,
    firstMinuteOnly: '처음 60초만 공유해요',
    endCardIntro: '내 음정을 보면서 노래 연습',
    endCardGetIt: 'Google Play에서 받기',
    freeSingingTitle: settingsDataMessages.ko.recordingFreeSingName,
    takeShareText: 'Vocal Drill로 연습했어요'
  },
  en: {
    making: (percent) => `Making video ${percent}%`,
    cancel: settingsDataMessages.en.cancelAction,
    firstMinuteOnly: 'Shares only the first 60 s',
    endCardIntro: 'Practice singing with your pitch in view',
    endCardGetIt: 'Get it on Google Play',
    freeSingingTitle: settingsDataMessages.en.recordingFreeSingName,
    takeShareText: 'Practiced with Vocal Drill'
  },
  ja: {
    making: (percent) => `動画を作成中 ${percent}%`,
    cancel: settingsDataMessages.ja.cancelAction,
    firstMinuteOnly: '最初の60秒だけ共有されます',
    endCardIntro: '自分の音程を見ながら歌の練習',
    endCardGetIt: 'Google Play で入手',
    freeSingingTitle: settingsDataMessages.ja.recordingFreeSingName,
    takeShareText: 'Vocal Drillで練習しました'
  },
  'zh-CN': {
    making: (percent) => `正在生成视频 ${percent}%`,
    cancel: settingsDataMessages['zh-CN'].cancelAction,
    firstMinuteOnly: '只分享前 60 秒',
    endCardIntro: '看着自己的音准练歌',
    endCardGetIt: '在 Google Play 下载',
    freeSingingTitle: settingsDataMessages['zh-CN'].recordingFreeSingName,
    takeShareText: '用 Vocal Drill 练习了'
  },
  'zh-TW': {
    making: (percent) => `正在製作影片 ${percent}%`,
    cancel: settingsDataMessages['zh-TW'].cancelAction,
    firstMinuteOnly: '只分享前 60 秒',
    endCardIntro: '看著自己的音準練歌',
    endCardGetIt: '在 Google Play 下載',
    freeSingingTitle: settingsDataMessages['zh-TW'].recordingFreeSingName,
    takeShareText: '用 Vocal Drill 練習了'
  },
  es: {
    making: (percent) => `Creando vídeo ${percent}%`,
    cancel: settingsDataMessages.es.cancelAction,
    firstMinuteOnly: 'Compartes solo los primeros 60 s',
    endCardIntro: 'Practica canto viendo tu entonación',
    endCardGetIt: 'Consíguelo en Google Play',
    freeSingingTitle: settingsDataMessages.es.recordingFreeSingName,
    takeShareText: 'Practiqué con Vocal Drill'
  }
};

export function takeShareCopy(locale: AppLocale): TakeShareCopy {
  return takeShareMessages[locale];
}
