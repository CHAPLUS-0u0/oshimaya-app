// ==========================================
// 【推しマヤ完全自動エージェント ＋ ダッシュボード連携 ＋ Threads自動投稿】
// ・毎日、Gemini AIがマヤ暦考察の記事を自動で書いてスプレッドシートに追加
// ・承認済み（投稿待ち）の記事を、決まった時間にThreadsへ自動投稿
// ・結果（投稿済み／失敗）をスプレッドシートに書き戻し、失敗したらメールで通知
//
// ★このファイルにはパスワード類（APIキー・トークン）を書かないこと。
//   GASエディタの「プロジェクトの設定」→「スクリプト プロパティ」に入れる。
//   （このファイルを丸ごと貼り替えても、プロパティは消えないので安全）
//   必要なプロパティ：
//     GEMINI_API_KEY        … Gemini APIキー（必須）
//     THREADS_NEW_TOKEN     … Threadsのアクセストークン（初回だけ。threadsStoreToken() が使って消す）
//     THREADS_APP_SECRET    … ThreadsアプリのApp Secret（短期トークンを交換する時だけ。使い終わると消える）
//     API_PASSPHRASE        … （任意）設定すると、ダッシュボードからの書き込みに合言葉が必要になる
//     ALERT_EMAIL           … （任意）通知メールの宛先。未設定なら、このスクリプトの持ち主
// ==========================================

const SHEET_NAME = 'シート1'; // ※実際のシート名に合わせて変更してください！

// ★★★ DriveフォルダとMakeのURL（Make経由の予備ルート用） ★★★
const IMAGE_FOLDER_ID = "1UEbbuc3K_iDTFnBBQo41MICXtqmRpMUp";
const MAKE_WEBHOOK_URL = "https://hook.us2.make.com/0scht9wj1pzlnkjj9llwo9n4y53wpj9j";

// 投稿のしかた： 'threads' = ThreadsのAPIへ直接 ／ 'make' = Make→Buffer経由（予備）
const POST_MODE = 'threads';

// Threadsは1投稿500文字まで（絵文字は、バイト数で数えられて長くなる）
const THREADS_LIMIT = 500;
// 記事を作る時の目標。数え方のズレに備えて少し余裕を持たせた上限
const POST_MAX_LENGTH = 450;

const THREADS_HOST = 'https://graph.threads.com'; // 公式ドキュメント記載のホスト
const THREADS_VERSION = 'v1.0';

// 自動投稿の時刻（スクリプトのタイムゾーン基準。nearMinuteは0/15/30/45のみ）
const POST_SLOTS = [{ h: 8, m: 0 }, { h: 12, m: 0 }, { h: 18, m: 0 }, { h: 21, m: 30 }];
// 記事を自動で作る時刻（1回につき1記事）
const GEN_SLOTS = [{ h: 2, m: 0 }, { h: 3, m: 0 }, { h: 4, m: 0 }, { h: 5, m: 0 }];
// 投稿待ちがこの件数を下回ったら「承認してね」とメールする
const QUEUE_LOW = 8;

// スプレッドシートの列（A=1）
const COL = {
  DATE: 1, TEXT: 2, MEMBERS: 3, STATUS: 4, SNS: 5, TITLE: 6, REL_TYPE: 7, REL_WORD: 8,
  SCENE: 9, EMOTION: 10, POSTED_AT: 11, RESULT: 12, IMAGE_URL: 13
};
const COL_COUNT = 13;

// 状態（D列）
const ST = {
  WAIT_REVIEW: 'AI承認待ち', WAIT_REVIEW_OLD: '未承認', APPROVED_LEGACY: '承認済み', QUEUED: '投稿待ち', POSTING: '投稿中',
  POSTED: '投稿済み', FAILED: '投稿失敗', CHECK: '要確認', BOTU: 'ボツ'
};

// サイト（script.js の oshiData）と同じ数値。記事に書くKINは必ずこの値にそろえる
const MEMBER_KIN = { "RM": 37, "Jin": 170, "Suga": 5, "J-Hope": 91, "Jimin": 173, "V": 251, "Jungkook": 81 };
const SEAL_NAMES = ["赤い龍", "白い風", "青い夜", "黄色い種", "赤い蛇", "白い世界の橋渡し", "青い手", "黄色い星", "赤い月", "白い犬", "青い猿", "黄色い人", "赤い空歩く人", "白い魔法使い", "青い鷲", "黄色い戦士", "赤い地球", "白い鏡", "青い嵐", "黄色い太陽"];


// ==========================================
// 共通ヘルパー
// ==========================================
function prop_(name) {
  return PropertiesService.getScriptProperties().getProperty(name);
}

function getSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  return ss.getSheetByName(SHEET_NAME) || ss.getActiveSheet();
}

function getGeminiKey_() {
  const key = prop_('GEMINI_API_KEY');
  if (!key) {
    throw new Error('GEMINI_API_KEY がスクリプト プロパティに未設定です（プロジェクトの設定→スクリプト プロパティ）');
  }
  return key;
}

function kinInfo_(kin) {
  const seal = (kin % 20) || 20;
  const tone = (kin % 13) || 13;
  return { kin: kin, seal: SEAL_NAMES[seal - 1], tone: tone };
}

// Threadsの文字数（絵文字はUTF-8のバイト数で数えられるため、多めに見積もる）
function countThreadsLength_(text) {
  let n = 0;
  for (const ch of String(text || '')) {
    const cp = ch.codePointAt(0);
    if (cp >= 0x1F000) n += 4;                                   // 😀など
    else if ((cp >= 0x2600 && cp <= 0x27BF) || cp === 0x2B50 || cp === 0x2764) n += 3; // ✨♡☀など
    else if (cp === 0xFE0F || cp === 0x200D) n += 3;             // 絵文字の結合文字
    else n += 1;
  }
  return n;
}

function nowString_() {
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy/MM/dd HH:mm');
}

function notify_(subject, body) {
  try {
    const to = prop_('ALERT_EMAIL') || Session.getEffectiveUser().getEmail();
    MailApp.sendEmail(to, '[推しマヤ] ' + subject, body);
  } catch (e) {
    Logger.log('通知メールを送れませんでした: ' + e.message);
  }
}

// 同じ種類の通知は1日1回まで
function notifyOnce_(key, subject, body) {
  const props = PropertiesService.getScriptProperties();
  const today = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyyMMdd');
  if (props.getProperty('NOTIFIED_' + key) === today) return;
  notify_(subject, body);
  props.setProperty('NOTIFIED_' + key, today);
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}


// ==========================================
// Gemini（記事の自動生成）
// ==========================================
function callGemini_(prompt, jsonMode) {
  const url = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=" + getGeminiKey_();
  const generationConfig = { "temperature": jsonMode ? 0.9 : 0.5 };
  if (jsonMode) generationConfig.responseMimeType = "application/json";
  const options = {
    "method": "post",
    "contentType": "application/json",
    "payload": JSON.stringify({ "contents": [{ "parts": [{ "text": prompt }] }], "generationConfig": generationConfig }),
    "muteHttpExceptions": true
  };

  // 混雑エラー対策で最大3回リトライする
  const maxRetries = 3;
  for (let i = 0; i < maxRetries; i++) {
    try {
      const result = JSON.parse(UrlFetchApp.fetch(url, options).getContentText());
      if (result.error) throw new Error(result.error.message);
      return result.candidates[0].content.parts[0].text;
    } catch (err) {
      Logger.log("API呼び出し失敗 (" + (i + 1) + "回目): " + err.message);
      if (i < maxRetries - 1) {
        Utilities.sleep(5000);
      } else {
        throw new Error("Gemini API Error: " + err.message);
      }
    }
  }
}

function getRecentTitles_(sheet, n) {
  const last = sheet.getLastRow();
  if (last < 2) return [];
  const start = Math.max(2, last - n + 1);
  const vals = sheet.getRange(start, COL.TITLE, last - start + 1, 1).getValues();
  return vals.map(function (r) { return String(r[0] || '').trim(); }).filter(function (t) { return t; });
}

function buildGeneratorPrompt_(recentTitles, problemHint) {
  const kinLines = Object.keys(MEMBER_KIN).map(function (name) {
    const k = kinInfo_(MEMBER_KIN[name]);
    return name + "：KIN " + k.kin + "（" + k.seal + " × 音" + k.tone + "）";
  }).join("\n");
  const recent = recentTitles.length
    ? "\n【最近扱ったエピソード（同じ出来事・同じ場面は選ばないこと）】\n" + recentTitles.map(function (t) { return "- " + t; }).join("\n") + "\n"
    : "";
  const hint = problemHint ? "\n【前回の問題点（今回は必ず直すこと）】\n" + problemHint + "\n" : "";

  return `
あなたはBTSを深く愛する大人世代のARMYであり、マヤ暦（ツォルキン暦）の知識を使って彼らの魅力を探求している「chaplusちゃみん」です。
毎日SNSをパトロールして、ファンの間で話題になる「BTSメンバー同士の尊い絡み（ケミの伝説エピソード）」をピックアップし、マヤ暦で考察してください。

【出力するエピソードの条件】
- ARMYの間で語り継がれている尊いシーンやエピソードを、毎回「完全にランダム」かつ「マイナーなものも含めて」1つ選ぶこと。
- ※重要※ 毎回同じエピソードばかりにならないよう、メンバーの組み合わせ（クオズ、グクテテ、ナムジン、ソプ、SIN、ミニモニ、クサズなど）や、選ぶエピソード（ライブでの出来事、Run BTS!のワンシーン、IN THE SOOPでの何気ない会話、昔の喧嘩エピソードなど）を多岐にわたって散らしてください。
- ※厳守※ 「餃子事件」などのあまりにも有名すぎるエピソードは絶対に選ばないでください。もっとマニアックでディープなエピソードを発掘してください。
- 登場するメンバー2人の名前を「RM, Jin, Suga, J-Hope, Jimin, V, Jungkook」のいずれかの表記で正確に明記すること（例: "Jimin & V"）。
- ※事実の確認※ エピソードの出典（番組名・シーズン・回）は、確実に覚えているものだけを書くこと。曖昧な場合は、出典を断定せずに「あのシーン」のようにぼかすこと。
- マヤ暦の「KIN」「太陽の紋章」「音」の用語を自然に交えて考察すること。
- ※数値の厳守※ KIN・太陽の紋章・音の数値は、下の表の値だけを、一字も変えずに使うこと。表にない数値（ガイドキン、神秘キンなどの計算結果や、生年月日からの独自計算）は書かないこと。
- 語り口調は「このエピソードを見ていたら、ふとこんな風に思ったんですよね…」というように、一人のファンとして自然に考察をシェアするトーンにしてください。
- 全体的に、絵文字は控えめにし、知性と大人の余裕を感じさせる「上品で落ち着いたトーン」で執筆すること。
- ※禁止事項※ 「今回は〇〇について」「鑑定士の〇〇です」「自己紹介」などの定型的な挨拶は一切含めないでください。いきなり本題（エピソードの振り返りや考察）から自然に入ってください。

【マヤ暦の数値（この値だけを使うこと）】
${kinLines}
${recent}${hint}
以下のJSONフォーマットのみを出力してください（最初の { から最後の } まで。絶対に \`\`\`json などのMarkdownブロック記号をつけないでください）。

{
  "target_members": "（例: Jimin & V）",
  "episode_summary": "（画像生成用のタイトルとして15文字前後で短くキャッチーに。例：IN THE SOOPでのあの夜）",
  "relation_type": "（例：補い合う、惹かれ合う、似た者同士、刺激し合う、自由×見守る、正反対、など二人の関係を表す短い分類）",
  "relation_word": "（例：自然と支え合う2人、静と動の名コンビなど12〜15文字程度の関係性キャッチコピー）",
  "sns_post_text": "（※ハッシュタグ込みで必ず400文字以内に収めること。ThreadsやXにそのまま投稿する文章。過度な感嘆符や絵文字は避け、推しへの深い愛とマヤ暦の神秘性をしっとりと語る、大人向けで落ち着いたトーンの考察文。ハッシュタグも含む）",
  "image_scene": "（画像生成AIに渡す場面の描写。上のエピソードから『絵になる具体的な行動の一瞬』を1つだけ選び、2人の距離・視線・体の向き・手の位置・表情・場所・光を、人物名は使わず『人物A』『人物B』で描写する。人物Aはtarget_membersの1人目、人物Bは2人目。実際にあったシーンに基づき、100〜150文字。画像に入れる文字やセリフは含めない）",
  "image_emotion": "（その場面で最も表現したい感情を一言で。例：安心感、信頼、共鳴、刺激、憧れ、無邪気さ、緊張感）"
}
    `;
}

// 2人のメンバー名を取り出す（"Jimin & V" → ["Jimin","V"]）。不正なら null
function parseMembers_(str) {
  const parts = String(str || '').split('&').map(function (s) { return s.trim(); });
  if (parts.length !== 2 || parts[0] === parts[1]) return null;
  if (!(parts[0] in MEMBER_KIN) || !(parts[1] in MEMBER_KIN)) return null;
  return parts;
}

// 文中の「KIN 123」のうち、2人のメンバーの値ではない番号を返す（空配列＝問題なし）
function findBadKin_(text, members) {
  const allowed = members.map(function (m) { return MEMBER_KIN[m]; });
  const bad = [];
  const re = /KIN\s*[:：]?\s*(\d{1,3})/gi;
  let m;
  while ((m = re.exec(String(text || ''))) !== null) {
    const n = Number(m[1]);
    if (allowed.indexOf(n) < 0 && bad.indexOf(n) < 0) bad.push(n);
  }
  return bad;
}

// 投稿してはいけない理由を返す（空文字＝投稿してよい）
function postBlockReason_(text, membersStr) {
  if (!text) return '投稿文が空です';
  const len = countThreadsLength_(text);
  if (len > THREADS_LIMIT) return '文字数オーバー（' + len + '文字／上限' + THREADS_LIMIT + '）';
  const members = parseMembers_(membersStr);
  if (members) {
    const bad = findBadKin_(text, members);
    if (bad.length) return 'KINが表と違います（' + bad.join(', ') + '）';
  }
  return '';
}

// 記事の問題点を調べる（空配列＝問題なし）
function validateEpisode_(ep, recentTitles) {
  const problems = [];
  const members = parseMembers_(ep.target_members);
  if (!members) {
    problems.push('target_members が「メンバー名 & メンバー名」の形（RM, Jin, Suga, J-Hope, Jimin, V, Jungkook）になっていない');
  }
  if (!ep.sns_post_text || !ep.episode_summary) {
    problems.push('sns_post_text または episode_summary が空');
  }
  if (members && ep.sns_post_text) {
    const bad = findBadKin_(String(ep.sns_post_text) + ' ' + String(ep.image_scene || ''), members);
    if (bad.length) {
      problems.push('表にないKIN番号（' + bad.join(', ') + '）が書かれている。' + members.map(function (x) { return x + 'は KIN ' + MEMBER_KIN[x]; }).join('、') + ' だけを使うこと');
    }
  }
  if (ep.sns_post_text && countThreadsLength_(ep.sns_post_text) > THREADS_LIMIT) {
    problems.push('投稿文が' + THREADS_LIMIT + '文字（絵文字は多めに換算）を超えている');
  }
  if (ep.episode_summary && recentTitles.indexOf(String(ep.episode_summary).trim()) >= 0) {
    problems.push('題名が最近の記事と同じ（別のエピソードを選ぶこと）');
  }
  return problems;
}

function runAutonomousAgent() {
  try {
    const sheet = getSheet_();
    const recentTitles = getRecentTitles_(sheet, 60);

    let parsed = null;
    let hint = '';
    for (let attempt = 1; attempt <= 3; attempt++) {
      let ep = null;
      try {
        let out = callGemini_(buildGeneratorPrompt_(recentTitles, hint), true);
        out = out.replace(/```json/g, "").replace(/```/g, "").trim();
        ep = JSON.parse(out);
      } catch (err) {
        hint = '前回は出力をJSONとして読めなかった。JSONだけを出力すること。';
        Logger.log('生成結果を読めませんでした (' + attempt + '回目): ' + err.message);
        continue;
      }

      // 投稿文がThreadsの文字数上限を超えていたら、AIに短くし直してもらう
      ep.sns_post_text = fitToPostLimit(ep.sns_post_text);

      const problems = validateEpisode_(ep, recentTitles);
      if (problems.length === 0) { parsed = ep; break; }
      hint = problems.join('\n');
      Logger.log('検証NG (' + attempt + '回目): ' + hint.replace(/\n/g, ' / '));
    }
    if (!parsed) {
      Logger.log('3回試しても条件を満たす記事ができなかったため、今回は追加しません。');
      return;
    }

    const scheduleDate = new Date();
    scheduleDate.setDate(scheduleDate.getDate() + 3);
    const formattedDate = Utilities.formatDate(scheduleDate, Session.getScriptTimeZone(), "yyyy/MM/dd 20:00");

    sheet.appendRow([
      formattedDate,                        // A列: 予約日時
      parsed.sns_post_text,                 // B列: 投稿文（SNS用）
      parsed.target_members,                // C列: 対象メンバー (Jimin & Vなど)
      ST.WAIT_REVIEW,                       // D列: ステータス
      "Threads",                            // E列: SNS
      parsed.episode_summary,               // F列: タイトル（ダッシュボードの画像生成用）
      parsed.relation_type || "",           // G列: 関係性タイプ
      parsed.relation_word || "",           // H列: 関係性キャッチコピー
      parsed.image_scene || "",             // I列: 画像用の場面描写（画像プロンプトの「行動・エピソード」に入る）
      parsed.image_emotion || ""            // J列: 画像で表現したい感情
    ]);

    Logger.log("成功！AIが記事を執筆し、スプレッドシートに追加しました。");

  } catch (e) {
    Logger.log("エラーが発生しました: " + e.toString());
  }
}

// 投稿文を POST_MAX_LENGTH 文字以内に収める（収まらなければ切らずに、そのまま返す）
function fitToPostLimit(text) {
  text = String(text || "").trim();

  // AIは文字数を数えるのが苦手なので、超えていたら「短くして」と頼み直す（最大2回）
  for (let attempt = 0; attempt < 2 && countThreadsLength_(text) > POST_MAX_LENGTH; attempt++) {
    try {
      const rewritePrompt =
        "次の投稿文を、意味・口調・雰囲気を保ったまま、ハッシュタグも含めて" + POST_MAX_LENGTH + "文字以内に短くしてください。" +
        "KINなどの数値は一字も変えないでください。" +
        "現在は" + text.length + "文字です。前置きや説明は書かず、書き直した投稿文だけを出力してください。\n\n" + text;
      const shortened = callGemini_(rewritePrompt, false).trim();
      if (shortened) text = shortened;
    } catch (err) {
      Logger.log("短縮リトライ失敗 (" + (attempt + 1) + "回目): " + err.message);
      break;
    }
  }

  // それでも長い場合は、文章を読めなくなるので切らずにそのまま返す（後の検証で弾かれる）
  if (countThreadsLength_(text) > POST_MAX_LENGTH) {
    Logger.log("警告：投稿文が上限(" + POST_MAX_LENGTH + "文字)を超えています。");
  }
  return text;
}


// ==========================================
// Threads自動投稿（ThreadsのAPIへ直接）
// ==========================================
function threadsUrl_(path) {
  return THREADS_HOST + '/' + THREADS_VERSION + '/' + path;
}

// 初回だけ：THREADS_NEW_TOKEN を使えるトークンにして保存し、アカウントを確認する
//  ・THREADS_APP_SECRET もあれば、短期トークン→長期トークン(60日)に交換する
//  ・使い終わった THREADS_NEW_TOKEN と THREADS_APP_SECRET は、プロパティから消す
function threadsStoreToken() {
  const props = PropertiesService.getScriptProperties();
  let token = props.getProperty('THREADS_NEW_TOKEN');
  if (!token) { Logger.log('THREADS_NEW_TOKEN がスクリプト プロパティにありません。'); return; }

  const secret = props.getProperty('THREADS_APP_SECRET');
  if (secret) {
    const res = UrlFetchApp.fetch(
      THREADS_HOST + '/access_token?grant_type=th_exchange_token&client_secret=' + encodeURIComponent(secret) +
      '&access_token=' + encodeURIComponent(token), { muteHttpExceptions: true });
    const data = JSON.parse(res.getContentText());
    if (res.getResponseCode() !== 200 || !data.access_token) {
      Logger.log('長期トークンへの交換に失敗: ' + ((data.error && data.error.message) || res.getResponseCode()));
      return;
    }
    token = data.access_token;
  }

  const me = UrlFetchApp.fetch(threadsUrl_('me?fields=id,username&access_token=' + encodeURIComponent(token)), { muteHttpExceptions: true });
  const meData = JSON.parse(me.getContentText());
  if (me.getResponseCode() !== 200 || !meData.id) {
    Logger.log('アカウント確認に失敗: ' + ((meData.error && meData.error.message) || me.getResponseCode()));
    return;
  }

  props.setProperty('THREADS_ACCESS_TOKEN', token);
  props.setProperty('THREADS_USER_ID', String(meData.id));
  props.setProperty('THREADS_TOKEN_UPDATED', String(Date.now()));
  props.deleteProperty('THREADS_NEW_TOKEN');
  props.deleteProperty('THREADS_APP_SECRET');
  Logger.log('保存しました。接続したアカウント: @' + meData.username + '（想定と違う場合は、トークンを取り直してください）');
}

// 接続の確認だけ（投稿はしない）
function threadsConnectTest() {
  const token = prop_('THREADS_ACCESS_TOKEN');
  if (!token) { Logger.log('トークン未設定です。先に threadsStoreToken() を実行してください。'); return; }
  const me = UrlFetchApp.fetch(threadsUrl_('me?fields=id,username&access_token=' + encodeURIComponent(token)), { muteHttpExceptions: true });
  const d = JSON.parse(me.getContentText());
  if (me.getResponseCode() === 200 && d.id) {
    const ageDays = Math.floor((Date.now() - Number(prop_('THREADS_TOKEN_UPDATED') || 0)) / 86400000);
    Logger.log('接続OK：@' + d.username + '（トークン取得から' + ageDays + '日）');
  } else {
    Logger.log('接続NG：' + ((d.error && d.error.message) || me.getResponseCode()));
  }
}

// トークンの自動更新（毎日1回動かす。30日以上たっていたら更新して、また60日使えるようにする）
function refreshThreadsToken() {
  const props = PropertiesService.getScriptProperties();
  const token = props.getProperty('THREADS_ACCESS_TOKEN');
  if (!token) return;
  const updated = Number(props.getProperty('THREADS_TOKEN_UPDATED') || 0);
  const ageDays = (Date.now() - updated) / 86400000;
  if (updated && ageDays < 30) return;

  try {
    const res = UrlFetchApp.fetch(
      THREADS_HOST + '/refresh_access_token?grant_type=th_refresh_token&access_token=' + encodeURIComponent(token),
      { muteHttpExceptions: true });
    const data = JSON.parse(res.getContentText());
    if (res.getResponseCode() === 200 && data.access_token) {
      props.setProperty('THREADS_ACCESS_TOKEN', data.access_token);
      props.setProperty('THREADS_TOKEN_UPDATED', String(Date.now()));
      Logger.log('Threadsのトークンを更新しました。');
    } else {
      const msg = (data.error && data.error.message) || res.getResponseCode();
      Logger.log('トークン更新に失敗: ' + msg);
      notifyOnce_('token-refresh', 'Threadsのトークン更新に失敗しました',
        'トークンの更新に失敗しました。60日で期限が切れると自動投稿が止まります。\n理由: ' + msg +
        '\n\n対処: Meta for Developersでトークンを取り直し、スクリプト プロパティの THREADS_NEW_TOKEN に入れて threadsStoreToken() を実行してください。');
    }
  } catch (err) {
    Logger.log('トークン更新で通信エラー: ' + err.message);
  }
}

// 1件を投稿する。戻り値：{ ok, id, stage, error, ambiguous }
//  ambiguous=true は「公開できたか分からない」状態（二重投稿を避けるため、自動では再試行しない）
function threadsPublish_(text, imageUrl) {
  const uid = prop_('THREADS_USER_ID');
  const token = prop_('THREADS_ACCESS_TOKEN');
  if (!uid || !token) {
    return { ok: false, stage: 'config', error: 'THREADS_USER_ID / THREADS_ACCESS_TOKEN が未設定です' };
  }

  // 1) 投稿の「箱」を作る
  const payload = { media_type: imageUrl ? 'IMAGE' : 'TEXT', text: text, access_token: token };
  if (imageUrl) payload.image_url = imageUrl;
  let created;
  try {
    const res = UrlFetchApp.fetch(threadsUrl_(uid + '/threads'), { method: 'post', payload: payload, muteHttpExceptions: true });
    created = { code: res.getResponseCode(), data: JSON.parse(res.getContentText()) };
  } catch (err) {
    return { ok: false, stage: 'create', error: '通信エラー: ' + err.message };
  }
  if (created.code !== 200 || !created.data.id) {
    return { ok: false, stage: 'create', error: (created.data.error && created.data.error.message) || ('HTTP ' + created.code) };
  }

  // 2) 処理が終わるのを待つ（画像は公式の目安どおり約30秒、文章は短くてよい）
  Utilities.sleep(imageUrl ? 30000 : 5000);

  // 3) 公開する
  try {
    const res = UrlFetchApp.fetch(threadsUrl_(uid + '/threads_publish'), {
      method: 'post', payload: { creation_id: created.data.id, access_token: token }, muteHttpExceptions: true
    });
    const code = res.getResponseCode();
    const data = JSON.parse(res.getContentText());
    if (code === 200 && data.id) return { ok: true, id: String(data.id) };
    const msg = (data.error && data.error.message) || ('HTTP ' + code);
    // 5xx は、公開されたか不明なので「要確認」扱いにする
    return { ok: false, stage: 'publish', error: msg, ambiguous: code >= 500 };
  } catch (err) {
    return { ok: false, stage: 'publish', error: '通信エラー: ' + err.message, ambiguous: true };
  }
}

// Make→Buffer経由の予備ルート（POST_MODE='make' の時だけ使う）
function postViaMake_(text, imageUrl) {
  try {
    const res = UrlFetchApp.fetch(MAKE_WEBHOOK_URL, {
      method: "post", contentType: "application/json",
      payload: JSON.stringify({ text: text, imageUrl: imageUrl || "", scheduleTime: new Date().toISOString() }),
      muteHttpExceptions: true
    });
    const code = res.getResponseCode();
    // Makeに渡せたことしか分からない（実際の投稿結果はMakeの履歴で確認）
    return code >= 200 && code < 300 ? { ok: true, id: 'make' } : { ok: false, stage: 'make', error: 'HTTP ' + code };
  } catch (err) {
    return { ok: false, stage: 'make', error: '通信エラー: ' + err.message, ambiguous: true };
  }
}

// 時間になったら呼ばれる：投稿待ちの先頭の1件を投稿する
function autoPostNext() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) { Logger.log('別の投稿処理が動いているため、今回はスキップします。'); return; }
  try {
    const sheet = getSheet_();
    const last = sheet.getLastRow();
    if (last < 2) return;
    const values = sheet.getRange(1, 1, last, COL_COUNT).getValues();

    const queued = [];
    for (let i = 0; i < values.length; i++) {
      if (String(values[i][COL.STATUS - 1]).trim() === ST.QUEUED) queued.push(i);
    }
    if (queued.length === 0) {
      notifyOnce_('queue-empty', '投稿待ちの記事がありません',
        '投稿の時間になりましたが、投稿待ちの記事が0件でした。ダッシュボードで記事を承認してください。');
      return;
    }

    for (let q = 0; q < queued.length; q++) {
      const idx = queued[q];
      const row = idx + 1;
      const text = String(values[idx][COL.TEXT - 1] || '').trim();
      const imageUrl = String(values[idx][COL.IMAGE_URL - 1] || '').trim();
      const title = String(values[idx][COL.TITLE - 1] || '');

      // 投稿前のチェック：投稿できない記事は失敗にして、次の記事へ進む
      const reason = postBlockReason_(text, values[idx][COL.MEMBERS - 1]);
      if (reason) {
        sheet.getRange(row, COL.STATUS).setValue(ST.FAILED);
        sheet.getRange(row, COL.RESULT).setValue(reason);
        notify_('投稿できない記事がありました（行' + row + '）', '行' + row + '「' + title + '」: ' + reason + '\nダッシュボードで直してから、もう一度承認してください。');
        continue;
      }

      // 二重投稿を防ぐため、先に「投稿中」にしてから送る
      sheet.getRange(row, COL.STATUS).setValue(ST.POSTING);
      SpreadsheetApp.flush();

      const result = (POST_MODE === 'make') ? postViaMake_(text, imageUrl) : threadsPublish_(text, imageUrl);

      if (result.ok) {
        sheet.getRange(row, COL.STATUS).setValue(ST.POSTED);
        sheet.getRange(row, COL.POSTED_AT).setValue(nowString_());
        sheet.getRange(row, COL.RESULT).setValue('投稿ID: ' + result.id);
        Logger.log('投稿しました（行' + row + '）');
      } else if (result.ambiguous) {
        sheet.getRange(row, COL.STATUS).setValue(ST.CHECK);
        sheet.getRange(row, COL.RESULT).setValue('公開されたか不明: ' + result.error);
        notify_('投稿が公開されたか確認してください（行' + row + '）',
          '行' + row + '「' + title + '」: ' + result.error + '\nThreadsを見て、投稿されていれば状態を「投稿済み」に、されていなければ「投稿待ち」に戻してください。（二重投稿を避けるため、自動では再試行しません）');
      } else {
        sheet.getRange(row, COL.STATUS).setValue(ST.FAILED);
        sheet.getRange(row, COL.RESULT).setValue('[' + result.stage + '] ' + result.error);
        notify_('Threadsへの投稿に失敗しました（行' + row + '）',
          '行' + row + '「' + title + '」\n段階: ' + result.stage + '\n理由: ' + result.error);
      }

      // 残りの投稿待ちが少なくなったらお知らせ
      const remaining = queued.length - (q + 1);
      if (remaining < QUEUE_LOW) {
        notifyOnce_('queue-low', '投稿待ちの記事が残り少なくなっています（残り' + remaining + '件）',
          '1日' + POST_SLOTS.length + '回の投稿だと、残り約' + Math.floor(remaining / POST_SLOTS.length) + '日分です。ダッシュボードで記事をまとめて承認してください。');
      }
      return; // 1回の実行で投稿するのは1件だけ
    }
  } finally {
    lock.releaseLock();
  }
}


// ==========================================
// トリガー（自動で動く時刻）の設定
// ==========================================
// 一度だけ実行する。このスクリプトの自動実行（記事づくり・投稿・トークン更新）を作り直す。
// ※ runAutonomousAgent / autoPostNext / refreshThreadsToken の既存トリガーは、いったん消してから作り直す
function setupTriggers() {
  const managed = ['runAutonomousAgent', 'autoPostNext', 'refreshThreadsToken'];
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (managed.indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t);
  });
  POST_SLOTS.forEach(function (s) {
    ScriptApp.newTrigger('autoPostNext').timeBased().atHour(s.h).nearMinute(s.m).everyDays(1).create();
  });
  GEN_SLOTS.forEach(function (s) {
    ScriptApp.newTrigger('runAutonomousAgent').timeBased().atHour(s.h).nearMinute(s.m).everyDays(1).create();
  });
  ScriptApp.newTrigger('refreshThreadsToken').timeBased().atHour(6).nearMinute(0).everyDays(1).create();
  Logger.log('トリガーを設定しました：投稿' + POST_SLOTS.length + '回／記事づくり' + GEN_SLOTS.length + '回／トークン更新1回（毎日）');
}

// 今のトリガー一覧を見る
function listTriggers() {
  const list = ScriptApp.getProjectTriggers();
  if (!list.length) { Logger.log('トリガーはありません。'); return; }
  list.forEach(function (t) { Logger.log(t.getHandlerFunction() + ' / ' + t.getEventType()); });
}


// ==========================================
// ここから下：ダッシュボード連携用（GET / POST）
// ==========================================

// 1. GETリクエスト（ダッシュボードでデータを読み込む時）
function doGet(e) {
  const sheet = getSheet_();
  const lastRow = sheet.getLastRow();
  if (lastRow < 1) {
    return json_([]);
  }

  // 1行目から全データを取得
  const values = sheet.getRange(1, 1, lastRow, Math.max(sheet.getLastColumn(), COL_COUNT)).getValues();

  // ダッシュボードに出す状態：承認待ち・承認済み(旧)・投稿待ち・投稿中・投稿失敗・要確認（投稿済みとボツは出さない）
  const show = [ST.QUEUED, ST.POSTING, ST.FAILED, ST.CHECK];
  const result = [];
  values.forEach(function (row, index) {
    const status = row[3] ? row[3].toString() : '';
    if (status && (status.includes("承認") || show.indexOf(status) >= 0)) {
      result.push({
        rowId: index + 1, // スプレッドシート上の行番号
        scheduleTime: row[0] || "",   // A列: 予約日時
        snsText: row[1] || "",        // B列: 投稿文（SNS用）
        targetMembers: row[2] || "",  // C列: 対象メンバー
        title: row[5] || "",          // F列: 画像生成用のタイトル
        status: row[3] || ST.WAIT_REVIEW, // D列: ステータス
        relationType: row[6] || "",   // G列: 関係性タイプ
        relationWord: row[7] || "",   // H列: 関係性キャッチコピー
        imageScene: row[8] || "",     // I列: 画像用の場面描写
        imageEmotion: row[9] || "",   // J列: 画像で表現したい感情
        postedAt: row[10] ? String(row[10]) : "", // K列: 投稿日時
        result: row[11] || "",        // L列: 投稿結果・エラー
        imageUrl: row[12] || ""       // M列: 画像のURL
      });
    }
  });

  return json_(result);
}

// 2. POSTリクエスト（ダッシュボードからデータが送られてきた時）
function doPost(e) {
  try {
    const postData = JSON.parse(e.postData.contents);

    // 合言葉（スクリプト プロパティ API_PASSPHRASE を設定した時だけ有効）
    const passphrase = prop_('API_PASSPHRASE');
    if (passphrase && postData.pass !== passphrase) {
      return json_({ error: "合言葉が違います" });
    }

    // ==============================================================
    // 【新規】まとめて承認：選んだ記事を「投稿待ち」にする（投稿は決まった時間に自動で行う）
    // ==============================================================
    if (postData.action === "queue") {
      const sheet = getSheet_();
      const ids = (postData.rowIds || []).map(Number);
      const texts = postData.texts || {};        // 任意：行番号 → 修正した投稿文
      const queued = [];
      const skipped = [];
      ids.forEach(function (id) {
        if (!id || id < 2 || id > sheet.getLastRow()) { skipped.push({ rowId: id, reason: '行が見つかりません' }); return; }
        const status = String(sheet.getRange(id, COL.STATUS).getValue()).trim();
        if ([ST.WAIT_REVIEW, ST.WAIT_REVIEW_OLD, ST.FAILED].indexOf(status) < 0) { skipped.push({ rowId: id, reason: '状態が「' + status + '」のため対象外' }); return; }
        const text = String(texts[id] !== undefined ? texts[id] : sheet.getRange(id, COL.TEXT).getValue()).trim();
        const reason = postBlockReason_(text, sheet.getRange(id, COL.MEMBERS).getValue());
        if (reason) { skipped.push({ rowId: id, reason: reason }); return; }
        if (texts[id] !== undefined) sheet.getRange(id, COL.TEXT).setValue(text);
        sheet.getRange(id, COL.STATUS).setValue(ST.QUEUED);
        sheet.getRange(id, COL.RESULT).setValue('');
        queued.push(id);
      });
      return json_({ success: true, queued: queued, skipped: skipped });
    }

    // ==============================================================
    // 【既存】ダッシュボードで画像を付けて「承認する」した時の処理（Make経由で今すぐ投稿）
    // ==============================================================
    if (postData.sns === "threads" && postData.image) {

      // 1. 送られてきたBase64形式の画像データを復元する
      const base64Data = postData.image.split(",")[1];
      const blob = Utilities.newBlob(Utilities.base64Decode(base64Data), "image/png", "sns_image_" + new Date().getTime() + ".png");

      // 2. Googleドライブの特定フォルダに画像を保存する
      const folder = DriveApp.getFolderById(IMAGE_FOLDER_ID);
      const file = folder.createFile(blob);

      // 3. 画像を誰でも見れる状態にして公開URLを取得する（Makeが画像を拾えるようにするため）
      file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
      const imageUrl = "https://drive.google.com/uc?export=download&id=" + file.getId();

      // 4. Make.comのWebhookへ、テキスト・画像URL・予約時間を送信する
      const payload = {
        text: postData.text,
        imageUrl: imageUrl,
        scheduleTime: postData.time
      };

      UrlFetchApp.fetch(MAKE_WEBHOOK_URL, {
        method: "post",
        contentType: "application/json",
        payload: JSON.stringify(payload)
      });

      return json_({ success: true, message: "Makeへの送信が完了しました" });
    }

    // ==============================================================
    // 【既存】ダッシュボードからステータス（ボツ/承認）を更新した場合
    // ==============================================================
    if (postData.action === "update") {
      const sheet = getSheet_();
      const rowId = postData.rowId;

      if (rowId && sheet) {
        // B列にSNSテキストを上書き
        sheet.getRange(rowId, 2).setValue(postData.snsText);
        // D列にステータスを上書き
        sheet.getRange(rowId, 4).setValue(postData.status);
      }

      return json_({ success: true, message: "更新しました" });
    }

    return json_({ success: true });

  } catch (error) {
    return json_({ error: error.message });
  }
}

// ==========================================
// 過去のダブリや不要な文章を一括お掃除するプログラム
// ==========================================
function cleanUpPastEntries() {
  const sheet = getSheet_();

  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return; // データがない場合は終了

  // データをまとめて取得
  const values = sheet.getRange(1, 1, lastRow, sheet.getLastColumn()).getValues();

  // 後ろの行から処理していく（行削除でズレないようにするため）
  for (let i = values.length - 1; i >= 0; i--) {
    const row = values[i];
    const text = row[1]; // B列: 投稿文
    const summary = row[5]; // F列: タイトル

    // 餃子事件など、特定のNGワードが含まれる行はまるごと削除（ボツにする）
    if (text && (text.includes("餃子") || String(summary).includes("餃子"))) {
      sheet.deleteRow(i + 1);
      continue;
    }

    // 名乗りや「今回は」などの不要な文章だけを置換して綺麗にする
    if (text) {
      let newText = text;
      // 不要なフレーズを一掃
      newText = newText.replace(/マヤ暦（ツォルキン暦）鑑定士のchaplusちゃみんです。/g, "");
      newText = newText.replace(/マヤ暦鑑定士のchaplusちゃみんです。/g, "");
      newText = newText.replace(/chaplusちゃみんです。/g, "");
      newText = newText.replace(/今回は、/g, "");
      newText = newText.replace(/今回は/g, "");

      // 空白行ができすぎないように調整
      newText = newText.replace(/^\n+/, "");

      // もし文章が修正されていたら、スプレッドシートに上書き保存
      if (newText !== text) {
        sheet.getRange(i + 1, 2).setValue(newText.trim());
      }
    }
  }

  Logger.log("過去データのお掃除が完了しました！");
}

// ==========================================
// 権限（ポップアップ）を強制的に出すための専用関数
// 最初に1回実行して、Drive・メール・トリガーの許可をまとめて出す
// ==========================================
function forceAuth() {
  // createFileを使うことで、完全なDrive権限（書き込み権限）を要求させます
  const file = DriveApp.createFile('dummy_for_auth.txt', 'dummy');
  file.setTrashed(true); // すぐにゴミ箱に入れます
  MailApp.getRemainingDailyQuota();   // メール送信の許可
  ScriptApp.getProjectTriggers();     // トリガー操作の許可
  Logger.log('許可の確認が完了しました。');
}
