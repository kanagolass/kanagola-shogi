# かなごら将棋のソース

ゲームのオリジナルコードは GNU GPL version 3 で配布します（COPYING）。
利用する外部コードの著作権表示とライセンスは、各ソース配布物に含まれています。

## HTML の生成

Node.js 24 で、このディレクトリから `npm ci`、続いて
`node build.mjs ../kanagola_shogi.html` を実行します。
同梱済みのエンジンを、読み込める形で HTML 内の Web Worker に埋め込みます。
dependencies フォルダーには shogiops と @badrap/result の正確な版の
ソースおよび配布物を保存しています。

## やねうら王の WASM ソース

- 本体は yaneurao/YaneuraOu のコミット
  `1308ab3803e0011979473296741e56a6981c46ba`、GPL-3.0。
- 対応ソースは YaneuraOu-source.tar.gz に同梱。
- WASM 対応パッチとビルド用 PowerShell スクリプトは
  phase-shift-lab/bogyoku-ai-arena のコミット
  `d5eca3add7c59830ace8053ff82756b5ed6433a5` に由来（GPL-3.0-only）。
- 使用バイナリは同コミットの `public/engine/single/yaneuraou.js` と
  `public/engine/single/yaneuraou.wasm`。
  JavaScript はビルドに合わせて engine.mjs として収録しています。
- 駒得評価版（Material、レベル１）、シングルスレッド構成です。
  外部評価モデルはありません。

エンジンを再ビルドする場合は Emscripten SDK 4.0.21 と make を用意します。
同梱のソースを展開し、展開した YaneuraOu ディレクトリのルートで、
`scripts/yaneuraou-wasm.patch` と `scripts/yaneuraou-wasm-pthreads.patch`
を、記載順に `git apply` します。エンジンの source サブディレクトリで次を実行します。

```sh
make YANEURAOU_EDITION=YANEURAOU_ENGINE_MATERIAL MATERIAL_LEVEL=1 TARGET_CPU=WASM COMPILER=em++ WASM_THREADS=0 normal
```

生成した yaneuraou.js を engine.mjs として、yaneuraou.wasm とともに
HTML ビルド用ソースディレクトリへコピーします。
同梱したバイナリの SHA-256 は `SHA256SUMS` に記載しています。

## 問題データ

`problems.js` に実行時の局面・解答・解説を収録しています。
再生成する場合は依存関係を導入し、`node expand.mjs 1`、
`node expand.mjs 3`、`node expand.mjs 5`、`node expand.mjs tactics`、
最後に `node expand.mjs` を実行します。

`node validate-v3.mjs` で、収録数、局面の重複、最短詰み手数、
玉方の応手と再生手順、「次の一手」の各テーマの正解条件を確認できます。

## 戦法講座

`openings.js` に戦法名・手順・オリジナルの解説・参考資料を収録しています。
`node validate-lessons.mjs` で講座のID・名称・手順の合法性を確認できます。

## 戦法の実戦編

`opening-deep-dives.js` に５講座の分岐・各手の解説・振り返り・参考資料を収録しています。
`node validate-deep-dives.mjs` で各分岐の合法性と共通手順を確認できます。
