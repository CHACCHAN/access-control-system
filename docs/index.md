# ACS2.0 仕様書

研究室の在室管理キオスク ACS2.0(Bun + Hono のサーバーと、React のキオスク画面)の仕様書。分野ごとにディレクトリを分けて置いている。初めて読むときは「概要」の 2 つから読む。

## 目次

| 分野         | 文書                                                             | 内容                                                                            |
| ------------ | ---------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| 概要         | [overview/architecture.md](overview/architecture.md)             | 全体像・技術スタック・リポジトリ構成・処理の流れ                                |
| 概要         | [overview/design-plan.md](overview/design-plan.md)               | 設計方針・本番機の構成・未実装の機能の設計・未決事項                            |
| カメラ       | [camera/camera-capture.md](camera/camera-capture.md)             | カメラの取得、青焼きの表示、解析へのフレームの渡し方                            |
| 推論         | [vision/inference.md](vision/inference.md)                       | ブラウザ内推論(Worker・onnxruntime-web)、モデルの取得と配信                     |
| 顔認証       | [face-auth/face-recognition.md](face-auth/face-recognition.md)   | 顔の照合、本人確認の画面、呼ばない時間                                          |
| 顔認証       | [face-auth/face-registration.md](face-auth/face-registration.md) | 顔の登録画面と保存                                                              |
| ジェスチャー | [gesture/gesture-control.md](gesture/gesture-control.md)         | 手の形による状態の変更                                                          |
| キャラクタ   | [character/character.md](character/character.md)                 | 待ち受けに重ねる VRM のキャラクタ(歩く・反応・掴む・切り替え・VRMA・プレビュー) |
| 音声         | [audio/sound-and-speech.md](audio/sound-and-speech.md)           | 効果音の合成と VOICEVOX による読み上げ                                          |
| 音声         | [audio/lines.md](audio/lines.md)                                 | LLM によるセリフの作り置き、天気とニュースの話題、Redis への保存                |
| API          | [api/http-api.md](api/http-api.md)                               | HTTP API と WebSocket のイベント                                                |
| サーバー     | [server/modules.md](server/modules.md)                           | モジュールの作り、イベントバス、env                                             |
| サーバー     | [server/database.md](server/database.md)                         | テーブル、マイグレーション、設定の保存                                          |
| サーバー     | [server/upstream.md](server/upstream.md)                         | 上流 API との同期・送信キュー・通知、メンバーのまとめ                           |
| 設定         | [settings/settings.md](settings/settings.md)                     | 設定の仕組みと全項目の一覧(自動生成)                                            |
| 画面         | [ui/screens.md](ui/screens.md)                                   | 待ち受け・本人確認・顔の登録・設定の画面仕様                                    |
| 画面         | [ui/design.md](ui/design.md)                                     | 青焼きのデザイン、色・文字・写真・粒子・動き                                    |
| 運用         | [system/kiosk-operations.md](system/kiosk-operations.md)         | ステータス行と監視、画面の減光・消灯、本体の操作と定時の再起動                  |
| 運用         | [system/host-agent.md](system/host-agent.md)                     | 本体の操作(acs-host): 更新・再起動・電源オフ・音量・ログの仕組み                |
| 運用         | [system/development.md](system/development.md)                   | 開発環境、コマンド、テスト、項目の足し方                                        |
| 運用         | [system/production.md](system/production.md)                     | 本番機の導入(素の Debian 13 から、setup)、置き場所、更新、DB の退避、障害対応   |

## 文書の約束

- 文書はコードに合わせて書く。挙動を変えたら、同じ変更で該当する文書も直す。
- まだ作っていないものは「未実装」と書き、設計は [overview/design-plan.md](overview/design-plan.md) にまとめる。
- 設定項目の一覧([settings/settings.md](settings/settings.md) の後半)は `bun run docs:settings` で作り直す。手で書き換えない。
- 旧実装(v0.7.x)の仕様書は `legacy` ブランチの `docs/` にある。

## クレジット

- 作成者: 中山裕哉(24G3102)
- ライセンス: MIT License([../LICENSE](../LICENSE))
- 背景の写真の出典: `apps/kiosk/public/photos/CREDITS.md`
