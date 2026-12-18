# アケルナル九州 GPS仰角マップ（スマホ対応 PWA）

既存の「九州 アケルナル 道路・地名入り 地形遮蔽ヒートマップ（国土地理院 250m DEM 視線追跡）」を引き継ぎ、**スマートフォンの GPS 現在地からリアルタイムに観測可否を確認できるモバイル対応 Web アプリ（PWA）** に拡張したプロジェクトです。

## 主な機能

- **GPS 現在地測位 & リアルタイム追従**
  - 右側の GPS ボタンをタップすると現在地を測位し、精度円・現在地ピン・真南への視線ガイド（青破線）を地図上に表示します。
  - 現在地の **真南 見通し純仰角（地形遮蔽込み）**・**±8°谷間透過 最大仰角**・**標高（DEM / GPS）** を即座に判定します（九州 DEM 範囲外の場合は自動で海面基準の理論仰角を計算）。
- **リアルタイム南中・方位トラッカー**
  - 現在時刻と経度から **本日の南中時刻**、**南中までの残り時間**、**現在のアケルナル仰角・方位** を自動計算して10秒ごとに更新します。
- **スマホ操作・観測現場向け UI**
  - **2本指ピンチズーム / 1本指パン / ダブルタップ拡大 / タップ地点計測** に対応。
  - **赤色暗順応モード**（月アイコン）で夜間の暗順応を保ちながら確認できます。
  - **コンパス真南ガイド**（方位アイコン）で端末を向けている方向と真南（180°）のズレを確認できます（iOS Safari / Android Chrome 対応）。
  - **オフライン対応 PWA**（`manifest.webmanifest` + `sw.js`）：一度開いてホーム画面に追加しておけば、電波の弱い岬や山間部でも内蔵の九州地図＋250m DEM で動作します。

## スマホで GPS を使うための公開方法（重要：HTTPS 必須）

iOS Safari / Android Chrome のセキュリティ仕様により、**GPS（Geolocation API）とコンパスは HTTPS で配信されたページでのみ動作します**（ローカルの `file://` や `http://192.168.x.x` では GPS がブロックされます）。

以下のいずれかの無料静的ホスティングを使うと数分でスマホから利用できます：

### 方法 1: Netlify Drop（最短・アカウント不要でも試せます）
1. https://app.netlify.com/drop を開く
2. このフォルダ（または `index.html`, `styles.css`, `app.js`, `manifest.webmanifest`, `sw.js`, `assets/` をまとめたフォルダ）をドラッグ＆ドロップ
3. 発行された `https://xxxx.netlify.app` をスマホで開く → 必要に応じて「ホーム画面に追加」

### 方法 2: GitHub Pages
1. このフォルダを GitHub リポジトリに push
2. リポジトリの **Settings → Pages → Branch: `main` / `(root)`** を選択して保存
3. 発行された `https://<username>.github.io/<repo>/` をスマホで開く

### 方法 3: Cloudflare Pages
1. Cloudflare Dashboard → **Workers & Pages → Pages → Direct Upload**
2. フォルダをアップロードして発行された `https://xxxx.pages.dev` をスマホで開く

## ファイル構成

- `index.html` — スマホ最適化 PWA メイン画面
- `styles.css` — モバイルファースト CSS（セーフエリア対応・赤色暗順応モード含む）
- `app.js` — GPS 測位、2本指ピンチ操作、リアルタイム天体計算、コンパス、250m DEM 描画エンジン
- `manifest.webmanifest` / `sw.js` — PWA マニフェスト・オフラインキャッシュ用 Service Worker
- `assets/kyushu_basemap.webp` — 内蔵オフライン九州地図（Zoom 9 相当）
- `assets/kyushu_mercator_dem_z9.png` — 国土地理院 250m DEM 事前計算済み地形遮蔽データ
- `assets/icon.svg` — PWA アプリアイコン
- 既存ファイル（`kyushu_achernar_road_map.html`, `kyushu_achernar_heatmap.html`, `achernar_kyushu_heatmap.py` 等）もそのまま保持しています。
