# キャラクタのモデル

設定「キャラクタ › モデル」の初期値で使っている VRM モデルです。研究室で用意したもので、2026-12-16 に同梱しました。

| ファイル       | ID         | 表示名   | 中の名前(VRM の meta)         | 身長   |
| -------------- | ---------- | -------- | ----------------------------- | ------ |
| `standard.vrm` | `standard` | 標準     | `StandardSuitAvatar_v4_Ultra` | 1.72 m |
| `chibi.vrm`    | `chibi`    | ちび     | `ChibiBusinessAvatar`         | 1.10 m |
| `heroic.vrm`   | `heroic`   | マッチョ | `HeroicBusinessAvatar`        | 1.75 m |

- 3 体とも VRM 1.0 です。骨は 21 本(指と目の骨はない)で、マテリアルは PBR です(MToon ではない)。
- 表情で中身があるのは `blink`(まばたき)と `aa`(口を開く)だけです。どちらも「開く / 閉じる」の 2 段階です。ほかの表情(happy・sad など)は名前だけで、動かしても見た目は変わりません。
- VRM の meta にある利用条件は、再配布不可(`allowRedistribution: false`)・個人の非営利のみ(`commercialUsage: personalNonProfit`)です。

## しぐさの VRMA

しぐさ(手を振る・喜ぶ・お辞儀・うなずく)の VRMA ファイルは同梱していません。使うときは、このフォルダの `motions/` などに置き、設定 › キャラクタ › 反応 の「しぐさの VRMA ファイル」に `/characters/motions/wave.vrma` のように URL を書きます。空のしぐさは、コードで作った動きのままです(→ `docs/character/character.md` の「VRMA のしぐさ」)。
