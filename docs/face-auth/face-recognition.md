# 顔認識と本人確認

## 概要

カメラの映像を一定の間隔でブラウザの Web Worker に渡し、顔の検出・106 点ランドマーク・顔ベクトル(512 次元)を求め、サーバーから受け取った登録済みの顔ベクトルの一覧(以下、ギャラリー)と 1 対 N で照合する。同じ人と続けて一致したら本人確認の画面(「顔が分かりました ◯◯ さんですか」)を出し、ボタンか手の形で選ばれた在室状態をサーバーへ送る。

照合はすべてキオスク(ブラウザ)の中で行う。サーバーは顔ベクトルの保存とギャラリーの配布、在室状態の記録だけを受け持ち、カメラの画像は受け取らない。旧実装では Rust 側が推論と照合をしていたが、ACS2.0 では onnxruntime-web(WASM)で同じモデルを動かしている。

この文書は、顔に固有の前処理・後処理と、照合の結果から本人確認の画面を開け閉めする決まりを扱う。次のことはほかの文書にある。

- Worker の起動、onnxruntime-web の設定、モデルの取得と配信、スレッド数: [ブラウザ内推論](../vision/inference.md)
- 手の形の判定とカウントダウン: [ジェスチャー](../gesture/gesture-control.md)
- 顔ベクトルの撮り方と保存: [顔の登録](face-registration.md)
- カメラの取得と青焼きの表示: [カメラの取得と青焼き表示](../camera/camera-capture.md)
- 状態を変えたときの読み上げと効果音: [効果音と読み上げ](../audio/sound-and-speech.md)
- 画面の見た目と配置: [画面仕様](../ui/screens.md)

### コードの場所

| 場所                                                    | 役割                                                                                |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `packages/vision/src/scrfd.ts`                          | SCRFD(顔検出)の前処理と後処理                                                       |
| `packages/vision/src/landmarks.ts`                      | 106 点ランドマークと、位置合わせの 5 点                                             |
| `packages/vision/src/arcface.ts`                        | ArcFace の入力の切り出しと、長さ 1 へのそろえ(L2 正規化)                            |
| `packages/vision/src/geometry.ts` / `image.ts`          | 相似変換・NMS・アフィン変換での切り出し                                             |
| `packages/vision/src/match.ts`                          | 照合(`matchFace` / `pickMatch`)と顔の向き(`faceTurn`)                               |
| `packages/vision/src/engine.ts`                         | onnxruntime-web で 3 つのモデルを動かす `FaceEngine`                                |
| `packages/vision/src/vision.test.ts`                    | 上の純粋な関数のテスト(`bun test`)                                                  |
| `apps/kiosk/src/features/vision/face.worker.ts`         | 1 コマ分の解析(`analyze`)                                                           |
| `apps/kiosk/src/features/vision/protocol.ts`            | Worker とやり取りするメッセージと解析結果の型                                       |
| `apps/kiosk/src/features/vision/VisionProvider.tsx`     | Worker を 1 つ動かし、解析を 1 つずつ順に頼む。解析の既定のオプションを設定から作る |
| `apps/kiosk/src/features/vision/useFaceLoop.ts`         | 一定の間隔で解析を回すフック                                                        |
| `apps/kiosk/src/features/vision/FaceOverlay.tsx`        | 映像の上に顔の枠(と点)を重ねる                                                      |
| `apps/kiosk/src/features/recognition/useRecognition.ts` | 照合の結果から `Sighting` を作り、連続一致・呼ばない時間・立ち去りを判断する        |
| `apps/kiosk/src/features/recognition/tracker.ts`        | 連続一致の回数と呼ばない時間の数え方(純粋な関数。`tracker.test.ts` でテスト)        |
| `apps/kiosk/src/features/confirm/FollowCamera.tsx`      | 本人確認の画面のカメラ。顔に寄せて、なめらかに追う                                  |
| `apps/kiosk/src/features/confirm/follow.ts`             | 顔を追うときの中心と、なめらかに近づける計算(`follow.test.ts` でテスト)             |
| `apps/kiosk/src/features/members/MembersProvider.tsx`   | メンバーの一覧とギャラリーを持ち、サーバーでの変更を反映する                        |
| `apps/kiosk/src/pages/KioskPage.tsx`                    | 本人確認を開く・閉じる、状態をサーバーへ送る                                        |
| `apps/kiosk/src/features/confirm/ConfirmScene.tsx`      | 本人確認の画面                                                                      |
| `apps/kiosk/src/features/scanner/ScannerPanel.tsx`      | 待ち受けのカメラ映像とキャプション                                                  |
| `apps/kiosk/src/shared/hooks/usePausableTimeout.ts`     | 一時停止できるタイマー(本人確認の時間切れに使う)                                    |
| `apps/kiosk/src/shared/TimeGauge.tsx`                   | 自動で進むものの残り時間を示す線                                                    |
| `apps/server/src/modules/face/`                         | 顔ベクトルの保存とギャラリーの配布                                                  |
| `apps/server/src/modules/attendance/`                   | 在室状態の変更と履歴                                                                |
| `packages/contracts/src/members.ts`                     | 顔ベクトル・顔の登録・状態変更の zod スキーマ                                       |

## 全体の流れ

```mermaid
sequenceDiagram
  participant L as useFaceLoop
  participant V as VisionProvider
  participant W as face.worker.ts
  participant R as useRecognition
  participant K as KioskPage
  participant S as サーバー

  loop recognition.intervalMs ごと(前の解析が終わってから)
    L->>V: analyze(video, options)
    V->>W: いまの 1 コマを ImageBitmap にして渡す
    W->>W: 検出 → ランドマーク → 顔ベクトル
    W-->>V: AnalyzeResult
    V-->>L: 結果
    L->>R: onResult(結果)
    R->>R: pickMatch で照合し、Sighting と連続一致の回数を更新
  end
  R->>K: onRecognized(member)
  K->>K: 本人確認の画面を出す(効果音 recognized)
  Note over K: ボタンか手の形で状態が選ばれる
  K->>K: 画面を閉じ、その人を呼ばない時間にする
  K->>S: POST /api/attendance/:memberId
  S-->>K: WebSocket で members.changed(一覧ごと)
```

## 解析の周期

`KioskPage` が `useRecognition` を通して `useFaceLoop` を動かす。カメラの状態が `live` で、Worker の準備ができている(`VisionState` が `ready`)間だけ回る。

- 解析を始めてから次の解析を始めるまでの間隔は `recognition.intervalMs`(既定 400 ミリ秒)。解析にそれより長くかかったときは、終わりしだい次を始める。前の解析が終わるまで次は頼まないので、重いときに解析が積み上がることはない。
- 本人確認の画面を出していて手の形も判定している間は、`recognition.intervalMs` と `gesture.pollIntervalMs`(既定 700 ミリ秒)の短いほうで回す。既定値のままなら 400 ミリ秒のまま変わらない。
- 待ち受けの画面が解析に渡すオプションは次のとおり(`VisionProvider` が設定から作る既定値に、`useRecognition` が `embed` と `hands` を上書きする)。

| オプション          | 値                                                                                            | 意味                                                                             |
| ------------------- | --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `inputSize`         | `vision.detectionSize`                                                                        | 顔検出の入力の大きさ(px)                                                         |
| `scoreThreshold`    | `vision.detectionScore`                                                                       | 顔とみなす確からしさ                                                             |
| `minFaceWidthRatio` | `recognition.minFaceWidthRatio`                                                               | これより小さい顔はランドマークと顔ベクトルを求めない                             |
| `embed`             | ギャラリーに 1 人以上いるとき `true`                                                          | 顔ベクトルを求めるか。だれも登録されていなければ照合しても一致しないので求めない |
| `maxFaces`          | `recognition.maxFaces`                                                                        | 顔ベクトルまで求める顔の数(大きい順)                                             |
| `hands`             | 本人確認の画面を出していて、`gesture.enabled` が有効で、手のモデルを読み込めているとき `true` | 手の形も判定するか                                                               |

設定画面で保存した値は、次の解析から使われる(読み込み直しは要らない)。ただし `vision.threads` を変えたときは Worker を作り直す([ブラウザ内推論](../vision/inference.md))。

## Worker での顔の処理

`face.worker.ts` の `analyze` が 1 コマ分を処理する。受け取った ImageBitmap を OffscreenCanvas に描いて RGBA の画素を取り出し、次の順に処理する。

```mermaid
flowchart TD
  frame["ImageBitmap を OffscreenCanvas に描き、RGBA の画素にする"] --> det["SCRFD(det_10g)で顔を探す<br>確からしさ vision.detectionScore 以上、IoU 0.4 で NMS"]
  det --> sort["見つけた顔を、矩形の面積の大きい順に並べる"]
  sort --> pick{"詳しく調べる顔か<br>1 番目は必ず調べる<br>2 番目からは、近い・embed・maxFaces 未満のときだけ"}
  pick -- "いいえ" --> stop["残りの顔は調べない"]
  pick -- "はい" --> near{"近いか<br>顔の幅 / 映像の幅 ≥ recognition.minFaceWidthRatio"}
  near -- "いいえ" --> far["SCRFD の 5 点のまま<br>ランドマーク・顔ベクトルなし"]
  near -- "はい" --> lmk["2d106det で 106 点を求め、<br>位置合わせの 5 点を作る<br>(外れていたら SCRFD の 5 点)"]
  lmk --> emb{"embed?"}
  emb -- "はい" --> arc["ArcFace(w600k_r50)で 512 次元<br>→ 長さ 1 にそろえる"]
  emb -- "いいえ" --> turn
  arc --> turn["5 点から顔の向き(turn)を求める"]
  far --> turn
  turn --> next["次の顔へ"]
  next --> pick
```

いちばん大きい顔(カメラにいちばん近い人)は、小さくても必ず結果に入れる(`primary`)。2 番目からは、近くて顔ベクトルを求める顔だけを `maxFaces` 個まで入れる(`others`)。並びは矩形の面積で決めるが、「近いか」の判定は顔の幅で行う。

### 顔検出(SCRFD `det_10g`)

insightface の `scrfd.py` に合わせている(`packages/vision/src/scrfd.ts`)。

- **入力**: 縦横の比を保ったまま、映像全体が `vision.detectionSize` × `vision.detectionSize`(320 / 480 / 640 px、既定 320)に収まるよう縮め、左上に寄せて置く。余った部分は 0 で埋める。画素は `(x − 127.5) / 128`、RGB、NCHW。キオスクのカメラは既定で 640 × 480 を要求している(`camera.resolution`)ので、既定の 320 では映像が 320 × 240 に縮み、下半分が埋め草になる。
- **出力**: 9 本(確からしさ・矩形・5 点のキーポイントを、それぞれ stride 8 / 16 / 32 の順に)。本数が 9 でなければエラーにする。
- **デコード**: 1 つのセルにアンカーが 2 つあり、アンカーの位置はセルの左上 × stride。矩形と 5 点はアンカーからの距離 × stride で表されているので、これを足し引きしてから縮めた倍率で割り、元の映像の座標に戻す。確からしさが `vision.detectionScore`(既定 0.5)未満のものは捨てる。
- **間引き**: 確からしさの高い順に並べ、すでに残した候補との IoU が 0.4(`DETECTION_NMS_THRESHOLD`、insightface の既定値)以上のものを捨てる。
- 5 点は左目・右目・鼻・口の左端・口の右端(画像の上での左右)。

`det_10g` は 640 px の入力を前提に出力の形が書かれているので、ほかの大きさで動かすと onnxruntime が警告を出す。結果は正しいので、ログはエラーだけを出す設定にしている(`engine.ts` の `logSeverityLevel: 3`)。

### ランドマークと位置合わせ(`2d106det`)

insightface の `landmark.py` に合わせている(`packages/vision/src/landmarks.ts`)。SCRFD の 5 点より正確に位置を合わせるために使う。

- **切り出し**: 顔の矩形の長いほうの辺 × 1.5 の正方形を、矩形の中心が入力の中心に来るように 192 × 192 に縮める(回転はしない)。画素は 0〜255 のまま、RGB、NCHW。矩形の幅か高さが 1 px 以下なら求めない。
- **出力**: [-1, 1] で表した 106 点。切り出しの逆変換で元の映像の座標に戻す。
- **位置合わせの 5 点**: 106 点から、左目(33〜42 番の平均)・右目(87〜96 番の平均)・鼻先(86 番)・口の左端(52 番)・口の右端(61 番)を作る。どれかが数値でないか、顔の矩形から「長いほうの辺の半分」より外にはみ出していれば失敗とみなし、SCRFD の 5 点を使う(`FaceEngine.alignmentPoints`)。

### 顔ベクトル(ArcFace `w600k_r50`)

insightface の `face_align.py` と `arcface_onnx.py` に合わせている(`packages/vision/src/arcface.ts`)。

- **切り出し**: 位置合わせの 5 点を、112 × 112 の中の決まった位置(`ARCFACE_DST`)に重ねる相似変換(回転・拡大・平行移動)を最小二乗で求め(`estimateSimilarity`。skimage の `SimilarityTransform` と同じ結果)、その変換で切り出す。画素は `(x − 127.5) / 127.5`、RGB、NCHW。
- **出力**: 512 次元。次元が違えばエラーにする。長さ 1 にそろえて返す(`l2normalize`)。これにより、照合のコサイン類似度が内積だけで求まる。
- **切り出しの細部**: 出力の各画素から逆変換で元の画素をバイリニアで引き、範囲外は 0 にし、いったん 0〜255 の整数に切り捨ててから正規化する(`packages/vision/src/image.ts` の `warpToTensor`)。旧実装(Rust)の `warp_affine` と同じ手順にして、上流にある顔ベクトルと同じ前処理になるようにしている。

**ArcFace のモデルは替えられない。** 上流にある顔ベクトルは `w600k_r50` で作られているので、別のモデルにすると全員の顔を撮り直すことになる(`packages/contracts/src/vision.ts` の `FACE_MODELS`)。

### 顔の向き(`faceTurn`)

位置合わせの 5 点のうち両目と鼻から、顔が横を向いている度合いを求める(`packages/vision/src/match.ts`)。鼻が両目の中点からどれだけずれているかを、両目を結ぶ向きに沿った成分だけで測り、目の間隔で割る。正面なら 0、大きく横を向くと 0.5 を超える。首をかしげても(両目を結ぶ線が傾いても)値は変わらない。上下の向きは測らない。待ち受けでは使わず、[顔の登録](face-registration.md)で「正面を向いているか」の判定に使う。

### 解析の結果(`AnalyzeResult`)

| 項目               | 内容                                                                    |
| ------------------ | ----------------------------------------------------------------------- |
| `width` / `height` | 映像の大きさ                                                            |
| `faces`            | 見つけたすべての顔(矩形・確からしさ・SCRFD の 5 点)。確からしさの高い順 |
| `primary`          | いちばん大きい顔の詳しい結果。顔がなければ `null`                       |
| `others`           | 2 番目以降で、顔ベクトルまで求めた顔(大きい順)                          |
| `hand`             | いちばん確からしい手。判定しなかった・見つからなかったときは `null`     |
| `ms`               | 解析にかかった時間(ミリ秒)                                              |

`primary` と `others` の各要素(`PrimaryFace`)は、`bbox`・`score`・`kps`(位置合わせの 5 点)に加えて、`widthRatio`(映像の幅に対する顔の幅)・`turn`(顔の向き)・`landmarks`(106 点。小さい顔は `null`)・`embedding`(長さ 1 の顔ベクトル。求めなかったときは `null`)を持つ。顔ベクトルの配列は、Worker から画面へコピーせずに移して(transfer)返す。

## 照合(`packages/vision/src/match.ts`)

### `matchFace`: 1 つの顔を全員と比べる

1 つの顔ベクトルを、ギャラリーの全員と比べる。顔ベクトルはどちらも長さ 1 なので、内積がそのままコサイン類似度になる。

1. **メンバーごとの類似度**: 1 人が複数の顔(登録の画面で撮った枚数分)を持つときは、いちばん似ている顔との類似度をその人の類似度にする。顔を 1 つも持たない人は飛ばす。
2. **1 位と 2 位**: 類似度のいちばん高い人(1 位)と、2 番目に高い**別の人**の類似度(2 位)を求める。
3. **判定**: 1 位の類似度が `recognition.matchThreshold`(既定 0.5)以上で、かつ 1 位と 2 位の差が `recognition.matchMargin`(既定 0.05)以上なら、1 位の人と一致したとみなす。登録が 1 人だけのときは 2 位がいないので、差は見ない。ギャラリーが空なら一致しない。

結果(`MatchResult`)には、一致とみなした人(`memberId`、基準に届かなければ `null`)のほかに、1 位の人(`bestId`)・その類似度(`score`)・2 位の類似度(`second`)が入る。

2 位との差を見るのは、似た顔の人が 2 人登録されているときに、どちらとも言い切れない顔をどちらかに決めつけないためである。同じ人が別の名前で 2 回登録されていると、その人の顔はいつも 2 人の間で差がつかず、だれとも一致しなくなる(登録の画面の重複確認はこれを防ぐためにある)。

### `pickMatch`: 何人か映っているときに、呼ぶ顔を選ぶ

`useRecognition` が呼ぶのはこちらである。大きい順に並んだ顔(`primary`、`others` の順)と、いま呼ばない人の集合(`held`)を受け取る。

1. ギャラリーから `held` の人を外したもの(呼んでよい人)を作る。
2. 顔を大きい順に 1 つずつ `matchFace` で呼んでよい人と比べ、最初に一致した顔とその人を返す(`found`)。顔ベクトルのない顔は飛ばす。
3. どの顔も一致せず、`held` が空でなければ、いちばん大きい顔を**外す前の**ギャラリー全体と比べる(このときは表示のためだけなので、2 位との差は見ない)。1 位が `held` の人で類似度が閾値以上なら、その人を `primaryHeld` として返す。「呼ばない時間の人が映っているだけ」と画面に出すために使う。

呼ばない人を「一致しても無視する」のではなく「照合の相手から外す」ことで、次の 2 つができる。

- 呼ばない人がいちばん手前に映っていても、後ろの人の顔で一致を探せる。
- 呼ばない人に間違われていた顔が、外したあとの照合で本当の人と一致できる。たとえば A と 0.96、C と 0.94 で差が足りずだれとも一致しなかった顔は、A を外すと C と一致する(`vision.test.ts` の例)。

裏を返すと、呼ばない時間の人自身の顔も、残りの人と比べられる。その人の顔が別のだれかと閾値以上に似ていて、2 位との差も足りていれば、その別の人として呼ばれる。状態を入れた直後に別の人の名前で呼ばれることが続くなら、`recognition.matchThreshold` を上げる。

## 照合結果の扱い(`useRecognition`)

### 映っている顔の様子(`Sighting`)

解析の結果が届くたびに、`pickMatch` の結果といちばん大きい顔から、次の 5 つのどれかを決める。上の行ほど優先する。

| `kind`    | 条件                                                                              | 待ち受けのキャプション              | 顔の枠           |
| --------- | --------------------------------------------------------------------------------- | ----------------------------------- | ---------------- |
| `match`   | 大きい順に照合して、呼んでよい人と一致した顔がある                                | `kioskText.scanning`                | 一致した顔       |
| `far`     | いちばん大きい顔に顔ベクトルがなく、その幅が `recognition.minFaceWidthRatio` 未満 | `kioskText.scanning`                | いちばん大きい顔 |
| `held`    | いちばん大きい顔が、呼ばない時間の人と一致する(`primaryHeld`)                     | `kioskText.heldFace` と残り時間の線 | いちばん大きい顔 |
| `unknown` | 顔は近いが、上のどれにも当たらない(ギャラリーが空のときを含む)                    | `kioskText.unknownFace`             | いちばん大きい顔 |
| `none`    | 顔が 1 つも見つからない                                                           | `kioskText.scanning`                | なし             |

`match` は「一致した」というだけで、まだ本人確認の画面は出さない。次の連続一致の回数が足りたときに出す。

### 連続一致と、本人確認の画面を開く判断

1 回の解析の結果ごとに、次の順で判断する。

```mermaid
flowchart TD
  r["解析の結果が届く"] --> h["期限の切れた hold を消し、<br>呼ばない人の集合を作る"]
  h --> p["pickMatch で照合し、Sighting を決める"]
  p --> pres{"顔(大きさは問わない)か手が映っている?"}
  pres -- "はい" --> seen["最後に見えた時刻を今にする"]
  pres -- "いいえ" --> c1
  seen --> c1{"本人確認の画面を出している?"}
  c1 -- "はい" --> leave{"confirmLeaveSeconds が 0 より大きく、<br>最後に見えてからその時間がたった?"}
  leave -- "はい" --> left["onLeft: 画面を閉じる<br>(呼ばない時間にはしない)"]
  leave -- "いいえ" --> s
  c1 -- "いいえ" --> s["一致した人が前回と同じなら回数 +1<br>違えば 1 から(一致なしなら 0)"]
  s --> enough{"回数 ≥ recognition.stableFrames?"}
  enough -- "いいえ" --> wait["次の解析を待つ"]
  enough -- "はい" --> same{"本人確認の画面を出していて、<br>同じ人か、switchToNewFace が無効?"}
  same -- "はい" --> wait
  same -- "いいえ" --> rec["回数を 0 に戻し、onRecognized<br>本人確認の画面を開く・切り替える"]
```

- 「続けて」は解析の回数で数える。間に一致しなかった回(顔が見つからない、別の人と一致した、など)が 1 回でもあれば数え直す。既定(`recognition.stableFrames` 2 回、`recognition.intervalMs` 400 ミリ秒)では、一致し始めてからおよそ 0.4 秒以上たってから画面が出る。
- 本人確認の画面を出している間も、その人との一致は数え続ける(切り替えの判断に使うため)。そのため画面を閉じるとき(`hold` を呼ぶとき)に回数を 0 に戻し、閉じる前に撮り始めていたコマの結果も数えない。撮った時刻は、結果が届いた時刻から推論にかかった時間(`AnalyzeResult.ms`)を引いて見積もる。これにより、呼ばない時間が 0 秒(または解析の間隔より短い)でも、閉じたあとに撮ったコマで `recognition.stableFrames` 回続けて一致するまでは開き直さない。
- 回数の数え方と呼ばない時間の管理は、React に頼らない純粋な関数として `tracker.ts` にまとめてある(`createTracker` / `observeMatch` / `holdMember` / `heldMembers` / `resetStreak`)。
- `onRecognized` を受けた `KioskPage` は、効果音 `recognized` を鳴らし、その人を本人確認の画面に出す。

## 本人確認の画面を開け閉めする決まり

本人確認は **1 人ずつ** 行う。画面を出している間も照合は止めず、別の人への切り替え、立ち去り、時間切れを判断する。

```mermaid
stateDiagram-v2
  state "待ち受け" as idle
  state "本人確認" as confirm
  [*] --> idle
  idle --> confirm : 同じ人と stableFrames 回続けて一致
  confirm --> confirm : 別の人と stableFrames 回続けて一致(switchToNewFace)
  confirm --> idle : 状態を選んだ(ボタン・手の形)
  confirm --> idle : ちがいます(ボタン・親指を下)
  confirm --> idle : confirmTimeoutSeconds の時間切れ
  confirm --> idle : 顔も手も confirmLeaveSeconds 映らない
```

| 閉じ方                                         | その人を呼ばない時間                            | 効果音       | コード                                                 |
| ---------------------------------------------- | ----------------------------------------------- | ------------ | ------------------------------------------------------ |
| 状態のボタンを押した                           | `recognition.repeatCooldownSeconds`(既定 3 秒)  | `confirm`    | `applyStatus` → `close(member, "status")`              |
| 手の形で状態が確定した                         | 同上                                            | `confirm`    | `useGesture` の `onStatus` → `applyStatus`             |
| 「ちがいます」を押した                         | `recognition.rejectCooldownSeconds`(既定 30 秒) | `back`       | `close(member, "reject")`                              |
| 親指を下に向けた(`gesture.rejectByThumbsDown`) | 同上                                            | `back`       | `useGesture` の `onReject` → `close(member, "reject")` |
| なにも選ばれないまま時間切れ                   | 同上                                            | なし         | `usePausableTimeout` の `onExpire`                     |
| 顔も手も映らなくなった                         | なし                                            | なし         | `useRecognition` の `onLeft`                           |
| 別の人に切り替わった                           | 前の人は呼ばない時間にしない                    | `recognized` | `onRecognized`                                         |

### 別の人への切り替え(`recognition.switchToNewFace`)

画面に出している人とは別の人と `recognition.stableFrames` 回続けて一致したら、その人の確認に切り替える(既定は有効。無効にすると、画面を閉じるまで切り替えない)。切り替えると、時間切れのタイマー、手の形の判定、立ち去りを数える時計はすべて最初からになる。

`pickMatch` は大きい順で最初に一致した顔を返すので、画面に出している人がいちばん手前で一致し続けている間は、後ろの人には切り替わらない。別の人が前に出て大きく映ったとき、または画面に出している人が一致しなくなったとき(横を向いた、離れたなど)に切り替わる。前の人は呼ばない時間にしないので、その人がまた手前で一致すれば、また切り替わって戻る。

### 立ち去り(`recognition.confirmLeaveSeconds`)

顔も手も映らないまま `recognition.confirmLeaveSeconds`(既定 4 秒)たったら、その人が立ち去ったとみなして閉じる。0 にすると、この理由では閉じない。

- 「顔が映っている」は、いちばん大きい顔があること(大きさは問わない。照合できない小さな顔でもよい)。手で顔が隠れていても、手が見えていればその人はまだいるとみなす。手は本人確認の画面で手の形を判定している間だけ見ている。
- 時計は画面を開いた(切り替えた)時点から数え始める。判断は解析の結果が届いたときに行うので、実際に閉じるのは時間がたったあとの最初の解析のときになる。
- 選ばないまま立ち去った人は、戻ってきたらすぐまた呼べるよう、呼ばない時間にはしない。

### 時間切れ(`recognition.confirmTimeoutSeconds`)

画面を出してから `recognition.confirmTimeoutSeconds`(既定 20 秒)なにも選ばれなければ閉じる。だれも選ばないまま映り続けていたなら、映っている顔とその人を取り違えている見込みが高いので、「ちがいます」と同じく `recognition.rejectCooldownSeconds` の間その人を呼ばない。

`gesture.pauseConfirmTimeout`(既定は有効)のとき、手を見せている間はこのタイマーを止め、手を下ろしたら続きから数える。「手を見せている」は `useGesture` の `engaged` で、手が見えなかった解析が `gesture.missTolerance`(既定 2)回を超えて続いていない(既定なら直近 3 回の解析のどれかで手が見えた)か、手の形のカウントダウンの最中であること。タイマーは `usePausableTimeout` が受け持つ。

- `resetKey` に画面に出している人を渡し、人が替わったら最初から数え直す。`null`(画面を閉じた)の間は数えない。
- `paused` が `true` になると残り時間を保ったまま止め、`false` に戻ると残りから数える。
- 状態(`PausableTimer`)は、数え直した時刻(`round`)・全体の長さ・残り時間・残りを測った時刻・止めているかを持ち、残り時間の線の表示に使う。

### 残り時間の線

本人確認の画面の下端に、自動で閉じるまでの残りを細い線(`TimeGauge`、減っていく向き)で示す。

- ふだんは時間切れまでの残り。手を見せて止めている間は線も止まり、再開すると止まった所から続く。
- 顔も手も映らなくなり、立ち去りで閉じるまでの残りのほうが時間切れまでの残りより短くなったら、立ち去りの残りに替える。また映れば時間切れの残りに戻る。

手の形のカウントダウンの線(状態のボタンの下に満ちていく線)は [ジェスチャー](../gesture/gesture-control.md) にある。

### 本人確認の画面の文言

画面の文言は設定の「文言: 本人確認」(`confirmText`)で変えられる。空にした文は出さない。

| キー                         | 設定画面の名前                   | 既定                                           |
| ---------------------------- | -------------------------------- | ---------------------------------------------- |
| `confirmText.lead`           | 最初の一言                       | 顔が分かりました                               |
| `confirmText.question`       | 名前のあとの問いかけ             | さんですか                                     |
| `confirmText.current`        | 今の状態の説明                   | いまは「{status}」になっています               |
| `confirmText.currentBadge`   | 今の状態のボタンに付ける印       | いまの状態                                     |
| `confirmText.hintGesture`    | 操作の案内(手の形を使うとき)     | ボタンを押すか、カメラに手の形を見せてください |
| `confirmText.hintButton`     | 操作の案内(手の形を使わないとき) | ボタンを押してください                         |
| `confirmText.hintThumbsDown` | 取り消し方の案内                 | 別の人なら、親指を下に向けても取り消せます     |
| `confirmText.reject`         | 取り消しボタン                   | ちがいます                                     |

`{status}` は今の状態の表示名(`status.labels`)に置き換わる。今の状態のボタンは押せない。`confirmText.reject` と `status.labels` は空にできない(ボタンが空白になるため。空にして保存すると、設定画面がその項目にエラーを出す)。

### カメラが顔を追う(`FollowCamera`)

画面左のカメラ映像は、顔に寄せて `appearance.confirmZoom`(既定 1.6)倍に拡大し、顔が動いたらなめらかに追う。

- **追う顔**: 本人確認している人と一致した顔があればその顔、なければいちばん大きい顔(`RecognitionView.primary`)。顔を見失っている間は、その場で止まる。
- **置く位置**: 顔の矩形の中心を、枠の横の中央・縦は `appearance.confirmFaceY`(上端 0・下端 1、既定 0.45)の高さに置く。映像の外を映さないよう、枠に映る範囲が映像の中に収まる所までにとどめるので、顔が映像の端に近いときはこの位置からずれる(`follow.ts` の `followCenter`)。映像は鏡のように左右を反転して描くので、中心の横の位置も反転した座標で渡している。
- **なめらかさ**: 解析の結果は `recognition.intervalMs` ごとにしか届かず、顔の矩形も少しずつぶれるので、目標の位置へ毎フレーム少しずつ近づける。`appearance.confirmFollowSeconds`(既定 1 秒)でおよそ追いつく(残りが 5% になる)速さで、0 にすると解析のたびにすぐ動く(`smoothToward`)。長くするほどぶれは目立たないが、動く人への追いつきは遅れる。
- **最初の位置**: 画面を出したときは、動かさずに顔の位置から始める。別の人に切り替わったら、その人の顔へなめらかに移る。
- **アニメーションを切っているとき**(`appearance.motion` がオフ): 顔は追わず、画面を出した(人が替わった)ときの顔の位置で止める。
- 位置は毎フレーム変わるので、本人確認の画面全体ではなく `FollowCamera` だけを描き直す。

## 呼ばない時間(hold)

状態を入れた人や「ちがいます」の人を、しばらく本人確認に出さない仕組み。`useRecognition` が返す `hold(memberId, reason)` で登録し、メンバーの ID ごとに「また呼ぶようになる時刻」と「呼ばない時間の長さ」を覚える。

- `reason` が `"status"`(状態を入れた)なら `recognition.repeatCooldownSeconds`(既定 3 秒)、`"reject"`(「ちがいます」・時間切れ)なら `recognition.rejectCooldownSeconds`(既定 30 秒)。
- 解析の結果が届くたびに、期限の切れたものを消し、残りを `pickMatch` の `held` に渡す。呼ばない人は照合の相手から外れるので、ほかの人はすぐに認識できる。
- 状態を入れた人は、呼ばない時間がたてば、映ったままでもまた呼ぶ。ただし `hold` で一致の回数を 0 に戻し、閉じる前に撮ったコマは数えないので、また `recognition.stableFrames` 回続けて一致してから画面が出る。呼ばない時間を 0 秒にしても同じで、閉じた直後の 1 回の一致だけで開き直すことはない。
- 呼ばない時間は `KioskPage` の中(メモリ)にだけある。顔の登録や設定の画面へ移ったり、画面を読み込み直したりすると消える。

呼ばない時間の人がいちばん手前に映っているときは、待ち受けのキャプションを `kioskText.heldFace`(既定「{name}さんは{status}です」)にし、その下端に、また呼ぶようになるまでの残りを線で示す。「まだ登録されていない顔です」と出して、登録されていないと誤解させないためである。`kioskText.heldFace` を空にすると、代わりに `kioskText.scanning` を出す(残り時間の線は、`Sighting` が `held` である限りそのキャプションの下に出る)。

## 複数人が映っているとき

- 大きく映っている顔から順に `recognition.maxFaces`(既定 3)個まで、顔ベクトルを求めて照合する。2 番目からの顔は、幅が `recognition.minFaceWidthRatio` 以上のときだけ調べる。
- 本人確認は 1 人ずつで、大きい順で最初に一致した人を出す。たとえば状態を入れた A がまだ手前に映っていても、A は呼ばない時間なので照合の相手から外れ、後ろの B の顔が B と一致すれば、B の本人確認に進む。
- 本人確認の画面を出している間の切り替えは、上の「別の人への切り替え」のとおり。
- 顔ベクトルを求める顔が増えるほど、1 回の解析が重くなる(ArcFace は 1 人ずつ動かす)。重いときは `recognition.maxFaces` を減らす。

## カメラ左下のキャプション

待ち受けの画面のカメラ映像の左下に、いまの様子を 1 行で出す(`ScannerPanel.tsx` の `caption`)。上の行ほど優先する。文言は設定の「文言: 待ち受け」(`kioskText`)で変えられ、空にした文は出さない。

| 順  | 条件                                                            | 文言のキー                                                                                                | 既定                                                                    |
| --- | --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| 1   | カメラが `live` でない                                          | (キャプションは出さない。映像の場所に `kioskText.cameraStarting` か `kioskText.cameraUnavailable` を出す) | カメラを準備しています / カメラが見つかりません。接続を確かめてください |
| 2   | Worker がエラーで止まった、またはサーバーがモデルを用意できない | `kioskText.modelsFailed`                                                                                  | 顔認識のモデルを用意できません。設定の「顔のモデル」を確かめてください  |
| 3   | モデルの取得中・読み込み中                                      | `kioskText.modelsPreparing`                                                                               | 顔認識の準備をしています                                                |
| 4   | `Sighting` が `unknown`                                         | `kioskText.unknownFace`                                                                                   | まだ登録されていない顔です                                              |
| 5   | `Sighting` が `held` で、`kioskText.heldFace` が空でない        | `kioskText.heldFace`                                                                                      | {name}さんは{status}です                                                |
| 6   | それ以外(`none`・`far`・`match`)                                | `kioskText.scanning`                                                                                      | 顔をさがしています                                                      |

`kioskText.heldFace` の `{name}` は名前に、`{status}` は今の状態の表示名に置き換わる。

`Sighting` が `none` でなければ、その顔の位置に点線の枠を重ねる(`FaceOverlay`)。映像は鏡のように左右を反転して出しているので、枠も映像の座標から反転して置く。待ち受けでは枠だけを出し、106 点は出さない(登録の画面では点も出す)。

照合できない小さな顔(`far`)でも、旧実装のような「もう少し近づいてください」は出さず、`kioskText.scanning` のままにしている。

## 状態の変更

本人確認の画面で状態が選ばれると、`KioskPage` の `applyStatus` が次の順に処理する。

1. 画面を閉じ、その人を `recognition.repeatCooldownSeconds` の間呼ばない(`close(member, "status")`)。
2. `tts.enabled` が有効なら、`tts.phrases` のその状態の文(`{name}` は名前)を読み上げる([効果音と読み上げ](../audio/sound-and-speech.md))。
3. `POST /api/attendance/:memberId` を送る。

画面は送信の結果を待たずに閉じる。送信に失敗したら(サーバーに届かない、404 など)、効果音 `failed` を鳴らし、待ち受けの画面の下に `kioskText.attendanceFailed` のお知らせを `display.noticeSeconds` のあいだ出す(→ [画面仕様](../ui/screens.md) の「お知らせ」)。送り直しはしない。

### `POST /api/attendance/:memberId`

| 項目 | 内容                                                                                                          |
| ---- | ------------------------------------------------------------------------------------------------------------- |
| パス | `memberId` はメンバーの UUID(形が違えば 400)                                                                  |
| 本文 | `{ "status": "present" \| "away" \| "left", "trigger": "tap" \| "gesture" \| "board" }`(`statusChangeSchema`) |
| 応答 | 200 `{ "status": …, "since": "<ISO 8601>" }`。その人がいなければ 404 `{ "error": "その人は見つかりません" }`  |

`trigger` は何で変えたかで、本人確認の画面のボタンなら `tap`、手の形なら `gesture`、待ち受けの一覧でメンバーを押して変えたなら `board` を送る。サーバー(`apps/server/src/modules/attendance/`)は 1 つのトランザクションで次を行う。

- 今の状態と同じなら何もしない(履歴も残さず、イベントも出さない)。応答は今の状態と、その状態になった時刻。
- 違えば `Member` の `status` と `statusSince` を更新し、`AttendanceEvent`(`memberId`・`from`・`to`・`trigger`・`at`)を 1 件残す。そのあとイベントバスに `members.changed` を流し、`realtime` が一覧ごと全キオスクへ配る。待ち受けのメンバー一覧はこれで更新される。

上流から届いた変更(取り込みと Socket.IO の通知)は、`AttendanceEvent.trigger` を `upstream` にして残す。上流とひも付いた人の状態をキオスクで変えたら、サーバーが送信キューに積んで上流 API へ送る(→ [上流 API との連携](../server/upstream.md))。API の一覧は [HTTP API と WebSocket](../api/http-api.md)、テーブルは [データベース](../server/database.md) にある。

## ギャラリー(照合用の一覧)の配り方

照合はキオスクで行うので、キオスクは全員の顔ベクトルを手元に持つ。`MembersProvider` がメンバーの一覧と一緒に持ち、サーバーで変わったらすぐ取り直す。

```mermaid
sequenceDiagram
  participant Reg as 顔の登録の画面
  participant F as face モジュール
  participant B as イベントバス
  participant RT as realtime
  participant MP as MembersProvider(各キオスク)

  Reg->>F: PUT /api/faces/:memberId
  F->>F: 長さ 1 にそろえて保存
  F->>B: faces.changed と members.changed
  B->>RT: faces.changed
  RT-->>MP: WebSocket で faces.changed(中身なし)
  MP->>F: GET /api/faces
  F-->>MP: メンバーごとの顔ベクトル
  MP->>MP: Float32Array に直してギャラリーを差し替える
```

- `GET /api/faces` は `{ "faces": [{ "memberId": "<UUID>", "vectors": [[512 個の数], …] }, …] }` を返す。顔を 1 つも持たない人は入らない。顔ベクトルはサーバーが保存するときに長さ 1 にそろえてある。JSON の数値の文字列なので、顔ベクトル 1 本あたりおよそ 10 KB になる。
- WebSocket がつながるたび(つなぎ直しを含む)に、メンバーの一覧(`GET /api/members`)とギャラリーを取り直す。切れている間の変更を取りこぼさないためである。
- `faces.changed` は「変わった」という知らせだけで、キオスクはギャラリーをまるごと取り直す。顔を登録したとき(`PUT /api/faces/:memberId`)、顔を持つ人を消したとき(`DELETE /api/members/:id`)・まとめたとき、上流の取り込みで顔が変わったときに流れる。`members.changed` はメンバーの一覧そのものを運ぶ。
- 差し替えたギャラリーは次の解析から照合に使われる。ギャラリーが空の間は顔ベクトルを求めない(`embed: false`)。
- 顔ベクトルは、顔の登録の画面で作ったもの([顔の登録](face-registration.md)。`FaceDescriptor.source` が `local`)と、上流 API から取り込んだもの(`upstream`。1 人 1 つ)の両方を照合に使う(→ [上流 API との連携](../server/upstream.md))。

## 設定

この文書に関係する設定だけを挙げる。全項目の一覧は [設定](../settings/settings.md) にある。

| キー                                | 設定画面の名前                             | 既定           | 範囲                | 使う場所                                               |
| ----------------------------------- | ------------------------------------------ | -------------- | ------------------- | ------------------------------------------------------ |
| `recognition.matchThreshold`        | 一致とみなす類似度                         | 0.5            | 0.1〜0.95           | 一致の判定。登録の画面の重複確認にも使う               |
| `recognition.matchMargin`           | 2 位との差                                 | 0.05           | 0〜0.5              | 一致の判定                                             |
| `recognition.minFaceWidthRatio`     | 顔の最小サイズ                             | 0.22           | 0.05〜1             | これより小さい顔は照合しない。2 番目からの顔は調べない |
| `recognition.maxFaces`              | 一度に照合する顔の数                       | 3 人           | 1〜5                | 顔ベクトルまで求める顔の数                             |
| `recognition.intervalMs`            | 照合の間隔                                 | 400 ミリ秒     | 100〜5000           | 解析の間隔                                             |
| `recognition.stableFrames`          | 連続一致の回数                             | 2 回           | 1〜10               | 本人確認の画面を出す(切り替える)までの回数             |
| `recognition.repeatCooldownSeconds` | 状態を入れたあと、同じ人を呼ばない時間     | 3 秒           | 0〜3600             | 状態を入れたあとの hold                                |
| `recognition.rejectCooldownSeconds` | 「ちがいます」のあと、その人を呼ばない時間 | 30 秒          | 0〜3600             | 「ちがいます」・時間切れのあとの hold                  |
| `recognition.confirmTimeoutSeconds` | 本人確認を閉じるまでの時間                 | 20 秒          | 5〜300              | 時間切れ                                               |
| `recognition.confirmLeaveSeconds`   | 人がいなくなったら閉じるまでの時間         | 4 秒           | 0〜60(0 で閉じない) | 立ち去り                                               |
| `recognition.switchToNewFace`       | 別の人が来たら切り替える                   | 有効           |                     | 本人確認の切り替え                                     |
| `vision.detectionSize`              | 顔検出の解像度                             | 320 px         | 320 / 480 / 640     | SCRFD の入力の大きさ                                   |
| `vision.detectionScore`             | 顔とみなす確からしさ                       | 0.5            | 0.2〜0.95           | SCRFD の確からしさの下限                               |
| `gesture.enabled`                   | ジェスチャーを使う                         | 有効           |                     | 本人確認の画面で手を判定するか                         |
| `gesture.pollIntervalMs`            | 判定の間隔                                 | 700 ミリ秒     | 100〜5000           | 手を判定している間の解析の間隔(照合の間隔と短いほう)   |
| `gesture.pauseConfirmTimeout`       | 手を見せている間は確認画面を閉じない       | 有効           |                     | 時間切れのタイマーを止める                             |
| `gesture.rejectByThumbsDown`        | 親指を下に向けて「ちがう」にする           | 有効           |                     | 手で「ちがいます」                                     |
| `gesture.missTolerance`             | 手を見失っても続ける回数                   | 2 回           | 0〜10               | 手を見せているとみなす(時間切れのタイマーを止める)     |
| `appearance.confirmZoom`            | 本人確認でカメラを寄せる倍率               | 1.6 倍         | 1〜3                | 本人確認の画面のカメラの拡大                           |
| `appearance.confirmFaceY`           | 本人確認で顔を置く高さ                     | 0.45           | 0.2〜0.8            | 顔を枠のどの高さに置くか(上端 0・下端 1)               |
| `appearance.confirmFollowSeconds`   | 本人確認でカメラが顔に追いつくまでの時間   | 1 秒           | 0〜3                | 顔を追うなめらかさ。0 ですぐ動く                       |
| `kioskText.scanning` ほか           | 「文言: 待ち受け」の各項目                 | 上の表のとおり |                     | カメラ左下のキャプション                               |
| `confirmText.*`                     | 「文言: 本人確認」の各項目                 | 上の表のとおり |                     | 本人確認の画面                                         |

## 調整の目安

既定値のうち `recognition.matchThreshold`(0.5)・`recognition.matchMargin`(0.05)・`recognition.minFaceWidthRatio`(0.22)は旧実装の既定値を引き継いだものである。症状ごとに、まず見直す設定を挙げる。

| 症状                                                 | 見直すところ                                                                                                                                                                                                             |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 別の人の名前で呼ばれる                               | `recognition.matchThreshold` を少しずつ(0.05 程度)上げる。似た顔の人がいるなら `recognition.matchMargin` も上げる。呼ばれた人・呼ばれるべき人の顔を撮り直す                                                              |
| 本人なのに「まだ登録されていない顔です」が続く       | 類似度が閾値に届いていないか、似た人がいて 2 位との差が足りない。まず実際に立つ位置・明るさで顔を撮り直す。それでも続くなら `recognition.matchThreshold` を下げる。同じ人が 2 回(別の名前で)登録されていないかも確かめる |
| 近づかないと反応しない(「顔をさがしています」のまま) | 顔が小さく `far` になっている。`recognition.minFaceWidthRatio` を下げる。顔自体が見つからない(枠が出ない)なら `vision.detectionSize` を上げる(重くなる)                                                                  |
| 顔でないものに枠が出る                               | `vision.detectionScore` を上げる                                                                                                                                                                                         |
| 本人確認の画面が出るまで遅い                         | `recognition.stableFrames` を減らす。`recognition.intervalMs` を短くする(CPU を多く使う)                                                                                                                                 |
| 別の人と取り違えたまま画面が出やすい                 | `recognition.stableFrames` を増やす                                                                                                                                                                                      |
| 状態を入れた人がすぐまた呼ばれる                     | `recognition.repeatCooldownSeconds` を延ばす                                                                                                                                                                             |
| 本人確認の画面のカメラが小刻みに揺れる               | `appearance.confirmFollowSeconds` を延ばす                                                                                                                                                                               |
| 本人確認の画面で、動いた顔にカメラが追いつかない     | `appearance.confirmFollowSeconds` を縮める。解析そのものが遅い(1 回が `recognition.intervalMs` より長い)と、その分は必ず遅れる。`appearance.confirmZoom` を下げると、顔が枠から外れにくい                                |
| 本人確認の画面がすぐ閉じる                           | 顔の検出が途切れやすい。`recognition.confirmLeaveSeconds` を延ばす                                                                                                                                                       |
| 後ろに並んだ人に気づかない                           | `recognition.maxFaces` を増やす。2 番目からの顔も `recognition.minFaceWidthRatio` 以上の大きさが要るので、それも下げる                                                                                                   |
| 解析が重い(画面がもたつく)                           | `recognition.maxFaces` を減らす、`recognition.intervalMs` を延ばす、`vision.detectionSize` を 320 にする                                                                                                                 |

今の画面には類似度の数値を出していない。値を見ながら閾値を決めたいときは、開発環境で `useRecognition` の `onResult` に一時的に `matchFace(face.embedding, gallery, …)` を足し、返る `score`(1 位)と `second`(2 位)をコンソールに出すとよい。

## 旧実装からの変更点

| 項目                               | 旧実装(`legacy` ブランチ)                  | ACS2.0                                                                                |
| ---------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------- |
| 推論と照合                         | Rust(`src-tauri/src/vision/`)              | ブラウザの Web Worker と onnxruntime-web(WASM)                                        |
| 照合する顔                         | 確からしさのいちばん高い 1 つ              | 大きい順に `recognition.maxFaces` 個まで                                              |
| 確認画面を出している間             | 顔の検出だけ。2 回続けて顔がなければ閉じる | 照合を続け、切り替え・立ち去り(`recognition.confirmLeaveSeconds`)・時間切れを判断する |
| 否認したあと                       | 一度顔が外れるまで再確定しない             | `recognition.rejectCooldownSeconds` の間、照合の相手から外す                          |
| 状態を入れたあと                   | 連続一致の回数を 0 から取り直す            | `recognition.repeatCooldownSeconds` の間、照合の相手から外し、連続一致も 0 から数える |
| 連続一致の既定                     | 1 回(`recognitionStableCount`)             | 2 回(`recognition.stableFrames`)                                                      |
| 解析の間隔の既定                   | 1000 ミリ秒                                | 400 ミリ秒                                                                            |
| 顔の枠                             | Rust がカメラの画像に焼き込む              | 画面側で映像の上に重ねる(`FaceOverlay`)                                               |
| 小さい顔                           | 「もう少し近づいてください」               | 「顔をさがしています」のまま                                                          |
| 判定エリア(`detection.faceRegion`) | あり                                       | **未実装**([設計方針と未実装の機能](../overview/design-plan.md))                      |
