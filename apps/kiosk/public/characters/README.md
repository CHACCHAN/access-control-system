# キャラクタのモデル

設定「キャラクタ › モデル」の初期値で使う VRM 1.0 モデルです。2026-12-16 に同梱した研究室の 3 体を、元の三面図と表情の画像を使って Blender 5.2.3 LTS で作り直しました。[変更前後の比較画像](../../../../docs/character/model-comparison.jpg) では、各組の左が旧モデル、右が新モデルです。

| ファイル | 表示名 | VRM のモデル名 | 身長 | 三角形数 | 容量 |
| --- | --- | --- | ---: | ---: | ---: |
| `standard.vrm` | 標準 | `StandardSuitAvatar_v4_Ultra` | 1.72 m | 85,320 | 4.49 MiB |
| `chibi.vrm` | ちび | `ChibiBusinessAvatar` | 1.10 m | 84,976 | 4.83 MiB |
| `heroic.vrm` | マッチョ | `HeroicBusinessAvatar` | 1.75 m | 85,320 | 4.51 MiB |

- モデルの ID は拡張子を除いたファイル名です。既存の URL と腕の角度の設定をそのまま使えます。
- 眼鏡、襟、ネクタイ、袖口、指、靴ひもなどを立体で作り、肌、布地、金属、革などに合わせて PBR マテリアルを分けています。骨は従来と同じ 21 本で、指と目の骨はありません。
- 表情は `blink`(まばたき)と `aa`(開口)の 2 種類が動きます。どちらもオン・オフの 2 段階です。`aa` は口の切り替えと同時に顎も動きます。
- VRM の meta にある利用条件は、再配布不可(`allowRedistribution: false`)・個人の非営利のみ(`commercialUsage: personalNonProfit`)です。

編集用の .blend と再出力の手順は、[モデルの編集手順](../../../../.devcontainer/data/characters/remodeled/README.md)を参照してください。

## しぐさの VRMA

しぐさ(手を振る・喜ぶ・お辞儀・うなずく)の VRMA ファイルは同梱していません。使うときは、このフォルダの `motions/` などに置き、設定 › キャラクタ › 反応 の「しぐさの VRMA ファイル」に `/characters/motions/wave.vrma` のように URL を書きます。空のしぐさは、コードで作った動きのままです(→ `docs/character/character.md` の「VRMA のしぐさ」)。
