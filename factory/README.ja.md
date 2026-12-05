[English](README.md) | **日本語**

# CityAgent Factory

[実証記録](EVIDENCE.ja.md) ではプロダクトとの役割分担と、失敗 → 修正 → 再検証を再現できる例を紹介します。

**クリーンなデモ実行**（新しいチェックアウト、ファクトリーコンソール、そこで生成した自治体アプリの順に起動）:

```sh
KEY_ENV_FILE=/path/to/.env factory/scripts/demo-run.sh setup     # $TMPDIR/cityagent-demo に新しい作業ツリーを作成し npm ci
KEY_ENV_FILE=/path/to/.env factory/scripts/demo-run.sh console   # http://127.0.0.1:3340 で都市名と国を入力し、手続きを選んでビルド
KEY_ENV_FILE=/path/to/.env factory/scripts/demo-run.sh apps      # ビルドした自治体ごとのアプリを :3341、:3342 で起動
```

キーは `node --env-file` でのみ読み込みます。`--env-file` は既存の環境変数を上書きしないため、シェルに空の `ANTHROPIC_API_KEY` がある場合は先に解除します。`APP_COMMIT` で `app/` を別のコミットから取り出せます。`DEMO_ROOT` とポートも変更できます。

Node 22.18 以上で `factory/` から実行します。

```sh
npm ci
npm run factory -- discover shibuya juminhyo-copy https://www.city.shibuya.tokyo.jp/kurashi/jumin/utsushi/utsushi_copy.html
npm run factory -- compile shibuya juminhyo-copy
npm run factory -- assemble shibuya
npm run factory -- gate shibuya juminhyo-copy --citations-only
```

- **非公開テストの作成（kickoff のみ）:** Discover の後に `npm run factory -- author-holdouts shibuya juminhyo-copy` を実行します。専用モデルの既定値は `claude-sonnet-5-5` で、`FACTORY_HOLDOUT_MODEL` で変更できます。保存した公式資料だけを読んで引用と網羅性を確認し、英語・日本語の計8件を固定します。既存のスイートは上書きしません。JSONL はコミットせず、再検証でも同じものを使います。コンパイラには渡しません。手動で用意することもできますが、人の承認は必須ではありません。引用の実在確認だけでルールの解釈の正しさが保証されるわけではありません。
- **Discover** はスクリプトを除いた HTML、未記入の様式、SHA-256 付きの出典情報を `sources/` に保存します。`--reference <official-pdf-url>` で記入要領や料金表を、様式ではなく引用可能な資料として追加できます。`.xlsx` の様式は保存のみで、記入は行いません。その自治体で初めて Discover を実行したときは公式トップページも読み取り、英語と日本語の自治体名、ロゴ、白地で判読できるブランドカラー、主な言語を `bundles/<city>/theme.json` に保存します。サイトに記載された名称は `official`、片方の言語しか記載がない場合のもう一方はモデルによる翻訳として `translated` と記録します。ロゴなどの取得に失敗しても警告を出すだけで、手続きの資料は保存されます。
- **Compile** は保存された資料だけを読みます。`ANTHROPIC_API_KEY` は環境変数か Git 管理外の `factory/.env` に設定してください。既定のモデルは `claude-opus-5-5` です。必要な場合のみ `FACTORY_COMPILER_MODEL` で変更できます。G1 は参照先と引用の実在を NFKC・空白正規化の上で確認します。不合格のバンドルは保存しません。引用が主張全体の根拠になるかまでは判定しません。
- **Assemble** には `app/COMPONENTS.md` が必要です。手続きごとのページ、レジストリ、`city.json`（名称、名称の出典、主な言語、ロゴ、配色、公式サイト）を `app/generated/<city>/` に生成し、ロゴを `app/public/generated/<city>/` にコピーします。アプリはこれらから自治体ごとの独立したアプリをビルドします（`FACTORY_CITY=<city>`）。自治体の識別情報が未取得の場合は生成を中止し、スラッグをそのまま名前として表示することはありません。新しいバンドルをコンパイルしたら再実行してください。
- **Gate** は `--citations-only` を付けない場合、アプリの `tsc --noEmit` と Playwright を実行します。非公開シナリオが配置されている **kickoff でのみ**実行してください。`factory/` で `npx playwright install chromium` を実行し、住民向けモデルの認証情報を設定したローカルアプリを起動してください。既定の接続先は `http://127.0.0.1:3000` です。`FACTORY_APP_URL` でローカルのポートを変更できます。レポートにはシナリオの ID・分類・失敗の概要と `rules_check` だけを保存します。`rules_check` は、コンパイル済みルール単体でその事例の期待どおりの判定になったかを示し、ルールの誤りと、正しいルールをチャットが適用できなかった場合を区別します。事実情報のないチャットのみの事例では、アプリの引用付き `guidance` 回答を `valid` とみなします。情報提供の質問には判定すべき申請がないためです。必須の語句と引用は引き続き確認します。
- **Repair（統合スレッドのみ）**: `npm run factory -- repair <city> <proc>` は現行バージョンの最新の採点結果を読み、コンパイラには失敗の集計（分類・理由・`rules_check`）だけを渡します。非公開テストの ID・入力・期待値は渡しません。ルール単体で誤った判定になった失敗（`rules_check: mismatched`）が1件以上ある場合だけ再コンパイルし、それ以外は `not_attributable` としてコンパイルしません。修正版をコンパイルして G1 を通し、自治体アプリを再生成してゲート全体を再実行します。同じ件数の非公開テストでスコアが下がらない場合だけ修正版を採用します。スコア低下・件数の不一致・未採点・エラーのいずれかの場合は、元のバンドル、生成アプリ、最新レポートを復元し、却下した候補が稼働中に見えないようにします。候補は `runs/<time>-repair/rejected-bundle.json` に保存します。未採点のバージョンは修復しません。すべての非公開テストに合格したときだけ「合格」とします。再生成したページを反映するため、自治体アプリは開発モードで起動するか再起動してください。各サイクルは `runs/<time>-repair/repair.json` に記録します。
- **Build（自治体ごとに1コマンド）**: `npm run factory -- build <city> <proc>=<official-url>... [--no-gate]` は手続きごとに全工程を実行します。資料の取得、コンパイル**前**の非公開テスト作成、G1 付きのコンパイル、自治体アプリの生成です。自治体アプリに接続でき（`FACTORY_APP_URL`）、`--no-gate` がない場合は、手続きごとにゲートを実行し、ルール起因の失敗があれば修復を1回試みます。失敗した工程は記録して次に進みます。ログは `runs/<time>-build-<city>/build.json` に保存します。
- **都市名から開始**: コンソールで都市名と国（日本またはアメリカ合衆国）を入力し、**公式資料を探す** を押します。ファクトリーは行政の命名規則（`city.<name>.lg.jp`、`city.<name>.<prefecture>.jp`、`<name>.gov`）を順に試し、公式ドメインで応答して都市名が載っている最初のサイトを採用します。次に手続きの案内ページを順位付けし（引っ越しなどの生活イベントのページを優先）、最上位の案内ページの手続きを一覧にします。案内ページは切り替えられます。保存済みのページは既存の手続きスラッグを使うため、固定済みのテストを再利用できます。
- **自治体の入力欄は1つ**: 英語でも日本語でも入力できます（「Shibuya」「仙台」「London」）。モデルのキーがあれば `POST /api/resolve` が該当しうる自治体を一覧にし、各トップページを取得してその自治体名が載っていることを確認します。選べるのは行政専用ドメインの自治体だけで、該当が1件ならそのまま案内ページに進みます。それ以外のドメイン（例: london.ca）の自治体は表示されますが選べません。クリックで決まるのは「どの自治体か」だけで、サイトを公式資料に変えることはないためです。
- **ファクトリーコンソール**: リポジトリのルートで `node --env-file=.env factory/src/cli.ts console` を実行すると http://127.0.0.1:3300/ を開けます（ローカルのみ。`FACTORY_CONSOLE_PORT` で変更可）。自治体と公式の一覧ページを入力し、カタログから手続きを選んで **アプリをつくる** を押します。各工程がカードで表示され、進行に合わせて緑または赤に変わるパイプライン図（React Flow + ELK）で状況を確認できます。手続きをダブルクリックすると工程を、カードをクリックすると結果を表示し、完成した自治体アプリを開けます。API は同一オリジン・同一マシンからの JSON のみ受け付け、カタログに表示した手続きだけをビルドします。`factory build` はシェルを介さずに実行し、同じ自治体のビルドは同時に1件までです。自治体アプリの URL は既定で :3201〜:3203 です（`FACTORY_CITY_URLS` で上書き可）。
- **コンソールのデザイン**: コンソールの見た目（ダーク／ライトテーマ、カード、ガラス調パネル、ピル型の表示）は MIT ライセンスの [Floorplan](https://github.com/haydenschmitty/floorplan) を元にしています。詳細は `console/FLOORPLAN-LICENSE.md` を参照してください。フォントの Inter は SIL Open Font License で同梱しています。
- **保守（自治体アプリを最新に保つ）**: `npm run factory -- check-updates <city> [proc]` は公式ファイルを再取得し、保存済みのフィンガープリントと比較します。変更は候補として `sources/<id>/.candidate/` に保存し、行単位の差分を表示します。保存済みの資料は変更しません。`stage-update <city> <proc>` は候補の資料をコンパイルし（G1 合格が必要）、現行のスキーマとは別に `bundles/<city>/staged/<proc>.json` にバージョン +1 として保存します。期限が14日から30日に変わったなどのスキーマ差分を、わかりやすい文で `runs/<time>-update-*/update.json` に記録します。`publish <city> <proc>` は公開待ちのスキーマと資料を本番に反映し、自治体アプリを再生成して公開を記録します。公開時には非公開テストを再実行しないため、その後に `gate` で新しいバージョンを採点してください。
- **高速で安定したビルド**: `build` は最大8件の手続きを同時にコンパイルします（`FACTORY_BUILD_CONCURRENCY`）。モデル呼び出しはストリーミングで出力上限 32k とし、構造化出力を使います（手続きまたはテストスイートのスキーマを入力スキーマとする1つのツールを呼ぶよう指示し、呼ばなかった場合は本文の JSON を使います。tool_choice の強制に対応しないモデルがあるため）。テスト作成は3回まで試します。すべてのスキーマが揃うと自治体アプリを生成します。テストを有効にすると、`FACTORY_APP_URL` のアプリはページにその自治体の正式名称が表示される場合だけ再利用し、別のアプリが使っているポートは使いません。それ以外は build がアプリを起動します（`npm --prefix app run dev`、`FACTORY_CITY`。PID・ポート・コマンドは `runs/city-app-<city>.json` に記録し、`stopCityApp` はそのプロセスだけを停止します）。起動を確認してから、アドレス付きで **app ready** と報告します。テストは2手続きずつ実行し、共有の自治体アプリを再生成する修復は、すべてのテストの後に1件ずつ実行します。`--fast` はスキーマに `FACTORY_FAST_COMPILER_MODEL`（既定 `claude-sonnet-5-5`）を使います。引用はすべて G1 で確認します。各工程は入力が揃い次第始まります。両方のテストセットとスキーマはどちらも保存済みの公式資料だけを使うため、同時に作成します（作成側はスキーマを見ません）。`--tests-first` を付けると、テストを固定してからコンパイルします。
- **コンソールの高速ビルド**: 一覧の各手続きから公式ページを開けます。モデルを1回呼び出し、住民向けの手続きと思われるもの（最大12件）を事前に選択し、お知らせや案内を除外します。API キーがない場合は「届」「申請」「permit」などの語で判定します。実行中の工程はアニメーションで表示します。アプリが完成した時点で開けるようになり、テストはバックグラウンドで続きます。「高速」オプション（既定でオン）は `build` に `--fast` を渡します（エンジン側の高速化コミットが必要）。
- **カタログとライブ実行**: `npm run factory -- catalog <city> <official-index-url>` は、生活イベントの案内ページなど自治体の公式一覧ページから手続きページの候補（スラッグ・リンク文字列・URL）を JSON で出力し、ファクトリーコンソールに渡します。`build` は実行中の各ステージのイベント（`started`/`passed`/`failed`）を `runs/<time>-build-<city>/events.jsonl` に追記するため、コンソールでパイプラインをリアルタイムに表示できます。
- **公開テストの記録**: 公開テストについて、ゲートは事例ごとに質問、アプリの回答と判定、表示した公式出典、スコアとなる3つの確認（判定・必要な語句・出典）を記録します。失敗には修正の担当を示す型付きの種類（`rule_wrong_decision`、`app_wrong_decision`、`app_missing_wording`、`app_missing_citation`、`app_unreachable`）が付きます。API キーがある場合は、判定モデル（`FACTORY_JUDGE_MODEL`、既定は `claude-sonnet-5-5`）が出典への忠実さと有用性について参考意見を加えます。スコアは変わりません。コンソールでは公開テストのスコアまたは検証の工程から **テストを見る** を開きます。非公開テストはスコアだけです。
- **公開シナリオ**: 生成された Boston の許可アプリを起動し、`npm run factory -- journey boston-short-form` を実行すると、架空の住民による補足と工事範囲の訂正を同じブラウザーセッションで再現します。各返答の判定・公式リンク・チェックリストの案内を確認します。非公開テストは読み取らず、採点もしません。
- **Runtime**: サーバー側で `@c0mpiled/factory/runtime` または `factory/src/runtime.ts` を読み込みます。引用付きの `out_of_scope` ルールに該当する場合、書類の確認より先に対象外の理由を返します。許可手続きは必須入力に基づく対象範囲ルールなしではコンパイルできません。`check` は書類キーが `true` のときだけ提出済みとみなします。PDF に日本語を入力する際は `FACTORY_PDF_FONT` にローカルの Noto Sans JP の `.ttf` パスを指定してください。固定レイアウトの PDF は検証済みの版のみ対応し、署名欄は本人の記入用に残します。

ローカル検証は `npm test` と `npm run typecheck` です。`FACTORY_TEST_LIVE=1` と `FACTORY_PDF_FONT` を指定すると、実際の公開資料を取得する統合テストも実行します。ただしモデル応答はテスト用で、実際の API は呼びません。
