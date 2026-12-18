/**
 * mock-test.js — Code.gs 시나리오 테스트 (Node 18 이상)
 * 사용: node test/mock-test.js
 * 반 만들기 → 입장 → M1~M9 → 교사 승인·조정·내려받기 → 보안 거절 사례를 차례로 확인한다.
 */
const { makeContext } = require('./gas-mock');

let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log('  PASS  ' + name); }
  else { failed++; console.log('  FAIL  ' + name + (detail !== undefined ? '  → ' + JSON.stringify(detail).slice(0, 300) : '')); }
}
const ctx = makeContext();
const get = (params) => JSON.parse(ctx.doGet({ parameter: params || {} }).content);
const post = (body) => JSON.parse(ctx.doPost({ postData: { contents: typeof body === 'string' ? body : JSON.stringify(body) } }).content);
const A = (action, extra) => post(Object.assign({ action, adminKey: 'teacher-pass' }, extra));
const S = (tok, action, extra) => post(Object.assign({ action, token: tok }, extra));
const err = (r) => (r && r.error ? r.error.code : 'OK');
const long = (n) => '가'.repeat(n);

console.log('== 기본·설정 ==');
ctx.setup();
check('setup 이 13개 탭 생성', Object.keys(ctx._sheets).length === 13, Object.keys(ctx._sheets));
check('QUIZ 8문항 시드', ctx._sheets.QUIZ._rows.length === 9);
check('MISSIONS XP 합계 240', ctx._sheets.MISSIONS._rows.slice(1).reduce((a, r) => a + r[3], 0) === 240);
check('서명 키 자동 생성', typeof ctx._props.TOKEN_SECRET === 'string' && ctx._props.TOKEN_SECRET.length > 30);
check('사진 폴더 id 저장', !!ctx._props.PHOTO_FOLDER_ID);
check('ping', get().ok === true);
check('알 수 없는 action 거절', err(get({ action: 'x' })) === 'BAD_ACTION');
check('__proto__ action 거절', err(post({ action: '__proto__' })) === 'BAD_ACTION');
check('GET 으로 쓰기 거절', err(get({ action: 'login' })) === 'BAD_ACTION');
check('JSON 아님 거절', err(post('not json')) === 'BAD_REQUEST');

console.log('== 교사: 반 만들기 ==');
check('교사 암호 없이 거절', err(post({ action: 'adminCreateClass', name: '2-3', count: 4 })) === 'FORBIDDEN');
check('교사 암호 틀림 거절', err(post({ action: 'adminCreateClass', adminKey: 'x', name: '2-3', count: 4 })) === 'FORBIDDEN');
let r = A('adminCreateClass', { name: '2-3', count: 4 });
check('반 만들기 + PIN 4개 발급', r.ok && r.data.pins.length === 4 && /^\d{4}$/.test(r.data.pins[0].pin), r);
const classId = r.data.classId;
const pins = {};
r.data.pins.forEach((p) => { pins[p.number] = p.pin; });
check('목표 XP = 4×240×0.8 = 768', r.data.goalXp === 768, r.data.goalXp);
check('같은 이름 반 거절', err(A('adminCreateClass', { name: '2-3', count: 2 })) === 'DUP');
check('학생 수 범위 밖 거절', err(A('adminCreateClass', { name: '9-9', count: 41 })) === 'INVALID');
check("반 이름 '2-3' 이 날짜로 바뀌지 않음", get({ action: 'classes' }).data[0].name === '2-3', get({ action: 'classes' }).data);
check('시트에 PIN 원문 없음', !JSON.stringify(ctx._sheets.STUDENTS._rows).includes('"' + pins[1] + '"'));

console.log('== 학생: 입장 ==');
const wrongPin = pins[1] === '0000' ? '1111' : '0000';
check('틀린 PIN 거절', err(post({ action: 'login', classId, number: 1, pin: wrongPin })) === 'LOGIN');
check('PIN 형식 오류 거절', err(post({ action: 'login', classId, number: 1, pin: '12a4' })) === 'INVALID');
const tok = {};
for (let n = 1; n <= 4; n++) {
  r = post({ action: 'login', classId, number: n, pin: pins[n] });
  tok[n] = r.data && r.data.token;
}
check('4명 입장 성공', Object.values(tok).every(Boolean));
check('처음 입장은 닉네임 필요', post({ action: 'login', classId, number: 2, pin: pins[2] }).data.needsNickname === true);
check('위조 토큰 거절', err(S(tok[1].replace(/.$/, (c) => (c === 'a' ? 'b' : 'a')), 'me')) === 'AUTH');
check('토큰 없이 거절', err(post({ action: 'me' })) === 'AUTH');
const [sid1, exp1] = tok[1].split('.');
check('다른 학생 id로 바꾼 토큰 거절', err(S(tok[2].split('.')[0] + '.' + exp1 + '.' + tok[1].split('.')[2], 'me')) === 'AUTH');

// 연속 실패 잠금
for (let i = 0; i < 5; i++) post({ action: 'login', classId, number: 4, pin: pins[4] === '0000' ? '1111' : '0000' });
check('5회 실패 후 잠금', err(post({ action: 'login', classId, number: 4, pin: pins[4] })) === 'LOCKED');
r = A('adminResetPin', { studentId: (function () { return ctx._sheets.STUDENTS._rows.find((x) => x[3] === 4)[0]; })() });
check('교사 PIN 재발급이 잠금 해제', r.ok && post({ action: 'login', classId, number: 4, pin: r.data.pin }).ok === true);
tok[4] = post({ action: 'login', classId, number: 4, pin: r.data.pin }).data.token;

check('금칙어 닉네임 거절', err(S(tok[1], 'setNickname', { nickname: '씨발이' })) === 'BANNED');
check('띄어쓰기 닉네임 거절', err(S(tok[1], 'setNickname', { nickname: '별 빛' })) === 'INVALID');
check('닉네임 설정', S(tok[1], 'setNickname', { nickname: '별빛' }).ok);
check('같은 반 중복 닉네임 거절', err(S(tok[2], 'setNickname', { nickname: '별빛' })) === 'DUP');
S(tok[2], 'setNickname', { nickname: '달빛' });
S(tok[3], 'setNickname', { nickname: '해빛' });
S(tok[4], 'setNickname', { nickname: '물빛' });

r = S(tok[1], 'me');
check('me: 기본 상태', r.ok && r.data.student.className === '2-3' && r.data.xp.total === 0 && r.data.xp.title === '견습 평론가', r);
check('me: 퀴즈 정답이 학생에게 가지 않음', !JSON.stringify(r.data.quiz).includes('answer') && !JSON.stringify(r.data.quiz).includes('explanation'));
check('me: 다른 학생 정보·PIN 해시 미포함', !JSON.stringify(r.data).includes('pinHash'));
check('me: 9개 미션 모두 닫힘', r.data.missions.length === 9 && r.data.missions.every((m) => !m.open));

console.log('== 교사: 모둠·짝·미션 열기 ==');
const ids = {};
ctx._sheets.STUDENTS._rows.slice(1).forEach((x) => { ids[x[3]] = x[0]; });
A('adminUpdateStudent', { studentId: ids[1], groupNo: 1, pairNo: 2, fairHalf: '전반' });
A('adminUpdateStudent', { studentId: ids[2], groupNo: 1, pairNo: 1, fairHalf: '후반' });
A('adminUpdateStudent', { studentId: ids[3], groupNo: 1, pairNo: '', fairHalf: '전반' });
check('잘못된 박람회 조 거절', err(A('adminUpdateStudent', { studentId: ids[4], fairHalf: '중반' })) === 'INVALID');
check('닫힌 미션 제출 거절', err(S(tok[1], 'quizAnswer', { qid: 'Q1', choice: 2 })) === 'CLOSED');
r = A('adminSetClass', { classId, openMissions: ['M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M7', 'M8', 'M9', 'HACK'] });
check('미션 열기(없는 id는 무시)', r.ok && JSON.parse(ctx._sheets.CLASSES._rows[1][4]).length === 9);

console.log('== M1 퀴즈 ==');
r = S(tok[1], 'quizAnswer', { qid: 'Q1', choice: 1 });
check('오답: 해설 제공, XP 없음', r.ok && r.data.correct === false && r.data.explanation.length > 10 && !r.data.reward, r);
check('범위 밖 선택 거절', err(S(tok[1], 'quizAnswer', { qid: 'Q1', choice: 9 })) === 'INVALID');
const answers = { Q1: 2, Q2: 2, Q3: 1, Q4: 2, Q5: 2, Q6: 3, Q7: 2, Q8: 2 };
let last;
Object.keys(answers).forEach((q) => { last = S(tok[1], 'quizAnswer', { qid: q, choice: answers[q] }); });
check('8문항 정답 → M1 20XP', last.data.reward && last.data.reward.xp === 20 && last.data.solved.length === 8, last);
r = S(tok[1], 'quizAnswer', { qid: 'Q1', choice: 2 });
check('M1 XP 중복 지급 없음', r.ok && r.data.reward === null);

console.log('== M2 작품 등록 ==');
const work = { title: '숨은 별의 노래', genre: '애니메이션', rating: '전체 관람가', source: '정식 OTT', target: '음악 좋아하는 친구', oneLine: '작은 마을 합창단 이야기' };
check('등록 불가 등급 거절', err(S(tok[1], 'saveWork', Object.assign({}, work, { rating: '청소년 관람불가' }))) === 'RATING');
check('갈래에 없는 등급 거절', err(S(tok[1], 'saveWork', Object.assign({}, work, { rating: '12세 이용가' }))) === 'INVALID');
r = S(tok[1], 'saveWork', work);
check('작품 등록 → 바로 승인 + 20XP', r.ok && r.data.work.approval === 'approved' && r.data.reward.xp === 20, r);
check('중복 확인: 같은 제목(띄어쓰기 달라도)', S(tok[2], 'checkTitle', { title: '숨은별의 노래!' }).data.duplicate === true);
check('다른 학생 같은 작품 거절', err(S(tok[2], 'saveWork', Object.assign({}, work, { title: '숨은 별의  노래' }))) === 'DUP');
r = S(tok[2], 'saveWork', { title: '=HYPERLINK("x")', genre: '웹툰', rating: '등급 표시 불분명', source: '정식 웹툰 앱', target: '판타지 팬', oneLine: '구름 위 우체국 이야기' });
check('웹툰 등급 불분명 → 교사 승인 대기', r.ok && r.data.work.approval === 'pending', r);
check('수식 모양 제목은 글자로 저장', ctx._sheets.WORKS._rows.some((x) => x[5] === '=HYPERLINK("x")'));
S(tok[3], 'saveWork', { title: '바다 끝 도서관', genre: '드라마', rating: '12세 이상 관람가', source: '방송사 다시보기', target: '책 좋아하는 친구', oneLine: '사라진 책을 찾는 사서들' });
S(tok[4], 'saveWork', { title: '여름 달리기', genre: '영화', rating: '전체 관람가', source: '정식 OTT', target: '운동하는 친구', oneLine: '꼴찌 육상부의 여름' });

console.log('== M3 기준 카드 ==');
const crit = [
  { criterionId: 'C01', judgement: '긴장감이 잘 쌓인다', evidence: '첫 공연 전날 밤 연습 장면이 길게 이어진다' },
  { criterionId: 'C43', judgement: '노래가 인물을 살린다', evidence: '주인공이 혼자 부르는 노래에서 떨림이 들린다' },
  { criterionId: 'C42', judgement: '움직임이 생생하다', evidence: '합창단이 손을 흔드는 장면의 동작이 자연스럽다' }
];
check('다른 갈래 카드 거절', err(S(tok[1], 'saveCriteria', { items: [crit[0], crit[1], { criterionId: 'C11', judgement: '연출 좋음', evidence: '카메라가 천천히 움직인다' }] })) === 'INVALID');
check('같은 카드 두 번 거절', err(S(tok[1], 'saveCriteria', { items: [crit[0], crit[0], crit[1]] })) === 'INVALID');
check('2개만 고르면 거절', err(S(tok[1], 'saveCriteria', { items: [crit[0], crit[1]] })) === 'INVALID');
r = S(tok[1], 'saveCriteria', { items: crit });
check('기준 카드 3개 → 30XP', r.ok && r.data.reward.xp === 30, r);
check('근거 15자 이상 3개 → 근거 장인 후보', ctx._sheets.BADGES._rows.some((x) => x[4] === '근거 장인' && x[5] === '후보'));

console.log('== M4 개요 + 짝 점검 ==');
const outline = { intro: '작은 마을 합창단 이야기를 소개한다', bodies: ['서사 구성이 긴장감을 쌓아 간다', '노래가 인물의 마음을 살린다', '움직임이 생생하고 자연스럽다'], conclusion: '음악 좋아하는 친구에게 권한다' };
r = S(tok[1], 'saveOutline', outline);
check('짝이 있으면 개요만으로 XP 없음', r.ok && r.data.reward === null && r.data.pairStatus.hasPartner === true, r);
check('짝 개요가 없으면 점검 거절', err(S(tok[1], 'savePairCheck', { toId: ids[2], checks: [true, true, true, true, true], comment: '잘 썼어요 짱' })) === 'ORDER');
S(tok[2], 'saveOutline', outline);
check('짝이 아닌 사람 점검 거절', err(S(tok[1], 'savePairCheck', { toId: ids[3], checks: [true, true, true, true, true], comment: '좋아요 좋아요' })) === 'FORBIDDEN');
r = S(tok[1], 'peerView', { type: 'pair' });
check('짝 개요 보기', r.ok && r.data.partner.nickname === '달빛' && r.data.partner.outline.intro.length > 0, r);
r = S(tok[1], 'savePairCheck', { toId: ids[2], checks: [true, false, true, true, true], comment: '결론을 조금 더 길게!' });
check('짝 점검 완료 → M4 20XP', r.ok && r.data.reward && r.data.reward.xp === 20, r);
r = S(tok[3], 'saveOutline', outline);
check('짝이 없으면 개요만으로 M4 XP', r.ok && r.data.reward && r.data.reward.xp === 20, r);

console.log('== M5 초고 ==');
check('최대 글자 초과 거절', err(S(tok[1], 'saveDraft', { text: long(1201) })) === 'INVALID');
r = S(tok[1], 'saveDraft', { text: long(300) });
check('임시저장(300자) 허용, XP 없음', r.ok && r.data.charCount === 300 && r.data.reward === null);
check('600자 미만 제출 거절', err(S(tok[1], 'saveDraft', { text: long(300), submit: true })) === 'SHORT');
r = S(tok[1], 'saveDraft', { text: long(350) + '\n\n' + long(350), submit: true });
check('줄바꿈은 글자 수에서 제외', r.ok && r.data.charCount === 700, r.data);
check('초고 제출 → 40XP', r.data.reward && r.data.reward.xp === 40);
S(tok[2], 'saveDraft', { text: long(650), submit: true });

console.log('== M6 피드백 ==');
r = S(tok[3], 'peerView', { type: 'group' });
check('모둠원 초고 보기(나 제외 2명)', r.ok && r.data.members.length === 2 && r.data.members[0].draft.length > 0, r);
check('다른 모둠 학생 피드백 거절', err(S(tok[3], 'saveFeedback', { toId: ids[4], star1: '첫 문단이 좋아요 짱', star2: '근거가 구체적이에요', wish: '결론을 더 써 주세요' })) === 'FORBIDDEN');
check('너무 짧은 피드백 거절', err(S(tok[3], 'saveFeedback', { toId: ids[1], star1: '좋아', star2: '근거가 구체적이에요', wish: '결론을 더 써 주세요' })) === 'INVALID');
r = S(tok[3], 'saveFeedback', { toId: ids[1], star1: '첫 문단이 궁금해져요', star2: '근거 장면이 구체적이에요', wish: '결론에 추천 대상을 더 써 주세요', wish2: '두 번째 문단 근거를 하나 더' });
check('피드백 → 30XP + 피드백 천사 후보', r.ok && r.data.reward.xp === 30 && ctx._sheets.BADGES._rows.some((x) => x[4] === '피드백 천사'), r);
r = S(tok[1], 'me');
check('받은 피드백이 me 에 보임', r.data.received.feedback.length === 1 && r.data.received.feedback[0].from === '해빛');
check('받은 짝 점검이 me 에 보임(2번 학생)', S(tok[2], 'me').data.received.pairChecks.length === 1);

console.log('== M7 고쳐쓰기 ==');
const revs = [
  { before: '좋았다', after: '긴장감이 컸다', reason: '구체적으로' },
  { before: '노래가 좋다', after: '떨리는 노래가 인물의 마음을 보여 준다', reason: '근거 연결' },
  { before: '추천', after: '음악 좋아하는 친구에게 추천', reason: '독자 고려' }
];
check('기록 2곳이면 제출 거절', err(S(tok[1], 'saveFinal', { text: long(700), revisions: revs.slice(0, 2), submit: true })) === 'SHORT');
check('전후가 같으면 거절', err(S(tok[1], 'saveFinal', { text: long(700), revisions: [{ before: 'a', after: 'a', reason: '같음' }] })) === 'INVALID');
r = S(tok[1], 'saveFinal', { text: long(720), revisions: revs, submit: true });
check('최종본 + 기록 3곳 → 30XP, 변신 마스터 아님', r.ok && r.data.reward.xp === 30 && !r.data.reward.badge, r);
r = S(tok[2], 'saveFinal', { text: long(650), revisions: revs.concat(revs.slice(0, 2)), submit: true });
check('기록 5곳 → 변신 마스터 자동 확정', r.ok && r.data.reward.badge === '변신 마스터', r);

console.log('== M8 홍보 카드 + 사진 ==');
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(100, 1)]).toString('base64');
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]).toString('base64');
const card = { copy: '작은 마을의 큰 노래', target: '음악 좋아하는 친구', criterion: '음악·성우 연기', evidence: '혼자 부르는 노래에서 떨림이 들린다' };
check('PNG 등 JPEG 아닌 사진 거절', err(S(tok[1], 'saveCard', Object.assign({}, card, { image: png }))) === 'INVALID');
check('base64 아닌 값 거절', err(S(tok[1], 'saveCard', Object.assign({}, card, { image: '<script>' }))) === 'INVALID');
r = S(tok[1], 'saveCard', Object.assign({}, card, { image: 'data:image/jpeg;base64,' + jpeg }));
check('카드 + 사진 저장 → 20XP, 승인 대기', r.ok && r.data.reward.xp === 20 && r.data.card.approval === 'pending' && r.data.card.imageUrl.includes('thumbnail?id=file-'), r);
const file1 = [...ctx._drive._files.values()][0];
check('사진은 링크 보기 공유', file1._sharing && file1._sharing[0] === 'ANYONE_WITH_LINK');
r = S(tok[1], 'saveCard', Object.assign({}, card, { image: jpeg }));
check('사진 교체 시 예전 파일 휴지통', file1._trashed === true && r.ok);
S(tok[2], 'saveCard', Object.assign({}, card, { copy: '구름 위 우체국' }));
S(tok[3], 'saveCard', Object.assign({}, card, { copy: '바다 끝 도서관으로' }));
check('작품 등록 전 카드 거절', (function () {
  const c2 = A('adminAddStudent', { classId, number: 5 });
  const t5 = post({ action: 'login', classId, number: 5, pin: c2.data.pin }).data.token;
  return err(S(t5, 'saveCard', card)) === 'ORDER';
})());

console.log('== 교사 승인함 ==');
r = A('adminOverview', { classId });
check('개요: 학생 5명, 대기 작품 1, 카드 3', r.ok && r.data.students.length === 5 && r.data.pendingWorks.length === 1 && r.data.cards.length === 3, r.data && { s: r.data.students.length, w: r.data.pendingWorks.length, c: r.data.cards.length });
check('교사는 개인 XP를 봄(1번 160XP)', r.data.students[0].xp === 20 + 20 + 30 + 20 + 40 + 30 + 20, r.data.students[0]);
const cardIds = r.data.cards.map((c) => c.id);
A('adminApproveWork', { workId: r.data.pendingWorks[0].id, approval: 'approved' });
cardIds.forEach((id) => A('adminApproveCard', { cardId: id, approval: 'approved', spoilerOk: true }));
check('카드 승인 + 스포 방어막 확정', ctx._sheets.BADGES._rows.filter((x) => x[4] === '스포 방어막' && x[5] === '확정').length === 3);

console.log('== M9 박람회 ==');
r = S(tok[4], 'fairList');
check('박람회 닫힘이면 카드 없음', r.ok && r.data.open === false && r.data.cards.length === 0);
check('닫힌 박람회 반응 거절', err(S(tok[4], 'react', { cardId: cardIds[0], kind: 'like' })) === 'CLOSED');
A('adminSetClass', { classId, fairOpen: true });
r = S(tok[4], 'fairList');
check('박람회 카드 3장, 남의 카드에 좋아요 수 비공개', r.data.cards.length === 3 && r.data.cards.every((c) => c.likeCount === undefined), r.data.cards);
const c1 = r.data.cards.find((c) => c.copy === card.copy);
check('카드에 작품명·닉네임 표시', c1.title === '숨은 별의 노래' && c1.nickname === '별빛');
r = S(tok[4], 'fairRead', { cardId: c1.id });
check('비평문 읽기(최종본)', r.ok && r.data.isFinal === true && r.data.text.length === 720);
check('금칙어 댓글 거절', err(S(tok[4], 'react', { cardId: c1.id, kind: 'comment', text: '존나 재밌겠다' })) === 'BANNED');
S(tok[4], 'react', { cardId: c1.id, kind: 'like' });
S(tok[4], 'react', { cardId: c1.id, kind: 'like' });
r = S(tok[1], 'fairList');
check('좋아요 중복 없음, 주인만 수를 봄', r.data.cards.find((c) => c.mine).likeCount === 1);
check('내 카드에 반응 거절', err(S(tok[1], 'react', { cardId: c1.id, kind: 'like' })) === 'FORBIDDEN');
S(tok[4], 'react', { cardId: c1.id, kind: 'comment', text: '보고 싶어요!' });
S(tok[4], 'react', { cardId: c1.id, kind: 'comment', text: '노래 궁금해요' });
S(tok[4], 'react', { cardId: c1.id, kind: 'comment', text: '꼭 볼게요' });
check('카드당 댓글 3개 제한', err(S(tok[4], 'react', { cardId: c1.id, kind: 'comment', text: '네 번째' })) === 'LIMIT');
r = S(tok[4], 'react', { cardId: cardIds[1], kind: 'like' });
check('서로 다른 카드 2장 = 2', r.data.reacted === 2 && r.data.reward === null, r.data);
// 카드를 더 만들어 5장 조건 확인
for (let n = 6; n <= 8; n++) {
  const p = A('adminAddStudent', { classId, number: n }).data.pin;
  const t = post({ action: 'login', classId, number: n, pin: p }).data.token;
  S(t, 'saveWork', { title: '추가 작품 ' + n, genre: '영화', rating: '전체 관람가', source: '정식 OTT', target: '모두에게 추천', oneLine: '추가 작품 소개입니다' });
  const cid = S(t, 'saveCard', Object.assign({}, card, { copy: '추가 카드 ' + n })).data.card.id;
  A('adminApproveCard', { cardId: cid, approval: 'approved', spoilerOk: false });
}
const list = S(tok[4], 'fairList').data.cards.filter((c) => !c.mine).map((c) => c.id);
list.forEach((id) => { last = S(tok[4], 'react', { cardId: id, kind: 'like' }); });
check('카드 5장 이상 반응 → M9 30XP', S(tok[4], 'me').data.missions.find((m) => m.id === 'M9').done === true);
const cm = A('adminOverview', { classId }).data.comments;
r = A('adminHideReaction', { reactionId: cm[0].id });
check('댓글 숨김 → 박람회에서 안 보임', r.ok && S(tok[1], 'fairList').data.cards.find((c) => c.mine).comments.length === 2);

console.log('== XSS·게이지·조정·배지·내려받기 ==');
r = S(tok[3], 'saveCard', Object.assign({}, card, { copy: '<img src=x onerror=alert(1)>' }));
check('HTML 문자열은 그대로 저장(화면에서 textContent 로 그림)', r.ok && r.data.card.copy === '<img src=x onerror=alert(1)>');
check('카드 수정하면 다시 승인 대기', r.data.card.approval === 'pending');
r = S(tok[1], 'gauge');
check('학생 게이지: 반 합계만, 개인 목록 없음', r.ok && typeof r.data.total === 'number' && !('students' in r.data && Array.isArray(r.data.students)));
r = A('adminAdjustXp', { studentId: ids[3], xp: -10, reason: '테스트 조정' });
check('XP 수동 조정', r.ok && r.data.total === 20 + 20 + 30 + 20 - 10, r.data);
check('XP 0 조정 거절', err(A('adminAdjustXp', { studentId: ids[3], xp: 0 })) === 'INVALID');
r = A('adminBadge', { studentId: ids[1], badge: '근거 장인', state: '확정' });
check('후보 배지 확정 → 학생에게 보임', r.ok && S(tok[1], 'me').data.badges.indexOf('근거 장인') >= 0);
check('없는 배지 거절', err(A('adminBadge', { studentId: ids[1], badge: '가짜', state: '확정' })) === 'INVALID');
r = A('adminExport', { classId });
check('내려받기: 반-번호 표기, 최종본·기록 포함', r.ok && r.data.rows[0]['반번호'] === '2-3-1' && r.data.rows[0]['고쳐쓰기곳수'] === 3 && r.data.rows[0]['최종본글자수'] === 720, r.data && r.data.rows[0]);
check('학생 토큰으로 교사 기능 거절', err(S(tok[1], 'adminExport', { classId })) === 'FORBIDDEN');
r = S(tok[1], 'me');
check('1번 최종 XP 180 = 마스터 평론가(레벨 경계)', r.data.xp.total === 180 && r.data.xp.title === '마스터 평론가', r.data.xp);

console.log('== 기록·예외 ==');
const logs = ctx._sheets.LOG._rows.slice(1);
check('LOG 에 행동이 쌓임', logs.length > 20);
check('LOG 에 글 내용·PIN 없음', !JSON.stringify(logs).includes('작은 마을') && !JSON.stringify(logs).includes(pins[1]));
check('createdAt 이 날짜로 바뀌지 않게 글자로 저장', typeof ctx._sheets.CLASSES._rows[1][1] === 'string');
const ctx2 = makeContext({ props: { ADMIN_PASSCODE: undefined } });
check('교사 암호 미설정이면 SETUP', JSON.parse(ctx2.doPost({ postData: { contents: JSON.stringify({ action: 'adminOverview', adminKey: '' }) } }).content).error.code === 'SETUP');
const ctx3 = makeContext();
ctx3.SpreadsheetApp.getActiveSpreadsheet = () => { throw new Error('내부 상세: 비밀 경로'); };
const e3 = JSON.parse(ctx3.doGet({ parameter: { action: 'classes' } }).content);
check('내부 예외는 일반 문구만', e3.error.code === 'SERVER' && !JSON.stringify(e3).includes('비밀 경로'));

console.log('\n결과: ' + passed + ' 통과, ' + failed + ' 실패');
process.exit(failed ? 1 : 0);
