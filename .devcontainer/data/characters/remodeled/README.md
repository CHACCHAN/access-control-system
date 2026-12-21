# キオスク用キャラクターの編集

`standard.blend`、`chibi.blend`、`heroic.blend` は Blender 5.2.3 LTS 用です。テクスチャはファイルに埋め込んであります。コレクション別に頭部、上着、腕と手、脚と靴、骨格を編集できます。マテリアルの色には頂点カラー `Tint` を使っています。

- `*-views.png` で正面、斜め、側面、背面を、`*-face.png` で斜めから見た顔とまばたき・開口を確認できます。
- シェイプキー `blink` は `Eyelids • mouth` にあります。`aa` は同じメッシュと `Head • jaw` の両方にあり、同時に 1 にすると口と顎が動きます。
- 骨格は T ポーズが基準です。キオスクでは設定の腕の角度と動作に合わせて上腕を下ろします。

## 再出力

このディレクトリで次のコマンドを実行すると、リポジトリの `apps/kiosk/public/characters/` にある同名の .vrm を更新します。Blender 標準の glTF エクスポーターを使い、書き出し時だけ共通の材質をまとめます。元の .blend は保存し直しません。

```sh
blender --background --factory-startup standard.blend --python-exit-code 1 --python export_vrm.py
blender --background --factory-startup chibi.blend --python-exit-code 1 --python export_vrm.py
blender --background --factory-startup heroic.blend --python-exit-code 1 --python export_vrm.py
```

VRM 1.0 の利用条件、モデル名、バージョン、骨名と表情の定義は `metadata.json` にあります。出力時にボーンとシェイプキーの番号を割り当て直します。テクスチャは .blend に同梱しているため、旧モデルのファイルは不要です。
