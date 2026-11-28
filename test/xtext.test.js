// X と同じ見た目のカード（show/js/xtext.js）の単体テスト: 本文の分け方（リンク・#・@・改行・t.co）・末尾の t.co・写真の並べ方・リンクカード・時刻・頭文字
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitTrailingTco, tokenizePostText, mediaLayout, linkCardOf, domainOf, xTime, initialOf } from '../show/js/xtext.js';

const kinds = (r) => r.tokens.map((t) => `${t.type}:${t.text}${t.href ? `>${t.href}` : ''}`);

test('末尾の t.co を外す（空白のあと・最後にあるものだけ）', () => {
  assert.deepEqual(splitTrailingTco('本文 https://t.co/abc123'), { text: '本文', tco: 'https://t.co/abc123' });
  assert.deepEqual(splitTrailingTco('本文\nhttps://t.co/abc123  '), { text: '本文', tco: 'https://t.co/abc123' });
  assert.deepEqual(splitTrailingTco('https://t.co/abc'), { text: '', tco: 'https://t.co/abc' });
  assert.deepEqual(splitTrailingTco('途中 https://t.co/abc の話'), { text: '途中 https://t.co/abc の話', tco: null });
  assert.deepEqual(splitTrailingTco('本文https://t.co/abc'), { text: '本文https://t.co/abc', tco: null }, '空白が無いものは外さない');
  assert.deepEqual(splitTrailingTco(null), { text: '', tco: null });
});

test('本文を分ける: 文字・#ハッシュタグ（色だけ）・@メンション（プロフィール）・改行・URL（t.co は見やすい表示に）', () => {
  const r = tokenizePostText({ text: '今日は #歌舞伎町 で @sample_a と\n会った https://t.co/aa1 です。https://example.com/x)', urls: [{ url: 'https://t.co/aa1', expanded_url: 'https://news.example.com/a', display_url: 'news.example.com/a' }] });
  assert.deepEqual(kinds(r), ['text:今日は ', 'tag:#歌舞伎町', 'text: で ', 'mention:@sample_a>https://x.com/sample_a', 'text: と', 'br:\n', 'text:会った ', 'link:news.example.com/a>https://news.example.com/a', 'text: です。', 'link:example.com/x>https://example.com/x', 'text:)']);
  assert.equal(r.more, false);
  // メールアドレスのような @ はメンションにしない・全角の＃もハッシュタグ
  assert.deepEqual(kinds(tokenizePostText({ text: 'mail@example.com ＃夜職 @toolongusername_123' })), ['text:mail@example.com ', 'tag:＃夜職', 'text: @toolongusername_123']);
  // HTML のような文字は文字のまま
  assert.deepEqual(kinds(tokenizePostText({ text: '<img src=x onerror="alert(1)">' })), ['text:<img src=x onerror="alert(1)">']);
});

test('末尾の t.co: 写真・引用元を指すものは隠す・リンクなら残す・中身が分からないもの（写真も引用元も無い）は「X で見る」', () => {
  // 写真がある投稿の末尾 t.co（urls に無い）→ 隠す
  assert.deepEqual(kinds(tokenizePostText({ text: '写真です https://t.co/p1', media: [{ type: 'photo' }] })), ['text:写真です']);
  // 引用元を指す t.co → 隠す
  const q = tokenizePostText({ text: '引用です https://t.co/q1', urls: [{ url: 'https://t.co/q1', expanded_url: 'https://x.com/a/status/2125000000000000001' }], quoted: { id: '2125000000000000001' } });
  assert.deepEqual([kinds(q), q.more], [['text:引用です'], false]);
  // pic.x.com → 隠す
  assert.deepEqual(kinds(tokenizePostText({ text: 'x https://t.co/m1', urls: [{ url: 'https://t.co/m1', expanded_url: 'https://x.com/a/status/1/photo/1', display_url: 'pic.x.com/abc' }] })), ['text:x']);
  // 記事のリンク → 見やすい表示で残す
  assert.deepEqual(kinds(tokenizePostText({ text: '記事 https://t.co/l1', urls: [{ url: 'https://t.co/l1', expanded_url: 'https://news.example.com/1', display_url: 'news.example.com/1' }] })), ['text:記事 ', 'link:news.example.com/1>https://news.example.com/1']);
  // 中身が分からない t.co（写真も引用元も無い）→ 本文からは外して more
  const b = tokenizePostText({ text: '見て https://t.co/zz9' });
  assert.deepEqual([kinds(b), b.more], [['text:見て'], true]);
  // 途中の t.co（urls に無い）はリンクのまま
  assert.deepEqual(kinds(tokenizePostText({ text: 'a https://t.co/x1 b' })), ['text:a ', 'link:t.co/x1>https://t.co/x1', 'text: b']);
});

test('写真の並べ方・リンクカード・ドメイン', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 7, -1, 'x'].map(mediaLayout), ['', 'n1', 'n2', 'n3', 'n4', 'n4', '', '']);
  const u = { url: 'https://t.co/a', expanded_url: 'https://www.news.example.com/a', title: '題名' };
  assert.equal(linkCardOf({ urls: [u] }), u);
  assert.equal(linkCardOf({ urls: [u], media: [{ type: 'photo' }] }), null, '写真があればリンクカードは出さない');
  assert.equal(linkCardOf({ urls: [{ url: 'https://t.co/b', expanded_url: 'https://x.com/a/status/2125000000000000001', title: 'X' }] }), null, '投稿へのリンクは出さない');
  assert.equal(linkCardOf({ urls: [{ url: 'https://t.co/c', expanded_url: 'https://a.example' }] }), null, '題名も画像も無い');
  assert.equal(linkCardOf(null), null);
  assert.equal(domainOf('https://www.news.example.com/a?b'), 'news.example.com');
  assert.equal(domainOf('nope'), '');
});

test('X 風の時刻と頭文字', () => {
  const now = Date.parse('2026-11-28T20:00:00+09:00') / 1000;
  assert.equal(xTime(now - 30, now), '今');
  assert.equal(xTime(now - 5 * 60, now), '5分');
  assert.equal(xTime(now - 3 * 3600, now), '3時間');
  assert.equal(xTime(Date.parse('2026-10-16T05:00:00+09:00') / 1000, now), '10月16日');
  assert.equal(xTime(Date.parse('2025-12-31T23:00:00+09:00') / 1000, now), '2025年12月31日');
  assert.equal(xTime(null, now), '');
  assert.equal(xTime(now + 3600, now), '11月28日', '未来（時計のずれ）は日付');
  const i = initialOf('さくら', 'sakura');
  assert.equal(i.letter, 'さ');
  assert.ok(i.hue >= 0 && i.hue < 360);
  assert.deepEqual(initialOf(null, 'abc').letter, 'A');
  assert.deepEqual(initialOf('', '').letter, '?');
  assert.equal(initialOf('x', 'same').hue, initialOf('y', 'same').hue, '色は @ID で決まる');
});
