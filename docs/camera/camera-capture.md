# カメラの取得と表示

## 概要

キオスクのカメラ映像は、ブラウザ(Chromium)の `getUserMedia` で取得する。旧実装のように Rust 側で v4l2 を直接叩き、JPEG にして画面へ送る仕組みはもうない。取得・表示・解析はすべてブラウザの中で完結する。

取得した映像は、アプリ全体で 1 つだけ持つ `<video>` 要素で受け、そこから次の 2 つの経路に分かれる。

1. **表示** — `CyanotypeCamera` が WebGL2 のシェーダーで映像を青焼き風に刷り直し、`<canvas>` に描く。WebGL2 が使えないときは、同じストリームを別の `<video>` 要素で映し、CSS で青焼きに近づける。
2. **解析** — `useFaceLoop` が一定の間隔で `VisionProvider` に解析を頼み、`VisionProvider` がいまの 1 コマを `ImageBitmap` にして推論の Web Worker へ渡す(→ [ブラウザ内推論](../vision/inference.md))。

2 つの経路は互いに独立している。表示の加工(青焼き・網点・寄り・左右反転)は解析に影響せず、Worker には常に加工前の映像がそのまま渡る。

```mermaid
flowchart LR
  Cam[(カメラ)] --> GUM["getUserMedia<br>設定の大きさを要求"]
  GUM --> Video["video 要素<br>(CameraProvider が 1 つだけ持つ・画面には出さない)"]
  Video --> GL["CyanotypeCamera<br>WebGL2 のシェーダー"]
  GL --> Canvas["canvas<br>(青焼き / そのまま)"]
  Video --> Loop["useFaceLoop<br>一定の間隔"]
  Loop --> VP["VisionProvider.analyze<br>createImageBitmap"]
  VP --> Worker["face.worker.ts<br>(推論)"]
  Worker --> Result["解析結果"]
  Result --> Overlay["FaceOverlay<br>顔の枠を重ねる"]
  Result --> Rec["顔認識・ジェスチャー<br>顔の登録"]
```

## 関係するファイル

| ファイル                                                            | 役割                                                                         |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `apps/kiosk/src/features/camera/useCamera.ts`                       | `CameraProvider`(カメラを開き、video 要素を共有する。開き直し)と `useCamera` |
| `apps/kiosk/src/features/camera/CameraNotice.tsx`                   | カメラが映らないときにカメラ枠に出す文と、開き直すまでの残りの線             |
| `apps/kiosk/src/features/camera/resolution.ts`                      | 映像の大きさの候補と、カメラの最大で選べる範囲を狭める計算(テストあり)       |
| `apps/kiosk/src/features/settings/fields/CameraResolutionInput.tsx` | 設定画面の「映像の大きさ」の入力部品                                         |
| `apps/kiosk/src/features/scanner/CyanotypeCamera.tsx`               | 映像を青焼き風に描く WebGL2 のコンポーネント(WebGL2 がないときは CSS)        |
| `apps/kiosk/src/shared/gl/program.ts`                               | シェーダーのコンパイル、uniform の取得、canvas の大きさ合わせ                |
| `apps/kiosk/src/features/vision/FaceOverlay.tsx`                    | 解析結果の顔の位置を、表示中の映像の上に重ねる                               |
| `apps/kiosk/src/features/vision/VisionProvider.tsx`                 | 1 コマを `ImageBitmap` にして Worker に渡す(`analyze`)                       |
| `apps/kiosk/src/features/vision/useFaceLoop.ts`                     | 一定の間隔で解析を繰り返すフック                                             |
| `apps/kiosk/src/shared/theme/Theme.tsx`                             | 設定の 3 色を WebGL 用の値にする(`usePalette`)、動きの有無(`useMotion`)      |

## 映像の取得(`CameraProvider` / `useCamera`)

`CameraProvider` は `apps/kiosk/src/app/App.tsx` でルーティング全体を包んでいる。そのため、待ち受け(`/kiosk`)・顔の登録(`/register`)・設定(`/settings`)のどの画面にいても、アプリを開いている間はカメラを開いたままにする。画面を行き来してもカメラを開き直さないので、映像が途切れず、カメラの起動待ちも起きない。

- video 要素は `document.createElement("video")` で 1 つだけ作り、`muted` / `playsInline` / `autoplay` を付ける。DOM には置かず、画面には直接出さない。表示は `CyanotypeCamera` が、解析は `VisionProvider` がこの要素から読む。
- 取得の制約は `{ video: { width: camera.resolution.width, height: camera.resolution.height }, audio: false }`(既定 640 × 480)。`exact` を付けていないので「できればこの大きさ」という要求で、カメラが対応していなければブラウザが近い大きさを選ぶ。実際の大きさは `video.videoWidth` / `videoHeight` で、表示も解析もこちらを使う。
- 設定を読み込むまではカメラを開かない(`starting` のまま)。`camera.resolution` の横か縦を変えて保存すると、カメラを開き直す(いったん `starting` になる)。
- カメラの機種(`deviceId`)は指定しない。ブラウザの既定のカメラが使われる。
- 音声は取らない。
- `CameraProvider` が外れるとき(アプリを閉じるとき)は、開き直しの予約を取り消し、すべてのトラックを止めて `srcObject` を外す。取得の途中で外れた場合も、届いたストリームをすぐに止める。

### 状態(`CameraState`)

| 状態          | 意味                                                                                                     | 画面                                                                                |
| ------------- | -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `starting`    | 取得を始めた。許可や起動を待っている。映していたカメラが途切れて開き直しているときもこれ                 | カメラ枠に `kioskText.cameraStarting` の文                                          |
| `live`        | ストリームを受け取り、`video.play()` が終わった                                                          | 映像を描き、解析を回す                                                              |
| `unavailable` | `navigator.mediaDevices.getUserMedia` がない、または取得か再生に失敗した。開き直すのを待っている間もこれ | カメラ枠に `kioskText.cameraUnavailable` の文と、次に開き直すまでの残りを下端の線で |

`useCamera()` は `state` のほかに `retry`(`{ at, seconds }`。次に開き直す時刻と待つ長さ)と `info`(下の「カメラが出せる大きさ」)を返す。`retry` は `unavailable` で開き直しを待っている間だけ入り、カメラ枠の文と線は `CameraNotice` が出す(待ち受けと顔の登録で共通)。

### カメラが出せる大きさ(`info`)

カメラは対応する最大の大きさまでしか映像を出せない。それより大きい大きさを求めても、ブラウザが出せる近い大きさを選ぶだけなので、設定画面ではその最大までしか選ばせない(→ [画面](../ui/screens.md) の「映像の大きさ」)。そのために、映せたときにトラックから次を読み、`info` として返す。

| 項目     | 中身                                                                                                     |
| -------- | -------------------------------------------------------------------------------------------------------- |
| `label`  | カメラの名前(`track.label`。例: `FaceTime HD Camera (Built-in)`)。ブラウザが教えなければ空               |
| `max`    | カメラが出せる最大の大きさ(`track.getCapabilities()` の `width.max` / `height.max`)。読めなければ `null` |
| `actual` | 映せたときに届いた映像の大きさ(`video.videoWidth` / `videoHeight`)                                       |

- 一度も映していなければ `null`。映らなくなっても(`starting` / `unavailable`)消さずに最後の値を残す。保存してカメラを開き直す間に、設定画面で選べる大きさが揺れないようにするため。映し直せば新しいカメラの値に替わる。
- Chromium の `getCapabilities()` は、カメラが対応する形式のうち最大の横と縦を返す(縮めたり切り取ったりできるので、下限は 1 になる)。そのため下限はスキーマの範囲を使い、上限だけをカメラの最大で狭める。
- カメラの最大より小さい大きさは、カメラがその大きさに対応していなくてもブラウザが縮めたり切り取ったりして出す。縦横の比がカメラと違うと、映像の端が切れる。

待ち受けと顔の登録の解析ループは `live` のときだけ動く。カメラ枠の左下に出す状況の文(「顔をさがしています」など)も `live` のときだけ出す。

### 失敗したときと、途中で途切れたとき

```mermaid
stateDiagram-v2
    [*] --> starting : 設定を読み込んだ
    starting --> live : 開けた
    starting --> unavailable : 開けなかった
    unavailable --> unavailable : camera.retrySeconds 後に開き直して、また失敗した
    unavailable --> live : 開き直して開けた・カメラが挿された(devicechange)
    live --> starting : トラックが終わった(ended)・映像が止まったまま camera.retrySeconds たった(mute)
    live --> unavailable : 開けてから camera.retrySeconds たたないうちに途切れた
```

- **開けなかったとき** — 失敗の理由(許可されない、カメラがない、ほかのアプリが使っている、など)は区別せず、`console.warn("[camera] カメラを使えません。N 秒後に開き直します", error)` を出して `unavailable` にし、設定 `camera.retrySeconds`(既定 5 秒)後に開き直す。開き直している最中も `unavailable` のままにして、すぐに失敗したときに文がちらつかないようにする。待つ長さは開き直すたびに最新の設定を読む。
- **カメラが挿されたとき** — `navigator.mediaDevices` の `devicechange` を見ていて、開き直すのを待っている間に機器がつながったら、待たずにすぐ開き直す。
- **途中で途切れたとき** — 映しているトラックの `ended`(カメラが抜けた、ドライバーが止めた、など)を見ていて、来たらトラックを止めて `starting` にし、すぐに開き直す。ただし、開けてから `camera.retrySeconds` たたないうちに途切れたときは、すぐには開き直さず `unavailable` にして待つ(開いては途切れるのを繰り返さないため)。
- **映像が止まったとき** — トラックの `mute`(映像が届かなくなった)が来てから `camera.retrySeconds` のあいだ `unmute` が来なければ、抜けたとみなして上と同じように開き直す。その間は `live` のままで、映像は止まって見える。
- `navigator.mediaDevices` は安全なコンテキスト(`https`、または `localhost` / `127.0.0.1`)でしか使えない。開発中に別の PC から LAN の IP アドレスで開くと `unavailable` になる。開き直しても変わらないので、このときだけは開き直さない(`retry` も入らない)。

本番機の Chromium でカメラ許可のダイアログを出さない設定(管理ポリシー)などは、本番構成(`prod/`)とともに**未実装**である(→ [設計方針と計画](../overview/design-plan.md))。

## 表示(`CyanotypeCamera`)

`apps/kiosk/src/features/scanner/CyanotypeCamera.tsx` は、video 要素の映像を WebGL2 のフラグメントシェーダーで刷り直して `<canvas>` に描く。画面全体のデザイン(青焼き)の考え方は [デザイン](../ui/design.md) にある。

| props       | 内容                                                                                          |
| ----------- | --------------------------------------------------------------------------------------------- |
| `video`     | `useCamera` の video 要素                                                                     |
| `palette`   | 影の色・地の色・紙の色(`usePalette` が設定の 3 色を 0〜1 の RGB にしたもの)                   |
| `treatment` | `"cyanotype"`(青焼き)か `"plain"`(そのまま)。設定 `appearance.cameraTreatment`                |
| `grain`     | 網点の大きさ(CSS ピクセル)。設定 `appearance.grainSize`                                       |
| `zoom`      | 寄りの倍率。1 で枠いっぱい(既定 1)                                                            |
| `center`    | 寄るときの中心(画面に映る向き、つまり左右反転したあとの像での 0〜1 の割合。既定 `[0.5, 0.5]`) |
| `motion`    | 動きを出すか(`useMotion`)                                                                     |
| `paused`    | `true` の間は描かない(既定 `false`)。`false` に戻すと続きから描く                             |

### 使われる場所

| 画面     | ファイル                                           | 寄り                                                              | 重ねるもの      |
| -------- | -------------------------------------------------- | ----------------------------------------------------------------- | --------------- |
| 待ち受け | `apps/kiosk/src/features/scanner/ScannerPanel.tsx` | なし(`zoom` 1)                                                    | 顔の枠(点線)    |
| 本人確認 | `apps/kiosk/src/features/confirm/FollowCamera.tsx` | `zoom` は `appearance.confirmZoom`(既定 1.6)、`center` は顔を追う | なし            |
| 顔の登録 | `apps/kiosk/src/pages/RegisterPage.tsx`            | なし(`zoom` 1)                                                    | 顔の枠と 106 点 |

本人確認の寄りは、見つけた顔の位置へ `center` をなめらかに動かして追う(`FollowCamera`。追い方と設定は [顔認識と本人確認](../face-auth/face-recognition.md) の「カメラが顔を追う」)。`center` の横の位置は左右を反転したあと(画面に映る向き)の割合なので、解析の座標(反転していない映像)で横の位置 x の顔を真ん中に置くには `1 − x` を渡す。本人確認の画面は待ち受け画面の上に重ねて出す。その間、下に隠れた待ち受けの `CyanotypeCamera` には `KioskPage` → `ScannerPanel` から `paused` を渡して描くのを止め、同じ映像を 2 つの canvas で描かないようにする。WebGL の資源は残したままなので、本人確認を閉じると現れる演出をやり直さずに続きから描く。

### 描画の流れ

1. マウントしたときに WebGL2 のコンテキストを `{ alpha: false, antialias: false }` で取り、シェーダーをコンパイルし、映像用のテクスチャを 1 枚作る(`LINEAR`、`CLAMP_TO_EDGE`)。頂点バッファは使わず、頂点シェーダーが `gl_VertexID` から画面全体を覆う 1 枚の三角形を作る。
2. `requestAnimationFrame` で回す。ただし前に描いてから 32 ms たっていなければ描かない(映像は 30fps の想定なので、それ以上は描かない)。
3. `fitCanvas(canvas, 1)` で描画バッファを表示の大きさに合わせる。`devicePixelRatio` は 1 までに抑える(高精細の画面でも CSS ピクセルの細かさで描き、GPU の負荷を抑える)。
4. `video.readyState` が `HAVE_CURRENT_DATA` 以上で `videoWidth` が 0 でなければ、`texImage2D` で video 要素からテクスチャへ直接転送する(RGB)。映像の大きさ(`uVideoSize`)は、テクスチャに入れたコマの `videoWidth` / `videoHeight` を使う。まだ 1 コマも届いていなければ何も描かない。カメラを開き直している間など大きさが分からないときは、前のコマのまま描き続ける。
5. uniform を設定して三角形を 1 枚描く。

色・加工・網点・寄り・`paused` は描くたびに最新の props を読む。これらを変えても WebGL の資源は作り直さない。`paused` の間は次のコマを予約せず、`false` に戻ったら続きから回す。`video` か `motion` が変わったとき、コンテキストが戻ったときだけ作り直す(現れる演出が最初からやり直しになる)。アンマウントでは `cancelAnimationFrame` し、テクスチャ・プログラム・VAO を消す(コンテキストを失っているときは消さない)。

### 切り抜きと左右反転

シェーダーの `videoUv` が、canvas の画素から映像のどこを読むかを決める。

1. canvas と映像の縦横比を比べ、はみ出す方向を切り落とす(CSS の `object-fit: cover` と同じ)。
2. `center` を中心に `zoom` 倍に寄る。
3. 最後に横を `1 − x` にして左右を反転する(鏡のように見せる)。

`center` は左右反転より前に足すので、画面に映る(反転した)映像の上での割合として効く。いま使っている `center` の横は 0.5 だけなので、どちらで考えても同じ位置になる。

### 青焼きの処理(`treatment` が `cyanotype`)

フラグメントシェーダーは、画素ごとに次の順で色を決める。

1. **網点のセル** — 画面を一辺 `grain` × `devicePixelRatio`(最小 1)ピクセルのセルに分け、セルの中心で映像を 1 回だけ読む。セルの中は同じ値になる。
2. **明るさ** — Rec.601 の重み(0.299, 0.587, 0.114)で輝度にし、`(l − 0.05) / 0.85` で 0〜1 に引き伸ばして切り、0.9 乗する。
3. **現れる演出** — 上端からの位置 `y`(0 が上端)に対して `smoothstep(y − 0.25, y, develop × 1.25)` で感光の度合いを出し、感光していない所は紙の白にする。`develop` は描き始めてから 1600 ms で 0 から 1 に進むので、白い紙に上から像が浮かび上がる。
4. **しきい値** — 4×4 の Bayer 行列(組織的ディザ)に、セルごとのハッシュのノイズを 35% 混ぜる。ノイズは 1 秒に 9 回変わるので、網点が細かく揺れ、印画紙がまだ感光し続けているように見える。
5. **5 段階に落とす** — `floor(l × 4 + しきい値) / 4` で 0、0.25、0.5、0.75、1 のどれかにする。
6. **色を当てる** — 0〜0.5 は影の色から地の色へ、0.5〜1 は地の色から紙の色へ線形に混ぜる(下の表)。
7. **周辺減光** — 中心からの距離(縦横比を補正したもの)に `smoothstep(0.3, 0.75, …)` を掛け、最大 55% まで影の色に寄せる。まだ感光していない所には掛けない。

| 段階 | 色                              |
| ---- | ------------------------------- |
| 0    | 影の色(`appearance.deepColor`)  |
| 0.25 | 影の色と地の色の中間            |
| 0.5  | 地の色(`appearance.fieldColor`) |
| 0.75 | 地の色と紙の色の中間            |
| 1    | 紙の色(`appearance.paperColor`) |

### そのまま(`treatment` が `plain`)

画素ごとに映像の色をそのまま出す。網点・5 段階・周辺減光・現れる演出はない。切り抜き・寄り・左右反転は青焼きと同じ。`plain` でも WebGL で描く点は変わらない(設定の説明のとおり、青焼きの処理が重いときの逃げ道)。

### 動きを止めたとき

`useMotion` は設定 `appearance.motion` と、OS の「動きを減らす」設定(`prefers-reduced-motion: reduce`)の両方を見る。動きを止めると、ノイズの時刻を 0 に固定し(網点が揺れない)、`develop` を最初から 1 にする(現れる演出なしで像が出る)。

### WebGL が使えないとき

`createProgram`(`apps/kiosk/src/shared/gl/program.ts`)は、シェーダーのコンパイルかリンクに失敗したとき、コンテキストを失っているときに `null` を返す(失敗は `console.warn` に出す)。`CyanotypeCamera` は次のときに canvas を隠し(`visibility: hidden`)、代わりの表示(`CssCamera`)に切り替える。

- WebGL2 のコンテキストが取れない(`console.warn("[camera] WebGL2 を使えないので、映像をそのまま出します")`)。
- シェーダーを作れない。
- 描いている途中でコンテキストを失った(`webglcontextlost`)。`preventDefault()` してブラウザに戻してもらうのを待ち、`webglcontextrestored` が来たら WebGL の資源を作り直して canvas に戻す。

代わりの表示は、共有の video 要素と同じ `MediaStream` を自分の `<video>` 要素につないで映す(同じストリームは何か所でも映せる)。カメラを開き直してストリームが替わったら(`loadedmetadata` / `resize` / `emptied`)つなぎ直す。`paused` の間はこの `<video>` も止める。

- **切り抜き・寄り・左右反転** — シェーダーと同じ結果になるよう、`FaceOverlay` の `videoToView` で映像の 4 隅が枠のどこに来るかを求め、そこに `<video>` を置いて `scale: -1 1` で左右を反転する。枠の大きさは `ResizeObserver` で追う。
- **青焼きに近づける(`treatment` が `cyanotype`)** — テーマの CSS 変数(`--color-deep` / `--color-field` / `--color-paper`)を使い、次の層を重ねる。
  1. `<video>` に `filter: grayscale(1) contrast(1.3) brightness(1.05)`(明るさだけにして、シェーダーの引き伸ばしに近づける)。
  2. 地の青を `mix-blend-mode: color` で重ねる(色味を地の青にする)。
  3. 紙の白を `multiply` で重ねる(いちばん明るい所を紙の白にする)。
  4. 影の青を `lighten` で重ねる(いちばん暗い所を影の青にする)。
  5. 影の青の点(`radial-gradient`、間隔は `grain` の 2 倍)を 30% の濃さで `multiply` で重ねて、網点の代わりにする。
  6. 周辺に影の青 55% の `radial-gradient` を重ねて沈める。
- **ないもの** — 5 段階の網点・網点の揺れ・上から現れる演出はない。現れるときは `fade` で出る。`plain` のときは 1 だけで、フィルターも重ねる層もない。

### コンテキストを失ったとき(粒子)

粒子(`ParticleField`)も同じように、WebGL2 のコンテキストが取れないとき・シェーダーを作れないときは何も描かない(例外を出さず、画面のほかの部分はそのまま動く)。描いている途中で失ったら描くのをやめ、戻ったら作り直す(→ [デザイン](../ui/design.md))。

### `shared/gl/program.ts`

`CyanotypeCamera` と粒子(`apps/kiosk/src/features/atmosphere/ParticleField.tsx`)が共通で使う、WebGL2 の小さな補助関数。

| 関数                                  | 内容                                                                                                                          |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `createProgram(gl, vertex, fragment)` | 2 つのシェーダーをコンパイルしてリンクする。失敗したら理由を `console.warn` に出して `null`                                   |
| `uniforms(gl, program, names)`        | uniform の場所を名前の一覧からまとめて引き、名前をキーにしたオブジェクトで返す                                                |
| `fitCanvas(canvas, maxDpr)`           | 表示の大きさ × `min(devicePixelRatio, maxDpr)` に描画バッファを合わせる。変わったら `true`(呼び出し側で `gl.viewport` を直す) |

カメラは `maxDpr` 1、粒子は 1.5 で使っている。

## 顔の枠の重ね描き(`FaceOverlay`)

`apps/kiosk/src/features/vision/FaceOverlay.tsx` は、解析結果の座標(映像の左上を 0,0 とした、左右反転前の座標)を、表示中の枠の座標に直して重ねる。変換 `videoToView` はシェーダーの `videoUv` のちょうど逆(切り抜き・寄り・左右反転)で、枠の大きさは `ResizeObserver` で追う。そのため、枠の大きさや `zoom` / `center` が変わっても映像とずれない。

- 待ち受け: 見つけた顔の位置に点線の枠を出し、300 ms かけて滑らかに動かす。
- 顔の登録: 枠に加えて 106 点のランドマークを点で描く。
- 本人確認: 重ねない。

どの顔を枠で示すか、枠の意味などは [顔認識と本人確認](../face-auth/face-recognition.md) と [顔の登録](../face-auth/face-registration.md) にある。

## 解析用のフレームの流れ

```mermaid
sequenceDiagram
    participant FL as useFaceLoop
    participant VP as VisionProvider
    participant W as face.worker.ts

    loop active かつ 準備ができている間
        FL->>VP: analyze(video, options)
        VP->>VP: 前の解析が終わるのを待つ(順番待ち)
        alt 準備ができていない・映像がまだない
            VP-->>FL: null(onResult は呼ばない)
        else
            VP->>VP: createImageBitmap(video)
            VP->>W: analyze(frame を転送。コピーしない)
            W->>W: OffscreenCanvas に描いて RGBA を取り出し、frame.close()
            W->>W: 顔(と手)の推論
            W-->>VP: result(顔ベクトルの ArrayBuffer を転送)
            VP-->>FL: AnalyzeResult
            FL->>FL: onResult(result)
        end
        FL->>FL: 間隔 − かかった時間 だけ待つ(0 未満なら待たない)
    end
```

- **1 コマの取り出し** — `VisionProvider.analyze` が `createImageBitmap(video)` で、その時点の 1 コマを映像の元の大きさのまま `ImageBitmap` にする。縮小は Worker の前処理で行う。`postMessage` の転送リストに入れるので、画素はコピーされずに Worker へ移る。
- **前の解析が終わるまで次を送らない** — `analyze` は呼び出しを Promise の列につなぎ、1 つずつ順番に処理する。加えて `useFaceLoop` が 1 回の解析を待ってから次を予約するので、Worker に解析が積み上がることはない。
- **待ち時間** — 次の解析は「間隔 − 今回かかった時間」だけ待ってから始める。推論が間隔より長くかかったときは待たずにすぐ次を始める。つまり、解析は「間隔」か「推論にかかる時間」の長い方の周期で回る。
- **null のとき** — 推論の準備ができていない、または `video.readyState` が `HAVE_CURRENT_DATA` 未満か `videoWidth` が 0 のときは、1 コマを取らずに `null` を返し、`onResult` は呼ばない。
- **失敗したとき** — 解析が失敗したら `console.warn("[vision] 解析できませんでした", …)` を出し、次の解析を予約して続ける。
- **途中で設定が変わったとき** — 間隔・解析のオプション・`onResult` は毎回最新の値を読む。変えてもループは作り直さない。ループを作り直すのは `active`・準備の状態・`video` が変わったときだけ。

### 解析の間隔

| 画面                                     | 動く条件                               | 間隔                                                                 | 既定値での間隔 |
| ---------------------------------------- | -------------------------------------- | -------------------------------------------------------------------- | -------------- |
| 待ち受け                                 | カメラが `live`                        | `recognition.intervalMs`                                             | 400 ms         |
| 待ち受け(本人確認中で、手を判定するとき) | 同上                                   | `recognition.intervalMs` と `gesture.pollIntervalMs` の短い方        | 400 ms         |
| 待ち受け(画面を消している間)             | 同上                                   | `display.offIntervalMs`(顔があるかだけ。照合も手もしない)            | 1000 ms        |
| 顔の登録(撮影前)                         | カメラが `live` で、保存中・完了でない | `recognition.intervalMs`                                             | 400 ms         |
| 顔の登録(撮影中)                         | 同上                                   | `registration.sampleIntervalMs` と `recognition.intervalMs` の短い方 | 350 ms         |
| 設定                                     | 解析しない(カメラは開いたまま)         | —                                                                    | —              |

解析のオプション(顔ベクトルを求めるか、何人まで調べるか、手も判定するか)と結果の中身は [ブラウザ内推論](../vision/inference.md)、手の判定は [ジェスチャー](../gesture/gesture-control.md) にある。

## 設定

カメラの取得と表示に関わる設定。全項目の一覧は [設定](../settings/settings.md) にある。

| キー                            | 設定画面での名前                       | 既定値                                         | 内容                                                                                             |
| ------------------------------- | -------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `camera.resolution`             | カメラ › 映像の大きさ                  | 640 × 480 px(横 160〜3840、縦 120〜2160)       | カメラに求める映像の大きさ。設定画面ではいまのカメラが出せる最大まで。保存するとカメラを開き直す |
| `camera.retrySeconds`           | カメラ › 開き直すまでの間隔            | 5 秒(1〜600)                                   | 開けなかったとき・映像が止まったときに待つ長さ                                                   |
| `appearance.cameraTreatment`    | 見た目 › カメラ映像の加工              | 青焼き(`cyanotype`)                            | 青焼き / そのまま。重いときは「そのまま」にする                                                  |
| `appearance.grainSize`          | 見た目 › 網点の大きさ                  | 2 px(1〜8)                                     | 青焼きの網点のセルの一辺                                                                         |
| `appearance.motion`             | 見た目 › アニメーションを使う          | オン                                           | 切ると網点の揺れと現れる演出を止める                                                             |
| `appearance.deepColor`          | 見た目 › 影の色                        | `#07166f`                                      | 映像の暗い部分                                                                                   |
| `appearance.fieldColor`         | 見た目 › 地の色                        | `#1131c4`                                      | 映像の中間の明るさ                                                                               |
| `appearance.paperColor`         | 見た目 › 紙の色                        | `#eef1f8`                                      | 映像の明るい部分                                                                                 |
| `kioskText.cameraStarting`      | 文言 › 待ち受け › カメラの準備中       | カメラを準備しています                         | `starting` のときにカメラ枠に出す                                                                |
| `kioskText.cameraUnavailable`   | 文言 › 待ち受け › カメラが使えないとき | カメラが見つかりません。接続を確かめてください | `unavailable` のときにカメラ枠に出す                                                             |
| `recognition.intervalMs`        | 顔認識 › 照合の間隔                    | 400 ms                                         | 解析の基本の間隔                                                                                 |
| `gesture.pollIntervalMs`        | ジェスチャー › 判定の間隔              | 700 ms                                         | 手を判定している間の間隔(照合の間隔より短いときだけ効く)                                         |
| `registration.sampleIntervalMs` | 顔の登録 › 撮る間隔                    | 350 ms                                         | 撮影中の間隔(照合の間隔より短いときだけ効く)                                                     |

### 設定になっていない固定値

次の値はコードに直接書かれており、設定画面からは変えられない。「すべて設定で変えられる」という方針からは外れているので、調整が必要になったら `packages/contracts/src/settings/sections.ts` に移す候補である。

| 値                                                        | 場所                                                  |
| --------------------------------------------------------- | ----------------------------------------------------- |
| 使うカメラ(ブラウザの既定)                                | `apps/kiosk/src/features/camera/useCamera.ts`         |
| 描画の上限 約 30fps(32 ms)、`devicePixelRatio` の上限 1   | `apps/kiosk/src/features/scanner/CyanotypeCamera.tsx` |
| 現れる演出の長さ 1600 ms                                  | 同上(`DEVELOP_MS`)                                    |
| 5 段階の量子化、ノイズの割合 35%・1 秒 9 回、周辺減光 55% | 同上(フラグメントシェーダー)                          |
| 代わりの表示のフィルター、点の濃さ 30%、周辺減光 55%      | 同上(`CssCamera`)                                     |

## 未実装

次のものはまだない。計画は [設計方針と計画](../overview/design-plan.md) にある。

- カメラの選択(複数のカメラから選ぶ)。
- 本番機での Chromium の設定(カメラ許可のポリシーなど)と、それを置く `prod/`。
