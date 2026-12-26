// 配信番組サイト（/show/）のエントリ。データ読み込み・状態・保存・画面切替（#plan かんたん編成 / #plan-folders フォルダで整理 / #live / #comments / #onair / #review / #obs-setup）。
import { normalizeDataset, parseTimestamp, formatDateTime } from '../assets/js/core.js';
import { createEmbedder } from '../assets/js/embed.js';
import { TEXT, VIEW_PREF_KEY, SIDE_PREF_KEY, RANGE_PRESETS } from './js/config.js';
import {
  setMainSlot, assignTopic, showWeekOf, weekByKey, shiftWeekKey, listWeeks, postsInWeek, buildTopics, indexTopics, buildCues, getWeek,
  defaultWeek, newSince, liveReduce, carriedTopicIds, syncCarriedOut, weekLabel, compareIds, bookmarkList, usedPostIdsOf,
  partitionTopics, serializeSaved, parseSaved, shelveTopic, unshelveTopic, trashTopic, restoreTrash, hidePost, unhidePost,
  applyGenreOverrides, majorityGenre, pastUsedIds, usedTopicIds, normalizePriorityGenre,
  resolveRange, sanitizeRange, recommendCount, placedPostIds, toJstInput, fromJstInput, topicItemIds, isImageItem, extractStatusIds,
} from './js/logic.js';
import { postTopicMap, recommendGeneral, createHistory, recordHistory, undoHistory, redoHistory, addPostsToTopic, keepSourceTopic } from './js/folders.js';
import { publishLiveState } from './js/events.js';
import { normalizeBotTopics } from './js/bot.js';
import { mergePosts, normalizeDraft, parseDraftFile, draftToPlan } from './js/prepare.js';
import { resumeSeiri } from './js/views/seiri.js';
import { createAutoSender } from './js/autosend.js';
import { fetchOembed, estimateGenre, sanitizeLinkMeta, OEMBED_GAP_MS } from './js/oembed.js';
import { parseViewerPrefs, openViewer, isXUrl, screenSnapshot, VIEWER_PREF_KEY } from './js/viewer.js';
import { IMAGE_LIMITS, checkImageFile, decodeImage, shrinkImage, canvasEncoder, shortHash, newImageId, validImageDataUrl } from './js/imaging.js';
import { putImage, getImage, deleteImage, imageKeys } from './js/imagestore.js';
import { applyScriptImport } from './js/scriptimport.js';
import { prepareHoldTerms, heldPostsOf, heldTopicsOf, removeHoldTerm } from './js/hold.js';
import { makeEffect, createCooldown, EFFECT_TTL_MS, effectDef } from './js/effects.js';
import { buildFeedback, saveFeedbackToGitHub, parseGhPrefs, GH_PREF_KEY, FEEDBACK_SENT_KEY } from './js/feedback.js';
import { buildPayload, samePayload, OBS_EVENT_NAME, OVERLAY_CHANNEL, RESEND_MS, demoPayload, mediaPlan } from './js/payload.js';
import { createObsClient, parseObsPrefs, OBS_PREF_KEY } from './js/obs.js';
import {
  YT_CHAT_PREF_KEY, CHAT_LOG_MAX, parseChatPrefs, parseVideoId, validKey, looksLikeGoogleKey, createChatClient, applyChatBatch, ngMatcher, parseNgWords,
  buildChatMessage, sanitizeChatCfg, restorePin, demoChatItem, demoChatPin, quotaUnits, parseChannelInput, createLiveFinder,
  autoStartPlan, videosUrl, liveChatIdOf, stripEmojiCodes,
} from './js/ytchat.js';
import { refreshChatPanel } from './js/views/chatui.js';
import { createLeaderLock, createSyncFilter, envelope, chatSnapshot, applySnapshot, isCollecting, SYNC_CHANNEL, SYNC_COMMANDS, LOCK_KEY, HEARTBEAT_MS } from './js/chatsync.js';
import { renderComments, commentsKeydown } from './js/views/comments.js';
import { mountLayoutEditor } from './js/views/layouteditor.js';
import { obsStatusLabel, renderObsSetup, refreshObsDialog } from './js/views/obsui.js';
import { loadSaved, saveState, openSync } from './js/store.js';
import { h, clear, isEditable, startEmbeds } from './js/dom.js';
import { patchView } from './js/patch.js';
import { renderPlan, planKeydown, planPointerDown } from './js/views/plan.js';
import { renderBoard, boardKeydown, boardPointerDown, boardPasteTopic } from './js/views/boardview.js';
import { isDragging } from './js/views/dnd.js';
import { renderLive, tickLive, liveKeydown } from './js/views/live.js';
import { renderOnair, tickOnair } from './js/views/onair.js';
import { renderReview } from './js/views/review.js';

// plan＝かんたん編成（左右 2 列のドラッグ＆ドロップ）、plan-folders＝フォルダで整理（くわしい画面）。どちらも「編成」
const ROUTES = ['plan', 'plan-folders', 'live', 'comments', 'onair', 'review', 'obs-setup'];
const isPlanRoute = (r) => r === 'plan' || r === 'plan-folders';
const $ = (id) => document.getElementById(id);

const app = {
  ds: null,
  postsById: new Map(),
  bookmarks: null, // null = 機能非表示
  isSample: false,
  saved: null,
  weekKey: null,
  week: null,
  weeks: [],
  topics: [],
  visibleTopics: [],
  shelvedTopics: [],
  trashedTopics: [],
  topicsById: new Map(),
  cues: [],
  newInfo: null,
  weekPostIds: [],
  route: 'plan',
  ui: { filter: 'all', query: '', shown: 30, openScript: new Set(), bmMode: 'week', view: loadViewPref(), sideClosed: loadSidePref() },
  bmFlags: new Map(),
  pickIds: new Set(), // ボットの雑談おすすめ（show_pick: true）
  pickReasons: new Map(), // show_pick_reason（投稿 id → 理由）
  bot: null, // 段階3: data/show/topics.json（normalizeBotTopics の結果。無ければ null）
  basePostsById: new Map(), // 上書き前の投稿
  postTopic: new Map(),
  recommended: new Set(),
  history: createHistory(),
  embedder: null,
  ready: false,
  clusterCache: {},
};
window.__show = app; // E2E・デバッグ用

/** 候補・ブックマーク・進行の表示（'embed' 既定 / 'card'）。localStorage が使えなくても動く */
function loadViewPref() {
  try { return localStorage.getItem(VIEW_PREF_KEY) === 'card' ? 'card' : 'embed'; } catch { return 'embed'; }
}
/** 構成と台本のサイドパネルをたたんでいるか（localStorage に保持） */
function loadSidePref() {
  try { return localStorage.getItem(SIDE_PREF_KEY) === 'closed'; } catch { return false; }
}
app.setSideClosed = (closed) => {
  app.ui.sideClosed = Boolean(closed);
  try { localStorage.setItem(SIDE_PREF_KEY, closed ? 'closed' : 'open'); } catch { /* 保存できなくても切り替える */ }
  app.render();
};
app.setView = (v) => {
  app.ui.view = v === 'card' ? 'card' : 'embed';
  try { localStorage.setItem(VIEW_PREF_KEY, app.ui.view); } catch { /* 保存できなくても表示は切り替える */ }
  app.render();
};

// ================================================================ データ

async function fetchJson(url) {
  const res = await fetch(`${url}?t=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${url} を取得できませんでした（${res.status}）`);
  try { return await res.json(); } catch { throw new Error(`${url} の形式が正しくありません`); }
}

/**
 * 読み込んだままの posts.json・bookmarks.json・show/topics.json から、画面で使う形を作る（起動時と「整理開始」の読み直しで同じ）。
 * rawBookmarks・rawBot は無ければ null。posts.json の形が違えば例外。
 */
function ingest(rawPosts, rawBookmarks, rawBot) {
  const ds = normalizeDataset(rawPosts); // 形式不正は例外
  // ブックマークで取り込まれた投稿の印（normalizeDataset は未知のフィールドを落とすので別に持つ）
  const bmFlags = new Map();
  const pickIds = new Set();
  const pickReasons = new Map();
  for (const p of rawPosts.posts) {
    if (p && p.in_bookmarks === true) bmFlags.set(String(p.id), { below: p.below_threshold === true });
    if (p && p.show_pick === true) { // 段階3: ボットの雑談おすすめ（理由は任意）
      pickIds.add(String(p.id));
      if (typeof p.show_pick_reason === 'string' && p.show_pick_reason.trim()) pickReasons.set(String(p.id), p.show_pick_reason.trim().slice(0, 200));
    }
  }
  // 段階3: ボットの話題まとめ（任意。無い・壊れているときは使わない）
  const bot = rawBot ? normalizeBotTopics(rawBot) : null;
  return {
    ds,
    bmFlags,
    pickIds,
    pickReasons,
    bot,
    bookmarks: rawBookmarks ? normalizeBookmarks(rawBookmarks) : null,
    raw: { posts: rawPosts, bookmarks: rawBookmarks || null, bot: bot ? rawBot : null },
  };
}

/** データの置き場所（本物の data/ か、無いときの見本） */
const DATA_BASES = Object.freeze({ data: Object.freeze({ posts: '../data/', show: '../data/show/' }), sample: Object.freeze({ posts: '../sample/show/', show: '../sample/show/' }) });

/** base（DATA_BASES のどちらか）から読む。withDraft: show/draft.json（番組の流れの下書き。任意）も読む */
async function fetchData(base, withDraft = false) {
  const val = (r) => (r.status === 'fulfilled' ? r.value : null);
  const [posts, bookmarks, botRaw, draft] = await Promise.allSettled([
    fetchJson(`${base.posts}posts.json`), fetchJson(`${base.posts}bookmarks.json`), fetchJson(`${base.show}topics.json`),
    withDraft ? fetchJson(`${base.show}draft.json`) : Promise.resolve(null),
  ]);
  if (posts.status !== 'fulfilled') throw posts.reason;
  return { ...ingest(posts.value, val(bookmarks), val(botRaw)), base, draftRaw: val(draft) };
}

async function loadData() {
  try {
    return { ...(await fetchData(DATA_BASES.data, true)), isSample: false };
  } catch (err) {
    const r = await fetchData(DATA_BASES.sample);
    return { ...r, isSample: true, sampleReason: err && err.message ? err.message : '' };
  }
}

/** 読み込んだデータを app に入れる（起動時・読み直し・ボットの結果） */
function setData(d) {
  app.ds = d.ds;
  app.bookmarks = d.bookmarks;
  app.bmFlags = d.bmFlags;
  app.pickIds = d.pickIds || new Set();
  app.pickReasons = d.pickReasons || new Map();
  app.bot = d.bot || null;
  app.basePostsById = new Map(d.ds.posts.map((p) => [p.id, p]));
  app.postsById = app.basePostsById;
  app.raw = d.raw;
  if (d.base) app.dataBase = d.base;
}

/** データの基準時刻から番組週の一覧を作る（今の番組週は、一覧にあればそのまま） */
function setupWeeks(keepKey = null) {
  const refTs = app.ds.refTs ?? Math.floor(Date.now() / 1000);
  const cur = showWeekOf(refTs);
  app.weeks = listWeeks(refTs, app.ds.minTs, 8);
  const next = weekByKey(shiftWeekKey(cur.key, 1));
  app.nextOfCurrent = next.key;
  app.weeks = [next, ...app.weeks].sort((a, b) => (a.key < b.key ? 1 : -1));
  // 保存された週（範囲内）か、データの週
  const want = keepKey && app.weeks.some((w) => w.key === keepKey) ? keepKey : cur.key;
  setWeek(want, false);
  $('data-time').textContent = app.ds.refTs ? `データ ${formatDateTime(app.ds.generated_at, app.ds.refTs)} 時点` : 'データの時刻 不明';
}

// ---------------------------------------------------------------- 「整理開始」: ページを読み直さずにデータを読み直す・ボットの結果を入れる

/** ボットが届けた結果（このページを開いている間だけ覚えておく。リロードしたらボットが保存したファイルを読む） */
let botMem = null;

/**
 * 最新の posts.json・bookmarks.json・show/topics.json・show/draft.json を読み直す（ページは読み直さない。編集はそのまま）。
 * 返り値: { ok, added（前回から増えた投稿）, generatedAt, refTs, draftRaw, reason }
 */
app.refreshData = async () => {
  const before = new Set(app.basePostsById.keys());
  let d;
  try { d = await fetchData(app.dataBase || DATA_BASES.data, true); } catch (err) { return { ok: false, reason: err && err.message ? err.message : String(err) }; }
  // このページでボットから受け取った投稿のほうが新しければ、それも足したまま
  if (botMem && botMem.posts && (parseTimestamp(d.raw.posts.generated_at) ?? 0) < (parseTimestamp(botMem.generatedAt) ?? 0)) {
    const m = mergePosts(d.raw.posts, botMem.posts, botMem.generatedAt, parseTimestamp);
    try { d = { ...ingest(m.raw, d.raw.bookmarks, botMem.topics || d.raw.bot), base: d.base, draftRaw: d.draftRaw }; } catch { /* 読み直した分だけ使う */ }
  }
  setData(d);
  setupWeeks(app.weekKey);
  recompute();
  const added = [...app.basePostsById.keys()].filter((id) => !before.has(id)).length;
  return { ok: true, added, generatedAt: app.ds.generated_at, refTs: app.ds.refTs, draftRaw: d.draftRaw };
};

/**
 * ボットの結果（GitHub の commit から読んだ posts.json・show/topics.json）を入れる: 投稿を id で足す（新しいほうに置きかえ）・
 * まとまりを topics.json と同じ道で読む・作り直す。編集はそのまま。
 * 返り値: { added（新しく増えた投稿）, topics（ボットのまとまりの数。無ければ null）, error }
 */
app.applyBotData = ({ postsRaw = null, topicsRaw = null } = {}) => {
  const raw = app.raw || { posts: { posts: [] }, bookmarks: null, bot: null };
  const before = new Set(app.basePostsById.keys());
  const ok = postsRaw && Array.isArray(postsRaw.posts);
  const merged = ok ? mergePosts(raw.posts, postsRaw.posts, typeof postsRaw.generated_at === 'string' ? postsRaw.generated_at : null, parseTimestamp) : { raw: raw.posts };
  const topicsOk = topicsRaw && normalizeBotTopics(topicsRaw);
  let d;
  try { d = ingest(merged.raw, raw.bookmarks, topicsOk ? topicsRaw : raw.bot); } catch { return { added: 0, topics: null, error: 'ボットの投稿の形が正しくありません' }; }
  botMem = { posts: ok ? postsRaw.posts : null, topics: topicsOk ? topicsRaw : null, generatedAt: merged.raw.generated_at || null };
  setData(d);
  setupWeeks(app.weekKey);
  recompute();
  return { added: [...app.basePostsById.keys()].filter((id) => !before.has(id)).length, topics: topicsOk ? app.bot.topics.length : null, error: ok || !postsRaw ? null : 'ボットの投稿の形が正しくありません' };
};

/** bookmarks.json: { generated_at, bookmarks: [{ id, url, bookmarked_at }] }。不正なら null（機能非表示） */
function normalizeBookmarks(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.bookmarks)) return null;
  const seen = new Set();
  return raw.bookmarks
    .filter((b) => b && /^\d{5,25}$/.test(String(b.id)))
    .map((b) => ({ id: String(b.id), url: typeof b.url === 'string' ? b.url : null, ts: parseTimestamp(typeof b.bookmarked_at === 'string' ? b.bookmarked_at : '') }))
    .filter((b) => (seen.has(b.id) ? false : seen.add(b.id)));
}

// ================================================================ 計算

/** 対象期間のブックマーク（投稿の日時が期間内。posts.json に無い投稿はブックマークした日時で判定） */
function weekBookmarks() {
  if (!app.bookmarks || !app.week) return [];
  // 対象期間（既定は番組週）でしぼる
  return bookmarkList(app.bookmarks, app.range || app.week, app.postsById, new Set(), 'week');
}

const overrideCache = new Map();

function botDataWeek() {
  if (!app.bot || !app.bot.week) return null;
  const raw = app.raw && app.raw.bot && app.raw.bot.week;
  if (raw && weekByKey(raw.key)) return raw.key;
  const from = app.bot.week.from ? parseTimestamp(app.bot.week.from) : null;
  const w = from != null ? showWeekOf(from) : null;
  return w ? w.key : null;
}

/** メイン候補を含む公開済みの下書きを、該当する番組週に一度だけ反映する。手動の配置は動かさない */
let startupDraft = null;
function applyStartupDraft() {
  if (!startupDraft || app.isSample || !isPlanRoute(currentRoute())) return;
  const raw = startupDraft;
  const d = normalizeDraft(raw);
  if (!d || !d.requestId || !Array.isArray(d.mainCand) || !d.week) { startupDraft = null; return; }
  if (!weekByKey(d.week) || !app.weeks.some((w) => w.key === d.week)) return;
  if (getWeek(app.saved, d.week).appliedDraftId === d.requestId) { startupDraft = null; return; }
  const f = parseDraftFile(raw, { weekKey: d.week, nowMs: Date.now(), parseTs: parseTimestamp });
  if (!f.ok) { startupDraft = null; return; }
  if (botDataWeek() !== d.week) return;
  startupDraft = null;
  setWeek(d.week, false);
  recompute();
  const week = app.weekState();
  const plan = draftToPlan(f.draft, { week, topicsById: app.topicsById, visibleIds: new Set(app.visibleTopics.map((t) => t.id)) });
  app.update((w) => {
    for (const m of plan.main) w.rundown = setMainSlot(w.rundown, m.id, m.slot).rundown;
    for (const id of plan.category) w.rundown = assignTopic(w.rundown, id, 'category') || w.rundown;
    for (const id of plan.chat) w.rundown = assignTopic(w.rundown, id, 'chat') || w.rundown;
    if (plan.mainCand.length) w.mainCand = [...new Set([...(w.mainCand || []), ...plan.mainCand])];
    w.appliedDraftId = d.requestId;
  }, { topics: true, render: false });
}

function recompute() {
  const wk = getWeek(app.saved, app.weekKey);
  // 投稿のジャンル上書き（投稿 id ごと・全週）を当てた投稿で話題を作る
  const allPosts = applyGenreOverrides(app.ds.posts, app.saved.genreOverrides, overrideCache);
  app.postsById = allPosts === app.ds.posts ? app.basePostsById : new Map(allPosts.map((p) => [p.id, p]));
  // 対象期間（番組週ごとに選ぶ。既定は番組週）
  app.range = resolveRange(wk.range, app.week, app.ds.refTs);
  const weekPosts = postsInWeek(allPosts, app.range);
  const inWeek = new Set(weekPosts.map((p) => p.id));
  const bms = weekBookmarks();
  const personalIds = new Set(wk.personal.map((p) => p.id));
  // 手入力とブックマークで同じ id は 1 つ（下の重複除去）。★の印は週の外のブックマークにも付ける
  const bookmarkIds = new Set((app.bookmarks || []).map((b) => b.id));
  const extraPosts = [];
  const missingIds = [];
  for (const id of [...personalIds, ...bms.map((b) => b.id)]) {
    const p = app.postsById.get(id);
    if (p) { if (!inWeek.has(id) && !extraPosts.includes(p)) extraPosts.push(p); } else if (!missingIds.includes(id)) missingIds.push(id);
  }
  const prevKey = shiftWeekKey(app.weekKey, -1);
  const carried = prevKey ? getWeek(app.saved, prevKey).carriedOut : [];
  const hidden = new Set(app.saved.hiddenPosts.map((x) => x.id));
  // 期間外: 番組構成（メイン枠・メイン候補・コーナー）に入っている話題の投稿は、期間を変えても外さずに残す（「期間外」の印）
  const placedList = [...usedTopicIds(wk.rundown), ...(wk.mainCand || [])];
  // topic:・辞書の話題は「番組週の投稿」だけ照合する（期間の外の古い投稿まで勝手に足さない）
  const candidates = placedList.length && !app.range.isWeek ? postsInWeek(allPosts, app.week).filter((p) => !inWeek.has(p.id)) : [];
  const outsideIds = new Set();
  const addOutside = (ids) => {
    for (const id of ids) {
      if (inWeek.has(id) || outsideIds.has(id) || hidden.has(id)) continue;
      const p = app.postsById.get(id);
      if (!p) continue;
      outsideIds.add(id);
      if (!extraPosts.includes(p)) extraPosts.push(p);
    }
  };
  // この番組週のボットのまとまりに含まれる投稿は、期間の外でも表示する
  if (app.bot && botDataWeek() === app.weekKey) addOutside(app.bot.topics.flatMap((t) => t.postIds));
  // URL で追加した投稿があとから posts.json に現れたとき、期間の外でもその話題に残す（「期間外」の印）
  const linkIds = Object.values(wk.topicLinks || {}).flat();
  addOutside(linkIds.filter((id) => app.postsById.has(id)));
  if (placedList.length) addOutside(placedPostIds({ placedIds: placedList, candidates, dict: app.saved.dict, botTopics: app.bot ? app.bot.topics : [], overrides: wk.overrides }));
  const build = (hiddenPostIds) => buildTopics({
    outsideIds,
    posts: weekPosts, extraPosts, missingIds: missingIds.sort(compareIds), personalIds, bookmarkIds, carried,
    postsById: app.postsById, dict: app.saved.dict, overrides: wk.overrides, refTs: app.ds.refTs, cache: app.clusterCache,
    hiddenPostIds, botTopics: app.bot ? app.bot.topics : [], pinnedIds: pinnedTopicIds(wk), priorityGenre: app.saved.priorityGenre,
    postOrder: wk.postOrder, topicLinks: wk.topicLinks,
  });
  app.topics = build(hidden);
  // 類似まとめ（c:）などで話題 id から投稿が分からず構成の話題が消えたときは、期間外の候補も入れて作り直し、その話題の投稿を戻す
  const missing = placedList.filter((id) => !app.topics.some((t) => t.id === id) && !id.startsWith('x:'));
  if (missing.length && candidates.length) {
    const full = buildTopics({ posts: [...weekPosts, ...candidates], dict: app.saved.dict, overrides: wk.overrides, refTs: app.ds.refTs, cache: app.clusterCache, hiddenPostIds: hidden, botTopics: app.bot ? app.bot.topics : [], pinnedIds: pinnedTopicIds(wk), priorityGenre: app.saved.priorityGenre, carried, postsById: app.postsById });
    const before = outsideIds.size;
    for (const t of full) if (missing.includes(t.id)) addOutside(t.postIds);
    if (outsideIds.size > before) app.topics = build(hidden);
  }
  app.outsideIds = outsideIds;
  // 保留する言葉: 一致した投稿は話題から外し（手で置いた話題の投稿・移動・自分で追加したものは除く）、話題名が一致した話題は保留へ
  const prepared = prepareHoldTerms(app.saved.holdTerms);
  const exceptions = new Set(app.saved.holdExceptions);
  const placed = new Set([...usedTopicIds(wk.rundown), ...(wk.mainCand || [])]);
  app.heldPosts = heldPostsOf({
    posts: [...weekPosts, ...extraPosts], topics: app.topics, prepared, exceptions, protectedTopicIds: placed,
    protectedPostIds: new Set([...Object.keys(wk.overrides.moves), ...personalIds, ...outsideIds, ...linkIds]),
    // 台本ファイルの「保留」（投稿 id で指定）
    forced: new Map((wk.scriptHold || []).flatMap((x) => x.postIds.map((id) => [id, `台本：${x.name}`]))),
  });
  for (const id of hidden) app.heldPosts.delete(id);
  if (app.heldPosts.size) app.topics = build(new Set([...hidden, ...app.heldPosts.keys()]));
  app.topicsById = indexTopics(app.topics);
  // 候補に出す話題（片付け・削除・保留を除く）
  const part = partitionTopics(app.topics, wk, app.saved.trash);
  app.heldTopicTerms = heldTopicsOf(part.visible, prepared, exceptions, placed);
  app.heldTopics = part.visible.filter((t) => app.heldTopicTerms.has(t.id));
  app.visibleTopics = part.visible.filter((t) => !app.heldTopicTerms.has(t.id));
  app.shelvedTopics = part.shelved;
  app.trashedTopics = part.trashed;
  app.cues = buildCues(wk.rundown, app.topicsById);
  app.weekPostIds = [...weekPosts.map((p) => p.id), ...extraPosts.map((p) => p.id)];
  app.weekPosts = [...weekPosts, ...extraPosts].filter((p) => !app.heldPosts.has(p.id));
  app.newInfo = newSince(wk, app.weekPostIds, app.topics);
  app.postTopic = postTopicMap(app.topics);
  // 一般のバズのおすすめ件数は期間の日数に比例（7日で 30 件）
  app.recommendN = recommendCount(app.range.days);
  app.recommended = recommendGeneral(app.visibleTopics, app.recommendN, app.pickIds);
  app.rangePostCount = weekPosts.length;
  app.bookmarkPosts = app.bookmarks ? bms.map((b) => app.postsById.get(b.id)).filter(Boolean) : null;
  app.bookmarkPostsAll = app.bookmarks ? app.bookmarks.map((b) => app.postsById.get(b.id)).filter(Boolean) : null;
  app.usedBefore = pastUsedIds(app.saved, app.weekKey);
}

/** ユーザーが手を入れた話題 id（ボットのまとめより優先する。番組構成・メイン候補・名前・ジャンル・結合・移動先・片付け・削除） */
function pinnedTopicIds(wk) {
  const ov = wk.overrides;
  return new Set([
    ...usedTopicIds(wk.rundown), ...(wk.mainCand || []), ...Object.keys(ov.renames), ...Object.keys(ov.genres),
    ...Object.keys(ov.merges), ...Object.values(ov.merges), ...Object.values(ov.moves), ...ov.accepted,
    ...(wk.shelved || []).map((x) => x.topicId), ...app.saved.trash.map((x) => x.topicId),
  ]);
}

// ---------------------------------------------------------------- 段階3: ボットへの修正の書き戻し

/** 今の全修正（feedback/show-feedback.json の中身） */
app.buildFeedback = () => buildFeedback({ saved: app.saved, weekKey: app.weekKey, topics: app.topics, basePostsById: app.basePostsById, nowMs: Date.now() });

app.feedbackSent = () => {
  try {
    const o = JSON.parse(localStorage.getItem(FEEDBACK_SENT_KEY) || 'null');
    return o && Number.isFinite(o.at) ? { at: o.at, via: o.via === 'github' ? 'github' : 'download' } : null;
  } catch { return null; }
};
app.markFeedbackSent = (via) => {
  try { localStorage.setItem(FEEDBACK_SENT_KEY, JSON.stringify({ at: Date.now(), via })); } catch { /* 保存できなくても続ける */ }
  app.render();
};

function loadGhPrefs() {
  try { return parseGhPrefs(localStorage.getItem(GH_PREF_KEY)); } catch { return parseGhPrefs(null); }
}
app.ghPrefs = loadGhPrefs();
app.saveGhPrefs = (v) => {
  app.ghPrefs = parseGhPrefs({ ...app.ghPrefs, ...v });
  try { localStorage.setItem(GH_PREF_KEY, JSON.stringify(app.ghPrefs)); } catch { /* このブラウザでは保存できない（今回だけ使う） */ }
  if (app.autoSend) app.autoSend.setEnabled(autoEnabled());
  updateBotPill();
};
// ---------------------------------------------------------------- ボットへの修正の自動送信（最後の編集から 60 秒・URL 追加は 15 秒・最短 5 分おき）

const AUTOSEND_KEY = 'xtrend-show-autosend';
function loadAutoState() {
  try { const o = JSON.parse(localStorage.getItem(AUTOSEND_KEY) || 'null'); return o && typeof o === 'object' ? o : {}; } catch { return {}; }
}
function saveAutoState(st) {
  try { localStorage.setItem(AUTOSEND_KEY, JSON.stringify({ lastSentAt: st.lastSentAt, lastHash: st.lastHash, pendingSince: st.pendingSince })); } catch { /* 保存できなくても動く */ }
}
const autoEnabled = () => Boolean(app.ghPrefs && app.ghPrefs.token && app.ghPrefs.auto !== false);
app.autoSendState = null;
function initAutoSend() {
  const restore = loadAutoState();
  // 確認用（E2E）: 待ち時間を短くする（localStorage xtrend-show-autosend-delays。ふだんは使わない）
  let delays;
  try { const d = JSON.parse(localStorage.getItem('xtrend-show-autosend-delays') || 'null'); if (d && typeof d === 'object') delays = d; } catch { delays = undefined; }
  app.autoSend = createAutoSender({
    enabled: autoEnabled(),
    restore,
    delays,
    getContent: () => (app.saved ? `${JSON.stringify(app.buildFeedback(), null, 2)}\n` : null),
    send: async (content) => {
      const p = app.ghPrefs;
      const r = await saveFeedbackToGitHub({ repo: p.repo, branch: p.branch, token: p.token, content });
      if (r.ok) { try { localStorage.setItem(FEEDBACK_SENT_KEY, JSON.stringify({ at: Date.now(), via: 'github' })); } catch { /* 無視 */ } }
      return r;
    },
    onState: (st) => { app.autoSendState = st; saveAutoState(st); updateBotPill(); },
  });
  app.autoSendState = app.autoSend.state();
  // 前回、送る前にタブを閉じた分があれば知らせて送る
  if (restore.pendingSince && autoEnabled()) { toast('前回送れなかったボットへの修正があります。自動で送ります'); app.autoSend.flush(); }
  updateBotPill();
}
const clock = (ms) => { const d = new Date(ms + 9 * 3600 * 1000); return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`; };
/** ヘッダーの小さなピル（編成・進行）: ボット送信の状態 */
function updateBotPill() {
  const pill = $('bot-pill');
  if (!pill) return;
  const st = app.autoSendState;
  const show = (isPlanRoute(app.route) || app.route === 'live') && Boolean(app.ghPrefs && app.ghPrefs.token) && st;
  pill.hidden = !show;
  if (!show) return;
  const label = !st.enabled ? 'ボット送信：自動オフ'
    : st.status === 'sending' ? 'ボット送信：送信中…'
      : st.status === 'pending' ? `ボット送信：送信待ち${st.nextAt ? `（${clock(st.nextAt)}ごろ）` : ''}`
        : st.status === 'error' ? 'ボット送信：失敗（やり直します）'
          : st.status === 'stopped' ? 'ボット送信：止めました（要確認）'
            : st.lastSentAt ? `ボット送信：済 ${clock(st.lastSentAt)}` : 'ボット送信：変更なし';
  pill.textContent = label;
  pill.dataset.state = st.enabled ? st.status : 'off';
  pill.title = st.reason ? `理由：${st.reason}（押すと今すぐ送り直します）` : '押すと今すぐ送ります（自動送信は［ツール…］で切り替え）';
}
app.updateBotPill = updateBotPill;
app.setAutoSend = (on) => {
  app.saveGhPrefs({ auto: Boolean(on) });
  if (app.autoSend) app.autoSend.setEnabled(autoEnabled());
  updateBotPill();
};

/** GitHub の feedback/show-feedback.json に保存（GET で sha → PUT。ぶつかったら 1 回だけやり直す） */
app.sendFeedbackGitHub = async (v) => {
  if (app.ui.fbBusy) return;
  app.saveGhPrefs(v);
  const p = app.ghPrefs;
  app.ui.fbBusy = true;
  app.ui.fbMsg = { kind: 'ok', text: 'GitHub に保存しています…' };
  app.render();
  const content = `${JSON.stringify(app.buildFeedback(), null, 2)}\n`;
  const r = await saveFeedbackToGitHub({ repo: p.repo, branch: p.branch, token: p.token, content });
  app.ui.fbBusy = false;
  if (r.ok) {
    const url = r.commitUrl && /^https:\/\/github\.com\//.test(r.commitUrl) ? r.commitUrl : null;
    app.ui.fbMsg = { kind: 'ok', text: `GitHub に保存しました（${p.repo} の ${p.branch}・feedback/show-feedback.json）。`, url };
    if (app.autoSend) app.autoSend.markSent(content);
    app.markFeedbackSent('github');
  } else {
    app.ui.fbMsg = { kind: 'error', text: `保存できませんでした：${r.message}` };
    app.render();
  }
};

// ---------------------------------------------------------------- 話題の中の並び・自分で追加した画像（進行の改修）

/** 進行の並び（手動順 → 無ければ インプレ順／古い順。データに無い投稿と画像は後ろ） */
app.itemsFor = (topic) => {
  if (!topic || !app.saved) return [];
  const wk = app.weekState();
  const imgs = (wk.images || []).filter((x) => x.topicId === topic.id);
  return topicItemIds(topic, { postsById: app.postsById, order: wk.live.order, manual: wk.postOrder[topic.id] || null, images: imgs });
};
app.topicImages = (topicId) => (app.weekState().images || []).filter((x) => x.topicId === topicId);

/** 話題の中の手動順を保存（先頭が代表投稿。元に戻せる） */
app.setItemOrder = (topicId, list, label = '投稿の並べ替え') => {
  app.edit(label, (w) => { w.postOrder = { ...w.postOrder, [topicId]: [...list] }; });
};
/** 手動順をやめて インプレ順／古い順 に */
app.setLiveOrder = (topicId, order) => {
  const wk = app.weekState();
  if (wk.postOrder[topicId]) app.edit('手動順をやめる', (w) => { const po = { ...w.postOrder }; delete po[topicId]; w.postOrder = po; w.live = liveReduce(w.live, { type: 'order', order }, app.cues); });
  else app.liveAction('order', { order });
};
/** 話題から外す（投稿は 1 件の話題へ、データに無い投稿は外す、画像は消す） */
app.removeItem = (topic, id, toastText = null) => {
  app.edit('話題から外す', (w) => {
    if (isImageItem(id)) w.images = w.images.filter((x) => `img:${x.id}` !== id);
    else if ((topic.missingIds || []).includes(id)) {
      w.overrides.manual = w.overrides.manual.map((m) => (m.id === topic.id ? { ...m, missing: (m.missing || []).filter((x) => x !== id) } : m));
      if (w.topicLinks && w.topicLinks[topic.id]) w.topicLinks = { ...w.topicLinks, [topic.id]: w.topicLinks[topic.id].filter((x) => x !== id) };
    }
    else { keepSourceTopic(w, topic, [id], { keepEmpty: true }); w.overrides.moves = { ...w.overrides.moves, [id]: `p:${id}` }; }
    if (w.postOrder[topic.id]) w.postOrder = { ...w.postOrder, [topic.id]: w.postOrder[topic.id].filter((x) => x !== id) };
  }, { toastText: toastText || (isImageItem(id) ? '画像を外しました' : '話題から外しました（受信箱に戻りました）') });
};
/** この投稿を削除（非表示。画像は外す） */
app.hideItem = (topic, id) => {
  if (isImageItem(id)) { app.removeItem(topic, id); return; }
  app.edit('投稿の削除', (w, s) => {
    s.hiddenPosts = hidePost(s, id, app.weekKey, Date.now(), topic.name).hiddenPosts;
    if (w.postOrder[topic.id]) w.postOrder = { ...w.postOrder, [topic.id]: w.postOrder[topic.id].filter((x) => x !== id) };
  }, { toastText: '投稿を削除しました（どの話題にも出しません。ゴミ箱から戻せます）' });
};

/**
 * まとまりに X の URL から投稿を足す（1 回の編集。Ctrl+Z で戻せる）。
 * 返り値: { result（addPostsToTopic の結果）, invalid（読み取れなかった文字列）} 。別のまとまりにある投稿は move が true のときだけ移す
 */
app.addUrlsToTopic = (topicId, text, move = false) => {
  const t = app.topicsById.get(topicId);
  const ex = extractStatusIds(text);
  if (!t) return { result: null, invalid: ex.invalid };
  let result = null;
  const ids = ex.ids.map((x) => x.id);
  // 移すものがあるかを先に確かめる（ここでは書き換えない）
  const probe = addPostsToTopic(JSON.parse(JSON.stringify(app.weekState())), t, ids, { postsById: app.basePostsById, postTopic: app.postTopic, topicsById: app.topicsById, inRange: new Set(app.weekPosts.map((p) => p.id)), move });
  if (!probe.added.length && !probe.missing.length) return { result: probe, invalid: ex.invalid };
  app.edit(`URL で追加「${t.name}」`, (w) => {
    result = addPostsToTopic(w, t, ids, { postsById: app.basePostsById, postTopic: app.postTopic, topicsById: app.topicsById, inRange: new Set(app.weekPosts.map((p) => p.id)), move });
  }, { autoKind: 'url', toastText: `「${t.name}」に ${probe.added.length + probe.missing.length}件追加しました${probe.missing.length ? `（うちデータに無い投稿 ${probe.missing.length}件は本文を取りに行きます）` : ''}` });
  if (result && result.missing.length) enqueueMeta(result.missing.map((id) => ({ id, week: app.weekKey })));
  return { result, invalid: ex.invalid };
};

// ---------------------------------------------------------------- データに無い投稿の本文・投稿者（X の oEmbed。1 件ずつ 500ms 以上あけて）

const metaQueue = [];
let metaBusy = false;
const metaTried = new Set();
function enqueueMeta(list) {
  for (const x of list) {
    const k = `${x.week}|${x.id}`;
    if (metaTried.has(k) || app.basePostsById.has(x.id)) continue;
    metaTried.add(k);
    metaQueue.push(x);
  }
  runMeta();
}
async function runMeta() {
  if (metaBusy) return;
  metaBusy = true;
  try {
    while (metaQueue.length) {
      const { id, week } = metaQueue.shift();
      let meta;
      try { meta = { ...(await fetchOembed(id)), fetchedAt: Date.now(), error: null }; } catch (err) { meta = { author: '', handle: '', text: '', date: '', fetchedAt: Date.now(), error: (err && err.message) || '取得できませんでした' }; }
      const w = app.saved.weeks[week];
      if (w) {
        w.linkMeta = { ...(w.linkMeta || {}), [id]: sanitizeLinkMeta(meta) };
        persist();
        if (week === app.weekKey) { app.metaVersion = (app.metaVersion || 0) + 1; if (!isEditable(document.activeElement)) renderRoute(); }
      }
      await new Promise((r) => setTimeout(r, OEMBED_GAP_MS));
    }
  } finally { metaBusy = false; }
}
/** 起動時: 本文をまだ取っていないデータに無い投稿（URL で追加・台本）を順に */
function enqueueMissingMeta() {
  const list = [];
  for (const [week, w] of Object.entries(app.saved.weeks || {})) {
    const meta = w.linkMeta || {};
    const ids = [...Object.values(w.topicLinks || {}).flat(), ...((w.overrides && w.overrides.manual) || []).flatMap((m) => m.missing || [])];
    for (const id of ids) if (!meta[id] && !app.basePostsById.has(id)) list.push({ id, week });
  }
  enqueueMeta(list);
}
app.enqueueMissingMeta = enqueueMissingMeta;
/** データに無い投稿の本文・投稿者（今の番組週）。posts.json にあれば null（本物のデータ優先） */
app.linkMetaOf = (id) => {
  if (app.basePostsById.has(id)) return null;
  const w = app.weekState();
  return (w.linkMeta && w.linkMeta[id]) || null;
};
/** データに無い投稿のジャンル（手で変えたらそれ、無ければ本文からの推定）。{ genre, estimated } か null */
app.missingGenre = (id) => {
  const o = app.saved.genreOverrides && app.saved.genreOverrides[id];
  if (o && o.genre) return { genre: o.genre, estimated: false };
  const m = app.linkMetaOf(id);
  if (!m || !m.text) return null;
  const e = estimateGenre(m.text, { dict: app.saved.dict, holdTerms: app.saved.holdTerms });
  return e ? { genre: e.genre, estimated: true, via: e.via } : null;
};

// 画像の中身（IndexedDB）のキャッシュ: id → { url（表示用 object URL）, obs（OBS 用 data URL） }
app.imageCache = new Map();
const imageLoads = new Map();
let imageRenderTimer = null;
app.imageData = (id) => app.imageCache.get(id) || null;
app.loadImage = (id) => {
  if (app.imageCache.has(id)) return Promise.resolve(app.imageCache.get(id));
  if (imageLoads.has(id)) return imageLoads.get(id);
  const pr = getImage(id).then((rec) => {
    if (!rec) throw new Error('画像の中身が見つかりません（別のパソコン・ブラウザで追加した画像です）');
    const v = { url: rec.full ? URL.createObjectURL(rec.full) : rec.obs, obs: rec.obs };
    app.imageCache.set(id, v);
    clearTimeout(imageRenderTimer);
    imageRenderTimer = setTimeout(() => { if (!isEditable(document.activeElement)) renderRoute(); }, 30);
    return v;
  }).finally(() => imageLoads.delete(id));
  imageLoads.set(id, pr);
  return pr;
};

/** 画像を話題に追加（ファイル選択・ドラッグ＆ドロップ・貼り付け）。縮小して IndexedDB へ、情報は保存データへ（元に戻せる） */
app.addImages = async (files, topicId) => {
  const list = [...(files || [])].filter(Boolean);
  if (!list.length || !topicId) return [];
  const added = [];
  const errors = [];
  for (const f of list) {
    const bad = checkImageFile(f);
    if (bad) { errors.push(bad); continue; }
    try {
      const img = await decodeImage(f);
      const srcType = f.type === 'image/png' ? 'image/png' : 'image/jpeg';
      const full = await shrinkImage({ w: img.w, h: img.h, type: srcType }, { maxSide: IMAGE_LIMITS.storeSide, maxBytes: IMAGE_LIMITS.storeBytes }, canvasEncoder(img.source, 'blob'));
      const obs = await shrinkImage({ w: img.w, h: img.h, type: srcType }, { maxSide: IMAGE_LIMITS.obsSide, maxBytes: IMAGE_LIMITS.obsDataUrl }, canvasEncoder(img.source, 'dataurl'));
      const id = newImageId();
      const hash = await shortHash(obs.data);
      await putImage({ id, full: full.data, obs: obs.data, type: full.type, at: Date.now() });
      app.imageCache.set(id, { url: URL.createObjectURL(full.data), obs: obs.data });
      added.push({ id, topicId, caption: '', w: full.w, h: full.h, type: full.type, bytes: full.bytes, hash, at: Date.now() });
    } catch (err) {
      errors.push(err && err.message ? err.message : '画像を追加できませんでした');
    }
  }
  if (added.length) {
    app.edit('画像の追加', (w) => { w.images = [...(w.images || []), ...added]; }, { toastText: `画像を ${added.length}枚追加しました${errors.length ? `（${errors.length}枚は追加できませんでした：${errors[0]}）` : ''}` });
  } else if (errors.length) toast(`画像を追加できませんでした：${errors[0]}`);
  return added;
};
app.setImageCaption = (id, caption) => {
  app.update((w) => { w.images = w.images.map((x) => (x.id === id ? { ...x, caption: String(caption || '').slice(0, 200) } : x)); }, { render: false, debounce: true });
};
/** 書き出しに入れる画像（data URL。保存用の大きさ） */
app.exportImages = async () => {
  const ids = new Set(Object.values(app.saved.weeks).flatMap((w) => (w.images || []).map((x) => x.id)));
  const out = {};
  for (const id of ids) {
    try {
      const rec = await getImage(id);
      if (!rec) continue;
      out[id] = rec.full ? await blobToDataUrl(rec.full) : rec.obs;
      if (rec.obs) out[`${id}:obs`] = rec.obs;
    } catch { /* 読めない画像は飛ばす */ }
  }
  return out;
};
/** 書き出しファイルの画像を取り込む */
app.importImages = async (map) => {
  let n = 0;
  for (const [key, data] of Object.entries(map || {})) {
    if (key.endsWith(':obs') || !/^[a-z0-9]{4,40}$/.test(key) || typeof data !== 'string' || !/^data:image\/(jpeg|png|webp);base64,/.test(data)) continue;
    try {
      const blob = dataUrlToBlob(data);
      const obs = typeof map[`${key}:obs`] === 'string' && validImageDataUrl(map[`${key}:obs`]) ? map[`${key}:obs`] : data;
      await putImage({ id: key, full: blob, obs, type: blob.type, at: Date.now() });
      app.imageCache.delete(key);
      n++;
    } catch { /* 飛ばす */ }
  }
  return n;
};
function dataUrlToBlob(data) {
  const [head, b64] = data.split(',');
  const type = (/^data:([^;]+);/.exec(head) || [])[1] || 'image/jpeg';
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}
function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = () => reject(r.error); r.readAsDataURL(blob); });
}
/** 起動時: どの週からも使われていない画像の中身を消す（元に戻すの履歴は再読み込みで消えるので安全） */
async function cleanupImages() {
  try {
    const used = new Set(Object.values(app.saved.weeks).flatMap((w) => (w.images || []).map((x) => x.id)));
    for (const k of await imageKeys()) if (!used.has(k)) await deleteImage(k);
  } catch { /* 使えないブラウザは何もしない */ }
}

// ---------------------------------------------------------------- 投稿を開く専用ウィンドウ（名前付きポップアップ）

app.viewerPrefs = (() => { try { return parseViewerPrefs(localStorage.getItem(VIEWER_PREF_KEY)); } catch { return parseViewerPrefs(null); } })();
app.saveViewerPrefs = (v) => {
  app.viewerPrefs = parseViewerPrefs({ ...app.viewerPrefs, ...v });
  try { localStorage.setItem(VIEWER_PREF_KEY, JSON.stringify(app.viewerPrefs)); } catch { /* 保存できなくても今回は使う */ }
};
/** 進行のリード文の開閉（localStorage） */
app.leadOpen = (() => { try { return localStorage.getItem('xtrend-show-lead-open') === '1'; } catch { return false; } })();
app.setLeadOpen = (open) => {
  app.leadOpen = Boolean(open);
  try { localStorage.setItem('xtrend-show-lead-open', open ? '1' : '0'); } catch { /* 保存できなくても今回は開閉する */ }
};
/** 専用ウィンドウで開く。ブロックされたら日本語で案内 */
app.openViewer = (url) => {
  const ok = openViewer(url, app.viewerPrefs);
  if (!ok) toast('ポップアップがブロックされました。アドレスバー右のアイコン（ポップアップのブロック）から、このサイトのポップアップを「常に許可」にしてください');
  return ok;
};
/** 画面（モニター）の一覧（Chrome の Window Management API。権限の確認が出る）。使えなければ null */
app.loadScreens = async () => {
  if (typeof window.getScreenDetails !== 'function') return null;
  try {
    const d = await window.getScreenDetails();
    app.screens = d.screens.map((x, i) => screenSnapshot(x, i)).filter(Boolean);
    return app.screens;
  } catch { app.screens = null; return null; }
};

/** 貼り付けた画像を入れる話題（進行は今の話題、編成はプレビュー中・開いているまとまり） */
app.pasteTopicId = () => {
  if (app.route === 'live') {
    const cue = app.cues[app.weekState().live.index];
    return cue && cue.kind === 'topic' ? cue.topicId : null;
  }
  if (app.route === 'plan') return boardPasteTopic(app);
  if (app.route === 'plan-folders') {
    const u = app.ui;
    const row = (u.rows || []).find((r) => r.key === u.focus);
    if (row && row.type === 'topic') return row.id;
    if (u.folder && u.folder.startsWith('topic:')) return u.folder.slice(6);
  }
  return null;
};

app.recompute = () => recompute(); // 計測・デバッグ用

/** 元のジャンル（上書き前。データのカテゴリから） */
app.origGenreOf = (id) => {
  const p = app.basePostsById.get(id);
  return p ? majorityGenre([p]) : null;
};

app.weekState = () => getWeek(app.saved, app.weekKey);
app.prevWeekKey = () => shiftWeekKey(app.weekKey, -1);
app.nextWeekKey = () => shiftWeekKey(app.weekKey, 1);
app.weekBookmarks = weekBookmarks;

// ================================================================ 状態の更新・保存

let saveTimer = null;
let sync = null;

function ensureWeek() {
  if (!app.saved.weeks[app.weekKey]) app.saved.weeks[app.weekKey] = defaultWeek();
  return app.saved.weeks[app.weekKey];
}

/**
 * 状態を変える。mut(week, saved) で書き換え、保存・同期・再描画。
 * opts: { topics: 話題を作り直す, render: 再描画, debounce: 保存を遅らせる（文字入力） }
 */
app.update = (mut, opts = {}) => {
  const { topics = false, render = true, debounce = false } = opts;
  const wk = ensureWeek();
  mut(wk, app.saved);
  if (topics) recompute();
  else app.cues = buildCues(wk.rundown, app.topicsById);
  if (debounce) {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(persist, 400);
  } else persist();
  publishLive();
  if (render) renderRoute();
};

/** 進行状態の変化を 1 か所から発行（段階2で OBS WebSocket へ流す） */
function publishLive() {
  if (!app.saved || !app.weekKey) return;
  publishLiveState({ weekKey: app.weekKey, live: app.weekState().live, cues: app.cues, topicsById: app.topicsById, itemsFor: app.itemsFor });
  sendOverlay();
}
app.publishLive = publishLive;

// ================================================================ OBS オーバーレイへの送信（段階2）
// 送り手は進行画面（#live）と OBS セットアップ画面だけ。同じブラウザ内は BroadcastChannel、OBS へは WebSocket（emit_event）。
// 変化したときに seq を進めて送り、RESEND_MS ごとに同じものを再送（後から開いたパーツが追いつく）。

// コーナータイトルの時刻は進行の記録（live.enteredAt＝そのコーナーに初めて入った時刻）を使うので、開き直しても出し直さない
const overlay = { sid: Math.random().toString(36).slice(2, 10), seq: 0, last: null, bc: null, effect: null };
try { if ('BroadcastChannel' in window) overlay.bc = new BroadcastChannel(OVERLAY_CHANNEL); } catch { overlay.bc = null; }

function isSender() {
  return app.ready && (app.route === 'live' || app.route === 'obs-setup');
}

function currentPayload() {
  const wk = app.weekState();
  return buildPayload({
    live: wk.live, cues: app.cues, topicsById: app.topicsById, postsById: app.postsById, showName: app.saved.showName,
    title: typeof wk.title === 'string' && wk.title.trim() ? wk.title : '',
    // 段階4: 直近の演出（EFFECT_TTL_MS の間だけ載せる。受け手は id で二重に出さない）
    effect: overlay.effect && Date.now() - overlay.effect.at < EFFECT_TTL_MS ? overlay.effect : null,
    // 進行の並び（手動順・古い順・画像）と画像の情報
    itemsFor: app.itemsFor, imagesById: new Map((wk.images || []).map((x) => [x.id, x])),
  });
}

// 「今の投稿」が画像のとき: 画像の本体（data URL）は id とハッシュで管理し、新しい画像に変わったときと、
// 後から開いたパーツ向けに 30 秒おきにだけ media として付ける（5 秒おきの再送には付けない）
let mediaState = { hash: null, at: 0 };
function withMedia(p, force = false) {
  const post = p && p.card && p.card.post;
  if (!post || post.kind !== 'image' || !post.image) return p;
  const data = app.imageData(post.image.id);
  if (!data || !data.obs) { app.loadImage(post.image.id).then(() => { if (overlay.last === p) transmit(p, true); }).catch(() => {}); return p; }
  const plan = mediaPlan(mediaState, post, Date.now(), force);
  mediaState = plan.state;
  if (!plan.attach) return p;
  return { ...p, media: { id: post.image.id, hash: post.image.hash, dataUrl: data.obs } };
}

function transmit(p, forceMedia = false) {
  const out = withMedia(p, forceMedia);
  app.lastSent = out;
  if (overlay.bc) { try { overlay.bc.postMessage(out); } catch { /* 無視 */ } }
  if (app.obs && app.obs.status().state === 'connected') app.obs.emit(OBS_EVENT_NAME, out).then(() => updateObsPill());
}

function sendOverlay(force = false) {
  if (!isSender() || !app.saved) return;
  const p = currentPayload();
  if (!force && samePayload(p, overlay.last)) return;
  p.sid = overlay.sid;
  p.seq = ++overlay.seq;
  overlay.last = p;
  app.lastPayload = p;
  transmit(p);
}
app.sendOverlay = sendOverlay;

function resendOverlay() {
  if (!isSender()) return;
  if (!overlay.last) { sendOverlay(true); return; }
  transmit(overlay.last);
}

// ---------------------------------------------------------------- 演出（段階4）

const fxCooldown = createCooldown();
/** 演出を出す（パレットのボタン・Shift+1〜6）。同じ演出の 1 秒以内の連打は無視。出したら effect を返す */
app.fireEffect = (kind, params = {}) => {
  if (!effectDef(kind) || !fxCooldown(kind)) return null;
  const e = makeEffect(kind, params);
  if (!e) return null;
  overlay.effect = e;
  app.lastEffect = e;
  sendOverlay();
  // 載せておく時間が過ぎたら外す（次の変化か再送で effect: null になる）
  setTimeout(() => { if (overlay.effect === e) { overlay.effect = null; sendOverlay(); } }, EFFECT_TTL_MS + 50);
  return e;
};
app.fxOpen = (() => { try { return localStorage.getItem('xtrend-show-fx-open') === '1'; } catch { return false; } })();
app.setFxOpen = (open) => {
  app.fxOpen = Boolean(open);
  try { localStorage.setItem('xtrend-show-fx-open', open ? '1' : '0'); } catch { /* 保存できなくても切り替える */ }
  app.render();
};

// ---------------------------------------------------------------- OBS 接続（設定は localStorage）

function loadObsPrefs() {
  try { return parseObsPrefs(localStorage.getItem(OBS_PREF_KEY)); } catch { return parseObsPrefs(null); }
}
app.obsPrefs = loadObsPrefs();
app.obsSavePrefs = (prefs) => {
  app.obsPrefs = { ...app.obsPrefs, ...prefs };
  try { localStorage.setItem(OBS_PREF_KEY, JSON.stringify(app.obsPrefs)); } catch { /* 保存できなくても動く */ }
};

function updateObsPill() {
  const pill = $('obs-pill');
  if (!pill) return;
  const st = app.obs ? app.obs.status() : { state: 'idle' };
  // 進行の固定ヘッダー内のピルも
  for (const x of document.querySelectorAll('[data-obs-pill]')) { x.textContent = obsStatusLabel(st); x.dataset.state = st.state; x.title = st.reason || 'OBS との連動の設定'; }
  pill.hidden = !(app.route === 'live' || app.route === 'obs-setup' || app.route === 'comments');
  pill.textContent = obsStatusLabel(st);
  pill.dataset.state = st.state;
  pill.title = st.reason || 'OBS との連動の設定';
}

function ensureObs() {
  if (app.obs) return app.obs;
  app.obs = createObsClient({
    onStatus: (st) => {
      updateObsPill();
      if (st.state === 'connected') { sendOverlay(true); if (chatActive()) sendChat(); }
      if (app.ui.obsDlg) refreshObsDialog(st);
    },
  });
  return app.obs;
}
app.obsConnect = (prefs) => {
  app.obsSavePrefs({ ...prefs, enabled: true });
  ensureObs().connect(app.obsPrefs);
};
app.obsDisconnect = () => {
  app.obsSavePrefs({ enabled: false });
  if (app.obs) app.obs.disconnect();
};
/** テスト表示（見本の話題・投稿カード・コーナータイトル）。数秒後に今の進行状態に戻す */
app.obsTest = () => {
  const p = demoPayload();
  p.sid = overlay.sid;
  p.seq = ++overlay.seq;
  transmit(p);
  const on = app.obs && app.obs.status().state === 'connected';
  toast(on ? 'テスト表示を OBS に送りました（8 秒後に今の進行状態に戻します）' : 'OBS に接続していないので、このブラウザで開いたパーツにだけテスト表示を送りました');
  setTimeout(() => sendOverlay(true), 8000);
};

// ================================================================ YouTube ライブのコメント（読み取り専用・API キー。ytchat.js）
// 取得は画面（ルート）に関係なく続ける。新しいコメントは type: 'chat' のメッセージで OBS（接続中なら）と同じブラウザのパーツへ。
// API キー・設定は localStorage（xtrend-show-ytchat）だけ。コメントの一覧は保存しない（固定コメントだけ 3 時間まで復元）。
// 同じブラウザで複数のウィンドウ（進行・コメント）を開いたときは、取りまとめ役の 1 つだけが取得・OBS への送信をする（chatsync.js）。

function loadChatPrefs() {
  try { return parseChatPrefs(localStorage.getItem(YT_CHAT_PREF_KEY)); } catch { return parseChatPrefs(null); }
}
app.chatPrefs = loadChatPrefs();
// 確認用（E2E）: 取得間隔の最短を短くする（localStorage xtrend-show-ytchat-fast＝ms。ふだんは使わない）
const chatFastMs = (() => { try { const n = Number(localStorage.getItem('xtrend-show-ytchat-fast')); return Number.isFinite(n) && n > 0 ? n : null; } catch { return null; } })();
app.chat = {
  status: 'idle', reason: '', code: '', via: null, fallback: '', videoId: null, found: null, log: [], count: 0, hidden: new Set(), banned: new Set(),
  calls: { videos: 0, messages: 0, stream: 0, channels: 0, playlistItems: 0, search: 0 }, pin: restorePin(app.chatPrefs), demoUntil: 0,
};
let chatPoller = null; // createChatClient（プッシュ→だめなら数秒おき）
let chatFinder = null; // チャンネルから今の配信を探す
// 「OBS にも見本を出す」: { obs, timer（見本を流す）, i }。取りまとめ役だけが持つ
let chatPreview = null;
app.chatPreviewMirror = false; // ほかのウィンドウが取りまとめ役のとき、その状態を映す
let chatNg = ngMatcher(parseNgWords(app.chatPrefs.ng));
const chatWire = { sid: Math.random().toString(36).slice(2, 10), seq: 0 };

const chatRunning = () => isCollecting(app.chat.status);
function chatActive() {
  return chatRunning() || Boolean(app.chat.pin) || app.chat.demoUntil > Date.now() || Boolean(chatPreview && chatPreview.obs);
}
app.chatRunning = chatRunning;
app.chatUnits = () => quotaUnits(app.chat.calls);
/** 保存している流れ方（レイアウト） */
function chatCfg() {
  const p = app.chatPrefs;
  return sanitizeChatCfg({ ...p.layout, flow: p.flow });
}
app.chatCfg = chatCfg;

// ---------------------------------------------------------------- 複数ウィンドウ（取りまとめ役＝leader だけが取得・送信）

const syncMe = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const syncLock = createLeaderLock({
  me: syncMe,
  storage: { get: (k) => localStorage.getItem(k), set: (k, v) => localStorage.setItem(k, v), remove: (k) => localStorage.removeItem(k) },
});
const syncFilter = createSyncFilter(syncMe);
let syncBc = null;
try { if ('BroadcastChannel' in window) syncBc = new BroadcastChannel(SYNC_CHANNEL); } catch { syncBc = null; }
let syncSeq = 0;
const isLeader = () => syncLock.role === 'leader';
app.chatIsLeader = isLeader;
app.chatSyncId = syncMe;
function syncPost(type, body = {}) {
  if (!syncBc) return;
  try { syncBc.postMessage(envelope(syncMe, ++syncSeq, type, body)); } catch { /* 無視 */ }
}
let stateTimer = null;
/** 取りまとめ役: 状態（一覧を含む）をほかのウィンドウへ（120ms にまとめる。now なら すぐ） */
function broadcastState(now = false) {
  if (!isLeader() || !syncBc) return;
  const send = () => { stateTimer = null; syncPost('state', { snap: chatSnapshot(app.chat, { flow: app.chatPrefs.flow, previewObs: Boolean(chatPreview && chatPreview.obs) }) }); };
  if (now) { clearTimeout(stateTimer); send(); return; }
  if (!stateTimer) stateTimer = setTimeout(send, 120);
}
/** 取りまとめ役でなければ、操作を取りまとめ役へ送る */
function viaLeader(name, fn) {
  return (...args) => {
    if (isLeader()) return fn(...args);
    syncPost('cmd', { name, args: args.map((x) => (x === undefined ? null : x)) });
    return true;
  };
}
function onSyncMessage(msg) {
  if (!syncFilter.accept(msg)) return;
  if (msg.type === 'hello') { if (isLeader()) broadcastState(true); return; }
  if (msg.type === 'bye') { setTimeout(syncTick, 50); return; }
  if (msg.type === 'state' && !isLeader() && msg.snap) {
    app.chat = { ...applySnapshot(app.chat, msg.snap), demoUntil: app.chat.demoUntil };
    app.chatPreviewMirror = Boolean(msg.snap.previewObs);
    if (typeof msg.snap.flow === 'boolean') app.chatPrefs = { ...app.chatPrefs, flow: msg.snap.flow };
    refreshChat();
    return;
  }
  if (msg.type === 'cmd' && isLeader() && SYNC_COMMANDS.includes(msg.name)) {
    const a = Array.isArray(msg.args) ? msg.args : [];
    const run = {
      start: () => leaderStart(a[0] == null ? undefined : a[0]), stop: () => leaderStop(), pin: () => leaderPin(a[0]), unpin: () => leaderUnpin(),
      hide: () => leaderHide(a[0]), flow: () => leaderSetFlow(a[0]), demo: () => leaderDemo(), previewObs: () => leaderPreviewObs(a[0]),
      layout: () => applyLayoutFromOther(a[0]), prefs: () => reloadPrefsFromStorage(), autostart: () => leaderAutoStart({ force: Boolean(a[0]) }),
    }[msg.name];
    if (run) run();
  }
}
if (syncBc) syncBc.onmessage = (e) => onSyncMessage(e.data);
/** 2 秒ごと: 鍵を更新・確かめる。役が変わったら引き継ぐ／降りる */
function syncTick() {
  const r = syncLock.tick(Date.now());
  if (!r.changed) return r.role;
  if (r.role === 'leader') becomeLeader();
  else becomeFollower();
  return r.role;
}
function becomeLeader() {
  app.chat.demoUntil = 0;
  // ほかのウィンドウが取得中のまま閉じた・止まった → このウィンドウで続ける（新しい接続。最初の分はログだけ）
  if (app.ready && isCollecting(app.chat.status)) {
    app.chat.status = 'stopped';
    leaderStart(app.chatPrefs.url || '', { resume: true });
    toast('別ウィンドウが閉じられたため、このウィンドウで取得を続けています');
  }
  if (app.chatPreviewMirror) leaderPreviewObs(true);
  app.chatPreviewMirror = false;
  ensureObsForChat();
  if (chatActive()) sendChat();
  broadcastState(true);
  refreshChat();
}
function becomeFollower() {
  // ほかのウィンドウが取りまとめ役になった（このウィンドウが止まっていた間に引き継がれた）: 取得と見本をやめて、映す側へ
  if (chatPoller) { chatPoller.stop(); chatPoller = null; }
  if (chatFinder) { chatFinder.stop(); chatFinder = null; }
  if (chatPreview && chatPreview.timer) clearInterval(chatPreview.timer);
  chatPreview = null;
  syncPost('hello');
  refreshChat();
}
window.addEventListener('pagehide', () => {
  if (!isLeader()) return;
  syncLock.release();
  syncPost('bye');
});
// ほかのウィンドウが設定を変えた（API キー・NG・レイアウト など）
window.addEventListener('storage', (e) => {
  if (e.key === YT_CHAT_PREF_KEY) reloadPrefsFromStorage();
  if (e.key === LOCK_KEY && !e.newValue && !isLeader()) setTimeout(syncTick, 50);
});

// ---------------------------------------------------------------- オーバーレイへ（取りまとめ役だけ）

/** オーバーレイへ（同じブラウザは BroadcastChannel、OBS は接続中なら emit_event）。add・remove が無くても固定・設定は毎回載る。
 *  「OBS にも見本を出す」がオンなら、見本の固定コメント */
function sendChat({ add = [], remove = [] } = {}) {
  if (!isLeader()) return;
  const pv = chatPreview && chatPreview.obs;
  // 「:face-blue-smiling:」のような絵文字の文字は画面に出さない（設定。既定オン）。外して空になった普通のコメントは流さない
  if (app.chatPrefs.hideEmojiCodes !== false) {
    add = add.map((it) => (it && typeof it.text === 'string' ? { ...it, text: stripEmojiCodes(it.text) } : it)).filter((it) => it && (it.text || it.kind !== 'text'));
  }
  let pin = pv ? demoChatPin(0) : app.chat.pin;
  if (pin && !pv && app.chatPrefs.hideEmojiCodes !== false && typeof pin.text === 'string') pin = { ...pin, text: stripEmojiCodes(pin.text) || pin.text };
  const msg = buildChatMessage({
    sid: chatWire.sid, seq: ++chatWire.seq, at: Date.now(), add, remove,
    pin, cfg: pv ? { ...chatCfg(), flow: true } : chatCfg(),
  });
  app.lastChatSent = msg;
  if (overlay.bc) { try { overlay.bc.postMessage(msg); } catch { /* 無視 */ } }
  if (app.obs && app.obs.status().state === 'connected') app.obs.emit(OBS_EVENT_NAME, msg);
}
let sendSoonTimer = null;
let sendSoonLast = 0;
/** レイアウトを動かしている間: 100ms ごとまでに送る */
function sendChatSoon() {
  if (sendSoonTimer) return;
  const wait = Math.max(0, sendSoonLast + 100 - Date.now());
  sendSoonTimer = setTimeout(() => { sendSoonTimer = null; sendSoonLast = Date.now(); sendChat(); }, wait);
}
function resendChat() {
  if (isLeader() && chatActive()) sendChat();
}
function refreshChat() {
  if (app.ready && (app.route === 'live' || app.route === 'comments')) refreshChatPanel(app);
  broadcastState();
}
app.refreshChat = refreshChat;
/** 設定を保存（いま保存されているものに patch を重ねる＝ほかのウィンドウの変更を消さない） */
function saveChatPrefs(patch) {
  let cur = null;
  try { cur = JSON.parse(localStorage.getItem(YT_CHAT_PREF_KEY) || 'null'); } catch { cur = null; }
  const merged = parseChatPrefs({ ...(cur && typeof cur === 'object' ? cur : app.chatPrefs), ...patch });
  try { localStorage.setItem(YT_CHAT_PREF_KEY, JSON.stringify(merged)); } catch { /* 保存できなくても動く */ }
}
/** NG ワードを変えたら一覧の印を付け直し、NG になったものは画面から消す（取りまとめ役） */
function recheckNg() {
  chatNg = ngMatcher(parseNgWords(app.chatPrefs.ng));
  const remove = [];
  app.chat.log = app.chat.log.map((e) => {
    const word = chatNg(e) || null;
    if (word && !e.ng) remove.push(e.id);
    return word === e.ng ? e : { ...e, ng: word };
  });
  if (app.chat.pin && remove.includes(app.chat.pin.id)) setChatPin(null);
  if (remove.length) sendChat({ remove });
}
/** 保存されている設定を読み直す（ほかのウィンドウが変えたとき） */
function reloadPrefsFromStorage() {
  const prev = app.chatPrefs;
  const next = loadChatPrefs();
  // 自分が取りまとめ役なら、固定したコメントは自分のものが正しい
  app.chatPrefs = isLeader() ? { ...next, pin: prev.pin, pinnedAt: prev.pinnedAt } : next;
  if (isLeader()) {
    if (next.ng !== prev.ng) recheckNg();
    if (chatPoller && next.interval !== prev.interval) chatPoller.setInterval(chatFastMs || next.interval);
    if (JSON.stringify(next.layout) !== JSON.stringify(prev.layout) || next.flow !== prev.flow) sendChatSoon();
  }
  if (app.refreshLayoutEditor) app.refreshLayoutEditor();
  refreshChat();
}
/** 設定を保存（⚙ 設定から。取りまとめ役が反映） */
app.chatSavePrefs = (patch) => {
  const prev = app.chatPrefs;
  app.chatPrefs = parseChatPrefs({ ...app.chatPrefs, ...patch });
  if (patch && 'channel' in patch && (!app.chatPrefs.channelInfo || app.chatPrefs.channelInfo.input !== app.chatPrefs.channel)) {
    app.chatPrefs = { ...app.chatPrefs, channelInfo: null };
    patch = { ...patch, channelInfo: null };
  }
  saveChatPrefs(patch);
  if (isLeader()) {
    if (patch && 'ng' in patch && patch.ng !== prev.ng) recheckNg();
    if (chatPoller) chatPoller.setInterval(chatFastMs || app.chatPrefs.interval);
    sendChat();
  } else syncPost('cmd', { name: 'prefs', args: [] });
  refreshChat();
};
function setChatPin(item) {
  app.chat.pin = item ? { id: item.id, kind: item.kind, text: item.text, name: item.name, icon: item.icon, amount: item.amount, color: item.color, at: Date.now() } : null;
  const patch = { pin: app.chat.pin, pinnedAt: app.chat.pin ? Date.now() : null };
  app.chatPrefs = { ...app.chatPrefs, ...patch };
  saveChatPrefs(patch);
}
/** 一覧から固定（NG・画面から消したものは固定できない） */
function leaderPin(id) {
  const e = app.chat.log.find((x) => x.id === id);
  if (!e || e.ng || app.chat.hidden.has(id)) return;
  setChatPin(e);
  sendChat();
  refreshChat();
}
function leaderUnpin() {
  setChatPin(null);
  sendChat();
  refreshChat();
}
/** 画面から消す（流れていれば消し、これから流さない。固定中なら外す） */
function leaderHide(id) {
  if (typeof id !== 'string') return;
  app.chat.hidden.add(id);
  if (app.chat.pin && app.chat.pin.id === id) setChatPin(null);
  sendChat({ remove: [id] });
  refreshChat();
}
function leaderSetFlow(on) {
  app.chatPrefs = { ...app.chatPrefs, flow: Boolean(on) };
  saveChatPrefs({ flow: Boolean(on) });
  sendChat();
  refreshChat();
}
app.chatPin = viaLeader('pin', leaderPin);
app.chatUnpin = viaLeader('unpin', leaderUnpin);
app.chatHide = viaLeader('hide', leaderHide);
app.chatSetFlow = viaLeader('flow', leaderSetFlow);
function ensureObsForChat() {
  if (app.obsPrefs.enabled && app.obsPrefs.auto && !app.obs) ensureObs().connect(app.obsPrefs);
}
function onChatBatch(norm, { backlog }) {
  const r = applyChatBatch(app.chat.log, norm.events, { backlog, ng: chatNg, hidden: app.chat.hidden, banned: app.chat.banned, max: CHAT_LOG_MAX });
  app.chat.log = r.log;
  app.chat.count += r.added;
  for (const b of r.banned) app.chat.banned.add(b);
  if (app.chat.pin && r.removed.includes(app.chat.pin.id)) setChatPin(null);
  const add = app.chatPrefs.flow ? r.flow : [];
  if (add.length || r.removed.length) sendChat({ add, remove: r.removed });
  refreshChat();
}
const countUnits = (kind) => { app.chat.calls[kind] = (app.chat.calls[kind] || 0) + 1; };
function chatStatusFrom(st) {
  const was = app.chat.status;
  Object.assign(app.chat, { status: st.status, reason: st.reason, code: st.code });
  if ('via' in st) app.chat.via = st.via;
  if ('fallback' in st) app.chat.fallback = st.fallback;
  if (st.status === 'error' && was !== 'error') toast(`コメント：${st.reason}`);
  refreshChat();
}
/** 動画（videoId）か、分かっていればチャット（chatId）につないで取得を始める */
function startChatClient({ videoId, chatId = null }) {
  if (chatPoller) chatPoller.stop();
  if (app.chat.videoId !== videoId) { app.chat.log = []; app.chat.count = 0; app.chat.hidden = new Set(); app.chat.banned = new Set(); }
  app.chat.videoId = videoId;
  chatPoller = createChatClient({
    key: app.chatPrefs.key, videoId, chatId, mode: app.chatPrefs.mode, interval: chatFastMs || app.chatPrefs.interval,
    gapMs: chatFastMs ? Math.min(chatFastMs, 5000) : undefined,
    fetchImpl: (u, o) => fetch(u, o),
    onUnits: countUnits,
    onStatus: chatStatusFrom,
    onBatch: onChatBatch,
  });
  chatPoller.start();
}
/** 開始（url を省略したら入力欄・前回の URL。URL が空でチャンネルを登録していれば、そのチャンネルの今の配信を探す）。
 *  resume: ほかのウィンドウから引き継いだ（一覧はそのまま。最初の分はログだけ） */
function leaderStart(url, { resume = false } = {}) {
  const input = String(url != null ? url : app.chatPrefs.url || '').trim();
  const fail = (reason) => { app.chat.status = 'error'; app.chat.reason = reason; app.chat.code = 'setup'; refreshChat(); toast(`コメント：${reason}`); return false; };
  if (!validKey(app.chatPrefs.key)) return fail('API キーが未設定です（「⚙ 設定」で入れてください）');
  if (!looksLikeGoogleKey(app.chatPrefs.key)) return fail('API キーの形が違います（「AIza」で始まるキーを「⚙ 設定」で入れ直してください）');
  if (chatPoller) { chatPoller.stop(); chatPoller = null; }
  if (chatFinder) { chatFinder.stop(); chatFinder = null; }
  if (!input) {
    const ch = parseChannelInput(app.chatPrefs.channel);
    if (!ch) return fail(app.chatPrefs.channel ? 'チャンネルを読み取れませんでした（「⚙ 設定」で @ハンドルか URL を入れてください）' : '配信の URL を入れるか、「⚙ 設定」でチャンネルを登録してください');
    app.chatPrefs = { ...app.chatPrefs, url: '' };
    saveChatPrefs({ url: '' });
    if (!resume) app.chat.found = null;
    app.chat.via = null;
    const cached = app.chatPrefs.channelInfo && app.chatPrefs.channelInfo.input === app.chatPrefs.channel ? app.chatPrefs.channelInfo : null;
    chatFinder = createLiveFinder({
      key: app.chatPrefs.key, channel: ch, cached, fetchImpl: (u, o) => fetch(u, o),
      cheapMs: chatFastMs ? Math.max(chatFastMs, 300) : undefined,
      onUnits: countUnits,
      onChannel: (info) => { const ci = { ...info, input: app.chatPrefs.channel }; app.chatPrefs = { ...app.chatPrefs, channelInfo: ci }; saveChatPrefs({ channelInfo: ci }); },
      onStatus: (st) => { if (st.status !== 'found' && st.status !== 'stopped') chatStatusFrom(st); },
      onFound: (v) => {
        chatFinder = null;
        app.chat.found = { title: v.title, videoId: v.videoId };
        startChatClient({ videoId: v.videoId, chatId: v.chatId });
      },
    });
    chatFinder.start();
    ensureObsForChat();
    sendChat();
    return true;
  }
  const id = parseVideoId(input);
  if (!id) return fail('配信の URL を読み取れませんでした（https://www.youtube.com/live/… や youtu.be/… の形。空にするとチャンネルから探します）');
  app.chatPrefs = { ...app.chatPrefs, url: input };
  saveChatPrefs({ url: input });
  if (!resume) app.chat.found = null;
  startChatClient({ videoId: id });
  ensureObsForChat();
  sendChat();
  return true;
}
function leaderStop() {
  if (chatPoller) chatPoller.stop();
  if (chatFinder) chatFinder.stop();
  chatPoller = null;
  chatFinder = null;
  app.chat.status = 'stopped';
  app.chat.reason = '';
  refreshChat();
}
/**
 * 進行の「配信開始」でコメントも始める（設定「配信開始でコメントも始める」。既定オン）。
 * 取得中なら何もしない。前回の URL とチャンネルの両方があれば、URL が今も配信中かを確かめ（1 単位）、違えばチャンネルから探す
 * （先週の URL のまま始めてしまわないように）。
 */
async function leaderAutoStart({ force = false } = {}) {
  if (chatRunning()) return false;
  const plan = autoStartPlan(app.chatPrefs, { force });
  if (plan.action === 'skip') {
    if (plan.reason === 'nokey') toast('コメントは自動で始まりませんでした（「コメント」→「⚙ 設定」で API キーを入れてください）');
    else if (plan.reason === 'nosource') toast('コメントは自動で始まりませんでした（「コメント」→「⚙ 設定」でチャンネルを登録するか、配信の URL を入れてください）');
    return false;
  }
  let url = plan.action === 'channel' ? '' : plan.url;
  if (plan.action === 'check') {
    try {
      const res = await fetch(videosUrl(parseVideoId(plan.url), app.chatPrefs.key), { method: 'GET', referrerPolicy: 'origin', credentials: 'omit', cache: 'no-store' });
      countUnits('videos');
      const body = await res.json().catch(() => null);
      const r = res.ok ? liveChatIdOf(body) : { error: true };
      if (r.error) url = ''; // 前回の URL は今は配信中でない → チャンネルから探す
    } catch {
      // つながらないときは前回の URL のまま（取得側が自動でやり直す）
    }
    if (chatRunning()) return false; // 確かめている間に手で始めた
  }
  const ok = leaderStart(url);
  if (ok) toast(url ? 'コメントの取得も始めました' : 'コメントの取得も始めました（チャンネルから今の配信を探しています）');
  return ok;
}
/** force: 設定「配信開始でコメントも始める」がオフでも始める（進行のバーの「開始」） */
app.chatAutoStart = viaLeader('autostart', (force) => { leaderAutoStart({ force: Boolean(force) }); return true; });
app.chatStart = viaLeader('start', (url) => leaderStart(url));
app.chatStop = viaLeader('stop', leaderStop);
app.chatToggle = (url) => (chatRunning() ? app.chatStop() : app.chatStart(url));
/** 見本を流す（API を使わない。OBS・このブラウザのパーツの確認用。一覧にも「見本」で入る） */
function leaderDemo() {
  const now = Date.now();
  const n = 10;
  app.chat.demoUntil = now + n * 800 + 3000;
  ensureObsForChat();
  for (let i = 0; i < n; i++) {
    setTimeout(() => {
      if (!isLeader()) return;
      const it = demoChatItem(i, Date.now(), 'sample');
      onChatBatch({ events: [{ type: 'add', item: it }] }, { backlog: false });
    }, i * 800);
  }
  const on = app.obs && app.obs.status().state === 'connected';
  toast(on ? '見本のコメントを OBS に流しています' : '見本のコメントを流しています（OBS に接続していないので、このブラウザで開いたパーツにだけ）');
}
app.chatDemo = viaLeader('demo', leaderDemo);

// ---------------------------------------------------------------- レイアウト（流れる範囲・固定コメントの箱）。コメントのページで直接動かす
// 動かすたびに OBS へ（100ms ごとまで）・自動で保存（400ms あとに）。「OBS にも見本を出す」は既定オフ（配信中にも使うため）。

let layoutSaveTimer = null;
let layoutSyncTimer = null;
let layoutSyncLast = 0;
/** レイアウトを変える（このウィンドウの操作）。保存は 400ms あとにまとめて */
app.chatLayoutSet = (cfg) => {
  const c = sanitizeChatCfg({ ...cfg, flow: app.chatPrefs.flow });
  const layout = { band: c.band, lanes: c.lanes, size: c.size, icon: c.icon, name: c.name, speed: c.speed, pin: c.pin };
  app.chatPrefs = { ...app.chatPrefs, layout };
  clearTimeout(layoutSaveTimer);
  app.chatLayoutSaving = true;
  layoutSaveTimer = setTimeout(() => {
    app.chatLayoutSaving = false;
    saveChatPrefs({ layout: app.chatPrefs.layout });
    if (app.onLayoutSaved) app.onLayoutSaved();
  }, 400);
  if (isLeader()) sendChatSoon();
  else if (!layoutSyncTimer) {
    // 取りまとめ役へ（100ms ごとまで）。保存はこのウィンドウがする
    layoutSyncTimer = setTimeout(() => { layoutSyncTimer = null; layoutSyncLast = Date.now(); syncPost('cmd', { name: 'layout', args: [app.chatPrefs.layout] }); }, Math.max(0, layoutSyncLast + 100 - Date.now()));
  }
};
/** ほかのウィンドウが動かしたレイアウト（取りまとめ役が受け取り、OBS へ） */
function applyLayoutFromOther(layout) {
  if (!layout || typeof layout !== 'object') return;
  const c = sanitizeChatCfg({ ...layout, flow: app.chatPrefs.flow });
  app.chatPrefs = { ...app.chatPrefs, layout: { band: c.band, lanes: c.lanes, size: c.size, icon: c.icon, name: c.name, speed: c.speed, pin: c.pin } };
  if (app.refreshLayoutEditor) app.refreshLayoutEditor();
  sendChatSoon();
}
/** 「OBS にも見本を出す」: オンで見本のコメント・固定を OBS へ。オフで本物の固定・流れ方にすぐ戻す */
function leaderPreviewObs(on) {
  if (chatPreview && chatPreview.timer) clearInterval(chatPreview.timer);
  chatPreview = null;
  if (on) {
    chatPreview = { obs: true, i: 0, timer: null };
    ensureObsForChat();
    chatPreview.timer = setInterval(() => {
      if (!chatPreview || !isLeader()) return;
      sendChat({ add: [demoChatItem(chatPreview.i++, Date.now(), 'layout')] });
    }, 900);
  }
  sendChat();
  refreshChat();
}
app.chatPreviewObs = viaLeader('previewObs', (on) => leaderPreviewObs(Boolean(on)));
app.chatPreviewState = () => ({ obs: isLeader() ? Boolean(chatPreview && chatPreview.obs) : app.chatPreviewMirror });
/** 別ウィンドウでコメントのページを開く */
app.openCommentsWindow = () => {
  const u = new URL(location.href);
  u.hash = '#comments';
  const w = window.open(u.toString(), 'xtrend-comments', 'popup,width=1280,height=900');
  if (!w) toast('別ウィンドウを開けませんでした（ポップアップを許可してください）');
};

// ================================================================ 元に戻す・やり直す（編成のすべての編集操作）

function updateHistoryButtons() {
  for (const b of document.querySelectorAll('[data-key="undo"]')) { b.disabled = !app.history.past.length; b.title = app.history.past.length ? `元に戻す：${app.history.past[app.history.past.length - 1].label}（Ctrl+Z）` : '元に戻す（Ctrl+Z）'; }
  for (const b of document.querySelectorAll('[data-key="redo"]')) { b.disabled = !app.history.future.length; b.title = app.history.future.length ? `やり直す：${app.history.future[0].label}（Ctrl+Shift+Z / Ctrl+Y）` : 'やり直す（Ctrl+Shift+Z / Ctrl+Y）'; }
}
app.updateHistoryButtons = updateHistoryButtons;

/**
 * 編集操作（元に戻せる）。label は「元に戻す」の説明。opts は app.update と同じ（既定で話題を作り直す）。
 * toastText を渡すと「元に戻す」つきのお知らせを出す。
 */
app.edit = (label, mut, opts = {}) => {
  const before = serializeSaved(app.saved);
  app.history = recordHistory(app.history, label, before);
  app.update(mut, { topics: true, ...opts });
  if (opts.toastText) toast(opts.toastText, () => app.undo());
  updateHistoryButtons();
  // ボットへの修正の自動送信（トークンを設定しているときだけ。中身が同じなら送らない）
  if (app.autoSend) app.autoSend.notify(opts.autoKind || 'edit');
};

function restoreSnap(snap) {
  const r = parseSaved(snap);
  if (!r.ok) return false;
  app.saved = r.state;
  recompute();
  persist();
  publishLive();
  renderRoute();
  return true;
}

app.undo = () => {
  const r = undoHistory(app.history, serializeSaved(app.saved));
  if (!r) { toast('元に戻せる操作はありません'); return; }
  app.history = r.history;
  restoreSnap(r.snap);
  toast(`元に戻しました：${r.label}`);
  updateHistoryButtons();
};
app.redo = () => {
  const r = redoHistory(app.history, serializeSaved(app.saved));
  if (!r) { toast('やり直せる操作はありません'); return; }
  app.history = r.history;
  restoreSnap(r.snap);
  toast(`やり直しました：${r.label}`);
  updateHistoryButtons();
};

function persist() {
  clearTimeout(saveTimer);
  if (app.route === 'onair') return; // 映す用は読むだけ
  app.saved.activeWeek = app.weekKey;
  const r = saveState(app.saved, app.weekKey);
  if (r.ok) {
    app.saved = r.state;
    setSaveStatus(r.pruned ? '容量が一杯のため古い週の保存を整理しました' : `自動保存 ${formatDateTime(null, Math.floor(r.state.savedAt / 1000))}`, r.pruned ? 'warn' : 'ok');
  } else setSaveStatus(r.error, 'error');
  if (sync) sync.post(app.saved);
}

/** 読み込んだ保存データで置き換える（書き出しファイルの読み込み） */
app.replaceSaved = (state) => {
  app.history = recordHistory(app.history, 'ファイルの読み込み', serializeSaved(app.saved));
  app.saved = state;
  if (state.activeWeek && app.weeks.some((w) => w.key === state.activeWeek)) setWeek(state.activeWeek, false);
  app.clusterCache = {};
  recompute();
  persist();
  renderRoute();
};

/** 進行の操作（読んだ・飛ばす・来週へ・戻す・開始・移動・リセット） */
app.liveAction = (type, extra = {}) => {
  const wasStarted = app.weekState().live.startedAt != null;
  app.update((wk) => {
    const prev = wk.live;
    wk.live = liveReduce(prev, { type, now: Date.now(), ...extra }, app.cues);
    const ids = carriedTopicIds(wk.live, app.cues);
    wk.carriedOut = syncCarriedOut(wk.carriedOut, app.topicsById, ids, app.weekKey, wk.script);
    wk.usedPostIds = usedPostIdsOf(wk.live, app.cues, app.topicsById);
  });
  // 「配信開始」でコメントの取得も始める（設定でオフにできる）
  if (type === 'start' && !wasStarted && app.weekState().live.startedAt != null) app.chatAutoStart();
};

// ================================================================ 整理（片付け・削除）と元に戻す

let toastTimer = null;
/** 画面下のお知らせ（「元に戻す」つき）。onUndo が無ければ文だけ */
function toast(text, onUndo = null) {
  let el = $('toast');
  if (!el) {
    el = h('div', { id: 'toast', class: 'toast', attrs: { role: 'status', 'aria-live': 'polite' } });
    document.body.append(el);
  }
  clear(el);
  el.append(h('span', { class: 'toast-text' }, text));
  if (onUndo) {
    el.append(h('button', { type: 'button', class: 'btn btn-small toast-undo', dataset: { key: 'toast-undo' }, on: { click: () => { hide(); onUndo(); } } }, '元に戻す'));
  }
  el.hidden = false;
  const hide = () => { el.hidden = true; clearTimeout(toastTimer); };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hide, 8000);
}
app.toast = toast;

app.shelve = (topic) => app.edit(`片付け「${topic.name}」`, (w) => {
  Object.assign(w, shelveTopic(w, topic, Date.now()));
  w.mainCand = (w.mainCand || []).filter((x) => x !== topic.id);
}, { toastText: `「${topic.name}」を片付けました（この週の候補から外しました）` });
app.unshelve = (topicId) => {
  let placed = false;
  app.edit('片付けから戻す', (w) => { const r = unshelveTopic(w, topicId); Object.assign(w, r.week); placed = r.placed; });
  toast(placed ? '候補に戻し、元の枠にも戻しました' : '候補に戻しました');
};
app.trash = (topic) => app.edit(`削除「${topic.name}」`, (w, s) => {
  const r = trashTopic(s, w, topic, app.weekKey, Date.now());
  s.trash = r.saved.trash;
  Object.assign(w, r.week);
  w.mainCand = (w.mainCand || []).filter((x) => x !== topic.id);
}, { toastText: `「${topic.name}」を削除しました（ゴミ箱へ。今後の週にも出しません）` });
app.restoreTrash = (ids) => {
  let placed = 0;
  app.edit('ゴミ箱から戻す', (w, s) => {
    for (const id of ids) {
      const r = restoreTrash(s, w, id, app.weekKey);
      s.trash = r.saved.trash;
      Object.assign(w, r.week);
      if (r.placed) placed++;
    }
  });
  toast(placed ? `ゴミ箱から戻しました（${placed}件は元の枠にも戻しました）` : 'ゴミ箱から戻しました');
};
app.hidePost = (postId, topicName) => app.edit('投稿の削除', (w, s) => {
  s.hiddenPosts = hidePost(s, postId, app.weekKey, Date.now(), topicName).hiddenPosts;
}, { toastText: '投稿を削除しました（どの話題にも出しません。ゴミ箱から戻せます）' });
// ---------------------------------------------------------------- 台本ファイル（xtrend-script）の取り込み

/** 取り込む（指定の番組週へ切り替え → 1 回の編集として当てる。Ctrl+Z で元に戻せる） */
app.importScript = (script) => {
  if (script.week !== app.weekKey) {
    const w = weekByKey(script.week);
    if (!w) return null;
    if (!app.weeks.some((x) => x.key === w.key)) app.weeks = [...app.weeks, w].sort((a, b) => (a.key < b.key ? 1 : -1));
    setWeek(w.key);
    recompute();
  }
  let result = null;
  app.edit('台本の取り込み', (w, s) => { result = applyScriptImport(w, s, script, { postsById: app.basePostsById }); },
    { toastText: '台本を取り込みました（Ctrl+Z で元に戻せます）' });
  app.ui.folder = 'slot:0';
  app.ui.query = '';
  app.render();
  return result;
};

// ---------------------------------------------------------------- 保留する言葉・優先ジャンル（保存・書き出しに含む）

/** 保留から戻す（その投稿・話題だけ。言葉に一致しても保留しない例外に入れる） */
app.unhold = (ids) => {
  const list = [...new Set(ids.map(String))];
  app.edit('保留から戻す', (w, s) => { s.holdExceptions = [...new Set([...s.holdExceptions, ...list])].slice(-5000); }, { toastText: `保留から ${list.length}件戻しました` });
};
app.removeHoldTerm = (term) => {
  app.edit(`保留の言葉「${term}」を外す`, (w, s) => { s.holdTerms = removeHoldTerm(s.holdTerms, term); }, { toastText: `「${term}」を保留する言葉から外しました` });
};
app.setHoldTerms = (terms) => {
  app.edit('保留する言葉の変更', (w, s) => { s.holdTerms = terms; });
};
app.setPriorityGenre = (g) => {
  app.edit('優先ジャンルの変更', (w, s) => { s.priorityGenre = normalizePriorityGenre(g); });
};

app.unhidePost = (postId) => {
  app.edit('投稿を戻す', (w, s) => { s.hiddenPosts = unhidePost(s, postId).hiddenPosts; });
  toast('投稿を戻しました');
};
app.restoreAllTrash = () => {
  app.edit('ゴミ箱をすべて戻す', (w, s) => {
    for (const e of [...s.trash]) {
      const r = restoreTrash(s, w, e.id, app.weekKey);
      s.trash = r.saved.trash;
      Object.assign(w, r.week);
    }
    s.hiddenPosts = [];
  });
  toast('ゴミ箱をすべて戻しました');
};

function setSaveStatus(text, kind = 'ok') {
  const el = $('save-status');
  if (!el) return;
  el.textContent = text;
  el.dataset.kind = kind;
}
app.setSaveStatus = setSaveStatus;

// ================================================================ 週

function setWeek(key, save = true) {
  const w = weekByKey(key);
  if (!w) return;
  app.weekKey = w.key;
  app.week = w;
  app.ui.shown = 30;
  if (save && app.saved) { app.saved.activeWeek = w.key; persist(); }
}

/** 対象期間の選択（編成・振り返りで表示。番組週ごとに保存） */
function renderRangePicker() {
  const box = $('range-box');
  if (!box) return;
  box.hidden = !(isPlanRoute(app.route) || app.route === 'review');
  const sel = $('range-select');
  const wk = app.weekState();
  const r = sanitizeRange(wk.range);
  clear(sel);
  for (const x of RANGE_PRESETS) sel.append(h('option', { value: x.mode, selected: x.mode === (app.ui.rangeDraft ? 'custom' : r.mode) }, x.label));
  const custom = Boolean(app.ui.rangeDraft) || r.mode === 'custom';
  $('range-custom').hidden = !custom;
  if (custom && document.activeElement !== $('range-from') && document.activeElement !== $('range-to')) {
    $('range-from').value = toJstInput(r.mode === 'custom' ? r.from : app.range.start);
    $('range-to').value = r.mode === 'custom' && r.to != null ? toJstInput(r.to) : '';
  }
  sel.title = app.range ? `対象：${app.range.label}` : '';
  $('range-label').textContent = app.range ? `対象：${app.range.label}（投稿 ${app.rangePostCount ?? 0}件）` : '';
}

app.setRange = (range) => {
  app.ui.rangeDraft = false;
  const r = sanitizeRange(range);
  app.edit('対象期間の変更', (w) => { w.range = r; }, { toastText: '対象期間を変えました（編成はそのまま残っています）' });
};

function renderWeekPicker() {
  const sel = $('week-select');
  clear(sel);
  for (const w of app.weeks) {
    const isCur = w.key === app.weeks[0].key;
    const isNext = w.key === app.nextOfCurrent;
    const label = `${w.key.slice(5).replace('-', '/')} 配信${isCur ? '（今週）' : isNext ? '（来週・データ待ち）' : ''}`;
    sel.append(h('option', { value: w.key, selected: w.key === app.weekKey, attrs: { title: weekLabel(w) } }, label));
  }
}

// ================================================================ 画面

function currentRoute() {
  const r = location.hash.replace(/^#/, '');
  return ROUTES.includes(r) ? r : 'plan';
}

let lastFocusKey = null;

// ドラッグ中は描き直さない（つかんでいるカードや置き場所が消えないように）。離したあとでまとめて描く
let renderAfterDrag = false;
document.addEventListener('xt-drag-end', () => { if (renderAfterDrag) { renderAfterDrag = false; renderRoute(); } });

function renderRoute() {
  if (!app.ready) return;
  if (isDragging()) { renderAfterDrag = true; return; }
  app.route = currentRoute();
  document.body.dataset.route = app.route;
  for (const a of document.querySelectorAll('.screen-tabs a')) {
    if (a.dataset.route === app.route || (a.dataset.route === 'plan' && isPlanRoute(app.route))) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  $('week-range').textContent = app.range && !app.range.isWeek ? `（番組週 ${weekLabel(app.week)}）` : weekLabel(app.week);
  renderRangePicker();
  renderWeekPicker();
  const root = $('view');
  // 再描画してもフォーカスを失わないよう、data-key でたどる
  const active = document.activeElement;
  lastFocusKey = active && root.contains(active) && active.dataset ? active.dataset.key || null : null;
  const view = { plan: renderBoard, 'plan-folders': renderPlan, live: renderLive, comments: renderComments, onair: renderOnair, review: renderReview, 'obs-setup': renderObsSetup }[app.route];
  // 同じ画面・同じ週の再描画は差し替え（patch.js）で、表示済みの X 埋め込みを作り直さない
  const old = root.firstElementChild;
  const sameScreen = old && old.dataset.keep && old.dataset.keep === `${app.route}:${app.weekKey}`;
  if (!sameScreen && app.embedder) app.embedder.reset();
  app.afterRender = null;
  const fresh = view(app);
  if (!(sameScreen && patchView(old, fresh))) { clear(root); root.append(fresh); }
  // 編成画面は画面の高さいっぱいに（ヘッダーの高さを CSS へ）
  const hdr = document.querySelector('.sh-header');
  if (hdr) document.documentElement.style.setProperty('--hdr', `${hdr.offsetHeight + (document.getElementById('sample-banner')?.hidden ? 0 : document.getElementById('sample-banner').offsetHeight)}px`);
  if (app.afterRender) app.afterRender();
  if (app.route === 'comments') mountLayoutEditor(app);
  if (app.route === 'live' || app.route === 'comments') refreshChatPanel(app);
  startEmbeds(root, app.embedder);
  updateHistoryButtons();
  if (lastFocusKey) {
    const el = root.querySelector(`[data-key="${CSS.escape(lastFocusKey)}"]`);
    if (el && !el.disabled) el.focus({ preventScroll: true });
  }
  document.title = `${{ plan: '編成', 'plan-folders': '編成（フォルダで整理）', live: '進行', comments: 'コメント', onair: '映す用', review: '振り返り', 'obs-setup': 'OBS セットアップ' }[app.route]}｜${app.saved.showName}`;
  // 進行画面に来たら（前に接続していれば）OBS へつなぐ。状態ピル
  if ((app.route === 'live' || app.route === 'obs-setup' || app.route === 'comments') && app.obsPrefs.enabled && app.obsPrefs.auto && !app.obs) ensureObs().connect(app.obsPrefs);
  updateObsPill();
  updateBotPill();
  sendOverlay();
}
app.render = renderRoute;

// ほかのタブからの変更（映す用は進行に追従。入力中のタブは入力が終わってから描き直す）
let pendingRemote = false;
function onRemoteState(state) {
  app.saved = state;
  if (state.activeWeek && state.activeWeek !== app.weekKey && weekByKey(state.activeWeek) && app.weeks.some((w) => w.key === state.activeWeek)) setWeek(state.activeWeek, false);
  recompute();
  publishLive();
  if (isEditable(document.activeElement) && app.route !== 'onair') { pendingRemote = true; return; }
  renderRoute();
}
document.addEventListener('focusout', () => {
  if (!pendingRemote) return;
  setTimeout(() => { if (!isEditable(document.activeElement)) { pendingRemote = false; renderRoute(); } }, 0);
});

// ================================================================ 起動

async function main() {
  const main = $('main');
  $('reload').addEventListener('click', () => location.reload());
  try {
    const d = await loadData();
    setData(d);
    startupDraft = d.isSample ? null : d.draftRaw;
    app.isSample = d.isSample;
    if (d.isSample) {
      $('sample-banner').hidden = false;
      $('sample-banner').querySelector('strong').textContent = TEXT.sampleBanner;
      $('sample-reason').textContent = d.sampleReason || '';
    }
  } catch (err) {
    $('loading').hidden = true;
    $('error').hidden = false;
    $('error-detail').textContent = err && err.message ? err.message : String(err);
    main.setAttribute('aria-busy', 'false');
    return;
  }
  const loaded = loadSaved();
  app.saved = loaded.state;
  if (loaded.note) setSaveStatus(loaded.note, 'warn');

  setupWeeks(app.saved.activeWeek);

  app.embedder = createEmbedder({ getTheme: () => 'dark' });
  recompute();
  sync = openSync(onRemoteState);
  applyStartupDraft();
  publishLive();

  $('week-select').addEventListener('change', (e) => {
    setWeek(e.target.value);
    recompute();
    renderRoute();
  });
  window.addEventListener('hashchange', () => { applyStartupDraft(); renderRoute(); });
  // 「X で開く」などの X のリンクは、新しいタブではなく専用ウィンドウ（位置・大きさは設定）で開く
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a || !isXUrl(a.href) || !(app.route === 'live' || isPlanRoute(app.route) || app.route === 'review')) return;
    e.preventDefault();
    app.openViewer(a.href);
  });
  // 画像の貼り付け（Ctrl+V）: 進行は今の話題、編成はプレビュー中の話題へ
  document.addEventListener('paste', (e) => {
    const files = [...((e.clipboardData && e.clipboardData.files) || [])].filter((f) => /^image\//.test(f.type));
    if (!files.length) return;
    const tid = app.pasteTopicId ? app.pasteTopicId() : null;
    if (!tid) return;
    e.preventDefault();
    app.addImages(files, tid);
  });
  document.addEventListener('keydown', (e) => {
    if (app.route === 'live') liveKeydown(app, e);
    else if (app.route === 'comments') commentsKeydown(app, e);
    else if (app.route === 'plan') boardKeydown(app, e);
    else if (app.route === 'plan-folders') planKeydown(app, e);
  });
  document.addEventListener('pointerdown', (e) => { if (app.route === 'plan') boardPointerDown(app, e); else if (app.route === 'plan-folders') planPointerDown(app, e); }, true);
  // 開いたメニュー（番組に入れる ▾ / …）は外側をクリックしたら閉じる
  document.addEventListener('click', (e) => {
    for (const d of document.querySelectorAll('details.menu[open]')) if (!d.contains(e.target)) d.open = false;
  });
  setInterval(() => {
    if (app.route === 'live') tickLive(app);
    else if (app.route === 'onair') tickOnair(app);
  }, 1000);
  setInterval(resendOverlay, RESEND_MS);
  setInterval(resendChat, RESEND_MS);
  setInterval(syncTick, HEARTBEAT_MS);
  $('obs-pill').addEventListener('click', () => { app.ui.obsDlg = true; renderRoute(); });
  $('bot-pill').addEventListener('click', () => {
    const st = app.autoSendState;
    if (!app.autoSend) return;
    if (st && (st.status === 'error' || st.status === 'stopped') && st.reason) toast(`ボットへの送信：${st.reason}${st.status === 'stopped' ? '（［ツール…］の「GitHub に直接保存」でトークンを確かめてください）' : ''}`);
    if (!autoEnabled()) { toast('自動送信はオフです（［ツール…］→「ボット（Grok）に修正を送る」）'); return; }
    app.autoSend.flush(true);
  });
  $('range-select').addEventListener('change', (e) => {
    const mode = e.target.value;
    if (mode === 'custom') { app.ui.rangeDraft = true; renderRangePicker(); $('range-from').focus(); return; }
    app.setRange({ mode });
  });
  const applyCustom = () => {
    const from = fromJstInput($('range-from').value);
    const to = fromJstInput($('range-to').value);
    if (from == null) { $('range-msg').textContent = '開始の日時を入れてください'; return; }
    if (to != null && to <= from) { $('range-msg').textContent = '終了は開始より後にしてください'; return; }
    $('range-msg').textContent = '';
    app.setRange({ mode: 'custom', from, to });
  };
  $('range-apply').addEventListener('click', applyCustom);
  for (const id of ['range-from', 'range-to']) $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); applyCustom(); } });
  window.addEventListener('resize', () => { if (app.route === 'onair') tickOnair(app, true); });
  // 編成の並び方（3 列／一覧⇄プレビューの切替／木の引き出し）は画面幅で決めるので、境目をまたいだら描き直す
  if (typeof matchMedia === 'function') {
    for (const q of ['(min-width: 1400px)', '(max-width: 760px)']) {
      const mq = matchMedia(q);
      const onChange = () => { if (isPlanRoute(app.route) && app.ready) renderRoute(); };
      if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onChange); else if (typeof mq.addListener === 'function') mq.addListener(onChange);
    }
  }

  $('loading').hidden = true;
  $('app').hidden = false;
  main.setAttribute('aria-busy', 'false');
  app.ready = true;
  // コメントの取りまとめ役を決める（ほかのウィンドウが取りまとめ役なら、その状態をもらう）
  if (syncTick() !== 'leader' && !isLeader()) syncPost('hello');
  setTimeout(cleanupImages, 3000);
  initAutoSend();
  // 「整理開始」でボットにお願いしたまま閉じていたら、続けて待つ（ボットの自動整理が終わっていれば知らせる）
  resumeSeiri(app);
  setTimeout(enqueueMissingMeta, 1500);
  renderRoute();
}

main();
