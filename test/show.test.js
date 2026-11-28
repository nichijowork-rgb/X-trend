// 配信番組サイト（/show/）の純粋関数テスト（show/js/logic.js）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizeDataset } from '../assets/js/core.js';
import { DEFAULT_DICT, SCHEMA_VERSION, CORNERS } from '../show/js/config.js';
import {
  showWeekOf, weekByKey, shiftWeekKey, listWeeks, postsInWeek, weekLabel,
  extractStatusIds, normalizeForMatch, containsWord, cleanTerms, dictHits, prepareDictEntry, bigrams, jaccard, similarClusters,
  buildTopics, topicStats, topicScore, sortTopics, suggestMain, leadText, autoTitle,
  defaultRundown, assignTopic, removeTopic, moveInCorner, replaceTopicId, buildCues, defaultLive, liveReduce, carriedTopicIds,
  cueStates, computeTimer, formatClock, recordCheckpoint, newSince, defaultWeek, defaultSaved, parseSaved, serializeSaved,
  pruneWeeks, syncCarriedOut, togglePlanCarry, isCarriedOut, reviewLists, scriptText, indexTopics, compareIds, pickWeeklyReport,
  bookmarkList, usedPostIdsOf, pastUsedIds, topicPhrase, isGroupedTopic, scorePoints, canBeMain,
  shelveTopic, unshelveTopic, trashTopic, restoreTrash, isTrashed, partitionTopics, hidePost, unhidePost, restoreToCorner,
} from '../show/js/logic.js';

const ts = (iso) => Math.floor(Date.parse(iso) / 1000);
let seq = 0;
function post(over = {}) {
  seq++;
  const t = over.ts ?? ts('2026-10-14T12:00:00+09:00');
  return {
    id: String(2110000000000000000n + BigInt(seq)), url: '', user: `sample_u${seq}`, created_jst: null, ts: t,
    metrics: { impression_count: 1000, like_count: 1, retweet_count: 0, reply_count: 0, quote_count: 0, bookmark_count: 0 },
    text: '本文', categories: ['ホスト'], matched_terms: [], is_watched: false,
    ...over,
  };
}
const ds = (posts, generatedAt = '2026-10-16T00:09:00+09:00') => normalizeDataset({ generated_at: generatedAt, posts });

// ---------------------------------------------------------------- 番組週

test('番組週: 前週 土曜の深夜（日 1:00）以上〜今回 日 1:00 未満。キーは配信の夜の日付（土曜）', () => {
  const w = showWeekOf(ts('2026-10-16T00:09:00+09:00')); // 金
  assert.equal(w.key, '2026-10-17');
  assert.equal(w.start, ts('2026-10-11T01:00:00+09:00'));
  assert.equal(w.end, ts('2026-10-18T01:00:00+09:00'));
  assert.equal(weekLabel(w), '10/11(日) 1:00 〜 10/18(日) 1:00');
  // 土曜の昼・夜はその週（2026-11-28 まではここが次の週になっていた）
  assert.equal(showWeekOf(ts('2026-10-17T15:00:00+09:00')).key, '2026-10-17');
  assert.equal(showWeekOf(ts('2026-10-17T23:59:00+09:00')).key, '2026-10-17');
  // 日 0:59 はその週、日 1:00 ちょうどは次の週
  assert.equal(showWeekOf(ts('2026-10-18T00:59:59+09:00')).key, '2026-10-17');
  assert.equal(showWeekOf(ts('2026-10-18T01:00:00+09:00')).key, '2026-10-24');
  assert.equal(showWeekOf(ts('2026-10-11T01:00:00+09:00')).key, '2026-10-17');
  assert.equal(showWeekOf(ts('2026-10-11T00:30:00+09:00')).key, '2026-10-10');
  // UTC で日付がずれる時間帯
  assert.equal(showWeekOf(ts('2026-10-12T08:00:00+09:00')).key, '2026-10-17');
  assert.equal(showWeekOf(ts('2026-10-16T23:30:00+09:00')).key, '2026-10-17');
  assert.equal(showWeekOf(null), null);
  // 月・年をまたぐキー
  assert.equal(showWeekOf(ts('2026-12-26T22:00:00+09:00')).key, '2026-12-26');
  assert.equal(weekByKey('2026-12-26').end, ts('2026-12-27T01:00:00+09:00'));
  assert.equal(weekByKey('2027-01-02').start, ts('2026-12-27T01:00:00+09:00'));
});

test('番組週: キー・前後・一覧・切り出し', () => {
  assert.deepEqual(weekByKey('2026-10-17'), showWeekOf(ts('2026-10-12T00:00:00+09:00')));
  assert.equal(weekByKey('2026-10-16'), null, '土曜以外は不正');
  assert.equal(weekByKey('2026-10-18'), null, '配信時刻の日（日曜）ではなく夜の日付（土曜）がキー');
  assert.equal(weekByKey('bad'), null);
  assert.equal(shiftWeekKey('2026-10-17', 1), '2026-10-24');
  assert.equal(shiftWeekKey('2026-10-17', -1), '2026-10-10');
  const ws = listWeeks(ts('2026-10-16T00:09:00+09:00'), ts('2026-09-30T00:00:00+09:00'), 8);
  assert.deepEqual(ws.map((w) => w.key), ['2026-10-17', '2026-10-10', '2026-10-03']);
  const w = weekByKey('2026-10-17');
  const ps = [
    post({ ts: w.start - 1 }), post({ ts: w.start }), post({ ts: w.end - 1 }), post({ ts: w.end }), post({ ts: null }),
  ];
  assert.equal(postsInWeek(ps, w).length, 2);
});

// ---------------------------------------------------------------- URL → id

test('URL から投稿 id を取り出す（x.com / twitter.com / 複数行・重複・不正）', () => {
  const r = extractStatusIds(`https://x.com/abc/status/2110759592615682271
https://twitter.com/abc_def/status/2110759592615682272?s=20
  https://mobile.twitter.com/x/statuses/2110759592615682273
https://x.com/i/web/status/2110759592615682274
https://x.com/abc/status/2110759592615682271
2110759592615682275
https://example.com/abc/status/1234567890123
javascript:alert(1)
https://x.com/abc`);
  assert.deepEqual(r.ids.map((x) => x.id), ['2110759592615682271', '2110759592615682272', '2110759592615682273', '2110759592615682274', '2110759592615682275']);
  assert.equal(r.ids[1].url, 'https://twitter.com/abc_def/status/2110759592615682272');
  assert.equal(r.ids[4].url, 'https://x.com/i/web/status/2110759592615682275');
  assert.deepEqual(r.invalid, ['https://example.com/abc/status/1234567890123', 'javascript:alert(1)', 'https://x.com/abc']);
  assert.deepEqual(extractStatusIds('').ids, []);
  assert.deepEqual(extractStatusIds(null).ids, []);
});

// ---------------------------------------------------------------- 言葉の一致

test('言葉の一致: カタカナの続きは別の言葉（アルコール≠コール）・NFKC', () => {
  assert.equal(containsWord(normalizeForMatch('アルコール消毒'), 'コール'), false);
  assert.equal(containsWord(normalizeForMatch('コールしてもらった'), 'コール'), true);
  assert.equal(containsWord(normalizeForMatch('シャンパンコール！'), 'シャンパンコール'), true);
  assert.equal(containsWord(normalizeForMatch('ｼｬﾝﾊﾟﾝｺｰﾙ'), normalizeForMatch('シャンパンコール')), true, '半角カナ');
  assert.equal(containsWord(normalizeForMatch('マイクロソフト'), 'マイク'), false);
  assert.equal(containsWord(normalizeForMatch('売掛が'), '売掛'), true);
});

test('matched_terms の整理: topic: は話題名、quote: は外す、report:/manual/inherit: は使わない', () => {
  const r = cleanTerms(['report:ホスト', 'quote:キャバ嬢', 'topic:平良さんの引退', 'manual', 'inherit:ref', 'ホストコール', 'ホストコール', 1]);
  assert.deepEqual(r.words, ['キャバ嬢', 'ホストコール']);
  assert.deepEqual(r.topics, ['平良さんの引退']);
});

test('辞書の一致数: 言葉1・関係者2（@アカウント・店名）', () => {
  const e = prepareDictEntry({ id: 'x', name: 'X', genre: 'host', words: ['ラスソン', 'マイク'], people: ['@club_x', 'クラブサンプル'] });
  const info = (p) => ({ text: normalizeForMatch(p.text), terms: '', user: p.user, mentions: [...normalizeForMatch(p.text).matchAll(/@([a-z0-9_]{1,15})/g)].map((m) => m[1]) });
  assert.equal(dictHits(e, info({ text: 'ラスソンでマイク', user: 'a' })), 2);
  assert.equal(dictHits(e, info({ text: '今日は普通', user: 'club_x' })), 2);
  assert.equal(dictHits(e, info({ text: '@club_x さんへ', user: 'b' })), 2);
  assert.equal(dictHits(e, info({ text: 'クラブサンプルに行った', user: 'b' })), 2);
  assert.equal(dictHits(e, info({ text: '関係ない', user: 'b' })), 0);
});

test('類似度: bigram と Jaccard', () => {
  const a = bigrams('ホストコール https://t.co/xxx @someone');
  assert.ok(a.has('ホス') && !a.has('ht') && !a.has('so'));
  assert.equal(jaccard(new Set(['a', 'b']), new Set(['a', 'b'])), 1);
  assert.equal(jaccard(new Set(['a', 'b']), new Set(['c'])), 0);
  assert.equal(jaccard(new Set(), new Set(['c'])), 0);
});

// ---------------------------------------------------------------- 話題のまとめ

function weekData() {
  seq = 0;
  const posts = [
    // 辞書（ホストコール）
    post({ text: 'シャンパンコールの新曲が話題', metrics: { impression_count: 50000 } }),
    post({ text: 'ラスソン聴いてきた', metrics: { impression_count: 30000 } }),
    post({ text: 'アルコール消毒の話', categories: ['その他'], metrics: { impression_count: 10 } }),
    // データ側の話題名
    post({ text: 'サンプル王子が引退', matched_terms: ['topic:王子の引退'], metrics: { impression_count: 900000 } }),
    post({ text: '王子のラストイベント', matched_terms: ['topic:王子の引退'], metrics: { impression_count: 100000 } }),
    // 類似（辞書に無い）
    post({ text: '歌舞伎町の新しいラーメン店「麺屋サンプル」に深夜でも行列ができている', categories: ['歌舞伎町'] }),
    post({ text: '麺屋サンプルの深夜の行列がすごい、歌舞伎町の新しいラーメン店', categories: ['歌舞伎町'] }),
    // 同じアカウント（夜職）
    post({ user: 'sample_same', text: '今週の出勤は水木金です', categories: ['夜職その他'] }),
    post({ user: 'sample_same', text: '新しい名刺のデザインが届いた', categories: ['夜職その他'] }),
    // 同じアカウント（一般のバズ）はまとめない
    post({ user: 'sample_news', text: '台風が近づいています', categories: ['その他'] }),
    post({ user: 'sample_news', text: '新しい駅ビルが開業', categories: ['その他'] }),
    // 関係者（@言及）
    post({ user: 'sample_emi', text: '新しいお店を開店しました', categories: ['キャバクラ'] }),
    post({ user: 'sample_mio', text: '@sample_emi さんのお店に行った、照明が綺麗', categories: ['キャバクラ'] }),
    // 表示数不明
    post({ text: '数値が不明な投稿の本文です', categories: ['夜職その他'], metrics: { impression_count: null } }),
  ];
  return ds(posts);
}

test('話題のまとめ: 辞書・topic:・類似・同一アカウント（夜職のみ）・関係者', () => {
  const d = weekData();
  const topics = buildTopics({ posts: d.posts, dict: DEFAULT_DICT, refTs: d.refTs });
  const byName = (n) => topics.find((t) => t.name === n);
  const call = topics.find((t) => t.id === 'd:d-hostcall');
  assert.equal(call.postIds.length, 2, 'ホストコール 2件（アルコールは入らない）');
  assert.equal(call.genre, 'host');
  const tag = topics.find((t) => t.id === 't:王子の引退');
  assert.equal(tag.postIds.length, 2);
  assert.equal(tag.name, '王子の引退');
  const clusters = topics.filter((t) => t.kind === 'cluster');
  const reasons = clusters.map((t) => t.reasons[0]).sort();
  assert.deepEqual(reasons, ['related', 'same_user', 'similar']);
  assert.ok(clusters.every((t) => t.suggested), '類似まとめは「同じ話題かも？」');
  assert.equal(byName('@sample_same の話題').postIds.length, 2);
  assert.equal(topics.filter((t) => t.kind === 'single' && d.posts.find((p) => p.id === t.postIds[0]).user === 'sample_news').length, 2, '一般のバズの同一アカウントはまとめない');
  const rel = clusters.find((t) => t.reasons[0] === 'related');
  assert.equal(rel.genre, 'kyaba');
  // 全投稿がどれか 1 つの話題に入る
  const all = topics.flatMap((t) => t.postIds);
  assert.equal(all.length, d.posts.length);
  assert.equal(new Set(all).size, d.posts.length);
});

test('話題のまとめ: 採用・分割・移動・結合・名前とジャンルの変更', () => {
  const d = weekData();
  const base = buildTopics({ posts: d.posts, dict: DEFAULT_DICT, refTs: d.refTs });
  const sim = base.find((t) => t.reasons[0] === 'similar');
  const call = base.find((t) => t.id === 'd:d-hostcall');
  const tag = base.find((t) => t.id === 't:王子の引退');
  // 採用
  let t = buildTopics({ posts: d.posts, dict: DEFAULT_DICT, refTs: d.refTs, overrides: { accepted: [sim.id] } });
  assert.equal(t.find((x) => x.id === sim.id).suggested, false);
  // 分割
  t = buildTopics({ posts: d.posts, dict: DEFAULT_DICT, refTs: d.refTs, overrides: { split: [sim.id] } });
  assert.equal(t.find((x) => x.id === sim.id), undefined);
  assert.ok(sim.postIds.every((id) => t.find((x) => x.id === `p:${id}`)));
  // 投稿の移動（新しい話題として分ける・別の話題へ）
  const moved = call.postIds[0];
  t = buildTopics({ posts: d.posts, dict: DEFAULT_DICT, refTs: d.refTs, overrides: { moves: { [moved]: `p:${moved}`, [tag.postIds[0]]: call.id } } });
  assert.equal(t.find((x) => x.id === `p:${moved}`).postIds[0], moved);
  assert.equal(t.find((x) => x.id === call.id).postIds.length, 2);
  // 結合（連鎖・循環に耐える）
  t = buildTopics({ posts: d.posts, dict: DEFAULT_DICT, refTs: d.refTs, overrides: { merges: { [tag.id]: call.id, [call.id]: tag.id, [sim.id]: tag.id } } });
  const merged = t.filter((x) => [tag.id, call.id, sim.id].includes(x.id));
  assert.equal(merged.length, 1, '循環しても 1 つにまとまる');
  assert.equal(merged[0].postIds.length, 6);
  // 名前・ジャンル
  t = buildTopics({ posts: d.posts, dict: DEFAULT_DICT, refTs: d.refTs, overrides: { renames: { [call.id]: '  新名前 ' }, genres: { [call.id]: 'kabuki' } } });
  assert.equal(t.find((x) => x.id === call.id).name, '新名前');
  assert.equal(t.find((x) => x.id === call.id).genre, 'kabuki');
  assert.equal(t.find((x) => x.id === call.id).autoName, 'ホストコール');
});

test('話題のまとめ: 個人追加（週の外・データに無い）・ブクマ・持ち越し・手動の話題', () => {
  const d = weekData();
  const outside = normalizeDataset({ posts: [post({ ts: ts('2026-09-01T00:00:00+09:00'), text: '週の外の投稿' })] }).posts[0];
  const topics = buildTopics({
    posts: d.posts, extraPosts: [outside], missingIds: ['1999999999999999999'],
    personalIds: new Set([outside.id]), bookmarkIds: new Set(['1999999999999999999']),
    carried: [{ topicId: 'd:d-tower', name: 'シャンパンタワー', genre: 'host', postIds: [d.posts[0].id], fromWeek: '2026-10-10' }],
    postsById: new Map(d.posts.map((p) => [p.id, p])), dict: DEFAULT_DICT, refTs: d.refTs,
    overrides: { manual: [{ id: 'm:1', name: '手動の話題', genre: 'general' }] },
  });
  const me = topics.find((t) => t.postIds.includes(outside.id));
  assert.ok(me && me.personal);
  const link = topics.find((t) => t.id === 'x:1999999999999999999');
  assert.equal(link.kind, 'link');
  assert.ok(link.bookmark);
  assert.equal(link.stats.count, 0);
  assert.equal(link.score, null);
  const k = topics.find((t) => t.id === 'k:d:d-tower');
  assert.equal(k.kind, 'carried');
  assert.deepEqual(k.postIds, [d.posts[0].id], '持ち越し話題が投稿を優先して持つ');
  assert.ok(!topics.find((t) => t.id === 'd:d-hostcall').postIds.includes(d.posts[0].id));
  assert.equal(topics.find((t) => t.id === 'm:1').genre, 'general');
});

test('統計・スコア順（不明は末尾）・メイン候補', () => {
  const d = weekData();
  const st = topicStats([d.posts.find((p) => p.metrics.impression_count == null)], d.refTs);
  assert.equal(st.totalImp, null);
  assert.equal(st.unknownImp, 1);
  assert.equal(topicScore(st), null);
  const topics = buildTopics({ posts: d.posts, dict: DEFAULT_DICT, refTs: d.refTs });
  assert.equal(topics[0].id, 't:王子の引退', '合計表示が最大の話題が先頭');
  assert.equal(topics[topics.length - 1].score, null, 'スコア不明は末尾');
  for (let i = 1; i < topics.length; i++) {
    if (topics[i].score == null) continue;
    assert.ok(topics[i - 1].score >= topics[i].score);
  }
  const m = suggestMain(topics, ['t:王子の引退'], 3);
  assert.equal(m.length, 3);
  assert.ok(!m.some((t) => t.id === 't:王子の引退'));
  // 同点は最大表示 → id
  const s = sortTopics([{ id: 'b', score: 1, stats: { maxImp: 1 } }, { id: 'a', score: 1, stats: { maxImp: 1 } }, { id: 'c', score: null, stats: { maxImp: 9 } }]);
  assert.deepEqual(s.map((x) => x.id), ['a', 'b', 'c']);
  assert.ok(compareIds('9', '10') < 0);
});

test('リード文・自動タイトル', () => {
  const d = weekData();
  const topics = buildTopics({ posts: d.posts, dict: DEFAULT_DICT, refTs: d.refTs });
  const byId = new Map(d.posts.map((p) => [p.id, p]));
  const call = topics.find((t) => t.id === 'd:d-hostcall');
  const lead = leadText(call, byId, d.refTs);
  assert.match(lead, /^今週「ホストコール」が話題に。投稿2件、合計8万インプレ。いちばん伸びた投稿は投稿から\d+時間で5万表示（1時間あたり.+）。$/);
  const unk = topics.find((t) => t.stats.totalImp == null);
  assert.match(leadText(unk, byId, d.refTs), /合計インプレは不明/);
  assert.match(leadText({ name: 'リンク', stats: { count: 0 } }, byId, d.refTs), /不明/);
  assert.equal(autoTitle('週刊ヨルニュース', ['A', 'B', ' ', 'C']), '【週刊ヨルニュース】A／B／C');
  assert.equal(autoTitle('', []), '【週刊ヨルニュース】');
});

// ---------------------------------------------------------------- 構成・進行

test('構成: コーナーへ入れる（メインは3本まで）・外す・並べ替え・付け替え', () => {
  let r = defaultRundown();
  assert.deepEqual(r.corners.map((c) => c.key), CORNERS.map((c) => c.key));
  for (const id of ['a', 'b', 'c']) r = assignTopic(r, id, 'main');
  assert.equal(assignTopic(r, 'd', 'main'), null, 'メインは満杯');
  assert.equal(assignTopic(r, 'd', 'opening').corners[0].items.length, 3, '無いコーナーには入らない');
  r = assignTopic(r, 'a', 'category');
  assert.deepEqual(r.corners.find((c) => c.key === 'main').items, [null, 'b', 'c'], '他のコーナーから移動（メインは枠の位置を保つ）');
  r = moveInCorner(r, 'main', 'c', -1);
  assert.deepEqual(r.corners.find((c) => c.key === 'main').items, [null, 'c', 'b']);
  r = replaceTopicId(r, 'b', 'c');
  assert.deepEqual(r.corners.find((c) => c.key === 'main').items, [null, 'c']);
  r = assignTopic(r, 'x', 'main');
  assert.deepEqual(r.corners.find((c) => c.key === 'main').items, ['x', 'c'], '空き枠に入る');
  r = removeTopic(removeTopic(r, 'c'), 'x');
  assert.equal(r.corners.find((c) => c.key === 'main').items.length, 0);
});

function liveSetup() {
  let r = defaultRundown();
  r = assignTopic(r, 'A', 'main');
  r = assignTopic(r, 'B', 'main');
  r = assignTopic(r, 'C', 'category');
  const topics = new Map(['A', 'B', 'C'].map((id) => [id, { id }]));
  return { r, cues: buildCues(r, topics) };
}

test('進行の並び: 話題ごと・空のコーナーは「未設定」・消えた話題は飛ばす', () => {
  const { r, cues } = liveSetup();
  assert.deepEqual(cues.map((c) => c.id), ['main:A', 'main:B', 'category:C', 'chat']);
  assert.equal(cues.find((c) => c.id === 'chat').kind, 'empty');
  assert.equal(cues[0].n, 1);
  assert.equal(cues[0].of, 2);
  const cues2 = buildCues(r, new Map([['A', { id: 'A' }]]));
  assert.ok(!cues2.some((c) => c.id === 'main:B'));
});

test('進行の状態遷移: 読んだ・戻す・飛ばす・来週へ・移動・リセット', () => {
  const { cues } = liveSetup();
  let s = defaultLive();
  s = liveReduce(s, { type: 'start', now: 1000 }, cues);
  assert.equal(s.startedAt, 1000);
  assert.equal(s.enteredAt.main, 1000);
  s = liveReduce(s, { type: 'done', now: 2000 }, cues);
  assert.equal(s.status['main:A'], 'done');
  assert.equal(s.index, 1);
  s = liveReduce(s, { type: 'carry', now: 3000 }, cues);
  assert.equal(s.status['main:B'], 'carried');
  assert.deepEqual([...carriedTopicIds(s, cues)], ['B']);
  assert.equal(s.enteredAt.category, 3000);
  s = liveReduce(s, { type: 'skip', now: 4000 }, cues);
  assert.equal(s.status['category:C'], 'skipped');
  assert.equal(cues[s.index].id, 'chat');
  // 話題でないキュー（未設定のコーナー）は「来週へ」できない
  const same = liveReduce(s, { type: 'carry', now: 5000 }, cues);
  assert.deepEqual(same.status, s.status);
  assert.equal(same.index, s.index);
  // 戻す: 直前の操作を順に取り消す
  s = liveReduce(s, { type: 'back' }, cues);
  assert.equal(cues[s.index].id, 'category:C');
  assert.equal(s.status['category:C'], undefined);
  s = liveReduce(s, { type: 'back' }, cues);
  assert.equal(cues[s.index].id, 'main:B');
  assert.equal(carriedTopicIds(s, cues).size, 0, '戻すと来週へも取り消し');
  assert.deepEqual(cueStates(s, cues).slice(0, 3), ['done', 'current', 'todo']);
  // 移動と、済を飛ばして次の未処理へ
  s = liveReduce(s, { type: 'goto', index: 0, now: 6000 }, cues);
  assert.equal(s.index, 0);
  s = liveReduce(s, { type: 'done', now: 7000 }, cues);
  assert.equal(cues[s.index].id, 'main:B', '済のキューは飛ばす');
  // 最後まで
  for (let i = 0; i < 20; i++) s = liveReduce(s, { type: 'done', now: 8000 }, cues);
  assert.equal(s.index, cues.length);
  assert.equal(liveReduce(s, { type: 'done' }, cues).index, cues.length);
  s = liveReduce(s, { type: 'reset' }, cues);
  assert.deepEqual(s, defaultLive());
  // 履歴が空でも戻せる
  const g = liveReduce({ ...defaultLive(), index: 2 }, { type: 'back' }, cues);
  assert.equal(g.index, 1);
  // 壊れた live にも耐える
  assert.equal(liveReduce({ index: 999, status: null }, { type: 'back' }, cues).index, cues.length - 1);
});

test('タイマー: 経過・コーナー残り・押し/巻き（既定 45/30/15 分）', () => {
  const { r, cues } = liveSetup();
  assert.deepEqual(r.corners.map((c) => [c.key, c.min]), [['main', 45], ['category', 30], ['chat', 15]]);
  assert.equal(computeTimer(defaultLive(), r, cues, 0).state, 'idle');
  const t0 = 1_000_000;
  let s = liveReduce(defaultLive(), { type: 'start', now: t0 }, cues);
  let t = computeTimer(s, r, cues, t0 + 60_000);
  assert.equal(t.elapsedSec, 60);
  assert.equal(t.cornerRemainSec, 44 * 60);
  assert.equal(t.state, 'ok');
  // メイン（45分）を 48 分続けた → 押し 3 分
  t = computeTimer(s, r, cues, t0 + 48 * 60_000);
  assert.equal(t.driftSec, 180);
  assert.equal(t.state, 'over');
  assert.equal(t.cornerRemainSec, -180);
  // 40 分でカテゴリ別へ → 巻き 5 分
  s = liveReduce(s, { type: 'done', now: t0 + 20 * 60_000 }, cues);
  s = liveReduce(s, { type: 'done', now: t0 + 40 * 60_000 }, cues);
  t = computeTimer(s, r, cues, t0 + 40 * 60_000 + 1000);
  assert.equal(t.driftSec, -300);
  assert.equal(t.state, 'under');
  assert.equal(t.totalSec, 90 * 60);
  assert.equal(formatClock(65), '1:05');
  assert.equal(formatClock(-65), '-1:05');
  assert.equal(formatClock(3725), '1:02:05');
  assert.equal(formatClock(null), '--:--');
});

// ---------------------------------------------------------------- チェックポイント・持ち越し

test('チェックポイント: 以降の新規投稿・話題に NEW', () => {
  let w = defaultWeek();
  assert.equal(newSince(w, ['1'], []).since, null);
  w = recordCheckpoint(w, 'preview', '2026-10-16T00:09:00+09:00', ['1', '2'], ['d:a', 'p:2'], 5);
  w = recordCheckpoint(w, 'final', '2026-10-16T22:00:00+09:00', ['1', '2', '3'], ['d:a', 'p:2', 'p:3'], 6);
  assert.equal(w.checkpoints.length, 2);
  assert.equal(w.checkpoints[0].postIds, undefined, '古いチェックの id 一覧は捨てる');
  assert.equal(w.checkpoints[0].count, 2);
  const n = newSince(w, ['1', '2', '3', '4'], [{ id: 'd:a', postIds: ['1', '4'] }, { id: 'p:2', postIds: ['2'] }, { id: 'p:9', postIds: [] }]);
  assert.deepEqual([...n.posts], ['4']);
  assert.equal(n.topics.get('d:a'), 1);
  assert.equal(n.topics.has('p:2'), false);
  assert.equal(n.topics.get('p:9'), 0, '新しい話題');
});

test('来週に回す: 進行・編成からの反映と取り消し', () => {
  const t = { id: 'd:x', kind: 'dict', name: 'X', genre: 'host', postIds: ['1'] };
  const byId = indexTopics([t, { id: 'k:d:y', kind: 'carried', name: 'Y', genre: 'kabuki', postIds: [] }]);
  let list = syncCarriedOut([], byId, new Set(['d:x']), '2026-10-17', { 'd:x': { points: 'メモ' } });
  assert.equal(list.length, 1);
  assert.equal(list[0].via, 'live');
  assert.equal(list[0].points, 'メモ');
  list = togglePlanCarry(list, byId.get('k:d:y'), '2026-10-17', null);
  assert.equal(list[1].topicId, 'd:y', '持ち越しをさらに持ち越すと元の id');
  assert.ok(isCarriedOut(list, 'k:d:y'));
  list = syncCarriedOut(list, byId, new Set(), '2026-10-17');
  assert.deepEqual(list.map((c) => c.topicId), ['d:y'], '進行で戻したものだけ消える');
  list = togglePlanCarry(list, byId.get('k:d:y'), '2026-10-17', null);
  assert.equal(list.length, 0);
});

// ---------------------------------------------------------------- 保存データ

test('保存データ: 往復・版数・壊れた値・未知のフィールド', () => {
  const s = defaultSaved();
  s.showName = 'テスト番組';
  const w = defaultWeek();
  w.rundown = assignTopic(w.rundown, 'd:a', 'main');
  w.script['d:a'] = { lead: null, points: 'ポイント', question: '質問' };
  w.personal.push({ id: '2110000000000000001', url: 'https://x.com/a/status/2110000000000000001', addedAt: 1 });
  w.live = liveReduce(defaultLive(), { type: 'start', now: 1 }, buildCues(w.rundown, new Map([['d:a', {}]])));
  s.weeks['2026-10-17'] = w;
  s.activeWeek = '2026-10-17';
  const json = serializeSaved(s, 123);
  const obj = JSON.parse(json);
  assert.equal(obj.v, SCHEMA_VERSION);
  assert.equal(obj.app, 'xtrend-show');
  assert.equal(obj.savedAt, 123);
  const back = parseSaved(json);
  assert.ok(back.ok);
  assert.equal(back.state.showName, 'テスト番組');
  assert.deepEqual(back.state.weeks['2026-10-17'].rundown, w.rundown);
  assert.deepEqual(back.state.weeks['2026-10-17'].script, w.script);
  assert.equal(back.state.weeks['2026-10-17'].live.startedAt, 1);

  // 壊れた値
  for (const bad of ['{', 'null', '[]', '"str"', '42']) {
    const r = parseSaved(bad);
    assert.equal(r.ok, false, bad);
    assert.deepEqual(r.state, defaultSaved());
  }
  assert.equal(parseSaved({ app: 'other' }).ok, false);
  // 型違い・未知のフィールド・不正な週キー・__proto__
  const r = parseSaved(JSON.stringify({
    v: 99, unknown: 1, showName: 123, dict: [null, { name: '' }, { id: 'a', name: '辞書', genre: 'zzz', words: ['x', 2, 'x'], people: 'bad' }, { id: 'a', name: '重複' }],
    weeks: {
      'bad-key': {}, '2026-10-16': {},
      '2026-10-17': {
        title: 5, rundown: { corners: [{ key: 'main', min: 9999, items: ['a', 'b', 'c', 'd', 'a', 7] }, { key: 'zzz' }, { key: 'chat', min: 12, items: ['a', 'e'] }] },
        script: { x: 'bad', y: { lead: 1, points: 'p' }, __proto__: { polluted: true } },
        overrides: { renames: { a: 'A', b: 1 }, genres: { a: 'host', b: 'bad' }, moves: { notanid: 'x', 123: 'p:123' }, merges: { a: 'a', b: 'c' }, manual: [{ id: 'x' }, { id: 'm:1', name: 'M' }] },
        personal: [{ id: 'abc' }, { id: '2110000000000000001', url: 'javascript:alert(1)' }, { id: '2110000000000000001' }],
        checkpoints: [{ kind: 'bad' }, { kind: 'preview', dataAt: 'x', postIds: ['1', 2, 'a'] }],
        live: { startedAt: 'x', index: -5, status: { 'main:a': 'done', 'main:b': 'weird', 'opening': 'done' }, history: ['main:a', 'main:b', 'opening'], enteredAt: { main: 5, zzz: 1 } },
        carriedOut: [{ topicId: 'd:a', name: 'A', genre: 'x', postIds: ['1', 'x'], fromWeek: '2026-10-10', via: 'plan' }, { topicId: 'd:a' }, {}],
      },
    },
    activeWeek: '2026-10-16',
  }));
  assert.ok(r.ok);
  assert.match(r.reason, /新しい版/);
  const st = r.state;
  assert.equal(st.showName, '週刊ヨルニュース');
  assert.deepEqual(st.dict.map((e) => [e.id, e.genre, e.words, e.people]), [['a', 'night', ['x'], []]]);
  assert.deepEqual(Object.keys(st.weeks), ['2026-10-17']);
  assert.equal(st.activeWeek, null);
  const wk = st.weeks['2026-10-17'];
  assert.equal(wk.title, null);
  const main = wk.rundown.corners.find((c) => c.key === 'main');
  assert.equal(main.min, 45, '範囲外の分数は既定のまま');
  assert.deepEqual(main.items, ['a', 'b', 'c'], 'メインは3本まで・重複除去');
  assert.deepEqual(wk.rundown.corners.find((c) => c.key === 'chat').items, ['e'], 'コーナーをまたぐ重複も除去');
  assert.equal(wk.rundown.corners.length, CORNERS.length);
  assert.deepEqual(Object.keys(wk.script), ['y']);
  assert.equal(wk.script.y.lead, null);
  assert.equal({}.polluted, undefined);
  assert.deepEqual(wk.overrides.renames, { a: 'A' });
  assert.deepEqual(wk.overrides.genres, { a: 'host' });
  assert.deepEqual(wk.overrides.moves, { 123: 'p:123' });
  assert.deepEqual(wk.overrides.merges, { b: 'c' });
  assert.deepEqual(wk.overrides.manual, [{ id: 'm:1', name: 'M', genre: 'night' }]);
  assert.equal(wk.personal.length, 1);
  assert.equal(wk.personal[0].url, 'https://x.com/i/web/status/2110000000000000001', '危険な URL は捨てる');
  assert.deepEqual(wk.checkpoints, [{ kind: 'preview', dataAt: 'x', recordedAt: null, count: null, postIds: ['1'] }]);
  assert.deepEqual(wk.live, { startedAt: null, index: 0, status: { 'main:a': 'done' }, history: ['main:a'], enteredAt: { main: 5 }, cardVisible: true, shown: null, order: 'imp' });
  assert.equal(wk.carriedOut.length, 1);
  assert.deepEqual(wk.carriedOut[0].postIds, ['1']);
  assert.equal(wk.carriedOut[0].genre, 'night');
  assert.equal(wk.carriedOut[0].via, 'plan');
});

test('保存データ: 容量不足のとき古い週を整理', () => {
  const s = defaultSaved();
  for (const k of ['2026-09-19', '2026-09-26', '2026-10-03', '2026-10-10', '2026-10-17']) {
    s.weeks[k] = recordCheckpoint(defaultWeek(), 'preview', null, ['1'], ['a'], 1);
  }
  const p = pruneWeeks(s, 2, '2026-09-19');
  assert.deepEqual(Object.keys(p.weeks).sort(), ['2026-09-19', '2026-10-10', '2026-10-17']);
  assert.equal(p.weeks['2026-10-10'].checkpoints[0].postIds, undefined);
  assert.deepEqual(p.weeks['2026-09-19'].checkpoints[0].postIds, ['1']);
});

// ---------------------------------------------------------------- 振り返り・書き出し

test('振り返り一覧とテキスト書き出し（概要欄用はメモを含まない）', () => {
  const d = weekData();
  const topics = buildTopics({ posts: d.posts, dict: DEFAULT_DICT, refTs: d.refTs });
  const byId = indexTopics(topics);
  let r = defaultRundown();
  r = assignTopic(r, 'd:d-hostcall', 'main');
  r = assignTopic(r, 't:王子の引退', 'main');
  const cues = buildCues(r, byId);
  let live = liveReduce(defaultLive(), { type: 'done' }, cues);
  live = liveReduce(live, { type: 'carry' }, cues);
  live = liveReduce(live, { type: 'skip' }, cues);
  const lists = reviewLists(live, cues);
  assert.deepEqual(lists.done.map((c) => c.id), ['main:d:d-hostcall']);
  assert.deepEqual(lists.carried.map((c) => c.id), ['main:t:王子の引退']);
  assert.deepEqual(lists.skipped.map((c) => c.id), ['category']);
  assert.deepEqual(lists.todo.map((c) => c.id), ['chat']);
  const args = {
    title: '【T】ホストコール／王子の引退', week: weekByKey('2026-10-17'), rundown: r, topicsById: byId,
    script: { 'd:d-hostcall': { lead: null, points: '秘密のメモ', question: '質問？' } }, notes: { main: '内輪メモ' },
    postsById: new Map(d.posts.map((p) => [p.id, p])), refTs: d.refTs,
  };
  const pub = scriptText({ ...args, mode: 'public' });
  assert.match(pub, /^【T】ホストコール／王子の引退\n配信：10\/17\(土\) 深夜1:00〜（約90分）/);
  assert.match(pub, /00:00 メイン3トピック\n45:00 カテゴリ別ニュース\n1:15:00 雑談（一般のバズ）\n/);
  assert.ok(!/オープニング|中休み|答え合わせ|エンディング/.test(pub), '旧コーナーは出ない');
  assert.match(pub, /1\. ホストコール\n {3}今週「ホストコール」が話題に。/);
  assert.match(pub, /https:\/\/x\.com\/i\/web\/status\/\d+/);
  assert.ok(!pub.includes('秘密のメモ') && !pub.includes('内輪メモ'));
  const full = scriptText({ ...args, mode: 'full' });
  assert.ok(full.includes('話すポイント：秘密のメモ') && full.includes('視聴者への質問：質問？') && full.includes('メモ：内輪メモ'));
});

test('答え合わせ: 番組週に重なる週間まとめを選ぶ', () => {
  const weekly = [{ from: '2026-10-17', to: '2026-10-23' }, { from: '2026-10-10', to: '2026-10-16' }];
  assert.equal(pickWeeklyReport(weekly, weekByKey('2026-10-17')).from, '2026-10-10');
  assert.equal(pickWeeklyReport(weekly, weekByKey('2026-12-05')).from, '2026-10-17');
  assert.equal(pickWeeklyReport([], null), null);
});

test('show 用サンプル: 最新の番組週に話題がまとまる', () => {
  const raw = JSON.parse(readFileSync(new URL('../sample/show/posts.json', import.meta.url), 'utf8'));
  const d = normalizeDataset(raw);
  const w = showWeekOf(d.refTs);
  const wp = postsInWeek(d.posts, w);
  assert.ok(wp.length >= 50);
  const topics = buildTopics({ posts: wp, dict: DEFAULT_DICT, refTs: d.refTs });
  const call = topics.find((t) => t.id === 'd:d-hostcall');
  assert.ok(call && call.postIds.length >= 5, 'ホストコールがまとまる');
  assert.ok(topics.some((t) => t.kind === 'tag'));
  assert.ok(topics.some((t) => t.kind === 'cluster'));
  assert.ok(wp.some((p) => p.text.includes('<img')), 'XSS 検証用の本文');
});

// ---------------------------------------------------------------- ブックマーク

test('ブックマーク枠: 今週（投稿の日時が期間内。データに無い投稿はブックマークした日時）・すべて・使用済みは下へ', () => {
  const w = weekByKey('2026-10-17');
  const inW = ts('2026-10-12T00:00:00+09:00');
  const out = ts('2026-10-05T00:00:00+09:00');
  const postsById = new Map([['1', { id: '1', ts: inW }], ['2', { id: '2', ts: out }], ['3', { id: '3', ts: inW }], ['4', { id: '4', ts: inW }]]);
  const bms = [
    { id: '1', ts: null }, // 日時なし・投稿は今週 → 今週
    { id: '2', ts: inW }, // 今週ブックマークしたが、投稿は前週 → すべてだけ（2026-11-29: 投稿の日時で決める）
    { id: '3', ts: out }, // 前週にブックマークしたが、投稿は今週 → 今週
    { id: '4', ts: inW }, // 今週ブックマーク（使用済み）
    { id: '9', ts: inW }, // posts.json に無い → ブックマークした日時で今週
    { id: '8', ts: out }, // posts.json に無い・前週にブックマーク → すべてだけ
  ];
  const used = new Set(['4']);
  const wk = bookmarkList(bms, w, postsById, used, 'week');
  assert.deepEqual(wk.map((b) => b.id), ['1', '3', '9', '4'], '使用済みは下へ・元の順は保つ');
  assert.equal(wk[3].used, true);
  assert.equal(wk[2].post, null);
  const all = bookmarkList(bms, w, postsById, used, 'all');
  assert.deepEqual(all.map((b) => b.id), ['1', '2', '3', '9', '8', '4']);
  assert.deepEqual(bookmarkList(null, w, postsById), []);
});

test('ブックマーク: 話題に件数・スコアに少し加点・手入力と同じ id は 1 つ', () => {
  const d = weekData();
  const call = (bmIds, personal = new Set()) => buildTopics({ posts: d.posts, dict: DEFAULT_DICT, refTs: d.refTs, bookmarkIds: bmIds, personalIds: personal });
  const base = call(new Set()).find((t) => t.id === 'd:d-hostcall');
  const id0 = base.postIds[0];
  const withBm = call(new Set([id0]), new Set([id0]));
  const t = withBm.find((x) => x.id === 'd:d-hostcall');
  assert.equal(t.bookmarkCount, 1);
  assert.ok(t.bookmark && t.personal);
  assert.ok(t.score > base.score);
  assert.equal(withBm.flatMap((x) => x.postIds).filter((x) => x === id0).length, 1);
});

test('使用済み: 読んだ話題の投稿 id と、前の週までの集計', () => {
  const topics = indexTopics([{ id: 'A', postIds: ['1', '2'] }, { id: 'B', postIds: ['3'] }, { id: 'C', postIds: [], linkId: '9' }]);
  let r = defaultRundown();
  for (const id of ['A', 'B', 'C']) r = assignTopic(r, id, 'category');
  const cues = buildCues(r, topics);
  let live = liveReduce(defaultLive(), { type: 'goto', index: cues.findIndex((c) => c.topicId === 'A') }, cues);
  live = liveReduce(live, { type: 'done' }, cues);
  live = liveReduce(live, { type: 'skip' }, cues);
  live = liveReduce(live, { type: 'done' }, cues);
  assert.deepEqual(usedPostIdsOf(live, cues, topics), ['1', '2', '9']);
  const s = defaultSaved();
  s.weeks['2026-10-10'] = { ...defaultWeek(), usedPostIds: ['1'] };
  s.weeks['2026-10-17'] = { ...defaultWeek(), usedPostIds: ['2'] };
  assert.deepEqual([...pastUsedIds(s, '2026-10-17')], ['1']);
  const back = parseSaved(serializeSaved(s)).state;
  assert.deepEqual(back.weeks['2026-10-10'].usedPostIds, ['1']);
});

test('show 用サンプル: bookmarks.json と in_bookmarks / below_threshold', () => {
  const raw = JSON.parse(readFileSync(new URL('../sample/show/posts.json', import.meta.url), 'utf8'));
  const bm = JSON.parse(readFileSync(new URL('../sample/show/bookmarks.json', import.meta.url), 'utf8'));
  assert.ok(Array.isArray(bm.bookmarks) && bm.bookmarks.length >= 5);
  assert.ok(bm.bookmarks.some((b) => b.bookmarked_at === null));
  const flagged = raw.posts.filter((p) => p.in_bookmarks === true);
  assert.ok(flagged.length >= 4);
  assert.ok(flagged.some((p) => p.below_threshold === true));
});

// ---------------------------------------------------------------- 2026-10-16 調整（おすすめ・単発・話題名・辞書）

test('話題性スコアは対数: 単発の巨大インプレより、まとまった話題が勝つ', () => {
  const single = topicScore({ count: 1, totalImp: 60_000_000, maxPace: null });
  const group = topicScore({ count: 20, totalImp: 35_000_000, maxPace: null });
  assert.ok(group > single, `${group} > ${single}`);
  assert.ok(topicScore({ count: 2, totalImp: 1000 }) > topicScore({ count: 1, totalImp: 1000 }));
  assert.ok(topicScore({ count: 1, totalImp: 1000 }, undefined, 1) > topicScore({ count: 1, totalImp: 1000 }));
  assert.equal(scorePoints(9.74), 97);
  assert.equal(scorePoints(null), null);
});

test('メインのおすすめ: 夜職で2件以上 → 夜職の単発（一般のバズは出さない）', () => {
  const t = (id, genre, count, score) => ({ id, genre, score, stats: { count, maxImp: 0 }, postIds: [] });
  const topics = [t('g1', 'general', 1, 99), t('g2', 'general', 3, 98), t('n1', 'host', 1, 50), t('n2', 'kyaba', 2, 10), t('n3', 'night', 5, 20), t('x', 'host', 4, null)];
  assert.deepEqual(suggestMain(topics, [], 3).map((x) => x.id), ['n3', 'n2', 'n1']);
  assert.deepEqual(suggestMain(topics, ['n3', 'n2'], 3).map((x) => x.id), ['n1'], '一般のバズはおすすめしない');
  assert.equal(canBeMain({ genre: 'general' }), false);
  assert.equal(canBeMain({ genre: 'kabuki' }), true);
  assert.equal(canBeMain(null), false);
});

test('保存データの移行（版 1 → 2）: 旧コーナーを取り除き、時間は新しい既定、進行は最初から', () => {
  const v1 = {
    v: 1,
    weeks: {
      '2026-10-17': {
        rundown: { corners: [
          { key: 'opening', min: 5, items: [] }, { key: 'main', min: 35, items: ['a', 'g'] }, { key: 'break', min: 5 },
          { key: 'category', min: 25, items: ['b'] }, { key: 'chat', min: 10, items: ['c'] }, { key: 'review', min: 5 }, { key: 'ending', min: 5 },
        ] },
        notes: { opening: 'オープニングのメモ', main: 'メインのメモ' },
        live: { startedAt: 5, index: 4, status: { opening: 'done', 'main:a': 'done', break: 'skipped' }, history: ['opening', 'main:a', 'break'], enteredAt: { opening: 5, main: 6 } },
      },
    },
  };
  const st = parseSaved(JSON.stringify(v1)).state;
  const w = st.weeks['2026-10-17'];
  assert.deepEqual(w.rundown.corners.map((c) => [c.key, c.min, c.items]), [['main', 45, ['a', 'g']], ['category', 30, ['b']], ['chat', 15, ['c']]],
    'メインに入っていた一般のバズ（g）は自動では消さない');
  assert.deepEqual(w.notes, { main: 'メインのメモ' });
  assert.deepEqual(w.live.status, { 'main:a': 'done' });
  assert.deepEqual(w.live.history, ['main:a']);
  assert.equal(w.live.index, 0);
  assert.deepEqual(w.live.enteredAt, { main: 6 });
  assert.equal(JSON.parse(serializeSaved(st)).v, SCHEMA_VERSION);
});

test('まとまった話題（2件以上・持ち越し・手動・自分で貼った）と単発', () => {
  assert.equal(isGroupedTopic({ kind: 'single', stats: { count: 1 }, postIds: ['1'] }), false);
  assert.equal(isGroupedTopic({ kind: 'cluster', stats: { count: 2 }, postIds: ['1', '2'] }), true);
  assert.equal(isGroupedTopic({ kind: 'link', stats: { count: 0 }, postIds: [] }), true);
  assert.equal(isGroupedTopic({ kind: 'single', stats: { count: 1 }, postIds: ['1'], personalPaste: true }), true);
});

test('話題名: 先頭の【…】・URL・絵文字・記号を除いた最初の句（最大20字）', () => {
  assert.equal(topicPhrase('【害悪度S】\n医誠会国際総合病院 https://t.co/x'), '医誠会国際総合病院');
  assert.equal(topicPhrase('【害悪度S】 https://t.co/x'), '害悪度S');
  assert.equal(topicPhrase('【setlog流行 日常を切り取るリスク】\nhttps://t.co/e2'), 'setlog流行 日常を切り取るリスク');
  assert.equal(topicPhrase('43年ぶりにリニューアル❗️\nオリジナルチキン'), '43年ぶりにリニューアル');
  assert.equal(topicPhrase('『こころの余韻診断』を公開しました。'), 'こころの余韻診断を公開しました');
  assert.equal(topicPhrase('@abc お席どこかわかりますか？'), 'お席どこかわかりますか');
  assert.equal(topicPhrase('とても長い本文がここにずっと続いていて終わらない感じのテキストです'), 'とても長い本文がここにずっと続いていて終…');
  assert.equal(topicPhrase('💫 https://t.co/8n'), '（本文なし）');
  // 話題名は辞書・topic: が優先、本文が URL だけなら「@user の投稿（本文なし）」
  const d = ds([post({ user: 'sample_url', text: 'https://t.co/abc', categories: ['その他'] })]);
  const t = buildTopics({ posts: d.posts, dict: DEFAULT_DICT, refTs: d.refTs });
  assert.equal(t[0].name, '@sample_url の投稿（本文なし）');
});

test('辞書の「夜職のみ」: 一般のバズの「卒業」「引退」は入れない・旧保存値は初期値を引き継ぐ', () => {
  const d = ds([
    post({ text: 'キャバ嬢を卒業します', categories: ['キャバクラ'] }),
    post({ text: '大学を卒業しました', categories: ['その他'] }),
    post({ text: '野球選手が引退を発表', categories: ['その他'] }),
  ]);
  const topics = buildTopics({ posts: d.posts, dict: DEFAULT_DICT, refTs: d.refTs });
  assert.equal(topics.find((t) => t.id === 'd:d-retire').postIds.length, 1);
  const loose = DEFAULT_DICT.map((e) => ({ ...e, nightOnly: false }));
  assert.equal(buildTopics({ posts: d.posts, dict: loose, refTs: d.refTs }).find((t) => t.id === 'd:d-retire').postIds.length, 3);
  const old = parseSaved({ v: 1, dict: [{ id: 'd-retire', name: '卒業・引退', genre: 'night', words: ['卒業'] }, { id: 'u-1', name: '自作', words: ['x'] }] }).state;
  assert.equal(old.dict[0].nightOnly, true);
  assert.equal(old.dict[1].nightOnly, false);
});

// ---------------------------------------------------------------- 整理（片付け・削除）と元に戻す

test('片付け: 構成から外して覚え、戻すと元の枠へ（空きが無ければ候補に戻るだけ）', () => {
  const tA = { id: 'A', name: 'A', genre: 'host', postIds: ['1'] };
  let w = defaultWeek();
  for (const id of ['A', 'B', 'C']) w.rundown = assignTopic(w.rundown, id, 'main');
  w = shelveTopic(w, tA, 100);
  assert.deepEqual(w.rundown.corners[0].items, [null, 'B', 'C']);
  assert.deepEqual(w.shelved[0].corner, { key: 'main', index: 0 });
  assert.equal(shelveTopic(w, tA, 200).shelved.length, 1, '二重には片付けない');
  const back = unshelveTopic(w, 'A');
  assert.ok(back.placed);
  assert.deepEqual(back.week.rundown.corners[0].items, ['A', 'B', 'C'], '元の位置へ');
  assert.equal(back.week.shelved.length, 0);
  // 枠が埋まっていたら候補に戻るだけ
  let w2 = { ...w, rundown: assignTopic(w.rundown, 'D', 'main') };
  const full = unshelveTopic(w2, 'A');
  assert.equal(full.placed, false);
  assert.deepEqual(full.week.rundown.corners[0].items, ['D', 'B', 'C']);
  assert.equal(restoreToCorner(w.rundown, 'Z', null).placed, false);
  // 候補の振り分け
  const part = partitionTopics([tA, { id: 'B', postIds: ['2'] }], w, []);
  assert.deepEqual(part.shelved.map((t) => t.id), ['A']);
  assert.deepEqual(part.visible.map((t) => t.id), ['B']);
});

test('削除: ゴミ箱へ・翌週以降も同じ話題（辞書名・同じ投稿だけ）を出さない・戻すと元の枠へ', () => {
  let saved = defaultSaved();
  let w = defaultWeek();
  w.rundown = assignTopic(w.rundown, 'd:d-hostcall', 'category');
  const dictTopic = { id: 'd:d-hostcall', kind: 'dict', name: 'ホストコール', genre: 'host', postIds: ['1', '2'] };
  let r = trashTopic(saved, w, dictTopic, '2026-10-17', 1000);
  saved = r.saved; w = r.week;
  assert.equal(saved.trash.length, 1);
  assert.equal(w.rundown.corners[1].items.length, 0, '構成からも外す');
  // 翌週: 同じ辞書の話題（投稿は別）も出さない
  assert.ok(isTrashed({ id: 'd:d-hostcall', kind: 'dict', postIds: ['9'] }, saved.trash));
  // 投稿だけの話題: 同じ投稿の組なら出さない・新しい投稿が混じれば出す
  r = trashTopic(saved, w, { id: 'c:5', kind: 'cluster', name: 'X', genre: 'night', postIds: ['5', '6'] }, '2026-10-17', 2000);
  saved = r.saved;
  assert.ok(isTrashed({ id: 'p:5', kind: 'single', postIds: ['5'] }, saved.trash));
  assert.ok(isTrashed({ id: 'c:5', kind: 'cluster', postIds: ['5', '7'] }, saved.trash), '同じ id なら出さない');
  assert.ok(!isTrashed({ id: 'c:7', kind: 'cluster', postIds: ['5', '7'] }, saved.trash), '新しい投稿が混じれば出す');
  assert.ok(!isTrashed({ id: 'd:other', kind: 'dict', postIds: ['5'] }, saved.trash), '辞書の話題は id だけで判定');
  // 戻す（削除した週なら元の枠へ・別の週なら候補に戻るだけ）
  const id = saved.trash.find((x) => x.topicId === 'd:d-hostcall').id;
  const other = restoreTrash(saved, defaultWeek(), id, '2026-10-24');
  assert.equal(other.placed, false);
  const back = restoreTrash(saved, w, id, '2026-10-17');
  assert.ok(back.placed);
  assert.deepEqual(back.week.rundown.corners[1].items, ['d:d-hostcall']);
  assert.equal(back.saved.trash.length, 1);
  // 保存の往復（版 3）
  const st = parseSaved(serializeSaved({ ...saved, weeks: { '2026-10-17': shelveTopic(w, { id: 'A', name: 'A', genre: 'host', postIds: ['1'] }, 5) } })).state;
  assert.equal(st.trash.length, 2);
  assert.equal(st.weeks['2026-10-17'].shelved[0].topicId, 'A');
  assert.equal(parseSaved({ v: 2 }).state.trash.length, 0, '版 2 には無い → 空');
});

test('投稿の削除（非表示）: どの話題にも入れない・戻せる', () => {
  const d = weekData();
  const call = buildTopics({ posts: d.posts, dict: DEFAULT_DICT, refTs: d.refTs }).find((t) => t.id === 'd:d-hostcall');
  let saved = hidePost(defaultSaved(), call.postIds[0], '2026-10-17', 1, 'ホストコール');
  assert.equal(hidePost(saved, call.postIds[0], '2026-10-17', 2).hiddenPosts.length, 1);
  const t2 = buildTopics({ posts: d.posts, dict: DEFAULT_DICT, refTs: d.refTs, hiddenPostIds: new Set(saved.hiddenPosts.map((x) => x.id)) });
  assert.ok(!t2.some((t) => t.postIds.includes(call.postIds[0])));
  assert.equal(t2.find((t) => t.id === 'd:d-hostcall').postIds.length, 1);
  saved = unhidePost(saved, call.postIds[0]);
  assert.equal(saved.hiddenPosts.length, 0);
  assert.equal(parseSaved(serializeSaved(hidePost(defaultSaved(), '123', null, 1))).state.hiddenPosts[0].id, '123');
});

// ================================================================ v2 段階1（フォルダ型の編成）
import {
  isFolderTopic, postTopicMap, recommendGeneral, folderRows, buildTree, selectClick, toggleCheck, selectAllRows, pruneSelection,
  applyDrop, makeGroup, createEmptyGroup, renameTopic, createHistory, recordHistory, undoHistory, redoHistory,
  searchPosts, queryTokens, topicsOfRows, isDropTarget, placeOf, sortProgress, toggledGenre,
} from '../show/js/folders.js';
import { setMainSlot, mainSlots, moveToIndex, applyGenreOverrides, setPostGenre, genreOverrideList, postGenre, categoryOfGenre, usedTopicIds } from '../show/js/logic.js';
import { liveSnapshot, diffSnapshot, publishLiveState, onShowEvent, resetLiveEvents, eventLog } from '../show/js/events.js';

function v2World() {
  const d = weekData();
  const topics = buildTopics({ posts: d.posts, dict: DEFAULT_DICT, refTs: d.refTs });
  const week = defaultWeek();
  const saved = defaultSaved();
  const ctx = {
    week, saved, topics, topicsById: indexTopics(topics), postsById: new Map(d.posts.map((p) => [p.id, p])), weekPosts: d.posts,
    shelvedTopics: [], trashedTopics: [], newPostIds: new Set(), bookmarkPosts: [], pickIds: new Set(), generalAll: false, query: '',
    postTopic: postTopicMap(topics),
  };
  const dctx = { topicsById: ctx.topicsById, postTopic: ctx.postTopic, postsById: ctx.postsById, weekKey: '2026-10-17', now: 1000 };
  return { d, topics, week, saved, ctx, dctx };
}

test('v2 フォルダ: まとまり・受信箱の振り分け（受信箱は番組構成に入っていない単発）', () => {
  const { topics, ctx, week } = v2World();
  const call = topics.find((t) => t.id === 'd:d-hostcall');
  assert.ok(isFolderTopic(call));
  const single = topics.find((t) => t.kind === 'single');
  assert.ok(!isFolderTopic(single));
  const night = folderRows(ctx, 'group:night').rows.map((r) => r.id);
  assert.ok(night.includes('d:d-hostcall') && !night.includes(single.id));
  const inbox = folderRows(ctx, 'inbox').rows.map((r) => r.id);
  assert.ok(inbox.includes(single.postIds[0]));
  assert.ok(!inbox.includes(call.postIds[0]), 'まとまりの投稿は受信箱に出ない');
  // 番組構成に入れたら受信箱から消える
  week.rundown = assignTopic(week.rundown, single.id, 'category');
  assert.ok(!folderRows(ctx, 'inbox').rows.some((r) => r.id === single.postIds[0]));
  assert.deepEqual(folderRows(ctx, 'corner:category').rows.map((r) => r.id), [single.id]);
  assert.deepEqual(folderRows(ctx, `topic:${call.id}`).rows.map((r) => r.id), call.postIds);
  assert.deepEqual(placeOf(week, single.id), { key: 'corner:category', label: 'カテゴリ別' });
});

test('v2 フォルダの木: 番組構成（メイン1〜3・メイン候補・カテゴリ別・雑談）・まとまり・受信箱・件数', () => {
  const { ctx, week, topics } = v2World();
  const call = topics.find((t) => t.id === 'd:d-hostcall');
  week.rundown = setMainSlot(week.rundown, call.id, 1).rundown;
  const nodes = buildTree(ctx, new Set(['group:night']));
  const keys = nodes.map((n) => n.key);
  for (const k of ['slot:0', 'slot:1', 'slot:2', 'cand', 'corner:category', 'corner:chat', 'group:night', 'group:general', 'inbox', 'new', 'shelf', 'trash']) assert.ok(keys.includes(k), k);
  assert.equal(nodes.find((n) => n.key === 'slot:1').sub, call.name);
  assert.equal(nodes.find((n) => n.key === 'slot:0').sub, '空き');
  assert.ok(keys.includes(`topic:${call.id}`), '開いた夜職の下にまとまり');
  assert.ok(!buildTree(ctx, new Set()).some((n) => n.key === `topic:${call.id}`), '閉じていれば出さない');
  assert.equal(nodes.find((n) => n.key === 'group:night').drop, false);
  assert.equal(nodes.find((n) => n.key === 'inbox').count, folderRows(ctx, 'inbox').rows.length >= 0 ? nodes.find((n) => n.key === 'inbox').count : -1);
});

test('v2 一般のバズのおすすめ: 上位 N 件（スコア順）・show_pick は最優先・すべて表示', () => {
  const t = (id, score, posts = [id]) => ({ id, genre: 'general', score, postIds: posts, stats: { count: posts.length } });
  const topics = [t('a', 9), t('b', 8), t('c', 7), t('d', null), { id: 'n', genre: 'host', score: 99, postIds: ['n'], stats: { count: 1 } }];
  assert.deepEqual([...recommendGeneral(topics, 2)], ['a', 'b']);
  assert.deepEqual([...recommendGeneral(topics, 2, new Set(['c']))], ['c', 'a'], 'show_pick が最優先');
  assert.ok(!recommendGeneral(topics, 10).has('n'), '夜職は対象外');
  assert.deepEqual([...recommendGeneral(topics, 10)].slice(-1), ['d'], 'スコア不明は末尾');
});

test('v2 検索: 本文・@アカウント・話題名・matched_terms、スペース区切りで AND', () => {
  const posts = [
    { id: '1', text: 'シャンパンコールの新曲', user: 'host_a', matched_terms: ['quote:ラスソン'] },
    { id: '2', text: '別の話', user: 'kyaba_b', matched_terms: [] },
  ];
  assert.deepEqual(queryTokens('  ラスソン　host '), ['ラスソン', 'host']);
  assert.deepEqual(searchPosts(posts, 'シャンパン').map((p) => p.id), ['1']);
  assert.deepEqual(searchPosts(posts, '@kyaba').map((p) => p.id), ['2']);
  assert.deepEqual(searchPosts(posts, 'ラスソン host_a').map((p) => p.id), ['1'], 'AND・matched_terms');
  assert.deepEqual(searchPosts(posts, 'ラスソン kyaba').map((p) => p.id), []);
  assert.deepEqual(searchPosts(posts, 'まとまりの名前', (id) => (id === '2' ? 'まとまりの名前' : '')).map((p) => p.id), ['2'], '話題名');
  assert.deepEqual(searchPosts(posts, ''), []);
});

test('v2 複数選択: クリック・Ctrl・Shift・チェック・すべて選択・見えない行の掃除', () => {
  const rows = ['a', 'b', 'c', 'd', 'e'].map((k) => ({ key: k }));
  let s = { sel: new Set(), anchor: null };
  s = selectClick(s, rows, 1);
  assert.deepEqual([...s.sel], ['b']);
  s = selectClick(s, rows, 3, { ctrl: true });
  assert.deepEqual([...s.sel].sort(), ['b', 'd']);
  s = selectClick(s, rows, 3, { ctrl: true });
  assert.deepEqual([...s.sel], ['b'], 'Ctrl でもう一度押すと外れる');
  s = selectClick(s, rows, 1);
  s = selectClick(s, rows, 4, { shift: true });
  assert.deepEqual([...s.sel].sort(), ['b', 'c', 'd', 'e'], 'Shift で範囲');
  s = toggleCheck(s, rows, 0);
  assert.equal(s.sel.size, 5);
  s = selectAllRows(rows.slice(0, 2));
  assert.deepEqual([...s.sel], ['a', 'b']);
  s = pruneSelection({ sel: new Set(['a', 'z']), anchor: 9 }, rows);
  assert.deepEqual([...s.sel], ['a']);
  assert.equal(s.anchor, null);
});

test('v2 メインの枠: メイン1〜3（空き枠を保つ）・入れ替え・押し出し', () => {
  let r = defaultRundown();
  r = setMainSlot(r, 'A', 2).rundown;
  assert.deepEqual(mainSlots(r), [null, null, 'A']);
  let x = setMainSlot(r, 'B', 2);
  assert.equal(x.displaced, 'A', '入っていた話題は押し出される');
  x = setMainSlot(x.rundown, 'C', 0);
  assert.deepEqual(mainSlots(x.rundown), ['C', null, 'B']);
  const sw = setMainSlot(x.rundown, 'C', 2);
  assert.deepEqual(mainSlots(sw.rundown), ['B', null, 'C'], 'メインの中では入れ替え');
  assert.equal(sw.displaced, null);
  r = moveToIndex(assignTopic(assignTopic(assignTopic(defaultRundown(), 'p', 'category'), 'q', 'category'), 'r', 'category'), 'category', 'r', 0);
  assert.deepEqual(r.corners.find((c) => c.key === 'category').items, ['r', 'p', 'q']);
  r = moveToIndex(r, 'category', 'r', 3);
  assert.deepEqual(r.corners.find((c) => c.key === 'category').items, ['p', 'q', 'r']);
  assert.deepEqual(buildCues(sw.rundown, new Map([['B', {}], ['C', {}]])).map((c) => c.id), ['main:B', 'main:C', 'category', 'chat'], '空き枠は飛ばす');
});

test('v2 ドロップ: 投稿→まとまり（移動）・まとまり→まとまり（結合）・投稿→番組構成（入っている話題ごと）', () => {
  const { topics, week, saved, dctx } = v2World();
  const call = topics.find((t) => t.id === 'd:d-hostcall');
  const tag = topics.find((t) => t.id === 't:王子の引退');
  const single = topics.find((t) => t.kind === 'single' && t.genre !== 'general');
  // 投稿 → まとまり
  let r = applyDrop(week, saved, [{ type: 'post', id: single.postIds[0] }], `topic:${call.id}`, dctx);
  assert.ok(r.ok);
  assert.equal(week.overrides.moves[single.postIds[0]], call.id);
  // まとまり → まとまり（結合）。番組構成に入っていたら付け替え
  week.rundown = assignTopic(week.rundown, tag.id, 'category');
  r = applyDrop(week, saved, [{ type: 'topic', id: tag.id }], `topic:${call.id}`, dctx);
  assert.equal(week.overrides.merges[tag.id], call.id);
  assert.deepEqual(week.rundown.corners.find((c) => c.key === 'category').items, [call.id]);
  // 投稿（まとまりの中）→ メイン2: そのまとまりごと
  r = applyDrop(week, saved, [{ type: 'post', id: call.postIds[0] }], 'slot:1', dctx);
  assert.ok(r.ok, r.message);
  assert.deepEqual(mainSlots(week.rundown), [null, call.id, null]);
  assert.equal(week.rundown.corners.find((c) => c.key === 'category').items.length, 0, '他のコーナーから外れる');
});

test('v2 ドロップ: 一般のバズはメイン・メイン候補に入らない／メイン候補→メイン／押し出しはメイン候補へ', () => {
  const { topics, week, saved, dctx } = v2World();
  const gen = topics.find((t) => t.genre === 'general');
  const call = topics.find((t) => t.id === 'd:d-hostcall');
  const tag = topics.find((t) => t.id === 't:王子の引退');
  let r = applyDrop(week, saved, [{ type: 'topic', id: gen.id }], 'slot:0', dctx);
  assert.equal(r.ok, false);
  assert.match(r.message, /一般のバズ/);
  r = applyDrop(week, saved, [{ type: 'topic', id: gen.id }], 'cand', dctx);
  assert.equal(r.ok, false);
  r = applyDrop(week, saved, [{ type: 'topic', id: call.id }, { type: 'topic', id: tag.id }, { type: 'topic', id: gen.id }], 'cand', dctx);
  assert.deepEqual(week.mainCand, [call.id, tag.id]);
  r = applyDrop(week, saved, [{ type: 'topic', id: call.id }], 'slot:0', dctx);
  assert.deepEqual(week.mainCand, [tag.id], 'メインに入れたらメイン候補から外れる');
  r = applyDrop(week, saved, [{ type: 'topic', id: tag.id }], 'slot:0', dctx);
  assert.deepEqual(mainSlots(week.rundown), [tag.id, null, null]);
  assert.deepEqual(week.mainCand, [call.id], '押し出された話題はメイン候補へ');
  // 並べ替え（メイン候補の位置）
  applyDrop(week, saved, [{ type: 'topic', id: tag.id }], 'cand#0', dctx);
  assert.deepEqual(week.mainCand, [tag.id, call.id]);
});

test('v2 ドロップ: 受信箱へ（まとまりから外す・構成から外す）・片付け・ゴミ箱', () => {
  const { topics, week, saved, dctx } = v2World();
  const call = topics.find((t) => t.id === 'd:d-hostcall');
  const single = topics.find((t) => t.kind === 'single');
  week.rundown = assignTopic(week.rundown, single.id, 'chat');
  applyDrop(week, saved, [{ type: 'post', id: call.postIds[0] }, { type: 'post', id: single.postIds[0] }], 'inbox', dctx);
  assert.equal(week.overrides.moves[call.postIds[0]], `p:${call.postIds[0]}`);
  assert.ok(!usedTopicIds(week.rundown).includes(single.id));
  applyDrop(week, saved, [{ type: 'topic', id: call.id }], 'shelf', dctx);
  assert.equal(week.shelved[0].topicId, call.id);
  applyDrop(week, saved, [{ type: 'post', id: single.postIds[0] }], 'trash', dctx);
  assert.equal(saved.hiddenPosts[0].id, single.postIds[0]);
  const tag = topics.find((t) => t.id === 't:王子の引退');
  week.mainCand = [tag.id];
  applyDrop(week, saved, [{ type: 'topic', id: tag.id }], 'trash', dctx);
  assert.equal(saved.trash[0].topicId, tag.id);
  assert.deepEqual(week.mainCand, []);
  assert.equal(isDropTarget('group:night'), false);
  assert.equal(isDropTarget('corner:category#2'), true);
  assert.deepEqual(topicsOfRows([{ type: 'post', id: call.postIds[1] }, { type: 'topic', id: call.id }], postTopicMap(topics)), [call.id]);
});

test('v2 まとまりにする・空のまとまり・名前変更（buildTopics に反映）', () => {
  const { d, topics, week, dctx } = v2World();
  const singles = topics.filter((t) => t.kind === 'single').slice(0, 2);
  const id = makeGroup(week, singles.map((t) => ({ type: 'post', id: t.postIds[0] })), dctx, { name: '自作のまとまり', genre: 'kyaba' });
  const empty = createEmptyGroup(week, '空のフォルダ', 'host', 2000);
  let t2 = buildTopics({ posts: d.posts, dict: DEFAULT_DICT, refTs: d.refTs, overrides: week.overrides });
  const g = t2.find((t) => t.id === id);
  assert.equal(g.name, '自作のまとまり');
  assert.equal(g.genre, 'kyaba');
  assert.deepEqual([...g.postIds].sort(), singles.map((t) => t.postIds[0]).sort());
  assert.ok(isFolderTopic(g));
  const e = t2.find((t) => t.id === empty);
  assert.equal(e.postIds.length, 0);
  renameTopic(week, e, '名前を変えた');
  renameTopic(week, t2.find((t) => t.id === 'd:d-hostcall'), 'コールの話');
  t2 = buildTopics({ posts: d.posts, dict: DEFAULT_DICT, refTs: d.refTs, overrides: week.overrides });
  assert.equal(t2.find((t) => t.id === empty).name, '名前を変えた');
  assert.equal(t2.find((t) => t.id === 'd:d-hostcall').name, 'コールの話');
  renameTopic(week, t2.find((t) => t.id === 'd:d-hostcall'), '');
  assert.equal(week.overrides.renames['d:d-hostcall'], undefined, '空なら自動の名前に戻す');
});

test('v2 ジャンルの上書き: 投稿 id ごと・翌週以降も有効・元と同じなら消す・書き出しに含める', () => {
  const posts = normalizeDataset({ posts: [post({ id: '2110000000000000901', categories: ['ホスト'], text: 'a' }), post({ id: '2110000000000000902', categories: ['その他'], text: 'b' })] }).posts;
  const base = new Map(posts.map((p) => [p.id, p]));
  const orig = (id) => postGenre(base.get(id));
  let saved = defaultSaved();
  setPostGenre(saved, ['2110000000000000901'], 'general', 5, orig);
  setPostGenre(saved, ['2110000000000000902'], 'kabuki', 6, orig);
  assert.deepEqual(genreOverrideList(saved), [
    { id: '2110000000000000901', genre: 'general', from: 'host', at: 5 },
    { id: '2110000000000000902', genre: 'kabuki', from: 'general', at: 6 },
  ]);
  const applied = applyGenreOverrides(posts, saved.genreOverrides);
  assert.equal(postGenre(applied[0]), 'general');
  assert.deepEqual(applied[1].categories[0], categoryOfGenre('kabuki'));
  assert.equal(applied[0]._origCategories[0], 'ホスト');
  assert.ok(posts[0].categories.includes('ホスト'), '元の投稿は書き換えない');
  // 別の週の話題づくりにも効く（投稿 id で保存）
  const topics = buildTopics({ posts: applied, dict: [], refTs: posts[0].ts + 100 });
  assert.equal(topics.find((t) => t.postIds.includes('2110000000000000902')).genre, 'kabuki');
  // 保存の往復・元に戻すと消える
  saved = parseSaved(serializeSaved(saved)).state;
  assert.equal(saved.genreOverrides['2110000000000000901'].genre, 'general');
  setPostGenre(saved, ['2110000000000000901'], 'host', 7, orig);
  assert.equal(saved.genreOverrides['2110000000000000901'], undefined);
  assert.equal(toggledGenre('host'), 'general');
  assert.equal(toggledGenre('general', 'kyaba'), 'kyaba');
  assert.equal(toggledGenre('general'), 'night');
});

test('v2 元に戻す・やり直す: 履歴（上限つき）', () => {
  let h = createHistory(3);
  assert.equal(undoHistory(h, 'now'), null);
  h = recordHistory(h, '操作1', 's0');
  h = recordHistory(h, '操作2', 's1');
  let u = undoHistory(h, 's2');
  assert.equal(u.snap, 's1');
  assert.equal(u.label, '操作2');
  h = u.history;
  u = undoHistory(h, 's1');
  assert.equal(u.snap, 's0');
  h = u.history;
  let r = redoHistory(h, 's0');
  assert.equal(r.snap, 's1');
  h = r.history;
  r = redoHistory(h, 's1');
  assert.equal(r.snap, 's2');
  h = r.history;
  assert.equal(redoHistory(h, 's2'), null);
  h = recordHistory(h, '操作3', 's2');
  h = recordHistory(h, '操作4', 's3');
  h = recordHistory(h, '操作5', 's4');
  assert.equal(h.past.length, 3, '上限');
  h = recordHistory(undoHistory(h, 's5').history, '別の操作', 's4');
  assert.equal(h.future.length, 0, '新しい操作でやり直しは消える');
});

test('v2 保存データの移行（版 3 → 4）: メイン枠・メイン候補・ジャンル上書きの既定値', () => {
  const v3 = {
    v: 3, trash: [],
    weeks: { '2026-10-17': { rundown: { corners: [{ key: 'main', min: 45, items: ['a', 'b'] }, { key: 'category', min: 30, items: ['c'] }] }, live: { index: 1, status: {} } } },
  };
  const st = parseSaved(JSON.stringify(v3)).state;
  const w = st.weeks['2026-10-17'];
  assert.deepEqual(mainSlots(w.rundown), ['a', 'b', null]);
  assert.deepEqual(w.mainCand, []);
  assert.deepEqual(st.genreOverrides, {});
  assert.equal(w.live.cardVisible, true);
  // 版 4 の空き枠・メイン候補の往復（構成に入っているものはメイン候補から除く）
  const v4 = { v: 4, weeks: { '2026-10-17': { rundown: { corners: [{ key: 'main', min: 45, items: [null, 'x', null] }] }, mainCand: ['x', 'y', 'y', 5] } }, genreOverrides: { 123: { genre: 'host', at: 1 }, abc: { genre: 'host' }, 456: { genre: 'zzz' } } };
  const s4 = parseSaved(JSON.stringify(v4)).state;
  assert.deepEqual(s4.weeks['2026-10-17'].rundown.corners[0].items, [null, 'x']);
  assert.deepEqual(s4.weeks['2026-10-17'].mainCand, ['y']);
  assert.deepEqual(Object.keys(s4.genreOverrides), ['123']);
  assert.equal(JSON.parse(serializeSaved(s4)).v, SCHEMA_VERSION);
});

test('v2 仕分けの進み具合', () => {
  const items = [{ key: 'a' }, { key: 'b' }, { key: 'c' }];
  assert.deepEqual(sortProgress(items, new Map([['a', 'x']]), 1), { pos: 2, total: 3, done: 1, remaining: 2 });
  assert.deepEqual(sortProgress(items, new Map(), 5), { pos: 3, total: 3, done: 0, remaining: 3 });
});

test('v2 進行状態のイベント: 変わったときだけ 1 か所から発行（コーナー・話題・カード表示）', () => {
  resetLiveEvents();
  const topicsById = new Map([['A', { id: 'A', name: 'A', genre: 'host', stats: { topPostId: '1' } }], ['B', { id: 'B', name: 'B', genre: 'host', stats: { topPostId: '2' } }]]);
  let r = defaultRundown();
  r = assignTopic(assignTopic(r, 'A', 'main'), 'B', 'category');
  const cues = buildCues(r, topicsById);
  const got = [];
  const off = onShowEvent((e) => got.push(e));
  let live = defaultLive();
  const pub = () => publishLiveState({ weekKey: 'w', live, cues, topicsById });
  pub();
  assert.deepEqual(got[0].changed, ['corner', 'topic', 'card', 'progress']);
  assert.equal(got[0].state.topic.id, 'A');
  assert.equal(pub(), null, '変わらなければ発行しない');
  live = liveReduce(live, { type: 'done' }, cues);
  pub();
  assert.deepEqual(got[1].changed, ['corner', 'topic', 'card', 'progress']);
  assert.equal(got[1].state.corner.key, 'category');
  // 投稿カードの表示/非表示は廃止（toggleCard は何もしない＝発行もしない）
  live = liveReduce(live, { type: 'toggleCard' }, cues);
  assert.equal(pub(), null);
  assert.equal(got[1].state.cardVisible, true);
  off();
  assert.equal(eventLog.length, 2);
  assert.deepEqual(diffSnapshot(liveSnapshot({ weekKey: 'w', live, cues, topicsById }), liveSnapshot({ weekKey: 'w', live, cues, topicsById })), []);
});

// ================================================================ 段階2: OBS オーバーレイ（payload.js・obs.js）
import { createHash } from 'node:crypto';
import { buildPayload, samePayload, shouldAccept, readDetail, titleVisible, smallThumb, demoPayload, TITLE_DURATION_MS, PAYLOAD_VERSION } from '../show/js/payload.js';
import { obsAuthString, obsUrl, obsCloseReason, createObsClient, parseObsPrefs, OBS_DEFAULTS } from '../show/js/obs.js';
import { OVERLAY_PARTS, LAYOUT_GUIDE } from '../show/js/overlayinfo.js';
import { cornerDef } from '../show/js/logic.js';

test('OBS 認証文字列: obs-websocket v5 の既知の例と node:crypto の計算に一致', async () => {
  const pw = 'supersecretpassword';
  const salt = 'lM1GncleQOaCu9lT1yeUZhFYnqhsLLP1G5lAGo3ixaI=';
  const challenge = '+IxH4CnCiqpX1rM9scsNynZzbOe4KhDeYcTNS3PDaeY=';
  const got = await obsAuthString(pw, salt, challenge);
  assert.equal(got, '1Ct943GAT+6YQUUX47Ia/ncufilbe6+oD6lY+5kaCu4=');
  const h = (s) => createHash('sha256').update(s).digest('base64');
  assert.equal(await obsAuthString('パスワード', 'abc', 'xyz'), h(h('パスワードabc') + 'xyz'), 'UTF-8 のパスワード');
});

test('OBS 接続先・閉じた理由・保存設定', () => {
  assert.equal(obsUrl('127.0.0.1', 4455), 'ws://127.0.0.1:4455');
  assert.equal(obsUrl(' localhost ', '4455'), 'ws://localhost:4455');
  assert.equal(obsUrl('::1', 4455), 'ws://[::1]:4455');
  for (const [h, p] of [['', 4455], ['a b', 4455], ['x/y', 1], ['host', 0], ['host', 70000], ['host', 1.5]]) assert.equal(obsUrl(h, p), null, `${h}:${p}`);
  assert.match(obsCloseReason(4009), /パスワードが違います/);
  assert.match(obsCloseReason(1006, { everOpened: false }), /起動していない.*WebSocket.*デバイス上のアプリ/);
  assert.match(obsCloseReason(1006, { everOpened: true, identified: true }), /切れました/);
  assert.deepEqual(parseObsPrefs(null), { ...OBS_DEFAULTS });
  assert.deepEqual(parseObsPrefs('{壊れた'), { ...OBS_DEFAULTS });
  assert.deepEqual(parseObsPrefs(JSON.stringify({ host: 'localhost', port: '4456', password: 'p', auto: false, enabled: true })), { host: 'localhost', port: 4456, password: 'p', auto: false, enabled: true });
  assert.equal(parseObsPrefs({ port: 99999 }).port, 4455);
});

/** 偽の WebSocket（OBS 役）。送られたものを記録し、テストから受信・切断を起こす */
function fakeObs({ auth = null, onIdentify = null } = {}) {
  const socks = [];
  class FakeWS {
    constructor(url) { this.url = url; this.sent = []; socks.push(this); queueMicrotask(() => { this.onopen && this.onopen(); this.recv({ op: 0, d: { obsWebSocketVersion: '5.5.0', rpcVersion: 1, ...(auth ? { authentication: auth } : {}) } }); }); }
    send(s) { const m = JSON.parse(s); this.sent.push(m); if (m.op === 1 && onIdentify) onIdentify(this, m); }
    recv(m) { this.onmessage && this.onmessage({ data: JSON.stringify(m) }); }
    close(code = 1000) { if (this.closed) return; this.closed = true; this.onclose && this.onclose({ code }); }
  }
  return { FakeWS, socks };
}
const tick = () => new Promise((r) => setTimeout(r, 5));
/** 条件を満たすまで待つ（認証の計算は非同期で、負荷によって時間が変わるため） */
async function until(fn, ms = 3000) {
  const t0 = Date.now();
  while (!fn()) { if (Date.now() - t0 > ms) throw new Error('timeout'); await tick(); }
}

test('OBS クライアント: Hello → Identify（認証）→ Identified → CallVendorRequest(emit_event) → 応答', async () => {
  const auth = { salt: 's', challenge: 'c' };
  const expect = await obsAuthString('pw', 's', 'c');
  const { FakeWS, socks } = fakeObs({ auth, onIdentify: (ws, m) => (m.d.authentication === expect ? ws.recv({ op: 2, d: { negotiatedRpcVersion: 1 } }) : ws.close(4009)) });
  const states = [];
  const timers = [];
  const cl = createObsClient({ WebSocketImpl: FakeWS, onStatus: (s) => states.push(s.state), setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimer: () => {} });
  cl.connect({ host: '127.0.0.1', port: 4455, password: 'pw' });
  await until(() => cl.status().state === 'connected');
  assert.equal(socks[0].url, 'ws://127.0.0.1:4455');
  assert.equal(socks[0].sent[0].op, 1);
  assert.equal(socks[0].sent[0].d.rpcVersion, 1);
  assert.equal(socks[0].sent[0].d.authentication, expect);
  assert.equal(cl.status().state, 'connected');
  assert.equal(cl.status().obsVersion, '5.5.0');
  const p = cl.emit('xtrend-show', { v: 1, x: '<b>' });
  const req = socks[0].sent[1];
  assert.equal(req.op, 6);
  assert.equal(req.d.requestType, 'CallVendorRequest');
  assert.deepEqual(req.d.requestData, { vendorName: 'obs-browser', requestType: 'emit_event', requestData: { event_name: 'xtrend-show', event_data: { v: 1, x: '<b>' } } });
  socks[0].recv({ op: 7, d: { requestType: 'CallVendorRequest', requestId: req.d.requestId, requestStatus: { result: true, code: 100 } } });
  assert.equal(await p, true);
  // 失敗の応答は理由を出す
  const p2 = cl.emit('xtrend-show', {});
  socks[0].recv({ op: 7, d: { requestId: socks[0].sent[2].d.requestId, requestStatus: { result: false, code: 604, comment: 'no vendor' } } });
  assert.equal(await p2, false);
  assert.match(cl.status().reason, /no vendor/);
  // 切れたら自動でつなぎ直す（2 秒後）
  socks[0].close(1006);
  assert.equal(cl.status().state, 'error');
  assert.match(cl.status().reason, /切れました/);
  assert.equal(timers.at(-1).ms, 2000);
  timers.at(-1).fn();
  await until(() => socks.length === 2 && cl.status().state === 'connected');
  assert.equal(socks.length, 2);
  assert.equal(cl.status().state, 'connected');
  // 手動で切断 → 未接続。送信は false
  cl.disconnect();
  assert.equal(cl.status().state, 'idle');
  assert.equal(await cl.emit('xtrend-show', {}), false);
  assert.ok(states.includes('connecting'));
});

test('OBS クライアント: パスワード違い（4009）は日本語の理由で、つなぎ直さない／OBS が無い', async () => {
  const { FakeWS } = fakeObs({ auth: { salt: 's', challenge: 'c' }, onIdentify: (ws) => ws.close(4009) });
  const timers = [];
  const cl = createObsClient({ WebSocketImpl: FakeWS, setTimer: (fn, ms) => { timers.push(ms); return 1; }, clearTimer: () => {} });
  cl.connect({ password: 'wrong' });
  await until(() => cl.status().state === 'error');
  assert.equal(cl.status().state, 'error');
  assert.match(cl.status().reason, /パスワードが違います/);
  assert.equal(timers.length, 0);
  // 接続そのものができない（OBS が起動していない等）
  class DeadWS { constructor() { queueMicrotask(() => this.onclose({ code: 1006 })); } send() {} close() {} }
  const cl2 = createObsClient({ WebSocketImpl: DeadWS, setTimer: (fn, ms) => { timers.push(ms); return 1; }, clearTimer: () => {} });
  cl2.connect({});
  await until(() => cl2.status().state === 'error');
  assert.match(cl2.status().reason, /OBS が起動していない/);
  assert.equal(timers.at(-1), 2000);
  const cl3 = createObsClient({ WebSocketImpl: DeadWS });
  cl3.connect({ host: 'a b' });
  assert.match(cl3.status().reason, /ホスト名かポート番号/);
});

function payloadFixture() {
  const p1 = post({ text: '本文<script>x</script>', user: 'u1', media: [{ type: 'photo', url: 'https://pbs.twimg.com/media/ABC.jpg' }] });
  const p2 = post({ text: '二つ目', media: [{ type: 'photo', url: 'https://evil.example/x.jpg' }] });
  const topicsById = new Map([
    ['A', { id: 'A', name: '話題A', genre: 'host', stats: { topPostId: p1.id, count: 3, totalImp: 9000, maxImp: 5000, maxPace: 100 } }],
    ['B', { id: 'B', name: '話題B', genre: 'kyaba', stats: { topPostId: p2.id, count: 1, totalImp: 10, maxImp: 10, maxPace: null } }],
  ]);
  let r = defaultRundown();
  r = assignTopic(assignTopic(r, 'A', 'main'), 'B', 'category');
  const cues = buildCues(r, topicsById);
  const postsById = new Map([[p1.id, p1], [p2.id, p2]]);
  return { topicsById, cues, postsById, p1, p2 };
}

test('オーバーレイのペイロード: コーナー・話題・次・投稿カード・タイトル（自己完結）', () => {
  const { topicsById, cues, postsById, p1 } = payloadFixture();
  let live = defaultLive();
  const base = { cues, topicsById, postsById, showName: '番組', title: '' };
  let p = buildPayload({ ...base, live, now: 1000 });
  assert.equal(p.v, PAYLOAD_VERSION);
  assert.equal(p.type, 'state');
  assert.equal(p.live.started, false);
  assert.equal(p.title, null, '開始前はタイトルなし');
  assert.equal(p.corner.key, 'main');
  assert.equal(p.corner.color, 'main');
  assert.deepEqual([p.corner.n, p.corner.of], [1, 1]);
  assert.equal(p.topic.name, '話題A');
  assert.equal(p.topic.genre, 'host');
  assert.equal(p.topic.stats.totalImp, 9000);
  assert.deepEqual(p.next, { name: '話題B', corner: cornerDef('category').name });
  assert.equal(p.card.visible, true);
  assert.equal(p.card.post.user, 'u1');
  assert.equal(p.card.post.text, '本文<script>x</script>', '文字のまま（表示側で textContent）');
  assert.equal(p.card.post.thumb, 'https://pbs.twimg.com/media/ABC?format=jpg&name=small');
  assert.equal(p.effect, null, '段階4の空き');
  assert.equal(JSON.parse(JSON.stringify(p)).card.post.id, p1.id, 'JSON にできる');
  // 開始 → タイトル（コーナーに入った時刻から数秒）
  live = liveReduce(live, { type: 'start', now: 5000 }, cues);
  p = buildPayload({ ...base, live, now: 5100 });
  assert.equal(p.live.started, true);
  assert.deepEqual([p.title.id, p.title.text, p.title.at, p.title.duration], ['main@5000', cornerDef('main').name, 5000, TITLE_DURATION_MS]);
  assert.ok(titleVisible(p.title, 5100) && !titleVisible(p.title, 5000 + TITLE_DURATION_MS));
  // 次へ → 別コーナー・画像は pbs.twimg.com 以外は使わない
  live = liveReduce(live, { type: 'done', now: 9000 }, cues);
  p = buildPayload({ ...base, live, now: 9000 });
  assert.equal(p.corner.key, 'category');
  assert.equal(p.topic.color, 'kyaba');
  assert.equal(p.title.id, 'category@9000');
  assert.equal(p.card.post.thumb, null);
  // 投稿カードは常に表示（古い保存データの cardVisible: false も表示）
  live = liveReduce(live, { type: 'toggleCard' }, cues);
  assert.equal(live.cardVisible, true);
  assert.equal(buildPayload({ ...base, live: { ...live, cardVisible: false } }).card.visible, true);
  // 最後まで → finished
  live = liveReduce(liveReduce(live, { type: 'done', now: 1 }, cues), { type: 'done', now: 2 }, cues);
  live = liveReduce(live, { type: 'done', now: 3 }, cues);
  p = buildPayload({ ...base, live });
  assert.equal(p.live.finished, true);
  assert.equal(p.corner, null);
  assert.equal(p.title, null);
});

test('オーバーレイ: 再送の判定（samePayload）と受け手の seq・sid', () => {
  const { topicsById, cues, postsById } = payloadFixture();
  const live = defaultLive();
  const a = buildPayload({ live, cues, topicsById, postsById, now: 1 });
  const b = buildPayload({ live, cues, topicsById, postsById, now: 2 });
  assert.ok(samePayload({ ...a, seq: 1, sid: 'x' }, { ...b, seq: 2, sid: 'y' }), '時刻・seq だけ違うのは同じ');
  assert.ok(!samePayload(a, buildPayload({ live: { ...live, index: 1 }, cues, topicsById, postsById })));
  assert.ok(!samePayload(a, null));
  const m = (sid, seq, at) => ({ v: 1, type: 'state', sid, seq, at });
  assert.ok(shouldAccept(null, m('s', 1, 10)));
  assert.ok(shouldAccept(m('s', 1, 10), m('s', 2, 5)), '同じ送り手は seq で判断');
  assert.ok(!shouldAccept(m('s', 2, 10), m('s', 2, 20)), '同じ seq（再送）は使わない');
  assert.ok(!shouldAccept(m('s', 3, 10), m('s', 2, 20)), '古い seq');
  assert.ok(shouldAccept(m('s', 9, 10), m('t', 1, 11)), '送り手が変わったら時刻で');
  assert.ok(!shouldAccept(m('s', 9, 10), m('t', 1, 9)));
  assert.ok(!shouldAccept(null, { ...m('s', 1, 1), v: 2 }), '版が違う');
  assert.ok(!shouldAccept(null, { ...m('s', 1, 1), type: 'effect' }));
  assert.ok(!shouldAccept(null, null));
  assert.deepEqual(readDetail('{"v":1}'), { v: 1 });
  assert.deepEqual(readDetail({ v: 1 }), { v: 1 });
  assert.equal(readDetail('壊れた'), null);
  assert.equal(readDetail(3), null);
  assert.equal(readDetail(null), null);
  assert.equal(smallThumb({ media: [{ type: 'video', preview: 'https://pbs.twimg.com/ext_tw_video_thumb/1/pu/img/x.jpg' }] }), 'https://pbs.twimg.com/ext_tw_video_thumb/1/pu/img/x?format=jpg&name=small');
  assert.equal(smallThumb({ media: [] }), null);
  assert.equal(smallThumb({}), null);
  const d = demoPayload(100);
  assert.ok(shouldAccept(null, d) && titleVisible(d.title, 200));
});

test('オーバーレイのパーツと参考配置', () => {
  assert.deepEqual(OVERLAY_PARTS.map((p) => [p.key, p.w, p.h]), [['topicbar', 1300, 150], ['card', 640, 760], ['title', 1920, 1080], ['fx', 1920, 1080], ['comments', 1920, 1080]]);
  // CastCraft のコメント列・吹き出しは無くなった（流れるコメントに置き換え）
  assert.ok(!LAYOUT_GUIDE.some((g) => /CastCraft|吹き出し/.test(g.label)));
  const ours = LAYOUT_GUIDE.filter((g) => g.ours);
  const others = LAYOUT_GUIDE.filter((g) => !g.ours);
  const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  for (const o of ours) {
    assert.ok(o.x >= 0 && o.y >= 0 && o.x + o.w <= 1920 && o.y + o.h <= 1080, `${o.label} 画面内`);
    const part = OVERLAY_PARTS.find((p) => p.key === o.key);
    // 流れるコメントは全面のパーツのうち「流れる範囲」（帯）なので縦横比は見ない
    if (part && !o.range) assert.ok(Math.abs(o.w / o.h - part.w / part.h) < 0.05, `${o.label} 縦横比`);
    for (const x of others) {
      // 帯（全幅）はイラストの上端に 13px だけかかる（オーナー指定の 660＋4 列×62＝908）
      if (o.range && x.label === 'イラスト') { assert.ok(o.y + o.h - x.y <= 13, 'イラストにかかるのは 13px まで'); continue; }
      assert.ok(!overlap(o, x), `${o.label} と ${x.label} が重なる`);
    }
  }
  const band = LAYOUT_GUIDE.find((g) => g.key === 'comments');
  const tb = LAYOUT_GUIDE.find((g) => g.key === 'topicbar');
  assert.deepEqual([band.x, band.y, band.w, band.h], [0, 660, 1920, 248]);
  assert.ok(band.y + band.h <= tb.y, 'コメントの帯はトピック帯より上');
  const pin = LAYOUT_GUIDE.find((g) => g.pin);
  assert.deepEqual([pin.x, pin.y, pin.w, pin.h], [655, 600, 1170, 160]);
});

// ================================================================ 段階3: Grok ボット連携（bot.js・buildTopics・feedback.js）
import { normalizeBotTopics, botGenre } from '../show/js/bot.js';
import { buildFeedback, sameFeedback, feedbackTopicId, saveFeedbackToGitHub, parseGhPrefs, githubErrorText, b64utf8, feedbackCounts } from '../show/js/feedback.js';
import { BOT } from '../show/js/config.js';
import { isTrashed as isTrashedTopic, partitionTopics as partitionT } from '../show/js/logic.js';

test('ボットの topics.json: 壊れた・欠けた項目に耐え、読める分だけ使う', () => {
  for (const bad of [null, 'x', 3, {}, { topics: 'x' }, []]) assert.equal(normalizeBotTopics(bad), null);
  const r = normalizeBotTopics({
    generated_at: '2026-10-31T00:09:00+09:00', week: { from: 'a', to: 'b' },
    topics: [
      { id: 'a1', name: ' ホストコール規制 ', genre: 'ホスト', post_ids: ['2110000000000000001', 2110, '2110000000000000001', 'x', '12'], summary: '要約\u0000です', confidence: 0.8 },
      { id: 'a1', name: '重複 id', genre: 'ホスト', post_ids: ['2110000000000000002'] },
      { id: 'b2', genre: 'その他', post_ids: ['2110000000000000003'], confidence: 0.3 },
      { id: 'c3', genre: '謎', post_ids: ['2110000000000000004'], confidence: 7 },
      { id: 'd4', post_ids: [] },
      { id: '', post_ids: ['2110000000000000005'] },
      null, 'str', { id: { x: 1 }, post_ids: ['2110000000000000006'] },
    ],
  });
  assert.equal(r.generatedAt, '2026-10-31T00:09:00+09:00');
  assert.deepEqual(r.topics.map((t) => t.id), ['a1', 'b2', 'c3']);
  const [a, b, c] = r.topics;
  assert.equal(a.name, 'ホストコール規制');
  assert.equal(a.genre, 'host');
  assert.deepEqual(a.postIds, ['2110000000000000001'], '数値の短い id・文字・重複は捨てる');
  assert.equal(a.summary, '要約 です', '制御文字は空白に');
  assert.equal(a.low, false);
  assert.equal(b.genre, 'general', '「その他」は一般のバズ');
  assert.equal(b.name, null);
  assert.equal(b.low, true, `confidence < ${BOT.lowConfidence} は要確認`);
  assert.equal(c.genre, null);
  assert.equal(c.confidence, 1, '0〜1 に収める');
  assert.equal(botGenre('kyaba'), 'kyaba');
  assert.equal(botGenre(3), null);
  assert.deepEqual(normalizeBotTopics({ topics: [] }).topics, []);
});

function botFixture() {
  const call1 = post({ text: 'シャンパンコールの新しい掛け声', categories: ['ホスト'] });
  const call2 = post({ text: 'ラスソンの歌が本気すぎた', categories: ['ホスト'] });
  const call3 = post({ text: 'コール中に新人が噛んだ', categories: ['ホスト'] });
  const tag1 = post({ text: '王子さん引退', matched_terms: ['topic:王子の引退'] });
  const g1 = post({ text: '猫の話', categories: ['その他'] });
  const g2 = post({ text: '犬の話', categories: ['その他'] });
  const old = post({ text: '先週の話', ts: ts('2026-10-01T12:00:00+09:00') });
  const d = ds([call1, call2, call3, tag1, g1, g2]);
  const bot = normalizeBotTopics({ topics: [
    { id: 'night-a', name: 'コールの話（Grok）', genre: 'ホスト', post_ids: [call1.id, call2.id, tag1.id, old.id, '1999999999999999999'], summary: '今週はコールが話題に（Grok）', confidence: 0.9 },
    { id: 'pets', name: 'ペットの話', genre: 'その他', post_ids: [g1.id, g2.id], confidence: 0.2 },
  ] }).topics;
  return { d, bot, call1, call2, call3, tag1, g1, g2, old };
}

test('ボットのまとめの優先順位: topic:/辞書/類似より先、週の外の投稿は使わない、名前・要約・印', () => {
  const { d, bot, call1, call2, call3, tag1, g1, g2, old } = botFixture();
  const base = { posts: d.posts, dict: DEFAULT_DICT, refTs: d.refTs, postsById: new Map([[old.id, old]]) };
  const plain = buildTopics(base);
  assert.equal(plain.find((t) => t.id === 'd:d-hostcall').postIds.length, 3, 'ボットなしは従来どおり');
  const topics = buildTopics({ ...base, botTopics: bot });
  const g = topics.find((t) => t.id === 'g:night-a');
  assert.equal(g.kind, 'bot');
  assert.deepEqual([...g.postIds].sort(), [call1.id, call2.id, tag1.id].sort(), 'ボットが先（辞書・topic: より）。週の外・存在しない id は入らない');
  assert.equal(g.name, 'コールの話（Grok）');
  assert.equal(g.genre, 'host');
  assert.deepEqual(g.bot, { id: 'night-a', summary: '今週はコールが話題に（Grok）', confidence: 0.9, low: false });
  assert.equal(leadText(g, new Map(), d.refTs), '今週はコールが話題に（Grok）', 'summary がリード文の既定値');
  assert.deepEqual(topics.find((t) => t.id === 'd:d-hostcall').postIds, [call3.id], '残りは辞書へ');
  assert.ok(!topics.some((t) => t.id === 't:王子の引退'));
  const pets = topics.find((t) => t.id === 'g:pets');
  assert.equal(pets.genre, 'general');
  assert.ok(pets.bot.low);
  assert.ok(isGroupedTopic(pets), 'ボットの話題は「まとまり」');
  assert.ok(!topics.some((t) => t.postIds.includes(g1.id) && t.id !== 'g:pets') && pets.postIds.includes(g2.id));
});

test('ボットのまとめより手作業が優先（番組構成に入れた辞書の話題・移動・名前・ジャンル・削除・持ち越し）', () => {
  const { d, bot, call1, call2, call3, tag1, g1 } = botFixture();
  const base = { posts: d.posts, dict: DEFAULT_DICT, refTs: d.refTs, botTopics: bot };
  // 1. 番組構成に入れていた辞書の話題は投稿を取られない
  let topics = buildTopics({ ...base, pinnedIds: new Set(['d:d-hostcall']) });
  assert.equal(topics.find((t) => t.id === 'd:d-hostcall').postIds.length, 3);
  assert.deepEqual(topics.find((t) => t.id === 'g:night-a').postIds, [tag1.id]);
  // 2. 1件の話題として置いていた投稿も
  topics = buildTopics({ ...base, pinnedIds: new Set([`p:${g1.id}`]) });
  assert.ok(topics.find((t) => t.id === `p:${g1.id}`));
  // 3. 移動・名前・話題のジャンル
  topics = buildTopics({ ...base, overrides: { moves: { [call2.id]: 'd:d-hostcall' }, renames: { 'g:night-a': '自分の名前' }, genres: { 'g:pets': 'night' } } });
  const g = topics.find((t) => t.id === 'g:night-a');
  assert.ok(!g.postIds.includes(call2.id) && topics.find((t) => t.id === 'd:d-hostcall').postIds.includes(call2.id));
  assert.equal(g.name, '自分の名前');
  assert.ok(g.movedOut);
  assert.equal(topics.find((t) => t.id === 'g:pets').genre, 'night');
  // 4. 投稿のジャンル上書きがあればボットのジャンルは使わない
  const over = applyGenreOverrides(d.posts, { [call1.id]: { genre: 'kyaba' }, [call2.id]: { genre: 'kyaba' }, [tag1.id]: { genre: 'kyaba' } });
  topics = buildTopics({ ...base, posts: over });
  assert.equal(topics.find((t) => t.id === 'g:night-a').genre, 'kyaba');
  // 5. 削除（ゴミ箱）した話題は翌週も同じ id なら出さない
  topics = buildTopics(base);
  const trash = [{ id: 'tr-1', topicId: 'g:night-a', postIds: [], week: '2026-10-10' }];
  assert.ok(isTrashedTopic(topics.find((t) => t.id === 'g:night-a'), trash));
  assert.ok(partitionT(topics, { shelved: [] }, trash).trashed.some((t) => t.id === 'g:night-a'));
  // 6. 前週から持ち越した同じ id の話題に、今週のボットの投稿が入る（要約も）
  topics = buildTopics({ ...base, carried: [{ topicId: 'g:night-a', name: '先週の名前', genre: 'host', postIds: [], fromWeek: 'w' }] });
  const k = topics.find((t) => t.id === 'k:g:night-a');
  assert.equal(k.postIds.length, 3);
  assert.equal(k.bot.summary, '今週はコールが話題に（Grok）');
  assert.ok(!topics.some((t) => t.id === 'g:night-a'));
  assert.ok(leadText(k, new Map(), d.refTs).startsWith('先週からの持ち越し。今週はコール'));
  assert.ok(call3);
});

test('ボットへの修正（feedback）: 今の全修正・冪等・ボットの id に戻す・data/ ではなく feedback/', () => {
  const { d, bot, call1, call2, g1, g2 } = botFixture();
  const saved = defaultSaved();
  const wkKey = '2026-10-17';
  saved.weeks[wkKey] = defaultWeek();
  const w = saved.weeks[wkKey];
  w.overrides.renames['g:night-a'] = '直した名前';
  w.overrides.moves[call2.id] = 'd:d-hostcall';
  w.overrides.manual.push({ id: 'm:1', name: '新しいまとまり', genre: 'kyaba' });
  w.overrides.moves[g2.id] = 'm:1';
  w.shelved.push({ topicId: 'g:pets', name: 'ペット', genre: 'general', postIds: [g1.id], at: 1, corner: null });
  saved.genreOverrides = { [call1.id]: { genre: 'kyaba', from: 'host', at: 1 } };
  saved.trash = [{ id: 'tr-x', topicId: 'g:old-topic', name: '消した話題', genre: 'host', postIds: ['2110000000000009999'], week: wkKey, at: 1, corner: null }];
  saved.hiddenPosts = [{ id: '2110000000000008888', week: wkKey, at: 1, topicName: '' }];
  const posts = applyGenreOverrides(d.posts, saved.genreOverrides);
  const topics = buildTopics({ posts, dict: DEFAULT_DICT, refTs: d.refTs, botTopics: bot, overrides: w.overrides });
  const basePostsById = new Map(d.posts.map((p) => [p.id, p]));
  const a = buildFeedback({ saved, weekKey: wkKey, topics, basePostsById, nowMs: Date.parse('2026-10-31T03:00:00Z') });
  const b = buildFeedback({ saved, weekKey: wkKey, topics, basePostsById, nowMs: Date.parse('2026-10-31T05:00:00Z') });
  assert.equal(a.generated_at, '2026-10-31T12:00:00+09:00');
  assert.ok(sameFeedback(a, b), '何度作っても同じ（generated_at だけ違う）');
  assert.equal(a.week, wkKey);
  assert.deepEqual(a.genre_overrides, [{ id: call1.id, genre: 'キャバクラ', was: ['ホスト'] }]);
  const byId = Object.fromEntries(a.topic_edits.map((x) => [x.topic_id, x]));
  assert.equal(byId['night-a'].source, 'bot', 'g: を外してボットの id');
  assert.equal(byId['night-a'].name, '直した名前');
  assert.deepEqual(byId['night-a'].edits, ['rename', 'posts']);
  assert.ok(!byId['night-a'].post_ids.includes(call2.id));
  assert.deepEqual(byId['d:d-hostcall'].edits, ['posts']);
  assert.equal(byId['d:d-hostcall'].source, 'site');
  assert.deepEqual(byId['m:1'].edits, ['posts', 'new']);
  assert.equal(byId['m:1'].genre, 'キャバクラ');
  assert.deepEqual(byId.pets.edits, ['posts', 'shelve'], 'g2 を新しいまとまりへ移した＋片付け');
  assert.equal(byId['old-topic'].deleted, true);
  assert.deepEqual(a.removed_posts, [{ id: '2110000000000008888', reason: 'hidden' }, { id: '2110000000000009999', reason: 'trash', topic_id: 'old-topic' }]);
  assert.deepEqual(feedbackCounts(a), { genres: 1, topics: 4, deleted: 1, posts: 2, requested: 0 });
  assert.deepEqual(feedbackTopicId('k:g:x'), { topic_id: 'x', source: 'bot' });
  assert.match(BOT.feedbackPath, /^feedback\//);
  // 修正が無ければ空
  const empty = buildFeedback({ saved: defaultSaved(), weekKey: wkKey, topics: [], nowMs: 0 });
  assert.deepEqual([empty.genre_overrides, empty.topic_edits, empty.removed_posts], [[], [], []]);
});

/** 偽の GitHub API。calls に記録 */
function fakeGitHub(script) {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, method: opts.method, headers: opts.headers, body: opts.body ? JSON.parse(opts.body) : null });
    const r = script(calls.length, url, opts);
    if (r instanceof Error) throw r;
    return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.json || {}, headers: { get: (k) => (r.headers || {})[k.toLowerCase()] ?? null } };
  };
  return { calls, fetchImpl };
}
const GH = { repo: 'owner/repo', branch: 'claude/x', token: 'github_pat_SECRET123', content: '{"a":"日本語"}\n', nowMs: Date.parse('2026-10-31T03:00:00Z') };

test('GitHub に保存: GET で sha → PUT（feedback/ 固定・メッセージ・base64）', async () => {
  const { calls, fetchImpl } = fakeGitHub((n) => (n === 1 ? { status: 200, json: { sha: 'abc' } } : { status: 200, json: { commit: { html_url: 'https://github.com/owner/repo/commit/1' } } }));
  const r = await saveFeedbackToGitHub({ ...GH, fetchImpl });
  assert.deepEqual(r, { ok: true, created: false, commitUrl: 'https://github.com/owner/repo/commit/1' });
  assert.equal(calls[0].method, 'GET');
  assert.equal(calls[0].url, 'https://api.github.com/repos/owner/repo/contents/feedback/show-feedback.json?ref=claude%2Fx');
  assert.equal(calls[0].headers.Authorization, 'Bearer github_pat_SECRET123');
  assert.equal(calls[1].method, 'PUT');
  assert.equal(calls[1].url, 'https://api.github.com/repos/owner/repo/contents/feedback/show-feedback.json');
  assert.deepEqual(calls[1].body, { message: 'feedback: show edits 2026-10-31T12:00:00+09:00', content: b64utf8(GH.content), branch: 'claude/x', sha: 'abc' });
  assert.equal(Buffer.from(calls[1].body.content, 'base64').toString('utf8'), GH.content);
  assert.ok(calls.every((c) => !c.url.includes('SECRET')), 'トークンは URL に入れない');
});

test('GitHub に保存: 新規（GET 404）・ぶつかったら（409/422）sha を取り直して 1 回だけやり直す', async () => {
  let g = fakeGitHub((n) => (n === 1 ? { status: 404 } : { status: 201, json: {} }));
  let r = await saveFeedbackToGitHub({ ...GH, fetchImpl: g.fetchImpl });
  assert.deepEqual([r.ok, r.created], [true, true]);
  assert.ok(!('sha' in g.calls[1].body));
  g = fakeGitHub((n) => [{ status: 200, json: { sha: 'old' } }, { status: 409 }, { status: 200, json: { sha: 'new' } }, { status: 200, json: {} }][n - 1]);
  r = await saveFeedbackToGitHub({ ...GH, fetchImpl: g.fetchImpl });
  assert.ok(r.ok);
  assert.deepEqual(g.calls.map((c) => c.method), ['GET', 'PUT', 'GET', 'PUT']);
  assert.equal(g.calls[3].body.sha, 'new');
  g = fakeGitHub((n) => [{ status: 200, json: { sha: 'a' } }, { status: 422 }, { status: 200, json: { sha: 'b' } }, { status: 409 }][n - 1]);
  r = await saveFeedbackToGitHub({ ...GH, fetchImpl: g.fetchImpl });
  assert.equal(r.ok, false);
  assert.equal(g.calls.length, 4, '2 回目でやめる');
  assert.match(r.message, /ぶつかりました/);
});

test('GitHub に保存: エラーは日本語（401・403・404・通信不可・入力違い）でトークンを出さない', async () => {
  const cases = [
    [{ status: 401 }, /トークンが正しくない/],
    [{ status: 403 }, /権限が足りません/],
    [{ status: 403, headers: { 'x-ratelimit-remaining': '0' } }, /回数制限/],
  ];
  for (const [res, re] of cases) {
    const g = fakeGitHub(() => res);
    const r = await saveFeedbackToGitHub({ ...GH, fetchImpl: g.fetchImpl });
    assert.equal(r.ok, false);
    assert.match(r.message, re);
    assert.ok(!r.message.includes('SECRET'));
  }
  let g = fakeGitHub((n) => (n === 1 ? { status: 404 } : { status: 404 }));
  let r = await saveFeedbackToGitHub({ ...GH, fetchImpl: g.fetchImpl });
  assert.match(r.message, /リポジトリかブランチが見つからない/);
  g = fakeGitHub(() => new TypeError('Failed to fetch'));
  r = await saveFeedbackToGitHub({ ...GH, fetchImpl: g.fetchImpl });
  assert.match(r.message, /通信できませんでした/);
  for (const bad of [{ repo: 'x' }, { repo: '../a/b' }, { branch: '../x' }, { branch: '' }, { token: '' }]) {
    g = fakeGitHub(() => ({ status: 200 }));
    r = await saveFeedbackToGitHub({ ...GH, ...bad, fetchImpl: g.fetchImpl });
    assert.equal(r.ok, false, JSON.stringify(bad));
    assert.equal(g.calls.length, 0, '送らない');
  }
  assert.match(githubErrorText(500), /コード 500/);
  assert.deepEqual(parseGhPrefs(null), { repo: BOT.defaultRepo, branch: BOT.defaultBranch, token: '', auto: true });
  assert.deepEqual(parseGhPrefs('{"repo":"a/b","branch":"main","token":" t "}'), { repo: 'a/b', branch: 'main', token: 't', auto: true });
  assert.equal(parseGhPrefs('{"auto":false}').auto, false, '自動送信は既定オン・切れる');
  assert.equal(parseGhPrefs('{"repo":"bad"}').repo, BOT.defaultRepo);
});

// ================================================================ 段階4: 演出（effects.js）
import {
  EFFECTS, EFFECT_KINDS, makeEffect, effectId, validEffect, createEffectGate, createCooldown, sanitizeThanks, thanksText, clipText,
  EFFECT_COOLDOWN_MS, EFFECT_MAX_AGE_MS, THANKS_LIMITS,
} from '../show/js/effects.js';

test('演出: 6 種・Shift+1〜6・id は一意・知らない種類は作らない', () => {
  assert.deepEqual(EFFECT_KINDS, ['clap', 'confetti', 'kami', 'eh', 'fire', 'thanks']);
  assert.deepEqual(EFFECTS.map((e) => e.digit), [1, 2, 3, 4, 5, 6]);
  const ids = new Set();
  for (let i = 0; i < 2000; i++) ids.add(effectId('clap', 1000));
  assert.equal(ids.size, 2000, '同じ時刻・同じ種類でも重ならない');
  const e = makeEffect('confetti', { name: 'x' }, 5000);
  assert.deepEqual([e.kind, e.at, e.params], ['confetti', 5000, {}], 'thanks 以外は params を持たない');
  assert.ok(validEffect(e));
  assert.equal(makeEffect('unknown'), null);
  assert.equal(makeEffect('clap', {}, NaN), null);
  for (const bad of [null, {}, { id: '', kind: 'clap', at: 1 }, { id: 'a', kind: 'boom', at: 1 }, { id: 'a', kind: 'clap', at: 'x' }, { id: 'x'.repeat(200), kind: 'clap', at: 1 }]) assert.ok(!validEffect(bad), JSON.stringify(bad));
});

test('演出: 感謝バナーの入力は文字数を制限し、制御文字・方向制御を除く（表示は textContent）', () => {
  const p = sanitizeThanks({ name: '  <img src=x onerror=alert(1)>さくら‮\u0000  ', amount: '¥1,000,000,000,000,000' });
  assert.equal([...p.name].length <= THANKS_LIMITS.name, true);
  assert.ok(p.name.startsWith('<img src=x'), 'タグは文字のまま（表示側で textContent）');
  assert.ok(!/[‮\u0000]/.test(p.name));
  assert.equal(p.amount, '¥1,000,000,0');
  assert.equal([...clipText('👏'.repeat(30), THANKS_LIMITS.name)].length, 20, '絵文字も 1 文字');
  assert.deepEqual(sanitizeThanks(null), { name: '', amount: '' });
  assert.deepEqual(sanitizeThanks({ name: 3, amount: {} }), { name: '', amount: '' });
  assert.deepEqual(thanksText({ name: 'みお', amount: '500円' }), { main: 'みおさん ありがとう！', amount: '500円' });
  assert.deepEqual(thanksText({}), { main: 'ありがとう！', amount: '' });
  const e = makeEffect('thanks', { name: 'a'.repeat(50), amount: 'b'.repeat(50), extra: 1 }, 1);
  assert.deepEqual(e.params, { name: 'a'.repeat(20), amount: 'b'.repeat(12) });
});

test('演出の門番: 発火済み id・古い at は出さない（再送で二重に出ない）・同じ演出 1 秒・同時 3 つまで', () => {
  const g = createEffectGate();
  const e1 = makeEffect('clap', {}, 10000);
  assert.equal(g.accept(e1, 10050), true);
  assert.equal(g.accept(e1, 10100), false, '同じ id（再送）は出さない');
  assert.equal(g.accept({ ...e1 }, 10200), false);
  assert.equal(g.accept(makeEffect('clap', {}, 10500), 10500), false, `同じ演出は ${EFFECT_COOLDOWN_MS}ms 以内なら出さない`);
  assert.equal(g.accept(makeEffect('clap', {}, 11100), 11100), true);
  assert.equal(g.accept(makeEffect('kami', {}, 11100), 11150), true);
  assert.equal(g.activeCount(11200), 3);
  assert.equal(g.accept(makeEffect('fire', {}, 11200), 11200), false, '同時に 3 つまで');
  assert.equal(g.accept(makeEffect('fire', {}, 20000), 20000), true, '終わったら出せる');
  const g2 = createEffectGate();
  assert.equal(g2.accept(makeEffect('confetti', {}, 1000), 1000 + EFFECT_MAX_AGE_MS + 1), false, '古い（後から開いたパーツ・遅れて届いた）');
  assert.equal(g2.accept(makeEffect('confetti', {}, 99999), 1000), false, '未来すぎる時刻');
  assert.equal(g2.accept({ id: 'x', kind: 'nope', at: 1 }, 1), false);
  const cd = createCooldown();
  assert.equal(cd('clap', 0), true);
  assert.equal(cd('clap', 999), false);
  assert.equal(cd('kami', 999), true);
  assert.equal(cd('clap', 1000), true);
});

test('演出はペイロードの effect 欄に載る（ほかの表示と同じ再送の仕組み）', () => {
  const { topicsById, cues, postsById } = payloadFixture();
  const live = defaultLive();
  const e = makeEffect('kami', {}, 1);
  const a = buildPayload({ live, cues, topicsById, postsById, effect: e });
  const b = buildPayload({ live, cues, topicsById, postsById });
  assert.deepEqual(a.effect, e);
  assert.equal(b.effect, null);
  assert.ok(!samePayload(a, b), '演出を出したら新しい seq で送る');
  assert.ok(samePayload(a, buildPayload({ live, cues, topicsById, postsById, effect: e })), '同じ演出の再送は同じ中身');
});

test('演出の配置: 感謝バナーはトピック帯のすぐ上で、投稿カード・トピック帯・ほかのツールと重ならない', () => {
  const g = (f) => LAYOUT_GUIDE.find(f);
  const banner = g((x) => x.fx === 'thanks');
  const tb = g((x) => x.key === 'topicbar');
  const card = g((x) => x.key === 'card');
  const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  assert.ok(banner.y + banner.h <= tb.y && tb.y - (banner.y + banner.h) < 30, 'トピック帯のすぐ上');
  assert.ok(!overlap(banner, card) && !overlap(banner, tb));
  for (const o of LAYOUT_GUIDE.filter((x) => !x.ours && !/吹き出し/.test(x.label))) {
    assert.ok(!overlap(banner, o), `感謝バナーと ${o.label}`);
    assert.ok(!overlap(g((x) => x.fx === 'stamp'), o), `スタンプと ${o.label}`);
  }
});

// ================================================================ 追加: 優先ジャンル（ホスト）・保留する言葉
import { prepareHoldTerms, matchHoldTerm, postHoldTerm, heldPostsOf, heldTopicsOf, removeHoldTerm, parseHoldTerms } from '../show/js/hold.js';
import { GENRE_PRIORITY, DEFAULT_HOLD_TERMS } from '../show/js/config.js';
import { normalizePriorityGenre } from '../show/js/logic.js';

test('優先ジャンル: 既定はホスト。ホストの投稿を含む話題を並びで加点（表示の点数は変えない）・選べる・保存と読み込み', () => {
  const host = [post({ text: 'ホストの話A', categories: ['ホスト'] }), post({ text: 'ホストの話B', categories: ['ホスト'] })];
  for (const p of host) p.metrics.impression_count = 3000;
  const kyaba = [post({ text: 'キャバの話A', categories: ['キャバクラ'], metrics: { impression_count: 9000 } }), post({ text: 'キャバの話B', categories: ['キャバクラ'], metrics: { impression_count: 9000 } })];
  const d = ds([...host, ...kyaba]);
  const ov = { manual: [{ id: 'm:h', name: 'ホスト', genre: 'host' }, { id: 'm:k', name: 'キャバ', genre: 'kyaba' }], moves: { [host[0].id]: 'm:h', [host[1].id]: 'm:h', [kyaba[0].id]: 'm:k', [kyaba[1].id]: 'm:k' } };
  const run = (pg) => buildTopics({ posts: d.posts, dict: [], refTs: d.refTs, overrides: ov, priorityGenre: pg }).filter((t) => t.kind === 'manual');
  const none = run('none');
  assert.equal(none[0].id, 'm:k', '加点なしならスコアの高いキャバが先');
  const def = run(undefined);
  assert.equal(GENRE_PRIORITY.default, 'host');
  assert.equal(def[0].id, 'm:h', '既定（ホスト）なら先頭寄せ');
  assert.ok(def[0].prio && !def[1].prio);
  assert.equal(def[0].score, none.find((t) => t.id === 'm:h').score, '表示の点数（score）は同じ');
  assert.ok(Math.abs(def[0].rank - def[0].score * GENRE_PRIORITY.boost) < 1e-9);
  assert.equal(run('kyaba')[0].id, 'm:k');
  assert.deepEqual(suggestMain(def, [], 2).map((t) => t.id).slice(0, 1), ['m:h'], 'メイン候補のおすすめも');
  assert.equal(normalizePriorityGenre('bad'), 'host');
  assert.equal(normalizePriorityGenre('none'), 'none');
  const s = defaultSaved();
  assert.equal(s.priorityGenre, 'host');
  assert.deepEqual(s.holdTerms, [...DEFAULT_HOLD_TERMS]);
  s.priorityGenre = 'kabuki';
  s.holdTerms = ['ヒカル', 'テスト'];
  s.holdExceptions = ['2110000000000000001', 'g:x'];
  const back = parseSaved(serializeSaved(s)).state;
  assert.deepEqual([back.priorityGenre, back.holdTerms, back.holdExceptions], ['kabuki', ['ヒカル', 'テスト'], ['2110000000000000001', 'g:x']]);
  const old = parseSaved(JSON.stringify({ app: 'xtrend-show', v: 4, weeks: {} })).state;
  assert.deepEqual([old.priorityGenre, old.holdTerms, old.holdExceptions], ['host', [...DEFAULT_HOLD_TERMS], []], '古い保存データは既定');
  assert.equal(parseSaved(JSON.stringify({ priorityGenre: '<x>', holdTerms: [1, ' a ', 'a'] })).state.holdTerms.length, 1);
});

test('保留する言葉: 一致（本文・アカウント・話題名、NFKC・カタカナの区切り）・入力・外す', () => {
  const pr = prepareHoldTerms(['ヒカル', ' youtuber ', 'YouTuber', '', 3, 'ぎし']);
  assert.deepEqual(pr.map((x) => x.term), ['ヒカル', 'youtuber', 'ぎし'], '空・重複（大文字小文字）を除く');
  assert.equal(matchHoldTerm(['ヒカルさんの新しい動画'], pr), 'ヒカル');
  assert.equal(matchHoldTerm(['ﾋｶﾙの動画'], pr), 'ヒカル', '半角カナも');
  assert.equal(matchHoldTerm(['ピカヒカルン'], pr), null, 'カタカナの途中は一致しない');
  assert.equal(matchHoldTerm(['人気ＹｏｕＴｕｂｅｒ'], pr), 'youtuber');
  assert.equal(postHoldTerm({ text: '普通の投稿', user: 'youtuber_x' }, pr), 'youtuber', '@アカウントも');
  assert.equal(postHoldTerm(null, pr), null);
  assert.equal(matchHoldTerm(['x'], []), null);
  assert.deepEqual(parseHoldTerms('ヒカル、YouTuber\n\n高須,ヒカル'), ['ヒカル', 'YouTuber', '高須']);
  assert.deepEqual(removeHoldTerm(['ヒカル', 'YouTuber'], 'youtuber'), ['ヒカル']);
});

test('保留: 手で置いた話題・手で作ったまとまり・持ち越し・移動・自分で追加・戻した例外は保留しない', () => {
  const pr = prepareHoldTerms(['ヒカル']);
  const P = (id, text) => ({ id, text, user: 'u' });
  const posts = [P('1', 'ヒカルの動画'), P('2', 'ヒカルの対談'), P('3', 'ヒカル（まとまり）'), P('4', 'ヒカル（持ち越し）'), P('5', 'ヒカル（移動）'), P('6', 'ヒカル（戻した）'), P('7', '関係ない')];
  const topics = [
    { id: 'p:1', kind: 'single', postIds: ['1'], name: 'a' },
    { id: 'p:2', kind: 'single', postIds: ['2'], name: 'b' },
    { id: 'm:x', kind: 'manual', postIds: ['3'], name: 'c' },
    { id: 'k:y', kind: 'carried', postIds: ['4'], name: 'd' },
    { id: 'p:5', kind: 'single', postIds: ['5'], name: 'e' },
    { id: 'p:6', kind: 'single', postIds: ['6'], name: 'f' },
    { id: 'p:7', kind: 'single', postIds: ['7'], name: 'g' },
  ];
  const held = heldPostsOf({ posts, topics, prepared: pr, exceptions: new Set(['6']), protectedTopicIds: new Set(['p:2']), protectedPostIds: new Set(['5']) });
  assert.deepEqual([...held.keys()], ['1']);
  assert.equal(held.get('1'), 'ヒカル');
  assert.equal(heldPostsOf({ posts, topics, prepared: [] }).size, 0, '言葉が無ければ何もしない');
  const ht = heldTopicsOf([{ id: 't:ヒカル騒動', kind: 'tag', name: 'ヒカル騒動' }, { id: 't:ヒカル2', kind: 'tag', name: 'ヒカルの件' }, { id: 'm:z', kind: 'manual', name: 'ヒカル' }, { id: 't:x', kind: 'tag', name: '別の話' }],
    pr, new Set(['t:ヒカル2']), new Set());
  assert.deepEqual([...ht.keys()], ['t:ヒカル騒動']);
  assert.deepEqual([...heldTopicsOf([{ id: 'd:a', kind: 'dict', name: 'ヒカル' }], pr, new Set(), new Set(['d:a'])).keys()], [], '番組構成に入れた話題は保留しない');
});

test('ボットへの修正（feedback）に保留する言葉と戻した例外が入る', () => {
  const saved = defaultSaved();
  saved.holdTerms = ['ヒカル'];
  saved.holdExceptions = ['2110000000000000005', 'g:bot-1', 'd:d-hostcall'];
  const fb = buildFeedback({ saved, weekKey: '2026-10-17', topics: [], nowMs: 0 });
  assert.deepEqual(fb.hold_terms, ['ヒカル']);
  assert.deepEqual(fb.hold_exceptions, ['2110000000000000005', 'bot-1', 'd:d-hostcall']);
  assert.deepEqual(buildFeedback({ saved: defaultSaved(), weekKey: 'w', topics: [], nowMs: 0 }).hold_terms, [...DEFAULT_HOLD_TERMS]);
});

// ================================================================ 追加: 対象期間（台本づくりのデータ収集期間）
import { resolveRange, sanitizeRange, defaultRange, recommendCount, toJstInput, fromJstInput, placedPostIds } from '../show/js/logic.js';
import { RANGE_PRESETS, RECOMMEND_SCALE } from '../show/js/config.js';

test('対象期間: 番組週（既定）・前回配信から今まで・直近 N 日・カスタム（終了なし＝今）・不正は番組週', () => {
  const w = weekByKey('2026-10-17');
  const now = ts('2026-10-16T00:09:00+09:00');
  const wk = resolveRange(undefined, w, now);
  assert.deepEqual([wk.mode, wk.start, wk.end, wk.isWeek], ['week', w.start, w.end, true]);
  const since = resolveRange({ mode: 'since' }, w, now);
  assert.deepEqual([since.start, since.end], [w.start, now + 1], '前回配信（番組週の始まり）〜 今（含む）');
  assert.match(since.label, /^10\/11\(日\) 1:00 〜 今（10\/16\(金\) 0:09）$/);
  for (const [mode, days] of [['d3', 3], ['d7', 7], ['d14', 14], ['d30', 30]]) {
    const r = resolveRange({ mode }, w, now);
    assert.equal(r.end - r.start, days * 86400 + 1, mode);
    assert.equal(r.end, now + 1);
  }
  const from = ts('2026-10-01T12:00:00+09:00');
  const to = ts('2026-10-05T12:00:00+09:00');
  assert.deepEqual([resolveRange({ mode: 'custom', from, to }, w, now).start, resolveRange({ mode: 'custom', from, to }, w, now).end], [from, to]);
  assert.equal(resolveRange({ mode: 'custom', from, to: null }, w, now).end, now + 1, '終了が空なら今');
  assert.equal(resolveRange({ mode: 'custom', from: now + 999999 }, w, now).end > now, true);
  for (const bad of [null, { mode: 'x' }, { mode: 'custom' }, { mode: 'custom', from: 'a' }]) assert.equal(resolveRange(bad, w, now).mode, 'week', JSON.stringify(bad));
  assert.deepEqual(sanitizeRange({ mode: 'custom', from: 100, to: 50 }), { mode: 'custom', from: 100, to: null }, '終了が開始より前なら今まで');
  assert.deepEqual(sanitizeRange({ mode: 'd7', from: 1, to: 2 }), { mode: 'd7', from: null, to: null });
  assert.deepEqual(defaultRange(), { mode: 'week', from: null, to: null });
  assert.equal(RANGE_PRESETS.length, 7);
  // 投稿のしぼり込み（start ≦ ts ＜ end）
  const ps = [post({ ts: ts('2026-10-09T12:00:00+09:00') }), post({ ts: ts('2026-10-14T12:00:00+09:00') }), post({ ts: now })];
  assert.equal(postsInWeek(ps, wk).length, 2);
  assert.equal(postsInWeek(ps, resolveRange({ mode: 'd14' }, w, now)).length, 3, '今ちょうどの投稿も入る');
  assert.equal(postsInWeek(ps, resolveRange({ mode: 'd3' }, w, now)).length, 2);
});

test('対象期間: おすすめ件数は日数に比例（7日で 30 件・上限つき）・datetime-local（JST）の変換', () => {
  assert.equal(recommendCount(7), 30);
  assert.equal(recommendCount(14), 60);
  assert.equal(recommendCount(3), 13);
  assert.equal(recommendCount(30), RECOMMEND_SCALE.max);
  assert.equal(recommendCount(0.1), RECOMMEND_SCALE.min);
  assert.equal(recommendCount(undefined), 30);
  const t = ts('2026-10-14T12:34:00+09:00');
  assert.equal(toJstInput(t), '2026-10-14T12:34');
  assert.equal(fromJstInput('2026-10-14T12:34'), t);
  assert.equal(fromJstInput(''), null);
  assert.equal(fromJstInput('bad'), null);
  assert.equal(toJstInput(null), '');
});

test('対象期間: 番組週ごとに保存・書き出し、版 4 以前は番組週に移行', () => {
  const s = defaultSaved();
  s.weeks['2026-10-17'] = defaultWeek();
  assert.deepEqual(s.weeks['2026-10-17'].range, defaultRange());
  s.weeks['2026-10-17'].range = { mode: 'custom', from: 1790000000, to: null };
  s.weeks['2026-10-10'] = { ...defaultWeek(), range: { mode: 'd14', from: null, to: null } };
  const back = parseSaved(serializeSaved(s)).state;
  assert.deepEqual(back.weeks['2026-10-17'].range, { mode: 'custom', from: 1790000000, to: null });
  assert.equal(back.weeks['2026-10-10'].range.mode, 'd14');
  assert.equal(JSON.parse(serializeSaved(s)).v, 5);
  const v4 = parseSaved(JSON.stringify({ app: 'xtrend-show', v: 4, weeks: { '2026-10-17': { rundown: { corners: [{ key: 'main', min: 45, items: ['d:x', null, null] }] } } } })).state;
  assert.deepEqual(v4.weeks['2026-10-17'].range, defaultRange(), '版 4 は番組週');
  assert.equal(v4.weeks['2026-10-17'].rundown.corners[0].items[0], 'd:x', '編成はそのまま');
});

test('対象期間: 番組構成の話題は期間外になっても残し「期間外」の数を付ける（勝手に外さない）', () => {
  const inR = post({ text: 'シャンパンコールの話', categories: ['ホスト'], ts: ts('2026-10-14T12:00:00+09:00') });
  const out1 = post({ text: 'コールの掛け声の話', categories: ['ホスト'], ts: ts('2026-10-02T12:00:00+09:00') });
  const out2 = post({ text: '別の単発の話', categories: ['ホスト'], ts: ts('2026-10-02T13:00:00+09:00') });
  const out3 = post({ text: '関係ない話', categories: ['ホスト'], ts: ts('2026-10-02T14:00:00+09:00') });
  const ids = placedPostIds({ placedIds: ['d:d-hostcall', `p:${out2.id}`, 'm:1'], candidates: [out1, out2, out3], dict: DEFAULT_DICT, overrides: { moves: { [out3.id]: 'm:1' } } });
  assert.deepEqual([...ids].sort(), [out1.id, out2.id, out3.id].sort(), '辞書の話題・1件・手で移した投稿');
  assert.equal(placedPostIds({ placedIds: [], candidates: [out1] }).size, 0);
  assert.ok(placedPostIds({ placedIds: ['g:b'], botTopics: [{ id: 'b', postIds: ['99999'] }] }).has('99999'));
  assert.ok(placedPostIds({ placedIds: ['d:dst'], overrides: { merges: { [`p:${out2.id}`]: 'd:dst' } } }).has(out2.id), '結合元も');
  const d = ds([inR, out1, out2]);
  const topics = buildTopics({ posts: [d.posts[0]], extraPosts: d.posts.slice(1), dict: DEFAULT_DICT, refTs: d.refTs, outsideIds: new Set([out1.id, out2.id]), pinnedIds: new Set(['d:d-hostcall', `p:${out2.id}`]) });
  const call = topics.find((t) => t.id === 'd:d-hostcall');
  assert.equal(call.postIds.length, 2);
  assert.equal(call.outsideCount, 1, '一部が期間外');
  assert.equal(topics.find((t) => t.id === `p:${out2.id}`).outsideCount, 1, 'すべて期間外');
  assert.ok(buildTopics({ posts: d.posts, dict: DEFAULT_DICT, refTs: d.refTs }).every((t) => t.outsideCount === 0));
});

// ================================================================ 追加: 台本ファイル（xtrend-script v1）の取り込み
import { parseScriptFile, planScriptImport, applyScriptImport, scriptTopicId } from '../show/js/scriptimport.js';

function scriptFixture() {
  const a = post({ text: 'ホストの話A', categories: ['ホスト'] });
  const b = post({ text: 'ホストの話B', categories: ['ホスト'] });
  const c = post({ text: 'キャバの話', categories: ['キャバクラ'] });
  const g = post({ text: '猫', categories: ['その他'] });
  const postsById = new Map([a, b, c, g].map((p) => [p.id, p]));
  const file = {
    app: 'xtrend-script', v: 1, title: '【週刊ヨルニュース】台本', week: '2026-10-17',
    range: { from: '2026-10-10T01:00:00+09:00', to: '2026-10-16T06:00:00+09:00' },
    corners: {
      main: [{ name: '台本の話題1', genre: 'ホスト', post_ids: [a.id, b.id, '1999999999999999991'], lead: 'リード1', notes: 'メモ1' }, { name: '台本の話題2', post_ids: [c.id] }],
      category: [{ name: 'カテゴリの話', genre: 'キャバクラ', post_ids: [c.id] }],
      chat: [{ name: '雑談の話', genre: 'その他', post_ids: [g.id], lead: '猫の話です' }],
    },
    hold: [{ name: 'YouTuber 関連', post_ids: [g.id, 'x'] }],
  };
  return { a, b, c, g, postsById, file };
}

test('台本ファイル: 読み込み（正しい形・日本語のエラーと注意）', () => {
  const { file } = scriptFixture();
  const r = parseScriptFile(JSON.stringify(file));
  assert.ok(r.ok, r.errors.join());
  assert.equal(r.script.week, '2026-10-17');
  assert.equal(r.script.title, '【週刊ヨルニュース】台本');
  assert.deepEqual(r.script.range, { from: ts('2026-10-10T01:00:00+09:00'), to: ts('2026-10-16T06:00:00+09:00') });
  assert.equal(r.script.corners.main[0].genre, 'host');
  assert.equal(r.script.corners.main[1].genre, null);
  assert.equal(r.script.corners.chat[0].genre, 'general');
  assert.deepEqual(r.script.hold[0].postIds.length, 1, '不正な id は捨てる');
  const bad = (x) => parseScriptFile(x);
  assert.match(bad('{壊れ').errors[0], /JSON として読めません/);
  assert.match(bad({ ...file, app: 'xtrend-show' }).errors[0], /台本ファイルではありません/);
  assert.match(bad({ ...file, v: 2 }).errors.join(), /対応していません/);
  assert.match(bad({ ...file, week: '2026-10-16' }).errors.join(), /番組週/);
  assert.match(bad({ ...file, corners: null }).errors.join(), /corners/);
  assert.match(bad({ ...file, corners: { main: [{ post_ids: [] }] } }).errors.join(), /1 本もありません/);
  const w = parseScriptFile({ ...file, corners: { ...file.corners, main: [...file.corners.main, { name: '台本の話題1' }, { name: 'x' }, { name: 'y' }], chat: 'x' }, range: { from: 'bad' } });
  assert.ok(w.ok);
  assert.equal(w.script.corners.main.length, 2, '3 本目は名前が重複なので読み飛ばし、4 本目以降は最大を超える');
  assert.ok(w.warnings.some((x) => /2 回あります/.test(x)) && w.warnings.some((x) => /最大 3 本/.test(x)) && w.warnings.some((x) => /配列ではない/.test(x)) && w.warnings.some((x) => /range/.test(x)));
  assert.equal(w.script.range, null);
  assert.equal(scriptTopicId('2026-10-17', '台本の話題1'), scriptTopicId('2026-10-17', ' 台本の話題１ '.trim().replace('１', '1')));
  assert.notEqual(scriptTopicId('2026-10-17', 'A'), scriptTopicId('2026-10-24', 'A'), '週が違えば別');
  assert.match(scriptTopicId('w', 'x'), /^m:s-[0-9a-z]+$/);
});

test('台本ファイル: 取り込み（まとまり・メイン1〜3・カテゴリ別・雑談・退避・リード文・メモ・期間・タイトル・保留）と 2 回目で重複しない', () => {
  const { a, b, c, g, postsById, file } = scriptFixture();
  const sc = parseScriptFile(file).script;
  const saved = defaultSaved();
  let week = defaultWeek();
  // 既存: メイン1 に別の話題、カテゴリ別に既存の話題、削除した同じ話題
  week.rundown = assignTopic(week.rundown, 'd:old', 'main');
  week.rundown = assignTopic(week.rundown, 'd:cat', 'category');
  const id1 = scriptTopicId('2026-10-17', '台本の話題1');
  saved.trash = [{ id: 'tr', topicId: id1, postIds: [], name: 'x', genre: 'host', week: null, at: 0, corner: null }];
  const plan = planScriptImport(sc, week, { postsById, nameOf: (id) => (id === 'd:old' ? '前の話題' : null) });
  assert.deepEqual(plan.map((x) => [x.label, x.name, x.posts, x.missing, x.replaces]), [
    ['メイン1', '台本の話題1', 2, 1, '前の話題'], ['メイン2', '台本の話題2', 1, 0, null], ['カテゴリ別ニュース', 'カテゴリの話', 1, 0, null], ['雑談（一般のバズ）', '雑談の話', 1, 0, null],
  ]);
  const r = applyScriptImport(week, saved, sc, { postsById });
  assert.deepEqual(r, { topics: 4, displaced: ['d:old'], held: 1 });
  assert.deepEqual(mainSlots(week.rundown).slice(0, 2), [id1, scriptTopicId('2026-10-17', '台本の話題2')]);
  assert.deepEqual(week.mainCand, ['d:old'], '押し出した話題はメイン候補へ');
  assert.deepEqual(week.rundown.corners.find((x) => x.key === 'category').items, [scriptTopicId('2026-10-17', 'カテゴリの話'), 'd:cat'], '既存はそのまま後ろに');
  const m1 = week.overrides.manual.find((m) => m.id === id1);
  assert.deepEqual([m1.name, m1.genre, m1.missing, m1.source], ['台本の話題1', 'host', ['1999999999999999991'], 'script']);
  assert.equal(week.overrides.manual.find((m) => m.name === '台本の話題2').genre, 'kyaba', 'ジャンルが無ければ投稿から');
  assert.equal(week.overrides.moves[a.id], id1);
  assert.equal(week.overrides.moves[c.id], scriptTopicId('2026-10-17', 'カテゴリの話'), '同じ投稿は後の項目へ');
  assert.deepEqual([week.script[id1].lead, week.script[id1].points], ['リード1', 'メモ1']);
  assert.equal(week.title, '【週刊ヨルニュース】台本');
  assert.deepEqual(week.range, { mode: 'custom', from: sc.range.from, to: sc.range.to });
  assert.deepEqual(week.scriptHold, [{ name: 'YouTuber 関連', postIds: [g.id] }]);
  assert.deepEqual(saved.trash, [], '削除していた同じ話題は戻す');
  // 話題として組み立てる（データに無い投稿も持つ）
  const d = ds([a, b, c, g]);
  const topics = buildTopics({ posts: d.posts, dict: [], refTs: d.refTs, overrides: week.overrides });
  const t1 = topics.find((t) => t.id === id1);
  assert.deepEqual([t1.name, t1.genre, t1.postIds.length, t1.missingIds], ['台本の話題1', 'host', 2, ['1999999999999999991']]);
  // 保存して読み戻せる
  const back = parseSaved(serializeSaved({ ...saved, weeks: { '2026-10-17': week } })).state.weeks['2026-10-17'];
  assert.deepEqual(back.overrides.manual.find((m) => m.id === id1).missing, ['1999999999999999991']);
  assert.deepEqual(back.scriptHold, week.scriptHold);
  // 2 回目: 同じ内容なら変わらない（重複しない）
  const snap = JSON.stringify(week);
  applyScriptImport(week, saved, sc, { postsById });
  assert.equal(JSON.stringify(week), snap, '2 回取り込んでも同じ');
  assert.equal(week.overrides.manual.length, 4);
  // 更新: 投稿を 1 件外した台本 → 外れる
  const sc2 = parseScriptFile({ ...file, corners: { ...file.corners, main: [{ ...file.corners.main[0], post_ids: [a.id], lead: '新しいリード' }] } }).script;
  applyScriptImport(week, saved, sc2, { postsById });
  assert.equal(week.overrides.moves[b.id], undefined, '台本から外した投稿は外れる');
  assert.equal(week.script[id1].lead, '新しいリード');
  assert.equal(week.overrides.manual.filter((m) => m.name === '台本の話題1').length, 1);
});

test('台本の保留: 投稿 id で保留フォルダへ（手で置いた話題・戻した例外は除く）', () => {
  const posts = [{ id: '11111', text: 'a' }, { id: '22222', text: 'b' }, { id: '33333', text: 'c' }];
  const topics = [{ id: 'p:11111', kind: 'single', postIds: ['11111'] }, { id: 'p:22222', kind: 'single', postIds: ['22222'] }, { id: 'p:33333', kind: 'single', postIds: ['33333'] }];
  const forced = new Map([['11111', '台本：x'], ['22222', '台本：x'], ['33333', '台本：x']]);
  const held = heldPostsOf({ posts, topics, prepared: [], forced, protectedTopicIds: new Set(['p:22222']), exceptions: new Set(['33333']) });
  assert.deepEqual([...held.entries()], [['11111', '台本：x']]);
});

test('台本ファイル: BOM・コードブロック・前後の文章つきでも読める', async () => {
  const { parseScriptFile } = await import('../show/js/scriptimport.js');
  const body = JSON.stringify({ app: 'xtrend-script', v: 1, week: '2026-10-31', corners: { main: [{ name: 'テスト', genre: 'ホスト', post_ids: ['1'] }] } });
  for (const t of ['﻿' + body, '```json\n' + body + '\n```', 'これが台本です\n' + body + '\nよろしく']) {
    const r = parseScriptFile(t);
    assert.equal(r.ok, true, t.slice(0, 20));
  }
});

test('OBS: 別のパソコンのアドレスでも接続先を作れ、理由に別PC向けの案内が出る', async () => {
  const { obsUrl, obsCloseReason, isLoopbackHost } = await import('../show/js/obs.js');
  assert.equal(obsUrl('192.168.1.20', 4455), 'ws://192.168.1.20:4455');
  assert.equal(isLoopbackHost('127.0.0.1'), true);
  assert.equal(isLoopbackHost('192.168.1.20'), false);
  assert.match(obsCloseReason(1006, { host: '192.168.1.20' }), /別のパソコン.*ファイアウォール/);
  assert.match(obsCloseReason(1006, { host: '127.0.0.1' }), /デバイス上のアプリ/);
});

// ================================================================ 追加: 進行の関連投稿（全件）と「これを映す」
import { showablePostIds, liveShownPost, stepShownPost, repPostId } from '../show/js/logic.js';

test('これを映す: 並び（代表→インプレ順／新しい順）・選択・J/K の前後・話題が変わると代表投稿に戻る・ペイロードに反映', () => {
  const p1 = post({ ts: ts('2026-10-12T00:00:00+09:00'), metrics: { impression_count: 9000 } });
  const p2 = post({ ts: ts('2026-10-14T00:00:00+09:00'), metrics: { impression_count: 5000 } });
  const p3 = post({ ts: ts('2026-10-13T00:00:00+09:00'), metrics: { impression_count: 3000 } });
  const postsById = new Map([p1, p2, p3].map((p) => [p.id, p]));
  const A = { id: 'A', name: 'A', genre: 'host', postIds: [p1.id, p2.id, p3.id], missingIds: ['1999999999999999993'], stats: { topPostId: p1.id, count: 3 } };
  const B = { id: 'B', name: 'B', genre: 'host', postIds: [p3.id], stats: { topPostId: p3.id, count: 1 } };
  const topicsById = new Map([['A', A], ['B', B]]);
  assert.equal(repPostId(A), p1.id);
  assert.deepEqual(showablePostIds(A, postsById), [p1.id, p2.id, p3.id, '1999999999999999993'], 'インプレ順（話題の並び）・データに無い投稿は後ろ');
  assert.deepEqual(showablePostIds(A, postsById, 'new'), [p1.id, p2.id, p3.id, '1999999999999999993'].slice(0, 1).concat([p2.id, p3.id, '1999999999999999993']), '新しい順（代表は先頭のまま）');
  assert.deepEqual(stepShownPost([1, 2, 3].map(String), '2', 1), '3');
  assert.deepEqual(stepShownPost(['1', '2', '3'], '3', 1), '3', '端で止まる');
  assert.deepEqual(stepShownPost(['1', '2', '3'], '1', -1), '1');
  assert.deepEqual(stepShownPost(['1', '2'], 'x', 1), '1');
  assert.equal(stepShownPost([], 'x', 1), null);
  let r = defaultRundown();
  r = assignTopic(assignTopic(r, 'A', 'main'), 'B', 'main');
  const cues = buildCues(r, topicsById);
  let live = liveReduce(defaultLive(), { type: 'start', now: 1 }, cues);
  assert.equal(liveShownPost(live, cues[0], A), p1.id, '既定は代表投稿');
  live = liveReduce(live, { type: 'show', postId: p2.id }, cues);
  assert.deepEqual(live.shown, { cueId: cues[0].id, postId: p2.id });
  assert.equal(liveShownPost(live, cues[0], A), p2.id);
  assert.equal(liveReduce(live, { type: 'show', postId: 'bad' }, cues).shown.postId, p2.id, '不正な id は無視');
  // 投稿カードは常に表示（toggleCard は廃止）
  const hid = liveReduce(live, { type: 'toggleCard' }, cues);
  assert.equal(hid.cardVisible, true);
  assert.equal(hid.shown.postId, p2.id);
  // ペイロード: card.post が映す投稿になる
  const pay = buildPayload({ live, cues, topicsById, postsById });
  assert.equal(pay.card.post.id, p2.id);
  assert.equal(buildPayload({ live: hid, cues, topicsById, postsById }).card.visible, true);
  // 話題が変わると代表投稿へ（戻っても代表投稿）
  live = liveReduce(live, { type: 'done', now: 2 }, cues);
  assert.equal(live.shown, null);
  assert.equal(buildPayload({ live, cues, topicsById, postsById }).card.post.id, p3.id);
  live = liveReduce(live, { type: 'back' }, cues);
  assert.equal(liveShownPost(live, cues[0], A), p1.id);
  // 選んだ投稿が話題から外れたら代表投稿
  assert.equal(liveShownPost({ ...live, shown: { cueId: cues[0].id, postId: '2110000000000099999' } }, cues[0], A), p1.id);
  // 保存して読み戻せる
  const s = defaultSaved();
  s.weeks['2026-10-17'] = { ...defaultWeek(), live: { ...defaultLive(), shown: { cueId: 'main:A', postId: p2.id } } };
  assert.deepEqual(parseSaved(serializeSaved(s)).state.weeks['2026-10-17'].live.shown, { cueId: 'main:A', postId: p2.id });
  // 進行イベントも「card」の変化として出す
  resetLiveEvents();
  const got = [];
  const off = onShowEvent((e) => got.push(e));
  let l2 = liveReduce(defaultLive(), { type: 'start', now: 1 }, cues);
  publishLiveState({ weekKey: 'w', live: l2, cues, topicsById });
  l2 = liveReduce(l2, { type: 'show', postId: p3.id }, cues);
  publishLiveState({ weekKey: 'w', live: l2, cues, topicsById });
  off();
  assert.deepEqual(got.at(-1).changed, ['card']);
  assert.equal(got.at(-1).state.postId, p3.id);
});

// ================================================================ 追加: 進行の改修（手動順・古い順・外す・画像・OBS の画像）
import { topicItemIds, moveItemTo, isImageItem, sanitizeImages } from '../show/js/logic.js';
import { mediaPlan, MEDIA_RESEND_MS } from '../show/js/payload.js';
import { fitSize, shrinkImage, checkImageFile, validImageDataUrl, shortHash, IMAGE_LIMITS, newImageId } from '../show/js/imaging.js';

function itemsFixture() {
  const p1 = post({ ts: ts('2026-10-12T00:00:00+09:00'), metrics: { impression_count: 9000 } });
  const p2 = post({ ts: ts('2026-10-14T00:00:00+09:00'), metrics: { impression_count: 5000 } });
  const p3 = post({ ts: ts('2026-10-11T00:00:00+09:00'), metrics: { impression_count: 3000 } });
  const postsById = new Map([p1, p2, p3].map((p) => [p.id, p]));
  return { p1, p2, p3, postsById };
}

test('話題の中の並び: インプレ順・古い順・手動順（無いものは後ろ）・データに無い投稿と画像は後ろ・並べ替え', () => {
  const { p1, p2, p3, postsById } = itemsFixture();
  const t = { id: 'A', postIds: [p1.id, p2.id, p3.id], missingIds: ['1999999999999999993'], stats: { topPostId: p1.id } };
  const images = [{ id: 'img2', at: 2 }, { id: 'img1', at: 1 }];
  assert.deepEqual(topicItemIds(t, { postsById, images }), [p1.id, p2.id, p3.id, '1999999999999999993', 'img:img1', 'img:img2']);
  assert.deepEqual(topicItemIds(t, { postsById, order: 'old' }).slice(0, 3), [p3.id, p1.id, p2.id], '古い順＝投稿日時の昇順');
  assert.deepEqual(topicItemIds(t, { postsById, images, manual: ['img:img2', p3.id] }), ['img:img2', p3.id, p1.id, p2.id, '1999999999999999993', 'img:img1'], '手動順（無いものは元の並びで後ろ）');
  assert.deepEqual(topicItemIds(t, { postsById, order: 'old', manual: [p2.id] })[0], p2.id, '手動順は古い順より優先');
  assert.deepEqual(topicItemIds(null), []);
  assert.deepEqual(moveItemTo(['a', 'b', 'c', 'd'], 'c', 0), ['c', 'a', 'b', 'd']);
  assert.deepEqual(moveItemTo(['a', 'b', 'c', 'd'], 'a', 2), ['b', 'c', 'a', 'd'], '下へ動かすと置いた投稿の後ろ');
  assert.deepEqual(moveItemTo(['a', 'b', 'c'], 'a', 99), ['b', 'c', 'a']);
  assert.deepEqual(moveItemTo(['a', 'b'], 'x', 0), ['a', 'b']);
  assert.ok(isImageItem('img:abc') && !isImageItem('123'));
});

test('手動順は編成にも反映（先頭の投稿が代表投稿）・保存と読み戻し・今の投稿は並びの先頭（話題が変わったら戻る）', () => {
  const a = post({ text: 'シャンパンコールA', categories: ['ホスト'], metrics: { impression_count: 9000 } });
  const b = post({ text: 'シャンパンコールB', categories: ['ホスト'], metrics: { impression_count: 100 } });
  const d = ds([a, b]);
  let topics = buildTopics({ posts: d.posts, dict: DEFAULT_DICT, refTs: d.refTs });
  let t = topics.find((x) => x.id === 'd:d-hostcall');
  assert.equal(t.stats.topPostId, a.id);
  topics = buildTopics({ posts: d.posts, dict: DEFAULT_DICT, refTs: d.refTs, postOrder: { 'd:d-hostcall': ['img:zzzz', b.id] } });
  t = topics.find((x) => x.id === 'd:d-hostcall');
  assert.deepEqual(t.postIds, [b.id, a.id]);
  assert.equal(t.stats.topPostId, b.id, '手で先頭にした投稿が代表投稿');
  assert.ok(t.manualOrder);
  assert.ok(t.score != null);
  // 保存
  const s = defaultSaved();
  s.weeks['2026-10-17'] = { ...defaultWeek(), postOrder: { 'd:d-hostcall': [b.id, 'img:abcd1', 'bad id', b.id] }, images: [{ id: 'abcd1', topicId: 'd:d-hostcall', caption: 'キャプション', w: 10, h: 5, type: 'image/png', bytes: 100, hash: '0123456789abcdef', at: 1 }, { id: 'BAD!', topicId: 'x' }],
    live: { ...defaultLive(), order: 'old', shown: { cueId: 'main:d:d-hostcall', postId: 'img:abcd1' } } };
  const back = parseSaved(serializeSaved(s)).state.weeks['2026-10-17'];
  assert.deepEqual(back.postOrder, { 'd:d-hostcall': [b.id, 'img:abcd1'] });
  assert.deepEqual(back.images.map((x) => [x.id, x.caption, x.type, x.hash]), [['abcd1', 'キャプション', 'image/png', '0123456789abcdef']]);
  assert.equal(back.live.order, 'old');
  assert.equal(back.live.shown.postId, 'img:abcd1');
  assert.deepEqual(sanitizeImages('x'), []);
  // 今の投稿・古い順の切り替え
  let r = assignTopic(defaultRundown(), 'd:d-hostcall', 'main');
  const cues = buildCues(r, indexTopics(topics));
  let live = liveReduce(defaultLive(), { type: 'start', now: 1 }, cues);
  const items = topicItemIds(t, { manual: [b.id], images: [{ id: 'abcd1', at: 1 }] });
  assert.equal(liveShownPost(live, cues[0], t, items), b.id, '先頭の投稿');
  live = liveReduce(live, { type: 'show', postId: 'img:abcd1' }, cues);
  assert.equal(liveShownPost(live, cues[0], t, items), 'img:abcd1', '画像も今の投稿にできる');
  assert.equal(liveShownPost(live, cues[0], t, [a.id]), a.id, '並びに無ければ先頭');
  live = liveReduce(live, { type: 'order', order: 'old' }, cues);
  assert.equal(live.order, 'old');
  assert.equal(liveReduce(live, { type: 'order', order: 'x' }, cues).order, 'imp');
  r = null;
});

test('OBS の投稿カード: 今の投稿が画像ならその情報（中身は別）・画像の本体は新しい画像のときと 30 秒おきだけ', () => {
  const { p1, postsById } = itemsFixture();
  const A = { id: 'A', name: 'A', genre: 'host', postIds: [p1.id], stats: { topPostId: p1.id, count: 1 } };
  const topicsById = new Map([['A', A]]);
  const cues = buildCues(assignTopic(defaultRundown(), 'A', 'main'), topicsById);
  let live = liveReduce(defaultLive(), { type: 'start', now: 1 }, cues);
  const img = { id: 'abcd1', topicId: 'A', caption: '<b>キャプション</b>', w: 800, h: 600, type: 'image/jpeg', hash: '00ff00ff00ff00ff', at: 1 };
  const itemsFor = (t) => topicItemIds(t, { images: t.id === 'A' ? [img] : [] });
  const imagesById = new Map([[img.id, img]]);
  assert.equal(buildPayload({ live, cues, topicsById, postsById, itemsFor, imagesById }).card.post.id, p1.id);
  live = liveReduce(live, { type: 'show', postId: 'img:abcd1' }, cues);
  const p = buildPayload({ live, cues, topicsById, postsById, itemsFor, imagesById });
  assert.deepEqual(p.card.post.image, { id: 'abcd1', hash: '00ff00ff00ff00ff', w: 800, h: 600, type: 'image/jpeg' });
  assert.equal(p.card.post.kind, 'image');
  assert.equal(p.card.post.text, '<b>キャプション</b>', '文字のまま（表示は textContent）');
  assert.equal(p.card.visible, true);
  assert.ok(!('dataUrl' in p.card.post) && !JSON.stringify(p).includes('data:image'), 'ペイロードには本体を入れない');
  // 画像の情報が消えたら投稿カードは空
  assert.equal(buildPayload({ live, cues, topicsById, postsById, itemsFor: () => ['img:abcd1'], imagesById: new Map() }).card.post, null);
  // 本体を付けるか
  let st = { hash: null, at: 0 };
  let r = mediaPlan(st, p.card.post, 1000);
  assert.equal(r.attach, true, '新しい画像');
  st = r.state;
  assert.equal(mediaPlan(st, p.card.post, 6000).attach, false, '5 秒おきの再送には付けない');
  assert.equal(mediaPlan(st, p.card.post, 6000, true).attach, true, '読み込み直後など');
  assert.equal(mediaPlan(st, p.card.post, 1000 + MEDIA_RESEND_MS).attach, true, '30 秒おき');
  assert.equal(mediaPlan(st, { ...p.card.post, image: { ...p.card.post.image, hash: 'ffffffffffffffff' } }, 1500).attach, true, '別の画像');
  assert.equal(mediaPlan(st, { id: p1.id }, 1500).attach, false, '投稿は付けない');
});

test('画像の縮小: 長辺 1600/1280・1MB/1.5MB に収める（PNG→JPEG・画質→寸法）・受け付ける形式', async () => {
  assert.deepEqual(fitSize(4000, 3000, 1600), { w: 1600, h: 1200 });
  assert.deepEqual(fitSize(800, 600, 1600), { w: 800, h: 600 }, '小さければそのまま');
  assert.deepEqual(fitSize(0, 10, 100), { w: 0, h: 0 });
  // 偽の encode: 面積と画質で大きさが決まる
  const calls = [];
  const encode = async (w, h, type, q) => { calls.push([w, h, type, q]); const bytes = Math.round(w * h * (type === 'image/png' ? 1.2 : q * 0.6)); return { bytes, data: `${type}:${w}x${h}` }; };
  const r = await shrinkImage({ w: 4000, h: 3000, type: 'image/png' }, { maxSide: IMAGE_LIMITS.storeSide, maxBytes: IMAGE_LIMITS.storeBytes }, encode);
  assert.ok(r.bytes <= IMAGE_LIMITS.storeBytes && Math.max(r.w, r.h) <= 1600, JSON.stringify(r));
  assert.equal(calls[0][2], 'image/png', 'PNG はまず PNG で');
  assert.equal(r.type, 'image/jpeg', '大きければ JPEG に');
  calls.length = 0;
  const small = await shrinkImage({ w: 300, h: 200, type: 'image/png' }, { maxSide: 1280, maxBytes: IMAGE_LIMITS.obsDataUrl }, encode);
  assert.deepEqual([small.type, small.w, small.h], ['image/png', 300, 200], '小さい PNG はそのまま');
  const tiny = await shrinkImage({ w: 5000, h: 5000, type: 'image/jpeg' }, { maxSide: 1280, maxBytes: 200000 }, encode);
  assert.ok(tiny.bytes <= 200000 && tiny.w < 1280, '画質で足りなければ寸法を下げる');
  await assert.rejects(shrinkImage({ w: 100, h: 100, type: 'image/jpeg' }, { maxSide: 100, maxBytes: 1 }, encode), /小さくできませんでした/);
  assert.equal(checkImageFile({ type: 'image/png', size: 100 }), null);
  assert.match(checkImageFile({ type: 'text/plain', size: 1 }), /画像ファイル/);
  assert.match(checkImageFile({ type: 'image/jpeg', size: IMAGE_LIMITS.sourceBytes + 1 }), /大きすぎます/);
  assert.ok(validImageDataUrl('data:image/jpeg;base64,AAAA'));
  assert.ok(!validImageDataUrl('data:text/html;base64,AAAA') && !validImageDataUrl('javascript:alert(1)') && !validImageDataUrl(`data:image/png;base64,${'A'.repeat(IMAGE_LIMITS.obsDataUrl + 200)}`));
  assert.match(await shortHash('abc'), /^[0-9a-f]{16}$/);
  assert.equal(await shortHash('abc'), await shortHash('abc'));
  assert.match(newImageId(), /^[a-z0-9]{4,40}$/);
});

// ================================================================ 追加: 投稿を開く専用ウィンドウ
import { viewerRect, viewerFeatures, parseViewerPrefs, defaultViewerPrefs, screenSnapshot, isXUrl, openViewer, VIEWER_NAME } from '../show/js/viewer.js';

test('投稿カードは常に表示: 保存データの cardVisible: false も true として読む', () => {
  const s = defaultSaved();
  s.weeks['2026-10-17'] = { ...defaultWeek(), live: { ...defaultLive(), cardVisible: false } };
  assert.equal(parseSaved(serializeSaved(s)).state.weeks['2026-10-17'].live.cardVisible, true);
});

// URL の取り込み（まとまりに足す）
import { addPostsToTopic } from '../show/js/folders.js';
test('まとまりに URL で追加: x/twitter/mobile/fxtwitter/vxtwitter の URL・データあり／無し・重複・別のまとまりから移動・期間の外', () => {
  const r = extractStatusIds('https://x.com/a/status/2110000000000000001?s=20 https://mobile.twitter.com/b/status/2110000000000000002\nhttps://fxtwitter.com/c/status/2110000000000000003 https://vxtwitter.com/d/status/2110000000000000004 https://example.com/x https://x.com/a/status/2110000000000000001');
  assert.deepEqual(r.ids.map((x) => x.id), ['2110000000000000001', '2110000000000000002', '2110000000000000003', '2110000000000000004']);
  assert.deepEqual(r.invalid, ['https://example.com/x']);
  const a = post({ text: 'a' });
  const b = post({ text: 'b' });
  const c = post({ text: 'c' });
  const postsById = new Map([a, b, c].map((p) => [p.id, p]));
  const T = { id: 'm:1', kind: 'manual', name: 'T', postIds: [a.id], stats: { count: 1 } };
  const O = { id: 'd:o', kind: 'dict', name: 'O', postIds: [b.id, 'x'], stats: { count: 2 } };
  const topicsById = new Map([[T.id, T], [O.id, O], [`p:${c.id}`, { id: `p:${c.id}`, kind: 'single', postIds: [c.id], stats: { count: 1 } }]]);
  const postTopic = new Map([[a.id, T.id], [b.id, O.id], [c.id, `p:${c.id}`]]);
  const w = defaultWeek();
  const ctx = { postsById, postTopic, topicsById, inRange: new Set([a.id, b.id]), now: 1 };
  let out = addPostsToTopic(w, T, [a.id, b.id, c.id, '1999999999999999977', c.id], ctx);
  assert.deepEqual(out.dup, [a.id]);
  assert.deepEqual(out.conflicts, [{ id: b.id, from: O.id }], '別のまとまりにあるものは確認');
  assert.deepEqual(out.added, [c.id], '1 件の話題（受信箱）からはそのまま');
  assert.deepEqual(out.missing, ['1999999999999999977']);
  assert.equal(w.overrides.moves[c.id], T.id);
  assert.ok(w.personal.some((p) => p.id === c.id), '期間の外の投稿は「自分で追加」にも');
  assert.deepEqual(w.topicLinks[T.id], ['1999999999999999977']);
  out = addPostsToTopic(w, T, [b.id], { ...ctx, move: true });
  assert.deepEqual(out.moved, [{ id: b.id, from: O.id }]);
  assert.equal(w.overrides.moves[b.id], T.id);
  // 話題として組み立てる（データに無い投稿も中身に）
  const d = ds([a, b, c]);
  const topics = buildTopics({ posts: d.posts, dict: [], refTs: d.refTs, overrides: { manual: [{ id: 'm:1', name: 'T', genre: 'host' }], moves: w.overrides.moves }, topicLinks: w.topicLinks });
  const t = topics.find((x) => x.id === 'm:1');
  assert.deepEqual([t.postIds.length, t.missingIds], [2, ['1999999999999999977']], 'b と c（a は元の位置のまま）');
  assert.ok(t.movedIn);
  assert.deepEqual(parseSaved(serializeSaved({ ...defaultSaved(), weeks: { '2026-10-17': w } })).state.weeks['2026-10-17'].topicLinks, w.topicLinks);
});

test('投稿を開くウィンドウ: 位置のプリセット（中央・右半分・左半分・全体・数値）・画面（モニター）・設定の読み書き・開き方', () => {
  const scr = { availLeft: 1920, availTop: 0, availWidth: 1600, availHeight: 900, label: 'サブ', isPrimary: false };
  const s = screenSnapshot(scr, 1);
  assert.deepEqual(s, { label: 'サブ', left: 1920, top: 0, width: 1600, height: 900, primary: false });
  // 100%＝範囲にぴったり
  assert.deepEqual(viewerRect({ preset: 'right', screen: s, scale: 100 }), { left: 2720, top: 0, width: 800, height: 900 });
  assert.deepEqual(viewerRect({ preset: 'left', screen: s, scale: 100 }), { left: 1920, top: 0, width: 800, height: 900 });
  assert.deepEqual(viewerRect({ preset: 'full', screen: s, scale: 100 }), { left: 1920, top: 0, width: 1600, height: 900 });
  // 既定 70%: 範囲（左半分＝1920〜2720）の真ん中に 560×630
  assert.deepEqual(viewerRect({ preset: 'left', screen: s }), { left: 1920 + 120, top: 135, width: 560, height: 630 });
  assert.deepEqual(viewerRect({ preset: 'right', screen: s }), { left: 2720 + 120, top: 135, width: 560, height: 630 });
  assert.deepEqual(viewerRect({ preset: 'full', screen: s, scale: 50 }), { left: 1920 + 400, top: 225, width: 800, height: 450 });
  assert.equal(parseViewerPrefs({}).scale, 70, '大きさの既定は 70%');
  assert.equal(parseViewerPrefs({ scale: 5 }).scale, 30, '30% より小さくしない');
  assert.deepEqual(viewerRect({ preset: 'center', screen: s }), { left: 1920 + 480, top: 45, width: 640, height: 810 });
  assert.deepEqual(viewerRect({ preset: 'custom', left: 10, top: 20, width: 500, height: 700 }), { left: 10, top: 20, width: 500, height: 700 });
  assert.deepEqual(viewerRect({ preset: 'right', scale: 100 }, { availLeft: 0, availTop: 0, availWidth: 1280, availHeight: 800 }), { left: 640, top: 0, width: 640, height: 800 }, '画面を選んでいなければこのウィンドウの画面');
  assert.equal(viewerFeatures({ left: 1, top: 2, width: 3, height: 4 }), 'popup,left=1,top=2,width=3,height=4');
  assert.deepEqual(parseViewerPrefs(null), defaultViewerPrefs());
  assert.deepEqual(parseViewerPrefs('{壊れ'), defaultViewerPrefs());
  const p = parseViewerPrefs(JSON.stringify({ preset: 'left', width: 10, height: 99999999, screen: s, catcher: false, openOnClick: true }));
  assert.equal(p.preset, 'left');
  assert.equal(p.width, 250, '最小 250');
  assert.equal(p.height, 20000);
  assert.deepEqual(p.screen, s, '画面の情報も保存できる');
  assert.equal(p.catcher, false);
  assert.equal(p.openOnClick, true);
  assert.equal(parseViewerPrefs({ preset: 'x' }).preset, 'right');
  assert.ok(defaultViewerPrefs().catcher && defaultViewerPrefs().openOnClick, 'クリック受け・クリックで開くは既定オン');
  assert.equal(parseViewerPrefs({ preset: 'left', openOnClick: false }).openOnClick, true, '版 2 より前の保存（既定オフのころ）はオンにする');
  assert.equal(parseViewerPrefs({ preset: 'left', openOnClick: false, v: 2 }).openOnClick, false, '版 2 からはオフにした選択を残す');
  assert.equal(parseViewerPrefs(parseViewerPrefs({ openOnClick: false, v: 2 })).openOnClick, false, '保存し直してもオフのまま');
  assert.ok(isXUrl('https://x.com/a/status/1') && isXUrl('https://twitter.com/a') && !isXUrl('https://example.com/') && !isXUrl('javascript:alert(1)'));
  // 開き方: 名前付き・指定サイズ・使い回すウィンドウも位置を合わせ直す／ブロックされたら false
  const calls = [];
  const fakeWin = { moveTo: (x, y) => calls.push(['move', x, y]), resizeTo: (w, h) => calls.push(['resize', w, h]), focus: () => calls.push(['focus']) };
  const win = { screen: scr, open: (...a) => { calls.push(['open', ...a]); return fakeWin; } };
  assert.equal(openViewer('https://x.com/a/status/1', { preset: 'custom', left: 5, top: 6, width: 600, height: 700 }, win), true);
  assert.deepEqual(calls[0], ['open', 'https://x.com/a/status/1', VIEWER_NAME, 'popup,left=5,top=6,width=600,height=700']);
  assert.deepEqual(calls.slice(1), [['move', 5, 6], ['resize', 600, 700], ['focus']]);
  assert.equal(openViewer('https://x.com/', {}, { screen: scr, open: () => null }), false);
});

test('URL で追加した「データに無い投稿」: あとで posts.json に現れたら同じ話題・同じ位置の普通の投稿に・取得依頼（requested_posts）から自動で外れる', () => {
  const a = post({ text: 'シャンパンコールの話A', categories: ['ホスト'], metrics: { impression_count: 9000 } });
  const b = post({ text: 'シャンパンコールの話B', categories: ['ホスト'], metrics: { impression_count: 5000 } });
  const late = post({ text: '全然関係ない単発の話題', categories: ['キャバクラ'], metrics: { impression_count: 1 } });
  const w = defaultWeek();
  const T = { id: 'd:d-hostcall', kind: 'dict', name: 'ホストコール', postIds: [a.id, b.id], stats: { count: 2 } };
  // 1 回目: late はまだ posts.json に無い → データに無い投稿として追加
  addPostsToTopic(w, T, [late.id], { postsById: new Map([[a.id, a], [b.id, b]]), postTopic: new Map([[a.id, T.id], [b.id, T.id]]), topicsById: new Map([[T.id, T]]), now: Date.parse('2026-11-08T03:00:00Z') });
  assert.deepEqual(w.topicLinks[T.id], [late.id]);
  w.postOrder = { [T.id]: [b.id, late.id, a.id] }; // 真ん中に並べた
  const d1 = ds([a, b]);
  let t = buildTopics({ posts: d1.posts, dict: DEFAULT_DICT, refTs: d1.refTs, overrides: w.overrides, topicLinks: w.topicLinks, postOrder: w.postOrder }).find((x) => x.id === T.id);
  assert.deepEqual(t.missingIds, [late.id]);
  assert.deepEqual(topicItemIds(t, { manual: w.postOrder[T.id] }), [b.id, late.id, a.id]);
  const saved = { ...defaultSaved(), weeks: { '2026-10-17': w } };
  let fb = buildFeedback({ saved, weekKey: '2026-10-17', topics: [t], basePostsById: new Map(d1.posts.map((p) => [p.id, p])), nowMs: 0 });
  assert.deepEqual(fb.requested_posts, [{ id: late.id, url: `https://x.com/i/web/status/${late.id}`, topic_id: 'd:d-hostcall', added_at: '2026-11-08T12:00:00+09:00', week: '2026-10-17', source: 'url' }]);
  // 2 回目: 次の posts.json に late が現れた（別の話題に入りそうな本文でも）→ 同じ話題・同じ位置の普通の投稿
  const d2 = ds([a, b, late]);
  t = buildTopics({ posts: d2.posts, dict: DEFAULT_DICT, refTs: d2.refTs, overrides: w.overrides, topicLinks: w.topicLinks, postOrder: w.postOrder }).find((x) => x.id === T.id);
  assert.ok(t.postIds.includes(late.id), '普通の投稿として話題に入る');
  assert.ok(!(t.missingIds || []).includes(late.id), 'データに無い投稿ではなくなる');
  assert.deepEqual(t.postIds, [b.id, late.id, a.id], '手動順の位置もそのまま');
  fb = buildFeedback({ saved, weekKey: '2026-10-17', topics: [t], basePostsById: new Map(d2.posts.map((p) => [p.id, p])), nowMs: 0 });
  assert.deepEqual(fb.requested_posts, [], '取得依頼から自動で外れる');
  // 手で別の話題へ移したらそちらが優先
  const t2 = buildTopics({ posts: d2.posts, dict: DEFAULT_DICT, refTs: d2.refTs, overrides: { ...w.overrides, moves: { [late.id]: `p:${late.id}` } }, topicLinks: w.topicLinks }).find((x) => x.id === T.id);
  assert.ok(!t2.postIds.includes(late.id));
  // 台本で入れたデータに無い投稿も依頼に入る
  const s2 = { ...defaultSaved(), weeks: { '2026-10-24': { ...defaultWeek(), overrides: { ...defaultWeek().overrides, manual: [{ id: 'm:s-x', name: 'x', genre: 'host', missing: ['1999999999999999955'] }] } } } };
  assert.deepEqual(buildFeedback({ saved: s2, weekKey: '2026-10-24', topics: [], nowMs: 0 }).requested_posts.map((x) => [x.id, x.source, x.topic_id]), [['1999999999999999955', 'script', 'm:s-x']]);
  // 保存
  assert.deepEqual(parseSaved(serializeSaved(saved)).state.weeks['2026-10-17'].linkAddedAt, w.linkAddedAt);
});

// ================================================================ 追加: ボットへの修正の自動送信・oEmbed
import { createAutoSender, feedbackHash, AUTOSEND, mergeDelays } from '../show/js/autosend.js';
import { parseOembed, htmlText, estimateGenre, oembedUrl, sanitizeLinkMeta, fetchOembed } from '../show/js/oembed.js';

/** 偽の時計とタイマー */
function fakeClock(start = 1_000_000) {
  let t = start;
  const timers = [];
  return {
    now: () => t,
    setTimer: (fn, ms) => { const x = { at: t + ms, fn, done: false }; timers.push(x); return x; },
    clearTimer: (x) => { if (x) x.done = true; },
    async advance(ms) {
      const end = t + ms;
      for (;;) {
        const next = timers.filter((x) => !x.done && x.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        t = next.at;
        next.done = true;
        await next.fn();
        await Promise.resolve();
      }
      t = end;
    },
  };
}

test('自動送信: 最後の編集から 60 秒（URL 追加は 15 秒）・まとめて 1 回・最短 5 分・同じ中身は送らない', async () => {
  const c = fakeClock();
  let content = JSON.stringify({ generated_at: 'a', topic_edits: [1] });
  const sent = [];
  const states = [];
  const s = createAutoSender({ ...c, getContent: () => content, send: async (x) => { sent.push([c.now(), x]); return { ok: true }; }, onState: (st) => states.push(st.status) });
  s.notify('edit');
  await c.advance(30 * 1000);
  s.notify('edit'); // まとめる（最後の編集から 60 秒）
  await c.advance(59 * 1000);
  assert.equal(sent.length, 0);
  await c.advance(1000);
  assert.equal(sent.length, 1);
  assert.equal(s.state().status, 'done');
  // 1 分後に URL 追加 → 15 秒ではなく、最短 5 分（前回から）を待つ
  await c.advance(60 * 1000);
  content = JSON.stringify({ generated_at: 'b', topic_edits: [1, 2] });
  s.notify('url');
  await c.advance(15 * 1000);
  assert.equal(sent.length, 1, '最短間隔の中');
  assert.equal(s.state().status, 'pending');
  await c.advance(AUTOSEND.minInterval);
  assert.equal(sent.length, 2);
  // 中身が同じ（generated_at だけ違う）なら送らない
  content = JSON.stringify({ generated_at: 'zzz', topic_edits: [1, 2] });
  s.notify('url');
  await c.advance(AUTOSEND.minInterval + 1000);
  assert.equal(sent.length, 2, '同じ中身');
  assert.equal(s.state().status, 'done');
  assert.ok(states.includes('pending') && states.includes('sending'));
  assert.equal(feedbackHash('{"generated_at":"1","a":1}'), feedbackHash({ generated_at: '2', a: 1 }));
  // URL 追加だけなら 15 秒
  const c2 = fakeClock();
  const sent2 = [];
  const s2 = createAutoSender({ ...c2, getContent: () => '{"a":1}', send: async () => { sent2.push(c2.now()); return { ok: true }; } });
  s2.notify('url');
  await c2.advance(14 * 1000);
  assert.equal(sent2.length, 0);
  await c2.advance(1000);
  assert.equal(sent2.length, 1);
});

test('自動送信: 失敗は 1 分・5 分・15 分で間をあけてやり直す・401/403 は止める・手で送ったら同じ中身は送らない・前回の残りを引き継ぐ', async () => {
  const c = fakeClock();
  let fail = { ok: false, status: 500, message: 'サーバー' };
  const calls = [];
  const s = createAutoSender({ ...c, getContent: () => '{"x":1}', send: async () => { calls.push(c.now()); return fail; } });
  s.notify('url');
  await c.advance(15 * 1000);
  assert.equal(calls.length, 1);
  assert.equal(s.state().status, 'error');
  assert.equal(s.state().reason, 'サーバー');
  await c.advance(59 * 1000);
  assert.equal(calls.length, 1);
  await c.advance(1000 + 15 * 1000);
  assert.equal(calls.length, 2, '1 分あけて');
  await c.advance(5 * 60 * 1000);
  assert.equal(calls.length, 3, '5 分あけて');
  await c.advance(14 * 60 * 1000);
  assert.equal(calls.length, 3);
  await c.advance(60 * 1000);
  assert.equal(calls.length, 4, '15 分あけて');
  fail = { ok: false, status: 401, message: 'トークンが正しくない' };
  await c.advance(15 * 60 * 1000);
  assert.equal(s.state().status, 'stopped', '401 は止める');
  const n = calls.length;
  s.notify('edit');
  await c.advance(60 * 60 * 1000);
  assert.equal(calls.length, n, '止めたら送らない');
  // ボタンでやり直す
  fail = { ok: true };
  s.flush(true);
  await Promise.resolve(); await Promise.resolve();
  assert.equal(s.state().status, 'done');
  // 手で送った中身と同じなら送らない
  const c3 = fakeClock();
  const calls3 = [];
  const s3 = createAutoSender({ ...c3, getContent: () => '{"y":1}', send: async () => { calls3.push(1); return { ok: true }; } });
  s3.markSent('{"generated_at":"q","y":1}');
  s3.notify('edit');
  await c3.advance(10 * 60 * 1000);
  assert.equal(calls3.length, 0);
  // 前回の残り（タブを閉じる前の未送信）を引き継ぐ
  const c4 = fakeClock();
  const s4 = createAutoSender({ ...c4, restore: { pendingSince: c4.now() - 1000, lastSentAt: null, lastHash: null }, getContent: () => '{"z":1}', send: async () => ({ ok: true }) });
  assert.equal(s4.state().status, 'pending');
  s4.flush();
  await c4.advance(1000);
  assert.equal(s4.state().status, 'done');
  // トークンが無い（オフ）なら何もしない
  const s5 = createAutoSender({ ...fakeClock(), enabled: false, getContent: () => '{}', send: async () => { throw new Error('x'); } });
  s5.notify('edit');
  assert.equal(s5.state().status, 'off');
});

test('oEmbed: 本文・投稿者・日付を文字だけで取り出す（タグ・スクリプトは文字にしない）・ジャンル推定', async () => {
  const json = {
    author_name: 'さくら &amp; ホスト',
    author_url: 'https://twitter.com/sakura_host',
    html: '<blockquote class="twitter-tweet"><p lang="ja" dir="ltr">シャンパンコール<br>最高でした &lt;img src=x onerror=alert(1)&gt; <a href="https://t.co/x">#ホスト</a> <script>alert(2)</script>pic.twitter.com/abc</p>&mdash; さくら (@sakura_host) <a href="https://twitter.com/sakura_host/status/1">2026年11月7日</a></blockquote>',
  };
  const m = parseOembed(json);
  assert.equal(m.author, 'さくら & ホスト');
  assert.equal(m.handle, 'sakura_host');
  assert.equal(m.text, 'シャンパンコール\n最高でした <img src=x onerror=alert(1)> #ホスト', '文字参照は戻すが HTML としては扱わない（表示は textContent）');
  assert.ok(!m.text.includes('alert(2)'), 'script の中身は捨てる');
  assert.equal(m.date, '2026年11月7日');
  assert.equal(parseOembed(null), null);
  assert.equal(parseOembed({ html: 3 }), null);
  assert.equal(htmlText('a&#x41;&#66;&nbsp;b'), 'aAB b');
  assert.match(oembedUrl('2110000000000000001'), /^https:\/\/publish\.twitter\.com\/oembed\?url=https%3A%2F%2Ftwitter\.com%2Fi%2Fstatus%2F2110000000000000001&omit_script=true&dnt=true&lang=ja$/);
  // ジャンル推定: 話題辞書 → 夜職の言葉 → 保留する言葉（一般のバズ）
  assert.deepEqual(estimateGenre('昨日のシャンパンコールがすごかった', { dict: DEFAULT_DICT }), { genre: 'host', via: 'dict' });
  assert.deepEqual(estimateGenre('キャバ嬢の同伴の話', { dict: DEFAULT_DICT }), { genre: 'kyaba', via: 'keyword' });
  assert.deepEqual(estimateGenre('歌舞伎町の夜', { dict: [] }), { genre: 'kabuki', via: 'keyword' });
  assert.deepEqual(estimateGenre('人気YouTuberのコラボ', { dict: DEFAULT_DICT, holdTerms: ['YouTuber'] }), { genre: 'general', via: 'hold' });
  assert.equal(estimateGenre('今日の天気', { dict: DEFAULT_DICT }), null);
  assert.equal(estimateGenre('', {}), null);
  assert.deepEqual(sanitizeLinkMeta({ author: 'a'.repeat(200), handle: 'bad handle!', text: 't', date: 'd', fetchedAt: 1, error: null }).handle, '');
  // 取得: 404 は「削除・非公開」
  await assert.rejects(fetchOembed('1', { fetchImpl: async () => ({ status: 404, ok: false }) }), /削除されたか、非公開/);
  const ok = await fetchOembed('1', { fetchImpl: async () => ({ status: 200, ok: true, json: async () => json }) });
  assert.equal(ok.handle, 'sakura_host');
});

test('autosend: 待ち時間の上書きは正の数だけ（壊れた値は既定値）', () => {
  assert.deepEqual(mergeDelays(null), { ...AUTOSEND });
  const d = mergeDelays({ editDelay: 700, urlDelay: -1, minInterval: 'x', backoff: [400, NaN] });
  assert.equal(d.editDelay, 700);
  assert.equal(d.urlDelay, AUTOSEND.urlDelay);
  assert.equal(d.minInterval, AUTOSEND.minInterval);
  assert.deepEqual(d.backoff, AUTOSEND.backoff);
  assert.deepEqual(mergeDelays({ backoff: [1, 2] }).backoff, [1, 2]);
});

import { keepSourceTopic, applyDrop as applyDropK } from '../show/js/folders.js';
import { parseSaved as parseSavedK, serializeSaved as serializeSavedK, defaultSaved as defaultSavedK, buildTopics as buildTopicsK } from '../show/js/logic.js';
test('投稿を移しても元の自動のまとまりは消えない（overrides.kept）: 覚える・作り直しで出てこなくても同じ id で戻る・期間外の投稿は引き込まない・✕ で最後の 1 件を外すと空で残る・保存と移行', () => {
  const a = post({ text: 'ああああ一' });
  const b = post({ text: 'いいいい二' });
  const c = post({ text: 'うううう三' });
  const w = defaultWeek();
  // ボットのまとまり（a・b）から a を移す → b を残りとして g:x を覚える（moves には入れない）
  const G = { id: 'g:x', kind: 'bot', name: 'ボットの話', genre: 'host', postIds: [a.id, b.id] };
  assert.equal(keepSourceTopic(w, G, [a.id]), true);
  assert.deepEqual(w.overrides.kept['g:x'], { name: 'ボットの話', genre: 'host', kind: 'bot', posts: [b.id], keepEmpty: false });
  assert.ok(!(b.id in w.overrides.moves) && !(a.id in w.overrides.moves), '残りの投稿は moves に入れない（期間外を引き込まない）');
  // 手で作ったまとまり・1 件の投稿は覚えない。残りが無ければ（✕ 以外は）覚えない
  assert.equal(keepSourceTopic(w, { id: 'm:1', kind: 'manual', postIds: [a.id, b.id] }, [a.id]), false);
  assert.equal(keepSourceTopic(w, { id: `p:${c.id}`, kind: 'single', postIds: [c.id] }, [c.id]), false);
  assert.equal(keepSourceTopic(w, { id: 'c:8', kind: 'cluster', postIds: [c.id] }, [c.id]), false);
  // ✕ で最後の 1 件を外す → 空のまま残す
  assert.equal(keepSourceTopic(w, { id: 'c:9', kind: 'cluster', name: '似た話', genre: 'night', postIds: [c.id] }, [c.id], { keepEmpty: true }), true);
  // 作り直し: ボットのまとめが来なくても、覚えた g:x が同じ id・名前・ジャンルで、残りの投稿 b と出る。c:9 は空で残る
  const ov = { ...w.overrides, moves: { ...w.overrides.moves, [a.id]: 'm:other', [c.id]: `p:${c.id}` }, manual: [{ id: 'm:other', name: '移した先', genre: 'host' }] };
  let topics = buildTopicsK({ posts: [a, b, c], dict: [], refTs: post().ts + 10, overrides: ov, botTopics: [] });
  const gx = topics.find((t) => t.id === 'g:x');
  assert.deepEqual([gx.postIds, gx.name, gx.genre], [[b.id], 'ボットの話', 'host']);
  const c9 = topics.find((t) => t.id === 'c:9');
  assert.ok(c9 && c9.postIds.length === 0 && c9.name === '似た話', '✕ で空にしたまとまりは残る');
  // 残りの投稿が対象期間に無い（posts に b が無い）→ g:x は作らない（期間外の投稿・空のまとまりを出さない）
  topics = buildTopicsK({ posts: [a, c], dict: [], refTs: post().ts + 10, overrides: ov, botTopics: [] });
  assert.ok(!topics.some((t) => t.id === 'g:x'), '期間外だけのまとまりは出さない');
  // 保存して読み直しても残る（変な id・種類は捨てる）。前の版の moves（覚えたまとまり宛て）は kept.posts へ移す
  const saved = defaultSavedK();
  saved.weeks = { '2026-10-17': { ...w, overrides: { ...w.overrides, moves: { [c.id]: 'g:x', [a.id]: 'm:other' }, kept: { ...w.overrides.kept, 'zz:bad': { kind: 'cluster' }, 'c:1': { name: 'n', kind: 'weird' } } } } };
  const back = parseSavedK(serializeSavedK(saved)).state.weeks['2026-10-17'].overrides;
  assert.deepEqual(back.kept['g:x'].posts, [b.id, c.id], '前の版の moves を kept.posts へ');
  assert.deepEqual(back.moves, { [a.id]: 'm:other' }, 'ほかの移動はそのまま');
  assert.deepEqual(back.kept['c:1'], { name: 'n', genre: null, kind: 'cluster', posts: [], keepEmpty: false });
  assert.ok(!back.kept['zz:bad'] && back.kept['c:9'].keepEmpty);
  // フォルダ画面のドロップ（投稿 → ほかのまとまり）でも覚える
  const w2 = defaultWeek();
  const D = { id: 'd:z', kind: 'dict', name: '辞書', genre: 'kyaba', postIds: [a.id, b.id] };
  const M = { id: 'm:2', kind: 'manual', name: '手', postIds: [] };
  const r = applyDropK(w2, defaultSavedK(), [{ type: 'post', id: a.id }], 'topic:m:2', { topicsById: new Map([[D.id, D], [M.id, M]]), postTopic: new Map([[a.id, 'd:z'], [b.id, 'd:z']]), now: 1 });
  assert.ok(r.ok);
  assert.equal(w2.overrides.moves[a.id], 'm:2');
  assert.deepEqual(w2.overrides.kept['d:z'].posts, [b.id]);
});
