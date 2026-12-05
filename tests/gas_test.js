// GASの部品を偽物に差し替えて、gas_agent_complete.js の動きを確かめるテスト
var t_results = [];
function check(name, cond, detail) { t_results.push({ name: name, pass: !!cond, detail: cond ? '' : String(detail === undefined ? '' : detail) }); }

var t_env;
function t_reset(props, rows, handler) {
  t_env = { props: Object.assign({}, props || {}), data: rows || [[]], handler: handler || function () { throw new Error('unexpected fetch'); },
            fetches: [], mails: [], logs: [], triggers: [], created: [] };
}
function t_sheet() {
  return {
    getLastRow: function () { return t_env.data.length; },
    getLastColumn: function () { return Math.max.apply(null, t_env.data.map(function (r) { return r.length; }).concat([1])); },
    getRange: function (r, c, nr, nc) {
      nr = nr || 1; nc = nc || 1;
      return {
        getValues: function () { var out = []; for (var i = 0; i < nr; i++) { var row = []; for (var j = 0; j < nc; j++) { var v = (t_env.data[r - 1 + i] || [])[c - 1 + j]; row.push(v === undefined ? '' : v); } out.push(row); } return out; },
        getValue: function () { var v = (t_env.data[r - 1] || [])[c - 1]; return v === undefined ? '' : v; },
        setValue: function (v) { while (t_env.data.length < r) t_env.data.push([]); t_env.data[r - 1][c - 1] = v; }
      };
    },
    appendRow: function (a) { t_env.data.push(a); }
  };
}
var PropertiesService = { getScriptProperties: function () { return {
  getProperty: function (k) { return k in t_env.props ? t_env.props[k] : null; },
  setProperty: function (k, v) { t_env.props[k] = String(v); },
  deleteProperty: function (k) { delete t_env.props[k]; } }; } };
var SpreadsheetApp = { getActiveSpreadsheet: function () { return { getSheetByName: function () { return t_sheet(); }, getActiveSheet: function () { return t_sheet(); } }; }, flush: function () {} };
var UrlFetchApp = { fetch: function (url, opts) {
  t_env.fetches.push({ url: url, opts: opts || {} });
  var r = t_env.handler(url, opts || {});
  return { getResponseCode: function () { return r.code; }, getContentText: function () { return typeof r.body === 'string' ? r.body : JSON.stringify(r.body); } };
} };
var Utilities = {
  sleep: function () {},
  formatDate: function (d, tz, fmt) {
    var p = function (n) { return ('0' + n).slice(-2); };
    return fmt.replace('yyyy', d.getFullYear()).replace('MM', p(d.getMonth() + 1)).replace('dd', p(d.getDate())).replace('HH', p(d.getHours())).replace('mm', p(d.getMinutes()));
  }
};
var Session = { getScriptTimeZone: function () { return 'Asia/Tokyo'; }, getEffectiveUser: function () { return { getEmail: function () { return 'owner@example.com'; } }; } };
var LockService = { getScriptLock: function () { return { tryLock: function () { return true; }, releaseLock: function () {} }; } };
var MailApp = { sendEmail: function (to, s, b) { t_env.mails.push({ to: to, subject: s, body: b }); }, getRemainingDailyQuota: function () { return 100; } };
var Logger = { log: function (m) { t_env.logs.push(String(m)); } };
var ContentService = { createTextOutput: function (s) { return { s: s, setMimeType: function () { return this; } }; }, MimeType: { JSON: 'json' } };
var ScriptApp = {
  getProjectTriggers: function () { return t_env.triggers; },
  deleteTrigger: function (t) { t_env.triggers = t_env.triggers.filter(function (x) { return x !== t; }); },
  newTrigger: function (fn) { var rec = { fn: fn }; var b = { timeBased: function () { return b; }, atHour: function (h) { rec.h = h; return b; }, nearMinute: function (m) { rec.m = m; return b; }, everyDays: function () { return b; },
    create: function () { t_env.created.push(rec); t_env.triggers.push({ getHandlerFunction: function () { return fn; }, getEventType: function () { return 'CLOCK'; } }); return rec; } }; return b; }
};
function t_trig(fn) { return { getHandlerFunction: function () { return fn; }, getEventType: function () { return 'CLOCK'; } }; }

function t_row(status, text, extra) {
  extra = extra || {};
  var r = []; r[0] = '2026/01/01 20:00'; r[1] = text; r[2] = extra.members || 'Jimin & V'; r[3] = status; r[4] = 'Threads'; r[5] = extra.title || ('題名' + Math.random());
  r[6] = ''; r[7] = ''; r[8] = extra.scene || ''; r[9] = ''; r[10] = ''; r[11] = ''; r[12] = extra.image || '';
  return r;
}
var T_HEADER = ['日時', '投稿文', 'メンバー', '状態', 'SNS', '題名', '', '', '場面', '感情', '投稿日時', '結果', '画像'];
function t_ok(path, body) { return { code: 200, body: body }; }
function t_threadsOk(url) {
  if (/\/123\/threads_publish/.test(url)) return { code: 200, body: { id: 'POST1' } };
  if (/\/123\/threads$/.test(url)) return { code: 200, body: { id: 'CONT1' } };
  throw new Error('unexpected ' + url);
}
var T_LONG = new Array(502).join('あ'); // 501文字

try {
// ---------- 部品 ----------
check('countThreadsLength_ 日本語', countThreadsLength_('あいう') === 3, countThreadsLength_('あいう'));
check('countThreadsLength_ ✨=3', countThreadsLength_('✨') === 3, countThreadsLength_('✨'));
check('countThreadsLength_ 😀=4', countThreadsLength_('😀') === 4, countThreadsLength_('😀'));
check('countThreadsLength_ 混在', countThreadsLength_('abc♡') === 6, countThreadsLength_('abc♡'));
check('kinInfo_ 173', kinInfo_(173).seal === '赤い空歩く人' && kinInfo_(173).tone === 4, JSON.stringify(kinInfo_(173)));
check('kinInfo_ 5(余り0対策なし)', kinInfo_(5).seal === '赤い蛇' && kinInfo_(5).tone === 5, JSON.stringify(kinInfo_(5)));
check('kinInfo_ 260 (20の倍数→20番)', kinInfo_(260).seal === '黄色い太陽' && kinInfo_(260).tone === 13, JSON.stringify(kinInfo_(260)));

var p = buildGeneratorPrompt_(['昔の題名A'], 'ヒント文');
check('prompt: KIN表(Jimin)', p.indexOf('Jimin：KIN 173（赤い空歩く人 × 音4）') >= 0);
check('prompt: KIN表(J-Hope)', p.indexOf('J-Hope：KIN 91（青い猿 × 音13）') >= 0);
check('prompt: 最近の題名', p.indexOf('- 昔の題名A') >= 0);
check('prompt: ヒント', p.indexOf('ヒント文') >= 0);
check('prompt: 生年月日の独自計算を禁止', p.indexOf('独自計算') >= 0);
check('prompt: JSONテンプレートが壊れていない', p.indexOf('"image_emotion"') >= 0 && p.indexOf('```json') >= 0);

t_reset();
check('parseMembers_ 正常', JSON.stringify(parseMembers_('Jimin & V')) === '["Jimin","V"]');
check('parseMembers_ 同一人物NG', parseMembers_('V & V') === null);
check('parseMembers_ 未知の名前NG', parseMembers_('Jimin & Taro') === null);
check('parseMembers_ 空NG', parseMembers_('') === null);
var okEp = { target_members: 'Jimin & V', episode_summary: '新しい題名', sns_post_text: 'ジミンはKIN 173、VはKIN 251。', image_scene: '人物Aが…' };
check('validate: 正常は問題なし', validateEpisode_(okEp, []).length === 0, validateEpisode_(okEp, []));
var badKin = Object.assign({}, okEp, { sns_post_text: 'ジミンはKIN 242です' });
check('validate: 表にないKINを検出', validateEpisode_(badKin, []).some(function (s) { return s.indexOf('242') >= 0; }), validateEpisode_(badKin, []));
var badKin2 = Object.assign({}, okEp, { sns_post_text: 'ジミンはKIN173、VはKIN：251。' });
check('validate: 表記ゆれ(KIN173/KIN：251)も正しく読む', validateEpisode_(badKin2, []).length === 0, validateEpisode_(badKin2, []));
check('validate: メンバー不正', validateEpisode_(Object.assign({}, okEp, { target_members: 'Jimin' }), []).length >= 1);
check('validate: 題名の重複', validateEpisode_(okEp, ['新しい題名']).length === 1, validateEpisode_(okEp, ['新しい題名']));
check('validate: 文字数超過', validateEpisode_(Object.assign({}, okEp, { sns_post_text: T_LONG }), []).some(function (s) { return s.indexOf('超えている') >= 0; }));

// ---------- 自動投稿 ----------
// A: 正常系（旧「承認済み」は触らない／長すぎる行は失敗にして次へ／1回に1件だけ投稿）
t_reset({ THREADS_USER_ID: '123', THREADS_ACCESS_TOKEN: 'tok' },
  [T_HEADER, t_row('承認済み', 'legacy'), t_row('投稿待ち', T_LONG, { title: '長すぎ' }), t_row('投稿待ち', '本文A', { title: '記事A' }), t_row('投稿待ち', '本文B', { title: '記事B' })],
  t_threadsOk);
autoPostNext();
var d = t_env.data;
check('A: 旧「承認済み」は触らない', d[1][3] === '承認済み');
check('A: 長すぎる行は「投稿失敗」', d[2][3] === '投稿失敗' && String(d[2][11]).indexOf('文字数オーバー') >= 0, d[2][3] + ' / ' + d[2][11]);
check('A: 次の行を投稿して「投稿済み」', d[3][3] === '投稿済み', d[3][3]);
check('A: 投稿日時が入る', /^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}$/.test(String(d[3][10])), d[3][10]);
check('A: 投稿IDが入る', d[3][11] === '投稿ID: POST1', d[3][11]);
check('A: 1回に1件だけ（次の行は待ちのまま）', d[4][3] === '投稿待ち', d[4][3]);
check('A: 通信は2回だけ（長すぎる行には使わない）', t_env.fetches.length === 2, t_env.fetches.length);
var f0 = t_env.fetches[0], f1 = t_env.fetches[1];
check('A: 箱の作成URL', /graph\.threads\.com\/v1\.0\/123\/threads$/.test(f0.url), f0.url);
check('A: 箱の中身(TEXT/本文/トークン)', f0.opts.payload.media_type === 'TEXT' && f0.opts.payload.text === '本文A' && f0.opts.payload.access_token === 'tok', JSON.stringify(f0.opts.payload));
check('A: 公開URLとcreation_id', /threads_publish$/.test(f1.url) && f1.opts.payload.creation_id === 'CONT1', f1.url + JSON.stringify(f1.opts.payload));
check('A: 失敗メールが送られる', t_env.mails.some(function (m) { return m.subject.indexOf('投稿できない記事') >= 0; }));
check('A: 残り少メールが送られる', t_env.mails.some(function (m) { return m.subject.indexOf('残り少なく') >= 0; }), t_env.mails.map(function (m) { return m.subject; }));
check('A: メールの宛先は持ち主', t_env.mails.every(function (m) { return m.to === 'owner@example.com'; }));
check('A: ログにトークンが出ない', t_env.logs.join('\n').indexOf('tok') < 0 || t_env.logs.join('\n').indexOf('tok') === t_env.logs.join('\n').indexOf('token'), t_env.logs);

// A1: 通信する瞬間には、もう「投稿中」になっている（途中で止まっても二重投稿しない）
var t_statusAtCall = [];
t_reset({ THREADS_USER_ID: '123', THREADS_ACCESS_TOKEN: 'tok' }, [T_HEADER, t_row('投稿待ち', '本文')],
  function (url) { t_statusAtCall.push(t_env.data[1][3]); return t_threadsOk(url); });
autoPostNext();
check('A1: 通信する瞬間の状態は「投稿中」', t_statusAtCall.length === 2 && t_statusAtCall.every(function (s) { return s === '投稿中'; }), JSON.stringify(t_statusAtCall));
// 実行が途中で落ちて「投稿中」のまま残った行は、次の実行で再投稿しない
t_reset({ THREADS_USER_ID: '123', THREADS_ACCESS_TOKEN: 'tok' }, [T_HEADER, t_row('投稿中', '落ちた行'), t_row('投稿待ち', '次の行')], t_threadsOk);
autoPostNext();
check('A1: 「投稿中」のまま残った行は再投稿しない', t_env.data[1][3] === '投稿中' && t_env.data[2][3] === '投稿済み', t_env.data[1][3] + '/' + t_env.data[2][3]);

// A2: 画像つき
t_reset({ THREADS_USER_ID: '123', THREADS_ACCESS_TOKEN: 'tok' }, [T_HEADER, t_row('投稿待ち', '本文', { image: 'https://example.com/a.png' })], t_threadsOk);
autoPostNext();
check('A2: 画像ありはIMAGE+image_url', t_env.fetches[0].opts.payload.media_type === 'IMAGE' && t_env.fetches[0].opts.payload.image_url === 'https://example.com/a.png', JSON.stringify(t_env.fetches[0].opts.payload));

// B: 公開で通信エラー → 要確認（再試行しない）
t_reset({ THREADS_USER_ID: '123', THREADS_ACCESS_TOKEN: 'tok' }, [T_HEADER, t_row('投稿待ち', '本文A'), t_row('投稿待ち', '本文B')],
  function (url) { if (/threads_publish/.test(url)) throw new Error('timeout'); return { code: 200, body: { id: 'CONT1' } }; });
autoPostNext();
check('B: 通信エラーは「要確認」', t_env.data[1][3] === '要確認', t_env.data[1][3]);
check('B: 要確認メール', t_env.mails.some(function (m) { return m.subject.indexOf('公開されたか確認') >= 0; }));
check('B: 同じ行を再試行しない（通信は箱作成+公開の2回）', t_env.fetches.length === 2, t_env.fetches.length);
t_env.fetches = [];
autoPostNext();
check('B: 次の実行では要確認の行を飛ばして次の行を投稿', t_env.data[2][3] !== '投稿待ち' && t_env.data[1][3] === '要確認', t_env.data[1][3] + '/' + t_env.data[2][3]);

// C: 箱の作成で400 → 投稿失敗
t_reset({ THREADS_USER_ID: '123', THREADS_ACCESS_TOKEN: 'tok' }, [T_HEADER, t_row('投稿待ち', '本文A')],
  function () { return { code: 400, body: { error: { message: 'Invalid OAuth access token' } } }; });
autoPostNext();
check('C: 作成400は「投稿失敗」＋理由', t_env.data[1][3] === '投稿失敗' && String(t_env.data[1][11]).indexOf('Invalid OAuth access token') >= 0, t_env.data[1][3] + ' / ' + t_env.data[1][11]);
check('C: 失敗メール', t_env.mails.some(function (m) { return m.subject.indexOf('投稿に失敗') >= 0; }));

// D: 公開で500 → 要確認 / 公開で400 → 投稿失敗
t_reset({ THREADS_USER_ID: '123', THREADS_ACCESS_TOKEN: 'tok' }, [T_HEADER, t_row('投稿待ち', '本文')],
  function (url) { return /threads_publish/.test(url) ? { code: 500, body: { error: { message: 'server' } } } : { code: 200, body: { id: 'C' } }; });
autoPostNext();
check('D: 公開500は「要確認」', t_env.data[1][3] === '要確認', t_env.data[1][3]);
t_reset({ THREADS_USER_ID: '123', THREADS_ACCESS_TOKEN: 'tok' }, [T_HEADER, t_row('投稿待ち', '本文')],
  function (url) { return /threads_publish/.test(url) ? { code: 400, body: { error: { message: 'bad' } } } : { code: 200, body: { id: 'C' } }; });
autoPostNext();
check('D: 公開400は「投稿失敗」', t_env.data[1][3] === '投稿失敗', t_env.data[1][3]);

// E: 設定なし／空のキュー
t_reset({}, [T_HEADER, t_row('投稿待ち', '本文')]);
autoPostNext();
check('E: トークン未設定は「投稿失敗(config)」で通信しない', t_env.data[1][3] === '投稿失敗' && t_env.fetches.length === 0 && String(t_env.data[1][11]).indexOf('config') >= 0, t_env.data[1][3] + ' / ' + t_env.data[1][11]);
t_reset({ THREADS_USER_ID: '123', THREADS_ACCESS_TOKEN: 'tok' }, [T_HEADER, t_row('AI承認待ち', '本文')]);
autoPostNext(); autoPostNext();
check('E: 空のキューのメールは1日1回', t_env.mails.filter(function (m) { return m.subject.indexOf('投稿待ちの記事がありません') >= 0; }).length === 1, t_env.mails.length);
check('E: 空のキューでは通信しない', t_env.fetches.length === 0);

// ---------- トークン ----------
var DAY = 86400000;
t_reset({ THREADS_ACCESS_TOKEN: 'old', THREADS_TOKEN_UPDATED: String(Date.now() - 40 * DAY) }, [[]],
  function (url) { return { code: 200, body: { access_token: 'new', expires_in: 5184000 } }; });
refreshThreadsToken();
check('F: 40日前のトークンは更新する', t_env.props.THREADS_ACCESS_TOKEN === 'new' && /grant_type=th_refresh_token/.test(t_env.fetches[0].url), t_env.props.THREADS_ACCESS_TOKEN);
check('F: 更新日時が新しくなる', Date.now() - Number(t_env.props.THREADS_TOKEN_UPDATED) < 60000);
t_reset({ THREADS_ACCESS_TOKEN: 'old', THREADS_TOKEN_UPDATED: String(Date.now() - 5 * DAY) }, [[]]);
refreshThreadsToken();
check('F: 5日前なら更新しない（通信なし）', t_env.fetches.length === 0 && t_env.props.THREADS_ACCESS_TOKEN === 'old');
t_reset({ THREADS_ACCESS_TOKEN: 'old', THREADS_TOKEN_UPDATED: String(Date.now() - 40 * DAY) }, [[]],
  function () { return { code: 400, body: { error: { message: 'expired' } } }; });
refreshThreadsToken(); refreshThreadsToken();
check('F: 更新失敗はメール（1日1回）＆トークンは残す', t_env.mails.length === 1 && t_env.props.THREADS_ACCESS_TOKEN === 'old', t_env.mails.length);
check('F: メールにトークンが入らない', t_env.mails.every(function (m) { return (m.subject + m.body).indexOf('old') < 0 || (m.subject + m.body).indexOf('old') === -1; }));

t_reset({ THREADS_NEW_TOKEN: 'short', THREADS_APP_SECRET: 'sec' }, [[]],
  function (url) {
    if (/access_token\?grant_type=th_exchange_token/.test(url)) return { code: 200, body: { access_token: 'LONG' } };
    if (/\/me\?/.test(url)) return { code: 200, body: { id: '999', username: 'chaplus_days' } };
    throw new Error('unexpected ' + url);
  });
threadsStoreToken();
check('G: 長期トークンに交換して保存', t_env.props.THREADS_ACCESS_TOKEN === 'LONG', JSON.stringify(t_env.props));
check('G: ユーザーIDを保存', t_env.props.THREADS_USER_ID === '999');
check('G: 使い終わった秘密を消す', !('THREADS_NEW_TOKEN' in t_env.props) && !('THREADS_APP_SECRET' in t_env.props), JSON.stringify(Object.keys(t_env.props)));
check('G: アカウント名をログに出す', t_env.logs.some(function (l) { return l.indexOf('@chaplus_days') >= 0; }), t_env.logs);
check('G: 交換リクエストにsecretを使う', /client_secret=sec/.test(t_env.fetches[0].url));
t_reset({ THREADS_NEW_TOKEN: 'already-long' }, [[]], function (url) { if (/\/me\?/.test(url)) return { code: 200, body: { id: '7', username: 'x' } }; throw new Error('unexpected ' + url); });
threadsStoreToken();
check('G2: secretなしならそのまま保存', t_env.props.THREADS_ACCESS_TOKEN === 'already-long' && t_env.fetches.length === 1, JSON.stringify(t_env.props));
t_reset({ THREADS_NEW_TOKEN: 'bad' }, [[]], function () { return { code: 400, body: { error: { message: 'Invalid' } } }; });
threadsStoreToken();
check('G3: アカウント確認に失敗したら保存しない', !('THREADS_ACCESS_TOKEN' in t_env.props) && ('THREADS_NEW_TOKEN' in t_env.props), JSON.stringify(t_env.props));

// ---------- ダッシュボード連携 ----------
t_reset({}, [T_HEADER, t_row('AI承認待ち', 'a'), t_row('承認済み', 'b'), t_row('投稿待ち', 'c'), t_row('投稿失敗', 'd'), t_row('要確認', 'e'), t_row('投稿済み', 'f'), t_row('ボツ', 'g'), t_row('投稿中', 'h')]);
var got = JSON.parse(doGet({}).s);
var stat = got.map(function (r) { return r.status; });
check('H: doGetは必要な状態だけ返す', JSON.stringify(stat) === JSON.stringify(['AI承認待ち', '承認済み', '投稿待ち', '投稿失敗', '要確認', '投稿中']), JSON.stringify(stat));
check('H: 新しい項目(result/postedAt/imageUrl)', 'result' in got[0] && 'postedAt' in got[0] && 'imageUrl' in got[0] && 'imageScene' in got[0]);

t_reset({}, [T_HEADER, t_row('AI承認待ち', '短い'), t_row('AI承認待ち', T_LONG), t_row('投稿済み', 'x'), t_row('投稿失敗', '再承認'), t_row('AI承認待ち', '直す前')]);
var r = JSON.parse(doPost({ postData: { contents: JSON.stringify({ action: 'queue', rowIds: [2, 3, 4, 5, 6, 99], texts: { 6: '直した文' } }) } }).s);
check('I: queue 対象は承認待ちと失敗だけ', JSON.stringify(r.queued) === '[2,5,6]', JSON.stringify(r));
check('I: queue 長すぎ・済み・範囲外は除外', r.skipped.length === 3, JSON.stringify(r.skipped));
check('I: queue で状態が「投稿待ち」に', t_env.data[1][3] === '投稿待ち' && t_env.data[4][3] === '投稿待ち' && t_env.data[2][3] === 'AI承認待ち' && t_env.data[3][3] === '投稿済み');
check('I: queue 時に修正した文を保存', t_env.data[5][1] === '直した文', t_env.data[5][1]);
check('I: queue で失敗メモを消す', t_env.data[4][11] === '');

t_reset({ API_PASSPHRASE: 'himitsu' }, [T_HEADER, t_row('AI承認待ち', '短い')]);
var bad = JSON.parse(doPost({ postData: { contents: JSON.stringify({ action: 'queue', rowIds: [2] }) } }).s);
check('J: 合言葉なしは拒否', bad.error && t_env.data[1][3] === 'AI承認待ち', JSON.stringify(bad));
var bad2 = JSON.parse(doPost({ postData: { contents: JSON.stringify({ action: 'update', rowId: 2, snsText: '改ざん', status: '投稿待ち', pass: 'wrong' }) } }).s);
check('J: 合言葉が違うupdateも拒否（改ざん防止）', bad2.error && t_env.data[1][1] === '短い' && t_env.data[1][3] === 'AI承認待ち', JSON.stringify(bad2) + t_env.data[1][1]);
var good = JSON.parse(doPost({ postData: { contents: JSON.stringify({ action: 'queue', rowIds: [2], pass: 'himitsu' }) } }).s);
check('J: 合言葉が合えば受け付ける', good.success && t_env.data[1][3] === '投稿待ち', JSON.stringify(good));

t_reset({}, [T_HEADER, t_row('AI承認待ち', '旧文')]);
var up = JSON.parse(doPost({ postData: { contents: JSON.stringify({ action: 'update', rowId: 2, snsText: '新文', status: 'ボツ' }) } }).s);
check('K: 既存のupdateは合言葉なしでも動く（未設定時）', up.success && t_env.data[1][1] === '新文' && t_env.data[1][3] === 'ボツ', JSON.stringify(up));

// ---------- 記事づくり ----------
function t_gemini(list) {
  var n = 0;
  return function (url, opts) {
    if (/generativelanguage/.test(url)) {
      var body = list[Math.min(n, list.length - 1)]; n++;
      return { code: 200, body: { candidates: [{ content: { parts: [{ text: typeof body === 'string' ? body : JSON.stringify(body) }] } }] } };
    }
    throw new Error('unexpected ' + url);
  };
}
var epBad = { target_members: 'Jimin & V', episode_summary: '題名X', relation_type: '補い合う', relation_word: 'キャッチ', sns_post_text: 'ジミンはKIN 242。', image_scene: '人物Aが…', image_emotion: '安心感' };
var epGood = Object.assign({}, epBad, { sns_post_text: 'ジミンはKIN 173、VはKIN 251。' });
t_reset({ GEMINI_API_KEY: 'gk' }, [T_HEADER, t_row('AI承認待ち', 'x', { title: '前の題名' })], t_gemini([epBad, epGood]));
runAutonomousAgent();
check('L: KIN不一致→作り直して正しいものを追加', t_env.data.length === 3 && String(t_env.data[2][1]).indexOf('KIN 173') >= 0, t_env.data.length + ' / ' + JSON.stringify(t_env.logs));
check('L: 追加行に画像用の列(I,J)が入る', t_env.data[2][8] === '人物Aが…' && t_env.data[2][9] === '安心感' && t_env.data[2][3] === 'AI承認待ち', JSON.stringify(t_env.data[2]));
var secondReq = JSON.parse(t_env.fetches[1].opts.payload).contents[0].parts[0].text;
check('L: 2回目の依頼に「前回の問題点」が入る', secondReq.indexOf('表にないKIN番号（242）') >= 0);
check('L: 依頼に最近の題名が入る', secondReq.indexOf('- 前の題名') >= 0);
check('L: 問題なしの文は短縮の追加通信をしない（通信2回）', t_env.fetches.length === 2, t_env.fetches.length);
check('L: 通信URLにキーが付くがログに出ない', t_env.fetches[0].url.indexOf('key=gk') >= 0 && t_env.logs.join('\n').indexOf('gk') < 0, t_env.logs);

t_reset({ GEMINI_API_KEY: 'gk' }, [T_HEADER], t_gemini([epBad]));
runAutonomousAgent();
check('M: 3回とも不一致なら追加しない', t_env.data.length === 1 && t_env.logs.some(function (l) { return l.indexOf('追加しません') >= 0; }), t_env.data.length + JSON.stringify(t_env.logs));

t_reset({}, [T_HEADER], t_gemini([epGood]));
runAutonomousAgent();
check('N: GEMINI_API_KEY未設定は分かりやすいエラー', t_env.data.length === 1 && t_env.logs.some(function (l) { return l.indexOf('GEMINI_API_KEY') >= 0; }), JSON.stringify(t_env.logs));

t_reset({ GEMINI_API_KEY: 'gk' }, [T_HEADER, t_row('AI承認待ち', 'x', { title: '題名X' })], t_gemini([epGood, Object.assign({}, epGood, { episode_summary: '題名Y' })]));
runAutonomousAgent();
check('O: 最近と同じ題名は避けて作り直す', t_env.data.length === 3 && t_env.data[2][5] === '題名Y', t_env.data.length + ' / ' + (t_env.data[2] && t_env.data[2][5]));

// 長すぎる文はAIに短縮を頼み、直ったら採用する
var longEp = Object.assign({}, epGood, { sns_post_text: 'KIN 173 ' + new Array(480).join('あ') });
var calls = 0;
t_reset({ GEMINI_API_KEY: 'gk' }, [T_HEADER], function (url, opts) {
  calls++;
  var prompt = JSON.parse(opts.payload).contents[0].parts[0].text;
  var text = /次の投稿文を/.test(prompt) ? 'ジミンはKIN 173、VはKIN 251。短くしました。' : JSON.stringify(longEp);
  return { code: 200, body: { candidates: [{ content: { parts: [{ text: text }] } }] } };
});
runAutonomousAgent();
check('P: 長い文は短縮を頼んで採用', t_env.data.length === 2 && String(t_env.data[1][1]).indexOf('短くしました') >= 0, t_env.data.length + JSON.stringify(t_env.logs));

// ---------- KINが違う記事は予約も投稿もできない ----------
check('S: 理由(空/長すぎ/KIN違い/正常)', postBlockReason_('', 'Jimin & V') && postBlockReason_(T_LONG, 'Jimin & V') && postBlockReason_('KIN 242', 'Jimin & V').indexOf('242') >= 0 && postBlockReason_('KIN 173とKIN251', 'Jimin & V') === '' && postBlockReason_('数字なし', 'Jimin & V') === '');
check('S: メンバーが読めない時はKINを判定しない', postBlockReason_('KIN 242', 'だれか & だれか') === '');
t_reset({}, [T_HEADER, t_row('AI承認待ち', 'ジミンはKIN 242'), t_row('未承認', 'ジミンはKIN 173')]);
var rq = JSON.parse(doPost({ postData: { contents: JSON.stringify({ action: 'queue', rowIds: [2, 3] }) } }).s);
check('S: queue はKIN違いを除外し理由を返す', JSON.stringify(rq.queued) === '[3]' && rq.skipped[0].reason.indexOf('242') >= 0 && t_env.data[1][3] === 'AI承認待ち', JSON.stringify(rq));
check('S: 旧「未承認」(上書き保存した行)も予約できる', t_env.data[2][3] === '投稿待ち', t_env.data[2][3]);
t_reset({ THREADS_USER_ID: '123', THREADS_ACCESS_TOKEN: 'tok' }, [T_HEADER, t_row('投稿待ち', 'ジミンはKIN 242'), t_row('投稿待ち', 'ジミンはKIN 173')], t_threadsOk);
autoPostNext();
check('S: シートに手で予約されたKIN違いは投稿しない', t_env.data[1][3] === '投稿失敗' && t_env.data[2][3] === '投稿済み' && t_env.fetches[0].opts.payload.text === 'ジミンはKIN 173', t_env.data[1][3] + '/' + t_env.data[2][3]);

// ---------- トリガー ----------
t_reset({}, [[]]);
t_env.triggers = [t_trig('runAutonomousAgent'), t_trig('runAutonomousAgent'), t_trig('someOtherFunction')];
setupTriggers();
var fns = t_env.triggers.map(function (t) { return t.getHandlerFunction(); });
check('Q: 既存の管理対象トリガーを消して作り直す', fns.filter(function (f) { return f === 'runAutonomousAgent'; }).length === 4, JSON.stringify(fns));
check('Q: 投稿は1日4回', fns.filter(function (f) { return f === 'autoPostNext'; }).length === 4);
check('Q: トークン更新は1回', fns.filter(function (f) { return f === 'refreshThreadsToken'; }).length === 1);
check('Q: 関係ないトリガーは残す', fns.indexOf('someOtherFunction') >= 0);
var slots = t_env.created.filter(function (c) { return c.fn === 'autoPostNext'; }).map(function (c) { return c.h + ':' + c.m; });
check('Q: 投稿時刻が 8:00/12:00/18:00/21:30', JSON.stringify(slots) === '["8:0","12:0","18:0","21:30"]', JSON.stringify(slots));
check('Q: nearMinuteは0/15/30/45のみ', t_env.created.every(function (c) { return [0, 15, 30, 45].indexOf(c.m) >= 0; }));

// ---------- Make予備ルート ----------
t_reset({}, [[]], function (url) { if (/hook\.us2\.make\.com/.test(url)) return { code: 200, body: 'Accepted' }; throw new Error('unexpected'); });
var mk = postViaMake_('本文', 'https://x/y.png');
check('R: Make予備ルート', mk.ok && JSON.parse(t_env.fetches[0].opts.payload).imageUrl === 'https://x/y.png', JSON.stringify(mk));
check('R: POST_MODEの初期値は threads', POST_MODE === 'threads');
} catch (e) {
  t_results.push({ name: 'テスト自体が例外で止まった', pass: false, detail: e.stack || String(e) });
}
document.addEventListener('DOMContentLoaded', function () {});
var out = document.createElement('pre'); out.id = 'OUT';
out.textContent = '@@' + JSON.stringify(t_results) + '@@';
document.body.appendChild(out);
