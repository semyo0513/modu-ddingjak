/**
 * Code.gs — 「모두의 띵작 발굴단」 백엔드 (구글 시트 + 구글 드라이브 + Apps Script 웹 앱)
 *
 * 수업: 4차시 프로젝트 "숨은 명작 발굴단" — 나만 아는 작품을 비평문으로 추천하기
 * 프론트: 깃허브 Pages의 index.html 이 fetch 로 이 웹 앱을 호출한다.
 *
 * 준비
 *  1) 구글 시트를 새로 만들고 확장 프로그램 > Apps Script 에 이 파일을 통째로 붙여 넣는다.
 *  2) 프로젝트 설정 > 스크립트 속성 > ADMIN_PASSCODE(교사 암호, 10자 이상 권장)를 추가한다.
 *  3) 편집기에서 setup() 을 한 번 실행하고 권한을 승인한다. (탭·사진 폴더 자동 생성)
 *  4) 배포 > 새 배포 > 웹 앱 > 실행 사용자 '나' > 액세스 '모든 사용자'.
 *
 * 응답 형식: { ok: true, data: ... } 또는 { ok: false, error: { code, message } }
 *
 * 설계 원칙
 *  - 권한·XP·배지 판정은 서버(이 파일)에서만 한다. 화면이 보낸 값은 믿지 않는다.
 *  - XP·배지는 동기 장치이며 성적과 무관하다. 다른 학생의 XP는 교사에게만 보낸다.
 *  - '보고 싶어요' 수는 카드 주인에게만 보낸다(인기 비교 방지).
 *  - 학생 실명은 저장하지 않는다(반·번호·닉네임). PIN은 해시만 저장한다.
 *  - 비밀(교사 암호, 서명 키)은 스크립트 속성에만 둔다.
 *  - 쓰기는 LockService 로 직렬화하고 시트는 범위 단위로 한 번에 읽는다.
 *  - 로그(LOG 탭)에는 시각·행동·대상 id·결과만 남긴다(글 내용 미기록).
 */

// ===== 설정: 바꿀 값은 이 블록 한 곳에만 둔다 =====
const CONFIG = {
  APP_NAME: '모두의 띵작 발굴단',
  TIMEZONE: 'Asia/Seoul',
  DATE_FORMAT: 'yyyy-MM-dd HH:mm:ss',
  LOCK_WAIT_MS: 20000,
  FAIL_DELAY_MS: 500,
  TOKEN_HOURS: 12,            // 학생 입장 유지 시간
  LOGIN_MAX_FAIL: 5,          // PIN 연속 실패 허용 횟수
  LOGIN_LOCK_SEC: 300,        // 초과 시 잠금(초)
  CACHE_SEC: 20,              // 게이지·콘텐츠 캐시(초)
  GOAL_RATE: 0.8,             // 학급 목표 XP = 인원 × 총 XP × 이 비율
  IMAGE_URL: 'https://drive.google.com/thumbnail?id={id}&sz=w1000',
  PHOTO_FOLDER_NAME: '띵작 발굴단_사진',

  // 미션 기본값(setup 때 MISSIONS 탭에 채움 — 이후 XP는 시트에서 고칠 수 있음)
  MISSIONS: [
    { id: 'M1', session: 1, title: '비평 개념 퀴즈', xp: 20 },
    { id: 'M2', session: 1, title: '작품 등록', xp: 20 },
    { id: 'M3', session: 2, title: '비평 기준 카드', xp: 30 },
    { id: 'M4', session: 2, title: '개요 짝 점검', xp: 20 },
    { id: 'M5', session: 3, title: '초고 완성', xp: 40 },
    { id: 'M6', session: 3, title: '동료 피드백', xp: 30 },
    { id: 'M7', session: 4, title: '고쳐쓰기', xp: 30 },
    { id: 'M8', session: 4, title: '홍보 카드', xp: 20 },
    { id: 'M9', session: 4, title: '박람회 관람', xp: 30 }
  ],
  LEVELS: [
    { min: 0, level: 1, title: '견습 평론가' },
    { min: 60, level: 2, title: '새내기 평론가' },
    { min: 120, level: 3, title: '숙련 평론가' },
    { min: 180, level: 4, title: '마스터 평론가' }
  ],
  BADGES: ['근거 장인', '피드백 천사', '변신 마스터', '스포 방어막'],
  GENRES: ['영화', '드라마', '웹툰', '애니메이션'],
  // ok: 바로 등록 / check: 교사 승인 대기 / no: 등록 불가
  RATINGS: {
    '영화': { '전체 관람가': 'ok', '12세 이상 관람가': 'ok', '15세 이상 관람가': 'check', '청소년 관람불가': 'no' },
    '드라마': { '전체 관람가': 'ok', '12세 이상 관람가': 'ok', '15세 이상 관람가': 'check', '청소년 관람불가': 'no' },
    '애니메이션': { '전체 관람가': 'ok', '12세 이상 관람가': 'ok', '15세 이상 관람가': 'check', '청소년 관람불가': 'no' },
    '웹툰': { '전체 이용가': 'ok', '12세 이용가': 'ok', '15세 이용가': 'check', '등급 표시 불분명': 'check', '18세 이용가(성인)': 'no' }
  },
  CHECKLIST: [
    '작품 소개에 갈래와 추천 대상이 들어 있다.',
    '결말이나 반전을 드러내지 않았다.',
    '본론에 평가 기준이 분명히 드러난다.',
    '기준마다 구체적인 장면 근거가 있다.',
    '결론에 감상을 권하는 말이 있다.'
  ],
  DRAFT: { min: 600, max: 800, hardMax: 1200 },
  CRITERIA_COUNT: 3,
  REVISE_MIN: 3,
  REVISE_BADGE: 5,
  EVIDENCE_BADGE_LEN: 15,
  FAIR_MIN: 5,
  COMMENTS_PER_CARD: 3,
  LIMITS: {
    nickname: 10, className: 20, title: 60, source: 40, target: 60, oneLine: 80,
    judgement: 150, evidence: 200, outline: 300, feedback: 150, revise: 200,
    copy: 40, cardTarget: 60, cardCriterion: 30, cardEvidence: 100, comment: 60,
    teacherNote: 100, reason: 60,
    bodyChars: 2500000,     // 사진(base64) 포함 요청 본문 최대 길이
    imageBytes: 1500000     // 사진 최대 바이트(브라우저에서 압축해 보냄)
  },
  // 닉네임·댓글 금칙어(공백 제거·소문자 비교). 필요하면 추가한다.
  BANNED: ['시발', '씨발', 'ㅅㅂ', '병신', 'ㅂㅅ', '개새', '존나', 'ㅈㄴ', '좆', '닥쳐', '꺼져', 'fuck', 'shit', 'sex', '섹스', '느금', '애미', '애비'],

  // 시트 탭과 열(첫 열은 반드시 id). setup()이 자동 생성한다.
  TABLES: {
    CLASSES: ['id', 'createdAt', 'name', 'goalXp', 'openMissions', 'fairOpen', 'status'],
    STUDENTS: ['id', 'createdAt', 'classId', 'number', 'nickname', 'pinHash', 'groupNo', 'pairNo', 'fairHalf', 'status'],
    MISSIONS: ['id', 'session', 'title', 'xp'],
    QUIZ: ['id', 'question', 'choices', 'answer', 'explanation'],
    CRITERIA: ['id', 'genre', 'name', 'hint'],
    WORKS: ['id', 'createdAt', 'updatedAt', 'studentId', 'classId', 'title', 'titleKey', 'genre', 'rating', 'source', 'target', 'oneLine', 'approval', 'teacherNote'],
    WRITINGS: ['id', 'createdAt', 'updatedAt', 'studentId', 'classId', 'type', 'body', 'charCount', 'submitted'],
    PEER: ['id', 'createdAt', 'updatedAt', 'fromId', 'toId', 'classId', 'type', 'body'],
    CARDS: ['id', 'createdAt', 'updatedAt', 'studentId', 'classId', 'copy', 'target', 'criterion', 'evidence', 'imageId', 'approval', 'spoilerOk'],
    REACTIONS: ['id', 'createdAt', 'fromId', 'cardId', 'classId', 'kind', 'text', 'hidden'],
    XP: ['id', 'createdAt', 'studentId', 'classId', 'missionId', 'xp', 'source', 'reason'],
    BADGES: ['id', 'createdAt', 'studentId', 'classId', 'badge', 'state'],
    LOG: ['id', 'createdAt', 'action', 'targetId', 'result']
  }
};

// ===== 초기 콘텐츠(교사 검토 대상 — 콘텐츠_초안.md 와 같음) =====
const SEED = {
  QUIZ: [
    ['Q1', "다음 중 '비평'에 가장 가까운 문장은?",
      '이 영화 보고 너무 울었다. 진짜 최고! | 이 영화는 인물의 작은 선택을 장면마다 쌓아 올려, 마지막 선택이 설득력 있게 느껴진다. | 주인공이 내 취향이라서 좋았다.',
      2, "비평은 '인물의 선택', '구성' 같은 평가 기준을 세우고 작품 속 장면을 근거로 들어 가치를 판단해요. 느낌과 취향만 말하면 감상이에요."],
    ['Q2', '감상문과 비평문의 가장 큰 차이는?',
      '글의 길이 | 평가 기준과 근거를 들어 작품의 가치를 판단하는지 | 작품을 좋아하는지 싫어하는지 | 줄거리를 얼마나 자세히 쓰는지',
      2, '길이·호불호·줄거리 양이 아니라, 기준과 근거로 판단을 설득하느냐가 비평의 핵심이에요.'],
    ['Q3', "'평가 기준'의 뜻으로 알맞은 것은?",
      '작품을 판단할 때 살펴보는 관점(인물, 연출, 주제 등) | 작품의 관람 등급 | 작품을 본 사람 수 | 평점 사이트의 별점',
      1, "평가 기준은 '무엇을 보고 좋다/아쉽다고 말하는가'의 관점이에요. 등급·조회수·별점은 기준이 아니에요."],
    ['Q4', '"이 웹툰은 칸 연출이 뛰어나다"의 근거로 가장 알맞은 것은?',
      '작가가 유명하다. | 추격 장면에서 칸을 점점 좁게 나누어 긴장감이 빨라진다. | 댓글 평점이 9.9점이다. | 나는 이 웹툰을 세 번 봤다.',
      2, '근거는 작품 안의 구체적인 장면·요소예요. 작가 명성·평점·내 경험은 작품 밖의 이야기라 근거가 되기 어려워요.'],
    ['Q5', '웹툰을 평가할 때 갈래 특성에 가장 맞는 기준은?',
      '배우의 연기력 | 칸 나누기와 스크롤 연출 | 촬영 장소 | 극장 음향',
      2, '웹툰은 그림·칸·세로 스크롤로 이야기를 전해요. 배우·촬영·극장 음향은 영화·드라마의 기준이에요. 갈래에 맞는 기준을 골라야 해요.'],
    ['Q6', '스포일러가 없는 추천 문장은?',
      '결국 범인이 단짝 친구였다는 반전이 소름! | 마지막 화에서 주인공이 떠나는 장면이 압권이다. | 평범한 하루가 조금씩 어긋나는 첫 장면부터 눈을 뗄 수 없다.',
      3, '결말·반전은 친구의 감상 기회를 빼앗아요. 도입부 분위기나 설정처럼 처음에 알 수 있는 정보로 궁금증을 만들어요.'],
    ['Q7', '비평문 결론에 들어가기에 가장 알맞은 내용은?',
      '작품의 결말 요약 | 추천 대상과 감상을 권하는 말 | 새로운 평가 기준 추가 | 싫어하는 다른 작품 소개',
      2, '결론은 본론의 평가를 모아 누구에게, 왜 권하는지 밝히는 자리예요. 새 기준은 본론에, 결말은 쓰지 않아요.'],
    ['Q8', '해석의 다양성을 존중하는 태도는?',
      '내 해석만 정답이다. | 같은 장면도 다르게 볼 수 있으니, 근거를 들어 내 해석을 밝힌다. | 다른 사람의 해석은 무시한다.',
      2, '비평은 정답 맞히기가 아니에요. 다른 해석을 인정하면서 근거로 내 판단을 설득하는 글이에요.']
  ],
  CRITERIA: [
    ['C01', '공통', '서사 구성', '사건의 순서와 짜임이 궁금증·긴장감을 만드는가?'],
    ['C02', '공통', '인물', '인물의 성격과 변화가 설득력 있게 그려지는가?'],
    ['C03', '공통', '주제 의식', '작품이 던지는 질문이나 메시지는 무엇이며 깊이가 있는가?'],
    ['C04', '공통', '대사', '대사가 인물의 성격과 상황을 잘 드러내는가?'],
    ['C05', '공통', '세계관 설정', '작품 속 세계가 독창적이고 앞뒤가 맞는가?'],
    ['C11', '영화', '연출', '카메라 움직임·장면 전환이 분위기를 만드는가?'],
    ['C12', '영화', '영상미', '색감·빛·구도가 인상적이고 내용과 어울리는가?'],
    ['C13', '영화', '음악·음향', '음악과 소리가 장면의 감정을 키우는가?'],
    ['C14', '영화', '배우의 연기', '표정·목소리로 인물의 감정이 전해지는가?'],
    ['C21', '드라마', '연출', '장면 전환과 화면 구성이 이야기를 잘 전달하는가?'],
    ['C22', '드라마', '배우의 연기', '인물이 실제 사람처럼 생생하게 느껴지는가?'],
    ['C23', '드라마', '회차 구성', '한 회의 끝맺음이 다음 회를 기대하게 만드는가?'],
    ['C24', '드라마', '음악(OST)', '음악이 인물의 감정이나 관계를 잘 드러내는가?'],
    ['C31', '웹툰', '작화', '그림체가 작품의 분위기와 잘 어울리는가?'],
    ['C32', '웹툰', '칸 연출', '칸의 크기·배치·스크롤 간격이 속도와 감정을 조절하는가?'],
    ['C33', '웹툰', '색채', '색이 장면의 분위기와 감정을 효과적으로 드러내는가?'],
    ['C34', '웹툰', '회차 마무리', '각 화의 마지막 장면이 다음 화를 궁금하게 만드는가?'],
    ['C41', '애니메이션', '작화·색감', '그림과 색이 세계관과 감정을 잘 표현하는가?'],
    ['C42', '애니메이션', '움직임', '인물과 사물의 움직임이 생동감 있는가?'],
    ['C43', '애니메이션', '음악·성우 연기', '목소리와 음악이 인물을 살아 있게 만드는가?']
  ]
};

/** 사용자에게 보여 줄 수 있는 오류. 그 외 예외는 일반 문구로 바꿔 응답한다. */
class AppError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

// ===== 진입점 =====

/**
 * 라우트표: action → 방식·권한·잠금·로그 여부·처리 함수.
 * auth: null(누구나) | 'student'(입장 토큰) | 'admin'(교사 암호)
 * lock: true 이면 처리 전체를 LockService 안에서 실행한다(쓰기 요청).
 * log: true 이면 LOG 탭에 시각·행동·대상 id·결과를 남긴다.
 */
const ROUTES = {
  ping:              { method: 'GET',  auth: null,      fn: function () { return { time: now_(), app: CONFIG.APP_NAME }; } },
  classes:           { method: 'GET',  auth: null,      fn: listClasses_ },
  login:             { method: 'POST', auth: null,      fn: login_, lock: true, log: true },
  me:                { method: 'POST', auth: 'student', fn: me_ },
  gauge:             { method: 'POST', auth: 'student', fn: function (req, st) { return gauge_(st.classId); } },
  setNickname:       { method: 'POST', auth: 'student', fn: setNickname_, lock: true, log: true },
  quizAnswer:        { method: 'POST', auth: 'student', fn: quizAnswer_, lock: true },
  checkTitle:        { method: 'POST', auth: 'student', fn: checkTitle_ },
  saveWork:          { method: 'POST', auth: 'student', fn: saveWork_, lock: true, log: true },
  saveCriteria:      { method: 'POST', auth: 'student', fn: saveCriteria_, lock: true, log: true },
  saveOutline:       { method: 'POST', auth: 'student', fn: saveOutline_, lock: true, log: true },
  peerView:          { method: 'POST', auth: 'student', fn: peerView_ },
  savePairCheck:     { method: 'POST', auth: 'student', fn: savePairCheck_, lock: true, log: true },
  saveDraft:         { method: 'POST', auth: 'student', fn: saveDraft_, lock: true },
  saveFeedback:      { method: 'POST', auth: 'student', fn: saveFeedback_, lock: true, log: true },
  saveFinal:         { method: 'POST', auth: 'student', fn: saveFinal_, lock: true },
  saveCard:          { method: 'POST', auth: 'student', fn: saveCard_, lock: true, log: true },
  fairList:          { method: 'POST', auth: 'student', fn: fairList_ },
  fairRead:          { method: 'POST', auth: 'student', fn: fairRead_ },
  react:             { method: 'POST', auth: 'student', fn: react_, lock: true, log: true },

  adminOverview:     { method: 'POST', auth: 'admin', fn: adminOverview_ },
  adminGauge:        { method: 'POST', auth: 'admin', fn: function (req) { return gauge_(classOf_(req.classId).id); } },
  adminCreateClass:  { method: 'POST', auth: 'admin', fn: adminCreateClass_, lock: true, log: true },
  adminAddStudent:   { method: 'POST', auth: 'admin', fn: adminAddStudent_, lock: true, log: true },
  adminResetPin:     { method: 'POST', auth: 'admin', fn: adminResetPin_, lock: true, log: true },
  adminUpdateStudent:{ method: 'POST', auth: 'admin', fn: adminUpdateStudent_, lock: true, log: true },
  adminSetClass:     { method: 'POST', auth: 'admin', fn: adminSetClass_, lock: true, log: true },
  adminApproveWork:  { method: 'POST', auth: 'admin', fn: adminApproveWork_, lock: true, log: true },
  adminApproveCard:  { method: 'POST', auth: 'admin', fn: adminApproveCard_, lock: true, log: true },
  adminHideReaction: { method: 'POST', auth: 'admin', fn: adminHideReaction_, lock: true, log: true },
  adminAdjustXp:     { method: 'POST', auth: 'admin', fn: adminAdjustXp_, lock: true, log: true },
  adminBadge:        { method: 'POST', auth: 'admin', fn: adminBadge_, lock: true, log: true },
  adminExport:       { method: 'POST', auth: 'admin', fn: adminExport_, log: true }
};

/** 실행마다 시트 읽기 결과를 기억해 같은 탭을 두 번 읽지 않는다. 요청 시작 때 비운다. */
let MEMO = {};

function dispatch_(method, req) {
  MEMO = {};
  const action = String(req.action || (method === 'GET' ? 'ping' : ''));
  const route = Object.prototype.hasOwnProperty.call(ROUTES, action) ? ROUTES[action] : null;
  if (!route || route.method !== method) throw new AppError('BAD_ACTION', '지원하지 않는 요청입니다.');
  if (route.auth === 'admin') requireAdmin_(req);

  const run = function () {
    MEMO = {}; // 잠금을 얻은 뒤 최신 시트를 다시 읽는다.
    const st = route.auth === 'student' ? requireStudent_(req) : null;
    let result;
    try {
      result = route.fn(req, st);
    } catch (err) {
      if (route.log) log_(action, st ? st.id : '', err instanceof AppError ? err.code : 'SERVER');
      throw err;
    }
    if (route.log) log_(action, st ? st.id : (result && result.logId) || '', 'ok');
    if (result && result.logId) delete result.logId;
    return result;
  };
  return route.lock ? withLock_(run) : run();
}

function doGet(e) {
  return handle_(function () { return dispatch_('GET', (e && e.parameter) || {}); });
}

function doPost(e) {
  return handle_(function () { return dispatch_('POST', parseBody_(e)); });
}

/** 편집기에서 한 번 실행: 모든 탭·초기 콘텐츠·사진 폴더·서명 키를 만든다. */
function setup() {
  MEMO = {};
  Object.keys(CONFIG.TABLES).forEach(function (name) { sheetOf_(name); });
  photoFolder_();
  secret_();
  console.log('설정 완료: 탭 ' + Object.keys(CONFIG.TABLES).length + '개, 사진 폴더 준비됨');
}

// ===== 학생: 입장 =====

function listClasses_() {
  return rows_('CLASSES')
    .filter(function (c) { return c.status !== 'deleted'; })
    .map(function (c) { return { id: c.id, name: c.name }; });
}

function login_(req) {
  const cls = classOf_(req.classId);
  const number = int_(req.number, '번호', 1, 99);
  const pin = String(req.pin || '');
  if (!/^\d{4}$/.test(pin)) throw new AppError('INVALID', 'PIN은 숫자 4자리예요.');
  const st = rows_('STUDENTS').filter(function (s) {
    return s.classId === cls.id && Number(s.number) === number && s.status !== 'deleted';
  })[0];
  if (!st) throw new AppError('LOGIN', '반·번호·PIN을 다시 확인해 주세요.');

  const cache = CacheService.getScriptCache();
  const failKey = 'fail:' + st.id;
  const fails = Number(cache.get(failKey) || 0);
  if (fails >= CONFIG.LOGIN_MAX_FAIL) {
    throw new AppError('LOCKED', 'PIN을 여러 번 틀렸어요. 5분 뒤에 다시 하거나 선생님께 말씀드려요.');
  }
  if (!safeEqual_(pinHash_(st.id, pin), st.pinHash)) {
    cache.put(failKey, String(fails + 1), CONFIG.LOGIN_LOCK_SEC);
    Utilities.sleep(CONFIG.FAIL_DELAY_MS);
    throw new AppError('LOGIN', '반·번호·PIN을 다시 확인해 주세요.');
  }
  cache.remove(failKey);
  return { token: makeToken_(st.id), needsNickname: !st.nickname, logId: st.id };
}

function setNickname_(req, st) {
  const nick = cleanText_(req.nickname, '닉네임', 2, CONFIG.LIMITS.nickname, true);
  if (/\s/.test(nick)) throw new AppError('INVALID', '닉네임에는 띄어쓰기를 쓸 수 없어요.');
  checkBanned_(nick, '닉네임');
  const taken = rows_('STUDENTS').some(function (s) {
    return s.classId === st.classId && s.id !== st.id && s.nickname === nick;
  });
  if (taken) throw new AppError('DUP', '우리 반에 같은 닉네임이 있어요. 다른 닉네임을 골라 주세요.');
  update_('STUDENTS', st, { nickname: nick });
  return { nickname: nick };
}

/** 학생 홈에 필요한 내 상태를 한 번에 돌려준다. */
function me_(req, st) {
  const cls = classOf_(st.classId);
  const open = openMissions_(cls);
  const missions = missions_();
  const doneIds = doneMissions_(st.id);
  const total = xpOf_(st.id);
  const work = myWork_(st.id);
  const card = myCard_(st.id);
  const w = {};
  rows_('WRITINGS').forEach(function (r) {
    if (r.studentId === st.id) w[r.type] = r;
  });
  const quizState = w.quiz ? parseJson_(w.quiz.body, []) : [];

  return {
    student: {
      id: st.id, number: Number(st.number), nickname: st.nickname, className: cls.name,
      groupNo: st.groupNo, pairNo: st.pairNo, fairHalf: st.fairHalf
    },
    xp: levelInfo_(total),
    missions: missions.map(function (m) {
      return { id: m.id, session: m.session, title: m.title, xp: m.xp, open: open.indexOf(m.id) >= 0, done: doneIds.indexOf(m.id) >= 0 };
    }),
    badges: rows_('BADGES').filter(function (b) { return b.studentId === st.id && b.state === '확정'; })
      .map(function (b) { return b.badge; }),
    gauge: gauge_(st.classId),
    fairOpen: cls.fairOpen === 'true',
    quiz: {
      questions: quiz_().map(function (q) { return { id: q.id, question: q.question, choices: q.choices }; }),
      solved: quizState
    },
    criteria: criteria_(),
    work: work ? publicWork_(work) : null,
    writings: {
      criteria: w.criteria ? parseJson_(w.criteria.body, []) : null,
      outline: w.outline ? parseJson_(w.outline.body, null) : null,
      draft: w.draft ? { text: w.draft.body, submitted: w.draft.submitted === 'true' } : null,
      final: w.final ? { text: w.final.body, submitted: w.final.submitted === 'true' } : null,
      revlog: w.revlog ? parseJson_(w.revlog.body, []) : []
    },
    card: card ? publicCard_(card, true) : null,
    received: received_(st),
    config: {
      genres: CONFIG.GENRES, ratings: ratingOptions_(), checklist: CONFIG.CHECKLIST,
      draft: CONFIG.DRAFT, criteriaCount: CONFIG.CRITERIA_COUNT, reviseMin: CONFIG.REVISE_MIN,
      fairMin: CONFIG.FAIR_MIN, levels: CONFIG.LEVELS, badges: CONFIG.BADGES, limits: CONFIG.LIMITS
    }
  };
}

// ===== M1 퀴즈 =====

function quizAnswer_(req, st) {
  requireOpen_(st, 'M1');
  const q = quiz_().filter(function (x) { return x.id === String(req.qid || ''); })[0];
  if (!q) throw new AppError('NOT_FOUND', '문항을 찾을 수 없어요.');
  const choice = int_(req.choice, '선택', 1, q.choices.length);
  const row = upsertWriting_(st, 'quiz');
  const solved = parseJson_(row.body, []);
  const correct = choice === q.answer;
  if (correct && solved.indexOf(q.id) < 0) {
    solved.push(q.id);
    update_('WRITINGS', row, { body: JSON.stringify(solved), updatedAt: now_() });
  }
  const total = quiz_().length;
  let reward = null;
  if (solved.length >= total) reward = grantOnce_(st, 'M1');
  return { correct: correct, explanation: q.explanation, solved: solved, total: total, reward: reward };
}

// ===== M2 작품 등록 =====

function checkTitle_(req, st) {
  const key = titleKey_(cleanText_(req.title, '작품명', 1, CONFIG.LIMITS.title));
  return { duplicate: !!dupWork_(st, key) };
}

function saveWork_(req, st) {
  requireOpen_(st, 'M2');
  const title = cleanText_(req.title, '작품명', 1, CONFIG.LIMITS.title);
  const genre = oneOf_(req.genre, CONFIG.GENRES, '갈래');
  const rating = oneOf_(req.rating, Object.keys(CONFIG.RATINGS[genre]), '이용 등급');
  const rule = CONFIG.RATINGS[genre][rating];
  if (rule === 'no') throw new AppError('RATING', '이 등급의 작품은 등록할 수 없어요. 우리 나이에 맞는 작품을 골라 주세요.');
  const source = cleanText_(req.source, '감상 경로', 2, CONFIG.LIMITS.source);
  const target = cleanText_(req.target, '추천 대상', 2, CONFIG.LIMITS.target);
  const oneLine = cleanText_(req.oneLine, '한 줄 소개', 5, CONFIG.LIMITS.oneLine);
  const key = titleKey_(title);
  if (dupWork_(st, key)) {
    throw new AppError('DUP', '이미 우리 반 친구가 발굴한 작품이에요. 다른 숨은 명작을 찾아보세요!');
  }
  const data = {
    updatedAt: now_(), title: title, titleKey: key, genre: genre, rating: rating, source: source,
    target: target, oneLine: oneLine, approval: rule === 'ok' ? 'approved' : 'pending', teacherNote: ''
  };
  let work = myWork_(st.id);
  if (work) {
    update_('WORKS', work, data);
  } else {
    work = Object.assign({ id: Utilities.getUuid(), createdAt: now_(), studentId: st.id, classId: st.classId }, data);
    insert_('WORKS', work);
  }
  return { work: publicWork_(work), reward: grantOnce_(st, 'M2') };
}

// ===== M3 비평 기준 카드 =====

function saveCriteria_(req, st) {
  requireOpen_(st, 'M3');
  const work = myWork_(st.id);
  if (!work) throw new AppError('ORDER', '먼저 M2에서 발굴 카드를 등록해 주세요.');
  const items = req.items;
  if (!Array.isArray(items) || items.length !== CONFIG.CRITERIA_COUNT) {
    throw new AppError('INVALID', '기준 카드를 ' + CONFIG.CRITERIA_COUNT + '개 골라 주세요.');
  }
  const allowed = {};
  criteria_().forEach(function (c) {
    if (c.genre === '공통' || c.genre === work.genre) allowed[c.id] = c;
  });
  const seen = {};
  const clean = items.map(function (it, i) {
    if (!it || typeof it !== 'object') throw new AppError('INVALID', '기준 카드 형식이 올바르지 않아요.');
    const c = allowed[String(it.criterionId || '')];
    if (!c) throw new AppError('INVALID', (i + 1) + '번째 기준 카드를 다시 골라 주세요.');
    if (seen[c.id]) throw new AppError('INVALID', '서로 다른 기준 카드를 골라 주세요.');
    seen[c.id] = true;
    return {
      criterionId: c.id, name: c.name,
      judgement: cleanText_(it.judgement, (i + 1) + '번 평가 한 줄', 5, CONFIG.LIMITS.judgement),
      evidence: cleanText_(it.evidence, (i + 1) + '번 근거 장면', 10, CONFIG.LIMITS.evidence)
    };
  });
  const row = upsertWriting_(st, 'criteria');
  update_('WRITINGS', row, { body: JSON.stringify(clean), updatedAt: now_(), submitted: 'true' });
  const strong = clean.every(function (c) { return c.evidence.length >= CONFIG.EVIDENCE_BADGE_LEN; });
  if (strong) addBadge_(st, '근거 장인', '후보');
  return { items: clean, reward: grantOnce_(st, 'M3') };
}

// ===== M4 개요 + 짝 점검 =====

function saveOutline_(req, st) {
  requireOpen_(st, 'M4');
  const lim = CONFIG.LIMITS.outline;
  const bodies = req.bodies;
  if (!Array.isArray(bodies) || bodies.length !== CONFIG.CRITERIA_COUNT) {
    throw new AppError('INVALID', '본론을 기준마다 하나씩, ' + CONFIG.CRITERIA_COUNT + '개 써 주세요.');
  }
  const outline = {
    intro: cleanText_(req.intro, '도입(작품 소개)', 10, lim),
    bodies: bodies.map(function (b, i) { return cleanText_(b, '본론 ' + (i + 1), 10, lim); }),
    conclusion: cleanText_(req.conclusion, '결론(추천 대상과 권유)', 10, lim)
  };
  const row = upsertWriting_(st, 'outline');
  update_('WRITINGS', row, { body: JSON.stringify(outline), updatedAt: now_(), submitted: 'true' });
  return { outline: outline, reward: tryM4_(st), pairStatus: pairStatus_(st) };
}

function savePairCheck_(req, st) {
  requireOpen_(st, 'M4');
  const partner = partnerOf_(st);
  if (!partner || String(req.toId || '') !== partner.id) throw new AppError('FORBIDDEN', '내 짝의 개요만 점검할 수 있어요.');
  if (!writingOf_(partner.id, 'outline')) throw new AppError('ORDER', '짝이 아직 개요를 저장하지 않았어요.');
  const checks = req.checks;
  if (!Array.isArray(checks) || checks.length !== CONFIG.CHECKLIST.length) {
    throw new AppError('INVALID', '점검표를 모두 체크해 주세요.');
  }
  const body = {
    checks: checks.map(function (c) { return c === true; }),
    comment: cleanText_(req.comment, '짝에게 한마디', 5, CONFIG.LIMITS.feedback)
  };
  checkBanned_(body.comment, '한마디');
  upsertPeer_(st, partner.id, 'pairCheck', body);
  return { reward: tryM4_(st), pairStatus: pairStatus_(st) };
}

/** M4 XP: 개요 완성 + (짝이 있으면) 짝 점검 완료 */
function tryM4_(st) {
  if (!writingOf_(st.id, 'outline')) return null;
  const s = pairStatus_(st);
  if (s.hasPartner && !s.iChecked) return null;
  return grantOnce_(st, 'M4');
}

function pairStatus_(st) {
  const partner = partnerOf_(st);
  if (!partner) return { hasPartner: false, iChecked: false };
  const iChecked = rows_('PEER').some(function (p) {
    return p.type === 'pairCheck' && p.fromId === st.id && p.toId === partner.id;
  });
  return { hasPartner: true, iChecked: iChecked, partnerNickname: partner.nickname || (partner.number + '번') };
}

/** 짝 개요(M4) 또는 모둠원 초고(M6)를 보여 준다. */
function peerView_(req, st) {
  const type = String(req.type || '');
  if (type === 'pair') {
    const partner = partnerOf_(st);
    if (!partner) return { partner: null };
    const o = writingOf_(partner.id, 'outline');
    const mine = peerRow_(st.id, partner.id, 'pairCheck');
    return {
      partner: {
        id: partner.id, nickname: partner.nickname || (partner.number + '번'),
        outline: o ? parseJson_(o.body, null) : null,
        myCheck: mine ? parseJson_(mine.body, null) : null
      }
    };
  }
  if (type === 'group') {
    return {
      members: groupOf_(st).map(function (m) {
        const d = writingOf_(m.id, 'draft');
        const mine = peerRow_(st.id, m.id, 'feedback');
        return {
          id: m.id, nickname: m.nickname || (m.number + '번'),
          draft: d ? d.body : null,
          myFeedback: mine ? parseJson_(mine.body, null) : null
        };
      })
    };
  }
  throw new AppError('INVALID', '보기 종류가 올바르지 않아요.');
}

// ===== M5 초고 =====

function saveDraft_(req, st) {
  requireOpen_(st, 'M5');
  const text = longText_(req.text, '초고');
  const submit = req.submit === true;
  const count = charCount_(text);
  if (submit && count < CONFIG.DRAFT.min) {
    throw new AppError('SHORT', '초고는 ' + CONFIG.DRAFT.min + '자 이상이어야 제출할 수 있어요. (지금 ' + count + '자)');
  }
  const row = upsertWriting_(st, 'draft');
  const already = row.submitted === 'true';
  update_('WRITINGS', row, { body: text, charCount: count, updatedAt: now_(), submitted: (submit || already) ? 'true' : '' });
  return { charCount: count, savedAt: now_(), reward: submit ? grantOnce_(st, 'M5') : null };
}

// ===== M6 동료 피드백 =====

function saveFeedback_(req, st) {
  requireOpen_(st, 'M6');
  const toId = String(req.toId || '');
  const target = groupOf_(st).filter(function (m) { return m.id === toId; })[0];
  if (!target) throw new AppError('FORBIDDEN', '같은 모둠 친구에게만 피드백을 남길 수 있어요.');
  if (!writingOf_(target.id, 'draft')) throw new AppError('ORDER', '친구가 아직 초고를 저장하지 않았어요.');
  const lim = CONFIG.LIMITS.feedback;
  const body = {
    star1: cleanText_(req.star1, '별 1(잘한 점)', 10, lim),
    star2: cleanText_(req.star2, '별 2(잘한 점)', 10, lim),
    wish: cleanText_(req.wish, '소원(고칠 점)', 10, lim),
    wish2: req.wish2 ? cleanText_(req.wish2, '소원 2', 10, lim) : ''
  };
  [body.star1, body.star2, body.wish, body.wish2].forEach(function (s) { if (s) checkBanned_(s, '피드백'); });
  upsertPeer_(st, target.id, 'feedback', body);
  let wishes = 0;
  rows_('PEER').forEach(function (p) {
    if (p.type === 'feedback' && p.fromId === st.id) {
      const b = parseJson_(p.body, {});
      if (b.wish) wishes++;
      if (b.wish2) wishes++;
    }
  });
  if (wishes >= 2) addBadge_(st, '피드백 천사', '후보');
  return { reward: grantOnce_(st, 'M6') };
}

// ===== M7 고쳐쓰기 =====

function saveFinal_(req, st) {
  requireOpen_(st, 'M7');
  const text = longText_(req.text, '최종본');
  const list = req.revisions;
  if (!Array.isArray(list) || list.length > 20) throw new AppError('INVALID', '고쳐쓰기 기록 형식이 올바르지 않아요.');
  const lim = CONFIG.LIMITS.revise;
  const revs = list.map(function (r, i) {
    if (!r || typeof r !== 'object') throw new AppError('INVALID', '고쳐쓰기 기록 형식이 올바르지 않아요.');
    const n = (i + 1) + '번 기록의 ';
    const v = {
      before: cleanText_(r.before, n + '고치기 전', 1, lim),
      after: cleanText_(r.after, n + '고친 후', 1, lim),
      reason: cleanText_(r.reason, n + '이유', 2, lim)
    };
    if (v.before === v.after) throw new AppError('INVALID', n + "'고치기 전'과 '고친 후'가 같아요.");
    return v;
  });
  const submit = req.submit === true;
  const count = charCount_(text);
  if (submit) {
    if (count < CONFIG.DRAFT.min) throw new AppError('SHORT', '최종본은 ' + CONFIG.DRAFT.min + '자 이상이어야 해요. (지금 ' + count + '자)');
    if (revs.length < CONFIG.REVISE_MIN) throw new AppError('SHORT', '고쳐쓰기 기록을 ' + CONFIG.REVISE_MIN + '곳 이상 남겨 주세요.');
  }
  const row = upsertWriting_(st, 'final');
  const already = row.submitted === 'true';
  update_('WRITINGS', row, { body: text, charCount: count, updatedAt: now_(), submitted: (submit || already) ? 'true' : '' });
  const log = upsertWriting_(st, 'revlog');
  update_('WRITINGS', log, { body: JSON.stringify(revs), charCount: revs.length, updatedAt: now_() });
  let reward = null;
  if (submit) {
    reward = grantOnce_(st, 'M7');
    if (revs.length >= CONFIG.REVISE_BADGE && addBadge_(st, '변신 마스터', '확정')) {
      reward = reward || {};
      reward.badge = '변신 마스터';
    }
  }
  return { charCount: count, savedAt: now_(), reward: reward };
}

// ===== M8 홍보 카드 =====

function saveCard_(req, st) {
  requireOpen_(st, 'M8');
  if (!myWork_(st.id)) throw new AppError('ORDER', '먼저 M2에서 발굴 카드를 등록해 주세요.');
  const L = CONFIG.LIMITS;
  const data = {
    updatedAt: now_(),
    copy: cleanText_(req.copy, '한 줄 카피', 5, L.copy),
    target: cleanText_(req.target, '추천 대상', 2, L.cardTarget),
    criterion: cleanText_(req.criterion, '평가 기준', 2, L.cardCriterion),
    evidence: cleanText_(req.evidence, '근거 한 줄', 10, L.cardEvidence),
    approval: 'pending', // 고치면 다시 교사 확인을 받는다(스포일러 방지)
    spoilerOk: ''
  };
  [data.copy, data.target, data.evidence].forEach(function (s) { checkBanned_(s, '홍보 카드'); });
  let card = myCard_(st.id);
  if (!card) {
    card = Object.assign({ id: Utilities.getUuid(), createdAt: now_(), studentId: st.id, classId: st.classId, imageId: '' }, data);
    insert_('CARDS', card);
    card = myCard_(st.id); // 시트 행 번호(_row)를 가진 객체로 다시 읽는다.
  } else {
    update_('CARDS', card, data);
  }
  if (req.removeImage === true && card.imageId) {
    trashFile_(card.imageId);
    update_('CARDS', card, { imageId: '' });
  }
  if (typeof req.image === 'string' && req.image) {
    const fileId = savePhoto_(req.image, card, classOf_(st.classId).name);
    if (card.imageId) trashFile_(card.imageId);
    update_('CARDS', card, { imageId: fileId });
  }
  return { card: publicCard_(card, true), reward: grantOnce_(st, 'M8') };
}

// ===== M9 박람회 =====

function fairList_(req, st) {
  const cls = classOf_(st.classId);
  if (cls.fairOpen !== 'true') return { open: false, cards: [], reacted: 0 };
  const students = studentMap_();
  const works = {};
  rows_('WORKS').forEach(function (w) { works[w.studentId] = w; });
  const reactions = rows_('REACTIONS').filter(function (r) { return r.classId === st.classId; });
  const cards = rows_('CARDS')
    .filter(function (c) { return c.classId === st.classId && c.approval === 'approved'; })
    .map(function (c) {
      const mine = c.studentId === st.id;
      const owner = students[c.studentId] || {};
      const work = works[c.studentId] || {};
      const mineR = reactions.filter(function (r) { return r.cardId === c.id && r.fromId === st.id; });
      const out = publicCard_(c, mine);
      out.nickname = owner.nickname || '';
      out.fairHalf = owner.fairHalf || '';
      out.title = work.title || '';
      out.genre = work.genre || '';
      out.mine = mine;
      out.liked = mineR.some(function (r) { return r.kind === 'like'; });
      out.comments = reactions
        .filter(function (r) { return r.cardId === c.id && r.kind === 'comment' && r.hidden !== 'true'; })
        .map(function (r) { return { nickname: (students[r.fromId] || {}).nickname || '', text: r.text, mine: r.fromId === st.id }; });
      if (mine) out.likeCount = reactions.filter(function (r) { return r.cardId === c.id && r.kind === 'like'; }).length;
      return out;
    });
  return { open: true, cards: cards, reacted: reactedCount_(st), fairMin: CONFIG.FAIR_MIN };
}

function fairRead_(req, st) {
  const card = fairCard_(st, req.cardId);
  const f = writingOf_(card.studentId, 'final');
  const d = writingOf_(card.studentId, 'draft');
  const w = f && f.body ? f : d;
  return { text: w ? w.body : '', isFinal: !!(f && f.body) };
}

function react_(req, st) {
  requireOpen_(st, 'M9');
  const card = fairCard_(st, req.cardId);
  if (card.studentId === st.id) throw new AppError('FORBIDDEN', '내 카드에는 반응을 남길 수 없어요.');
  const kind = oneOf_(req.kind, ['like', 'comment'], '반응 종류');
  const mine = rows_('REACTIONS').filter(function (r) { return r.cardId === card.id && r.fromId === st.id; });
  if (kind === 'like') {
    if (!mine.some(function (r) { return r.kind === 'like'; })) {
      insert_('REACTIONS', { id: Utilities.getUuid(), createdAt: now_(), fromId: st.id, cardId: card.id, classId: st.classId, kind: 'like', text: '', hidden: '' });
    }
  } else {
    const text = cleanText_(req.text, '댓글', 2, CONFIG.LIMITS.comment);
    checkBanned_(text, '댓글');
    if (mine.filter(function (r) { return r.kind === 'comment'; }).length >= CONFIG.COMMENTS_PER_CARD) {
      throw new AppError('LIMIT', '한 카드에 댓글은 ' + CONFIG.COMMENTS_PER_CARD + '개까지 남길 수 있어요.');
    }
    insert_('REACTIONS', { id: Utilities.getUuid(), createdAt: now_(), fromId: st.id, cardId: card.id, classId: st.classId, kind: 'comment', text: text, hidden: '' });
  }
  const count = reactedCount_(st);
  return { reacted: count, reward: count >= CONFIG.FAIR_MIN ? grantOnce_(st, 'M9') : null };
}

function fairCard_(st, cardId) {
  const cls = classOf_(st.classId);
  if (cls.fairOpen !== 'true') throw new AppError('CLOSED', '박람회가 아직 열리지 않았어요.');
  const card = rows_('CARDS').filter(function (c) { return c.id === String(cardId || ''); })[0];
  if (!card || card.classId !== st.classId || card.approval !== 'approved') throw new AppError('NOT_FOUND', '카드를 찾을 수 없어요.');
  return card;
}

/** 친구 카드(내 것 제외) 가운데 반응을 남긴 서로 다른 카드 수 */
function reactedCount_(st) {
  const ids = {};
  const own = {};
  rows_('CARDS').forEach(function (c) { if (c.studentId === st.id) own[c.id] = true; });
  rows_('REACTIONS').forEach(function (r) {
    if (r.fromId === st.id && !own[r.cardId]) ids[r.cardId] = true;
  });
  return Object.keys(ids).length;
}

// ===== 교사 =====

function adminOverview_(req) {
  const classes = rows_('CLASSES').filter(function (c) { return c.status !== 'deleted'; });
  const out = {
    classes: classes.map(function (c) { return { id: c.id, name: c.name }; }),
    missions: missions_(), badgesAll: CONFIG.BADGES, checklist: CONFIG.CHECKLIST
  };
  if (!req.classId) return out;
  const cls = classOf_(req.classId);
  const xpRows = rows_('XP').filter(function (x) { return x.classId === cls.id; });
  const badges = rows_('BADGES').filter(function (b) { return b.classId === cls.id; });
  const works = {};
  rows_('WORKS').forEach(function (w) { works[w.studentId] = w; });
  const students = rows_('STUDENTS')
    .filter(function (s) { return s.classId === cls.id && s.status !== 'deleted'; })
    .sort(function (a, b) { return Number(a.number) - Number(b.number); });
  const sMap = studentMap_();
  const label = function (id) { const s = sMap[id]; return s ? s.number + '번 ' + (s.nickname || '') : '?'; };

  out.cls = {
    id: cls.id, name: cls.name, goalXp: Number(cls.goalXp), fairOpen: cls.fairOpen === 'true',
    openMissions: openMissions_(cls)
  };
  out.gauge = gauge_(cls.id);
  out.students = students.map(function (s) {
    const mine = xpRows.filter(function (x) { return x.studentId === s.id; });
    const total = mine.reduce(function (a, x) { return a + Number(x.xp || 0); }, 0);
    return {
      id: s.id, number: Number(s.number), nickname: s.nickname, groupNo: s.groupNo, pairNo: s.pairNo, fairHalf: s.fairHalf,
      xp: total, level: levelInfo_(total).level,
      done: mine.filter(function (x) { return x.source === 'auto'; }).map(function (x) { return x.missionId; }),
      badges: badges.filter(function (b) { return b.studentId === s.id; }).map(function (b) { return { badge: b.badge, state: b.state }; }),
      work: works[s.id] ? works[s.id].title : ''
    };
  });
  out.pendingWorks = rows_('WORKS')
    .filter(function (w) { return w.classId === cls.id && w.approval === 'pending'; })
    .map(function (w) { return Object.assign(publicWork_(w), { id: w.id, who: label(w.studentId) }); });
  out.cards = rows_('CARDS')
    .filter(function (c) { return c.classId === cls.id; })
    .map(function (c) {
      const o = publicCard_(c, true);
      o.who = label(c.studentId);
      o.title = works[c.studentId] ? works[c.studentId].title : '';
      return o;
    });
  out.comments = rows_('REACTIONS')
    .filter(function (r) { return r.classId === cls.id && r.kind === 'comment'; })
    .slice(-80).reverse()
    .map(function (r) { return { id: r.id, who: label(r.fromId), text: r.text, hidden: r.hidden === 'true' }; });
  return out;
}

function adminCreateClass_(req) {
  const name = cleanText_(req.name, '반 이름', 1, CONFIG.LIMITS.className);
  const count = int_(req.count, '학생 수', 1, 40);
  if (rows_('CLASSES').some(function (c) { return c.name === name && c.status !== 'deleted'; })) {
    throw new AppError('DUP', '같은 이름의 반이 이미 있어요.');
  }
  const totalXp = missions_().reduce(function (a, m) { return a + m.xp; }, 0);
  const cls = {
    id: Utilities.getUuid(), createdAt: now_(), name: name,
    goalXp: Math.round(count * totalXp * CONFIG.GOAL_RATE), openMissions: '[]', fairOpen: 'false', status: 'active'
  };
  insert_('CLASSES', cls);
  const pins = [];
  const rows = [];
  for (let n = 1; n <= count; n++) {
    const s = newStudent_(cls.id, n);
    rows.push(s.row);
    pins.push({ number: n, pin: s.pin });
  }
  insertMany_('STUDENTS', rows);
  return { classId: cls.id, name: name, goalXp: cls.goalXp, pins: pins, logId: cls.id };
}

function adminAddStudent_(req) {
  const cls = classOf_(req.classId);
  const number = int_(req.number, '번호', 1, 99);
  if (rows_('STUDENTS').some(function (s) { return s.classId === cls.id && Number(s.number) === number && s.status !== 'deleted'; })) {
    throw new AppError('DUP', '이미 있는 번호예요.');
  }
  const s = newStudent_(cls.id, number);
  insert_('STUDENTS', s.row);
  return { number: number, pin: s.pin, logId: s.row.id };
}

function adminResetPin_(req) {
  const st = studentById_(req.studentId);
  const pin = randomPin_();
  update_('STUDENTS', st, { pinHash: pinHash_(st.id, pin) });
  CacheService.getScriptCache().remove('fail:' + st.id);
  return { number: Number(st.number), pin: pin, logId: st.id };
}

function adminUpdateStudent_(req) {
  const st = studentById_(req.studentId);
  const ch = {};
  if (req.groupNo !== undefined) ch.groupNo = req.groupNo === '' ? '' : String(int_(req.groupNo, '모둠', 1, 20));
  if (req.pairNo !== undefined) ch.pairNo = req.pairNo === '' ? '' : String(int_(req.pairNo, '짝 번호', 1, 99));
  if (req.fairHalf !== undefined) ch.fairHalf = req.fairHalf === '' ? '' : oneOf_(req.fairHalf, ['전반', '후반'], '박람회 조');
  if (req.resetNickname === true) ch.nickname = '';
  if (req.remove === true) ch.status = 'deleted';
  update_('STUDENTS', st, ch);
  return { id: st.id, logId: st.id };
}

function adminSetClass_(req) {
  const cls = classOf_(req.classId);
  const ch = {};
  if (req.openMissions !== undefined) {
    if (!Array.isArray(req.openMissions)) throw new AppError('INVALID', '미션 목록 형식이 올바르지 않아요.');
    const ids = missions_().map(function (m) { return m.id; });
    ch.openMissions = JSON.stringify(ids.filter(function (id) { return req.openMissions.indexOf(id) >= 0; }));
  }
  if (req.fairOpen !== undefined) ch.fairOpen = req.fairOpen === true ? 'true' : 'false';
  if (req.goalXp !== undefined) ch.goalXp = int_(req.goalXp, '목표 XP', 1, 100000);
  update_('CLASSES', cls, ch);
  clearGauge_(cls.id);
  return { id: cls.id, logId: cls.id };
}

function adminApproveWork_(req) {
  const w = rows_('WORKS').filter(function (x) { return x.id === String(req.workId || ''); })[0];
  if (!w) throw new AppError('NOT_FOUND', '작품을 찾을 수 없어요.');
  const approval = oneOf_(req.approval, ['approved', 'rejected'], '승인 값');
  const note = req.note ? cleanText_(req.note, '메모', 1, CONFIG.LIMITS.teacherNote) : '';
  update_('WORKS', w, { approval: approval, teacherNote: note, updatedAt: now_() });
  return { id: w.id, approval: approval, logId: w.id };
}

function adminApproveCard_(req) {
  const c = rows_('CARDS').filter(function (x) { return x.id === String(req.cardId || ''); })[0];
  if (!c) throw new AppError('NOT_FOUND', '카드를 찾을 수 없어요.');
  const approval = oneOf_(req.approval, ['approved', 'rejected', 'pending'], '승인 값');
  const spoilerOk = req.spoilerOk === true;
  update_('CARDS', c, { approval: approval, spoilerOk: spoilerOk ? 'true' : '' });
  if (approval === 'approved' && spoilerOk) addBadge_(studentById_(c.studentId), '스포 방어막', '확정');
  return { id: c.id, approval: approval, logId: c.id };
}

function adminHideReaction_(req) {
  const r = rows_('REACTIONS').filter(function (x) { return x.id === String(req.reactionId || ''); })[0];
  if (!r) throw new AppError('NOT_FOUND', '댓글을 찾을 수 없어요.');
  update_('REACTIONS', r, { hidden: req.hidden === false ? '' : 'true' });
  return { id: r.id, logId: r.id };
}

function adminAdjustXp_(req) {
  const st = studentById_(req.studentId);
  const xp = int_(req.xp, 'XP', -240, 240);
  if (xp === 0) throw new AppError('INVALID', '0이 아닌 XP를 입력해 주세요.');
  let missionId = '';
  if (req.missionId) {
    missionId = oneOf_(req.missionId, missions_().map(function (m) { return m.id; }), '미션');
  }
  const reason = req.reason ? cleanText_(req.reason, '사유', 1, CONFIG.LIMITS.reason) : '교사 조정';
  insert_('XP', { id: Utilities.getUuid(), createdAt: now_(), studentId: st.id, classId: st.classId, missionId: missionId, xp: xp, source: 'teacher', reason: reason });
  clearGauge_(st.classId);
  return { total: xpOf_(st.id), logId: st.id };
}

function adminBadge_(req) {
  const st = studentById_(req.studentId);
  const badge = oneOf_(req.badge, CONFIG.BADGES, '배지');
  const state = oneOf_(req.state, ['확정', '삭제'], '배지 상태');
  const row = rows_('BADGES').filter(function (b) { return b.studentId === st.id && b.badge === badge; })[0];
  if (state === '삭제') {
    if (row) update_('BADGES', row, { state: '삭제' });
  } else if (row) {
    update_('BADGES', row, { state: '확정' });
  } else {
    insert_('BADGES', { id: Utilities.getUuid(), createdAt: now_(), studentId: st.id, classId: st.classId, badge: badge, state: '확정' });
  }
  return { id: st.id, logId: st.id };
}

/** 채점·기록용 내려받기 자료(반 전체). 학생은 반-번호로만 표시한다. */
function adminExport_(req) {
  const cls = classOf_(req.classId);
  const students = rows_('STUDENTS')
    .filter(function (s) { return s.classId === cls.id && s.status !== 'deleted'; })
    .sort(function (a, b) { return Number(a.number) - Number(b.number); });
  const sMap = studentMap_();
  const rows = students.map(function (s) {
    const work = myWork_(s.id);
    const get = function (t) { const w = writingOf_(s.id, t); return w ? w.body : ''; };
    const crit = parseJson_(get('criteria'), []);
    const outline = parseJson_(get('outline'), null);
    const revs = parseJson_(get('revlog'), []);
    const fb = rows_('PEER').filter(function (p) { return p.toId === s.id && p.type === 'feedback'; })
      .map(function (p) {
        const b = parseJson_(p.body, {});
        const from = sMap[p.fromId];
        return (from ? from.number + '번' : '?') + ' ★' + b.star1 + ' ★' + b.star2 + ' ♡' + b.wish + (b.wish2 ? ' ♡' + b.wish2 : '');
      });
    const badges = rows_('BADGES').filter(function (b) { return b.studentId === s.id && b.state === '확정'; }).map(function (b) { return b.badge; });
    return {
      id: s.id,
      반번호: cls.name + '-' + s.number,
      닉네임: s.nickname,
      작품: work ? work.title + ' (' + work.genre + ', ' + work.rating + ')' : '',
      평가기준: crit.map(function (c) { return '[' + c.name + '] ' + c.judgement + ' / 근거: ' + c.evidence; }).join('\n'),
      개요: outline ? '도입: ' + outline.intro + '\n' + outline.bodies.map(function (b, i) { return '본론' + (i + 1) + ': ' + b; }).join('\n') + '\n결론: ' + outline.conclusion : '',
      초고: get('draft'),
      최종본: get('final'),
      최종본글자수: charCount_(get('final')),
      고쳐쓰기기록: revs.map(function (r, i) { return (i + 1) + ') ' + r.before + ' → ' + r.after + ' (이유: ' + r.reason + ')'; }).join('\n'),
      고쳐쓰기곳수: revs.length,
      받은피드백: fb.join('\n'),
      XP: xpOf_(s.id),
      배지: badges.join(', ')
    };
  });
  return { className: cls.name, rows: rows, logId: cls.id };
}

// ===== 계산·조회 도우미 =====

function missions_() {
  return rows_('MISSIONS').map(function (m) {
    return { id: m.id, session: Number(m.session), title: m.title, xp: Number(m.xp) || 0 };
  });
}

function quiz_() {
  return rows_('QUIZ').filter(function (q) { return q.id && q.question; }).map(function (q) {
    return {
      id: q.id, question: q.question,
      choices: String(q.choices).split('|').map(function (s) { return s.trim(); }).filter(String),
      answer: Number(q.answer), explanation: q.explanation
    };
  });
}

function criteria_() {
  return rows_('CRITERIA').filter(function (c) { return c.id && c.name; })
    .map(function (c) { return { id: c.id, genre: c.genre, name: c.name, hint: c.hint }; });
}

function ratingOptions_() {
  const out = {};
  Object.keys(CONFIG.RATINGS).forEach(function (g) {
    out[g] = Object.keys(CONFIG.RATINGS[g]).map(function (r) { return { label: r, rule: CONFIG.RATINGS[g][r] }; });
  });
  return out;
}

function openMissions_(cls) {
  return parseJson_(cls.openMissions, []);
}

function requireOpen_(st, missionId) {
  const cls = classOf_(st.classId);
  if (openMissions_(cls).indexOf(missionId) < 0) {
    throw new AppError('CLOSED', '아직 열리지 않은 미션이에요. 선생님 신호를 기다려 주세요.');
  }
}

function doneMissions_(studentId) {
  return rows_('XP').filter(function (x) { return x.studentId === studentId && x.source === 'auto'; })
    .map(function (x) { return x.missionId; });
}

function xpOf_(studentId) {
  return rows_('XP').filter(function (x) { return x.studentId === studentId; })
    .reduce(function (a, x) { return a + Number(x.xp || 0); }, 0);
}

function levelInfo_(total) {
  const t = Math.max(0, total);
  let cur = CONFIG.LEVELS[0];
  CONFIG.LEVELS.forEach(function (l) { if (t >= l.min) cur = l; });
  const next = CONFIG.LEVELS.filter(function (l) { return l.min > t; })[0] || null;
  return { total: total, level: cur.level, title: cur.title, levelMin: cur.min, nextMin: next ? next.min : null, nextTitle: next ? next.title : null };
}

/** 미션 XP를 한 번만 지급한다. 이미 받았으면 null. 레벨업 여부를 함께 돌려준다. */
function grantOnce_(st, missionId) {
  if (doneMissions_(st.id).indexOf(missionId) >= 0) return null;
  const m = missions_().filter(function (x) { return x.id === missionId; })[0];
  if (!m) return null;
  const before = levelInfo_(xpOf_(st.id));
  insert_('XP', { id: Utilities.getUuid(), createdAt: now_(), studentId: st.id, classId: st.classId, missionId: missionId, xp: m.xp, source: 'auto', reason: m.title });
  clearGauge_(st.classId);
  const after = levelInfo_(xpOf_(st.id));
  return { missionId: missionId, xp: m.xp, total: after.total, levelUp: after.level > before.level ? after : null };
}

/** 배지를 추가한다. 이미 확정이면 그대로 두고, 새로 생기거나 바뀌면 true. */
function addBadge_(st, badge, state) {
  const row = rows_('BADGES').filter(function (b) { return b.studentId === st.id && b.badge === badge; })[0];
  if (!row) {
    insert_('BADGES', { id: Utilities.getUuid(), createdAt: now_(), studentId: st.id, classId: st.classId, badge: badge, state: state });
    return true;
  }
  if (row.state === '확정' || row.state === '삭제' || row.state === state) return false;
  update_('BADGES', row, { state: state });
  return true;
}

/** 학급 공동 XP 게이지(개인 XP는 담지 않는다). 짧게 캐시한다. */
function gauge_(classId) {
  const cache = CacheService.getScriptCache();
  const key = 'gauge:' + classId;
  const hit = cache.get(key);
  if (hit) return JSON.parse(hit);
  const cls = classOf_(classId);
  const xp = rows_('XP').filter(function (x) { return x.classId === classId; });
  const total = xp.reduce(function (a, x) { return a + Number(x.xp || 0); }, 0);
  const students = rows_('STUDENTS').filter(function (s) { return s.classId === classId && s.status !== 'deleted'; }).length;
  const byMission = {};
  xp.forEach(function (x) { if (x.source === 'auto') byMission[x.missionId] = (byMission[x.missionId] || 0) + 1; });
  const g = {
    className: cls.name, total: Math.max(0, total), goal: Number(cls.goalXp) || 1, students: students,
    missions: missions_().map(function (m) { return { id: m.id, title: m.title, done: byMission[m.id] || 0 }; }),
    openMissions: openMissions_(cls), fairOpen: cls.fairOpen === 'true', at: now_()
  };
  cache.put(key, JSON.stringify(g), CONFIG.CACHE_SEC);
  return g;
}

function clearGauge_(classId) {
  CacheService.getScriptCache().remove('gauge:' + classId);
}

function received_(st) {
  const sMap = studentMap_();
  const name = function (id) { const s = sMap[id]; return s ? (s.nickname || s.number + '번') : '?'; };
  const out = { pairChecks: [], feedback: [] };
  rows_('PEER').forEach(function (p) {
    if (p.toId !== st.id) return;
    const b = parseJson_(p.body, {});
    if (p.type === 'pairCheck') out.pairChecks.push({ from: name(p.fromId), checks: b.checks, comment: b.comment });
    if (p.type === 'feedback') out.feedback.push({ from: name(p.fromId), star1: b.star1, star2: b.star2, wish: b.wish, wish2: b.wish2 });
  });
  return out;
}

function partnerOf_(st) {
  if (!st.pairNo) return null;
  return rows_('STUDENTS').filter(function (s) {
    return s.classId === st.classId && s.status !== 'deleted' && String(s.number) === String(st.pairNo) && s.id !== st.id;
  })[0] || null;
}

function groupOf_(st) {
  if (!st.groupNo) return [];
  return rows_('STUDENTS').filter(function (s) {
    return s.classId === st.classId && s.status !== 'deleted' && String(s.groupNo) === String(st.groupNo) && s.id !== st.id;
  }).sort(function (a, b) { return Number(a.number) - Number(b.number); });
}

function myWork_(studentId) {
  return rows_('WORKS').filter(function (w) { return w.studentId === studentId; })[0] || null;
}

function myCard_(studentId) {
  return rows_('CARDS').filter(function (c) { return c.studentId === studentId; })[0] || null;
}

function writingOf_(studentId, type) {
  return rows_('WRITINGS').filter(function (w) { return w.studentId === studentId && w.type === type; })[0] || null;
}

function upsertWriting_(st, type) {
  let row = writingOf_(st.id, type);
  if (!row) {
    row = { id: Utilities.getUuid(), createdAt: now_(), updatedAt: now_(), studentId: st.id, classId: st.classId, type: type, body: type === 'quiz' || type === 'revlog' ? '[]' : '', charCount: 0, submitted: '' };
    insert_('WRITINGS', row);
    row = writingOf_(st.id, type);
  }
  return row;
}

function peerRow_(fromId, toId, type) {
  return rows_('PEER').filter(function (p) { return p.fromId === fromId && p.toId === toId && p.type === type; })[0] || null;
}

function upsertPeer_(st, toId, type, body) {
  const row = peerRow_(st.id, toId, type);
  if (row) {
    update_('PEER', row, { body: JSON.stringify(body), updatedAt: now_() });
  } else {
    insert_('PEER', { id: Utilities.getUuid(), createdAt: now_(), updatedAt: now_(), fromId: st.id, toId: toId, classId: st.classId, type: type, body: JSON.stringify(body) });
  }
}

function dupWork_(st, key) {
  return rows_('WORKS').filter(function (w) {
    return w.classId === st.classId && w.studentId !== st.id && w.titleKey === key && w.approval !== 'rejected';
  })[0] || null;
}

/** 작품명 비교용 키: 소문자, 공백·문장부호 제거 */
function titleKey_(title) {
  // 편집기가 잘못 읽지 않도록 백틱(\u0060)과 / 는 이스케이프해 둔다.
  return String(title).toLowerCase().replace(/[\s~\u0060!@#$%^&*()\-_=+\[\]{}\\|;:'",.<>\/?·…「」『』《》〈〉：]/g, '');
}

function publicWork_(w) {
  return {
    title: w.title, genre: w.genre, rating: w.rating, source: w.source, target: w.target,
    oneLine: w.oneLine, approval: w.approval, teacherNote: w.teacherNote
  };
}

function publicCard_(c, withState) {
  const o = {
    id: c.id, copy: c.copy, target: c.target, criterion: c.criterion, evidence: c.evidence,
    imageUrl: c.imageId ? CONFIG.IMAGE_URL.replace('{id}', encodeURIComponent(c.imageId)) : ''
  };
  if (withState) {
    o.approval = c.approval;
    o.spoilerOk = c.spoilerOk === 'true';
  }
  return o;
}

function studentMap_() {
  const m = {};
  rows_('STUDENTS').forEach(function (s) { m[s.id] = s; });
  return m;
}

function classOf_(id) {
  const c = rows_('CLASSES').filter(function (x) { return x.id === String(id || '') && x.status !== 'deleted'; })[0];
  if (!c) throw new AppError('NOT_FOUND', '반을 찾을 수 없어요.');
  return c;
}

function studentById_(id) {
  const s = rows_('STUDENTS').filter(function (x) { return x.id === String(id || '') && x.status !== 'deleted'; })[0];
  if (!s) throw new AppError('NOT_FOUND', '학생을 찾을 수 없어요.');
  return s;
}

function newStudent_(classId, number) {
  const id = Utilities.getUuid();
  const pin = randomPin_();
  return {
    pin: pin,
    row: { id: id, createdAt: now_(), classId: classId, number: number, nickname: '', pinHash: pinHash_(id, pin), groupNo: '', pairNo: '', fairHalf: '', status: 'active' }
  };
}

/** 원고지처럼 띄어쓰기는 세고 줄바꿈은 세지 않는다. (화면과 같은 규칙) */
function charCount_(text) {
  return String(text || '').replace(/\r?\n/g, '').length;
}

// ===== 사진(구글 드라이브) =====

function photoFolder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('PHOTO_FOLDER_ID');
  if (id) {
    try { return DriveApp.getFolderById(id); } catch (e) { /* 지워졌으면 새로 만든다 */ }
  }
  const folder = DriveApp.createFolder(CONFIG.PHOTO_FOLDER_NAME);
  props.setProperty('PHOTO_FOLDER_ID', folder.getId());
  return folder;
}

function classFolder_(className) {
  const root = photoFolder_();
  const it = root.getFoldersByName(className);
  return it.hasNext() ? it.next() : root.createFolder(className);
}

/** base64 JPEG를 검사해 반 폴더에 저장하고 '링크가 있는 사용자 보기'로 공유한다. */
function savePhoto_(b64, card, className) {
  const clean = b64.replace(/^data:image\/jpeg;base64,/, '');
  if (!/^[A-Za-z0-9+\/=]+$/.test(clean)) throw new AppError('INVALID', '사진 형식이 올바르지 않아요.');
  let bytes;
  try {
    bytes = Utilities.base64Decode(clean);
  } catch (e) {
    throw new AppError('INVALID', '사진 형식이 올바르지 않아요.');
  }
  if (bytes.length > CONFIG.LIMITS.imageBytes) throw new AppError('INVALID', '사진이 너무 커요. 다른 사진을 골라 주세요.');
  // JPEG 시작 표식(FF D8 FF) 확인. Apps Script 바이트는 부호 있는 정수다.
  if ((bytes[0] & 0xff) !== 0xff || (bytes[1] & 0xff) !== 0xd8 || (bytes[2] & 0xff) !== 0xff) {
    throw new AppError('INVALID', '사진(JPEG)만 올릴 수 있어요.');
  }
  const blob = Utilities.newBlob(bytes, 'image/jpeg', card.id + '.jpg');
  const file = classFolder_(className).createFile(blob);
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return file.getId();
}

function trashFile_(fileId) {
  try { DriveApp.getFileById(fileId).setTrashed(true); } catch (e) { /* 이미 없으면 무시 */ }
}

// ===== 인증 =====

function requireAdmin_(req) {
  const expected = PropertiesService.getScriptProperties().getProperty('ADMIN_PASSCODE');
  if (!expected) throw new AppError('SETUP', '교사 암호가 설정되지 않았습니다.');
  if (!safeEqual_(String(req.adminKey || ''), expected)) {
    Utilities.sleep(CONFIG.FAIL_DELAY_MS);
    throw new AppError('FORBIDDEN', '교사 암호가 올바르지 않습니다.');
  }
}

/** 토큰 = 학생id.만료시각.서명 (HMAC-SHA256, 서명 키는 스크립트 속성) */
function makeToken_(studentId) {
  const base = studentId + '.' + (Date.now() + CONFIG.TOKEN_HOURS * 3600 * 1000);
  return base + '.' + sign_(base);
}

function requireStudent_(req) {
  const parts = String(req.token || '').split('.');
  if (parts.length !== 3) throw new AppError('AUTH', '다시 입장해 주세요.');
  const base = parts[0] + '.' + parts[1];
  if (!safeEqual_(parts[2], sign_(base))) throw new AppError('AUTH', '다시 입장해 주세요.');
  if (Number(parts[1]) < Date.now()) throw new AppError('AUTH', '입장 시간이 끝났어요. 다시 입장해 주세요.');
  const st = rows_('STUDENTS').filter(function (s) { return s.id === parts[0] && s.status !== 'deleted'; })[0];
  if (!st) throw new AppError('AUTH', '다시 입장해 주세요.');
  return st;
}

function secret_() {
  const props = PropertiesService.getScriptProperties();
  let s = props.getProperty('TOKEN_SECRET');
  if (!s) {
    s = Utilities.getUuid() + Utilities.getUuid();
    props.setProperty('TOKEN_SECRET', s);
  }
  return s;
}

function sign_(text) {
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(text, secret_())).replace(/=+$/, '');
}

function pinHash_(studentId, pin) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, secret_() + ':' + studentId + ':' + pin, Utilities.Charset.UTF_8);
  return Utilities.base64EncodeWebSafe(bytes);
}

function randomPin_() {
  const hex = Utilities.getUuid().replace(/-/g, '');
  return String(parseInt(hex.slice(0, 8), 16) % 10000).padStart(4, '0');
}

function safeEqual_(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ===== 검증 =====

/** 문자열만 허용, 제어문자 제거, 줄바꿈 통일, 길이 검사. oneLine 이면 줄바꿈도 없앤다. */
function cleanText_(value, label, min, max, oneLine) {
  if (typeof value !== 'string') throw new AppError('INVALID', label + '을(를) 입력해 주세요.');
  let s = value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
  if (oneLine) s = s.replace(/\n/g, ' ');
  s = s.trim();
  if (!s || s.length < min) throw new AppError('INVALID', label + '을(를) ' + (min > 1 ? min + '자 이상 ' : '') + '써 주세요.');
  if (s.length > max) throw new AppError('INVALID', label + '은(는) ' + max + '자 이하로 써 주세요.');
  return s;
}

/** 초고·최종본: 빈 저장도 허용(임시저장), 최대 길이만 검사 */
function longText_(value, label) {
  if (typeof value !== 'string') throw new AppError('INVALID', label + ' 형식이 올바르지 않아요.');
  const s = value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
  if (charCount_(s) > CONFIG.DRAFT.hardMax) throw new AppError('INVALID', label + '은(는) ' + CONFIG.DRAFT.hardMax + '자 이하로 써 주세요.');
  return s;
}

function int_(value, label, min, max) {
  const n = typeof value === 'number' ? value : (typeof value === 'string' && /^-?\d+$/.test(value.trim()) ? Number(value) : NaN);
  if (!Number.isInteger(n) || n < min || n > max) throw new AppError('INVALID', label + ' 값이 올바르지 않아요.');
  return n;
}

function oneOf_(value, list, label) {
  const s = String(value === undefined || value === null ? '' : value);
  if (list.indexOf(s) < 0) throw new AppError('INVALID', label + '을(를) 골라 주세요.');
  return s;
}

function checkBanned_(text, label) {
  const t = String(text).toLowerCase().replace(/\s/g, '');
  const hit = CONFIG.BANNED.some(function (w) { return t.indexOf(w) >= 0; });
  if (hit) throw new AppError('BANNED', label + '에 쓸 수 없는 말이 있어요. 고운 말로 바꿔 주세요.');
}

function parseJson_(s, fallback) {
  if (!s) return fallback;
  try { return JSON.parse(s); } catch (e) { return fallback; }
}

function parseBody_(e) {
  const raw = e && e.postData && e.postData.contents;
  if (!raw || raw.length > CONFIG.LIMITS.bodyChars) throw new AppError('BAD_REQUEST', '요청 형식이 올바르지 않습니다.');
  let req;
  try { req = JSON.parse(raw); } catch (err) { throw new AppError('BAD_REQUEST', '요청 형식이 올바르지 않습니다.'); }
  if (!req || typeof req !== 'object' || Array.isArray(req)) throw new AppError('BAD_REQUEST', '요청 형식이 올바르지 않습니다.');
  return req;
}

// ===== 시트 입출력 =====

function getSpreadsheet_() {
  const active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) return active;
  const id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  if (!id) throw new AppError('SETUP', '스프레드시트가 연결되지 않았습니다.');
  return SpreadsheetApp.openById(id);
}

/** 탭을 가져오고, 없으면 머리글·초기 콘텐츠와 함께 만든다. */
function sheetOf_(name) {
  const ss = getSpreadsheet_();
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    const headers = CONFIG.TABLES[name];
    sheet = ss.insertSheet(name);
    sheet.appendRow(headers);
    sheet.setFrozenRows(1);
    let seed = null;
    if (name === 'QUIZ') seed = SEED.QUIZ;
    if (name === 'CRITERIA') seed = SEED.CRITERIA;
    if (name === 'MISSIONS') seed = CONFIG.MISSIONS.map(function (m) { return [m.id, m.session, m.title, m.xp]; });
    if (seed && seed.length) sheet.getRange(2, 1, seed.length, headers.length).setValues(seed);
  }
  return sheet;
}

/** 탭 전체를 한 번에 읽어 객체 배열로 바꾼다. _row 는 시트 행 번호. */
function rows_(name) {
  if (MEMO[name]) return MEMO[name];
  if (name === 'QUIZ' || name === 'CRITERIA' || name === 'MISSIONS') {
    const cached = CacheService.getScriptCache().get('tab:' + name);
    if (cached) { MEMO[name] = JSON.parse(cached); return MEMO[name]; }
  }
  const headers = CONFIG.TABLES[name];
  const sheet = sheetOf_(name);
  const last = sheet.getLastRow();
  let out = [];
  if (last >= 2) {
    out = sheet.getRange(2, 1, last - 1, headers.length).getValues().map(function (v, i) {
      const o = { _row: i + 2 };
      headers.forEach(function (h, j) { o[h] = fmtCell_(v[j]); });
      return o;
    });
  }
  if (name === 'QUIZ' || name === 'CRITERIA' || name === 'MISSIONS') {
    CacheService.getScriptCache().put('tab:' + name, JSON.stringify(out), CONFIG.CACHE_SEC);
  }
  MEMO[name] = out;
  return out;
}

function insert_(name, obj) {
  insertMany_(name, [obj]);
}

function insertMany_(name, objs) {
  if (!objs.length) return;
  const headers = CONFIG.TABLES[name];
  const sheet = sheetOf_(name);
  const values = objs.map(function (o) { return headers.map(function (h) { return toCell_(o[h]); }); });
  sheet.getRange(sheet.getLastRow() + 1, 1, values.length, headers.length).setValues(values);
  delete MEMO[name];
}

/** 읽어 온 행 객체(row._row)를 고쳐 그 행 전체를 한 번에 쓴다. */
function update_(name, row, changes) {
  Object.keys(changes).forEach(function (k) { row[k] = changes[k]; });
  const headers = CONFIG.TABLES[name];
  const values = [headers.map(function (h) { return toCell_(row[h]); })];
  sheetOf_(name).getRange(row._row, 1, 1, headers.length).setValues(values);
  delete MEMO[name];
}

/**
 * 시트에 쓸 값으로 바꾼다.
 *  - = + - @ 로 시작하는 글은 수식으로 해석되지 않게 ' 를 붙인다.
 *  - '2-3', '001', '3/4' 처럼 시트가 날짜·숫자로 바꿀 수 있는 글도 ' 를 붙여 글자로 둔다.
 *  (' 는 시트에 보이지 않고, 읽을 때도 빠진다.)
 */
function toCell_(v) {
  if (v === undefined || v === null) return '';
  if (typeof v === 'number' || typeof v === 'boolean') return v;
  const s = String(v);
  if (/^[=+\-@]/.test(s)) return "'" + s;
  if (/^[\d\s.\/:-]+$/.test(s) && /[\/:-]|^0\d/.test(s)) return "'" + s;
  return s;
}

/** 시트가 날짜로 바꿔 둔 값은 Date로 읽히므로 문자열로 통일한다. */
function fmtCell_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, CONFIG.TIMEZONE, CONFIG.DATE_FORMAT);
  if (v === true) return 'true';
  if (v === false) return 'false';
  return String(v);
}

function log_(action, targetId, result) {
  try {
    insert_('LOG', { id: Utilities.getUuid(), createdAt: now_(), action: action, targetId: targetId, result: result });
  } catch (e) {
    console.error('[LOG] ' + (e && e.message));
  }
}

// ===== 공통 도구 =====

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(CONFIG.LOCK_WAIT_MS)) {
    throw new AppError('BUSY', '접속이 몰려 있어요. 잠시 후 다시 시도해 주세요.');
  }
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function now_() {
  return Utilities.formatDate(new Date(), CONFIG.TIMEZONE, CONFIG.DATE_FORMAT);
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function handle_(fn) {
  try {
    return json_({ ok: true, data: fn() });
  } catch (err) {
    if (err instanceof AppError) return json_({ ok: false, error: { code: err.code, message: err.message } });
    console.error('[ERROR] ' + (err && err.message)); // 요청 본문은 기록하지 않는다.
    return json_({ ok: false, error: { code: 'SERVER', message: '서버 오류가 발생했어요. 잠시 후 다시 시도해 주세요.' } });
  }
}
