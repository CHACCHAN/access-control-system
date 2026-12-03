# セリフの作り置き(LLM)

## 概要

状態を変えた人に読み上げる文を、毎回同じ「読み上げ」の文(`tts.phrases`)ではなく、LLM が人ごと・状態ごとに作ったセリフにする。

- LLM は本番機の CPU で動かす。llama.cpp の `llama-server` を `llm` コンテナで動かし、app は `127.0.0.1:8080` で呼ぶ。モデルの既定は LiquidAI の LFM2.5-1.2B-JP(GGUF、量子化 Q4_K_M、1 GB ほど)である。
- CPU では 1 つ作るのに数秒から数十秒かかるので、読み上げるその場では作らない。人がいない間に、全員分 × 状態(在室・外出・帰宅)のセリフを作る。作ったセリフは VOICEVOX で音声にし、セリフと一緒に Redis に置いておく。
- 読み上げたセリフは「使った」にして、次に人がいない間に作り直す。作り直せるまでは、使ったセリフをもう一度使う。
- 作り置きがない・古い・LLM や Redis が止まっているときは、これまでどおり「読み上げ」の状態ごとの文を読む。
- **名前は LLM に渡さない。** LLM には名前の場所に `{name}` と書かせ、音声を作るときにサーバーが名前を入れる。
- 天気(Open-Meteo)とニュースの見出し(RSS)を、決めた割合で LLM に渡して話題にふれさせる。どちらもキーは要らない。
- 作ったセリフは画面に出さない。中身が見えるのは、設定画面の「試しに作る」で作ったものだけである。
- 既定ではオフ。設定 › 声と音 › セリフの生成 の「セリフを作る」をオンにして保存すると、モデルを取得してから作り始める。

| ファイル                                        | 役割                                                             |
| ----------------------------------------------- | ---------------------------------------------------------------- |
| `apps/server/src/modules/lines/service.ts`      | 作る順番を決めて 1 つずつ作る。読み上げる音声を返す。試しに作る  |
| `apps/server/src/modules/lines/llm.ts`          | llama-server とのやり取り(モデルの様子・取得・JSON に縛った生成) |
| `apps/server/src/modules/lines/prompt.ts`       | LLM に渡す文の組み立てと、返ってきたセリフの検査                 |
| `apps/server/src/modules/lines/topics.ts`       | 天気とニュースの取得、LLM に渡す天気の文、見出しの選び方         |
| `apps/server/src/modules/lines/store.ts`        | 作り置きの置き場所(Redis、なければ app のメモリ)                 |
| `apps/server/src/modules/lines/routes.ts`       | `/api/lines/*`                                                   |
| `apps/kiosk/src/features/lines/speakLine.ts`    | 状態を変えたときに、サーバーにセリフの音声を頼んで鳴らす         |
| `apps/kiosk/src/features/lines/presence.ts`     | キオスクに人がいることをサーバーに知らせる                       |
| `apps/kiosk/src/features/lines/LinesPanel.tsx`  | 設定の「セリフの生成」の上の欄(いまの様子、試しに作る)           |
| `apps/kiosk/src/features/lines/TopicsPanel.tsx` | 設定の「話題」の上の欄(いま渡せる天気とニュース、取り直す)       |

## 全体の流れ

```mermaid
sequenceDiagram
  participant K as キオスク
  participant S as サーバー(lines モジュール)
  participant L as llm(llama-server)
  participant V as VOICEVOX
  participant R as Redis

  Note over K,S: 人がいる間
  K->>S: POST /api/lines/activity(顔が映った・画面に触れた)
  S->>S: 作りかけがあれば止める

  Note over S,R: 人がいなくなって lines.idleAfterSeconds たったら
  S->>L: GET /models(モデルがなければ POST /models で取得させる)
  loop 作るものがなくなるまで 1 つずつ
    S->>L: POST /v1/chat/completions(JSON に縛る)
    L-->>S: {"text": "{name}さん、…"}
    S->>S: 検査し、{name} に名前を入れる
    S->>V: 音声を作る
    S->>R: セリフと音声を置く
  end

  Note over K,R: 状態を変えたとき
  K->>S: POST /api/lines/speak { memberId, status }
  S->>R: 置いておいた音声
  S-->>K: WAV(X-Line-Source: generated)
  S->>S: そのセリフを「使った」にして、作り直す側に回す
```

## いつ作るか

- 作るのは、設定 `lines.enabled`(セリフを作る)と `tts.enabled`(読み上げを使う)が**両方オン**のときだけである。
- **人がいるか**はキオスクが知らせる。`POST /api/lines/activity` を送るのは次のときである。
  - 待ち受けの画面で、顔が映った・画面に触れた(画面を暗くする判定と同じ)
  - 本人確認やメンバーの操作の画面を出している間
  - 顔の登録の画面にいる間
- 知らせるのは「10 秒」と「`lines.idleAfterSeconds` の半分」の短い方に 1 回までである。
- サーバーは、最後の知らせから `lines.idleAfterSeconds`(既定 20 秒)たったら作り始める。キオスクが止まっていて知らせが来なければ、人はいないとみなす。
- 作っている途中に知らせが来たら、LLM への要求を切って作りかけを捨てる。次の回で、人がいなくなるのを待つ。VOICEVOX で音声にしている途中(数秒)は止めない。
- `lines.idleOnly`(人がいないときだけ作る)をオフにすると、人がいても作り、作りかけも止めない。
- 「試しに作る」は作り置きより先に行う(作りかけを止めて、終わったら作り置きに戻る)。

## 作る順番

サーバーは 1 回に 1 つだけ作る(`createRunner` で 1 本ずつ走らせる)。作るものを次の順で選び、同じ順位なら作った時刻の古いものからにする。

1. **ないもの・古くなったもの。** 作ってから `lines.maxAgeMinutes`(既定 360 分)を過ぎたもの、前の日に作ったものは古いとみなし、読み上げにも使わない。
2. **使ったもの、または作ったあとで設定が変わったもの。** 対象の設定は `lines.model`・`lines.systemPrompt`・`lines.userPrompt`・`lines.situations` のその状態・`lines.maxLength` である。作り直せるまでは前のセリフを使う。
3. **音声だけ作り直すもの。** 声の設定(`tts.speaker`・`speedScale`・`volumeScale`・`pitchScale`・`intonationScale`)か名前が、音声を作ったときと変わったもの。LLM は使わない。
4. **もうすぐ古くなるもの。** 作ってから `lines.maxAgeMinutes` の 8 割を過ぎたもの。

- 作るものがなければ、いちばん早く 4 に当たる時刻か、次の日になる時刻まで待つ。メンバーが増えた、設定を変えたときはすぐ選び直す。
- いなくなった人の分は、次に選ぶときに消す。

**失敗したとき**

- 1 つのセリフを作れなかったとき(使えないセリフだった、`lines.timeoutSeconds` 以内にできなかった、LLM がエラーを返した)は、そのセリフを `lines.retrySeconds` 後まで作らず、ほかを先に作る。
- 3 回続けて失敗したら `lines.retrySeconds` 休む(設定の誤りで CPU を使い続けないため)。LLM や VOICEVOX に届かないときは 1 回で休む。
- 最後の失敗は設定画面の「いまの様子」に出す。うまく作れたら消す。
- `lines.*` か `tts.*` の設定を保存すると、失敗の記録を消してすぐ作り直す。

## LLM に渡すもの

1 つ作るたびに `POST /v1/chat/completions` を 1 回呼ぶ。

| 渡すもの            | 値                                                                                                        |
| ------------------- | --------------------------------------------------------------------------------------------------------- |
| `model`             | `lines.model`(例: `LiquidAI/LFM2.5-1.2B-JP-202606-GGUF:Q4_K_M`)                                           |
| system のメッセージ | `lines.systemPrompt` をそのまま                                                                           |
| user のメッセージ   | `lines.userPrompt` の置き場所を埋めたもの(下の表)                                                         |
| `temperature`       | `lines.temperature`                                                                                       |
| `top_p`             | `lines.topP`                                                                                              |
| `max_tokens`        | `lines.maxTokens`。超えて打ち切られたものは JSON として読めないので捨てる                                 |
| `response_format`   | `{ type: "json_schema" }`。`text`(1 文字以上、`lines.maxLength` + 6 文字以下)だけを持つオブジェクトに縛る |

`response_format` のスキーマは llama.cpp が文法に直して守らせるので、JSON 以外の形は返ってこない(打ち切られたときを除く)。長さの上限に 6 を足すのは、`{name}` の 6 文字が入るためである。

**user のメッセージの置き場所**

| 置き場所      | 入るもの                                                          |
| ------------- | ----------------------------------------------------------------- |
| `{situation}` | `lines.situations` の、その状態の文(例: 研究室に来た人を迎える)   |
| `{date}`      | 作る日の日付(例: 12月3日(木))。app の TZ で決める                 |
| `{time}`      | 作る時刻(例: 午後3時20分)。既定の文では使わない                   |
| `{weather}`   | 天気の文(→ 話題)。渡さないときは、この置き場所がある行を省く      |
| `{news}`      | ニュースの見出し 1 つ。渡さないときは、この置き場所がある行を省く |
| `{maxLength}` | `lines.maxLength`                                                 |
| `{name}`      | 置き換えずにそのまま渡す(LLM に名前の場所を書かせる)              |

既定の `lines.userPrompt` で天気だけを渡すと、user のメッセージは次のようになる。

```text
場面: 研究室に来た人を迎える
日付: 12月3日(木)
天気: 習志野の天気。今は晴れ、気温12度。今日の最高気温は15度、最低気温は6度。今日の降水確率は10%
60 文字以内で、{name} を 1 回だけ入れたひとことを作ってください。
```

- 作ってから読み上げるまで数時間あくことがあるので、既定の文には時刻を入れず、システムプロンプトで時間帯のあいさつ(おはよう・こんばんは)を使わないよう指示している。
- 名前は渡さない。システムプロンプトにも名前は入らない。
- 既定のシステムプロンプトの終わりには、`{name}` の入れ方の例文を 3 つ置いている。開発機で既定のモデル(LFM2.5-1.2B-JP Q4_K_M)に既定の設定で作らせたところ、例文がないときは `{name}` のない返事が 24 回中 15 回あり、例文を置くと 30 回中 2 回になった。例文には「そのまま使わない」と添えてあり、丸写しは 30 回中 0 回だった。
- 時間帯のあいさつは、指示していても出ることがある(上と同じ 30 回のうち 16 回)。
- `{name}` を必ず入れさせるために、`response_format` のスキーマの `pattern` で縛ることはしない。縛ると、`{name}` を書くまで文を閉じられないので、書き続けて `max_tokens` で打ち切られる。「先頭 20 文字以内に `{name}`」のように縛ると、「学{name}祭」のように語の途中に名前を差し込む。どちらも検査は通るか JSON が壊れるかで、読み上げると崩れる。

## 返ってきたセリフの検査

`prompt.ts` の `parseLine` が、返ってきた文(`choices[0].message.content`)を次の順で見る。1 つでも外れたら使わない。

1. JSON として読め、`text` が文字列である。
2. 改行は前後の空白ごと取り除き、前後の空白も除く。空でない。
3. `{name}` がちょうど 1 つある。
4. `{name}` のほかに `{` `}`(全角を含む)がない。
5. `{name}` を除いた長さが `lines.maxLength` 以下である。
6. URL(`http://`・`https://`・`www.`)がない。
7. 絵文字がない。

英字は禁止しない(ニュースの見出しには製品名などの英字が多いため)。VOICEVOX は多くの英単語をカタカナ読みし、知らない語は 1 文字ずつ読む。

## 話題(天気とニュース)

`topics.ts` が、天気とニュースを決まった間隔で取り直す。取りに行くのは、セリフを作る条件(`lines.enabled` と `tts.enabled`)を満たしている間だけである。`topics.*` の設定を保存したときと、設定画面の「今すぐ取り直す」でも取り直す。

**天気**(Open-Meteo の forecast API、`topics.weatherApiUrl`)

- `latitude`・`longitude`(`topics.latitude`・`topics.longitude`)、`current=temperature_2m,weather_code`、`daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max`、`timezone=auto`、`forecast_days=2` で取る。間隔は `topics.weatherRefreshMinutes`。
- 天気のコード(WMO)を日本語にする(0 快晴、1 晴れ、2 晴れときどきくもり、3 くもり、45・48 霧、61 小雨、63 雨、80 にわか雨、95 雷雨など)。知らないコードは書かない。
- 選んだ項目だけを文にする。

| 設定                     | 文                                  |
| ------------------------ | ----------------------------------- |
| `topics.weatherNow`      | 今は晴れ、気温12度                  |
| `topics.weatherToday`    | 今日の最高気温は15度、最低気温は6度 |
| `topics.weatherRain`     | 今日の降水確率は10%                 |
| `topics.weatherTomorrow` | 明日はくもり                        |

- 先頭に「`topics.weatherPlace` の天気。」を付け、項目を「。」でつなぐ。項目を 1 つも選んでいなければ天気は渡さない。

**ニュース**(`topics.newsFeeds` の RSS 2.0 か Atom、1 行に 1 つ)

- フィードをまとめて取り、`item`(Atom は `entry`)の `title` と公開日時(`pubDate`・`published`・`updated`)を読む。CDATA と文字参照はほどく。間隔は `topics.newsRefreshMinutes`。
- 次の見出しは使わない。
  - `topics.newsExclude` の言葉を 1 つでも含むもの(カンマ・読点・改行で区切る)
  - 公開から `topics.newsMaxAgeHours` を過ぎたもの(公開日時のないものは使う)
  - 同じ見出しの 2 つ目以降
- 一部のフィードが取れなくても、取れたものだけで使う。すべて取れなければ、ニュースは渡さない。
- 既定のフィードは Yahoo!ニュースのトピックス(IT・科学・スポーツ・エンタメ)。使う前に、各サイトの利用条件を確かめること。

**渡す割合**

- 1 つ作るたびに、天気は `lines.weatherPercent`、ニュースは `lines.newsPercent` の割合で、それぞれ別に決める。両方渡すことも、どちらも渡さないこともある。
- ニュースは、使える見出しから 1 つを選ぶ。
- 除外の言葉は見出しにしか効かない。LLM がどんな冗談にするかまでは止められないので、オンにしたら「試しに作る」で何度か中身を確かめる。合わなければ `lines.newsPercent` を 0 にする。

## 置き場所(Redis)

- 環境変数 `REDIS_URL` があれば Redis に置く。なければ app のメモリに置く(再起動で消え、作り直す)。
- セリフはハッシュ `acs:lines` に置く。フィールドは `<メンバーの ID>:<状態>`、値は次の JSON である。

| 項目        | 内容                                                                       |
| ----------- | -------------------------------------------------------------------------- |
| `text`      | `{name}` を含むセリフ                                                      |
| `createdAt` | 作った時刻(ISO 8601)                                                       |
| `used`      | 読み上げに使った                                                           |
| `prompt`    | 作ったときの設定(モデル・指示・場面・長さ)の指紋。変わったら作り直す       |
| `audio`     | 音声を作ったときの声の設定と名前(`{ voice, name }`)。音声がなければ `null` |

- 音声(WAV)は `acs:lines:audio:<メンバーの ID>:<状態>` に置く。セリフより先に音声を書く。
- 1 つの音声は数百 KB(VOICEVOX の既定は 24 kHz・16 bit・モノラルで、5 秒なら約 240 KB)。20 人なら全部で十数 MB である。
- Redis は消えても作り直すだけなので、DB の退避には入れない。
- Bun の Redis クライアントの自動の再接続は使わない(あきらめるまで 30 秒ほど呼び出しを待たせるため)。呼ぶたびにつながっているかを見て、切れていればつなぎ直す。届かなければすぐ失敗させ、読み上げは「読み上げ」の文に戻す。
- 起動したときに作り置きを読めなければ、読めるまで `lines.retrySeconds` ごとに読み直す。その間は作らない。

## 読み上げるとき

キオスクの `applyStatus`(`apps/kiosk/src/pages/KioskPage.tsx`)は、`tts.enabled` がオンのとき、次のように読む。

1. その状態の「読み上げ」の文に名前を入れる。空なら何もしない(その状態は読み上げない)。
2. `lines.enabled` がオンなら `POST /api/lines/speak { memberId, status }` を呼び、返ってきた WAV を鳴らす。これがうまくいかなければ(サーバーに届かない、503 など)、1 の文を `POST /api/tts/speak` で読む。
3. `lines.enabled` がオフなら、これまでどおり 1 の文を `POST /api/tts/speak` で読む。

サーバー(`speak`)は次のように決める。

1. その人がいなければ 404。「読み上げ」の文が空の状態なら 204(読み上げない)。
2. `lines.enabled` がオンで、使えるセリフ(古くない)があれば、それを使う。
   - まだ使っていなければ「使った」にして、作り直す側に回す。
   - 置いておいた音声が今の声の設定と名前で作ったものなら、それを返す。
   - なければ、名前を入れたセリフをその場で VOICEVOX で音声にする。
   - 応答の `X-Line-Source` は `generated` になる。
3. 使えるセリフがなければ、「読み上げ」の文を音声にして返す(`X-Line-Source: template`)。

- 作り置きの音声は、tts モジュールのキャッシュ(`tts.cacheEntries`)に入れない(1 度しか読まないため)。「読み上げ」の文は、これまでどおりキャッシュする。

## LLM のサーバー(llama-server)

- イメージは `ghcr.io/ggml-org/llama.cpp:server-v1.1.0`(CPU 版)。CPU に合った計算の仕方を起動時に選ぶので、AVX2 のない i7-3770 でも動くはずである(本番機ではまだ確かめていない)。
- モデルを決めずに起動する(**ルーターモード**)。app が要求の `model` で使うモデルを選ぶと、llama-server がそのモデルを読み込んだ子のプロセスを立てる。
- 起動の引数は次のとおり。

| 引数                          | 意味                                                               |
| ----------------------------- | ------------------------------------------------------------------ |
| `--models-max 1`              | 読み込んでおくモデルは 1 つだけ                                    |
| `--sleep-idle-seconds 1800`   | 30 分使わなければモデルをメモリから下ろす                          |
| `--threads ${LLM_THREADS:-4}` | CPU のスレッド数(本番機の `/srv/acs/shared/.env` の `LLM_THREADS`) |
| `--ctx-size 2048`             | 文脈の長さ(指示・場面・話題・返事が収まる長さ)                     |
| `--parallel 1`                | 1 度に 1 つだけ作る                                                |

- 取得したモデルは環境変数 `LLAMA_CACHE`(`/models`、本番は `/srv/acs/shared/data/llm`)に置く。

**モデルの用意**(`service.ts` の `ensureModel`。作る前に毎回確かめる)

| `GET /models` のそのモデルの `status.value` | サーバーの扱い(設定画面の「LLM」の欄)                                    |
| ------------------------------------------- | ------------------------------------------------------------------------ |
| 一覧にない                                  | `POST /models { model }` で取得させる(取得しています)                    |
| `downloading`                               | 3 秒ごとに確かめ、進み具合(`progress` の合計)を知らせる                  |
| `incomplete`                                | もう一度 `POST /models` を送る(続きから取る)                             |
| `unloaded` で `failed`                      | 「モデルを使えません」と出し、作ってみる(作るときにもう一度読み込ませる) |
| そのほか(`loaded`・`unloaded`・`sleeping`)  | 使える                                                                   |
| 届かない                                    | 「応答しません」と出し、`lines.retrySeconds` 後に確かめ直す              |

- `/models` がない(404)サーバーは、1 つのモデルを指定して起動した llama-server とみなし、そのまま使う。
- `lines.model` を変えると、新しいモデルを取得してから使う。前のモデルは `data/llm` に残るので、要らなければ手で消す。

## 設定画面

設定 › 声と音 に「セリフの生成」(`lines.*`)と「話題」(`topics.*`)のページがある。

- **セリフの生成**の上の欄(`LinesPanel.tsx`)には次を出す。
  - いまの様子: 作っていない・LLM の用意を待っている・人がいるので待っている・作っている・全員分そろっている
  - 作り置きの数: 全部の数と、まだ使っていない数、使える数
  - 最後に作った時刻と最後の失敗
  - LLM とモデルの様子: 取得中は進み具合のバー
  - 置き場所: Redis か app のメモリか
  - 様子は `lines.status` のイベントで変わるたびに届く。
- **試しに作る**は、状態と名前(空なら一覧の最初の人)を選んで、保存してある設定で 1 つ作り、読み上げる。
  - できたセリフ、使えなかった理由と LLM が返したもの、かかった時間、渡した天気とニュースを出す。作ったものは置いておかない。
  - セリフを作る設定と読み上げがオンのときだけ使える。モデルを取得している途中は 503 を返す。
- **話題**の上の欄(`TopicsPanel.tsx`)は、いま LLM に渡せる天気の文と、使える見出し(先頭 8 件)・外した数・取れなかったフィードを出す。「今すぐ取り直す」で取り直す。

## モデルについて

- 既定のモデルは [LiquidAI/LFM2.5-1.2B-JP-202606-GGUF](https://huggingface.co/LiquidAI/LFM2.5-1.2B-JP-202606-GGUF) の Q4_K_M。LiquidAI の LFM Open License で配られている。使う前にライセンスの条件を確かめること。
- Hugging Face にある GGUF なら、`lines.model` を `持ち主/リポジトリ:量子化` の形で書けば使える。
