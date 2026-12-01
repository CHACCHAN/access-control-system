# 本番機の導入と運用

## 概要

本番機(iMac 2012、i7-3770)を、何も入っていない状態から Debian 13 のキオスク端末に仕上げる手順と、入れたあとの更新・退避・障害対応の手順をまとめる。

本番機では、サーバー側(app・PostgreSQL・VOICEVOX)を Docker Compose で動かし、画面はホストの Chromium が Sway の上で全画面に出す。使うファイルはすべてリポジトリの `prod/` にある。設計の理由は [設計方針と今後の計画](../overview/design-plan.md) の「本番機の構成」を参照。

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
  Chromium --> App
```

## `prod/` の中身

| ファイル                    | 置き場所(本番機)                                          | 役割                                                                                                |
| --------------------------- | --------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `compose.yaml`              | `/opt/acs/prod/compose.yaml`(リポジトリのまま使う)        | app・postgres・voicevox。app のイメージのタグを書き換えて更新する                                   |
| `.env.example`              | `/opt/acs/prod/.env` にコピーして書く                     | PostgreSQL のパスワードと時刻帯                                                                     |
| `Dockerfile`                | (本番機では使わない)                                      | app のイメージ。GitHub のリリースで `.github/workflows/release.yaml` がビルドして GHCR に push する |
| `entrypoint.sh`             | (イメージの中)                                            | マイグレーション(`prisma migrate deploy`)を流してからサーバーを起動する                             |
| `host/sway.config`          | `/etc/acs/sway.config`                                    | キオスク用の Sway の設定。バー・枠・キーバインドなし、カーソルを隠す、`acs-kiosk` を起動する        |
| `host/acs-kiosk`            | `/usr/local/bin/acs-kiosk`                                | app が応答するまで待ってから Chromium をキオスクモードで開く。閉じたり落ちたりしたら開き直す        |
| `host/chromium-policy.json` | `/etc/chromium/policies/managed/acs-kiosk.json`           | カメラの許可を聞かない、自動再生を許す、翻訳・パスワード保存・ダウンロード・開発者ツールを止める    |
| `host/kiosk.bash_profile`   | `/home/kiosk/.bash_profile`                               | tty1 に自動ログインしたときだけ Sway を起動する                                                     |
| `host/autologin.conf`       | `/etc/systemd/system/getty@tty1.service.d/autologin.conf` | tty1 に kiosk ユーザーで自動ログインする                                                            |

データは `prod/data/`(`postgres/` と `models/`)、DB の退避は `prod/backups/` に置く。どちらも git 管理外。

### 待ち受けるアドレス

設定画面にパスワードがないので、LAN からは SSH 以外に何も届かないようにしている。

| 待ち受け        | アドレス          | 理由                                                                                               |
| --------------- | ----------------- | -------------------------------------------------------------------------------------------------- |
| app(画面と API) | `127.0.0.1:3000`  | `network_mode: host` で動かし、app 自身が `127.0.0.1` で待ち受ける(`HOST`)。`0.0.0.0` にしないこと |
| PostgreSQL      | `127.0.0.1:5432`  | ホストのネットワークにいる app から届くように、ホストの `127.0.0.1` にだけ公開する                 |
| VOICEVOX        | `127.0.0.1:50021` | 同上                                                                                               |
| SSH             | すべて            | 管理用                                                                                             |

app をホストのネットワークで動かすのは、ステータス行にホストの IP と通信量を出すため(→ [kiosk-operations.md](kiosk-operations.md))。Docker が作るブリッジ(`docker0`、`br-…`)は、設定の `monitor.hiddenInterfaces` の初期値で表示から外している。

## 用意するもの

- iMac 2012 本体(macOS は消える)と、有線 LAN(Wi-Fi は使わない前提)
- 1 GB 以上の USB メモリ(インストーラー用)と、導入のときだけ使う USB キーボード
- 内蔵カメラが使えないときのための USB カメラ(UVC 対応のもの)
- インターネットへの接続(Debian・Docker のリポジトリ、GHCR、モデルの取得元の GitHub に届くこと)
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
| 最初のユーザー         | 管理用のユーザー(例: `admin`)。キオスク用のユーザーはあとで別に作る                       |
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

## 4. サーバー側を動かす

### リポジトリと設定

```sh
sudo git clone https://github.com/CHACCHAN/access-control-system.git /opt/acs
sudo chown -R "$USER": /opt/acs
cd /opt/acs/prod

cp .env.example .env
chmod 600 .env
sed -i "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$(openssl rand -hex 24)/" .env

mkdir -p data/postgres data/models backups
# app のコンテナは uid 1000 で動き、ここにモデルを書く
sudo chown 1000:1000 data/models
```

- `POSTGRES_PASSWORD` は、`data/postgres` が空の状態で初めて起動したときに DB に登録される。**あとから `.env` だけを書き換えると app が DB に入れなくなる**。変えるときは DB の中のパスワードも `ALTER USER` で変える。
- `.env` に書くのは起動に必要な値だけ。アプリの動作(上流 API、しきい値、文言など)はキオスクの設定画面で変える。

### イメージを取って起動する

app のイメージは GHCR(`ghcr.io/chacchan/access-control-system`)にある。使うバージョンは `compose.yaml` の app の `image` のタグで決まる。GitHub のリリース(例: `v2.0.0`)を公開すると、同じ番号のタグ(`2.0.0`)が作られる。

パッケージが非公開のときは、先に GHCR にログインする。GitHub で `read:packages` だけを付けたトークン(classic)を作り、パスワードを聞かれたら貼る。

```sh
docker login ghcr.io -u <GitHub のユーザー名>
```

```sh
docker compose pull
docker compose up -d
docker compose ps
```

- 最初の起動では、app がマイグレーションを流し、顔のモデル(InsightFace の buffalo_l、約 289 MB の zip から必要な 3 つ)と手のモデル(約 8 MB)を GitHub から `data/models/` に取る。取得が終わるまで、キオスクのカメラ映像の左下に「顔認識の準備をしています」と出る。進み具合は `curl -s 127.0.0.1:3000/api/vision/models` と `curl -s 127.0.0.1:3000/api/vision/hand-models` で見られる(ログには出ない)。
- `docker compose ps` で app が `healthy` になれば、サーバー側は動いている。`curl -s 127.0.0.1:3000/api/health` でも確かめられる。
- 3 つのサービスは `restart: unless-stopped` なので、電源を入れ直すと自動で起動する。

> GHCR にまだイメージがないとき(リリース前)は、本番機でビルドもできる。時間はかかる: `docker build -f prod/Dockerfile --build-arg APP_VERSION=<版> -t ghcr.io/chacchan/access-control-system:<版> /opt/acs`

## 5. 画面を出す(Sway と Chromium)

### パッケージ

```sh
sudo apt install -y sway chromium fonts-noto-cjk pipewire-audio wireplumber firmware-misc-nonfree
```

| パッケージ                        | 使い道                                                     |
| --------------------------------- | ---------------------------------------------------------- |
| `sway`                            | Wayland のコンポジタ。Chromium を全画面で出すだけに使う    |
| `chromium`                        | キオスクの画面                                             |
| `fonts-noto-cjk`                  | 日本語の予備のフォント(画面の文字はキオスクに同梱している) |
| `pipewire-audio` と `wireplumber` | 音声(効果音と読み上げ)                                     |
| `firmware-misc-nonfree`           | GPU(nouveau)などのファームウェア                           |

GPU(Kepler 世代の NVIDIA)はカーネルの nouveau で動かす。NVIDIA の公式ドライバーは入れない。

### キオスク用のユーザーと設定ファイル

キオスク用のユーザー `kiosk` を、パスワードなし(パスワードでログインできない)で作る。自動ログインだけで使う。

```sh
sudo adduser --disabled-password --comment "ACS kiosk" kiosk
sudo usermod -aG video,render,audio kiosk

cd /opt/acs/prod/host
sudo install -Dm644 sway.config /etc/acs/sway.config
sudo install -Dm755 acs-kiosk /usr/local/bin/acs-kiosk
sudo install -Dm644 chromium-policy.json /etc/chromium/policies/managed/acs-kiosk.json
sudo install -Dm644 -o kiosk -g kiosk kiosk.bash_profile /home/kiosk/.bash_profile
sudo install -Dm644 autologin.conf /etc/systemd/system/getty@tty1.service.d/autologin.conf
sudo systemctl daemon-reload
sudo reboot
```

再起動すると、tty1 に kiosk で自動ログインし、Sway が紺の画面を出す。app が応答したら Chromium がキオスクモードで `http://127.0.0.1:3000/kiosk` を開く。

- `http://127.0.0.1` は安全なオリジンとして扱われるので、カメラも WASM のマルチスレッド推論(`SharedArrayBuffer`)も HTTPS なしで使える。カメラの許可は管理ポリシー(`VideoCaptureAllowedUrls`)で済ませているので、許可のダイアログは出ない。
- ポートを 3000 から変えたときは、`acs-kiosk`(`ACS_BASE_URL`)と `chromium-policy.json` の URL もそろえる。
- 文字や画面が小さすぎるときは、`/etc/acs/sway.config` の `scale` を上げる(例: `1.5`)。
- Sway には操作用のキーバインドを置いていない。管理は SSH か、Ctrl+Alt+F2 で tty2 に移って管理用のユーザーで行う(Ctrl+Alt+F1 で画面に戻る)。

## 6. 動作の確認

| 確かめること           | やり方                                                                                                                                                             |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| サービスが動いている   | `docker compose ps` で app と postgres が `healthy`、voicevox が `running`                                                                                         |
| LAN に出ていない       | `sudo ss -tlnp` で、3000・5432・50021 が `127.0.0.1` だけで待ち受けている(22 の SSH 以外はすべて `127.0.0.1`)                                                      |
| バージョン             | 設定 › システムの「このソフトウェアについて」に、`compose.yaml` のタグと同じバージョンが出る                                                                       |
| カメラ                 | 待ち受けの画面にカメラの映像が出る。`ls /dev/video*` でデバイスがあるか                                                                                            |
| 音                     | 設定 › 読み上げの「この声で聞く」で声が出る。効果音の項目を動かすと試し聞きの音が出る                                                                              |
| ステータス行           | 画面の下端に CPU・メモリ・温度と、有線 LAN の IP が出る                                                                                                            |
| 上流 API               | 設定 › 上流 API に URL と API トークンを入れて保存すると、下の「いまのつながり」に取り込んだ人数と「つながっています」が出る。待ち受けの一覧に上流のメンバーが並ぶ |
| 顔の登録と認識         | 1 人登録して、カメラの前に立つと本人確認の画面が出る                                                                                                               |
| 電源を入れ直しても戻る | `sudo reboot` のあと、キーボードに触らずに待ち受けの画面まで戻る                                                                                                   |

## 運用

### 新しいバージョンを出す(開発する側)

1. `main` に変更を入れ、Actions の `ci` が通っていることを確かめる。
2. GitHub の Releases で新しいリリースを作り、タグを `v<版>`(例: `v2.0.1`)にして公開する。
3. Actions の `release`(`.github/workflows/release.yaml`)が `prod/Dockerfile` でイメージを作り、`ghcr.io/chacchan/access-control-system:<版>` に push する。プレリリースでなければ `latest` も付く。設定 › システムに出るバージョンは、このタグの番号になる。
4. 初めて push したときは、GitHub のプロフィールの Packages でこのパッケージの公開範囲を確かめる。非公開のままなら、本番機で `docker login ghcr.io` が要る。

### 更新

更新はターミナルから手で行う(設定画面からの更新はない)。

```sh
cd /opt/acs/prod
# 1. 念のため DB を退避する
docker compose exec -T postgres pg_dump -U acs acs > backups/acs-$(date +%F).sql
# 2. app の image のタグを新しいバージョンに書き換える
nano compose.yaml
# 3. 入れ替える(マイグレーションは app の起動時に流れる)
docker compose pull
docker compose up -d
# 4. 画面を新しいものに替える(Chromium を閉じると acs-kiosk が開き直す)
sudo pkill -u kiosk chromium
```

設定 › システムで、バージョンが変わったことを確かめる。

**元に戻す**: タグを前のバージョンに書き戻して `docker compose up -d` する。新しいバージョンのマイグレーションで DB の形が変わっていた場合は、1 で取った退避から戻す(→ [DB の退避と戻し方](#db-の退避と戻し方))。

`compose.yaml` を手で書き換えているので、リポジトリの `prod/` の変更を取り込むとき(`git pull`)はぶつかることがある。先に `git stash` で手元の変更をよけ、`git pull` のあと `git stash pop` で戻す。`prod/host/` のファイルが変わっていたら、[5](#キオスク用のユーザーと設定ファイル) の `install` をやり直す。

postgres と voicevox のイメージは、必要なときだけ上げる。PostgreSQL のメジャーバージョン(`18.x` の `18`)を上げるときは、データの形が変わるので、退避 → `data/postgres` を空にする → 新しいバージョンで起動 → 戻す、の順で行う。

### DB の退避と戻し方

退避(app を止めずに取れる):

```sh
cd /opt/acs/prod
docker compose exec -T postgres pg_dump -U acs acs > backups/acs-$(date +%F).sql
```

毎日自動で取るときは、管理用のユーザーの crontab(`crontab -e`)に書く。30 日より古いものは消す:

```cron
0 3 * * * cd /opt/acs/prod && docker compose exec -T postgres pg_dump -U acs acs | gzip > backups/acs-$(date +\%F).sql.gz && find backups -name 'acs-*.sql.gz' -mtime +30 -delete
```

戻す(今の DB の中身は消える):

```sh
cd /opt/acs/prod
docker compose stop app
docker compose exec -T postgres dropdb -U acs acs
docker compose exec -T postgres createdb -U acs acs
docker compose exec -T postgres psql -U acs -d acs < backups/acs-<日付>.sql
# gzip したもの: gunzip -c backups/acs-<日付>.sql.gz | docker compose exec -T postgres psql -U acs -d acs
docker compose up -d app
```

モデル(`data/models/`)は退避しなくてよい。消えても起動時に取り直す。

### ログ

| 見たいもの                                  | 場所                                                            |
| ------------------------------------------- | --------------------------------------------------------------- |
| app(マイグレーション、モデルの取得、エラー) | `docker compose logs -f app`(各サービス 10 MB × 3 まで残す)     |
| PostgreSQL・VOICEVOX                        | `docker compose logs postgres` / `docker compose logs voicevox` |
| Chromium の開き直し                         | `/home/kiosk/.local/state/acs/kiosk.log`                        |
| Chromium・Sway の出力                       | `/home/kiosk/.local/state/acs/chromium.log`、`sway.log`         |
| OS                                          | `journalctl -b`                                                 |

### 画面を開き直す・再起動する

| したいこと               | コマンド                                         |
| ------------------------ | ------------------------------------------------ |
| Chromium だけ開き直す    | `sudo pkill -u kiosk chromium`                   |
| Sway ごと開き直す        | `sudo systemctl restart getty@tty1`              |
| サーバー側だけ再起動する | `cd /opt/acs/prod && docker compose restart app` |
| 本体を再起動する         | `sudo reboot`                                    |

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

| 症状                                     | 確かめること                                                                                                                                                                                                                                                                                               |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 紺の画面のまま Chromium が開かない       | app が応答していない。`docker compose ps` と `docker compose logs app`、`curl -s 127.0.0.1:3000/api/health`。`kiosk.log` に開いた記録があるか                                                                                                                                                              |
| app が再起動を繰り返す                   | `docker compose logs app` を見る。「MODELS_DIR に書き込めません」なら `sudo chown -R 1000:1000 data/models`。DB に入れないなら `.env` のパスワードが最初の起動のときと同じか                                                                                                                               |
| `docker compose pull` が `denied` になる | GHCR にログインしているか(非公開のとき)。`compose.yaml` のタグのリリースが公開されていて、Actions の `release` が成功しているか                                                                                                                                                                            |
| モデルの取得が終わらない・失敗する       | 本番機から GitHub に届くか(`curl -sI https://github.com`)。学内のプロキシを通すときは、compose の app の `environment` に `HTTPS_PROXY` を足す。取得元は設定 › 顔と手のモデルで変えられる                                                                                                                  |
| カメラが映らない                         | `ls /dev/video*` にデバイスがあるか。内蔵カメラが認識されないときは USB カメラを使う。解像度は設定 › カメラで変えられる                                                                                                                                                                                    |
| 音が出ない                               | Chromium は PipeWire の既定の出力に鳴らす。`sudo -u kiosk env XDG_RUNTIME_DIR=/run/user/$(id -u kiosk) wpctl status` で出力(Sinks)の `*` が付いたものを確かめ、違えば同じ形で `wpctl set-default <ID>`                                                                                                     |
| 読み上げだけ出ない                       | `docker compose logs voicevox`。`Illegal instruction` で落ちているなら、その版はこの CPU(AVX2 なし)では動かない。動く版のタグを探して `compose.yaml` を変える                                                                                                                                              |
| 粒子や写真の動きが出ない                 | WebGL が使えていない(nouveau で GPU がブロックされているなど)。カメラの表示は CSS の代わりの表示に切り替わるので、動作には差し支えない。`chromium.log` に GPU のエラーがないか                                                                                                                             |
| 上流のメンバーが出ない・状態が届かない   | 設定 › 上流 API の「いまのつながり」に理由が出る。「届きません」なら本番機から上流に届くか(`curl -sI <メンバー一覧の URL>`)。Socket.IO が `Unauthorized` なら API トークンを確かめる。上流に断られて止まった送信は、直してから「止めた送信を送り直す」を押す(→ [上流 API との連携](../server/upstream.md)) |
| 画面が途中で消える                       | Sway は自分では画面を消さない(swayidle を起動していない)。消えるならモニターや本体の省電力の設定を疑う                                                                                                                                                                                                     |
