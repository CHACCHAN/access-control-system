# 顔の登録

## 概要

顔の登録の画面(`/register`)で、だれの顔かを選び(一覧にいなければその場で新しい人として追加し)、カメラの前に立った人の顔を `registration.sampleCount` 枚撮って、その顔ベクトルをサーバーに保存する。保存した顔ベクトルはすぐに全キオスクのギャラリーに配られ、次の解析から照合に使われる([顔認識と本人確認](face-recognition.md))。

顔ベクトル(ArcFace `w600k_r50` の 512 次元)は、待ち受けと同じ Web Worker でブラウザの中で作る。**サーバーは画像を受け取らず、顔ベクトル(数の配列)だけを受け取る。** カメラの画像はブラウザの外に出ず、どこにも保存されない。

待ち受けの画面の右上にある「顔を登録」(`kioskText.registerButton`)を押すと、この画面に移る。`kioskText.registerButton` を空にするとボタンは出なくなり、この画面には URL を直接開いたときだけ入れる。

上流 API から取り込んだ人も、この画面で顔を登録できる。上流とひも付いた人の顔を保存すると、その人の顔の平均を上流へ送る(設定 `upstream.sendFaces` と `upstream.faceEndpoint`。→ [上流 API との連携](../server/upstream.md))。上流にいない人は、この画面で追加できる(この端末だけのメンバー)。

### コードの場所

| 場所                                                | 役割                                                                       |
| --------------------------------------------------- | -------------------------------------------------------------------------- |
| `apps/kiosk/src/pages/RegisterPage.tsx`             | 画面全体。段階(`Step`)の切り替え、撮影、重複確認、保存、待ち受けに戻る時間 |
| `apps/kiosk/src/features/register/MemberPicker.tsx` | 名前で人をさがし、選ぶ・新しく追加する                                     |
| `apps/kiosk/src/features/register/quality.ts`       | 撮れる状態かどうかの判定(`judgeLook`)と、その案内の文                      |
| `apps/kiosk/src/features/register/quality.test.ts`  | `judgeLook` のテスト(`bun test`)                                           |
| `apps/kiosk/src/features/vision/`                   | 顔の解析(待ち受けと共有。[顔認識と本人確認](face-recognition.md))          |
| `packages/vision/src/match.ts`                      | 重複確認に使う `matchFace` と、顔の向きの `faceTurn`                       |
| `apps/server/src/modules/members/`                  | 人の追加・名前の変更・削除                                                 |
| `apps/server/src/modules/face/`                     | 顔ベクトルの保存とギャラリーの配布                                         |
| `packages/contracts/src/members.ts`                 | `memberCreateSchema`・`faceRegisterSchema` など                            |

## 画面の構成

- **左**: カメラ映像(青焼き)。いちばん大きい顔に点線の枠と 106 点(照合できる大きさのときだけ)を重ね、左下にいまの様子(撮れる状態か、撮れないならその理由)を出す。
- **右**: 段階ごとの中身(人を選ぶ、撮る前の案内、撮影の進み具合、結果)。
- **上**: 左に見出し(`registerText.title`)、右に「やめて戻る」(`registerText.back`、押すと待ち受けに戻る。空にするとボタンを出さない)。
- **下端**: 待ち受けに戻るまでの残り時間の線(後述)。

顔の解析の Worker は待ち受けと共有している(`VisionProvider`)。この画面を開いている間、待ち受けの画面(`KioskPage`)は閉じているので、本人確認の画面は出ない。待ち受けの「呼ばない時間」もこのとき消える。

## 流れ

```mermaid
stateDiagram-v2
  state "pick(人を選ぶ)" as pick
  state "ready(撮る前)" as ready
  state "capturing(撮影中)" as capturing
  state "duplicate(重複の確認)" as duplicate
  state "saving(保存中)" as saving
  state "done(登録できた)" as done
  state "failed(登録できなかった)" as failed

  [*] --> pick
  pick --> ready : 一覧から選ぶ・新しい名前を追加
  ready --> pick : やめる・人を消す・選んだ人が一覧から消えた
  ready --> capturing : 撮影を始める
  capturing --> pick : やめる
  capturing --> duplicate : 撮り終えた・ほかの人と一致
  capturing --> saving : 撮り終えた・重複なし
  duplicate --> saving : このまま登録する
  duplicate --> capturing : 撮り直す
  saving --> done : 保存できた
  saving --> failed : 保存できなかった
  failed --> capturing : 撮り直す
  done --> [*] : doneReturnSeconds 後に待ち受けへ
```

図にない遷移として、`pick`・`ready`・`duplicate`・`failed` の間に `registration.idleTimeoutSeconds` なにも操作がなければ待ち受けに戻る。「やめて戻る」はどの段階でも待ち受けに戻る。

| 段階        | 右側に出すもの                                                                  | 顔の解析                               |
| ----------- | ------------------------------------------------------------------------------- | -------------------------------------- |
| `pick`      | 名前の欄と人の一覧(`MemberPicker`)                                              | 検出とランドマークだけ(顔ベクトルなし) |
| `ready`     | 撮る前の案内、撮る枚数の枠、「撮影を始める」「やめる」、「この人を消す」        | 同上                                   |
| `capturing` | 「そのまま動かないでください」、撮れた枚数の枠、「{count} 枚目」、「やめる」    | 顔ベクトルも求める                     |
| `duplicate` | 「この顔は {name}さんとして登録されています」、「このまま登録する」「撮り直す」 | 検出とランドマークだけ                 |
| `saving`    | 見出し「顔を保存しています」(`registerText.saving`)                             | 止める                                 |
| `done`      | 「{name}さんの顔を登録しました」と補足                                          | 止める                                 |
| `failed`    | 「登録できませんでした」とエラーの内容、「撮り直す」                            | 検出とランドマークだけ                 |

## 人を選ぶ(`pick`)

`MemberPicker` が、名前の欄と人の一覧を出す。画面を開くと名前の欄にすぐ入力できる。

- **一覧**: 全員を、追加した順に並べる。名前の右に、登録済みの顔の数(`registerText.faceCount`、既定「顔 {count} 枚」)か、顔がまだないこと(`registerText.noFace`、既定「顔なし」)を出す。押すとその人で `ready` に進む。
- **さがす**: 名前の欄に入れた文字を含む人だけに絞る。比べるときは空白を取り除き、英字の大文字・小文字を区別しない(「山田 太郎」と「山田太郎」は同じとみなす)。
- **新しく追加する**: 入れた名前と同じ人(上の比べ方で)がいなければ、「「{name}」を追加する」(`registerText.addButton`)を出す。押すと、その名前の新しい人として `ready` に進む。**この時点ではまだサーバーに人を作らない。** 顔を保存するときに作るので、撮らずにやめれば何も残らない。
- **Enter キー**: 追加できる名前なら追加する。そうでなく、絞り込んだ結果が 1 人だけなら、その人を選ぶ。
- 名前は前後の空白を除いて 1〜64 文字(`memberNameSchema`)。同じ名前の人を作らないのはこの画面での判断だけで、サーバーは同じ名前を拒まない。
- 一覧が空なら `registerText.emptyList`、さがして見つからなければ `registerText.noMatch` を出す。

この画面には名前を変える操作はない。名前は、待ち受けの一覧でメンバーを押して開く画面(メンバーの操作)で変える(→ [画面仕様](../ui/screens.md))。

**ほかの画面から人を選んで来たとき**: メンバーの操作の画面の「顔を登録する」は `/register?member=<ID>` を開く。この画面は一覧が届いたところで 1 度だけ `member` を見て、その人がいれば `pick` を飛ばして、その人を選んだ `ready` から始める。いなければ(消されたなど)、ふつうに `pick` から始める。

## 撮る前(`ready`)

- 見出しは `registerText.captureLead`(既定「{name}さんの(改行)顔を撮ります」)、その下に `registerText.captureHint`。すでに顔がある人を選んだときは、`registerText.replaceNote`(既定「いま登録されている顔は、新しく撮った顔に置き換わります」)も出す。
- 撮る枚数(`registration.sampleCount`)だけ小さな枠を並べる。撮れたものから塗る。
- 「撮影を始める」は、顔認識の準備ができていて(`VisionState` が `ready`)カメラが `live` のときだけ押せる。顔が撮れる状態かどうかは問わない。始めたあと、撮れる状態になった瞬間から撮る。
- 「やめる」で `pick` に戻る。
- 既存の人を選んだときは、下に離して「この人を消す」を出す(後述)。
- この段階の間にメンバーの一覧が変わったら(別のキオスクで名前が変わった、など)、選んでいる人の情報も新しくする。その人が消えていたら `pick` に戻る。

## 撮れる状態の判定(`judgeLook`)

解析の結果が届くたびに、いちばん大きい顔(`primary`)について、撮れる状態かどうかを次の順に調べる(`apps/kiosk/src/features/register/quality.ts`)。最初に当たったものが結果になり、その文をカメラの左下に出す。

```mermaid
flowchart TD
  r["解析の結果"] --> nf{"顔が見つかった?"}
  nf -- "いいえ" --> noFace["noFace<br>registerText.lookNoFace"]
  nf -- "はい" --> many{"幅が minFaceWidthRatio × bystanderRatio 以上の顔が<br>2 つ以上ある?"}
  many -- "はい" --> lm["many<br>registerText.lookMany"]
  many -- "いいえ" --> small{"いちばん大きい顔の幅 / 映像の幅が<br>recognition.minFaceWidthRatio 未満?"}
  small -- "はい" --> ts["tooSmall<br>registerText.lookTooSmall"]
  small -- "いいえ" --> turn{"顔の向き turn が<br>registration.maxTurn を超える?"}
  turn -- "はい" --> lt["turn<br>registerText.lookTurn"]
  turn -- "いいえ" --> ok["ok<br>registerText.lookOk"]
```

| 結果       | 条件                                                                              | 文言のキー                  | 既定                                         |
| ---------- | --------------------------------------------------------------------------------- | --------------------------- | -------------------------------------------- |
| `noFace`   | 顔が 1 つも見つからない                                                           | `registerText.lookNoFace`   | 顔が見えません。カメラの正面に立ってください |
| `many`     | 「映っている人」とみなす大きさの顔が 2 つ以上ある                                 | `registerText.lookMany`     | カメラに映るのを 1 人だけにしてください      |
| `tooSmall` | いちばん大きい顔の幅が、映像の幅の `recognition.minFaceWidthRatio`(既定 0.22)未満 | `registerText.lookTooSmall` | もう少しカメラに近づいてください             |
| `turn`     | 顔の向き(`turn`)が `registration.maxTurn`(既定 0.25)を超える                      | `registerText.lookTurn`     | 顔をまっすぐカメラに向けてください           |
| `ok`       | 上のどれでもない                                                                  | `registerText.lookOk`       | そのままで大丈夫です                         |

- **1 人だけか**: 見つけたすべての顔のうち、幅が「顔の最小サイズ × `registration.bystanderRatio`(既定 0.6)」以上のものを「映っている人」として数える。照合できる大きさより少し小さい人まで数えて、後ろの人の顔を取り違えて撮らないようにしている。1 にすると照合できる大きさの顔だけを、0 にすると見つけた顔をすべて数える。
- **大きさ**: 待ち受けの照合と同じ `recognition.minFaceWidthRatio` を使う。照合できない大きさの顔を登録しても役に立たないためである。この値を変えると待ち受けの照合にも効く。
- **向き**: 位置合わせの 5 点から求めた `turn` を使う([顔認識と本人確認](face-recognition.md) の「顔の向き」)。鼻が両目の中点から横にどれだけずれているかを目の間隔で割った値で、正面なら 0。首をかしげても値は変わらず、上下の向きは測らない。

モデルの準備中・カメラが使えないときは、この判定の代わりに待ち受けと同じ文(`kioskText.modelsPreparing`・`kioskText.modelsFailed`・`kioskText.cameraStarting`・`kioskText.cameraUnavailable`)を出す。

## 撮影(`capturing`)

「撮影を始める」を押すと、撮った顔ベクトルを空にして `capturing` に進む。

- 解析の間隔は `registration.sampleIntervalMs`(既定 350 ミリ秒)と `recognition.intervalMs`(既定 400 ミリ秒)の短いほうにする。撮影中だけ顔ベクトルも求め(`embed: true`)、いちばん大きい顔だけを詳しく調べる(`maxFaces: 1`)。
- 解析の結果ごとに、`judgeLook` が `ok` で、いちばん大きい顔に顔ベクトルがあり、前に撮ってから `registration.sampleIntervalMs` 以上たっていれば、その顔ベクトルを 1 枚として足す。最初の 1 枚は、撮れる状態になればすぐに撮る。
- 撮れない状態の間は撮らずに待つ。1 枚撮るたびに効果音 `shutter` を鳴らし、枚数に合わせて 1 段ずつ高くする。枠を 1 つ塗り、「{count} 枚目」(`registerText.progress`。`{count}` はいま撮ろうとしている枚目)を進める。
- `registration.sampleCount`(既定 5 枚)に届いたら、重複の確認と保存に進む。
- 撮影中は粒子がカメラの枠に集まり、撮り終えると散る。
- 「やめる」を押すと、撮った分を捨てて `pick` に戻る。

撮影中は待ち受けに戻る時間を数えない(後述)。カメラの前から人がいなくなっても、撮影の段階のまま待ち続ける。

保存するのは撮った顔ベクトルそのもの(枚数分)で、平均したものではない。照合ではその人の顔のうちいちばん似ている 1 本との類似度を使うので、枚数が多いほど、そのときどきの顔の違いに強くなる。

## ほかの人との重複の確認(`duplicate`)

`registration.checkDuplicate` が有効(既定)なら、撮り終えたときに、撮った顔ベクトルの平均(足し合わせて長さ 1 にそろえたもの)を、キオスクが持っているギャラリーと照合する。

- 比べる相手は、既存の人の撮り直しならその人を除いた全員、新しい人なら全員。
- `matchFace` を `recognition.matchThreshold`(既定 0.5)で使い、2 位との差は見ない。いちばん似ている人の類似度が閾値以上なら、その人と同じ顔とみなす。
- 同じ顔の人がいれば、効果音 `notice` を鳴らし、`registerText.duplicate`(既定「この顔は {name}さんとして登録されています。このまま登録しますか」、`{name}` は似ていた人)を出す。
  - 「このまま登録する」(`registerText.duplicateContinue`): 確認をもう一度せずに保存する。
  - 「撮り直す」(`registerText.retake`): 撮った分を捨てて `capturing` からやり直す。

同じ人が別の名前で 2 回登録されると、待ち受けの照合ではその人の顔がいつも 2 人の間で 2 位との差がつかず、だれとも一致しなくなる。この確認は、それと、選ぶ名前を間違えたまま撮ることを防ぐためにある。

## 保存(`saving`)

```mermaid
sequenceDiagram
  participant K as 登録の画面
  participant M as members モジュール
  participant F as face モジュール
  participant DB as PostgreSQL

  opt 新しく追加する人
    K->>M: POST /api/members(名前)
    M->>DB: Member を作る(状態は registration.initialStatus)
    M-->>K: 201 MemberView(id を含む)
  end
  K->>F: PUT /api/faces/:memberId(顔ベクトルの配列、replace は true)
  F->>F: 1 本ずつ長さ 1 にそろえる
  F->>DB: 1 つのトランザクションで、その人の顔を消して入れ直す
  F-->>K: 200 登録後の顔の数
  F-->>K: WebSocket で faces.changed と members.changed
```

保存している間は顔の解析を止め、見出しに `registerText.saving`(既定「顔を保存しています」)を出す。

新しく追加する人は、`POST /api/members` が成功した時点でサーバーにいる。そのあと `PUT /api/faces/:memberId` だけが失敗したときは、画面は追加できた人を覚えておき(`Target` を `{ kind: "existing", member, added: true }` に替える)、「撮り直す」とその人に顔を保存し直す。同じ名前の人をもう一度追加することはない。

### `POST /api/members`(新しい人だけ)

| 項目 | 内容                                                                                    |
| ---- | --------------------------------------------------------------------------------------- |
| 本文 | `{ "name": "<名前>" }`(前後の空白を除いて 1〜64 文字)                                   |
| 応答 | 201 `MemberView`(`id`・`name`・`status`・`since`・`iconUrl`・`upstreamId`・`faceCount`) |

最初の状態は `registration.initialStatus`(既定「帰宅」)。`upstreamId` は空のまま作る。上流に同じ名前の人が 1 人だけいれば、次の取り込みでひも付くか、上流の人にまとめられる(→ [上流 API との連携](../server/upstream.md))。作ったあとイベントバスに `members.changed` を流す。

### `PUT /api/faces/:memberId`

| 項目 | 内容                                                                                                |
| ---- | --------------------------------------------------------------------------------------------------- |
| パス | `memberId` はメンバーの UUID                                                                        |
| 本文 | `{ "vectors": [[512 個の数], …], "replace": true }`(`faceRegisterSchema`)                           |
| 応答 | 200 `{ "count": <その人の顔の数> }`。その人がいなければ 404 `{ "error": "その人は見つかりません" }` |

- `vectors` は 1〜20 本で、1 本は有限の数ちょうど 512 個。合わなければ 400。
- 顔ベクトル 1 本はおよそ 10 KB の JSON になる。既定の 5 枚なら 50 KB 程度。
- サーバーは受け取った顔ベクトルを 1 本ずつ長さ 1 にそろえてから保存する(すべて 0 で長さが 0 のベクトルは、`faceVectorSchema` が 400 で断る)。
- `replace` が `true` なら、その人のキオスクで登録した顔(`source = "local"`)をすべて消してから入れる。上流から届いた顔(`source = "upstream"`)は残す(上流の顔は取り込みでだけ入れ替える)。`false` なら今までの顔に足す。`replace` を省くと `true` になる。**キオスクはいつも `true` で送る**ので、撮り直すと前の顔は置き換わる(足していく操作は画面にはない)。
- 1 本ずつ `FaceDescriptor` の 1 行になり、`source` は `local`(キオスクで撮ったもの)。
- 保存したあと、イベントバスに `faces.changed` と `members.changed`(顔の数が変わるため)を流す。各キオスクはギャラリーを取り直し、次の解析から新しい顔で照合する([顔認識と本人確認](face-recognition.md) の「ギャラリーの配り方」)。

API の一覧は [HTTP API と WebSocket](../api/http-api.md)、テーブルは [データベース](../server/database.md) にある。

## 登録できたとき(`done`)と、できなかったとき(`failed`)

- **登録できた**: 効果音 `registered` を鳴らし、`registerText.saved`(既定「{name}さんの(改行)顔を登録しました」)と `registerText.savedHint` を出す。顔の解析とカメラのキャプションは止め、`registration.doneReturnSeconds`(既定 5 秒)後に待ち受けに戻る。
- **登録できなかった**: 効果音 `failed` を鳴らし、見出しに `registerText.failed`、その下に何が起きたかを出す。「撮り直す」で `capturing` からやり直す。

| 起きたこと                                      | 見出しの下の文(キー)               | 既定                                                                                                             | 撮り直すと                       |
| ----------------------------------------------- | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| 新しい人を追加できなかった(`POST /api/members`) | `registerText.failedAdd`           | {name}さんを一覧に追加できませんでした({reason})                                                                 | 人の追加からやり直す             |
| 新しい人は追加できたが、顔を保存できなかった    | `registerText.failedFacesAfterAdd` | {name}さんは一覧に追加しましたが、顔を保存できませんでした({reason})。撮り直すと、同じ{name}さんに顔を保存します | 追加できた人に、顔だけ保存し直す |
| 一覧から選んだ人の顔を保存できなかった          | `registerText.failedFaces`         | 顔を保存できませんでした({reason})                                                                               | 同じ人に保存し直す               |

`{reason}` は失敗の理由で、サーバーが断ったときは「HTTP 500」のような応答の番号、サーバーに届かなかったときはブラウザの例外の文(「Failed to fetch」など)になる。追加できた人で撮り直してまた失敗したときも、`registerText.failedFacesAfterAdd` を出す。撮り直さずに「やめて戻る」と、追加した人は顔なしで一覧に残る。

## 人を消す

既存の人を選んだ `ready` の段階で、画面の下に「この人を消す」(`registerText.deleteMember`、空にすると出さない)を出す。出すのはこの端末だけのメンバー(`upstreamId` が空。`isLocalMember`)のときだけで、上流 API のメンバーには出さない(サーバーも 409 で断る)。押すと、その場に確認(`registerText.deleteConfirm`、既定「{name}さんを一覧から消しますか。登録した顔も消えます」)と「消す」「やめる」を出す。

「消す」で `DELETE /api/members/:id` を送る。

- サーバーはその人を消し、その人の顔ベクトル(`FaceDescriptor`)と在室状態の履歴(`AttendanceEvent`)も一緒に消える(外部キーの `onDelete: Cascade`)。
- 応答は 204。その人がいなければ 404。
- イベントバスに `members.changed` を流し、その人が顔を持っていれば `faces.changed` も流す。
- 画面は、204 か 404 なら `pick` に戻る。それ以外の失敗では何も出さず、そのままになる。

## 待ち受けに戻る時間

キオスクに登録の画面が開いたまま残らないよう、操作がなければ待ち受け(`/kiosk`)に戻る。

| 段階                                      | 戻るまでの時間                                |
| ----------------------------------------- | --------------------------------------------- |
| `pick` / `ready` / `duplicate` / `failed` | `registration.idleTimeoutSeconds`(既定 90 秒) |
| `capturing` / `saving`                    | 戻らない                                      |
| `done`                                    | `registration.doneReturnSeconds`(既定 5 秒)   |

- 画面に触れる(`pointerdown`)、キーを押す(`keydown`)、段階が変わる、のどれかで最初から数え直す。
- 画面の下端に、戻るまでの残りを細い線(`TimeGauge`、減っていく向き)で示す。数え直すたびに満ちた状態から始まる。

## 効果音

| 場面                                                           | 音                                     | 鳴らし方                                                 |
| -------------------------------------------------------------- | -------------------------------------- | -------------------------------------------------------- |
| 一覧の人を選ぶ、追加ボタン、Enter で選ぶ、「このまま登録する」 | `select`                               | ボタンの `data-sound`(Enter で選んだときは `sound.play`) |
| 「撮影を始める」、「撮り直す」                                 | `begin`                                | `data-sound`                                             |
| 1 枚撮るごと                                                   | `shutter`(枚目ごとに 1 段ずつ高くなる) | `sound.play("shutter", 枚目)`                            |
| ほかの人と同じ顔だった                                         | `notice`                               | `sound.play`                                             |
| 登録できた                                                     | `registered`                           | `sound.play`                                             |
| 登録できなかった                                               | `failed`                               | `sound.play`                                             |
| 人を消す確認の「消す」                                         | `remove`                               | `data-sound`                                             |
| 「やめる」(撮る前・撮影中)、「やめて戻る」                     | `back`                                 | `data-sound`                                             |
| そのほかのボタン(「この人を消す」、消す確認の「やめる」など)   | `tap`                                  | `SoundBridge`(`sound.tapEnabled` で切れる)               |

音の作り方と設定は [効果音と読み上げ](../audio/sound-and-speech.md) にある。

## 設定

この画面に関係する設定だけを挙げる。全項目の一覧は [設定](../settings/settings.md) にある。

### 顔の登録(`registration`)

| キー                              | 設定画面の名前                 | 既定       | 範囲               | 意味                                                           |
| --------------------------------- | ------------------------------ | ---------- | ------------------ | -------------------------------------------------------------- |
| `registration.sampleCount`        | 撮る枚数                       | 5 枚       | 1〜10              | 1 人につき撮る顔の数                                           |
| `registration.sampleIntervalMs`   | 撮る間隔                       | 350 ミリ秒 | 100〜3000          | 1 枚撮ってから次を撮るまでの最短の間隔                         |
| `registration.maxTurn`            | 顔の向きの許容                 | 0.25       | 0.05〜0.6          | これより横を向いていたら撮らない                               |
| `registration.bystanderRatio`     | ほかの人として数える顔の大きさ | 0.6        | 0〜1               | 顔の最小サイズのこの割合以上の顔を「映っている人」として数える |
| `registration.checkDuplicate`     | ほかの人と同じ顔なら知らせる   | 有効       |                    | 重複の確認をするか                                             |
| `registration.initialStatus`      | 追加した人の最初の状態         | 帰宅       | 在室 / 外出 / 帰宅 | `POST /api/members` で作る人の状態(サーバーが使う)             |
| `registration.idleTimeoutSeconds` | 操作がないときに戻るまでの時間 | 90 秒      | 10〜600            | 待ち受けに戻るまでの時間                                       |
| `registration.doneReturnSeconds`  | 登録できたあと戻るまでの時間   | 5 秒       | 1〜60              | 登録できたあと待ち受けに戻るまでの時間                         |

### ほかの節の設定

| キー                                                                                  | 設定画面の名前                        | 既定         | この画面での使い道                                              |
| ------------------------------------------------------------------------------------- | ------------------------------------- | ------------ | --------------------------------------------------------------- |
| `recognition.minFaceWidthRatio`                                                       | 顔の最小サイズ                        | 0.22         | 撮れる顔の大きさの下限。「映っている人」の数え方にも使う        |
| `recognition.matchThreshold`                                                          | 一致とみなす類似度                    | 0.5          | 重複の確認の基準                                                |
| `recognition.intervalMs`                                                              | 照合の間隔                            | 400 ミリ秒   | 解析の間隔(撮影中は `registration.sampleIntervalMs` と短いほう) |
| `vision.detectionSize` / `vision.detectionScore`                                      | 顔検出の解像度 / 顔とみなす確からしさ | 320 px / 0.5 | 顔の検出(待ち受けと同じ)                                        |
| `kioskText.registerButton`                                                            | 顔の登録ボタン                        | 顔を登録     | 待ち受けの右上のボタン。空にすると出さない                      |
| `kioskText.modelsPreparing` / `modelsFailed` / `cameraStarting` / `cameraUnavailable` | 「文言: 待ち受け」の各項目            |              | この画面でも同じ文を出す                                        |

### 文言(`registerText`)

設定の「文言: 顔の登録」。`{name}` は選んだ人(重複の確認では似ていた人)の名前に、`{count}` は数に置き換わる。見出しは改行した所で行を分ける(「(改行)」と書いた所)。空にした文は出さない。ボタンのうち「やめて戻る」「この人を消す」「追加ボタン」は空にするとボタンごと出さない。そのほかのボタン(`start`・`cancel`・`retake`・`duplicateContinue`・`deleteYes`)の文は空にできない(文字のないボタンになるため。空白だけにして保存しても、設定画面がその項目に「ボタンの文言は空にできません」と出す)。`failedAdd`・`failedFaces`・`failedFacesAfterAdd` の `{reason}` は失敗の理由に置き換わる。

| キー                               | 設定画面の名前           | 既定                                                            | 出る場面                           |
| ---------------------------------- | ------------------------ | --------------------------------------------------------------- | ---------------------------------- |
| `registerText.title`               | 画面の見出し             | 顔の登録                                                        | 左上                               |
| `registerText.back`                | 戻るボタン               | やめて戻る                                                      | 右上                               |
| `registerText.pickLead`            | 人を選ぶときの呼びかけ   | だれの顔を(改行)登録しますか                                    | `pick` の見出し                    |
| `registerText.pickHint`            | 人を選ぶときの補足       | 一覧から選ぶか、名前を入れて新しく追加してください              | `pick`                             |
| `registerText.searchPlaceholder`   | 名前の欄の薄い文字       | 名前をさがす・新しく追加する                                    | `pick`                             |
| `registerText.addButton`           | 追加ボタン               | 「{name}」を追加する                                            | `pick`                             |
| `registerText.emptyList`           | 一覧が空のとき           | まだ誰もいません。名前を入れて追加してください                  | `pick`                             |
| `registerText.noMatch`             | さがして見つからないとき | その名前の人はいません                                          | `pick`                             |
| `registerText.faceCount`           | 登録済みの顔の数         | 顔 {count} 枚                                                   | 一覧の名前の右                     |
| `registerText.noFace`              | 顔がまだない人           | 顔なし                                                          | 一覧の名前の右                     |
| `registerText.captureLead`         | 撮る前の呼びかけ         | {name}さんの(改行)顔を撮ります                                  | `ready` の見出し                   |
| `registerText.captureHint`         | 撮る前の補足             | カメラの正面に立ち、枠の中に顔が入ったら始めてください          | `ready`                            |
| `registerText.replaceNote`         | 撮り直すときの注意       | いま登録されている顔は、新しく撮った顔に置き換わります          | `ready`(顔がある人のとき)          |
| `registerText.start`               | 撮影ボタン               | 撮影を始める                                                    | `ready`                            |
| `registerText.capturing`           | 撮影中                   | そのまま動かないでください                                      | `capturing` の見出し               |
| `registerText.progress`            | 撮影の進み具合           | {count} 枚目                                                    | `capturing`                        |
| `registerText.lookNoFace`          | 顔が見えないとき         | 顔が見えません。カメラの正面に立ってください                    | カメラの左下                       |
| `registerText.lookTooSmall`        | 顔が小さいとき           | もう少しカメラに近づいてください                                | カメラの左下                       |
| `registerText.lookMany`            | 顔が複数あるとき         | カメラに映るのを 1 人だけにしてください                         | カメラの左下                       |
| `registerText.lookTurn`            | 横を向いているとき       | 顔をまっすぐカメラに向けてください                              | カメラの左下                       |
| `registerText.lookOk`              | 撮れる状態のとき         | そのままで大丈夫です                                            | カメラの左下                       |
| `registerText.duplicate`           | ほかの人と同じ顔のとき   | この顔は {name}さんとして登録されています。このまま登録しますか | `duplicate`                        |
| `registerText.duplicateContinue`   | そのまま登録するボタン   | このまま登録する                                                | `duplicate`                        |
| `registerText.retake`              | 撮り直すボタン           | 撮り直す                                                        | `duplicate`・`failed`              |
| `registerText.saving`              | 保存中                   | 顔を保存しています                                              | `saving` の見出し                  |
| `registerText.saved`               | 登録できたとき           | {name}さんの(改行)顔を登録しました                              | `done` の見出し                    |
| `registerText.savedHint`           | 登録できたときの補足     | カメラの前に立つと、名前でお呼びします                          | `done`                             |
| `registerText.failed`              | 登録できなかったとき     | 登録できませんでした                                            | `failed` の見出し                  |
| `registerText.failedAdd` ほか 2 つ | 失敗したときの説明       | 上の「登録できなかったとき」の表のとおり                        | `failed` の見出しの下              |
| `registerText.deleteMember`        | 人を消すボタン           | この人を消す                                                    | `ready`(既存の人のとき)            |
| `registerText.deleteConfirm`       | 人を消す前の確認         | {name}さんを一覧から消しますか。登録した顔も消えます            | 人を消す確認                       |
| `registerText.deleteYes`           | 消すボタン               | 消す                                                            | 人を消す確認                       |
| `registerText.cancel`              | やめるボタン             | やめる                                                          | `ready`・`capturing`・人を消す確認 |

## 調整の目安

| 症状                                                            | 見直すところ                                                                                                                                                   |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 「顔をまっすぐカメラに向けてください」が消えない                | `registration.maxTurn` を上げる。カメラが顔の正面にない設置だと、まっすぐ立っても横向きに測られる                                                              |
| 後ろの人がいて「カメラに映るのを 1 人だけにしてください」が出る | 後ろの人が「顔の最小サイズ × `registration.bystanderRatio`」以上の大きさで映っている。後ろの人に離れてもらうか、`registration.bystanderRatio` を上げる         |
| 「もう少しカメラに近づいてください」が出る                      | 近づく。`recognition.minFaceWidthRatio` を下げると撮れるが、待ち受けの照合の基準も一緒に下がる                                                                 |
| 撮影がなかなか終わらない                                        | 撮れる状態が続いていない。カメラの左下の文を見る。解析そのものが遅い(1 回の解析が `registration.sampleIntervalMs` より長い)ときは、枚数 × 解析の時間だけかかる |
| 登録したのに待ち受けで認識が安定しない                          | `registration.sampleCount` を増やして撮り直す。実際に待ち受けで立つ位置・明るさで撮る                                                                          |
| 別の人なのに重複の確認が出る                                    | 重複の確認は `recognition.matchThreshold` を使うので、閾値が低すぎる見込みがある。待ち受けでの取り違えも疑う                                                   |

## 旧実装からの変更点

| 項目               | 旧実装(`legacy` ブランチ)                  | ACS2.0                                                                                                  |
| ------------------ | ------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| 画面               | 待ち受けの左パネルを登録フォームに差し替え | 専用の画面(`/register`)                                                                                 |
| 撮る枚数           | 1 枚                                       | `registration.sampleCount` 枚(既定 5)                                                                   |
| 撮れる条件         | 顔があり、小さすぎない                     | 1 人だけ・大きさ・正面向き(`judgeLook`)                                                                 |
| 保存先             | 上流 API の顔登録の URL へ直接 POST        | 自前のサーバーへ `PUT /api/faces/:memberId`。上流とひも付いた人なら、サーバーが送信キューから上流へ送る |
| 人の追加・削除     | できない(上流のメンバーから選ぶだけ)       | この画面で追加・削除できる                                                                              |
| 重複の確認         | なし                                       | `registration.checkDuplicate`                                                                           |
| 待ち受けに戻る時間 | 60 秒(コードに固定)                        | `registration.idleTimeoutSeconds`・`registration.doneReturnSeconds`                                     |
