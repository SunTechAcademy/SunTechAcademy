# AttendBot — SunTech Academy 勤怠ワーカー

## 現在の構成

既存本体は `src/` のLaravel 12 / PHP、Vite、Fly.io `suntechacademy`（東京）、Supabase PostgreSQLです。
**AttendBotも同じ `suntechacademy` の既存Machine内で動かします。別アプリ・追加worker Machineは使いません。**
SupervisorがPHP-FPM、Nginx、AttendBot（Node.js 24）を別々のプロセスで管理します。
Webアクセスの有無とは関係なくBotが常駐し、Botの異常終了は `autorestart=true` で再起動します。
既存 `src/Dockerfile` にNodeランタイムとBot依存関係を組み込み、Vite 7の要件に合わせてフロントのビルド用Nodeも18から24へ更新し、`src/fly.toml` の既存 `app` プロセスを維持します。

Socket Modeのため `min_machines_running=1` に変更しています。既存の東京Machineを最低1台常時稼働させます。
新しいMachineを追加する設定ではありませんが、以前の自動停止中も稼働時間が計上されるため、**追加費用ゼロとは限りません**。
既存の予備Machineは削除せず、通常どおりFly Proxyが余剰Machineを自動停止します。

既存メモリ256MBを変更せず、BotのV8ヒープ上限を64MBにしています。これはプロセス全体のメモリ上限ではありません。
PHPとBotがメモリ/CPUを共有するため、本番の負荷・OOM状況の確認が必要です。リソース不足時はBotを無効化してから構成を再検討し、自動で増額する設定はありません。

ローカルフォルダはプロジェクト直下の `attendbot/` から **`src/attendbot/`** へ移動しました。
入力済み `.env`・CA証明書の設定は同じ内容を引き継ぎ、本体の `src/.env` と分離しています。
以前作成した `suntechacademy-attendbot` は使いません。そのアプリに対するSecrets登録やデプロイは不要です。

参考：[Flyの最低稼働Machine数](https://fly.io/docs/launch/autostop-autostart/)、[Slack Boltのfetch設定](https://docs.slack.dev/tools/bolt-js/configurations/)。

## 定期動作（Asia/Tokyo固定）

| 時刻 | 動作 |
| --- | --- |
| 月〜金 08:00 | 登録要員全員へDM。各DMに家・出・遅のカスタム絵文字を追加 |
| 月〜金 10:05 | 朝確認が未回答の要員をit営業に1人1件通知。本人へのリマインドDMは送らない |
| 月〜金 17:30 | 登録要員全員へ退勤DM。「退」のカスタム絵文字を追加 |

朝の本文は依頼どおり固定。it営業には確認を投稿せず、回答・未回答・到着見込み・退勤の記録だけを送ります。
家・出は押した本人をメンションして応援、退は本人DMでお疲れ様の返信をします。
遅は「15分以内／30分以内／30分以上／未定」のボタンを同じDMまたはグループのスレッドに返します。
返信先は元投稿のチャンネルです。本人以外のクリック、異なる投稿・前日のボタン、状態変更前の古いボタン、同じボタンの再クリックは記録しません。

グループ回答も当日の回答として扱い、DMと統合して未回答通知を止めます。DMが実際に送信されていない要員を「未回答」とは記録しません。登録外のユーザーのリアクションは処理しません。
同じ投稿で同じ状態を再選択した場合は重複処理しません。別の状態の選択は訂正として履歴を残し、遅刻の到着見込みをリセットします。別の確認投稿で選択した場合はその投稿内にも返信します。
朝・退勤は別レコードなので、朝回答が退勤回答を抑止することはありません。
土日は実行せず、日本の祝日は平日として扱います（祝日除外は今回の指定外）。

ループは約1秒ごとに当日分を確認し、停止からの復帰時も一度だけ補完します。
朝と未回答通知の補完期限は当日12:00、退勤は当日末。過去日への一括遡及投稿は行いません。
8時を過ぎて初めて起動した場合、その時点で朝確認を送り、10:05以降なら次のループでit営業への未回答通知の対象になります。
投稿待ちの未回答通知も送信直前に回答状況を再確認します。

## 環境変数（値をGit・ログに保存しない）

| 名前 | 用途 |
| --- | --- |
| `ATTENDBOT_ENABLED` | `true` のときのみSlack接続・業務処理を開始。既定は `false` |
| `SLACK_BOT_TOKEN` | 既存Bot Token。`chat:write`, `reactions:read`, `reactions:write` |
| `SLACK_APP_TOKEN` | Socket Mode用App Token。`connections:write` |
| `ATTENDBOT_DATABASE_URL` | 既存Supabase PostgreSQL接続URL。専用スキーマの作成・利用権限が必要 |
| `ATTENDBOT_DATABASE_CA` | 必要な場合のみSupabaseのCA証明書PEM。改行または `\n` 形式 |
| `ATTENDBOT_DB_SSL` | 既定 `true`。`false` は使い捨てローカルDBのテスト用のみ |
| `ATTENDBOT_EMOJI_HOME` | 「家」のカスタム絵文字の内部名（コロンを除く） |
| `ATTENDBOT_EMOJI_CLIENT` | 「出」の内部名 |
| `ATTENDBOT_EMOJI_LATE` | 「遅」の内部名 |
| `ATTENDBOT_EMOJI_LEAVE` | 「退」の内部名 |
| `ATTENDBOT_GROUP_ENABLED` | 既定 `false`。グループへの案内・返信・リアクション処理を停止。個人DMとit営業への記録は継続 |
| `ATTENDBOT_GROUP_CHANNEL` | グループを明示的に有効化した場合のみ使用。既定 `C0CQ6AN3C94` |
| `ATTENDBOT_RECORD_CHANNEL` | 記録先。既定 `C08GMH7BLHL` |
| `ATTENDBOT_MEMBERS_FILE` | 任意の要員JSONファイル。既定は同梱 `members.json` |
| `TZ` | コンテナでは `Asia/Tokyo`。時刻計算はOSのTZに依存しない |

絵文字の表示文字から内部名は推測できないため、未設定なら有効化時に起動を拒否します。Slackでカスタム絵文字を選び、実際の名前を指定してください。
要員は `members.json` に `{ "id": "SlackユーザーID", "name": "氏名" }` を追加して再配備します。登録要員は鈴木智哉、Masaya Anzai、城田茜/AkaneShirota、廣瀬優介/YuusukeHirose、風間克己の5名です。
テストに登場する他のIDは模擬データで、配備イメージにはテストを含めません。

`npm start` は `src/attendbot/.env` のみを任意で読み込みます。本体 `src/.env` は自動読込しません。
今回確認した `src/.env` にはSlack用変数名は見つかりませんでした。既にトークンを保存している別のローカル.envから、必要な項目だけを安全なエディタで設定してください。値を表示する必要はありません。
`node-fetch@2` を `clientOptions.fetch` とSocket Mode認証用オプションの両方に渡しています。SDKには本文・トークンを出力しない専用ロガーを渡しています。
DBのTLS証明書検証は有効で、URLの `sslmode` で検証が意図せず無効化されないようにしています。

## DBと重複防止

`npm run migrate` / Fly release commandが冪等なDDLで専用スキーマを作成します。

| テーブル | 保存内容 |
| --- | --- |
| `outbox` | 日付・対象ユーザー・投稿先・用途による一意キー、送信本文、状態、Slack応答のchannel/ts、失敗分類、期限 |
| `prompts` | 実際に送れた確認メッセージのchannel/ts、対象者、日付、朝/退勤 |
| `events` | 処理済みSlack event ID（イベント再配信対策） |
| `attendance` | 日付・ユーザー・朝/退勤ごとの最新状態、時刻、到着見込み、改訂ID、回答元 |
| `history` | 状態変更・到着見込み・未回答の履歴、JST表示の元になるtimestamp |
| `late_buttons` | 本人ID、日付、返信メッセージ、回答改訂ID、選択済み時刻 |

確認・回答・記録を日付と対象で分離し、トランザクション単位のPostgreSQL advisory lockと一意制約で複数ワーカー間を排他します。Supabaseのtransaction poolerでも動く方式です。ローカルstate.jsonやFlyの一時ディスクには依存しません。
通常運用はワーカー1台です。複数台にしても同じDBを必ず共有してください。

Slack APIとDBを一つのトランザクションにはできないため、「Slack成功直後にDB保存前にクラッシュ」した場合の完全なexactly-onceは保証できません。
送信権をDBに確保してからAPIを1回呼び、タイムアウトなど結果不明は `uncertain`、中断した `sending` も2分後に `uncertain` とし、自動再投稿を止めます。APIの内蔵再試行も送信では無効です。
明示的な429はSlackの待機時間に従って再試行。明確なAPI拒否は `failed`、既に追加済みの絵文字は成功として扱います。
そのため異常時は重複回避を優先し、確認が済むまで未送信・絵文字未追加・回答処理不可が残る場合があります。後述の復旧手順が必要です。
DBで確定した回答と記録待ちは再起動後にも残ります。Socket Modeから受信できなかったイベントや、受信直後のDB障害まで自動復元するものではないため、障害時はログとSlack表示を確認し再回答を依頼してください。

## ローカルの安全な検証

```bash
cd src/attendbot
npm ci
npm test
# 既定ではSlackにもDBにも接続しない常駐待機。終了はCtrl-C。
npm start
```

実DBを使うテストもSlackクライアントは完全にモック化しています。
以下はテスト専用DBを起動する例で、パスワードは本番と無関係なテスト用です。

```bash
docker run -d --name attendbot-test-postgres \
  -e POSTGRES_PASSWORD=attendbot-local-test -e POSTGRES_DB=attendbot_test \
  -p 127.0.0.1:55439:5432 postgres:16-alpine
ATTENDBOT_TEST_DATABASE_URL=postgres://postgres:attendbot-local-test@127.0.0.1:55439/attendbot_test npm run test:integration
# テスト専用コンテナだけを片付ける
docker rm -f attendbot-test-postgres
```

テストはlocalhost / `attendbot_test` 以外を拒否します。そのDBの `attendbot` テーブルはテスト時に初期化します。本体DBには向けないでください。

## 本番配備（SunTechAcademyの既存アプリへ）

この構成変更では本番のデプロイ・Secrets登録・DB変更・Slack送信は行っていません。
`src/fly.toml` と `src/Dockerfile` が唯一の本番配備設定です。Botディレクトリに独立した `fly.toml` はありません。
ローカル `.env` の `ATTENDBOT_ENABLED=true` は維持していますが、以下の登録コマンドは初回配備の確認が済むまで**サーバー側だけfalse**にします。

1. SlackのSocket Mode、`reaction_added`、Interactivity & Shortcuts、2チャンネルへの参加を確認します。
2. 既存アプリへの権限を持つアカウントで `fly auth login` します。
3. `src/attendbot` で次を実行します。Botに必要な設定だけを `suntechacademy` にstage登録します。
   Laravel用の `APP_KEY`、`DB_PASSWORD`、`DB_*`、TZ等は送信・変更しません。トークンやURLを画面に表示せず、子プロセスの標準入力経由で送ります。

   ```bash
   # プロジェクトルートから
   cd src/attendbot
   npm run secrets:stage
   ```

4. `src` に移動して、本体とBotを一緒に配備します。**既存Webアプリの更新です**。通常の本番リリースと同様、Webのヘルスチェック・動作確認を行ってください。

   ```bash
   cd ..
   fly config validate --config fly.toml
   fly deploy --app suntechacademy --ha=false
   fly status --app suntechacademy
   ```

   release commandがDBの `attendbot` スキーマだけを準備します。Laravelのテーブル変更はありません。
   Bot設定が全くない場合かつBot無効なら準備をスキップし、Web単体の配備も維持できます。
   設定済みのDBに接続できない場合はrelease commandを失敗させ、正常稼働中の旧Webイメージを更新しません。
   `--ha=false` で新たな冗長Machineの追加を避けます。既存Machine数の変更や縮小コマンドは実行しません。

5. Web画面と `/up` が正常で、Supervisorに `attendbot` があることを確認します。

   ```bash
   fly ssh console --app suntechacademy -C 'supervisorctl status'
   fly logs --app suntechacademy
   ```

   この段階では `AttendBot disabled` が正常です。HTTPヘルスチェックはWebの確認で、BotのSlack接続確認を兼ねません。
   複数Machineが動いている場合は各Machineを確認してください。

6. 下記の手動確認を終え、定期稼働を始める際にだけ次を実行します。**ここから実送信が始まります。**

   ```bash
   fly secrets set ATTENDBOT_ENABLED=true --app suntechacademy
   ```

   Secrets反映で本体のMachineも再起動されるため、再度WebとBotの両方を確認します。
   補完時間内なら、その日の確認が直ちに送られる場合があります。
   `AttendBot worker started (Asia/Tokyo)` が接続後の起動完了ログです。

障害時の停止は `fly secrets set ATTENDBOT_ENABLED=false --app suntechacademy`。
これは本体Machineにも再起動を伴います。緊急にBotだけ止める場合は、稼働中の各Machineで `supervisorctl stop attendbot` を実行します。
Supervisorの手動stopはMachine再起動後に解除されるため、永続的な停止はSecretsもfalseへ戻してください。
今回の配備を戻す場合は既知の正常なWebイメージへのロールバックを行います。専用スキーマは削除せず保存してください。

## デプロイ後のSlack確認（利用者が実行）

現在はグループ通知を無効化しています。以下のグループ関連確認は、明示的に有効化した環境のみが対象です。通常運用では指定チャンネルへの投稿・返信がないことを確認します。

サーバーの `ATTENDBOT_ENABLED=false` を維持し、手動テストプロセスだけを有効にします。

```bash
fly ssh console --app suntechacademy
cd /var/www/html/attendbot
env ATTENDBOT_ENABLED=true node --max-old-space-size=64 lib/main.js --test morning --run acceptance1
```

- DMと朝確認チャンネルに `【動作確認】` 付き朝確認と3絵文字が出ること。it営業には朝確認を投稿しないこと。
- グループで家・出を押すと、実際に押した本人をメンションし、it営業に状態・JST時刻を記録すること。
- DMとグループの遅刻ボタンで、他人のクリックは無視し、本人の到着見込みだけを記録すること。
- Ctrl-Cでテスト終了後、同じrun IDでmorningを再起動しても確認が重複しないこと。
- Ctrl-C後、`--test reminder --run acceptance1` で未回答者のみit営業に通知され、本人にはDMが送られないこと。未回答の確認は新しいrun IDでmorningを送り、回答せず同じIDのreminderを起動します。
- Ctrl-C後、`--test evening --run acceptance1` で退勤DM・グループ投稿と本人への返信、it営業への記録を確認します。

テスト中だけはこのSSHを開いておいてください。定期稼働を有効にした後はMacを閉じても常駐します。
本番とテストはDBのtest_runで分離します。手動テストを終了してから本番を有効化してください。
同じApp Tokenで接続した複数プロセスへSlackイベントが分散するため、本番を有効にしたまま手動テストを並行起動しないでください。

## 送信状態の確認と復旧

```bash
fly ssh console --app suntechacademy -C 'node /var/www/html/attendbot/lib/status.js'
```

`failed` は権限・絵文字名・チャンネル参加などを修正。`uncertain` / 2分以上の `sending` はSlack画面で実際に届いたかを確認します。
重複防止のため自動再送しません。**復旧前に定期稼働を無効化し、手動テストも終了してください。**
DBを安全に参照できる端末で `.env` を読み込み、以下のどれかを実行します（Fly内なら `node lib/reconcile.js ...`）。

```bash
# Slackに届いていないことを確認できた場合だけ再送待ちへ戻す
npm run reconcile -- --not-sent '<statusで確認したjob ID>'
# Slackに届いていた場合は実際のchannel IDとmessage tsを登録。確認投稿・ボタンも復旧。
npm run reconcile -- --sent '<job ID>' '<channel ID>' '<message ts>'
# 再送不要なら取り消す
npm run reconcile -- --cancel '<job ID>'
```

メッセージリンクの `p` 以降の数字は小数点を省略したtsです。末尾6桁の直前に小数点を入れた形式を使用します。
`--sent` はSlackに投稿せずDBの受領情報を補完します。朝/退勤確認の絵文字追加や未回答記録が必要な場合は再びキューに入ります。再有効化後に処理されます。
誤ったchannel/tsや未確認の `--not-sent` は二重投稿や誤紐付けにつながるため、Slack画面と照合してください。
期限切れの確認は再送待ちに戻しても送信しません。古い勤怠の修正が必要な場合は個別に確認してください。

## 変更ファイルと実施済み検証

| ファイル | 役割 |
| --- | --- |
| `lib/main.js` | ワーカー起動、有効/無効切替、Socket Modeイベント受付、定期ループ、終了処理 |
| `lib/engine.js` | 朝・リマインド・退勤、本人確認、回答・履歴・到着見込み |
| `lib/delivery.js` | DB送信キュー、複数プロセス排他、API送信・結果不明時の保留 |
| `lib/db.js`, `sql/001_initial.sql`, `lib/migrate.js` | TLS付きDB接続、専用スキーマ、マイグレーション |
| `lib/slack.js` | Bolt、node-fetch@2、秘密情報を出力しないロガー |
| `lib/config.js`, `lib/time.js`, `members.json` | 環境設定の検証、JST、登録要員 |
| `lib/status.js`, `lib/reconcile.js` | 状態確認、手動復旧（Slack APIは呼ばない） |
| `../Dockerfile`, `../fly.toml`, `../.fly/supervisor/conf.d/attendbot.conf` | 本体と同じMachineのNodeランタイム、常時稼働、自動再起動 |
| `lib/migrate-on-deploy.js`, `scripts/stage-secrets.js` | Web配備時の専用スキーマ準備、Bot設定だけのSecrets登録 |
| `Dockerfile` | Bot単体のローカル検証用イメージ（本番用ではない） |
| `package.json`, `package-lock.json` | 固定依存関係、実行・検証コマンド |
| `.env.example`, `.gitignore`, `.dockerignore` | 値を含まない設定ひな形、秘密情報の除外 |
| `test/unit.test.js`, `test/deployment.test.js`, `test/workflow.integration.js` | 単体・配備・実PostgreSQL＋模擬Slack検証 |
| `test/shared-image.py` | ネットワーク遮断・256MBの共有イメージでWeb起動とBot再起動を検証 |
| このREADME、プロジェクト直下のREADME | 配備・利用・検証・復旧手順 |

実施結果：単体5件と統合13シナリオが成功（Nodeのテスト出力は親テストを含め19 pass）。
ホストNode.jsと、Bot単体のDockerイメージのNode.js 24の両方で確認しています。
Dockerビルド、ネットワーク遮断状態で無効モードが常駐すること、SIGTERMで正常終了すること、Fly TOML構文と常時稼働設定、秘密ファイルのGit除外も確認しました。
依存関係監査は検証時点で0 vulnerabilities。追加ファイルにSlackトークン形式の文字列がないことを確認しました。

過去の独立アプリ構成の検証結果は、この同居構成の本番検証を代替しません。共有イメージ・Supervisorの検証結果は実装時の報告を参照してください。
本番の権限・接続・カスタム絵文字名・実送信・Machine再起動の確認は、上記手順で利用者が行う残作業です。

### 同じMachineへ統合した構成の検証結果

- 単体・配備テスト8件成功。Bot用Secretsだけを既存アプリへstage登録することを、偽のCLIで検証（本番のSecrets登録は未実施）。
- `docker build -t suntechacademy-attendbot:local src` 成功。PHPセキュリティチェック、ViteのNode.js 24ビルド、Ubuntu内でのNode.js 24/Bolt読込を含みます。
- `python3 src/attendbot/test/shared-image.py` 成功。外部ネットワークなし、実Secretsなし、256MB・1CPUでPHP/Nginx/Botが起動し、`/up` が200を返しました。
- BotプロセスをSIGKILLした後、Supervisorによる再起動とWebの200応答を確認しました。
- 共有イメージに本体・Botの `.env` がないことを確認しました。無効モードのアイドル時メモリは約92MiBでした（本番負荷や実Slack接続時の測定ではありません）。
- 本番配備、DBへのDDL適用、Slack実送信、負荷試験は未実施です。既存本体と同じリソースを使うため、本番のメモリとWeb応答の確認が必要です。
