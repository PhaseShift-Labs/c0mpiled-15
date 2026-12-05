[English](README.md) | **日本語**

# City Hall Factory エンジン

[実証記録](EVIDENCE.ja.md) ではプロダクトとの役割分担と、失敗 → 修正 → 再検証を再現できる例を紹介します。

Node 22.18 以上で `factory/` から実行します。

```sh
npm ci
npm run factory -- discover shibuya juminhyo-copy https://www.city.shibuya.tokyo.jp/kurashi/jumin/utsushi/utsushi_copy.html
npm run factory -- compile shibuya juminhyo-copy
npm run factory -- assemble shibuya
npm run factory -- gate shibuya juminhyo-copy --citations-only
```

- **非公開テストの作成（kickoff のみ）:** Discover の後に `npm run factory -- author-holdouts shibuya juminhyo-copy` を実行します。専用モデルの既定値は `claude-sonnet-5-5` で、`FACTORY_HOLDOUT_MODEL` で変更できます。保存した公式資料だけを読んで引用と網羅性を確認し、英語・日本語の計8件を固定します。既存のスイートは上書きしません。JSONL はコミットせず、再検証でも同じものを使います。コンパイラには渡しません。手動で用意することもできますが、人の承認は必須ではありません。引用の実在確認だけでルールの解釈の正しさが保証されるわけではありません。
- **Discover** はスクリプトを除いた HTML、未記入の様式、SHA-256 付きの出典情報を `sources/` に保存します。`--reference <official-pdf-url>` で記入要領や料金表を、様式ではなく引用可能な資料として追加できます。`.xlsx` の様式は保存のみで、記入は行いません。公式サイトの区章と配色から `bundles/shibuya/theme.json` を生成します。
- **Compile** は保存された資料だけを読みます。`ANTHROPIC_API_KEY` は環境変数か Git 管理外の `factory/.env` に設定してください。既定のモデルは `claude-opus-5-5` です。必要な場合のみ `FACTORY_COMPILER_MODEL` で変更できます。G1 は参照先と引用の実在を NFKC・空白正規化の上で確認します。不合格のバンドルは保存しません。引用が主張全体の根拠になるかまでは判定しません。
- **Assemble** には `app/COMPONENTS.md` が必要です。手続きごとのページとレジストリを `app/generated/<city>/` に生成します。新しいバンドルをコンパイルしたら再実行してください。
- **Gate** は `--citations-only` を付けない場合、アプリの `tsc --noEmit` と Playwright を実行します。非公開シナリオが配置されている **kickoff でのみ**実行してください。`factory/` で `npx playwright install chromium` を実行し、住民向けモデルの認証情報を設定したローカルアプリを起動してください。既定の接続先は `http://127.0.0.1:3000` です。`FACTORY_APP_URL` でローカルのポートを変更できます。レポートにはシナリオの ID・分類・失敗の概要と `rules_check` だけを保存します。`rules_check` は、コンパイル済みルール単体でその事例の期待どおりの判定になったかを示し、ルールの誤りと、正しいルールをチャットが適用できなかった場合を区別します。
- **公開シナリオ**: 生成された Boston の許可アプリを起動し、`npm run factory -- journey boston-short-form` を実行すると、架空の住民による補足と工事範囲の訂正を同じブラウザーセッションで再現します。各返答の判定・公式リンク・チェックリストの案内を確認します。非公開テストは読み取らず、採点もしません。
- **Runtime**: サーバー側で `@c0mpiled/factory/runtime` または `factory/src/runtime.ts` を読み込みます。引用付きの `out_of_scope` ルールに該当する場合、書類の確認より先に対象外の理由を返します。許可手続きは必須入力に基づく対象範囲ルールなしではコンパイルできません。`check` は書類キーが `true` のときだけ提出済みとみなします。PDF に日本語を入力する際は `FACTORY_PDF_FONT` にローカルの Noto Sans JP の `.ttf` パスを指定してください。固定レイアウトの PDF は検証済みの版のみ対応し、署名欄は本人の記入用に残します。

ローカル検証は `npm test` と `npm run typecheck` です。`FACTORY_TEST_LIVE=1` と `FACTORY_PDF_FONT` を指定すると、実際の公開資料を取得する統合テストも実行します。ただしモデル応答はテスト用で、実際の API は呼びません。
