import type { PlaybackFailureReason } from '../app-runtime';
import type { PitchShiftFailureReason } from '../audio/pitch-shift';
import type { LiveVerdict } from '../practice/live-verdict';
import type { OctaveNotice, TakeSection, TargetPitchStatus } from '../practice/target-pitch';

export const APP_LOCALES = ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const;

export type AppLocale = (typeof APP_LOCALES)[number];
export type LanguagePreference = 'system' | AppLocale;
export type PracticeRuntimeMessageKey = 'playing' | 'preparing-shift' | 'rest' | 'paused' | 'interrupted' | 'backgrounded' | 'complete' | 'recording-limit';

export interface PracticeRuntimeMessageParameters {
  pass?: number;
  semitoneShift?: number;
  nextPass?: number;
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
  | 'source-preview-unavailable'
  | 'invalid-range'
  | 'source-preview-play-failed'
  | 'source-required'
  | 'source-preparing'
  | 'source-open-failed'
  | 'template-open-failed'
  | 'template-save-failed'
  | 'repeat-settings-save-failed'
  | 'template-name-required'
  | 'template-delete-failed'
  | 'recording-recover-failed'
  | 'recording-discard-failed'
  | 'warmup-create-failed'
  | 'playback-start-failed'
  | 'source-selected'
  | 'source-analyze-failed'
  | 'source-preview-resume-failed'
  | 'leave-recording-failed'
  | 'queued-key'
  | 'queued-tempo'
  | 'queued-range'
  | 'practice-range-save-failed'
  | 'practice-range-list-stale'
  | 'template-delete-list-stale'
  | 'recording-discard-list-stale'
  | 'recovery-list-failed'
  | 'warmup-save-failed'
  | 'warmup-missing'
  | 'warmup-range-invalid'
  | 'settings-theme-save-failed'
  | 'settings-language-save-failed'
  | 'settings-ad-consent-save-failed'
  | 'settings-calibration-save-failed'
  | 'settings-notation-save-failed'
  | 'settings-reference-display-save-failed'
  | 'warmup-save-list-stale'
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
  | 'warmup-open-failed'
  | 'song-preparing';

export interface UiFeedbackMessageParameters {
  sourceName?: string;
  semitoneShift?: number;
  tempoPercent?: number;
  /** The whole percent of an automatic reference analysis done so far. */
  percent?: number;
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
    'audio-worklet-unavailable': '이 브라우저는 템포 유지 키 조절을 지원하지 않습니다. 원키 재생은 가능합니다.',
    'insufficient-memory': '이 기기의 메모리에서는 안정적인 키 조절을 지원하지 않습니다. 원키 재생은 가능합니다.',
    'preflight-failed': '이 기기에서 키 조절 사전 검증을 완료하지 못했습니다. 원키 재생은 가능합니다.',
    'render-failed': '이 기기에서 안정적인 키 조절 음원을 준비하지 못했습니다. 원키 재생은 가능합니다.'
  },
  en: {
    'audio-worklet-unavailable': 'This browser does not support tempo-preserving key changes. Original key playback remains available.',
    'insufficient-memory': 'This device does not have enough memory for stable key changes. Original key playback remains available.',
    'preflight-failed': 'This device could not complete the key-change preflight. Original key playback remains available.',
    'render-failed': 'This device could not prepare a stable key-shifted version. Original key playback remains available.'
  },
  ja: {
    'audio-worklet-unavailable': 'このブラウザはテンポを保ったキー変更に対応していません。原キーでの再生は利用できます。',
    'insufficient-memory': 'このデバイスのメモリでは安定したキー変更を利用できません。原キーでの再生は利用できます。',
    'preflight-failed': 'このデバイスでキー変更の事前確認を完了できませんでした。原キーでの再生は利用できます。',
    'render-failed': 'このデバイスで安定したキー変更音源を準備できませんでした。原キーでの再生は利用できます。'
  },
  'zh-CN': {
    'audio-worklet-unavailable': '此浏览器不支持保持速度的移调。仍可按原调播放。',
    'insufficient-memory': '此设备的内存不足以稳定移调。仍可按原调播放。',
    'preflight-failed': '此设备未能完成移调预检。仍可按原调播放。',
    'render-failed': '此设备未能准备稳定的移调音频。仍可按原调播放。'
  },
  'zh-TW': {
    'audio-worklet-unavailable': '此瀏覽器不支援保持速度的移調。仍可按原調播放。',
    'insufficient-memory': '此裝置的記憶體不足以穩定移調。仍可按原調播放。',
    'preflight-failed': '此裝置未能完成移調預先檢查。仍可按原調播放。',
    'render-failed': '此裝置未能準備穩定的移調音訊。仍可按原調播放。'
  },
  es: {
    'audio-worklet-unavailable': 'Este navegador no admite cambios de tono sin alterar el tempo. La reproducción en el tono original sigue disponible.',
    'insufficient-memory': 'Este dispositivo no tiene memoria suficiente para cambiar el tono de forma estable. La reproducción en el tono original sigue disponible.',
    'preflight-failed': 'Este dispositivo no pudo completar la comprobación del cambio de tono. La reproducción en el tono original sigue disponible.',
    'render-failed': 'Este dispositivo no pudo preparar una versión estable con el tono cambiado. La reproducción en el tono original sigue disponible.'
  }
};

const playbackFailureMessages: Record<AppLocale, Record<PlaybackFailureReason, string>> = {
  ko: {
    'audio-worklet-unavailable': '이 브라우저에서 키를 바꾼 원곡 재생을 시작할 수 없습니다.',
    'insufficient-memory': '이 기기의 메모리에서는 키를 바꾼 원곡 재생을 시작할 수 없습니다.',
    'preflight-failed': '키 조절 사전 검증에 실패해 원곡 재생을 시작할 수 없습니다.',
    'render-failed': '안정적인 키 조절 음원을 만들지 못해 원곡 재생을 시작할 수 없습니다.',
    'source-not-loaded': '먼저 원곡 파일을 불러오세요.',
    'audio-unavailable': '오디오 출력을 시작할 수 없어 원곡을 재생하지 못했습니다. 다른 앱의 소리를 멈춘 뒤 다시 시도하세요.',
    'unknown': '원곡 재생을 시작할 수 없습니다.'
  },
  en: {
    'audio-worklet-unavailable': 'Could not start key-shifted playback in this browser.',
    'insufficient-memory': 'Could not start key-shifted playback with this device’s available memory.',
    'preflight-failed': 'Could not start playback because key-change preflight failed.',
    'render-failed': 'Could not start playback because a stable key-shifted version was unavailable.',
    'source-not-loaded': 'Load the source audio before starting playback.',
    'audio-unavailable': 'Could not start playback because audio output is unavailable. Stop audio in other apps and try again.',
    'unknown': 'Could not start source playback.'
  },
  ja: {
    'audio-worklet-unavailable': 'このブラウザではキーを変更した原曲の再生を開始できません。',
    'insufficient-memory': 'このデバイスのメモリではキーを変更した原曲の再生を開始できません。',
    'preflight-failed': 'キー変更の事前確認に失敗したため、原曲の再生を開始できません。',
    'render-failed': '安定したキー変更音源を準備できなかったため、原曲の再生を開始できません。',
    'source-not-loaded': '再生を始める前に原曲を読み込んでください。',
    'audio-unavailable': 'オーディオ出力を開始できないため、原曲を再生できません。他のアプリの音声を止めてから、もう一度お試しください。',
    'unknown': '原曲の再生を開始できません。'
  },
  'zh-CN': {
    'audio-worklet-unavailable': '此浏览器无法开始播放移调后的原曲。',
    'insufficient-memory': '此设备的可用内存不足，无法开始播放移调后的原曲。',
    'preflight-failed': '移调预检失败，无法开始播放原曲。',
    'render-failed': '无法准备稳定的移调音频，因此无法开始播放原曲。',
    'source-not-loaded': '请先加载原曲，再开始播放。',
    'audio-unavailable': '无法启动音频输出，因此无法播放原曲。请停止其他应用的声音后重试。',
    'unknown': '无法开始播放原曲。'
  },
  'zh-TW': {
    'audio-worklet-unavailable': '此瀏覽器無法開始播放移調後的原曲。',
    'insufficient-memory': '此裝置的可用記憶體不足，無法開始播放移調後的原曲。',
    'preflight-failed': '移調預先檢查失敗，無法開始播放原曲。',
    'render-failed': '無法準備穩定的移調音訊，因此無法開始播放原曲。',
    'source-not-loaded': '請先載入原曲，再開始播放。',
    'audio-unavailable': '無法啟動音訊輸出，因此無法播放原曲。請停止其他應用程式的聲音後再試一次。',
    'unknown': '無法開始播放原曲。'
  },
  es: {
    'audio-worklet-unavailable': 'No se pudo iniciar la reproducción con el tono cambiado en este navegador.',
    'insufficient-memory': 'No se pudo iniciar la reproducción con el tono cambiado con la memoria disponible.',
    'preflight-failed': 'No se pudo iniciar la reproducción porque falló la comprobación del cambio de tono.',
    'render-failed': 'No se pudo iniciar la reproducción porque no había una versión estable con el tono cambiado.',
    'source-not-loaded': 'Carga el audio original antes de iniciar la reproducción.',
    'audio-unavailable': 'No se pudo iniciar la reproducción porque la salida de audio no está disponible. Detén el audio de otras aplicaciones e inténtalo de nuevo.',
    'unknown': 'No se pudo iniciar la reproducción.'
  }
};

const referenceLegendMessages: Record<AppLocale, Record<'manual' | 'automatic', string>> = {
  ko: {
    manual: '주황 점선은 기준음, 파란 선은 내 목소리입니다.',
    automatic: '주황 점선은 자동 분석 기준선, 파란 선은 내 목소리입니다.'
  },
  en: {
    manual: 'The orange dashed line is the reference pitch; the blue line is your voice.',
    automatic: 'The orange dashed line is the automatic reference estimate; the blue line is your voice.'
  },
  ja: {
    manual: 'オレンジの破線は基準音、青い線はあなたの声です。',
    automatic: 'オレンジの破線は自動解析の基準線、青い線はあなたの声です。'
  },
  'zh-CN': {
    manual: '橙色虚线是参考音，蓝线是你的声音。',
    automatic: '橙色虚线是自动分析参考线，蓝线是你的声音。'
  },
  'zh-TW': {
    manual: '橙色虛線是參考音，藍線是你的聲音。',
    automatic: '橙色虛線是自動分析參考線，藍線是你的聲音。'
  },
  es: {
    manual: 'La línea naranja discontinua es el tono de referencia; la línea azul es tu voz.',
    automatic: 'La línea naranja discontinua es la referencia automática; la línea azul es tu voz.'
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
  notEnough: string;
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
    notEnough: '목표음에 맞춰 부른 구간이 충분하지 않아 요약할 수 없습니다.',
    onTarget: (percent) => `목표음 ±25센트 이내: ${percent}%`,
    meanDeviation: (cents) => `평균 차이: ${cents}센트`,
    sectionsTitle: '계속 높거나 낮았던 구간',
    section: (side, start, end) => `${start}–${end} ${side === 'high' ? '높음' : '낮음'}`,
    noSections: '0.5초 이상 계속 높거나 낮았던 구간은 없습니다.',
    estimateNote: '원곡 자동 분석 추정치를 기준으로 측정한 결과이며 정확한 채점이 아닙니다.'
  },
  en: {
    title: 'Take summary',
    notEnough: 'Not enough singing against a target note to summarize this take.',
    onTarget: (percent) => `Within ±25 cents of the target: ${percent}%`,
    meanDeviation: (cents) => `Average deviation: ${cents} cents`,
    sectionsTitle: 'Sections that stayed high or low',
    section: (side, start, end) => `${start}–${end} ${side}`,
    noSections: 'No section stayed high or low for 0.5 s or longer.',
    estimateNote: 'Measured against an automatic estimate of the song, not an exact grade.'
  },
  ja: {
    title: 'テイクの要約',
    notEnough: '目標音に合わせて歌った部分が少ないため、このテイクは要約できません。',
    onTarget: (percent) => `目標音から±25セント以内: ${percent}%`,
    meanDeviation: (cents) => `平均のずれ: ${cents}セント`,
    sectionsTitle: '高め・低めが続いた区間',
    section: (side, start, end) => `${start}–${end} ${side === 'high' ? '高め' : '低め'}`,
    noSections: '0.5秒以上高め・低めが続いた区間はありません。',
    estimateNote: '曲の自動解析による推定に対して測ったもので、正確な採点ではありません。'
  },
  'zh-CN': {
    title: '本次录音小结',
    notEnough: '对照目标音演唱的时间不足，无法为本次录音生成小结。',
    onTarget: (percent) => `与目标音相差 ±25 音分以内：${percent}%`,
    meanDeviation: (cents) => `平均偏差：${cents} 音分`,
    sectionsTitle: '持续偏高或偏低的段落',
    section: (side, start, end) => `${start}–${end} ${side === 'high' ? '偏高' : '偏低'}`,
    noSections: '没有持续偏高或偏低 0.5 秒以上的段落。',
    estimateNote: '这是对照歌曲自动分析估计值的测量，并非精确评分。'
  },
  'zh-TW': {
    title: '本次錄音摘要',
    notEnough: '對照目標音演唱的時間不足，無法為本次錄音產生摘要。',
    onTarget: (percent) => `與目標音相差 ±25 音分以內：${percent}%`,
    meanDeviation: (cents) => `平均偏差：${cents} 音分`,
    sectionsTitle: '持續偏高或偏低的段落',
    section: (side, start, end) => `${start}–${end} ${side === 'high' ? '偏高' : '偏低'}`,
    noSections: '沒有持續偏高或偏低 0.5 秒以上的段落。',
    estimateNote: '這是對照歌曲自動分析估計值的測量，並非精確評分。'
  },
  es: {
    title: 'Resumen de la toma',
    notEnough: 'No hay suficiente canto con una nota objetivo para resumir esta toma.',
    onTarget: (percent) => `Dentro de ±25 cents del objetivo: ${percent} %`,
    meanDeviation: (cents) => `Desviación media: ${cents} cents`,
    sectionsTitle: 'Secciones que se mantuvieron altas o bajas',
    section: (side, start, end) => `${start}–${end} ${side === 'high' ? 'alto' : 'bajo'}`,
    noSections: 'Ninguna sección se mantuvo alta o baja durante 0,5 s o más.',
    estimateNote: 'Medido frente a una estimación automática de la canción; no es una calificación exacta.'
  }
};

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
  recordingDeleteFailed: string;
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
  privacyPolicyLinkLabel: string;
  contactTitle: string;
  contactDescription: string;
  contactAction: string;
}

const settingsDataMessages: Record<AppLocale, SettingsDataCopy> = {
  ko: {
    recordingsTitle: '저장된 녹음',
    recordingsDescription: '확정한 녹음은 이 브라우저에만 저장됩니다. 필요 없는 녹음은 여기에서 삭제하세요.',
    recordingsEmpty: '저장된 녹음이 없습니다.',
    recordingsLoadFailed: '저장된 녹음 목록을 불러오지 못했습니다.',
    recordingFreeSingName: '그냥 불러 보기',
    recordingNameFallback: '삭제된 곡',
    recordingVideoLabel: '영상 녹음',
    recordingAudioLabel: '오디오 녹음',
    recordingOpenAction: '열기',
    recordingOpening: '여는 중…',
    recordingDeleteAction: '삭제',
    recordingDeleteDialogTitle: '이 녹음을 삭제할까요?',
    recordingDeleteDialogBody: '이 녹음과 피치 기록은 이 브라우저에서 삭제되며 되돌릴 수 없습니다.',
    recordingDeleteFailed: '녹음을 삭제하지 못했습니다. 다시 시도하세요.',
    deleteAllTitle: '모든 로컬 데이터 삭제',
    deleteAllDescription: '저장한 템플릿, 원곡 파일, 녹음, 설정을 이 브라우저에서 모두 지웁니다.',
    deleteAllAction: '모든 로컬 데이터 삭제',
    deleteAllDialogTitle: '모든 로컬 데이터를 삭제할까요?',
    deleteAllDialogBody: '저장한 템플릿, 원곡 파일, 녹음, 설정이 모두 삭제되며 되돌릴 수 없습니다. 삭제 후 앱이 초기 상태로 다시 시작됩니다.',
    deleteAllFailed: '로컬 데이터를 삭제하지 못했습니다. 다시 시도하세요.',
    deleteAllBlocked: '다른 탭에서 이 앱을 닫은 뒤 다시 시도해 주세요.',
    cancelAction: '취소',
    confirmDeleteAction: '삭제',
    noticesLinkLabel: '오픈소스 라이선스 고지',
    privacyPolicyLinkLabel: '개인정보처리방침',
    contactTitle: '문의 / 버그 신고',
    contactDescription: '문제나 제안이 있으면 이메일로 보내주세요. 녹음이나 파일은 자동으로 첨부되지 않습니다.',
    contactAction: '이메일 보내기'
  },
  en: {
    recordingsTitle: 'Saved recordings',
    recordingsDescription: 'Confirmed recordings are stored only in this browser. Delete the ones you no longer need here.',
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
    recordingDeleteDialogBody: 'This recording and its pitch history will be deleted from this browser and cannot be restored.',
    recordingDeleteFailed: 'Could not delete the recording. Try again.',
    deleteAllTitle: 'Delete all local data',
    deleteAllDescription: 'Removes every saved template, source file, recording, and setting from this browser.',
    deleteAllAction: 'Delete all local data',
    deleteAllDialogTitle: 'Delete all local data?',
    deleteAllDialogBody: 'Every saved template, source file, recording, and setting will be deleted and cannot be restored. The app restarts in its initial state afterwards.',
    deleteAllFailed: 'Could not delete the local data. Try again.',
    deleteAllBlocked: 'Close this app in your other tabs, then try deleting again.',
    cancelAction: 'Cancel',
    confirmDeleteAction: 'Delete',
    noticesLinkLabel: 'Open-source license notices',
    privacyPolicyLinkLabel: 'Privacy policy',
    contactTitle: 'Contact / bug reports',
    contactDescription: 'Send problems or suggestions by email. Recordings and files are never attached automatically.',
    contactAction: 'Send email'
  },
  ja: {
    recordingsTitle: '保存した録音',
    recordingsDescription: '確定した録音はこのブラウザにのみ保存されます。不要な録音はここで削除してください。',
    recordingsEmpty: '保存した録音はありません。',
    recordingsLoadFailed: '保存した録音の一覧を読み込めませんでした。',
    recordingFreeSingName: '自由に歌う',
    recordingNameFallback: '削除した曲',
    recordingVideoLabel: '動画録音',
    recordingAudioLabel: '音声録音',
    recordingOpenAction: '開く',
    recordingOpening: '開いています…',
    recordingDeleteAction: '削除',
    recordingDeleteDialogTitle: 'この録音を削除しますか？',
    recordingDeleteDialogBody: 'この録音とピッチ記録はこのブラウザから削除され、元に戻せません。',
    recordingDeleteFailed: '録音を削除できませんでした。もう一度お試しください。',
    deleteAllTitle: 'すべてのローカルデータを削除',
    deleteAllDescription: '保存したテンプレート、原曲ファイル、録音、設定をこのブラウザからすべて消去します。',
    deleteAllAction: 'すべてのローカルデータを削除',
    deleteAllDialogTitle: 'すべてのローカルデータを削除しますか？',
    deleteAllDialogBody: '保存したテンプレート、原曲ファイル、録音、設定がすべて削除され、元に戻せません。削除後、アプリは初期状態で再起動します。',
    deleteAllFailed: 'ローカルデータを削除できませんでした。もう一度お試しください。',
    deleteAllBlocked: '他のタブでこのアプリを閉じてから、もう一度お試しください。',
    cancelAction: 'キャンセル',
    confirmDeleteAction: '削除',
    noticesLinkLabel: 'オープンソースライセンス表記',
    privacyPolicyLinkLabel: 'プライバシーポリシー',
    contactTitle: 'お問い合わせ / バグ報告',
    contactDescription: '問題や提案はメールでお送りください。録音やファイルが自動で添付されることはありません。',
    contactAction: 'メールを送る'
  },
  'zh-CN': {
    recordingsTitle: '已保存的录音',
    recordingsDescription: '确认保存的录音仅存储在此浏览器中。可以在这里删除不需要的录音。',
    recordingsEmpty: '没有已保存的录音。',
    recordingsLoadFailed: '无法加载已保存的录音列表。',
    recordingFreeSingName: '自由演唱',
    recordingNameFallback: '已删除的歌曲',
    recordingVideoLabel: '视频录音',
    recordingAudioLabel: '音频录音',
    recordingOpenAction: '打开',
    recordingOpening: '正在打开…',
    recordingDeleteAction: '删除',
    recordingDeleteDialogTitle: '要删除此录音吗？',
    recordingDeleteDialogBody: '此录音及其音高记录将从此浏览器中删除，且无法恢复。',
    recordingDeleteFailed: '无法删除录音，请重试。',
    deleteAllTitle: '删除所有本地数据',
    deleteAllDescription: '将从此浏览器中清除所有已保存的模板、原曲文件、录音和设置。',
    deleteAllAction: '删除所有本地数据',
    deleteAllDialogTitle: '要删除所有本地数据吗？',
    deleteAllDialogBody: '所有已保存的模板、原曲文件、录音和设置都将被删除，且无法恢复。删除后应用将以初始状态重新启动。',
    deleteAllFailed: '无法删除本地数据，请重试。',
    deleteAllBlocked: '请先在其他标签页关闭此应用，然后重试。',
    cancelAction: '取消',
    confirmDeleteAction: '删除',
    noticesLinkLabel: '开源许可证声明',
    privacyPolicyLinkLabel: '隐私政策',
    contactTitle: '联系 / 错误报告',
    contactDescription: '如有问题或建议，请通过电子邮件发送。录音和文件不会被自动附加。',
    contactAction: '发送邮件'
  },
  'zh-TW': {
    recordingsTitle: '已儲存的錄音',
    recordingsDescription: '確認儲存的錄音僅保存在此瀏覽器中。可以在這裡刪除不需要的錄音。',
    recordingsEmpty: '沒有已儲存的錄音。',
    recordingsLoadFailed: '無法載入已儲存的錄音清單。',
    recordingFreeSingName: '自由演唱',
    recordingNameFallback: '已刪除的歌曲',
    recordingVideoLabel: '影片錄音',
    recordingAudioLabel: '音訊錄音',
    recordingOpenAction: '開啟',
    recordingOpening: '正在開啟…',
    recordingDeleteAction: '刪除',
    recordingDeleteDialogTitle: '要刪除此錄音嗎？',
    recordingDeleteDialogBody: '此錄音及其音高記錄將從此瀏覽器中刪除，且無法復原。',
    recordingDeleteFailed: '無法刪除錄音，請再試一次。',
    deleteAllTitle: '刪除所有本機資料',
    deleteAllDescription: '將從此瀏覽器中清除所有已儲存的範本、原曲檔案、錄音與設定。',
    deleteAllAction: '刪除所有本機資料',
    deleteAllDialogTitle: '要刪除所有本機資料嗎？',
    deleteAllDialogBody: '所有已儲存的範本、原曲檔案、錄音與設定都將被刪除，且無法復原。刪除後 App 將以初始狀態重新啟動。',
    deleteAllFailed: '無法刪除本機資料，請再試一次。',
    deleteAllBlocked: '請先在其他分頁關閉此 App，然後再試一次。',
    cancelAction: '取消',
    confirmDeleteAction: '刪除',
    noticesLinkLabel: '開源授權聲明',
    privacyPolicyLinkLabel: '隱私權政策',
    contactTitle: '聯絡 / 錯誤回報',
    contactDescription: '如有問題或建議，請透過電子郵件寄送。錄音和檔案不會被自動附加。',
    contactAction: '寄送郵件'
  },
  es: {
    recordingsTitle: 'Grabaciones guardadas',
    recordingsDescription: 'Las grabaciones confirmadas se guardan solo en este navegador. Elimina aquí las que ya no necesites.',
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
    recordingDeleteDialogBody: 'Esta grabación y su historial de tono se eliminarán de este navegador y no se podrán restaurar.',
    recordingDeleteFailed: 'No se pudo eliminar la grabación. Inténtalo de nuevo.',
    deleteAllTitle: 'Eliminar todos los datos locales',
    deleteAllDescription: 'Borra de este navegador todas las plantillas, archivos de origen, grabaciones y ajustes guardados.',
    deleteAllAction: 'Eliminar todos los datos locales',
    deleteAllDialogTitle: '¿Eliminar todos los datos locales?',
    deleteAllDialogBody: 'Todas las plantillas, archivos de origen, grabaciones y ajustes guardados se eliminarán y no se podrán restaurar. Después, la app se reinicia en su estado inicial.',
    deleteAllFailed: 'No se pudieron eliminar los datos locales. Inténtalo de nuevo.',
    deleteAllBlocked: 'Cierra esta app en las demás pestañas y vuelve a intentarlo.',
    cancelAction: 'Cancelar',
    confirmDeleteAction: 'Eliminar',
    noticesLinkLabel: 'Avisos de licencias de código abierto',
    privacyPolicyLinkLabel: 'Política de privacidad',
    contactTitle: 'Contacto / informes de errores',
    contactDescription: 'Envía problemas o sugerencias por correo electrónico. Las grabaciones y los archivos nunca se adjuntan automáticamente.',
    contactAction: 'Enviar correo'
  }
};

export function settingsDataCopy(locale: AppLocale): SettingsDataCopy {
  return settingsDataMessages[locale];
}

/** The Android app's ad copy (Native app ads 5): the first-launch ad choice and its Settings controls. */
export interface NativeAdCopy {
  choiceTitle: string;
  choiceBody: string;
  choiceGroupLabel: string;
  personalisedOption: string;
  nonPersonalisedOption: string;
  settingsLegend: string;
  settingsHint: string;
  privacyOptionsAction: string;
}

const nativeAdMessages: Record<AppLocale, NativeAdCopy> = {
  ko: {
    choiceTitle: '광고 설정을 선택하세요',
    choiceBody: '연습 녹음, 원곡 파일, 템플릿은 이 기기에만 저장됩니다. Vocal Drill은 Google AdMob 광고를 표시하며, Google AdMob은 광고를 표시하고 측정하기 위해 광고 ID 같은 기기 데이터를 처리할 수 있습니다. 이 선택은 나중에 설정에서 바꿀 수 있습니다.',
    choiceGroupLabel: '광고 맞춤 설정',
    personalisedOption: '맞춤형 광고',
    nonPersonalisedOption: '비맞춤형 광고',
    settingsLegend: '광고',
    settingsHint: 'Google AdMob 광고는 홈과 설정 화면 하단에만 표시됩니다. 비맞춤형 광고는 과거 활동을 기반으로 하지 않지만, 노출 빈도 제한과 부정 행위 방지를 위해 기기 데이터를 사용합니다.',
    privacyOptionsAction: '광고 개인정보 옵션'
  },
  en: {
    choiceTitle: 'Choose your ad setting',
    choiceBody: 'Your practice recordings, source files and templates stay on this device. Vocal Drill shows ads from Google AdMob, which may process device data such as an advertising ID to show and measure ads. You can change this choice later in Settings.',
    choiceGroupLabel: 'Ad personalisation',
    personalisedOption: 'Personalised ads',
    nonPersonalisedOption: 'Non-personalised ads',
    settingsLegend: 'Ads',
    settingsHint: 'Ads from Google AdMob appear only at the bottom of Home and Settings. Non-personalised ads are not based on your past activity, but still use device data to limit how often an ad is shown and to prevent fraud.',
    privacyOptionsAction: 'Ad privacy options'
  },
  ja: {
    choiceTitle: '広告の設定を選んでください',
    choiceBody: '練習の録音、原曲ファイル、テンプレートはこのデバイスにのみ保存されます。Vocal Drill は Google AdMob の広告を表示します。Google AdMob は広告の表示と測定のため、広告 ID などのデバイスデータを処理することがあります。この選択は後から設定で変更できます。',
    choiceGroupLabel: '広告のパーソナライズ',
    personalisedOption: 'パーソナライズド広告',
    nonPersonalisedOption: '非パーソナライズド広告',
    settingsLegend: '広告',
    settingsHint: 'Google AdMob の広告はホームと設定の下部にのみ表示されます。非パーソナライズド広告は過去の行動に基づきませんが、表示回数の制限や不正防止のためにデバイスデータを使用します。',
    privacyOptionsAction: '広告のプライバシー設定'
  },
  'zh-CN': {
    choiceTitle: '选择广告设置',
    choiceBody: '练习录音、原曲文件和模板只保存在此设备上。Vocal Drill 会显示 Google AdMob 广告，Google AdMob 可能会处理广告 ID 等设备数据，用于展示和衡量广告。你可以稍后在设置中更改此选择。',
    choiceGroupLabel: '广告个性化',
    personalisedOption: '个性化广告',
    nonPersonalisedOption: '非个性化广告',
    settingsLegend: '广告',
    settingsHint: 'Google AdMob 广告只显示在主页和设置页底部。非个性化广告不基于你过去的活动，但仍会使用设备数据来限制展示频率和防止欺诈。',
    privacyOptionsAction: '广告隐私选项'
  },
  'zh-TW': {
    choiceTitle: '選擇廣告設定',
    choiceBody: '練習錄音、原曲檔案和範本只會儲存在這部裝置上。Vocal Drill 會顯示 Google AdMob 廣告，Google AdMob 可能會處理廣告 ID 等裝置資料，用於顯示和評估廣告。你可以稍後在設定中變更這個選擇。',
    choiceGroupLabel: '廣告個人化',
    personalisedOption: '個人化廣告',
    nonPersonalisedOption: '非個人化廣告',
    settingsLegend: '廣告',
    settingsHint: 'Google AdMob 廣告只會顯示在首頁和設定頁底部。非個人化廣告不會根據你過去的活動，但仍會使用裝置資料來限制顯示頻率及防範詐騙。',
    privacyOptionsAction: '廣告隱私權選項'
  },
  es: {
    choiceTitle: 'Elige tu configuración de anuncios',
    choiceBody: 'Tus grabaciones de práctica, archivos de origen y plantillas se quedan en este dispositivo. Vocal Drill muestra anuncios de Google AdMob, que puede tratar datos del dispositivo, como un ID de publicidad, para mostrar y medir anuncios. Puedes cambiar esta opción más tarde en Configuración.',
    choiceGroupLabel: 'Personalización de anuncios',
    personalisedOption: 'Anuncios personalizados',
    nonPersonalisedOption: 'Anuncios no personalizados',
    settingsLegend: 'Anuncios',
    settingsHint: 'Los anuncios de Google AdMob solo aparecen en la parte inferior de Inicio y Configuración. Los anuncios no personalizados no se basan en tu actividad anterior, pero siguen usando datos del dispositivo para limitar la frecuencia y prevenir el fraude.',
    privacyOptionsAction: 'Opciones de privacidad de anuncios'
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
  en: { '설정': 'Settings', '보컬 연습': 'Vocal Practice', '오늘의 연습': "Today's practice", '새 연습 만들기': 'New practice', '연습 노트': 'Practice notes', '저장한 연습': 'Saved practices', '전체': 'All', '노래': 'Song', '워밍업': 'Warm-up', '최근': 'Recent', '목 풀기': 'Warm up', '워밍업 만들기': 'Create warm-up', '화면 모드': 'Display mode', '테마 선택': 'Theme', '시스템': 'System', '라이트': 'Light', '다크': 'Dark', '마이크 기준 보정': 'Microphone calibration', '첫 실행 광고': 'Launch ad', '허용': 'Allow', '허용 안 함': 'Do not allow', '로컬 처리': 'Local processing' },
  ja: { '설정': '設定', '보컬 연습': 'ボーカル練習', '오늘의 연습': '今日の練習', '새 연습 만들기': '新しい練習を作成', '연습 노트': '練習ノート', '저장한 연습': '保存した練習', '전체': 'すべて', '노래': '曲', '워밍업': 'ウォームアップ', '최근': '最近', '목 풀기': 'ウォームアップ', '워밍업 만들기': 'ウォームアップを作成', '화면 모드': '表示モード', '테마 선택': 'テーマ', '시스템': 'システム', '라이트': 'ライト', '다크': 'ダーク', '마이크 기준 보정': 'マイク基準補正', '첫 실행 광고': '起動時の広告', '허용': '許可', '허용 안 함': '許可しない', '로컬 처리': 'ローカル処理' },
  'zh-CN': { '설정': '设置', '보컬 연습': '声乐练习', '오늘의 연습': '今日练习', '새 연습 만들기': '新建练习', '연습 노트': '练习笔记', '저장한 연습': '已保存练习', '전체': '全部', '노래': '歌曲', '워밍업': '热身', '최근': '最近', '목 풀기': '热身', '워밍업 만들기': '创建热身练习', '화면 모드': '显示模式', '테마 선택': '主题', '시스템': '系统', '라이트': '浅色', '다크': '深色', '마이크 기준 보정': '麦克风校准', '첫 실행 광고': '启动广告', '허용': '允许', '허용 안 함': '不允许', '로컬 처리': '本地处理' },
  'zh-TW': { '설정': '設定', '보컬 연습': '聲樂練習', '오늘의 연습': '今日練習', '새 연습 만들기': '建立練習', '연습 노트': '練習筆記', '저장한 연습': '已儲存練習', '전체': '全部', '노래': '歌曲', '워밍업': '暖身', '최근': '最近', '목 풀기': '暖身', '워밍업 만들기': '建立暖身練習', '화면 모드': '顯示模式', '테마 선택': '主題', '시스템': '系統', '라이트': '淺色', '다크': '深色', '마이크 기준 보정': '麥克風校正', '첫 실행 광고': '啟動廣告', '허용': '允許', '허용 안 함': '不允許', '로컬 처리': '本機處理' },
  es: { '설정': 'Configuración', '보컬 연습': 'Práctica vocal', '오늘의 연습': 'Práctica de hoy', '새 연습 만들기': 'Crear práctica', '연습 노트': 'Notas de práctica', '저장한 연습': 'Prácticas guardadas', '전체': 'Todas', '노래': 'Canción', '워밍업': 'Calentamiento', '최근': 'Recientes', '목 풀기': 'Calentamiento', '워밍업 만들기': 'Crear calentamiento', '화면 모드': 'Modo de pantalla', '테마 선택': 'Tema', '시스템': 'Sistema', '라이트': 'Claro', '다크': 'Oscuro', '마이크 기준 보정': 'Calibración del micrófono', '첫 실행 광고': 'Anuncio de inicio', '허용': 'Permitir', '허용 안 함': 'No permitir', '로컬 처리': 'Procesamiento local' }
};

const supplementaryCopy: Record<AppLocale, Record<string, string>> = {
  ko: {},
  en: {
    '연습 제목': 'Practice title',
    '연습 끝내기': 'End practice',
    '현재 키 조절': 'Current key controls',
    '키 한 반음 낮춤': 'Lower key by one semitone',
    '키 한 반음 높임': 'Raise key by one semitone',
    '마이크 권한이 없어 피치 보기와 녹음은 숨겼습니다. 브라우저 설정에서 권한을 허용한 뒤 페이지를 다시 여세요.': 'Pitch monitoring and recording are hidden because microphone access is unavailable. Allow access in your browser settings, then reload the page.',
    '로컬 녹음 안내': 'Local recording notice',
    '이어폰을 사용하고 있나요?': 'Are you using headphones?',
    '원곡 소리가 스피커에서 마이크로 들어가면 녹음에 섞일 수 있습니다. 녹음에는 내 목소리와 피치 화면만 저장되며, 원곡은 포함되지 않습니다.': 'If source audio from your speakers enters the microphone, it may be mixed into the recording. Only your voice and the pitch display are saved; the source audio is not included.',
    '취소': 'Cancel',
    '부터': 'to',
    '도': 'C', '레': 'D', '미': 'E', '파': 'F', '솔': 'G', '라': 'A', '시': 'B',
    '녹음 방식': 'Recording mode',
    '음성 + 피치': 'Voice + pitch',
    '카메라 포함': 'Include camera',
    '기본: 내 목소리와 큰 피치 그래프를 저장합니다.': 'Default: saves your voice with a full-size pitch graph.',
    '카메라 영상과 목소리, 피치 오버레이를 함께 저장합니다.': 'Saves camera video, your voice, and a pitch overlay together.',
    '한 구간씩': 'Practice one section',
    '정확하게.': 'at a time.',
    '내 파일을 불러와 키와 반복을 정하고, 목소리의 피치 변화를 확인하세요.': 'Load your file, choose the key and repetitions, and check changes in your vocal pitch.',
    '선택한 분류에 저장한 연습이 없습니다.': 'There are no saved practices in this category.',
    '기준음': 'Reference pitch',
    '피아노 기준음': 'Piano reference',
    '스케일 연습': 'Scale practice',
    '시작음, 최고음, 간격, 방향을 정해 내 음역에 맞는 피아노 스케일을 만듭니다.': 'Choose a start note, highest note, interval, and direction to build a piano scale for your range.',
    '스케일 만들기': 'Create scale',
    '스케일 수정': 'Edit scale',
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
    '자동 분석 기준선': 'Automatic reference estimate',
    '이 기기에서 원곡을 분석해 기준선을 만듭니다. 반주가 복잡하면 일부 음이 다를 수 있습니다.': 'This device estimates a reference line from the source. Dense accompaniment can make some notes inaccurate.',
    '자동 기준선 분석': 'Analyze reference locally',
    '분석 다시 하기': 'Analyze again',
    '저장하고 연습 시작을 누르면 이 템플릿에 저장됩니다.': 'Save and start practice to keep this in the template.',
    '분석 중…': 'Analyzing…',
    '파형은 소리 크기, 아래 레인은 이 기기에서 추정한 원곡 기준선입니다.': 'The waveform shows volume; the lane below is this device’s estimated source reference.',
    '자동 분석 기준선과 옥타브': 'Automatic reference estimate and octave',
    '주황 점선은 자동 분석 기준선, 파란 선은 내 목소리입니다.': 'The orange dashed line is the automatic reference estimate; the blue line is your voice.',
    '로컬 보컬 연습': 'Local vocal practice',
    '연습을 시작합니다.': 'Let’s start practicing.',
    '원곡, 목소리, 녹음은 이 기기 밖으로 전송하지 않습니다.': 'Source audio, your voice, and recordings never leave this device.',
    '광고': 'Ad',
    '연습 시작': 'Start practice',
    '연습 종류 필터': 'Practice type filter',
    '원곡 파일': 'Source file',
    '이 파일은 이 브라우저에 저장된 상태로 유지됩니다.': 'This file stays stored in this browser.',
    '선택한 원곡': 'Selected song',
    '이 기기에서만 재생합니다.': 'Plays only on this device.',
    '다른 파일 선택': 'Choose a different file',
    '파일 선택': 'Choose file',
    '연습할 원곡을 선택하세요': 'Choose a song to practice',
    'MP3, M4A, WAV · 50MB · 10분 이하': 'MP3, M4A, WAV · 50MB · up to 10 minutes',
    '연습 수정': 'Edit practice',
    '새 연습 템플릿': 'New practice template',
    '저장한 설정': 'Saved settings',
    '내 파일로 시작': 'Start with your file',
    '노래 연습 수정': 'Edit song practice',
    '노래 연습 만들기': 'Create song practice',
    '파일은 이 브라우저 안에서만 재생과 키 조절에 사용됩니다.': 'The file is used for playback and key changes only inside this browser.',
    '템플릿 이름': 'Template name',
    '재생 범위': 'Playback range',
    '비워 두면 곡 전체를 연습합니다.': 'Leave empty to practice the whole song.',
    '시작 시간': 'Start time',
    '끝 시간': 'End time',
    '변경사항 저장': 'Save changes',
    '저장하고 연습 시작': 'Save and start practice',
    '속도': 'Tempo',
    '속도 조절': 'Speed control',
    '재생 속도 조절': 'Playback speed control',
    '재생 속도 낮춤': 'Lower playback speed',
    '재생 속도 높임': 'Raise playback speed',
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
    '원곡 미리듣기': 'Source preview',
    '파형으로 구간 고르기': 'Pick a range on the waveform',
    '원곡 파형과 현재 재생 위치. 탭하면 해당 위치로 이동합니다.': 'Source waveform and current playback position. Tap to move to that position.',
    '현재 위치를 시작으로': 'Set start to current position',
    '현재 위치를 끝으로': 'Set end to current position',
    '선택 구간 미리듣기': 'Preview selected range',
    '시작점 드래그': 'Drag start point',
    '끝점 드래그': 'Drag end point',
    '연습 구간 시작 시간': 'Practice range start time',
    '연습 구간 끝 시간': 'Practice range end time',
    '수정': 'Edit',
    '삭제': 'Delete',
    '로컬 파일 삭제': 'Delete local file',
    '이 연습을 삭제할까요?': 'Delete this practice?',
    '템플릿과 이 브라우저에 저장된 원곡 파일이 삭제됩니다. 녹음 결과는 삭제하지 않습니다.': 'template and its source file stored in this browser will be deleted. Recordings are kept.',
    '로컬 녹음 삭제': 'Delete local recording',
    '녹음 결과를 삭제할까요?': 'Delete this recording?',
    '이 녹음과 피치 기록은 이 브라우저에서 삭제되며 되돌릴 수 없습니다.': 'This recording and its pitch history will be deleted from this browser and cannot be restored.',
    '안전 복구': 'Safe recovery',
    '중단된 녹음': 'Interrupted recordings',
    '녹음이 정상 종료되지 않았습니다. 남아 있는 부분을 먼저 확인하거나 직접 삭제할 수 있습니다.': 'A recording did not finish normally. Review the remaining portion first or delete it yourself.',
    '영상': 'Video',
    '오디오': 'Audio',
    '복구': 'Recover',
    '로컬 비디오 녹음': 'Local video recording',
    '로컬 오디오 녹음': 'Local audio recording',
    '복구 원본 삭제': 'Delete recovered original',
    '연습 결과': 'Practice result',
    '카메라와 피치 결과': 'Camera and pitch result',
    '오디오 전용 결과': 'Audio-only result',
    '방금 부른 흐름': 'What you just sang',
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
    '키 조절': 'Key control',
    '전체 곡': 'Full song',
    '새 노래 연습': 'New song practice',
    '저장된 템플릿을 찾을 수 없습니다.': 'Could not find the saved template.'
  },
  ja: {
    '연습 제목': '練習タイトル',
    '연습 끝내기': '練習を終了',
    '현재 키 조절': '現在のキー調整',
    '키 한 반음 낮춤': 'キーを1半音下げる',
    '키 한 반음 높임': 'キーを1半音上げる',
    '마이크 권한이 없어 피치 보기와 녹음은 숨겼습니다. 브라우저 설정에서 권한을 허용한 뒤 페이지를 다시 여세요.': 'マイクを利用できないため、ピッチ表示と録音を非表示にしています。ブラウザ設定でアクセスを許可してから、ページを再読み込みしてください。',
    '로컬 녹음 안내': 'ローカル録音の案内',
    '이어폰을 사용하고 있나요?': 'イヤホンを使用していますか？',
    '원곡 소리가 스피커에서 마이크로 들어가면 녹음에 섞일 수 있습니다. 녹음에는 내 목소리와 피치 화면만 저장되며, 원곡은 포함되지 않습니다.': 'スピーカーから流れた原曲がマイクに入ると、録音に混ざることがあります。保存されるのは声とピッチ表示だけで、原曲は含まれません。',
    '취소': 'キャンセル',
    '부터': 'から',
    '도': 'ド', '레': 'レ', '미': 'ミ', '파': 'ファ', '솔': 'ソ', '라': 'ラ', '시': 'シ',
    '녹음 방식': '録音方式',
    '음성 + 피치': '音声＋ピッチ',
    '카메라 포함': 'カメラを含める',
    '기본: 내 목소리와 큰 피치 그래프를 저장합니다.': '標準では、声と大きなピッチグラフを保存します。',
    '카메라 영상과 목소리, 피치 오버레이를 함께 저장합니다.': 'カメラ映像、声、ピッチオーバーレイを一緒に保存します。',
    '한 구간씩': '一節ずつ',
    '정확하게.': '正確に。',
    '내 파일을 불러와 키와 반복을 정하고, 목소리의 피치 변화를 확인하세요.': '自分のファイルを読み込み、キーと繰り返しを設定して、声のピッチ変化を確認しましょう。',
    '선택한 분류에 저장한 연습이 없습니다.': '選択した分類に保存した練習はありません。',
    '기준음': '基準音',
    '피아노 기준음': 'ピアノ基準音',
    '스케일 연습': 'スケール練習',
    '시작음, 최고음, 간격, 방향을 정해 내 음역에 맞는 피아노 스케일을 만듭니다.': '開始音・最高音・間隔・方向を選び、音域に合ったピアノスケールを作成します。',
    '스케일 만들기': 'スケールを作成',
    '스케일 수정': 'スケールを編集',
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
    '자동 분석 기준선': '自動解析の基準線',
    '이 기기에서 원곡을 분석해 기준선을 만듭니다. 반주가 복잡하면 일부 음이 다를 수 있습니다.': 'このデバイスで原曲を解析し、基準線を作成します。伴奏が複雑な場合、一部の音が異なることがあります。',
    '자동 기준선 분석': '基準線を自動解析',
    '분석 다시 하기': '再解析',
    '저장하고 연습 시작을 누르면 이 템플릿에 저장됩니다.': '保存して練習開始を押すと、このテンプレートに保存されます。',
    '분석 중…': '解析中…',
    '파형은 소리 크기, 아래 레인은 이 기기에서 추정한 원곡 기준선입니다.': '波形は音量を示し、下のレーンはこのデバイスが推定した原曲の基準線です。',
    '자동 분석 기준선과 옥타브': '自動解析の基準線とオクターブ',
    '주황 점선은 자동 분석 기준선, 파란 선은 내 목소리입니다.': 'オレンジの破線は自動解析の基準線、青い線はあなたの声です。',
    '로컬 보컬 연습': 'ローカルボーカル練習',
    '연습을 시작합니다.': '練習を始めます。',
    '원곡, 목소리, 녹음은 이 기기 밖으로 전송하지 않습니다.': '原曲、声、録音がこのデバイス外へ送信されることはありません。',
    '광고': '広告',
    '연습 시작': '練習を開始',
    '연습 종류 필터': '練習の種類フィルター',
    '원곡 파일': '原曲ファイル',
    '이 파일은 이 브라우저에 저장된 상태로 유지됩니다.': 'このファイルはこのブラウザに保存されたまま維持されます。',
    '선택한 원곡': '選択した原曲',
    '이 기기에서만 재생합니다.': 'このデバイスだけで再生します。',
    '다른 파일 선택': '別のファイルを選択',
    '파일 선택': 'ファイルを選択',
    '연습할 원곡을 선택하세요': '練習する原曲を選択してください',
    'MP3, M4A, WAV · 50MB · 10분 이하': 'MP3・M4A・WAV · 50MB · 10分以内',
    '연습 수정': '練習を編集',
    '새 연습 템플릿': '新しい練習テンプレート',
    '저장한 설정': '保存した設定',
    '내 파일로 시작': '自分のファイルで開始',
    '노래 연습 수정': '曲の練習を編集',
    '노래 연습 만들기': '曲の練習を作成',
    '파일은 이 브라우저 안에서만 재생과 키 조절에 사용됩니다.': 'ファイルはこのブラウザ内でのみ再生とキー調整に使用されます。',
    '템플릿 이름': 'テンプレート名',
    '재생 범위': '再生範囲',
    '비워 두면 곡 전체를 연습합니다.': '空のままにすると曲全体を練習します。',
    '시작 시간': '開始時間',
    '끝 시간': '終了時間',
    '변경사항 저장': '変更を保存',
    '저장하고 연습 시작': '保存して練習開始',
    '속도': '速度',
    '속도 조절': '速度調節',
    '재생 속도 조절': '再生速度の調節',
    '재생 속도 낮춤': '再生速度を下げる',
    '재생 속도 높임': '再生速度を上げる',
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
    '원곡 미리듣기': '原曲プレビュー',
    '파형으로 구간 고르기': '波形で区間を選ぶ',
    '원곡 파형과 현재 재생 위치. 탭하면 해당 위치로 이동합니다.': '原曲の波形と現在の再生位置。タップするとその位置に移動します。',
    '현재 위치를 시작으로': '現在位置を開始に',
    '현재 위치를 끝으로': '現在位置を終了に',
    '선택 구간 미리듣기': '選択区間をプレビュー',
    '시작점 드래그': '開始点をドラッグ',
    '끝점 드래그': '終了点をドラッグ',
    '연습 구간 시작 시간': '練習区間の開始時間',
    '연습 구간 끝 시간': '練習区間の終了時間',
    '수정': '編集',
    '삭제': '削除',
    '로컬 파일 삭제': 'ローカルファイルの削除',
    '이 연습을 삭제할까요?': 'この練習を削除しますか？',
    '템플릿과 이 브라우저에 저장된 원곡 파일이 삭제됩니다. 녹음 결과는 삭제하지 않습니다.': 'のテンプレートと、このブラウザに保存された原曲ファイルが削除されます。録音結果は削除されません。',
    '로컬 녹음 삭제': 'ローカル録音の削除',
    '녹음 결과를 삭제할까요?': '録音結果を削除しますか？',
    '이 녹음과 피치 기록은 이 브라우저에서 삭제되며 되돌릴 수 없습니다.': 'この録音とピッチ記録はこのブラウザから削除され、元に戻せません。',
    '안전 복구': '安全復元',
    '중단된 녹음': '中断された録音',
    '녹음이 정상 종료되지 않았습니다. 남아 있는 부분을 먼저 확인하거나 직접 삭제할 수 있습니다.': '録音が正常に終了しませんでした。残っている部分を先に確認するか、直接削除できます。',
    '영상': '動画',
    '오디오': '音声',
    '복구': '復元',
    '로컬 비디오 녹음': 'ローカル動画録音',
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
    '키 조절': 'キー調整',
    '전체 곡': '曲全体',
    '새 노래 연습': '新しい曲の練習',
    '저장된 템플릿을 찾을 수 없습니다.': '保存されたテンプレートが見つかりません。'
  },
  'zh-CN': {
    '연습 제목': '练习标题',
    '연습 끝내기': '结束练习',
    '현재 키 조절': '当前移调控制',
    '키 한 반음 낮춤': '降低一个半音',
    '키 한 반음 높임': '升高一个半音',
    '마이크 권한이 없어 피치 보기와 녹음은 숨겼습니다. 브라우저 설정에서 권한을 허용한 뒤 페이지를 다시 여세요.': '麦克风不可用，因此已隐藏音高监测和录音。请在浏览器设置中允许访问，然后重新加载页面。',
    '로컬 녹음 안내': '本地录音提示',
    '이어폰을 사용하고 있나요?': '你正在使用耳机吗？',
    '원곡 소리가 스피커에서 마이크로 들어가면 녹음에 섞일 수 있습니다. 녹음에는 내 목소리와 피치 화면만 저장되며, 원곡은 포함되지 않습니다.': '如果扬声器播放的原曲进入麦克风，声音可能会混入录音。只会保存你的声音和音高画面，不会包含原曲。',
    '취소': '取消',
    '부터': '到',
    '도': 'C', '레': 'D', '미': 'E', '파': 'F', '솔': 'G', '라': 'A', '시': 'B',
    '녹음 방식': '录音方式',
    '음성 + 피치': '声音 + 音高',
    '카메라 포함': '包含摄像头',
    '기본: 내 목소리와 큰 피치 그래프를 저장합니다.': '默认保存你的声音和完整尺寸的音高图。',
    '카메라 영상과 목소리, 피치 오버레이를 함께 저장합니다.': '同时保存摄像头画面、你的声音和音高叠加层。',
    '한 구간씩': '逐段',
    '정확하게.': '精准练习。',
    '내 파일을 불러와 키와 반복을 정하고, 목소리의 피치 변화를 확인하세요.': '导入自己的文件，设置音调和重复次数，并查看声音音高的变化。',
    '선택한 분류에 저장한 연습이 없습니다.': '此分类中没有已保存的练习。',
    '기준음': '参考音',
    '피아노 기준음': '钢琴参考音',
    '스케일 연습': '音阶练习',
    '시작음, 최고음, 간격, 방향을 정해 내 음역에 맞는 피아노 스케일을 만듭니다.': '选择起始音、最高音、音程和方向，创建适合你音域的钢琴音阶。',
    '스케일 만들기': '创建音阶',
    '스케일 수정': '编辑音阶',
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
    '자동 분석 기준선': '自动分析参考线',
    '이 기기에서 원곡을 분석해 기준선을 만듭니다. 반주가 복잡하면 일부 음이 다를 수 있습니다.': '此设备会分析原曲并生成参考线。伴奏复杂时，部分音符可能不准确。',
    '자동 기준선 분석': '自动分析参考线',
    '분석 다시 하기': '重新分析',
    '저장하고 연습 시작을 누르면 이 템플릿에 저장됩니다.': '点击保存并开始练习后，将保存到此模板。',
    '분석 중…': '分析中…',
    '파형은 소리 크기, 아래 레인은 이 기기에서 추정한 원곡 기준선입니다.': '波形显示音量，下方音轨是此设备估计的原曲参考线。',
    '자동 분석 기준선과 옥타브': '自动分析参考线和八度',
    '주황 점선은 자동 분석 기준선, 파란 선은 내 목소리입니다.': '橙色虚线是自动分析参考线，蓝线是你的声音。',
    '로컬 보컬 연습': '本地声乐练习',
    '연습을 시작합니다.': '开始练习吧。',
    '원곡, 목소리, 녹음은 이 기기 밖으로 전송하지 않습니다.': '原曲、你的声音和录音不会被发送到此设备之外。',
    '광고': '广告',
    '연습 시작': '开始练习',
    '연습 종류 필터': '练习类型筛选',
    '원곡 파일': '原曲文件',
    '이 파일은 이 브라우저에 저장된 상태로 유지됩니다.': '此文件将继续保存在此浏览器中。',
    '선택한 원곡': '已选择的原曲',
    '이 기기에서만 재생합니다.': '仅在此设备上播放。',
    '다른 파일 선택': '选择其他文件',
    '파일 선택': '选择文件',
    '연습할 원곡을 선택하세요': '请选择要练习的原曲',
    'MP3, M4A, WAV · 50MB · 10분 이하': 'MP3、M4A、WAV · 50MB · 10 分钟以内',
    '연습 수정': '编辑练习',
    '새 연습 템플릿': '新练习模板',
    '저장한 설정': '已保存的设置',
    '내 파일로 시작': '从自己的文件开始',
    '노래 연습 수정': '编辑歌曲练习',
    '노래 연습 만들기': '创建歌曲练习',
    '파일은 이 브라우저 안에서만 재생과 키 조절에 사용됩니다.': '文件仅在此浏览器内用于播放和移调。',
    '템플릿 이름': '模板名称',
    '재생 범위': '播放范围',
    '비워 두면 곡 전체를 연습합니다.': '留空则练习整首歌曲。',
    '시작 시간': '开始时间',
    '끝 시간': '结束时间',
    '변경사항 저장': '保存更改',
    '저장하고 연습 시작': '保存并开始练习',
    '속도': '速度',
    '속도 조절': '速度调节',
    '재생 속도 조절': '播放速度调节',
    '재생 속도 낮춤': '降低播放速度',
    '재생 속도 높임': '提高播放速度',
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
    '원곡 미리듣기': '原曲预览',
    '파형으로 구간 고르기': '在波形上选择区间',
    '원곡 파형과 현재 재생 위치. 탭하면 해당 위치로 이동합니다.': '原曲波形和当前播放位置。点按即可移动到该位置。',
    '현재 위치를 시작으로': '将当前位置设为开始',
    '현재 위치를 끝으로': '将当前位置设为结束',
    '선택 구간 미리듣기': '预览所选区间',
    '시작점 드래그': '拖动起点',
    '끝점 드래그': '拖动终点',
    '연습 구간 시작 시간': '练习区间开始时间',
    '연습 구간 끝 시간': '练习区间结束时间',
    '수정': '编辑',
    '삭제': '删除',
    '로컬 파일 삭제': '删除本地文件',
    '이 연습을 삭제할까요?': '要删除此练习吗？',
    '템플릿과 이 브라우저에 저장된 원곡 파일이 삭제됩니다. 녹음 결과는 삭제하지 않습니다.': '模板及此浏览器中保存的原曲文件将被删除。不会删除录音结果。',
    '로컬 녹음 삭제': '删除本地录音',
    '녹음 결과를 삭제할까요?': '要删除录音结果吗？',
    '이 녹음과 피치 기록은 이 브라우저에서 삭제되며 되돌릴 수 없습니다.': '此录音及其音高记录将从此浏览器中删除，且无法恢复。',
    '안전 복구': '安全恢复',
    '중단된 녹음': '中断的录音',
    '녹음이 정상 종료되지 않았습니다. 남아 있는 부분을 먼저 확인하거나 직접 삭제할 수 있습니다.': '录音未正常结束。你可以先查看剩余部分，或直接删除。',
    '영상': '视频',
    '오디오': '音频',
    '복구': '恢复',
    '로컬 비디오 녹음': '本地视频录音',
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
    '키 조절': '移调控制',
    '전체 곡': '整首歌曲',
    '새 노래 연습': '新歌曲练习',
    '저장된 템플릿을 찾을 수 없습니다.': '找不到已保存的模板。'
  },
  'zh-TW': {
    '연습 제목': '練習標題',
    '연습 끝내기': '結束練習',
    '현재 키 조절': '目前移調控制',
    '키 한 반음 낮춤': '降低一個半音',
    '키 한 반음 높임': '升高一個半音',
    '마이크 권한이 없어 피치 보기와 녹음은 숨겼습니다. 브라우저 설정에서 권한을 허용한 뒤 페이지를 다시 여세요.': '麥克風無法使用，因此已隱藏音高監測與錄音。請在瀏覽器設定中允許存取，然後重新載入頁面。',
    '로컬 녹음 안내': '本機錄音提示',
    '이어폰을 사용하고 있나요?': '你正在使用耳機嗎？',
    '원곡 소리가 스피커에서 마이크로 들어가면 녹음에 섞일 수 있습니다. 녹음에는 내 목소리와 피치 화면만 저장되며, 원곡은 포함되지 않습니다.': '如果揚聲器播放的原曲進入麥克風，聲音可能會混入錄音。只會儲存你的聲音和音高畫面，不會包含原曲。',
    '취소': '取消',
    '부터': '到',
    '도': 'C', '레': 'D', '미': 'E', '파': 'F', '솔': 'G', '라': 'A', '시': 'B',
    '녹음 방식': '錄音方式',
    '음성 + 피치': '聲音 + 音高',
    '카메라 포함': '包含相機',
    '기본: 내 목소리와 큰 피치 그래프를 저장합니다.': '預設儲存你的聲音和完整尺寸的音高圖。',
    '카메라 영상과 목소리, 피치 오버레이를 함께 저장합니다.': '同時儲存相機畫面、你的聲音和音高疊加層。',
    '한 구간씩': '逐段',
    '정확하게.': '精準練習。',
    '내 파일을 불러와 키와 반복을 정하고, 목소리의 피치 변화를 확인하세요.': '匯入自己的檔案，設定音調與重複次數，並查看聲音音高的變化。',
    '선택한 분류에 저장한 연습이 없습니다.': '此分類中沒有已儲存的練習。',
    '기준음': '參考音',
    '피아노 기준음': '鋼琴參考音',
    '스케일 연습': '音階練習',
    '시작음, 최고음, 간격, 방향을 정해 내 음역에 맞는 피아노 스케일을 만듭니다.': '選擇起始音、最高音、音程與方向，建立適合你音域的鋼琴音階。',
    '스케일 만들기': '建立音階',
    '스케일 수정': '編輯音階',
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
    '자동 분석 기준선': '自動分析參考線',
    '이 기기에서 원곡을 분석해 기준선을 만듭니다. 반주가 복잡하면 일부 음이 다를 수 있습니다.': '此裝置會分析原曲並建立參考線。伴奏複雜時，部分音符可能不準確。',
    '자동 기준선 분석': '自動分析參考線',
    '분석 다시 하기': '重新分析',
    '저장하고 연습 시작을 누르면 이 템플릿에 저장됩니다.': '按下儲存並開始練習後，會儲存到此範本。',
    '분석 중…': '分析中…',
    '파형은 소리 크기, 아래 레인은 이 기기에서 추정한 원곡 기준선입니다.': '波形顯示音量，下方音軌是此裝置估計的原曲參考線。',
    '자동 분석 기준선과 옥타브': '自動分析參考線和八度',
    '주황 점선은 자동 분석 기준선, 파란 선은 내 목소리입니다.': '橙色虛線是自動分析參考線，藍線是你的聲音。',
    '로컬 보컬 연습': '本機聲樂練習',
    '연습을 시작합니다.': '開始練習吧。',
    '원곡, 목소리, 녹음은 이 기기 밖으로 전송하지 않습니다.': '原曲、你的聲音和錄音不會傳送到這台裝置以外。',
    '광고': '廣告',
    '연습 시작': '開始練習',
    '연습 종류 필터': '練習類型篩選',
    '원곡 파일': '原曲檔案',
    '이 파일은 이 브라우저에 저장된 상태로 유지됩니다.': '此檔案將繼續保存在此瀏覽器中。',
    '선택한 원곡': '已選擇的原曲',
    '이 기기에서만 재생합니다.': '僅在此裝置上播放。',
    '다른 파일 선택': '選擇其他檔案',
    '파일 선택': '選擇檔案',
    '연습할 원곡을 선택하세요': '請選擇要練習的原曲',
    'MP3, M4A, WAV · 50MB · 10분 이하': 'MP3、M4A、WAV · 50MB · 10 分鐘以內',
    '연습 수정': '編輯練習',
    '새 연습 템플릿': '新練習範本',
    '저장한 설정': '已儲存的設定',
    '내 파일로 시작': '從自己的檔案開始',
    '노래 연습 수정': '編輯歌曲練習',
    '노래 연습 만들기': '建立歌曲練習',
    '파일은 이 브라우저 안에서만 재생과 키 조절에 사용됩니다.': '檔案僅在此瀏覽器內用於播放和移調。',
    '템플릿 이름': '範本名稱',
    '재생 범위': '播放範圍',
    '비워 두면 곡 전체를 연습합니다.': '留空則練習整首歌曲。',
    '시작 시간': '開始時間',
    '끝 시간': '結束時間',
    '변경사항 저장': '儲存變更',
    '저장하고 연습 시작': '儲存並開始練習',
    '속도': '速度',
    '속도 조절': '速度調節',
    '재생 속도 조절': '播放速度調節',
    '재생 속도 낮춤': '調慢播放速度',
    '재생 속도 높임': '調快播放速度',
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
    '원곡 미리듣기': '原曲預覽',
    '파형으로 구간 고르기': '在波形上選擇區間',
    '원곡 파형과 현재 재생 위치. 탭하면 해당 위치로 이동합니다.': '原曲波形和目前播放位置。點按即可移動到該位置。',
    '현재 위치를 시작으로': '將目前位置設為開始',
    '현재 위치를 끝으로': '將目前位置設為結束',
    '선택 구간 미리듣기': '預覽所選區間',
    '시작점 드래그': '拖曳起點',
    '끝점 드래그': '拖曳終點',
    '연습 구간 시작 시간': '練習區間開始時間',
    '연습 구간 끝 시간': '練習區間結束時間',
    '수정': '編輯',
    '삭제': '刪除',
    '로컬 파일 삭제': '刪除本機檔案',
    '이 연습을 삭제할까요?': '要刪除此練習嗎？',
    '템플릿과 이 브라우저에 저장된 원곡 파일이 삭제됩니다. 녹음 결과는 삭제하지 않습니다.': '範本及此瀏覽器中儲存的原曲檔案將被刪除。不會刪除錄音結果。',
    '로컬 녹음 삭제': '刪除本機錄音',
    '녹음 결과를 삭제할까요?': '要刪除錄音結果嗎？',
    '이 녹음과 피치 기록은 이 브라우저에서 삭제되며 되돌릴 수 없습니다.': '此錄音及其音高記錄將從此瀏覽器中刪除，且無法復原。',
    '안전 복구': '安全復原',
    '중단된 녹음': '中斷的錄音',
    '녹음이 정상 종료되지 않았습니다. 남아 있는 부분을 먼저 확인하거나 직접 삭제할 수 있습니다.': '錄音未正常結束。你可以先查看剩餘部分，或直接刪除。',
    '영상': '影片',
    '오디오': '音訊',
    '복구': '復原',
    '로컬 비디오 녹음': '本機影片錄音',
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
    '키 조절': '移調控制',
    '전체 곡': '整首歌曲',
    '새 노래 연습': '新歌曲練習',
    '저장된 템플릿을 찾을 수 없습니다.': '找不到已儲存的範本。'
  },
  es: {
    '연습 제목': 'Título de práctica',
    '연습 끝내기': 'Terminar práctica',
    '현재 키 조절': 'Controles de tono actuales',
    '키 한 반음 낮춤': 'Bajar el tono un semitono',
    '키 한 반음 높임': 'Subir el tono un semitono',
    '마이크 권한이 없어 피치 보기와 녹음은 숨겼습니다. 브라우저 설정에서 권한을 허용한 뒤 페이지를 다시 여세요.': 'El control de tono y la grabación están ocultos porque el micrófono no está disponible. Permite el acceso en la configuración del navegador y vuelve a cargar la página.',
    '로컬 녹음 안내': 'Aviso de grabación local',
    '이어폰을 사용하고 있나요?': '¿Estás usando auriculares?',
    '원곡 소리가 스피커에서 마이크로 들어가면 녹음에 섞일 수 있습니다. 녹음에는 내 목소리와 피치 화면만 저장되며, 원곡은 포함되지 않습니다.': 'Si el audio original de los altavoces entra en el micrófono, puede mezclarse con la grabación. Solo se guardan tu voz y la pantalla de tono; el audio original no se incluye.',
    '취소': 'Cancelar',
    '부터': 'a',
    '도': 'Do', '레': 'Re', '미': 'Mi', '파': 'Fa', '솔': 'Sol', '라': 'La', '시': 'Si',
    '녹음 방식': 'Modo de grabación',
    '음성 + 피치': 'Voz + tono',
    '카메라 포함': 'Incluir cámara',
    '기본: 내 목소리와 큰 피치 그래프를 저장합니다.': 'De forma predeterminada, guarda tu voz con un gráfico de tono grande.',
    '카메라 영상과 목소리, 피치 오버레이를 함께 저장합니다.': 'Guarda juntos el vídeo de cámara, tu voz y la superposición de tono.',
    '한 구간씩': 'Una sección',
    '정확하게.': 'a la vez.',
    '내 파일을 불러와 키와 반복을 정하고, 목소리의 피치 변화를 확인하세요.': 'Carga tu archivo, elige la tonalidad y las repeticiones, y revisa los cambios de tono de tu voz.',
    '선택한 분류에 저장한 연습이 없습니다.': 'No hay prácticas guardadas en esta categoría.',
    '기준음': 'Tono de referencia',
    '피아노 기준음': 'Referencia de piano',
    '스케일 연습': 'Práctica de escala',
    '시작음, 최고음, 간격, 방향을 정해 내 음역에 맞는 피아노 스케일을 만듭니다.': 'Elige una nota inicial, nota más alta, intervalo y dirección para crear una escala de piano para tu registro.',
    '스케일 만들기': 'Crear escala',
    '스케일 수정': 'Editar escala',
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
    '자동 분석 기준선': 'Línea de referencia automática',
    '이 기기에서 원곡을 분석해 기준선을 만듭니다. 반주가 복잡하면 일부 음이 다를 수 있습니다.': 'Este dispositivo estima una línea de referencia a partir de la canción. Un acompañamiento denso puede hacer que algunas notas sean imprecisas.',
    '자동 기준선 분석': 'Analizar referencia localmente',
    '분석 다시 하기': 'Analizar de nuevo',
    '저장하고 연습 시작을 누르면 이 템플릿에 저장됩니다.': 'Guarda e inicia la práctica para conservarlo en esta plantilla.',
    '분석 중…': 'Analizando…',
    '파형은 소리 크기, 아래 레인은 이 기기에서 추정한 원곡 기준선입니다.': 'La forma de onda muestra el volumen; la pista inferior es la referencia de la canción estimada por este dispositivo.',
    '자동 분석 기준선과 옥타브': 'Línea de referencia automática y octava',
    '주황 점선은 자동 분석 기준선, 파란 선은 내 목소리입니다.': 'La línea naranja discontinua es la referencia automática; la línea azul es tu voz.',
    '로컬 보컬 연습': 'Práctica vocal local',
    '연습을 시작합니다.': 'Empecemos a practicar.',
    '원곡, 목소리, 녹음은 이 기기 밖으로 전송하지 않습니다.': 'La canción, tu voz y las grabaciones nunca salen de este dispositivo.',
    '광고': 'Anuncio',
    '연습 시작': 'Iniciar práctica',
    '연습 종류 필터': 'Filtro de tipo de práctica',
    '원곡 파일': 'Archivo de la canción',
    '이 파일은 이 브라우저에 저장된 상태로 유지됩니다.': 'Este archivo permanece guardado en este navegador.',
    '선택한 원곡': 'Canción seleccionada',
    '이 기기에서만 재생합니다.': 'Se reproduce solo en este dispositivo.',
    '다른 파일 선택': 'Elegir otro archivo',
    '파일 선택': 'Elegir archivo',
    '연습할 원곡을 선택하세요': 'Elige la canción que quieres practicar',
    'MP3, M4A, WAV · 50MB · 10분 이하': 'MP3, M4A, WAV · 50 MB · hasta 10 minutos',
    '연습 수정': 'Editar práctica',
    '새 연습 템플릿': 'Nueva plantilla de práctica',
    '저장한 설정': 'Ajustes guardados',
    '내 파일로 시작': 'Empieza con tu archivo',
    '노래 연습 수정': 'Editar práctica de canción',
    '노래 연습 만들기': 'Crear práctica de canción',
    '파일은 이 브라우저 안에서만 재생과 키 조절에 사용됩니다.': 'El archivo se usa para reproducción y cambios de tono solo dentro de este navegador.',
    '템플릿 이름': 'Nombre de la plantilla',
    '재생 범위': 'Rango de reproducción',
    '비워 두면 곡 전체를 연습합니다.': 'Déjalo vacío para practicar la canción completa.',
    '시작 시간': 'Tiempo de inicio',
    '끝 시간': 'Tiempo final',
    '변경사항 저장': 'Guardar cambios',
    '저장하고 연습 시작': 'Guardar e iniciar práctica',
    '속도': 'Velocidad',
    '속도 조절': 'Control de velocidad',
    '재생 속도 조절': 'Control de velocidad de reproducción',
    '재생 속도 낮춤': 'Reducir la velocidad de reproducción',
    '재생 속도 높임': 'Aumentar la velocidad de reproducción',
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
    '원곡 미리듣기': 'Vista previa de la canción',
    '파형으로 구간 고르기': 'Elige un tramo en la forma de onda',
    '원곡 파형과 현재 재생 위치. 탭하면 해당 위치로 이동합니다.': 'Forma de onda de la canción y posición de reproducción actual. Toca para moverte a esa posición.',
    '현재 위치를 시작으로': 'Usar posición actual como inicio',
    '현재 위치를 끝으로': 'Usar posición actual como final',
    '선택 구간 미리듣기': 'Previsualizar el tramo seleccionado',
    '시작점 드래그': 'Arrastrar el punto inicial',
    '끝점 드래그': 'Arrastrar el punto final',
    '연습 구간 시작 시간': 'Tiempo de inicio del tramo de práctica',
    '연습 구간 끝 시간': 'Tiempo final del tramo de práctica',
    '수정': 'Editar',
    '삭제': 'Eliminar',
    '로컬 파일 삭제': 'Eliminar archivo local',
    '이 연습을 삭제할까요?': '¿Eliminar esta práctica?',
    '템플릿과 이 브라우저에 저장된 원곡 파일이 삭제됩니다. 녹음 결과는 삭제하지 않습니다.': 'y su archivo de canción guardados en este navegador se eliminarán. Las grabaciones se conservan.',
    '로컬 녹음 삭제': 'Eliminar grabación local',
    '녹음 결과를 삭제할까요?': '¿Eliminar el resultado de la grabación?',
    '이 녹음과 피치 기록은 이 브라우저에서 삭제되며 되돌릴 수 없습니다.': 'Esta grabación y su historial de tono se eliminarán de este navegador y no se podrán restaurar.',
    '안전 복구': 'Recuperación segura',
    '중단된 녹음': 'Grabaciones interrumpidas',
    '녹음이 정상 종료되지 않았습니다. 남아 있는 부분을 먼저 확인하거나 직접 삭제할 수 있습니다.': 'Una grabación no terminó correctamente. Puedes revisar primero la parte restante o eliminarla directamente.',
    '영상': 'Vídeo',
    '오디오': 'Audio',
    '복구': 'Recuperar',
    '로컬 비디오 녹음': 'Grabación de vídeo local',
    '로컬 오디오 녹음': 'Grabación de audio local',
    '복구 원본 삭제': 'Eliminar el original recuperado',
    '연습 결과': 'Resultado de la práctica',
    '카메라와 피치 결과': 'Resultado de cámara y tono',
    '오디오 전용 결과': 'Resultado solo de audio',
    '방금 부른 흐름': 'Lo que acabas de cantar',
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
    '키 조절': 'Control de tono',
    '전체 곡': 'Canción completa',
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
    '녹음 저장': 'Save recording', '녹음 시작': 'Start recording', '키': 'Key', '원키': 'Original key', '반음': 'semitones', '휴식': 'rest',
    '이 기기에서 재생할 수 있는 결과입니다.': 'This result can be played on this device.',
    '공유 시트를 열었습니다.': 'Opened the share sheet.',
    '파일 다운로드를 시작했습니다.': 'Started the file download.',
    '이 기기에서 결과 파일을 내보낼 수 없습니다. 녹음은 이 브라우저에 그대로 남아 있습니다.': 'This device cannot export the result file. The recording remains in this browser.',
    '이 결과는 이 브라우저에서 미리 재생할 수 없습니다. 파일로 내보내기를 시도하거나 결과를 삭제하지 말고 보관하세요.': 'This browser cannot preview the result. Try exporting it and keep the result instead of deleting it.'
  },
  ja: {
    '일시정지': '一時停止', '이어 재생': '再開', '재생': '再生', '감지 전': '未検出', '입력 대기': '入力待ち', '음높이 분석 중': 'ピッチを分析中',
    '거의 맞음': 'ほぼ合っています', '조금 높음': '少し高め', '조금 낮음': '少し低め', '대기': '待機中',
    '녹음 저장': '録音を保存', '녹음 시작': '録音開始', '키': 'キー', '원키': '原キー', '반음': '半音', '휴식': '休憩',
    '이 기기에서 재생할 수 있는 결과입니다.': 'このデバイスで再生できる結果です。',
    '공유 시트를 열었습니다.': '共有シートを開きました。', '파일 다운로드를 시작했습니다.': 'ファイルのダウンロードを開始しました。',
    '이 기기에서 결과 파일을 내보낼 수 없습니다. 녹음은 이 브라우저에 그대로 남아 있습니다.': 'このデバイスでは結果ファイルを書き出せません。録音はこのブラウザに残ります。',
    '이 결과는 이 브라우저에서 미리 재생할 수 없습니다. 파일로 내보내기를 시도하거나 결과를 삭제하지 말고 보관하세요.': 'このブラウザでは結果をプレビューできません。書き出しを試し、削除せず保管してください。'
  },
  'zh-CN': {
    '일시정지': '暂停', '이어 재생': '继续播放', '재생': '播放', '감지 전': '尚未检测', '입력 대기': '等待输入', '음높이 분석 중': '正在分析音高',
    '거의 맞음': '音准接近', '조금 높음': '稍高', '조금 낮음': '稍低', '대기': '等待',
    '녹음 저장': '保存录音', '녹음 시작': '开始录音', '키': '调', '원키': '原调', '반음': '半音', '휴식': '休息',
    '이 기기에서 재생할 수 있는 결과입니다.': '此结果可在本设备上播放。',
    '공유 시트를 열었습니다.': '已打开共享面板。', '파일 다운로드를 시작했습니다.': '已开始下载文件。',
    '이 기기에서 결과 파일을 내보낼 수 없습니다. 녹음은 이 브라우저에 그대로 남아 있습니다.': '此设备无法导出结果文件，录音仍保留在此浏览器中。',
    '이 결과는 이 브라우저에서 미리 재생할 수 없습니다. 파일로 내보내기를 시도하거나 결과를 삭제하지 말고 보관하세요.': '此浏览器无法预览该结果。请尝试导出文件并保留结果，不要删除。'
  },
  'zh-TW': {
    '일시정지': '暫停', '이어 재생': '繼續播放', '재생': '播放', '감지 전': '尚未偵測', '입력 대기': '等待輸入', '음높이 분석 중': '正在分析音高',
    '거의 맞음': '音準接近', '조금 높음': '稍高', '조금 낮음': '稍低', '대기': '等待',
    '녹음 저장': '儲存錄音', '녹음 시작': '開始錄音', '키': '調', '원키': '原調', '반음': '半音', '휴식': '休息',
    '이 기기에서 재생할 수 있는 결과입니다.': '此結果可在本裝置上播放。',
    '공유 시트를 열었습니다.': '已開啟分享面板。', '파일 다운로드를 시작했습니다.': '已開始下載檔案。',
    '이 기기에서 결과 파일을 내보낼 수 없습니다. 녹음은 이 브라우저에 그대로 남아 있습니다.': '此裝置無法匯出結果檔案，錄音仍保留在此瀏覽器中。',
    '이 결과는 이 브라우저에서 미리 재생할 수 없습니다. 파일로 내보내기를 시도하거나 결과를 삭제하지 말고 보관하세요.': '此瀏覽器無法預覽該結果。請嘗試匯出檔案並保留結果，不要刪除。'
  },
  es: {
    '일시정지': 'Pausar', '이어 재생': 'Reanudar', '재생': 'Reproducir', '감지 전': 'Sin tono', '입력 대기': 'Esperando', '음높이 분석 중': 'Analizando',
    '거의 맞음': 'Casi afinado', '조금 높음': 'Un poco alto', '조금 낮음': 'Un poco bajo', '대기': 'En espera',
    '녹음 저장': 'Guardar grabación', '녹음 시작': 'Iniciar grabación', '키': 'Tono', '원키': 'Tono original', '반음': 'semitonos', '휴식': 'descanso',
    '이 기기에서 재생할 수 있는 결과입니다.': 'Este resultado se puede reproducir en este dispositivo.',
    '공유 시트를 열었습니다.': 'Se abrió la hoja para compartir.', '파일 다운로드를 시작했습니다.': 'Se inició la descarga del archivo.',
    '이 기기에서 결과 파일을 내보낼 수 없습니다. 녹음은 이 브라우저에 그대로 남아 있습니다.': 'Este dispositivo no puede exportar el archivo de resultado. La grabación permanece en este navegador.',
    '이 결과는 이 브라우저에서 미리 재생할 수 없습니다. 파일로 내보내기를 시도하거나 결과를 삭제하지 말고 보관하세요.': 'Este navegador no puede previsualizar el resultado. Intenta exportarlo y consérvalo sin eliminarlo.'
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
  return `${amount}${locale === 'ja' ? '' : ' '}${unitLabels[locale][unit]}`;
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

export function referenceLegendMessage(locale: AppLocale, variant: 'manual' | 'automatic'): string {
  return referenceLegendMessages[locale][variant];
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
      'recording-limit': '최대 10분에 도달해 녹음을 저장합니다.'
    },
    en: {
      playing: `Playing pass ${pass}.`,
      'preparing-shift': `Preparing ${shift}-semitone key shift.`,
      rest: `Rest before pass ${nextPass}.`,
      paused: 'Practice is paused.',
      interrupted: 'Playback was interrupted by the system or another app.',
      backgrounded: 'Playback paused because the app went to the background.',
      complete: 'The scheduled practice repeats are complete.',
      'recording-limit': 'The 10-minute limit was reached. Saving the recording.'
    },
    ja: {
      playing: `${pass}回目を再生中です。`,
      'preparing-shift': `キーを${shift}半音に準備中です。`,
      rest: `次の${nextPass}回目まで休憩`,
      paused: '練習を一時停止しました。',
      interrupted: 'システムまたは他のアプリによって再生が中断されました。',
      backgrounded: 'アプリがバックグラウンドに移ったため、再生を一時停止しました。',
      complete: '設定した反復練習が終了しました。',
      'recording-limit': '10分の上限に達したため、録音を保存します。'
    },
    'zh-CN': {
      playing: `正在播放第 ${pass} 次。`,
      'preparing-shift': `正在准备 ${shift} 半音移调。`,
      rest: `第 ${nextPass} 次前休息`,
      paused: '练习已暂停。',
      interrupted: '播放被系统或其他应用中断。',
      backgrounded: '应用已转到后台，播放已暂停。',
      complete: '设定的重复练习已完成。',
      'recording-limit': '已达到 10 分钟上限，正在保存录音。'
    },
    'zh-TW': {
      playing: `正在播放第 ${pass} 次。`,
      'preparing-shift': `正在準備 ${shift} 半音移調。`,
      rest: `第 ${nextPass} 次前休息`,
      paused: '練習已暫停。',
      interrupted: '播放被系統或其他應用程式中斷。',
      backgrounded: '應用程式已移至背景，播放已暫停。',
      complete: '設定的重複練習已完成。',
      'recording-limit': '已達 10 分鐘上限，正在儲存錄音。'
    },
    es: {
      playing: `Reproduciendo repetición ${pass}.`,
      'preparing-shift': `Preparando cambio de tono de ${shift} semitonos.`,
      rest: `Descanso antes de la repetición ${nextPass}.`,
      paused: 'La práctica está en pausa.',
      interrupted: 'El sistema u otra aplicación interrumpió la reproducción.',
      backgrounded: 'La reproducción se pausó porque la aplicación pasó a segundo plano.',
      complete: 'Las repeticiones programadas terminaron.',
      'recording-limit': 'Se alcanzó el límite de 10 minutos. Guardando la grabación.'
    }
  };
  return messages[locale][key];
}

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
  const sourceName = parameters.sourceName ?? '';
  const semitoneShift = parameters.semitoneShift ?? 0;
  const shift = `${semitoneShift > 0 ? '+' : semitoneShift < 0 ? '−' : ''}${Math.abs(semitoneShift)}`;
  const tempo = `${parameters.tempoPercent ?? 100}%`;
  const percent = `${parameters.percent ?? 0}%`;
  const messages: Record<AppLocale, Record<UiFeedbackMessageKey, string>> = {
    ko: {
      'microphone-recording': '마이크 권한을 허용하면 녹음할 수 있습니다.',
      'recording-generic': '녹음 권한 또는 이 기기의 로컬 저장 공간을 확인하세요.',
      'recording-video-unsupported': '비디오 녹화를 지원하지 않아 오디오 전용으로 계속합니다.',
      'recording-camera-denied': '카메라 권한이 없어 오디오 전용으로 계속합니다.',
      'recording-camera-unavailable': '카메라를 사용할 수 없어 오디오 전용으로 계속합니다.',
      'recording-write-failed': '로컬 저장 실패로 녹음을 중단했습니다. 저장된 부분은 이 기기에 남아 있습니다.',
      'source-preview-unavailable': '원곡 미리듣기를 준비하지 못했습니다.',
      'invalid-range': '0.5초 이상인 시작과 끝 시간을 먼저 정하세요.',
      'source-preview-play-failed': '이 브라우저에서 원곡 미리듣기를 시작할 수 없습니다.',
      'source-required': '재생할 원곡 파일을 선택하세요.',
      'source-preparing': '원곡과 키 조절을 준비하는 중입니다.',
      'source-open-failed': '원곡 파일을 이 기기에서 열 수 없습니다.',
      'template-open-failed': '저장된 템플릿을 열 수 없습니다. 다시 시도하세요.',
      'template-save-failed': '템플릿을 저장할 수 없습니다.',
      'repeat-settings-save-failed': '반복 설정을 저장하지 못했습니다. 다시 시도하세요.',
      'template-name-required': '템플릿 이름을 입력하세요.',
      'template-delete-failed': '템플릿을 삭제할 수 없습니다.',
      'recording-recover-failed': '중단된 녹음을 복구할 수 없습니다.',
      'recording-discard-failed': '중단된 녹음을 삭제할 수 없습니다.',
      'warmup-create-failed': '워밍업을 만들 수 없습니다.',
      'playback-start-failed': '원곡 재생을 시작할 수 없습니다.',
      'source-selected': `${sourceName} 파일을 선택했습니다. 파형에서 연습 구간을 고를 수 있습니다.`,
      'source-analyze-failed': '원곡 파일을 이 기기에서 분석할 수 없습니다.',
      'source-preview-resume-failed': '이 브라우저에서 원곡 미리듣기를 이어갈 수 없습니다.',
      'leave-recording-failed': '진행 중인 로컬 녹음을 저장하지 못했습니다. 다시 시도하세요.',
      'queued-key': `키 ${shift} 준비 중 · 다음 반복부터 적용`,
      'queued-tempo': `${tempo} 속도는 다음 반복에 적용됩니다.`,
      'queued-range': '바꾼 구간은 다음 반복부터 적용됩니다.',
      'practice-range-save-failed': '연습 구간을 저장하지 못해 이전 구간으로 되돌렸습니다. 다시 시도하세요.',
      'practice-range-list-stale': '연습 구간을 저장했지만 목록을 새로 고치지 못했습니다. 앱을 다시 열면 목록이 업데이트됩니다.',
      'template-delete-list-stale': '연습을 삭제했지만 목록을 새로 고치지 못했습니다. 앱을 다시 열면 목록이 업데이트됩니다.',
      'recording-discard-list-stale': '중단된 녹음을 삭제했지만 목록을 새로 고치지 못했습니다. 잠시 후 다시 열어 보세요.',
      'recovery-list-failed': '중단된 녹음 목록을 불러오지 못했습니다. 녹음은 이 기기에 그대로 있으니 연습 노트를 다시 열어 보세요.',
      'warmup-save-failed': '워밍업 변경사항을 저장하지 못했습니다. 다시 시도하세요.',
      'warmup-missing': '이 워밍업은 이미 삭제되어 변경사항을 저장하지 않았습니다.',
      'warmup-range-invalid': '최고음은 시작음보다 높아야 합니다.',
      'settings-theme-save-failed': '테마를 저장하지 못해 이전 설정으로 되돌렸습니다. 다시 시도하세요.',
      'settings-language-save-failed': '언어를 저장하지 못해 이전 설정으로 되돌렸습니다. 다시 시도하세요.',
      'settings-ad-consent-save-failed': '광고 선택을 저장하지 못해 이전 설정으로 되돌렸습니다. 다시 시도하세요.',
      'settings-calibration-save-failed': '마이크 보정을 저장하지 못해 이전 값으로 되돌렸습니다. 다시 시도하세요.',
      'settings-notation-save-failed': '음 표기를 저장하지 못해 이전 값으로 되돌렸습니다. 다시 시도하세요.',
      'settings-reference-display-save-failed': '기준 음 표시를 저장하지 못해 이전 값으로 되돌렸습니다. 다시 시도하세요.',
      'warmup-save-list-stale': '워밍업 변경사항을 저장했지만 목록을 새로 고치지 못했습니다. 앱을 다시 열면 목록이 업데이트됩니다.',
      'recording-storage-low': '녹음을 시작하려면 이 브라우저에 200MB 이상의 여유 공간이 필요합니다.',
      'template-source-missing': '저장된 원곡 파일을 찾을 수 없습니다. 새 파일로 템플릿을 다시 만드세요.',
      'recording-delete-missing': '삭제할 녹음을 찾을 수 없습니다. 녹음 목록을 다시 확인해 주세요.',
      'source-too-large': '원곡 파일은 50MB 이하만 사용할 수 있습니다.',
      'source-too-long': '원곡 파일은 10분 이하만 사용할 수 있습니다.',
      'segment-times-required': '구간 시작과 끝 시간을 모두 입력하세요.',
      'segment-outside-source': '구간은 원곡 길이 안에서 선택해야 합니다.',
      'segment-too-short': '연습 구간은 0.5초 이상이어야 합니다.',
      'recording-format-unsupported': '이 브라우저는 재생 가능한 오디오 전용 로컬 녹화를 지원하지 않습니다.',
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
      'warmup-open-failed': '목 풀기를 열지 못했어요',
      'song-preparing': '곡 준비 중…'
    },
    en: {
      'microphone-recording': 'Allow microphone access to record.',
      'recording-generic': 'Check recording permission or local storage on this device.',
      'recording-video-unsupported': 'Video recording is unavailable. Continuing with audio only.',
      'recording-camera-denied': 'Camera access was unavailable. Continuing with audio only.',
      'recording-camera-unavailable': 'The camera is unavailable. Continuing with audio only.',
      'recording-write-failed': 'Recording stopped because local saving failed. Any saved portion remains on this device.',
      'source-preview-unavailable': 'The source preview is not ready.',
      'invalid-range': 'Set a start and end at least 0.5 seconds apart.',
      'source-preview-play-failed': 'This browser could not start the source preview.',
      'source-required': 'Choose a source audio file to play.',
      'source-preparing': 'Preparing the source audio and key shift.',
      'source-open-failed': 'This device could not open the source audio file.',
      'template-open-failed': 'Could not open the saved practice template. Try again.',
      'template-save-failed': 'Could not save the practice template.',
      'repeat-settings-save-failed': 'Could not save repeat settings. Try again.',
      'template-name-required': 'Enter a practice template name.',
      'template-delete-failed': 'Could not delete the practice template.',
      'recording-recover-failed': 'Could not recover the interrupted recording.',
      'recording-discard-failed': 'Could not delete the interrupted recording.',
      'warmup-create-failed': 'Could not create the warm-up.',
      'playback-start-failed': 'Could not start source playback.',
      'source-selected': `${sourceName} is ready. Choose a practice range on the waveform.`,
      'source-analyze-failed': 'This device could not analyze the source audio file.',
      'source-preview-resume-failed': 'This browser could not continue the source preview.',
      'leave-recording-failed': 'Could not save the active local recording. Try again.',
      'queued-key': `Preparing key ${shift} · applies from the next repeat`,
      'queued-tempo': `Playback at ${tempo} speed will apply on the next repeat.`,
      'queued-range': 'The changed range will apply from the next repeat.',
      'practice-range-save-failed': 'Could not save the practice range, so it went back to the previous range. Try again.',
      'practice-range-list-stale': 'The practice range was saved, but the list could not be refreshed. It updates when you open the app again.',
      'template-delete-list-stale': 'The practice was deleted, but the list could not be refreshed. It updates when you open the app again.',
      'recording-discard-list-stale': 'The interrupted recording was deleted, but the list could not be refreshed. Reopen it in a moment.',
      'recovery-list-failed': 'Could not load the interrupted recordings. They are still on this device; reopen Practice notes to try again.',
      'warmup-save-failed': 'Could not save the warm-up changes. Try again.',
      'warmup-missing': 'This warm-up was already deleted, so the changes were not saved.',
      'warmup-range-invalid': 'The highest note must be above the start note.',
      'settings-theme-save-failed': 'The theme was not saved and was set back. Try again.',
      'settings-language-save-failed': 'The language was not saved and was set back. Try again.',
      'settings-ad-consent-save-failed': 'The ad choice was not saved and was set back. Try again.',
      'settings-calibration-save-failed': 'The microphone calibration was not saved and was set back. Try again.',
      'settings-notation-save-failed': 'The note notation was not saved and was set back. Try again.',
      'settings-reference-display-save-failed': 'The reference note display was not saved and was set back. Try again.',
      'warmup-save-list-stale': 'The warm-up changes were saved, but the list could not be refreshed. It updates when you open the app again.',
      'recording-storage-low': 'Recording needs at least 200 MB of free space in this browser.',
      'template-source-missing': 'The saved song file could not be found. Create the template again with a new file.',
      'recording-delete-missing': 'The recording to delete could not be found. Check the recording list again.',
      'source-too-large': 'Song files must be 50 MB or smaller.',
      'source-too-long': 'Song files must be 10 minutes or shorter.',
      'segment-times-required': 'Enter both the start and end time of the range.',
      'segment-outside-source': 'Choose a range within the length of the song.',
      'segment-too-short': 'The practice range must be at least 0.5 seconds long.',
      'recording-format-unsupported': 'This browser cannot make a playable audio-only local recording.',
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
      'warmup-open-failed': 'Could not open the warm-up',
      'song-preparing': 'Preparing the song…'
    },
    ja: {
      'microphone-recording': '録音するにはマイクの権限を許可してください。',
      'recording-generic': '録音権限またはこのデバイスのローカルストレージを確認してください。',
      'recording-video-unsupported': '動画録画を利用できないため、音声のみで続行します。',
      'recording-camera-denied': 'カメラの権限がないため、音声のみで続行します。',
      'recording-camera-unavailable': 'カメラを利用できないため、音声のみで続行します。',
      'recording-write-failed': 'ローカル保存に失敗したため録音を停止しました。保存済みの部分はこのデバイスに残ります。',
      'source-preview-unavailable': '原曲プレビューを準備できませんでした。',
      'invalid-range': '開始と終了を0.5秒以上離して設定してください。',
      'source-preview-play-failed': 'このブラウザでは原曲プレビューを開始できません。',
      'source-required': '再生する原曲ファイルを選択してください。',
      'source-preparing': '原曲とキー調整を準備しています。',
      'source-open-failed': 'このデバイスで原曲ファイルを開けません。',
      'template-open-failed': '保存した練習テンプレートを開けません。再試行してください。',
      'template-save-failed': '練習テンプレートを保存できません。',
      'repeat-settings-save-failed': '繰り返し設定を保存できませんでした。もう一度お試しください。',
      'template-name-required': '練習テンプレート名を入力してください。',
      'template-delete-failed': '練習テンプレートを削除できません。',
      'recording-recover-failed': '中断された録音を復元できません。',
      'recording-discard-failed': '中断された録音を削除できません。',
      'warmup-create-failed': 'ウォームアップを作成できません。',
      'playback-start-failed': '原曲の再生を開始できません。',
      'source-selected': `${sourceName} を選択しました。波形で練習区間を選べます。`,
      'source-analyze-failed': 'このデバイスで原曲ファイルを解析できません。',
      'source-preview-resume-failed': 'このブラウザでは原曲プレビューを続けられません。',
      'leave-recording-failed': '進行中のローカル録音を保存できません。再試行してください。',
      'queued-key': `キー${shift}を準備中 · 次の反復から適用`,
      'queued-tempo': `${tempo}の速度は次の反復から適用されます。`,
      'queued-range': '変更した区間は次の反復から適用されます。',
      'practice-range-save-failed': '練習区間を保存できなかったため、前の区間に戻しました。もう一度お試しください。',
      'practice-range-list-stale': '練習区間は保存しましたが、一覧を更新できませんでした。アプリを開き直すと一覧が更新されます。',
      'template-delete-list-stale': '練習は削除しましたが、一覧を更新できませんでした。アプリを開き直すと一覧が更新されます。',
      'recording-discard-list-stale': '中断された録音は削除しましたが、一覧を更新できませんでした。しばらくしてから開き直してください。',
      'recovery-list-failed': '中断された録音の一覧を読み込めませんでした。録音はこのデバイスに残っています。練習ノートを開き直してください。',
      'warmup-save-failed': 'ウォームアップの変更を保存できませんでした。もう一度お試しください。',
      'warmup-missing': 'このウォームアップはすでに削除されているため、変更は保存されませんでした。',
      'warmup-range-invalid': '最高音は開始音より高くしてください。',
      'settings-theme-save-failed': 'テーマを保存できなかったため、元の設定に戻しました。もう一度お試しください。',
      'settings-language-save-failed': '言語を保存できなかったため、元の設定に戻しました。もう一度お試しください。',
      'settings-ad-consent-save-failed': '広告の選択を保存できなかったため、元の設定に戻しました。もう一度お試しください。',
      'settings-calibration-save-failed': 'マイク補正を保存できなかったため、元の値に戻しました。もう一度お試しください。',
      'settings-notation-save-failed': '音名の表記を保存できなかったため、元の値に戻しました。もう一度お試しください。',
      'settings-reference-display-save-failed': '基準音の表示を保存できなかったため、元の値に戻しました。もう一度お試しください。',
      'warmup-save-list-stale': 'ウォームアップの変更は保存しましたが、一覧を更新できませんでした。アプリを開き直すと一覧が更新されます。',
      'recording-storage-low': '録音を開始するには、このブラウザに200MB以上の空き容量が必要です。',
      'template-source-missing': '保存された原曲ファイルが見つかりません。新しいファイルでテンプレートを作り直してください。',
      'recording-delete-missing': '削除する録音が見つかりません。録音一覧をもう一度確認してください。',
      'source-too-large': '原曲ファイルは50MB以下のものだけ使用できます。',
      'source-too-long': '原曲ファイルは10分以下のものだけ使用できます。',
      'segment-times-required': '区間の開始時間と終了時間を両方入力してください。',
      'segment-outside-source': '区間は原曲の長さの範囲内で選んでください。',
      'segment-too-short': '練習区間は0.5秒以上にしてください。',
      'recording-format-unsupported': 'このブラウザは再生可能な音声のみのローカル録音に対応していません。',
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
      'warmup-open-failed': 'ウォームアップを開けませんでした',
      'song-preparing': '曲を準備中…'
    },
    'zh-CN': {
      'microphone-recording': '允许麦克风权限后即可录音。',
      'recording-generic': '请检查录音权限或此设备的本地存储空间。',
      'recording-video-unsupported': '无法使用视频录制，将继续仅录制音频。',
      'recording-camera-denied': '没有摄像头权限，将继续仅录制音频。',
      'recording-camera-unavailable': '摄像头不可用，将继续仅录制音频。',
      'recording-write-failed': '本地保存失败，录制已停止。已保存的部分仍保留在此设备上。',
      'source-preview-unavailable': '无法准备原曲预览。',
      'invalid-range': '请先设置相隔至少 0.5 秒的开始和结束时间。',
      'source-preview-play-failed': '此浏览器无法开始原曲预览。',
      'source-required': '请选择要播放的原曲文件。',
      'source-preparing': '正在准备原曲和移调。',
      'source-open-failed': '此设备无法打开原曲文件。',
      'template-open-failed': '无法打开已保存的练习模板，请重试。',
      'template-save-failed': '无法保存练习模板。',
      'repeat-settings-save-failed': '无法保存重复设置，请重试。',
      'template-name-required': '请输入练习模板名称。',
      'template-delete-failed': '无法删除练习模板。',
      'recording-recover-failed': '无法恢复中断的录音。',
      'recording-discard-failed': '无法删除中断的录音。',
      'warmup-create-failed': '无法创建热身。',
      'playback-start-failed': '无法开始原曲播放。',
      'source-selected': `已选择 ${sourceName}。可在波形中选择练习区间。`,
      'source-analyze-failed': '此设备无法分析原曲文件。',
      'source-preview-resume-failed': '此浏览器无法继续原曲预览。',
      'leave-recording-failed': '无法保存正在进行的本地录音，请重试。',
      'queued-key': `正在准备 ${shift} 调 · 下一次重复起应用`,
      'queued-tempo': `${tempo} 速度将在下一次重复时应用。`,
      'queued-range': '更改后的区间将从下一次重复开始应用。',
      'practice-range-save-failed': '无法保存练习区间，已恢复为之前的区间。请重试。',
      'practice-range-list-stale': '练习区间已保存，但无法刷新列表。重新打开应用后列表会更新。',
      'template-delete-list-stale': '练习已删除，但无法刷新列表。重新打开应用后列表会更新。',
      'recording-discard-list-stale': '中断的录音已删除，但无法刷新列表。请稍后重新打开。',
      'recovery-list-failed': '无法加载中断的录音列表。录音仍保留在此设备上，请重新打开练习笔记。',
      'warmup-save-failed': '无法保存热身更改，请重试。',
      'warmup-missing': '此热身已被删除，因此未保存更改。',
      'warmup-range-invalid': '最高音必须高于起始音。',
      'settings-theme-save-failed': '无法保存主题，已恢复为之前的设置。请重试。',
      'settings-language-save-failed': '无法保存语言，已恢复为之前的设置。请重试。',
      'settings-ad-consent-save-failed': '无法保存广告选择，已恢复为之前的设置。请重试。',
      'settings-calibration-save-failed': '无法保存麦克风校准，已恢复为之前的值。请重试。',
      'settings-notation-save-failed': '无法保存音名记法，已恢复为之前的值。请重试。',
      'settings-reference-display-save-failed': '无法保存参考音显示设置，已恢复为之前的值。请重试。',
      'warmup-save-list-stale': '热身更改已保存，但无法刷新列表。重新打开应用后列表会更新。',
      'recording-storage-low': '开始录音需要此浏览器至少有 200MB 可用空间。',
      'template-source-missing': '找不到已保存的原曲文件。请使用新文件重新创建模板。',
      'recording-delete-missing': '找不到要删除的录音。请再次检查录音列表。',
      'source-too-large': '原曲文件不能超过 50MB。',
      'source-too-long': '原曲文件不能超过 10 分钟。',
      'segment-times-required': '请同时输入区间的开始时间和结束时间。',
      'segment-outside-source': '请在原曲长度范围内选择区间。',
      'segment-too-short': '练习区间至少需要 0.5 秒。',
      'recording-format-unsupported': '此浏览器不支持可播放的纯音频本地录音。',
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
      'take-list-failed': '无法加载录音列表',
      'song-add-list-stale': '已添加歌曲，但无法刷新列表',
      'song-rename-failed': '无法重命名歌曲',
      'song-rename-list-stale': '已重命名，但无法刷新列表',
      'range-open-save-failed': '无法保存片段，因此未打开',
      'warmup-open-failed': '无法打开热身',
      'song-preparing': '正在准备歌曲…'
    },
    'zh-TW': {
      'microphone-recording': '允許麥克風權限後即可錄音。',
      'recording-generic': '請檢查錄音權限或此裝置的本機儲存空間。',
      'recording-video-unsupported': '無法使用影片錄製，將繼續僅錄製音訊。',
      'recording-camera-denied': '沒有相機權限，將繼續僅錄製音訊。',
      'recording-camera-unavailable': '相機無法使用，將繼續僅錄製音訊。',
      'recording-write-failed': '本機儲存失敗，錄音已停止。已儲存的部分仍保留在此裝置上。',
      'source-preview-unavailable': '無法準備原曲預覽。',
      'invalid-range': '請先設定相隔至少 0.5 秒的開始和結束時間。',
      'source-preview-play-failed': '此瀏覽器無法開始原曲預覽。',
      'source-required': '請選擇要播放的原曲檔案。',
      'source-preparing': '正在準備原曲和移調。',
      'source-open-failed': '此裝置無法開啟原曲檔案。',
      'template-open-failed': '無法開啟已儲存的練習範本，請再試一次。',
      'template-save-failed': '無法儲存練習範本。',
      'repeat-settings-save-failed': '無法儲存重複設定，請再試一次。',
      'template-name-required': '請輸入練習範本名稱。',
      'template-delete-failed': '無法刪除練習範本。',
      'recording-recover-failed': '無法復原中斷的錄音。',
      'recording-discard-failed': '無法刪除中斷的錄音。',
      'warmup-create-failed': '無法建立暖身。',
      'playback-start-failed': '無法開始原曲播放。',
      'source-selected': `已選擇 ${sourceName}。可在波形中選擇練習區間。`,
      'source-analyze-failed': '此裝置無法分析原曲檔案。',
      'source-preview-resume-failed': '此瀏覽器無法繼續原曲預覽。',
      'leave-recording-failed': '無法儲存正在進行的本機錄音，請再試一次。',
      'queued-key': `正在準備 ${shift} 調 · 下一次重複起套用`,
      'queued-tempo': `${tempo} 速度將在下一次重複時套用。`,
      'queued-range': '變更後的區間將從下一次重複開始套用。',
      'practice-range-save-failed': '無法儲存練習區間，已恢復為先前的區間。請再試一次。',
      'practice-range-list-stale': '練習區間已儲存，但無法重新整理清單。重新開啟應用程式後清單會更新。',
      'template-delete-list-stale': '練習已刪除，但無法重新整理清單。重新開啟應用程式後清單會更新。',
      'recording-discard-list-stale': '中斷的錄音已刪除，但無法重新整理清單。請稍後再開啟。',
      'recovery-list-failed': '無法載入中斷的錄音清單。錄音仍保留在此裝置上，請重新開啟練習筆記。',
      'warmup-save-failed': '無法儲存暖身變更，請再試一次。',
      'warmup-missing': '此暖身已被刪除，因此未儲存變更。',
      'warmup-range-invalid': '最高音必須高於起始音。',
      'settings-theme-save-failed': '無法儲存主題，已恢復為先前的設定。請再試一次。',
      'settings-language-save-failed': '無法儲存語言，已恢復為先前的設定。請再試一次。',
      'settings-ad-consent-save-failed': '無法儲存廣告選擇，已恢復為先前的設定。請再試一次。',
      'settings-calibration-save-failed': '無法儲存麥克風校正，已恢復為先前的值。請再試一次。',
      'settings-notation-save-failed': '無法儲存音名記法，已恢復為先前的值。請再試一次。',
      'settings-reference-display-save-failed': '無法儲存參考音顯示設定，已恢復為先前的值。請再試一次。',
      'warmup-save-list-stale': '暖身變更已儲存，但無法重新整理清單。重新開啟應用程式後清單會更新。',
      'recording-storage-low': '開始錄音需要此瀏覽器至少有 200MB 可用空間。',
      'template-source-missing': '找不到已儲存的原曲檔案。請使用新檔案重新建立範本。',
      'recording-delete-missing': '找不到要刪除的錄音。請再次檢查錄音清單。',
      'source-too-large': '原曲檔案不能超過 50MB。',
      'source-too-long': '原曲檔案不能超過 10 分鐘。',
      'segment-times-required': '請同時輸入區間的開始時間與結束時間。',
      'segment-outside-source': '請在原曲長度範圍內選擇區間。',
      'segment-too-short': '練習區間至少需要 0.5 秒。',
      'recording-format-unsupported': '此瀏覽器不支援可播放的純音訊本機錄音。',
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
      'take-list-failed': '無法載入錄音清單',
      'song-add-list-stale': '已新增歌曲，但無法重新整理清單',
      'song-rename-failed': '無法重新命名歌曲',
      'song-rename-list-stale': '已重新命名，但無法重新整理清單',
      'range-open-save-failed': '無法儲存片段，因此未開啟',
      'warmup-open-failed': '無法開啟暖身',
      'song-preparing': '正在準備歌曲…'
    },
    es: {
      'microphone-recording': 'Permite el acceso al micrófono para grabar.',
      'recording-generic': 'Revisa el permiso de grabación o el almacenamiento local de este dispositivo.',
      'recording-video-unsupported': 'La grabación de vídeo no está disponible. Se continuará solo con audio.',
      'recording-camera-denied': 'No se pudo acceder a la cámara. Se continuará solo con audio.',
      'recording-camera-unavailable': 'La cámara no está disponible. Se continuará solo con audio.',
      'recording-write-failed': 'La grabación se detuvo porque falló el guardado local. La parte guardada permanece en este dispositivo.',
      'source-preview-unavailable': 'La vista previa de la canción no está lista.',
      'invalid-range': 'Define un inicio y un final separados por al menos 0,5 segundos.',
      'source-preview-play-failed': 'Este navegador no pudo iniciar la vista previa de la canción.',
      'source-required': 'Elige un archivo de audio para reproducir.',
      'source-preparing': 'Preparando el audio y el cambio de tono.',
      'source-open-failed': 'Este dispositivo no pudo abrir el archivo de audio.',
      'template-open-failed': 'No se pudo abrir la plantilla de práctica guardada. Inténtalo de nuevo.',
      'template-save-failed': 'No se pudo guardar la plantilla de práctica.',
      'repeat-settings-save-failed': 'No se pudo guardar la configuración de repetición. Inténtalo de nuevo.',
      'template-name-required': 'Introduce un nombre para la plantilla de práctica.',
      'template-delete-failed': 'No se pudo eliminar la plantilla de práctica.',
      'recording-recover-failed': 'No se pudo recuperar la grabación interrumpida.',
      'recording-discard-failed': 'No se pudo eliminar la grabación interrumpida.',
      'warmup-create-failed': 'No se pudo crear el calentamiento.',
      'playback-start-failed': 'No se pudo iniciar la reproducción.',
      'source-selected': `Se seleccionó ${sourceName}. Elige un tramo de práctica en la forma de onda.`,
      'source-analyze-failed': 'Este dispositivo no pudo analizar el archivo de audio.',
      'source-preview-resume-failed': 'Este navegador no pudo continuar la vista previa de la canción.',
      'leave-recording-failed': 'No se pudo guardar la grabación local activa. Inténtalo de nuevo.',
      'queued-key': `Preparando tono ${shift} · desde la siguiente repetición`,
      'queued-tempo': `La velocidad de ${tempo} se aplicará en la siguiente repetición.`,
      'queued-range': 'El tramo cambiado se aplicará desde la siguiente repetición.',
      'practice-range-save-failed': 'No se pudo guardar el tramo de práctica, así que volvió al tramo anterior. Inténtalo de nuevo.',
      'practice-range-list-stale': 'El tramo de práctica se guardó, pero no se pudo actualizar la lista. Se actualizará cuando vuelvas a abrir la aplicación.',
      'template-delete-list-stale': 'La práctica se eliminó, pero no se pudo actualizar la lista. Se actualizará cuando vuelvas a abrir la aplicación.',
      'recording-discard-list-stale': 'La grabación interrumpida se eliminó, pero no se pudo actualizar la lista. Vuelve a abrirla en un momento.',
      'recovery-list-failed': 'No se pudieron cargar las grabaciones interrumpidas. Siguen en este dispositivo; vuelve a abrir las notas de práctica para intentarlo de nuevo.',
      'warmup-save-failed': 'No se pudieron guardar los cambios del calentamiento. Inténtalo de nuevo.',
      'warmup-missing': 'Este calentamiento ya se eliminó, así que los cambios no se guardaron.',
      'warmup-range-invalid': 'La nota más alta debe estar por encima de la nota inicial.',
      'settings-theme-save-failed': 'No se guardó el tema y se restableció el anterior. Inténtalo de nuevo.',
      'settings-language-save-failed': 'No se guardó el idioma y se restableció el anterior. Inténtalo de nuevo.',
      'settings-ad-consent-save-failed': 'No se guardó la elección de anuncios y se restableció la anterior. Inténtalo de nuevo.',
      'settings-calibration-save-failed': 'No se guardó la calibración del micrófono y se restableció el valor anterior. Inténtalo de nuevo.',
      'settings-notation-save-failed': 'No se guardó la notación de las notas y se restableció el valor anterior. Inténtalo de nuevo.',
      'settings-reference-display-save-failed': 'No se guardó la visualización de la referencia y se restableció el valor anterior. Inténtalo de nuevo.',
      'warmup-save-list-stale': 'Los cambios del calentamiento se guardaron, pero no se pudo actualizar la lista. Se actualizará cuando vuelvas a abrir la aplicación.',
      'recording-storage-low': 'Para grabar, este navegador necesita al menos 200 MB de espacio libre.',
      'template-source-missing': 'No se encontró el archivo de origen guardado. Vuelve a crear la plantilla con un archivo nuevo.',
      'recording-delete-missing': 'No se encontró la grabación que quieres eliminar. Vuelve a revisar la lista de grabaciones.',
      'source-too-large': 'El archivo de origen debe ocupar 50 MB o menos.',
      'source-too-long': 'El archivo de origen debe durar 10 minutos o menos.',
      'segment-times-required': 'Introduce la hora de inicio y la de fin del tramo.',
      'segment-outside-source': 'Elige un tramo dentro de la duración de la canción.',
      'segment-too-short': 'El tramo de práctica debe durar al menos 0,5 segundos.',
      'recording-format-unsupported': 'Este navegador no puede hacer una grabación local solo de audio que se pueda reproducir.',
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
      'warmup-open-failed': 'No se pudo abrir el calentamiento',
      'song-preparing': 'Preparando la canción…'
    }
  };
  return messages[locale][key];
}

// Korean source copy rendered by the app shell. Korean is the source locale:
// non-Korean locales are produced from these strings by localizeRenderedCopy
// (DOM walker) or by the parameterized label helpers below.
export const appSourceCopy = {
  unitItems: '개',
  unitRepeats: '회',
  unitSeconds: '초',
  launchKicker: '로컬 보컬 연습',
  launchTitle: '연습을 시작합니다.',
  launchPrivacy: '원곡, 목소리, 녹음은 이 기기 밖으로 전송하지 않습니다.',
  adFrameLabel: '광고',
  startPracticeAction: '연습 시작',
  settings: '설정',
  todaysPractice: '오늘의 연습',
  homeTitleFirstLine: '한 구간씩',
  homeTitleSecondLine: '정확하게.',
  homeIntro: '내 파일을 불러와 키와 반복을 정하고, 목소리의 피치 변화를 확인하세요.',
  newPracticeAction: '새 연습 만들기',
  practiceNotes: '연습 노트',
  savedPractices: '저장한 연습',
  practiceTypeFilter: '연습 종류 필터',
  filterAll: '전체',
  filterSong: '노래',
  filterWarmup: '워밍업',
  filterRecent: '최근',
  emptyFilteredPractices: '선택한 분류에 저장한 연습이 없습니다.',
  pianoReference: '피아노 기준음',
  scalePractice: '스케일 연습',
  scalePracticeIntro: '시작음, 최고음, 간격, 방향을 정해 내 음역에 맞는 피아노 스케일을 만듭니다.',
  createScaleAction: '스케일 만들기',
  editScaleTitle: '스케일 수정',
  fullSong: '전체 곡',
  pianoScale: '피아노 스케일',
  keyLabel: '키',
  editAction: '수정',
  deleteAction: '삭제',
  sourceFile: '원곡 파일',
  sourceFileKept: '이 파일은 이 브라우저에 저장된 상태로 유지됩니다.',
  selectedSong: '선택한 원곡',
  playsOnlyOnThisDevice: '이 기기에서만 재생합니다.',
  chooseDifferentFile: '다른 파일 선택',
  chooseFileAction: '파일 선택',
  chooseSongToPractice: '연습할 원곡을 선택하세요',
  filePickerFormats: 'MP3, M4A, WAV · 50MB · 10분 이하',
  editPracticeHeader: '연습 수정',
  newPracticeTemplateHeader: '새 연습 템플릿',
  savedSettingsKicker: '저장한 설정',
  startWithFileKicker: '내 파일로 시작',
  editSongPracticeTitle: '노래 연습 수정',
  createSongPracticeTitle: '노래 연습 만들기',
  editorPrivacy: '파일은 이 브라우저 안에서만 재생과 키 조절에 사용됩니다.',
  templateNameLabel: '템플릿 이름',
  repeatLabel: '반복',
  restBeforeRepeatLabel: '반복 전 휴식',
  playbackRangeLegend: '재생 범위',
  playbackRangeHint: '비워 두면 곡 전체를 연습합니다.',
  startTimeLabel: '시작 시간',
  endTimeLabel: '끝 시간',
  saveChangesAction: '변경사항 저장',
  saveAndStartPracticeAction: '저장하고 연습 시작',
  keyControlLabel: '키 조절',
  lowerKeyAction: '키 한 반음 낮춤',
  raiseKeyAction: '키 한 반음 높임',
  originalKey: '원키',
  semitoneUnit: '반음',
  tempoControlLabel: '속도 조절',
  playbackTempoControls: '재생 속도 조절',
  slowerTempoAction: '재생 속도 낮춤',
  fasterTempoAction: '재생 속도 높임',
  originalTempo: '원래 속도',
  practiceRangeLegend: '연습 구간',
  practiceRangeStartLabel: '구간 시작',
  practiceRangeEndLabel: '구간 끝',
  rangeStartEarlierAction: '구간 시작을 0.1초 앞으로',
  rangeStartLaterAction: '구간 시작을 0.1초 뒤로',
  rangeEndEarlierAction: '구간 끝을 0.1초 앞으로',
  rangeEndLaterAction: '구간 끝을 0.1초 뒤로',
  rangeEarlierStep: '−0.1초',
  rangeLaterStep: '+0.1초',
  sourcePreviewLabel: '원곡 미리듣기',
  pickRangeOnWaveform: '파형으로 구간 고르기',
  waveformAria: '원곡 파형과 현재 재생 위치. 탭하면 해당 위치로 이동합니다.',
  setSegmentStartAction: '현재 위치를 시작으로',
  setSegmentEndAction: '현재 위치를 끝으로',
  previewSegmentAction: '선택 구간 미리듣기',
  dragStartLabel: '시작점 드래그',
  dragEndLabel: '끝점 드래그',
  segmentStartAria: '연습 구간 시작 시간',
  segmentEndAria: '연습 구간 끝 시간',
  automaticReferenceTitle: '자동 분석 기준선',
  manualReferenceTitle: '직접 입력한 기준음',
  automaticReferenceLaneDescription: '파형은 소리 크기, 아래 레인은 이 기기에서 추정한 원곡 기준선입니다.',
  manualReferenceLaneDescription: '파형은 소리 크기, 아래 레인은 직접 입력한 기준음입니다.',
  automaticReferenceLaneAria: '자동 분석 기준선과 옥타브',
  manualReferenceLaneAria: '직접 입력한 원곡 기준음과 옥타브',
  analyzeAgainAction: '분석 다시 하기',
  analyzeReferenceAction: '자동 기준선 분석',
  analyzing: '분석 중…',
  automaticReferenceIntro: '이 기기에서 원곡을 분석해 기준선을 만듭니다. 반주가 복잡하면 일부 음이 다를 수 있습니다.',
  analysisSaveHint: '저장하고 연습 시작을 누르면 이 템플릿에 저장됩니다.',
  scaleHeader: '스케일',
  warmupIntro: '시작음과 최고음 사이를 선택한 간격으로 움직이는 피아노 스케일입니다. CC0 라이선스의 실제 피아노 샘플을 이 기기에서만 재생합니다.',
  scalePathLegend: '스케일 경로',
  startNoteLabel: '시작음',
  highestNoteLabel: '최고음',
  intervalLabel: '진행 간격',
  directionLabel: '진행 방향',
  intervalHint: '3도는 도→미→솔처럼 메이저 스케일 안에서 세 음 간격으로 이동합니다.',
  tempoLabel: '속도',
  saveAndStartScaleAction: '저장하고 스케일 시작',
  ascending: '상행',
  descending: '하행',
  ascendThenDescend: '상행 후 하행',
  endPracticeAction: '연습 끝내기',
  pause: '일시정지',
  resume: '이어 재생',
  play: '재생',
  currentKeyControls: '현재 키 조절',
  playReferenceAction: '기준음 재생',
  waiting: '대기',
  practiceTitleLabel: '연습 제목',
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
  recordingModeLegend: '녹음 방식',
  voicePlusPitchOption: '음성 + 피치',
  includeCameraOption: '카메라 포함',
  audioModeHint: '기본: 내 목소리와 큰 피치 그래프를 저장합니다.',
  cameraModeHint: '카메라 영상과 목소리, 피치 오버레이를 함께 저장합니다.',
  saveRecordingAction: '녹음 저장',
  startRecordingAction: '녹음 시작',
  repeatSettingsLegend: '반복 설정',
  repeatSettingsHint: '재생 중 변경한 설정은 현재 구간을 끝까지 재생한 뒤, 다음 반복부터 적용됩니다.',
  restLabel: '휴식',
  recordingNoticeKicker: '로컬 녹음 안내',
  headphonesQuestion: '이어폰을 사용하고 있나요?',
  headphonesBody: '원곡 소리가 스피커에서 마이크로 들어가면 녹음에 섞일 수 있습니다. 녹음에는 내 목소리와 피치 화면만 저장되며, 원곡은 포함되지 않습니다.',
  cancelAction: '취소',
  localVideoRecordingAria: '로컬 비디오 녹음',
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
  resultPreviewUnavailable: '이 결과는 이 브라우저에서 미리 재생할 수 없습니다. 파일로 내보내기를 시도하거나 결과를 삭제하지 말고 보관하세요.',
  exportUnavailable: '이 기기에서 결과 파일을 내보낼 수 없습니다. 녹음은 이 브라우저에 그대로 남아 있습니다.',
  exportShared: '공유 시트를 열었습니다.',
  exportDownloadStarted: '파일 다운로드를 시작했습니다.',
  deleteLocalFileKicker: '로컬 파일 삭제',
  deleteTemplateTitle: '이 연습을 삭제할까요?',
  deleteTemplateBody: '템플릿과 이 브라우저에 저장된 원곡 파일이 삭제됩니다. 녹음 결과는 삭제하지 않습니다.',
  deleteLocalRecordingKicker: '로컬 녹음 삭제',
  deleteRecordingTitle: '녹음 결과를 삭제할까요?',
  deleteRecordingBody: '이 녹음과 피치 기록은 이 브라우저에서 삭제되며 되돌릴 수 없습니다.',
  safeRecoveryKicker: '안전 복구',
  interruptedRecordings: '중단된 녹음',
  recoveryIntro: '녹음이 정상 종료되지 않았습니다. 남아 있는 부분을 먼저 확인하거나 직접 삭제할 수 있습니다.',
  videoLabel: '영상',
  audioLabel: '오디오',
  recoverAction: '복구',
  browserOnlyKicker: '이 브라우저에만 저장',
  displayModeTitle: '화면 모드',
  displayModeHint: '선택한 모드는 이 기기에만 저장되며, 원곡이나 녹음 파일에는 영향을 주지 않습니다.',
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
  localProcessingHint: '업로드한 원곡, 녹음, 피치 기록은 이 브라우저의 저장 공간에만 남습니다.',
  newSongPracticeName: '새 노래 연습',
  templateNotFound: '저장된 템플릿을 찾을 수 없습니다.'
} as const;

export function segmentRangeLabel(locale: AppLocale, startLabel: string, endLabel: string): string {
  const templates: Record<AppLocale, string> = {
    ko: `${startLabel}부터 ${endLabel}`,
    en: `${startLabel} to ${endLabel}`,
    ja: `${startLabel}から${endLabel}`,
    'zh-CN': `${startLabel} 到 ${endLabel}`,
    'zh-TW': `${startLabel} 到 ${endLabel}`,
    es: `${startLabel} a ${endLabel}`
  };
  return templates[locale];
}

export function loopCountLabel(locale: AppLocale, count: number): string {
  if (locale === 'en') {
    return count === 1 ? '1 repetition' : `${count} repetitions`;
  }
  if (locale === 'es') {
    return count === 1 ? '1 repetición' : `${count} repeticiones`;
  }
  const templates: Record<Exclude<AppLocale, 'en' | 'es'>, string> = {
    ko: `${count}회 반복`,
    ja: `${count}回の反復`,
    'zh-CN': `重复 ${count} 次`,
    'zh-TW': `重複 ${count} 次`
  };
  return templates[locale];
}

export function warmupIntervalLabel(locale: AppLocale, interval: number): string {
  if (locale === 'en') {
    const named: Record<number, string> = { 2: 'By seconds', 3: 'By thirds', 4: 'By fourths', 5: 'By fifths', 8: 'By octaves' };
    return named[interval] ?? `By intervals of ${interval}`;
  }
  if (locale === 'es') {
    const named: Record<number, string> = { 2: 'Por segundas', 3: 'Por terceras', 4: 'Por cuartas', 5: 'Por quintas', 8: 'Por octavas' };
    return named[interval] ?? `Por intervalos de ${interval}`;
  }
  const templates: Record<Exclude<AppLocale, 'en' | 'es'>, string> = {
    ko: `${interval}도씩`,
    ja: `${interval}度ずつ`,
    'zh-CN': `每 ${interval} 度`,
    'zh-TW': `每 ${interval} 度`
  };
  return templates[locale];
}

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
  songCount(count: number): string;
  sectionCount(count: number): string;
  takeCount(count: number): string;
  /** The take count when the takes could not be read: never 0. */
  takeCountUnknown: string;
  mySongsHeading(count: number): string;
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
    songCount: (count) => `${count}곡`,
    sectionCount: (count) => `구간 ${count}개`,
    takeCount: (count) => `테이크 ${count}개`,
    takeCountUnknown: '테이크 —',
    mySongsHeading: (count) => `내 곡 · ${count}곡 · 최근 연습 순`,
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
    songCount: (count) => `${count} ${pluralOf('en', count) === 'one' ? 'song' : 'songs'}`,
    sectionCount: (count) => `${count} ${pluralOf('en', count) === 'one' ? 'section' : 'sections'}`,
    takeCount: (count) => `${count} ${pluralOf('en', count) === 'one' ? 'take' : 'takes'}`,
    takeCountUnknown: '— takes',
    mySongsHeading: (count) => `My songs · ${count} ${pluralOf('en', count) === 'one' ? 'song' : 'songs'} · recent`,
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
    songCount: (count) => `${count}曲`,
    sectionCount: (count) => `区間${count}個`,
    takeCount: (count) => `テイク${count}件`,
    takeCountUnknown: 'テイク—件',
    mySongsHeading: (count) => `自分の曲 · ${count}曲 · 最近順`,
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
    songCount: (count) => `${count} 首`,
    sectionCount: (count) => `${count} 个片段`,
    takeCount: (count) => `${count} 条录音`,
    takeCountUnknown: '— 条录音',
    mySongsHeading: (count) => `我的歌曲 · ${count} 首 · 最近练习`,
    addSong: '添加歌曲',
    pickFile: '选择我的文件',
    mySongsEmpty: '还没有歌曲。点 + 添加歌曲。',
    sectionsTitle: '片段',
    noSections: '没有保存的片段',
    wholeSongAction: '练习整首歌',
    takesTitle: '录音',
    noTakes: '还没有录音',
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
    songCount: (count) => `${count} 首`,
    sectionCount: (count) => `${count} 個片段`,
    takeCount: (count) => `${count} 條錄音`,
    takeCountUnknown: '— 條錄音',
    mySongsHeading: (count) => `我的歌曲 · ${count} 首 · 最近練習`,
    addSong: '新增歌曲',
    pickFile: '選擇我的檔案',
    mySongsEmpty: '還沒有歌曲。點 + 新增歌曲。',
    sectionsTitle: '片段',
    noSections: '沒有儲存的片段',
    wholeSongAction: '練習整首歌曲',
    takesTitle: '錄音',
    noTakes: '還沒有錄音',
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
    mySongsTab: 'Mis canciones',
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
    songCount: (count) => `${count} ${pluralOf('es', count) === 'one' ? 'canción' : 'canciones'}`,
    sectionCount: (count) => `${count} ${pluralOf('es', count) === 'one' ? 'tramo' : 'tramos'}`,
    takeCount: (count) => `${count} ${pluralOf('es', count) === 'one' ? 'toma' : 'tomas'}`,
    takeCountUnknown: '— tomas',
    // The count alone: with its noun the line does not fit beside "+" at 320 px.
    mySongsHeading: (count) => `Mis canciones · ${count} · recientes`,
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
}

const practiceScreenMessages: Record<AppLocale, PracticeScreenCopy> = {
  ko: {
    transportLabel: '연습 조작',
    sectionLabel: '구간',
    recordLabel: '녹음',
    recordingLabel: '녹음 중',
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
