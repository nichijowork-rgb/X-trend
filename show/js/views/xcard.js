// X と同じ見た目の投稿カード（編成のプレビュー）。X の埋め込みは読めないことや、刺激の強い内容として写真を隠すことがあるので、
// データ（posts.json）から同じ見た目を作る: アイコン・表示名・認証マーク・@ID・時刻・返信先・本文（リンク・#・@）・写真のグリッド・
// 動画・引用元の枠・リンクカード・返信／リポスト／いいね／表示／ブックマーク。引用元・投稿者・リンクの情報はボットが入れたときだけ
// （docs/BOT_POST_DETAILS_REQUEST.md）。無ければ今あるデータで同じ見た目にし、中身は「X で見る」にする。文字はすべて textContent。
import { formatCompact, formatDateTime, isSafeHttpUrl } from '../../../assets/js/core.js';
import { renderMedia, openLightbox, sizedImageUrl } from '../../../assets/js/media.js';
import { tokenizePostText, mediaLayout, linkCardOf, domainOf, xTime, initialOf } from '../xtext.js';
import { h, btn, embedHost, mediaSection } from '../dom.js';
import { statusUrl } from '../logic.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
/** 小さな線のアイコン（返信・リポスト・いいね・表示・ブックマーク・認証） */
const ICONS = {
  reply: 'M4 5h16v10H9l-5 4V5z',
  retweet: 'M7 7h10v6m0 0l-3-3m3 3l3-3M17 17H7v-6m0 0l-3 3m3-3l3 3',
  like: 'M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z',
  views: 'M5 19V11M10 19V5M15 19v-6M20 19V9',
  bookmark: 'M7 4h10v16l-5-4-5 4V4z',
};
function icon(name, cls = 'xc-ic') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', cls);
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(SVG_NS, 'path');
  p.setAttribute('d', ICONS[name]);
  p.setAttribute('fill', 'none');
  p.setAttribute('stroke', 'currentColor');
  p.setAttribute('stroke-width', '1.8');
  p.setAttribute('stroke-linecap', 'round');
  p.setAttribute('stroke-linejoin', 'round');
  svg.append(p);
  return svg;
}
function verifiedMark() {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'xc-verified');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', '認証済み');
  const c = document.createElementNS(SVG_NS, 'circle');
  c.setAttribute('cx', '12'); c.setAttribute('cy', '12'); c.setAttribute('r', '10'); c.setAttribute('fill', '#1d9bf0');
  const p = document.createElementNS(SVG_NS, 'path');
  p.setAttribute('d', 'M7.5 12.5l3 3 6-6.5'); p.setAttribute('fill', 'none'); p.setAttribute('stroke', '#fff'); p.setAttribute('stroke-width', '2.4'); p.setAttribute('stroke-linecap', 'round'); p.setAttribute('stroke-linejoin', 'round');
  svg.append(c, p);
  return svg;
}

function avatar(author, user, small = false) {
  const name = author && author.name;
  const username = (author && author.username) || user || '';
  const cls = `xc-av${small ? ' is-small' : ''}`;
  const ini = () => {
    const i = initialOf(name, username);
    return h('span', { class: `${cls} is-initial`, style: `background:hsl(${i.hue} 45% 42%)`, attrs: { 'aria-hidden': 'true' } }, i.letter);
  };
  if (!author || !author.profile_image_url) return ini();
  const img = h('img', { class: cls, alt: '', loading: 'lazy', decoding: 'async', referrerPolicy: 'no-referrer' });
  img.addEventListener('error', () => img.replaceWith(ini()), { once: true });
  // 小さいアイコン（_normal）は少し大きいものに
  img.src = author.profile_image_url.replace(/_normal(\.[a-z]+)$/i, '_bigger$1');
  return img;
}

function nameRow(author, user, ts, nowTs, createdJst, refYear, small = false) {
  const name = (author && author.name) || (author && author.username) || user || '不明';
  const handle = (author && author.username) || user || '';
  const t = xTime(ts, nowTs);
  const first = [h('span', { class: 'xc-name' }, name), author && author.verified ? verifiedMark() : null];
  const second = [
    handle ? h('span', { class: 'xc-handle' }, `@${handle}`) : null,
    t ? h('span', { class: 'xc-dot', attrs: { 'aria-hidden': 'true' } }, '·') : null,
    t ? h('time', { class: 'xc-time', attrs: { title: formatDateTime(createdJst, ts, refYear) } }, t) : null,
  ];
  // 引用元の中は 1 行、大きいカードは 2 行（名前 ／ @ID・時刻）
  if (small) return h('div', { class: 'xc-names is-small' }, ...first, ...second);
  return h('div', { class: 'xc-names is-two' }, h('div', { class: 'xc-l1' }, ...first), h('div', { class: 'xc-l2' }, ...second));
}

/** 本文（リンク・#・@。改行はそのまま） */
function bodyText(post, cls = 'xc-text') {
  const { tokens, more } = tokenizePostText(post);
  const p = h('p', { class: cls });
  for (const t of tokens) {
    if (t.type === 'br') p.append(document.createElement('br'));
    else if (t.type === 'text') p.append(document.createTextNode(t.text));
    else if (t.type === 'tag') p.append(h('span', { class: 'xc-tag' }, t.text));
    else if ((t.type === 'link' || t.type === 'mention') && isSafeHttpUrl(t.href)) p.append(h('a', { class: 'xc-link', href: t.href, target: '_blank', rel: 'noopener noreferrer' }, t.text));
    else p.append(document.createTextNode(t.text));
  }
  return { el: tokens.length ? p : null, more };
}

/** 写真のグリッド（X と同じ並べ方。押すと拡大）と動画・GIF（その場で再生）。small: 引用元の中の小さいもの */
function xMedia(media, postUrl, small = false) {
  if (!Array.isArray(media) || !media.length) return null;
  const box = h('div', { class: `xc-mediabox${small ? ' is-small' : ''}` });
  const photos = media.filter((m) => m.type === 'photo').slice(0, 4);
  if (photos.length) {
    const grid = h('div', { class: `xc-media ${mediaLayout(photos.length)}`, dataset: { n: String(photos.length) } });
    photos.forEach((m, i) => {
      const alt = m.alt || `添付画像 ${i + 1}/${photos.length}`;
      const b = h('button', { type: 'button', class: 'xc-photo', attrs: { 'aria-label': `画像を拡大: ${alt}` } });
      const img = h('img', { alt, loading: 'lazy', decoding: 'async', referrerPolicy: 'no-referrer' });
      if (m.width && m.height) { img.width = m.width; img.height = m.height; }
      img.addEventListener('error', () => { b.disabled = true; b.classList.add('is-broken'); img.replaceWith(h('span', { class: 'media-ph' }, '画像を読み込めませんでした')); }, { once: true });
      img.src = sizedImageUrl(m.url, small ? 'small' : 'medium');
      b.append(img);
      b.addEventListener('click', (e) => { e.stopPropagation(); if (!b.disabled) openLightbox(sizedImageUrl(m.url, 'large'), m.alt); });
      grid.append(b);
    });
    box.append(grid);
  }
  const vids = media.filter((m) => m.type !== 'photo');
  if (vids.length) {
    const v = renderMedia(vids, postUrl);
    if (v) { v.classList.add('xc-video'); v.addEventListener('click', (e) => e.stopPropagation()); box.append(v); }
  }
  return box;
}

function metricsRow(m, small = false) {
  const val = (k) => (m && m[k] != null ? formatCompact(m[k]) : '—');
  const one = (name, k, label) => h('span', { class: 'xc-m', attrs: { title: label, 'aria-label': `${label} ${val(k)}` } }, icon(name), h('span', {}, val(k)));
  return h('div', { class: `xc-metrics${small ? ' is-small' : ''}`, dataset: { key: 'xc-metrics' } },
    one('reply', 'reply_count', '返信'), one('retweet', 'retweet_count', 'リポスト'), one('like', 'like_count', 'いいね'), one('views', 'impression_count', '表示'), one('bookmark', 'bookmark_count', 'ブックマーク'));
}

/** 引用元の枠（押すと引用元を専用ウィンドウで開く）。取れないときは「このポストは表示できません」 */
function quoteBox(q, opts) {
  const url = q.url || statusUrl(q.id);
  if (q.unavailable) return h('div', { class: 'xc-quote is-gone', dataset: { key: 'xc-quote-gone' } }, 'このポストは表示できません');
  const box = h('div', { class: 'xc-quote', tabIndex: 0, dataset: { key: 'xc-quote' }, attrs: { role: 'link', 'aria-label': `引用元を開く：${(q.author && (q.author.name || q.author.username)) || ''}`, title: '押すと引用元を開きます' } });
  const open = () => opts.openViewer && opts.openViewer(url);
  box.addEventListener('click', (e) => { if (e.target.closest('a, button, video')) return; open(); });
  box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target === box) { e.preventDefault(); open(); } });
  box.append(h('div', { class: 'xc-qhead' }, avatar(q.author, null, true), nameRow(q.author, q.author && q.author.username, q.ts, opts.nowTs, q.created_jst, opts.refYear, true)));
  const t = bodyText({ text: q.text, urls: [], media: q.media }, 'xc-qtext');
  if (t.el) box.append(t.el);
  const md = xMedia(q.media, url, true);
  if (md) box.append(md);
  return box;
}

/** リンクカード（画像・ドメイン・題名） */
function linkCard(u) {
  const a = h('a', { class: `xc-card${u.image ? '' : ' is-noimg'}`, href: u.expanded_url, target: '_blank', rel: 'noopener noreferrer', dataset: { key: 'xc-card' } });
  if (u.image) {
    const img = h('img', { class: 'xc-card-img', alt: '', loading: 'lazy', decoding: 'async', referrerPolicy: 'no-referrer' });
    img.addEventListener('error', () => img.remove(), { once: true });
    img.src = u.image;
    a.append(img);
  }
  a.append(h('div', { class: 'xc-card-tx' },
    h('span', { class: 'xc-card-dom' }, domainOf(u.expanded_url)),
    u.title ? h('span', { class: 'xc-card-title' }, u.title) : null,
    u.description ? h('span', { class: 'xc-card-desc' }, u.description) : null));
  return a;
}

/**
 * X と同じ見た目のカード。opts: { nowTs（時刻の基準。UNIX 秒）, refYear, openViewer(url) }
 */
export function xCard(post, opts = {}) {
  const url = post.url && /^https:\/\/(x|twitter)\.com\//.test(post.url) ? post.url : statusUrl(post.id);
  const card = h('article', { class: 'xcard', dataset: { key: `xcard-${post.id}`, id: post.id } });
  card.append(h('header', { class: 'xc-head' },
    avatar(post.author, post.user),
    nameRow(post.author, post.user, post.ts, opts.nowTs, post.created_jst, opts.refYear),
    h('a', { class: 'xc-open', href: url, target: '_blank', rel: 'noopener noreferrer', dataset: { key: 'xc-open' } }, 'X で開く')));
  if (post.replied_to && post.replied_to.username) {
    card.append(h('p', { class: 'xc-reply', dataset: { key: 'xc-reply' } }, '返信先：', h('a', { class: 'xc-link', href: `https://x.com/${post.replied_to.username}`, target: '_blank', rel: 'noopener noreferrer' }, `@${post.replied_to.username}`)));
  }
  const t = bodyText(post);
  if (t.el) card.append(t.el);
  const md = xMedia(post.media, url);
  if (md) card.append(md);
  if (post.quoted) card.append(quoteBox(post.quoted, opts));
  const lc = linkCardOf(post);
  if (lc) card.append(linkCard(lc));
  if (t.more && !post.quoted && !lc) {
    const more = h('a', { class: 'xc-more', href: url, target: '_blank', rel: 'noopener noreferrer', dataset: { key: 'xc-more' } }, '引用・リンクの中身は X で見る ↗');
    if (opts.openViewer) more.addEventListener('click', (e) => { e.preventDefault(); opts.openViewer(url); });
    card.append(more);
  }
  card.append(metricsRow(post.metrics));
  return card;
}

// ================================================================ 編成のプレビュー: X と同じ見た目（既定）⇄ X の埋め込み

const MODE_KEY = 'xtrend-show-pv-mode';

export function previewMode(app) {
  if (!app.ui.pvMode) {
    let v = null;
    try { v = localStorage.getItem(MODE_KEY); } catch { v = null; }
    app.ui.pvMode = v === 'embed' ? 'embed' : 'xcard';
  }
  return app.ui.pvMode;
}

function setPreviewMode(app, mode) {
  app.ui.pvMode = mode;
  try { localStorage.setItem(MODE_KEY, mode); } catch { /* 覚えられなくても切り替える */ }
  app.render();
}

/**
 * プレビューの投稿 1 件。データにある投稿は X と同じ見た目（下に「X の埋め込みで見る」）。埋め込みを選ぶと埋め込み＋データの写真・動画。
 * データに無い投稿（own＝代わりのカード）は今までどおり（埋め込み、カード表示の設定なら代わりのカード）。
 * opts: { own（データに無いときの代わりのカード）, ownEmbed（埋め込みが読めないときの代わり）, nowTs, refYear }
 */
export function previewPost(app, id, post, opts = {}) {
  const cardOnly = app.ui.view === 'card';
  if (!post) {
    return h('div', { class: 'pv-post', dataset: { keep: `pp:${id}` } }, cardOnly ? opts.own : embedHost(id, opts.own, 'pv-embed'));
  }
  const mode = cardOnly ? 'xcard' : previewMode(app);
  const xc = { nowTs: opts.nowTs, refYear: opts.refYear, openViewer: (u) => app.openViewer(u) };
  const toggle = cardOnly ? null : h('div', { class: 'xc-toggle' },
    btn(mode === 'xcard' ? 'X の埋め込みで見る' : 'X と同じ見た目で見る', () => setPreviewMode(app, mode === 'xcard' ? 'embed' : 'xcard'), 'btn btn-small btn-ghost', {
      'data-key': 'pv-mode', 'aria-pressed': String(mode === 'embed'),
      title: mode === 'xcard' ? 'X の公式の埋め込みに切り替えます（読めないことや、写真が隠されることがあります）' : 'データから作った X と同じ見た目のカードに戻します',
    }));
  if (mode === 'xcard') return h('div', { class: 'pv-post is-xcard', dataset: { keep: `pp:${id}:x` } }, xCard(post, xc), toggle);
  return h('div', { class: 'pv-post', dataset: { keep: `pp:${id}:e` } }, embedHost(id, opts.ownEmbed || xCard(post, xc), 'pv-embed'), mediaSection(post), toggle);
}
