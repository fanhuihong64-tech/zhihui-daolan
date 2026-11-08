/** 界面文字（中 / 英 / 日 / 韩），随页面语种切换；缺的语种回退简体中文。与终端导览界面同一套说法。 */
export interface Strings {
  takeaway: string
  navTo: (name: string) => string
  tour: (n: number) => string
  stop: (i: number, n: number) => string
  minutes: string
  walk: (m: number) => string
  unscaled: string
  allStepFree: string
  hasStairs: string
  stepFreeRoute: string
  narration: string
  play: string
  pause: string
  noAudio: string
  audioFallback: (missing: string, playing: string) => string
  textFallback: (missing: string) => string
  start: string
  showBasemap: string
  loadingBasemap: string
  basemapFailed: string
  offline: string
  offlineFirst: string
  notFound: string
  expired: string
  limited: string
  failed: string
  retry: string
  expires: (date: string) => string
  privacy: string
  language: string
  loading: string
  /** 点位图片一组的读屏名 */
  photos: string
}

const ZH: Strings = {
  takeaway: '扫码带走',
  navTo: (n) => `前往 ${n}`,
  tour: (n) => `顺路游 · ${n} 站`,
  stop: (i, n) => `第 ${i} 站 / 共 ${n} 站`,
  minutes: '分钟',
  walk: (m) => `约 ${m} 米 · 步行`,
  unscaled: '底图未标定比例：只给路线，不报距离和时间',
  allStepFree: '全程无台阶',
  hasStairs: '途经台阶',
  stepFreeRoute: '无台阶路线',
  narration: '讲解',
  play: '播放讲解',
  pause: '暂停讲解',
  noAudio: '这里暂无讲解音频',
  audioFallback: (m, p) => `暂无${m}讲解，播放${p}`,
  textFallback: (m) => `本条暂无${m}`,
  start: '出发点（导览屏）',
  showBasemap: '看底图',
  loadingBasemap: '正在加载底图',
  basemapFailed: '底图加载失败，联网后再试',
  offline: '已离线：页面上的文字可以继续看，讲解音频和底图需要联网',
  offlineFirst: '联网后可用：手机现在没有网络，连上后重新打开这个链接',
  notFound: '这个二维码对应的内容不存在，回到导览屏重新生成',
  expired: '这个二维码已过期（7 天有效），回到导览屏重新生成',
  limited: '打开得太频繁了，稍等片刻再试',
  failed: '暂时打不开，稍后再试',
  retry: '重试',
  expires: (d) => `${d} 前有效`,
  privacy: '不用下载、不用登录，不收集个人信息',
  language: '语言',
  loading: '正在打开',
  photos: '图片',
}

const EN: Strings = {
  takeaway: 'Take it with you',
  navTo: (n) => `To ${n}`,
  tour: (n) => `Tour · ${n} stops`,
  stop: (i, n) => `Stop ${i} of ${n}`,
  minutes: 'min',
  walk: (m) => `About ${m} m · walking`,
  unscaled: 'Map has no scale yet: route only, no distance or time',
  allStepFree: 'Step-free all the way',
  hasStairs: 'Includes stairs',
  stepFreeRoute: 'Step-free route',
  narration: 'Audio guide',
  play: 'Play audio guide',
  pause: 'Pause audio guide',
  noAudio: 'No audio guide here yet',
  audioFallback: (m, p) => `No ${m} audio. Playing ${p}`,
  textFallback: (m) => `No ${m} version yet`,
  start: 'Start (guide screen)',
  showBasemap: 'Show map',
  loadingBasemap: 'Loading map',
  basemapFailed: 'Map failed to load. Try again online',
  offline: 'Offline: the text stays readable; audio and map need a connection',
  offlineFirst: 'Needs a connection: open this link again once your phone is online',
  notFound: 'Nothing found for this QR code. Make a new one at the guide screen',
  expired: 'This QR code has expired (valid 7 days). Make a new one at the guide screen',
  limited: 'Opened too often. Try again in a moment',
  failed: 'Cannot open right now. Try again later',
  retry: 'Retry',
  expires: (d) => `Valid until ${d}`,
  privacy: 'No app, no sign-in, no personal data collected',
  language: 'Language',
  loading: 'Opening',
  photos: 'Photos',
}

const JA: Strings = {
  takeaway: 'スマホに転送',
  navTo: (n) => `${n} へ`,
  tour: (n) => `周遊 · ${n} か所`,
  stop: (i, n) => `${n} か所中 ${i} 番目`,
  minutes: '分',
  walk: (m) => `約 ${m} m · 徒歩`,
  unscaled: '地図の縮尺が未設定のため、経路のみ表示します（距離・時間なし）',
  allStepFree: '全区間段差なし',
  hasStairs: '階段あり',
  stepFreeRoute: '段差なしルート',
  narration: '音声ガイド',
  play: '音声ガイドを再生',
  pause: '音声ガイドを一時停止',
  noAudio: 'ここには音声ガイドがまだありません',
  audioFallback: (m, p) => `${m}の音声はありません。${p}で再生`,
  textFallback: (m) => `${m}の情報はまだありません`,
  start: '出発地（案内端末）',
  showBasemap: '地図を表示',
  loadingBasemap: '地図を読み込み中',
  basemapFailed: '地図を読み込めませんでした。オンラインで再度お試しください',
  offline: 'オフライン：文字はそのまま読めます。音声と地図には通信が必要です',
  offlineFirst: '通信が必要です。オンラインになったらこのリンクを開き直してください',
  notFound: 'この QR コードの内容が見つかりません。案内端末で作り直してください',
  expired: 'この QR コードは期限切れです（7 日間有効）。案内端末で作り直してください',
  limited: '短時間に何度も開かれました。少し待ってからお試しください',
  failed: '現在開けません。しばらくしてからお試しください',
  retry: '再試行',
  expires: (d) => `${d} まで有効`,
  privacy: 'アプリ・ログイン不要、個人情報は収集しません',
  language: '言語',
  loading: '読み込み中',
  photos: '写真',
}

const KO: Strings = {
  takeaway: '휴대폰으로 가져가기',
  navTo: (n) => `${n} 가는 길`,
  tour: (n) => `둘러보기 · ${n}곳`,
  stop: (i, n) => `${n}곳 중 ${i}번째`,
  minutes: '분',
  walk: (m) => `약 ${m}m · 도보`,
  unscaled: '지도 축척이 없어 경로만 표시합니다(거리·시간 없음)',
  allStepFree: '전 구간 계단 없음',
  hasStairs: '계단 포함',
  stepFreeRoute: '계단 없는 길',
  narration: '음성 안내',
  play: '음성 안내 재생',
  pause: '음성 안내 일시정지',
  noAudio: '아직 음성 안내가 없습니다',
  audioFallback: (m, p) => `${m} 음성이 없어 ${p}(으)로 재생`,
  textFallback: (m) => `${m} 정보가 아직 없습니다`,
  start: '출발지(안내 단말)',
  showBasemap: '지도 보기',
  loadingBasemap: '지도를 불러오는 중',
  basemapFailed: '지도를 불러오지 못했습니다. 온라인에서 다시 시도하세요',
  offline: '오프라인: 글은 계속 볼 수 있고, 음성과 지도는 인터넷이 필요합니다',
  offlineFirst: '인터넷 연결이 필요합니다. 연결 후 이 링크를 다시 여세요',
  notFound: '이 QR 코드의 내용을 찾을 수 없습니다. 안내 단말에서 다시 만드세요',
  expired: '이 QR 코드는 만료되었습니다(7일간 유효). 안내 단말에서 다시 만드세요',
  limited: '너무 자주 열었습니다. 잠시 후 다시 시도하세요',
  failed: '지금은 열 수 없습니다. 잠시 후 다시 시도하세요',
  retry: '다시 시도',
  expires: (d) => `${d}까지 유효`,
  privacy: '앱 설치·로그인 없음, 개인정보 수집 없음',
  language: '언어',
  loading: '여는 중',
  photos: '사진',
}

export function strings(lang: string): Strings {
  switch (lang.split('-')[0]) {
    case 'en':
      return EN
    case 'ja':
      return JA
    case 'ko':
      return KO
    default:
      return ZH
  }
}

/** 语种名（按界面语言写，用于「本条暂无韩文」） */
export function languageName(lang: string, ui: string): string {
  const base = lang.split('-')[0] ?? lang
  const names: Record<string, Record<string, string>> = {
    en: { zh: 'Chinese', en: 'English', ja: 'Japanese', ko: 'Korean' },
    ja: { zh: '中国語', en: '英語', ja: '日本語', ko: '韓国語' },
    ko: { zh: '중국어', en: '영어', ja: '일본어', ko: '한국어' },
    zh: { zh: '中文', en: '英文', ja: '日文', ko: '韩文' },
  }
  return names[ui.split('-')[0] ?? 'zh']?.[base] ?? names.zh?.[base] ?? lang
}
