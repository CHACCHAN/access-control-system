# 本番機の導入と運用

## 概要

本番機(iMac 2012、i7-3770)を、何も入っていない状態から Debian 13 のキオスク端末に仕上げる手順と、入れたあとの更新・退避・障害対応の手順をまとめる。

本番機では、サーバー側(app・PostgreSQL・Redis・VOICEVOX・llm)を Docker Compose で動かし、画面はホストの Chromium が Sway の上で全画面に出す。使うファイルはすべてリポジトリの `prod/` にある。導入はリポジトリを clone して `prod/host/setup` を 1 回動かすだけで、そのあとの更新は設定画面から行う(本体のファイルやパッケージの入れ替えも含む)。設計の理由は [設計方針と今後の計画](../overview/design-plan.md) の「本番機の構成」を参照。

```mermaid
flowchart TB
  subgraph Boot["電源を入れると"]
    direction TB
    Systemd["systemd"] --> Docker["Docker"]
    Docker --> Compose["compose のサービス<br/>(restart: unless-stopped)"]
    Systemd --> Getty["getty@tty1<br/>kiosk で自動ログイン"]
    Getty --> Profile["~/.bash_profile"]
    Profile --> Sway["Sway<br/>/etc/acs/sway.config"]
    Sway --> Launcher["acs-kiosk"]
    Launcher -- "/api/health が通るまで待つ" --> Chromium["Chromium キオスクモード<br/>http://127.0.0.1:3000/kiosk"]
  end
  Compose --> App["app :3000<br/>(ホストのネットワーク)"]
  App --> PG[("postgres<br/>127.0.0.1:5432")]
  App --> VV["voicevox<br/>127.0.0.1:50021"]
  App --> RD[("redis<br/>127.0.0.1:6379")]
  App --> LLM["llm<br/>127.0.0.1:8080"]
  Chromium --> App
```

## 本番機の置き場所

リリース(GitHub のタグ `v<版>`)ごとに `prod/` の中身を取り出して置き、データと `.env` は版をまたいで 1 か所に置く。`current` のリンクが、動かしている版を指す。

```text
/opt/acs/                     リポジトリの clone(管理用のユーザーの持ち物)。リリースはここのタグから取り出す
/srv/acs/
├── releases/
│   ├── 2.1.0/                タグ v2.1.0 の prod/ の中身(compose.yaml・host/ など)と release.env
│   └── 2.2.0/
├── current -> releases/2.2.0 動かしている版
└── shared/                   版をまたいで使うもの(compose の project directory)
    ├── .env                  POSTGRES_PASSWORD・TZ・LLM_THREADS(版は書かない)
    ├── data/                 postgres/・models/・redis/・llm/・host/(acs-host への依頼と返事)
    └── backups/              DB の退避
```

- compose は `docker compose --project-directory /srv/acs/shared --env-file shared/.env --env-file releases/<版>/release.env -f releases/<版>/compose.yaml` で動かす。`release.env` には `ACS_VERSION=<版>` だけが書いてあり、app のイメージのタグになる。
- 手で compose を使うときは、同じことをする **`acs-compose`** を使う(例: `acs-compose ps`、`acs-compose logs -f app`)。管理用のユーザーは `docker` グループに入っているので `sudo` は要らない。
- 版のディレクトリは、新しいほうから 3 つ(`ACS_KEEP_RELEASES`)と前の版を残し、それより古いものは更新のたびに片付ける。

## `prod/` の中身

| ファイル                    | 置き場所(本番機)                                          | 役割                                                                                                 |
| --------------------------- | --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `compose.yaml`              | `/srv/acs/releases/<版>/compose.yaml`                     | app・postgres・redis・voicevox・llm。app のイメージのタグは `release.env` の `ACS_VERSION`           |
| `.env.example`              | `/srv/acs/shared/.env`(setup が作る)                      | PostgreSQL のパスワード、時刻帯、LLM のスレッド数(`LLM_THREADS`)                                     |
| `Dockerfile`                | (本番機では使わない)                                      | app のイメージ。GitHub のリリースで `.github/workflows/release.yaml` がビルドして GHCR に push する  |
| `entrypoint.sh`             | (イメージの中)                                            | マイグレーション(`prisma migrate deploy`)を流してからサーバーを起動する                              |
| `host/setup`                | (clone から 1 度だけ動かす)                               | 最初の導入。`/srv/acs` を作り、版を取り出して入れる。前の置き方(clone の `prod/` で動かす)からも移す |
| `host/install`              | `/srv/acs/releases/<版>/host/install`                     | その版を入れる(イメージの取得・本体のファイル・入れ替え・確かめ)。acs-host が更新のたびに呼ぶ        |
| `host/acs-host`             | `/usr/local/libexec/acs-host`                             | 設定画面からの更新・再起動・電源オフ・音量・ログを、root で行う(→ [host-agent.md](host-agent.md))    |
| `host/acs-host.path`        | `/etc/systemd/system/acs-host.path`                       | 依頼のフォルダ(`shared/data/host/requests`)にファイルが置かれたら `acs-host.service` を動かす        |
| `host/acs-host.service`     | `/etc/systemd/system/acs-host.service`                    | `acs-host process` を動かす                                                                          |
| `host/acs-host.env`         | `/etc/acs/host.env`(なければ置く)                         | acs-host と install の設定(置き場所、リポジトリ、kiosk ユーザー、更新を待つ秒数など)                 |
| `host/acs-compose`          | `/usr/local/bin/acs-compose`                              | 動かしている版の `docker compose`                                                                    |
| `host/packages.txt`         | (install が読む)                                          | 入れておく Debian のパッケージ。入っていないものだけを `apt-get install` する                        |
| `host/sway.config`          | `/etc/acs/sway.config`                                    | キオスク用の Sway の設定。バー・枠・キーバインドなし、カーソルを隠す、`acs-kiosk` を起動する         |
| `host/acs-kiosk`            | `/usr/local/bin/acs-kiosk`                                | app が応答するまで待ってから Chromium をキオスクモードで開く。閉じたり落ちたりしたら開き直す         |
| `host/chromium-policy.json` | `/etc/chromium/policies/managed/acs-kiosk.json`           | カメラの許可を聞かない、自動再生を許す、翻訳・パスワード保存・ダウンロード・開発者ツールを止める     |
| `host/kiosk.bash_profile`   | `/home/kiosk/.bash_profile`                               | tty1 に自動ログインしたときだけ Sway を起動する                                                      |
| `host/autologin.conf`       | `/etc/systemd/system/getty@tty1.service.d/autologin.conf` | tty1 に kiosk ユーザーで自動ログインする                                                             |

`host/` のファイルは、どれも install が置く(手で `install` しない)。中身が変わっていなければ置き直さない。

### 待ち受けるアドレス

設定画面にパスワードがないので、LAN からは SSH 以外に何も届かないようにしている。

| 待ち受け        | アドレス          | 理由                                                                                               |
| --------------- | ----------------- | -------------------------------------------------------------------------------------------------- |
| app(画面と API) | `127.0.0.1:3000`  | `network_mode: host` で動かし、app 自身が `127.0.0.1` で待ち受ける(`HOST`)。`0.0.0.0` にしないこと |
| PostgreSQL      | `127.0.0.1:5432`  | ホストのネットワークにいる app から届くように、ホストの `127.0.0.1` にだけ公開する                 |
| VOICEVOX        | `127.0.0.1:50021` | 同上                                                                                               |
| Redis           | `127.0.0.1:6379`  | 同上                                                                                               |
| llm             | `127.0.0.1:8080`  | 同上                                                                                               |
| SSH             | すべて            | 管理用                                                                                             |

app をホストのネットワークで動かすのは、ステータス行にホストの IP と通信量を出すため(→ [kiosk-operations.md](kiosk-operations.md))。Docker が作るブリッジ(`docker0`、`br-…`)は、設定の `monitor.hiddenInterfaces` の初期値で表示から外している。

## 用意するもの

- iMac 2012 本体(macOS は消える)と、有線 LAN(Wi-Fi は使わない前提)
- 1 GB 以上の USB メモリ(インストーラー用)と、導入のときだけ使う USB キーボード
- 内蔵カメラが使えないときのための USB カメラ(UVC 対応のもの)
- インターネットへの接続(Debian・Docker のリポジトリ、GitHub、GHCR、Hugging Face に届くこと)
- 別の PC(SSH で入って作業する)

## 1. Debian 13 を入れる

1. 別の PC で Debian 13 の netinst の ISO(`debian-13.*-amd64-netinst.iso`)を debian.org から取り、USB メモリに書き込む。
2. iMac の電源を入れてすぐ Option(⌥)キーを押し続け、起動ディスクの選択で「EFI Boot」を選ぶ。
3. インストーラーでは次のように選ぶ。ほかは既定のままでよい。

| 項目                   | 選ぶもの                                                                                  |
| ---------------------- | ----------------------------------------------------------------------------------------- |
| 言語・地域・キーボード | 日本語、日本、日本語キーボード(本体に合わせる)                                            |
| ホスト名               | `acs-kiosk` など                                                                          |
| root のパスワード      | **空のまま**にする(最初のユーザーが `sudo` を使えるようになる)                            |
| 最初のユーザー         | 管理用のユーザー(例: `admin`)。キオスク用のユーザーは setup が作る                        |
| ディスクの分割         | 「ガイド - ディスク全体を使う」→ すべてのファイルを 1 つのパーティションに                |
| ソフトウェアの選択     | **「SSH サーバー」と「標準システムユーティリティ」だけ**。デスクトップ環境と GNOME は外す |

4. 終わったら USB メモリを抜いて再起動する。Option キーを押さなくても Debian が起動することを確かめる。起動しないときは、もう一度 Option キーで Debian を選んで起動し、GRUB を Mac が必ず探す場所にも入れる:

```sh
echo "grub-efi-amd64 grub2/force_efi_extra_removable boolean true" | sudo debconf-set-selections
sudo dpkg-reconfigure -f noninteractive grub-efi-amd64
```

Debian 13 のインストーラーは、必要な非自由のファームウェア(有線 LAN や GPU 用)を自分で見つけて入れる。

## 2. 基本の設定

ここからは別の PC から SSH で入って作業する(`ssh admin@<本番機の IP>`)。IP は本体の画面で `ip -4 addr` を実行すると分かる。

```sh
sudo apt update && sudo apt full-upgrade -y
sudo apt install -y curl ca-certificates git
sudo timedatectl set-timezone Asia/Tokyo
timedatectl
```

`timedatectl` の「System clock synchronized」が `yes` でなければ、`sudo apt install -y systemd-timesyncd` を入れる。在室の記録の時刻に使うので、時刻は必ず合わせる。

## 3. Docker を入れる

Docker 公式のリポジトリから入れる(Debian の `docker.io` は使わない)。

```sh
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
sudo tee /etc/apt/sources.list.d/docker.sources >/dev/null <<EOF
Types: deb
URIs: https://download.docker.com/linux/debian
Suites: $(. /etc/os-release && echo "$VERSION_CODENAME")
Components: stable
Signed-By: /etc/apt/keyrings/docker.asc
EOF
sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo usermod -aG docker "$USER"
```

`docker` グループに入れたので、一度ログアウトして入り直す。`docker compose version` が表示されれば終わり。Docker は systemd から自動で起動する。

> `docker` グループのユーザーは root と同じことができる。管理用のユーザーだけを入れ、キオスク用のユーザーは入れない。

## 4. ACS を入れる(setup)

リポジトリを clone し、`prod/host/setup` を root で動かす。

```sh
sudo git clone https://github.com/CHACCHAN/access-control-system.git /opt/acs
sudo chown -R "$USER": /opt/acs
sudo /opt/acs/prod/host/setup
sudo reboot
```

setup は次のことを行う。何度動かしてもよい(途中で止まったら、直してからもう一度動かす)。

1. `/etc/acs/host.env` を置き(`ACS_REPO_DIR` は clone の場所)、acs-host を `/usr/local/libexec/` に入れる。
2. リポジトリのいちばん新しいタグ `v<版>` を選ぶ(`sudo /opt/acs/prod/host/setup 2.1.0` のように版を決めてもよい)。
3. `/srv/acs/shared/.env` を `.env.example` から作る。`POSTGRES_PASSWORD` はここで作る。
4. その版の `prod/` を `/srv/acs/releases/<版>/` に取り出し、イメージを取る。
5. その版の `install` で、パッケージ(`packages.txt`)・キオスク用のユーザー `kiosk`(パスワードではログインできない)・Sway と Chromium の設定・自動ログイン・acs-host のユニット・`acs-compose` を入れ、compose を起動する。
6. `/api/health` がその版を返し、すべてのサービスが動き、acs-host が依頼に答えたら、`/srv/acs/current` をその版に向けて終わる。

最後に「`sudo reboot` で再起動してください」と出たら再起動する。tty1 に kiosk で自動ログインし、Sway が紺の画面を出す。app が応答したら Chromium がキオスクモードで `http://127.0.0.1:3000/kiosk` を開く。

- `/srv/acs` 以外に置くときは、最初の setup のときに `sudo ACS_ROOT=/data/acs /opt/acs/prod/host/setup` とする(`/etc/acs/host.env` に書かれる)。
- `POSTGRES_PASSWORD` は、`data/postgres` が空の状態で初めて起動したときに DB に登録される。**あとから `.env` だけを書き換えると app が DB に入れなくなる**。変えるときは DB の中のパスワードも `ALTER USER` で変える。
- `.env` に書くのは起動に必要な値だけ。アプリの動作(上流 API、しきい値、文言など)はキオスクの設定画面で変える。
- app のイメージ(`ghcr.io/chacchan/access-control-system`)のパッケージが非公開のときは、setup の前に `docker login ghcr.io -u <GitHub のユーザー名>` でログインしておく(パスワードには `read:packages` だけを付けたトークン)。
- GHCR にまだイメージがないとき(リリース前)は、本番機でビルドもできる。時間はかかる: `docker build -f prod/Dockerfile --build-arg APP_VERSION=<版> -t ghcr.io/chacchan/access-control-system:<版> /opt/acs`。

### 最初の起動

- app がマイグレーションを流し、顔のモデル(InsightFace の buffalo_l、約 289 MB の zip から必要な 3 つ)と手のモデル(約 8 MB)を GitHub から `shared/data/models/` に取る。取得が終わるまで、キオスクのカメラ映像の左下に「顔認識の準備をしています」と出る。進み具合は `curl -s 127.0.0.1:3000/api/vision/models` と `curl -s 127.0.0.1:3000/api/vision/hand-models` で見られる(ログには出ない)。
- `acs-compose ps` で app・postgres・redis が `healthy` になれば、サーバー側は動いている。`curl -s 127.0.0.1:3000/api/health` でも確かめられる。
- どのサービスも `restart: unless-stopped` なので、電源を入れ直すと自動で起動する。
- llm は、設定の「セリフを作る」をオンにするまで何も取得しない。オンにすると、モデル(1 GB ほど)を Hugging Face から `shared/data/llm/` に取る。進み具合は設定 › 声と音 › セリフの生成の「LLM」の欄に出る(→ [セリフの作り置き](../audio/lines.md))。

## 5. 画面(Sway と Chromium)について

setup(と更新)の install が入れるので、手で入れるものはない。入れるパッケージは `prod/host/packages.txt`:

| パッケージ                        | 使い道                                                     |
| --------------------------------- | ---------------------------------------------------------- |
| `sway`                            | Wayland のコンポジタ。Chromium を全画面で出すだけに使う    |
| `chromium`                        | キオスクの画面                                             |
| `fonts-noto-cjk`                  | 日本語の予備のフォント(画面の文字はキオスクに同梱している) |
| `pipewire-audio` と `wireplumber` | 音声(効果音と読み上げ)                                     |
| `firmware-misc-nonfree`           | GPU(nouveau)などのファームウェア                           |
| `curl`・`ca-certificates`・`git`  | app の応答の確認、リリースの取り出し                       |

- GPU(Kepler 世代の NVIDIA)はカーネルの nouveau で動かす。NVIDIA の公式ドライバーは入れない。
- キオスク用のユーザー `kiosk` は `video`・`render`・`audio` のグループに入れる。`docker` グループには入れない。
- `http://127.0.0.1` は安全なオリジンとして扱われるので、カメラも WASM のマルチスレッド推論(`SharedArrayBuffer`)も HTTPS なしで使える。カメラの許可は管理ポリシー(`VideoCaptureAllowedUrls`)で済ませているので、許可のダイアログは出ない。
- ポートを 3000 から変えたときは、`acs-kiosk`(`ACS_BASE_URL`)と `chromium-policy.json` の URL もそろえる(リポジトリで変えてリリースする)。
- 文字や画面が小さすぎるときは、`prod/host/sway.config` の `scale` を上げて(例: `1.5`)リリースする。本番機の `/etc/acs/sway.config` を直接書き換えても動くが、次の更新で戻る。
- Sway には操作用のキーバインドを置いていない。管理は SSH か、Ctrl+Alt+F2 で tty2 に移って管理用のユーザーで行う(Ctrl+Alt+F1 で画面に戻る)。

## 6. 本体の操作(acs-host)について

設定画面からの更新・再起動・電源オフ・音量・ログの表示は、app が `shared/data/host/requests` に置いた依頼を、ホストの acs-host(root で動くスクリプト)が片付けて行う。これも setup が入れる。仕組みと安全のための決まりは [host-agent.md](host-agent.md) にある。

- `acs-host` は**必ず `/usr/local/libexec/` に置く**(install がそうする)。`shared/data/host/` などコンテナから書ける場所に置くと、app から root で何でも動かせてしまう。
- `systemctl status acs-host.path` が `active (waiting)` なら動いている。設定 › キオスク本体の「本体(acs-host)」が「つながっています」になる。
- 本番機ごとの設定は `/etc/acs/host.env`(→ [host-agent.md](host-agent.md) の「`/etc/acs/host.env`」)。更新では上書きしない。

## 7. 動作の確認

| 確かめること           | やり方                                                                                                                                                             |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| サービスが動いている   | `acs-compose ps` で app・postgres・redis が `healthy`、voicevox と llm が `running`                                                                                |
| LAN に出ていない       | `sudo ss -tlnp` で、3000・5432・6379・8080・50021 が `127.0.0.1` だけで待ち受けている(22 の SSH 以外はすべて `127.0.0.1`)                                          |
| バージョン             | 設定 › 更新の「今のバージョン」に、`readlink /srv/acs/current` と同じバージョンが出る                                                                              |
| 本体の操作             | 設定 › キオスク本体の「本体(acs-host)」が「つながっています」で、「今の音量」に数字が出る。ログの「サーバー」を押すと app のログが出る                             |
| カメラ                 | 待ち受けの画面にカメラの映像が出る。`ls /dev/video*` でデバイスがあるか                                                                                            |
| 音                     | 設定 › 読み上げの「この声で聞く」で声が出る。効果音の項目を動かすと試し聞きの音が出る                                                                              |
| セリフの生成(使うとき) | 設定 › セリフの生成で「セリフを作る」をオンにして保存し、「LLM」が「使えます」になったら「作って聞く」で声が出る                                                   |
| ステータス行           | 画面の下端に CPU・メモリ・温度と、有線 LAN の IP が出る                                                                                                            |
| 上流 API               | 設定 › 上流 API に URL と API トークンを入れて保存すると、下の「いまのつながり」に取り込んだ人数と「つながっています」が出る。待ち受けの一覧に上流のメンバーが並ぶ |
| 顔の登録と認識         | 1 人登録して、カメラの前に立つと本人確認の画面が出る                                                                                                               |
| 電源を入れ直しても戻る | `sudo reboot` のあと、キーボードに触らずに待ち受けの画面まで戻る                                                                                                   |

## 運用

### 新しいバージョンを出す(開発する側)

1. `main` に変更を入れ、Actions の `ci` が通っていることを確かめる。
2. GitHub の Releases で新しいリリースを作り、タグを `v<版>`(例: `v2.1.0`)にして公開する。
3. Actions の `release`(`.github/workflows/release.yaml`)が `prod/Dockerfile` でイメージを作り、`ghcr.io/chacchan/access-control-system:<版>` に push する。プレリリースでなければ `latest` も付く。設定 › 更新に出るバージョンは、このタグの番号になる。
4. 初めて push したときは、GitHub のプロフィールの Packages でこのパッケージの公開範囲を確かめる。非公開のままなら、本番機で `docker login ghcr.io` が要る。
5. 本番機は `update.checkHours`(初期値 6 時間)ごとにリリースを確かめ、新しければ設定 › 更新の「X に更新する」が押せるようになる。イメージができあがる前に押すと `prepare-failed` になる(何も変わらない)ので、Actions の `release` が終わってから押す。

`prod/` の変更(`compose.yaml` のサービスの追加、`host/` のファイル、`packages.txt` のパッケージ)も、そのタグに入っていれば更新で本番機に入る。新しい版で要る手順(データのディレクトリを作るなど)は、その版の `prod/host/install` に書く。前の版の acs-host が新しい版の install を呼ぶので、install のコマンド(`prepare`・`host`・`up`・`verify`)と終了コードの決まりは変えないこと(→ [host-agent.md](host-agent.md) の「更新」)。

### 更新

ふだんは設定画面から行う。

1. 設定 › 更新を開く。「リポジトリの最新」に新しいバージョンが出ていれば、「X に更新する」が押せる(出ていなければ「今すぐ確かめる」)。
2. 押して確認すると、acs-host が次の順に行う。進み具合は同じ欄に出る。
   1. リポジトリ(`/opt/acs`)のタグを取り直し、`v<版>` の `prod/` を `/srv/acs/releases/<版>/` に取り出す
   2. その版のイメージをすべて取る(ここまでは今の版が動いたまま。うまくいかなければ何も変えずにやめる)
   3. DB を `shared/backups/acs-before-<版>-<日時>.sql.gz` に退避する
   4. 本体のファイルとパッケージを入れる(acs-host 自身も入れ替わる)
   5. `current` を新しい版に向けて `docker compose up -d --remove-orphans` する
   6. 新しい版が `/api/health` に出て、すべてのサービスが動き、acs-host が依頼に答えるまで待つ
3. 入れ替えの間(数分)はキオスクが使えない。新しい app が応答すると、キオスクの画面は自動で読み込み直す(Chromium を開き直さなくてよい)。
4. 決まった時間(`ACS_UPDATE_WAIT_SECONDS`、初期値 600 秒)のうちに 6 がそろわないか、4・5 がうまくいかなければ、前の版の install で本体のファイルを戻し、前の版の compose で動かし直す。記録は設定 › キオスク本体のログ(更新)で見られる。
5. 画面まわり(Sway・Chromium・自動ログイン・パッケージ)が変わったときは、「最後の更新」に再起動の案内と「再起動する」が出る。押すと反映する。

前の版に戻すときも DB はそのままにする。新しいバージョンのマイグレーションで DB の形が変わっていて前のバージョンが動かないときは、3 で取った退避から戻す(→ [DB の退避と戻し方](#db-の退避と戻し方))。

**手で更新する・前の版に戻す**(画面が開かないなど): 設定画面と同じことを、ターミナルで行える。どちらも DB を退避してから入れ替え、だめなら戻す。

```sh
sudo /usr/local/libexec/acs-host run-update 2.2.0   # 新しい版に上げる
sudo /usr/local/libexec/acs-host run-update 2.1.0   # 前の版に戻す(DB はそのまま)
```

### 2.0 の置き方から移す(1 回だけ)

2.0.x では、clone の `prod/` で `docker compose` していた(`/opt/acs/prod/data`・`.env` の `ACS_VERSION`)。この置き方の acs-host は新しい置き方を知らないので、一度だけターミナルで setup を動かす。

```sh
cd /opt/acs && git pull
sudo /opt/acs/prod/host/setup
sudo reboot   # 「再起動してください」と出たら
```

setup は、`/opt/acs/prod/.env` を `/srv/acs/shared/.env` に写し(`ACS_VERSION` は外す)、新しい版のイメージを取ってから、DB を `backups/acs-before-setup-<日時>.sql.gz` に退避し、前のコンテナを止めて `data/`・`backups/` を `/srv/acs/shared/` に移す。前の `/etc/acs/host.env` は `host.env.before-setup` に控える(書き換えていた値があれば、新しい `/etc/acs/host.env` に書き直す)。移したあとの `/opt/acs/prod/.env` は `.env.moved-to-shared` という名前になる(前の置き方で `docker compose up` しても、空の DB で動き出さないように)。このあとの更新は設定画面から行える。

postgres・redis・voicevox・llm のイメージは、必要なときだけ上げる(`compose.yaml` を変えてリリースする)。PostgreSQL のメジャーバージョン(`18.x` の `18`)を上げるときは、データの形が変わるので、退避 → `shared/data/postgres` を空にする → 新しいバージョンで起動 → 戻す、の順で行う。

### DB の退避と戻し方

退避(app を止めずに取れる):

```sh
cd /srv/acs/shared
acs-compose exec -T postgres pg_dump -U acs acs | sudo tee backups/acs-$(date +%F).sql >/dev/null
```

毎日自動で取るときは、root の crontab(`sudo crontab -e`)に書く。30 日より古いものは消す:

```cron
0 3 * * * cd /srv/acs/shared && /usr/local/bin/acs-compose exec -T postgres pg_dump -U acs acs | gzip > backups/acs-$(date +\%F).sql.gz && find backups -name 'acs-*.sql.gz' -mtime +30 -delete
```

戻す(今の DB の中身は消える):

```sh
cd /srv/acs/shared
acs-compose stop app
acs-compose exec -T postgres dropdb -U acs acs
acs-compose exec -T postgres createdb -U acs acs
sudo cat backups/acs-<日付>.sql | acs-compose exec -T postgres psql -U acs -d acs
# gzip したもの: sudo gunzip -c backups/acs-<日付>.sql.gz | acs-compose exec -T postgres psql -U acs -d acs
acs-compose up -d app
```

モデル(`shared/data/models/`・`shared/data/llm/`)は退避しなくてよい。消えても取り直す。Redis(`shared/data/redis/`)も作り直すだけなので退避しない。

### ログ

設定 › キオスク本体の「ログ」で、下の表のログの新しいほうの行(`system.logLines`、初期値 500 行)を出せる。ターミナルでは次の場所にある。

| 見たいもの                                  | 場所                                                                     |
| ------------------------------------------- | ------------------------------------------------------------------------ |
| app(マイグレーション、モデルの取得、エラー) | `acs-compose logs -f app`(各サービス 10 MB × 3 まで残す)                 |
| PostgreSQL・VOICEVOX・Redis                 | `acs-compose logs postgres`・`voicevox`・`redis`                         |
| LLM(モデルの取得・読み込み)                 | `acs-compose logs llm`                                                   |
| Chromium の開き直し                         | `/home/kiosk/.local/state/acs/kiosk.log`                                 |
| Chromium・Sway の出力                       | `/home/kiosk/.local/state/acs/chromium.log`、`sway.log`                  |
| OS                                          | `journalctl -b`                                                          |
| 画面からの更新                              | `/srv/acs/shared/data/host/state/update.log`、`journalctl -u acs-update` |
| acs-host                                    | `journalctl -u acs-host.service`                                         |

### 画面を開き直す・再起動する

| したいこと               | コマンド                                                    |
| ------------------------ | ----------------------------------------------------------- |
| Chromium だけ開き直す    | `sudo pkill -u kiosk chromium`                              |
| Sway ごと開き直す        | `sudo systemctl restart getty@tty1`                         |
| サーバー側だけ再起動する | `acs-compose restart app`                                   |
| 本体を再起動する         | 設定 › キオスク本体の「再起動する」、または `sudo reboot`   |
| 本体の電源を切る         | 設定 › キオスク本体の「電源を切る」、または `sudo poweroff` |

### 停電のあとに自動で起動させる(任意)

Mac は電源が戻っても自動では起動しない。Intel のチップセットの設定(LPC の `GEN_PMCON_3` の `AFTERG3_EN`)を「電源が戻ったら起動する」にしておくと起動するようになる。systemd で起動のたびに書く。

```sh
sudo tee /etc/systemd/system/acs-power-restore.service >/dev/null <<'EOF'
[Unit]
Description=Power on after power failure (Intel PCH AFTERG3_EN = 0)

[Service]
Type=oneshot
ExecStart=/usr/bin/setpci -s 00:1f.0 0xa4.b=0:1

[Install]
WantedBy=multi-user.target
EOF
sudo systemctl enable --now acs-power-restore.service
```

**実機で確かめてから頼ること**: 動いている状態で電源ケーブルを抜き、10 秒ほど待って挿し直す。自動で起動すれば効いている。起動しなければこのサービスは外す(`sudo systemctl disable --now acs-power-restore.service`)。`setpci` がなければ `sudo apt install -y pciutils`。

## うまくいかないとき

| 症状                                   | 確かめること                                                                                                                                                                                                                                                                                               |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| setup が途中で止まった                 | 出た文と `/srv/acs/shared/data/host/state/update.log` を見て直し、もう一度 `sudo /opt/acs/prod/host/setup` する。前の置き方から移す途中なら、`/srv/acs/shared/data` に DB が移っている                                                                                                                     |
| 紺の画面のまま Chromium が開かない     | app が応答していない。`acs-compose ps` と `acs-compose logs app`、`curl -s 127.0.0.1:3000/api/health`。`kiosk.log` に開いた記録があるか                                                                                                                                                                    |
| app が再起動を繰り返す                 | `acs-compose logs app` を見る。「MODELS_DIR に書き込めません」なら `sudo chown -R 1000:1000 /srv/acs/shared/data/models`。DB に入れないなら `shared/.env` のパスワードが最初の起動のときと同じか                                                                                                           |
| 更新が `prepare-failed` になる         | GHCR にログインしているか(非公開のとき)。そのタグのリリースが公開されていて、Actions の `release` が成功しているか                                                                                                                                                                                         |
| モデルの取得が終わらない・失敗する     | 本番機から GitHub に届くか(`curl -sI https://github.com`)。学内のプロキシを通すときは、compose の app の `environment` に `HTTPS_PROXY` を足してリリースする。取得元は設定 › 顔と手のモデルで変えられる                                                                                                    |
| カメラが映らない                       | `ls /dev/video*` にデバイスがあるか。内蔵カメラが認識されないときは USB カメラを使う。解像度は設定 › カメラで変えられる                                                                                                                                                                                    |
| 音が出ない                             | Chromium は PipeWire の既定の出力に鳴らす。`sudo -u kiosk env XDG_RUNTIME_DIR=/run/user/$(id -u kiosk) wpctl status` で出力(Sinks)の `*` が付いたものを確かめ、違えば同じ形で `wpctl set-default <ID>`                                                                                                     |
| 読み上げだけ出ない                     | `acs-compose logs voicevox`。`Illegal instruction` で落ちているなら、その版はこの CPU(AVX2 なし)では動かない。動く版のタグを探して `compose.yaml` を変えてリリースする                                                                                                                                     |
| セリフが作られない                     | 設定 › セリフの生成の「いまの様子」と「LLM」に理由が出る。「応答しません」なら `acs-compose ps llm` と `acs-compose logs llm`(`Illegal instruction` なら、そのイメージはこの CPU で動かない)。「人がいるので待っています」が続くなら、キオスクの前で顔が映り続けていないか                                 |
| 粒子や写真の動きが出ない               | WebGL が使えていない(nouveau で GPU がブロックされているなど)。カメラの表示は CSS の代わりの表示に切り替わるので、動作には差し支えない。`chromium.log` に GPU のエラーがないか                                                                                                                             |
| 上流のメンバーが出ない・状態が届かない | 設定 › 上流 API の「いまのつながり」に理由が出る。「届きません」なら本番機から上流に届くか(`curl -sI <メンバー一覧の URL>`)。Socket.IO が `Unauthorized` なら API トークンを確かめる。上流に断られて止まった送信は、直してから「止めた送信を送り直す」を押す(→ [上流 API との連携](../server/upstream.md)) |
| 設定画面から本体を操作できない         | [host-agent.md](host-agent.md) の「うまくいかないとき」                                                                                                                                                                                                                                                    |
| 画面が途中で消える                     | Sway は自分では画面を消さない(swayidle を起動していない)。消えるならモニターや本体の省電力の設定を疑う                                                                                                                                                                                                     |
