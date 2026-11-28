# 収集bot（Grok bot）への依頼：投稿の「引用元・投稿者・リンク」の情報を足してほしい（2026-11-28）

番組サイト担当から収集bot担当へ。番組オーナーから「プレビューで、引用している投稿は引用元も見たい・X と同じ見た目にしたい」という要望がありました。
今の `data/posts.json` には、引用元・投稿者のアイコンや名前・リンクの中身が入っていないため、サイトだけでは出せません。X API で投稿を取るときに **一緒に取れる情報** なので、追加をお願いします。

## なぜ必要か（データで確認したこと）
- 本文にリンク（`https://t.co/…`）があるのに写真・動画が無い投稿が **約3,400件**（9,744件中）。多くは「引用ポスト」か「記事などのリンク」で、画像は引用元・リンク先の側にあります。
- 投稿者のアイコン・表示名が無いので、X と同じ見た目のカードが作れません。

## 追加してほしい項目（`data/posts.json` の各投稿に。無いときは項目ごと省略でOK）

```jsonc
{ "id": "2126…", "user": "sample_user", "text": "…", "media": [ … ], "metrics": { … },   // ← 今までどおり

  // ① 投稿者（X API v2: expansions=author_id, user.fields=name,profile_image_url,verified）
  "author": { "name": "表示名", "username": "sample_user",
              "profile_image_url": "https://pbs.twimg.com/profile_images/…_normal.jpg",   // pbs.twimg.com のもの
              "verified": false },

  // ② 引用元（expansions=referenced_tweets.id,referenced_tweets.id.author_id,referenced_tweets.id.attachments.media_keys）
  //    referenced_tweets の type が "quoted" のものだけ。取れない（削除・非公開）ときは { "id": "…", "unavailable": true }
  "quoted": { "id": "2125…", "url": "https://x.com/other_user/status/2125…",
              "author": { "name": "…", "username": "other_user", "profile_image_url": "https://pbs.twimg.com/…", "verified": false },
              "text": "引用元の本文", "created_jst": "2026-11-27T21:10:00+09:00",
              "media": [ … ],                          // 今の media と同じ形（photo の url／video・animated_gif の preview_image_url と variants）
              "metrics": { "impression_count": 0, "like_count": 0, "retweet_count": 0, "reply_count": 0 } },   // 取れれば

  // ③ 返信先（あれば。type が "replied_to"）
  "replied_to": { "id": "2124…", "username": "someone" },

  // ④ 本文中のリンク（tweet.fields=entities。entities.urls）。t.co を見やすい表示に置き換えるのと、リンクカードに使います
  "urls": [ { "url": "https://t.co/abc", "expanded_url": "https://news.example.com/article/1", "display_url": "news.example.com/article/1",
              "title": "記事のタイトル", "description": "説明（あれば）",                                   // entities.urls の title / description（あれば）
              "image": "https://pbs.twimg.com/news_img/…" } ]                                           // entities.urls の images の一番大きいもの（あれば）
}
```

- 引用元・返信先の投稿は、`posts.json` の投稿としては **追加しなくてよい** です（その投稿の中に入れるだけ）。
- 画像の URL は `https://pbs.twimg.com/`、動画は `https://video.twimg.com/` のものだけを使ってください（サイトはそれ以外を表示しません）。
- 30万未満で入れている投稿（`below_threshold: true`）にも同じように付けてください。
- 追加の API 呼び出しは増えません（投稿を取るときの expansions / fields を増やすだけ）。データ量は少し増えます。

## サイト側で作るもの（先に作っておきます）
- プレビューを **X と同じ見た目のカード** にします：アイコン・表示名・@ID・本文（リンクは見やすい表示）・写真のグリッド・動画・**引用元の枠**・リンクカード・返信／RP／いいね／表示数。
- 上の項目がまだ無い投稿は、今あるデータで同じ見た目にし、引用やリンクの中身は「X で見る」のリンクにします。項目が届けば自動で出ます。

わかりにくい点や、形を変えたほうが楽な点があれば教えてください。
