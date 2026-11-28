// X と同じ見た目のカード（views/xcard.js）の純粋な部分。DOM 非依存（node:test から import される）。
// 本文を「文字・リンク・#ハッシュタグ・@メンション・改行」に分ける／t.co を見やすい表示に置きかえる／
// 末尾の t.co（写真・引用元を指すもの）を隠す／写真の並べ方／X 風の時刻（「3時間」「10月16日」）。

const TCO = /^https:\/\/t\.co\/[A-Za-z0-9]{1,30}$/;
// 1 つの正規表現で左から順に: URL ／ #ハッシュタグ ／ @メンション ／ 改行
const TOKEN = /(https?:\/\/[^\s　]+)|([#＃][\p{L}\p{N}_]{1,100})|((?<![A-Za-z0-9_])@[A-Za-z0-9_]{1,15})(?![A-Za-z0-9_@])|(\r?\n)/gu;

const isStatus = (u) => typeof u === 'string' && /^https:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/(?:[A-Za-z0-9_]{1,15}|i\/web|i)\/status\/(\d{5,25})/.exec(u);

/**
 * 本文の末尾の t.co（空白のあと、最後にあるもの）を外す。返り値: { text, tco（外した URL。無ければ null）}
 */
export function splitTrailingTco(text) {
  const s = typeof text === 'string' ? text : '';
  const m = /(?:^|[\s　])(https:\/\/t\.co\/[A-Za-z0-9]{1,30})\s*$/u.exec(s);
  if (!m) return { text: s, tco: null };
  return { text: s.slice(0, m.index + (m[0].length - m[0].trimStart().length)).trimEnd(), tco: m[1] };
}

/**
 * 本文をカードに出す形に分ける。post: { text, urls, media, quoted }
 * 返り値: { tokens: [{ type: 'text'|'link'|'tag'|'mention'|'br', text, href? }], more（引用・リンクの中身は X で見る、を出すか）}
 * - t.co は urls にあれば display_url（無ければ expanded_url）で表示し、href は expanded_url（http/https）
 * - 末尾の t.co は、写真・動画の URL（pic.x.com／/photo/・/video/）や引用元を指すものなら隠す（X と同じ）。
 *   urls に無い末尾の t.co は、写真・引用元があれば隠し、どちらも無ければ隠して more: true（中身は X で見る）
 * - @メンションは x.com のプロフィールへのリンク、#ハッシュタグは色だけ（リンクにしない）
 */
export function tokenizePostText(post) {
  const urls = Array.isArray(post && post.urls) ? post.urls : [];
  const byTco = new Map(urls.map((u) => [u.url, u]));
  const hasMedia = Boolean(post && Array.isArray(post.media) && post.media.length);
  const quoted = post && post.quoted ? post.quoted : null;
  const quotedId = quoted ? quoted.id : null;
  const { text, tco } = splitTrailingTco(post && typeof post.text === 'string' ? post.text : '');
  let body = text;
  let more = false;
  if (tco) {
    const u = byTco.get(tco);
    const exp = u && u.expanded_url ? u.expanded_url : '';
    const st = isStatus(exp);
    const pointsToMedia = /(^https?:\/\/(pic\.(?:x|twitter)\.com)\/)|\/(photo|video)\/\d+\/?$/.test(exp) || /^pic\.(x|twitter)\.com\//.test(u && u.display_url ? u.display_url : '');
    if (u && (pointsToMedia || (st && quotedId && st[1] === quotedId))) { /* 隠す */ } else if (u) body = post.text; // リンクとして本文に残す
    else if (hasMedia || quoted) { /* 写真・引用元を指す t.co → 隠す */ } else more = true;
  }
  const tokens = [];
  const pushText = (s) => { if (s) tokens.push({ type: 'text', text: s }); };
  let last = 0;
  for (const m of body.matchAll(TOKEN)) {
    pushText(body.slice(last, m.index));
    last = m.index + m[0].length;
    if (m[1]) {
      // URL の末尾の句読点・閉じかっこは文字に戻す
      let url = m[1];
      const tail = /[)\]}>」』）。、,.!?！？]+$/u.exec(url);
      if (tail) { url = url.slice(0, -tail[0].length); last -= tail[0].length; }
      const u = TCO.test(url) ? byTco.get(url) : null;
      if (u) tokens.push({ type: 'link', text: u.display_url || u.expanded_url || url, href: u.expanded_url || url });
      else tokens.push({ type: 'link', text: url.replace(/^https?:\/\//, '').slice(0, 60) + (url.replace(/^https?:\/\//, '').length > 60 ? '…' : ''), href: url });
    } else if (m[2]) tokens.push({ type: 'tag', text: m[2] });
    else if (m[3]) tokens.push({ type: 'mention', text: m[3], href: `https://x.com/${m[3].slice(1)}` });
    else tokens.push({ type: 'br', text: '\n' });
  }
  pushText(body.slice(last));
  return { tokens, more };
}

/** 写真の数 → 並べ方のクラス（1 枚＝そのままの比率・2 枚＝横並び・3 枚＝左に大きく 1 枚＋右に 2 枚・4 枚＝2×2） */
export function mediaLayout(n) {
  const k = Math.max(0, Math.min(4, Math.floor(Number(n) || 0)));
  return k ? `n${k}` : '';
}

/** リンクカードに使う 1 件（題名か画像のある最初のもの。写真・動画がある投稿・引用元を指すものは使わない） */
export function linkCardOf(post) {
  if (!post || (Array.isArray(post.media) && post.media.length)) return null;
  const qid = post.quoted ? post.quoted.id : null;
  for (const u of Array.isArray(post.urls) ? post.urls : []) {
    const st = isStatus(u.expanded_url || '');
    if (st && (!qid || st[1] === qid)) continue;
    if (u.expanded_url && (u.title || u.image)) return u;
  }
  return null;
}

/** URL のドメイン（www. は外す）。読めなければ '' */
export function domainOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

/**
 * X 風の時刻: 1 分未満「今」・1 時間未満「n分」・1 日未満「n時間」・同じ年「M月D日」・ちがう年「YYYY年M月D日」（日本時間）。
 * ts・nowTs は UNIX 秒。ts が無ければ ''
 */
export function xTime(ts, nowTs) {
  if (!Number.isFinite(ts)) return '';
  const now = Number.isFinite(nowTs) ? nowTs : Math.floor(Date.now() / 1000);
  const d = now - ts;
  if (d >= 0 && d < 60) return '今';
  if (d >= 0 && d < 3600) return `${Math.floor(d / 60)}分`;
  if (d >= 0 && d < 86400) return `${Math.floor(d / 3600)}時間`;
  const j = new Date((ts + 9 * 3600) * 1000);
  const n = new Date((now + 9 * 3600) * 1000);
  const md = `${j.getUTCMonth() + 1}月${j.getUTCDate()}日`;
  return j.getUTCFullYear() === n.getUTCFullYear() ? md : `${j.getUTCFullYear()}年${md}`;
}

/** アイコンが無いときの丸の色（@ID から決まる色相）と頭文字 */
export function initialOf(name, username) {
  const src = (name || username || '?').trim();
  const ch = Array.from(src)[0] || '?';
  let h = 0;
  for (const c of String(username || name || '')) h = (h * 31 + c.codePointAt(0)) >>> 0;
  return { letter: ch.toUpperCase(), hue: h % 360 };
}
