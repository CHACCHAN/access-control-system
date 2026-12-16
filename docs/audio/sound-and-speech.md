# 効果音と読み上げ

## 概要

キオスクが出す音は、ボタンや出来事に合わせて鳴る**効果音**と、状態を変えた人に声をかける**読み上げ**の 2 種類である。どちらもブラウザ(Chromium)の Web Audio で鳴らす。

- **効果音は音声ファイルを使わない。** `apps/kiosk/src/features/sound/synth.ts` が、正弦波・FM・ノイズと、その場で作った残響から毎回合成する。音量・高さ・明るさ・響きは設定の「効果音」で変えられ、設定画面でつまみを動かすとその値ですぐに鳴る。
- 鳴らす場面は、ボタンに書いた `data-sound` 属性(画面全体のクリックを拾って鳴らす)か、コードからの `sound.play("recognized")` のような呼び出しで決める。
- **読み上げは VOICEVOX Engine で作る。** キオスクはサーバーの `POST /api/tts/speak` に文を送り、サーバー(tts モジュール)が VOICEVOX に中継して WAV を返す。声・速さ・高さなどは設定の「読み上げ」で変える。
- 状態を変えたとき、設定 `tts.phrases`(状態ごとの文)の `{name}` をメンバーの名前に置き換えて読む。設定の「セリフの生成」をオンにすると、LLM で作り置きしたセリフを読む(→ [セリフの作り置き](lines.md))。

| ファイル                                                    | 役割                                                                                                 |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `apps/kiosk/src/features/sound/synth.ts`                    | 効果音の譜面(cue ごとの音)、音色、残響、音の経路(`SoundGraph`)                                       |
| `apps/kiosk/src/features/sound/sound.ts`                    | 効果音と読み上げの再生の窓口(`sound`)。AudioContext を持ち、自動再生の制限と設定画面の試し聞きを扱う |
| `apps/kiosk/src/features/sound/SoundBridge.tsx`             | 設定を `sound` に渡し、画面全体のクリックを拾って効果音を鳴らす                                      |
| `apps/kiosk/src/features/sound/speech.ts`                   | 文をサーバーに送って音声を受け取り、`sound.playVoice` で鳴らす                                       |
| `apps/kiosk/src/features/settings/fields/SpeakerSelect.tsx` | 設定画面の「声」の欄(話者とスタイルを選ぶ、試し聞き)                                                 |
| `apps/server/src/modules/tts/`                              | VOICEVOX への中継と、作った音声のキャッシュ                                                          |

## 効果音

### 音の経路

`SoundGraph`(`synth.ts`)は、最初に音を鳴らすときに 1 つだけ作り、以後は使い回す。1 音ごとに音源と左右の位置・残響への送りを作り、共通の経路につなぐ。

```mermaid
flowchart LR
  subgraph per["1 音ごとに作る"]
    SRC["音源と音量の包絡<br/>glass / bell / 息"] --> PAN["左右の位置<br/>StereoPannerNode"]
    PAN --> SEND["残響へ送る量<br/>GainNode"]
  end
  PAN --> DRY["乾いた音<br/>1 − 響きの量 × 0.3"]
  SEND --> HP["低音を切る<br/>ハイパス 280 Hz"]
  HP --> CONV["残響<br/>ConvolverNode"]
  CONV --> WET["響きの量 × 1.1"]
  DRY --> TONE["明るさ<br/>ローパス 1500 × 12^明るさ Hz"]
  WET --> TONE
  TONE --> MASTER["音量<br/>音量² × 1.5"]
  MASTER --> LIM["リミッター<br/>DynamicsCompressor"]
  LIM --> OUT["スピーカー"]
  VOICE["読み上げの音声<br/>AudioBufferSourceNode"] --> OUT
```

- **明るさ**: ローパスフィルター(Q 0.4)の遮断周波数を `1500 × 12^明るさ` Hz にする。設定 `sound.brightness`(音の明るさ)が 0 なら 1500 Hz、既定の 0.7 なら約 8.5 kHz、1 なら 18 kHz。下げるほど高い音が抑えられ、やわらかい音になる。残響もこのフィルターを通る。
- **響き**: 乾いた音は `1 − 響きの量 × 0.3`、残響は `響きの量 × 1.1` の大きさで混ぜる(設定 `sound.reverb`「響きの量」)。残響へ送る前に 280 Hz より低い音を切り、低音で響きが濁らないようにする。
- **音量**: 設定 `sound.volume`(音量)を 2 乗して 1.5 倍する。耳に聞こえる大きさに近づけるためで、1.5 倍はいちばん大きい音でリミッターに軽く当たる程度の値である。
- **リミッター**: しきい値 −10 dB、knee 8 dB、比 6、アタック 3 ミリ秒、リリース 0.3 秒。和音が重なって音が割れるのを防ぐ。
- 設定が変わったときは `configure` が各値を時定数 0.05 秒でなめらかに動かす(鳴っている音にぶつ切りの段差を作らない)。作った直後だけはすぐに値を入れる。
- 音が鳴り終わったら(いちばん最後に止まる音源の `onended`)、その音のために作った左右の位置と送りのノードを外す。
- 読み上げの音声はこの経路を通らず、直接スピーカーにつなぐ(後述)。

### 音色

音の高さは D5(587.33 Hz)を基準にし、譜面では D5 からの半音の数で書く(`toHz`)。設定 `sound.pitch`(音の高さ、−12〜12 半音)はすべての音をまとめて上げ下げする。16 kHz を超える部分音は鳴らさない。

| 音色    | 作り方                                                                                                                                                                                                                                                                               | 聞こえ方                                                      |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| glass   | 正弦波 3 つを、ガラスのような倍音の比 1 : 2.756 : 5.404 で重ねる。音量の比は 1 : 0.16 : 0.06、減衰の速さの比は 1 : 0.32 : 0.12 で、高い部分音ほど早く消える(打った瞬間だけ倍音が光る)。さらに基音より 4.5 Hz 高い正弦波を半分の音量で重ね、1 秒に 4.5 回のゆっくりしたうねりを付ける | 澄んだ「ティン」。小さく短く鳴らすと Mac の操作音のようになる |
| bell    | FM 合成。基音の 3.5 倍の周波数の変調波で、基音と基音 +2.2 Hz の 2 つの搬送波の周波数を揺らす。変調の深さは鳴り始めに最大(周波数の偏移が基音の 3.15 倍)で、`max(0.05 秒, 減衰の 20%)` で 1% まで指数的に下げる。変調しないオクターブ上の正弦波を小さく(0.08)足す                      | 鳴り始めだけ金属的な倍音が出て、すぐに純音へ溶ける鈴          |
| 息(air) | 白色ノイズ(左右で別、2 秒分を 1 度だけ作って使い回す)を Q 2.5 のバンドパスに通し、中心周波数を `from` から `to` へ指数的に滑らせる。長さの 55% で最大になり、長さの 1.4 倍の時刻で −60 dB まで下げる。左右の位置は中央、残響への送りは 0.85                                          | 「ふわっ」と立ち上がる息の音                                  |

音量の包絡は、アタック(glass は 1〜2 ミリ秒、bell は 4 ミリ秒)で最大まで直線で上げ、`decay` 秒で 1/1000(−60 dB)まで指数的に下げる。

**残響**(`impulseResponse`)は、録音したインパルス応答を使わず、その場でノイズから作る。左右で別のノイズにして広がりを出し、12 ミリ秒の先行遅延のあと、`exp(−6.9 t / 長さ)` で減衰させる(設定 `sound.reverbSeconds`「響きの長さ」で −60 dB になる)。ノイズには 1 次のローパスをかけ、その係数を時間とともに 0.9 から 0.15 へ下げるので、高い音から先に消える(広い部屋の響きに近い)。響きの長さが 0.01 秒より大きく変わったときだけ作り直す。

### 合図(cue)の一覧

cue は `synth.ts` の `CUES` に定義した 11 種類。譜面(`score`)の数字は D5 からの半音で、和音はリディアン(D の #4 = G#)を混ぜて少し浮いた響きにしている。複数の音は左から右へ並べて鳴らす(`spread`)。

| cue          | 音(音名)                                                                                                   | 音色と長さ          | 鳴る場所                                                                                                                                                                                                                                                                             |
| ------------ | ---------------------------------------------------------------------------------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `tap`        | D7 の 1 音                                                                                                 | glass、0.16 秒      | `data-sound` のないボタン・リンクを押したとき(`SoundBridge.tsx` の既定)。設定 `sound.tapEnabled` を切ると鳴らない                                                                                                                                                                    |
| `select`     | A6 → D7(0.055 秒間隔)                                                                                      | glass、0.75 秒      | 顔の登録で名前の一覧の行と、一覧にない名前の追加ボタンを押したとき(`MemberPicker.tsx` の `data-sound`)、名前の欄で Enter を押して 1 人に絞れた名前を選んだとき(`MemberPicker.tsx` の `sound.play`)、ほかの人と同じ顔のときの「このまま登録する」(`RegisterPage.tsx` の `data-sound`) |
| `back`       | D7 → A6(0.06 秒間隔)                                                                                       | glass、0.55 秒      | 本人確認の「ちがいます」(`ConfirmScene.tsx` の `data-sound`)、親指を下に向けて取り消したとき(`KioskPage.tsx` の `sound.play`)、顔の登録の「やめて戻る」「やめる」(`RegisterPage.tsx` の `data-sound`)                                                                                |
| `confirm`    | D5・A5・E6 の和音(0.014 秒ずつずらす)+ 0.1 秒後に F#6 → A6 → C#7                                           | bell 1.9 秒 + glass | 本人確認で状態のボタンを押したとき(`ConfirmScene.tsx` の `data-sound`)、手の形のカウントダウンが終わって状態が決まったとき(`KioskPage.tsx` の `sound.play`)、設定画面の効果音の試し聞き(`sound.ts`)                                                                                  |
| `recognized` | D5 → A5 → E6 → G#6 → C#7 の分散和音(0.085 秒間隔)+ 息(700 → 5200 Hz、0.6 秒)                               | bell、2.4 秒        | 顔が分かって本人確認の画面を出すとき(`KioskPage.tsx` の `onRecognized`)                                                                                                                                                                                                              |
| `begin`      | B5 → E6(0.08 秒間隔)+ 息(1200 → 3600 Hz、0.35 秒)                                                          | glass、0.8 秒       | 顔の登録の「撮影を始める」と「撮り直す」(`RegisterPage.tsx` の `data-sound`)、手の形のカウントダウンを始めたとき(`useGesture.ts` の `sound.play`)                                                                                                                                    |
| `shutter`    | D のペンタトニックの音階を 1 段ずつ上がる 1 音(D6, E6, F#6, A6, B6, D7, E7, F#7, A7, B7。最後の段で止まる) | glass、0.45 秒      | 顔の登録で 1 枚撮るたび(`RegisterPage.tsx`、1 枚目が D6)、手の形のカウントダウンの 1 秒ごと(`useGesture.ts`、最初の 1 秒後が E6)                                                                                                                                                     |
| `registered` | D5 → F#5 → A5 → C#6 → E6(0.035 秒間隔)+ 0.38 秒後に D7 → A7 + 息(500 → 7000 Hz、0.9 秒)                    | bell 3 秒 + glass   | 顔を保存できたとき(`RegisterPage.tsx` の `sound.play`)                                                                                                                                                                                                                               |
| `notice`     | A5 → F5(0.12 秒間隔)                                                                                       | bell、1.1 秒        | 撮った顔がほかの人として登録済みだったとき(`RegisterPage.tsx` の `sound.play`)                                                                                                                                                                                                       |
| `failed`     | D4・F4(0.012 秒ずらす)                                                                                     | bell、0.9 秒        | 顔を保存できなかったとき(`RegisterPage.tsx` の `sound.play`)                                                                                                                                                                                                                         |
| `remove`     | A6 → E6 → A5(0.075 秒間隔)                                                                                 | glass、0.8 秒       | 顔の登録で人を消す確認の「消す」(`RegisterPage.tsx` の `data-sound`)                                                                                                                                                                                                                 |

- 画面の文言(「ちがいます」「撮影を始める」など)は設定の初期値で、設定画面で変えられる(→ [設定](../settings/settings.md))。
- `data-sound` を書いていないボタン・リンクは `tap` になる。例: 待ち受けの「顔を登録」「設定」、設定画面のボタン、顔の登録の「この人を消す」と消す確認の「やめる」、声の「この声で聞く」。
- 手の形で状態を決めたときは、`begin`(カウントダウンの開始)→ `shutter`(1 秒ごと)→ `confirm`(確定)の順に鳴る(→ [ジェスチャー](../gesture/gesture-control.md))。

### 鳴らし方(`SoundBridge.tsx`)

`SoundBridge` は `apps/kiosk/src/app/App.tsx` で、ルーターの外側に 1 つだけ置く。どの画面でも次のように働く。

- 設定が読み込まれた・変わったときに、`sound.configure(settings.sound)` で効果音の設定を渡す。WebSocket で届いた変更もここで反映される。
- `document` の `click` を**捕捉段階**(`addEventListener(..., true)`)で受ける。画面側の処理(画面の切り替えなど)より先に鳴らすためである。
- クリックした要素から `closest("[data-sound], button, a[href], [role='button']")` で押せる要素を探す。無効(`:disabled`)なら鳴らさない。
- その要素の `data-sound` が `none` なら鳴らさない。cue の名前(`isCue`)なら `sound.play(cue)`。書いていないか、知らない名前なら `sound.tap()`(設定 `sound.tapEnabled` が有効なときだけ `tap` を鳴らす)。
- ボタンに書く例: `<button type="button" data-sound="confirm" onClick={...}>`。
- クリックで鳴らせない出来事(顔が分かった、保存できた、Enter で選んだなど)は、その処理の中で `sound.play("recognized")` のように直接呼ぶ。`shutter` のように音階を上がる cue は `sound.play("shutter", 段)` と段の番号を渡す。

### 自動再生の制限(`sound.ts`)

ブラウザは、画面に一度も触れていないページの音を止めておく(AudioContext が `suspended` で始まる)。`sound`(`SoundPlayer`)は次のように扱う。

- AudioContext(`latencyHint: "interactive"`)は、最初に音を鳴らそうとしたとき、または画面に触れたときに作る。
- `SoundBridge` は `pointerdown` と `keydown` を捕捉段階で受け、`sound.unlock()` で AudioContext を作って `resume()` する。触れた瞬間に制限を解き、そのクリックの音に間に合わせる。
- `sound.play()` は、AudioContext が動いていればすぐ鳴らす(0.005 秒後に予約)。止まっていれば `resume()` を試し、**200 ミリ秒以内に再開できたときだけ**鳴らす(`LATE_LIMIT_MS`)。それより遅れたら鳴らさない。古い出来事の音が、あとで画面に触れたときにまとめて鳴るのを防ぐためである。
- 設定 `sound.enabled`(効果音を鳴らす)が切ってあれば何もしない。
- 本番では Chromium を `--autoplay-policy=no-user-gesture-required` で起動し、触れる前から音が出るようにする予定である(未実装。→ [キオスクの運用](../system/kiosk-operations.md)、[設計方針](../overview/design-plan.md))。開発でふつうのブラウザを使うときは、ページを開いてから一度画面に触れるまで効果音が鳴らないことがある(顔が分かったときの `recognized` などは、触れる前だと捨てられる)。

### 設定画面での試し聞き

設定画面(`apps/kiosk/src/features/settings/SettingsPage.tsx`)で「効果音」の項目を変えると、保存する前にその値で鳴らしてみられる。

- `sound.*` のどれかを変える(初期値に戻すボタンを含む)と、効果音の全項目の下書き(変えた項目は新しい値、ほかは画面に出ている値)を `sound.preview()` に渡す。
- `preview()` は下書きを効果音のスキーマ(`settingsSections.sound.schema`)で検証し、不正なら何もしない。正しければ **220 ミリ秒**(`PREVIEW_DELAY_MS`)待ってから、下書きの値を当てはめて `confirm` を鳴らす。つまみを動かしている間は鳴らさず、止めたときに 1 回だけ鳴る。
- 試し聞きの間は、ほかの効果音も下書きの値で鳴る。設定画面を離れたとき・変更を取り消したとき・保存したあとは `sound.endPreview()` で保存されている値に戻す。
- 下書きで「効果音を鳴らす」を切ると、試し聞きも鳴らない。

## 読み上げ

### 全体の流れ

```mermaid
sequenceDiagram
  participant K as キオスク(KioskPage)
  participant P as speech.ts / sound.ts
  participant S as サーバー(tts モジュール)
  participant V as VOICEVOX Engine

  K->>K: 状態を選ぶ。tts.enabled なら tts.phrases の {name} を名前に置き換える
  K->>P: speak(文)
  K->>S: POST /api/attendance/:memberId(読み上げを待たずに送る)
  P->>S: POST /api/tts/speak { text }
  alt 同じ声・同じ文の音声を覚えている
    S-->>P: 覚えておいた WAV
  else 初めての文
    S->>V: POST /audio_query(text と speaker をクエリで渡す)
    V-->>S: 読み方(AudioQuery の JSON)
    S->>V: POST /synthesis?speaker=ID(速さ・音量・高さ・抑揚を当てはめた AudioQuery)
    V-->>S: WAV
    S-->>P: WAV(audio/wav)
  end
  P->>P: decodeAudioData。前の読み上げを止めて鳴らす
```

### VOICEVOX Engine

- 読み上げは VOICEVOX Engine の公式コンテナ(CPU 版)で作る。開発環境では `.devcontainer/compose.yaml` の `voicevox` サービス(`voicevox/voicevox_engine:cpu-0.26.2`)が動き、ホストにはポートを公開していない。
- サーバーが VOICEVOX を呼ぶ URL は環境変数 `VOICEVOX_URL`(既定 `http://localhost:50021`、devcontainer では `http://voicevox:50021`)。末尾の `/` は取り除いて使う(→ [サーバーのモジュール](../server/modules.md) の環境変数の節)。
- キオスク(ブラウザ)は VOICEVOX を直接呼ばない。必ずサーバーの `/api/tts/*` を通す。

### サーバー(`apps/server/src/modules/tts/`)

**声の一覧**(`speakers()`、`GET /api/tts/speakers`)

- VOICEVOX の `GET /speakers` を呼ぶ。応答は話者ごとにスタイル(ノーマル、ささやきなど)の配列を持つ。
- スタイルの `type` が `talk` か `streaming_talk`、または `type` がないものだけを残す。歌声(`sing` など)は読み上げに使えないので外す。
- 話者とスタイルの組を 1 件にして、`{ id: スタイル ID, name: 話者の名前, style: スタイルの名前 }`(`TtsSpeaker`)の配列で返す。並びは VOICEVOX のまま。設定 `tts.speaker` に入れるのはこの `id` である。

**音声を作る**(`synthesize(text, voice?)`、`POST /api/tts/speak`)

1. 使う値を決める。`voice` で渡された項目(`speaker`、`speedScale`、`volumeScale`、`pitchScale`、`intonationScale`)はそれを、渡されていない項目は設定 `tts.*` の今の値を使う。
2. キャッシュを見る。キーは「決まった 5 つの値と文」の組(`JSON.stringify([voice, text])`)。あれば VOICEVOX を呼ばずにそれを返す。見る前に、覚えている数が設定 `tts.cacheEntries` を超えていれば古いものから捨てる(0 なら全部捨てるので、覚えていた音声も使わない)。
3. `POST /audio_query?text=<文>&speaker=<ID>` で読み方(アクセント句・各種の値を含む JSON)を作る。
4. その JSON に `speedScale`・`volumeScale`・`pitchScale`・`intonationScale` を上書きし、`POST /synthesis?speaker=<ID>`(`Content-Type: application/json`、`Accept: audio/wav`)で WAV にする。サンプリングレートなど、ほかの値は VOICEVOX が返したまま使う。
5. 設定 `tts.cacheEntries`(覚えておく音声の数)が 1 以上なら、できた WAV を覚える。上限を超えたら古いものから捨てる。

- **キャッシュ**はサーバーのメモリの `Map` で、使ったものを新しい側へ移す(LRU)。状態ごとの文は名前で変わるので、メンバー×状態の数だけたまる。サーバーを再起動すると消える。設定 `tts.cacheEntries` を下げて保存すると、`settings.changed` を受けてその場で古いものから捨てる(次の読み上げを待たずにメモリを空ける)。
- **時間切れ**: 設定 `tts.timeoutSeconds`(音声ができるのを待つ時間、既定 15 秒)は 1 回の要求全体の締め切りである(`AbortSignal.timeout` を 1 つ作り、`/audio_query` と `/synthesis` の両方に渡す)。2 つを合わせてこの時間を超えたら打ち切る。本文を受け取っている途中で過ぎた場合も同じ。`GET /api/tts/speakers` も同じ時間で打ち切る。
- **届かないとき**: 接続できないときは `TtsUnavailableError("VOICEVOX に接続できません: <理由>")`、時間切れは `TtsUnavailableError("VOICEVOX が <秒> 秒以内に音声を返しませんでした")`、VOICEVOX が 2xx 以外を返したら `TtsUnavailableError("VOICEVOX がエラーを返しました (HTTP <状態コード>) <本文の先頭 200 文字>")` にする。ルートはどちらも 503 `{ "error": "<メッセージ>" }` で返す(→ [HTTP API と WebSocket](../api/http-api.md))。
- サーバーは設定 `tts.enabled` を見ない。読み上げを切っているときに呼ばないのはキオスクの役目である。

### 状態を変えたときの読み上げ

`apps/kiosk/src/pages/KioskPage.tsx` の `applyStatus` が、本人確認の画面で状態が選ばれたとき(ボタンでも手の形でも)に次を行う。

1. 本人確認の画面を閉じる。
2. 設定 `tts.enabled`(読み上げを使う)が有効なら、設定 `tts.phrases`(状態ごとの文)から**新しい状態**の文を取り、`{name}` をメンバーの名前に置き換える(`fill`。`packages/contracts/src/text.ts` にあり、サーバーと共有する。知らない `{...}` はそのまま残る)。前後の空白を除いて空でなければ読み上げる。終わりは待たない。失敗したら `[tts] 読み上げられませんでした` を `console.warn` に出すだけで、画面には出さない。
   - 設定 `lines.enabled`(セリフを作る)がオフなら、その文で `speak(文, 声)` を呼ぶ。声は、キャラクタを出していて、切り替えのルールで選んだモデルの「このモデルの声を使う」がオンならそのモデルの声、ほかは「読み上げ」の声(`characterVoice`。→ [キャラクタ](../character/character.md) の「モデルごとの声」)。
   - オンなら `POST /api/lines/speak` で作り置きのセリフの音声を受け取って鳴らす(作り置きがなければ、サーバーがその文を読んだ音声を返す)。サーバーに頼めなかったら `speak(文, 声)` を呼ぶ(→ [セリフの作り置き](lines.md))。
3. `POST /api/attendance/:memberId` で状態を変える。

| 状態            | 設定(`tts.phrases` の中の項目) | 初期値                           |
| --------------- | ------------------------------ | -------------------------------- |
| 在室(`present`) | 在室                           | `{name}さん、こんにちは`         |
| 外出(`away`)    | 外出                           | `{name}さん、いってらっしゃい`   |
| 帰宅(`left`)    | 帰宅                           | `{name}さん、おつかれさまでした` |

- 文を空にすると、その状態では読み上げない。
- 読み上げはサーバーが状態を変え終わるのを待たずに始まる。
- 読み上げの API は 1 回に 200 文字までしか受け付けない(`ttsSpeakSchema`)。名前を入れた文が 200 文字を超えると読み上げられない。

### キオスクでの再生

- `speech.ts` の `speak(text, voice?)` は、前後の空白を除き、`TTS_TEXT_MAX_LENGTH`(200 文字)を超えた分を切ってから `api.tts.speak.$post({ json: { text, voice } })` を呼ぶ(`{name}` を名前に置き換えると、設定で書ける上限を超えることがあるため)。空なら何もしない。応答が 2xx でなければ、本文の `error` からメッセージを作って例外を投げる。`error` は 503 では文字列、入力が合わないときの 400 では zod のエラーのオブジェクトなので、後者は中の各メッセージをつなぐ(`[object Object]` と出さないため)。2xx なら WAV を `sound.playVoice()` に渡し、鳴らし始めたら解決する。
- `sound.playVoice()` は、AudioContext がなければ作り、止まっていれば `resume()` を頼む(待たない)。WAV を `decodeAudioData` で読み、前の読み上げが鳴っていれば止めてから、`AudioBufferSourceNode` を直接スピーカー(`context.destination`)につないで鳴らす。読み上げは同時に 1 つだけである。
- 読み上げは効果音の経路(明るさ・残響・音量・リミッター)を通らない。**効果音の音量や「効果音を鳴らす」は読み上げに効かない。** 読み上げの大きさは設定 `tts.volumeScale`(音量)で変える。
- 効果音と違い、遅れたら鳴らさないという制限はない。AudioContext が止まっていたときは、再開したときに鳴る。

### 設定画面での声の選び方

設定画面の「読み上げ」の「声」(`tts.speaker`)は、スキーマの `ui: "ttsSpeaker"` によって `SpeakerSelect.tsx` で表示する。

- 欄を出したときに `GET /api/tts/speakers` で声の一覧を読む。
- 読めたら、上の段に話者の名前、下の段に選んだ話者のスタイルを並べる。話者を選ぶとその話者の最初のスタイルが入り、スタイルを選ぶとそのスタイルの ID が入る。今の ID が一覧にないときは「いまの ID(…)は VOICEVOX の一覧にありません。上から選び直してください」と出す。
- 読み込み中と、VOICEVOX に届かないとき(503 など)は、理由を出したうえで **スタイル ID を数値で直接入れる欄**を出す。VOICEVOX が止まっていても声を設定できる。
- 「この声で聞く」を押すと、設定 `tts.previewText`(試し聞きの文)を、選んでいる声と、画面で編集中の `tts.speedScale`・`tts.volumeScale`・`tts.pitchScale`・`tts.intonationScale` の値で読む(`speak(文, voice)`)。保存する前の値で試せる。編集中の値が範囲外なら、声だけを指定して残りは保存されている値で読む。作っている間は「声を作っています」、失敗したら理由をボタンの横に出す。
- 試し聞きは `tts.enabled` が切ってあっても鳴る。

## 設定

関係する設定だけを挙げる。全項目の一覧は [設定](../settings/settings.md) にある。

### 効果音(`sound`)

| キー                  | 設定画面の名前         | 初期値 | 範囲・単位   | 内容                                                 |
| --------------------- | ---------------------- | ------ | ------------ | ---------------------------------------------------- |
| `sound.enabled`       | 効果音を鳴らす         | `true` | —            | 切るとすべての効果音を鳴らさない(読み上げは鳴る)     |
| `sound.volume`        | 音量                   | `0.6`  | 0〜1         | 2 乗して 1.5 倍した値が全体の音量になる              |
| `sound.tapEnabled`    | ボタンに触れたときの音 | `true` | —            | `tap` だけを切る。ほかの cue は鳴る                  |
| `sound.pitch`         | 音の高さ               | `0`    | −12〜12 半音 | すべての音を半音ずつ上げ下げする。12 で 1 オクターブ |
| `sound.brightness`    | 音の明るさ             | `0.7`  | 0〜1         | ローパスの遮断周波数(1500〜18000 Hz)                 |
| `sound.reverb`        | 響きの量               | `0.5`  | 0〜1         | 乾いた音と残響の混ぜ具合                             |
| `sound.reverbSeconds` | 響きの長さ             | `3.2`  | 0.5〜8 秒    | 残響が −60 dB になるまでの時間                       |

### 読み上げ(`tts`)

| キー                  | 設定画面の名前           | 初期値                                                                                                      | 範囲・単位            | 内容                                                                                                                                         |
| --------------------- | ------------------------ | ----------------------------------------------------------------------------------------------------------- | --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `tts.enabled`         | 読み上げを使う           | `true`                                                                                                      | —                     | 切ると状態を変えたときに読み上げない(キオスクが見る)                                                                                         |
| `tts.speaker`         | 声                       | `3`                                                                                                         | 0 以上の整数          | VOICEVOX のスタイル ID。3 は「ずんだもん(ノーマル)」                                                                                         |
| `tts.speedScale`      | 話す速さ                 | `1`                                                                                                         | 0.5〜2                | VOICEVOX の `speedScale`                                                                                                                     |
| `tts.volumeScale`     | 音量                     | `1`                                                                                                         | 0〜2                  | VOICEVOX の `volumeScale`。読み上げの大きさはこれで変える                                                                                    |
| `tts.pitchScale`      | 声の高さ                 | `0`                                                                                                         | −0.15〜0.15           | VOICEVOX の `pitchScale`                                                                                                                     |
| `tts.intonationScale` | 抑揚                     | `1`                                                                                                         | 0〜2                  | VOICEVOX の `intonationScale`。下げると平らに、上げると表情豊かに読む                                                                        |
| `tts.phrases`         | 状態ごとの文             | 在室 `{name}さん、こんにちは` / 外出 `{name}さん、いってらっしゃい` / 帰宅 `{name}さん、おつかれさまでした` | それぞれ 200 文字まで | `{name}` はメンバーの名前に置き換わる。3 つで 1 項目として保存する。上限は `POST /api/tts/speak` の `text` と同じ定数(`TTS_TEXT_MAX_LENGTH`) |
| `tts.previewText`     | 試し聞きの文             | `こんにちは。今日もよろしくお願いします`                                                                    | 200 文字まで          | 設定画面の「この声で聞く」で読む文                                                                                                           |
| `tts.timeoutSeconds`  | 音声ができるのを待つ時間 | `15`                                                                                                        | 1〜60 秒              | 1 回の読み上げ(`audio_query` と `synthesis` を合わせて)の上限                                                                                |
| `tts.cacheEntries`    | 覚えておく音声の数       | `300`                                                                                                       | 0〜2000               | サーバーのメモリに覚えておく音声の数。0 で覚えない                                                                                           |

`tts.speaker` から `tts.intonationScale` までの 5 つは、`POST /api/tts/speak` の `voice` で 1 回だけ差し替えられる(`ttsVoiceSchema`)。

## 関連文書

- [HTTP API と WebSocket](../api/http-api.md): `/api/tts/speakers` と `/api/tts/speak`
- [サーバーのモジュール](../server/modules.md): tts モジュールと環境変数
- [設定](../settings/settings.md): 設定の仕組みと全項目の一覧
- [画面仕様](../ui/screens.md): ボタンの並びと画面の切り替え
- [ジェスチャー](../gesture/gesture-control.md): カウントダウンの音
- [顔の登録](../face-auth/face-registration.md): 撮影と保存の音
- [キオスクの運用](../system/kiosk-operations.md): Chromium の自動再生の設定
