# 照夜 / ZHAOYE

[![release](https://img.shields.io/github/v/release/Shawn-SU-1/zhaoye?label=release&color=9a6b16)](https://github.com/Shawn-SU-1/zhaoye/releases/latest)
[![platform](https://img.shields.io/badge/platform-arm64--v8a%20%C2%B7%20Android%208.0%2B-444)](README.ja.md#インストール)
[![engine](https://img.shields.io/badge/engine-Vulkan%20compute-444)](README.ja.md#クレジットとライセンス)
[![license](https://img.shields.io/badge/license-GPL--3.0--or--later-444)](https://github.com/Shawn-SU-1/zhaoye/blob/main/LICENSE)

[简体中文](README.md) · **日本語** · [English](README.en.md)

> **照夜 0.2.6.8 をダウンロード**
>
> [GitHub Release](https://github.com/Shawn-SU-1/zhaoye/releases/latest) ·
> [公式サイト](https://zhaoye.8889.hair/) ·
> [中国本土向け Lanzou Cloud ミラー（パスワード 23nt）](https://wwbjy.lanzouv.com/b0hebl34b) ·
> [Baidu Netdisk（抽出コード h1ec）](https://pan.baidu.com/s/1f_aZvZQsR4no8KrLcxiJHQ?pwd=h1ec)
>
> Android 8.0 以上、Vulkan 1.1 対応の arm64 実機が必要です。GitHub Release が
> 正式な `0.2.6.8` パッケージです。中国本土では Lanzou Cloud も利用できます。
> アプリは起動時に更新を確認し、失敗しても編集を妨げません。

同じ C++20 スペクトル現像エンジンを Vulkan compute でスマートフォン上に
実行する Android 暗室です。効果をフィルターとして描き直すアプリではありません。

インストールできない場合は [インストール](#インストール) を、今後の予定は
[ROADMAP.md](ROADMAP.md) を参照してください。

> **照夜** は唐の玄宗皇帝の名馬「照夜白」に由来します。真っ白な馬体で、夜でも
> 見つけられるほどでした。韓幹が描いた《照夜白図》は現在メトロポリタン美術館に
> あります。暗室も同じような部屋です。暗闇に光を入れ、像が浮かび上がってくる。
> 写真を明るくするのではなく、潜像がもう一度見えるようにする名前です。

パッケージ名は `com.shawn.zhaoye`、ネイティブライブラリ名は
`libspektralab.so` です。

## 0.2 のワークフロー

- 折りたたみ・大画面対応レイアウト：通常スマホやカバー画面では縦 1 ペイン、展開した内画面やタブレット（`≥ 600dp`）では左右 2 ペインの暗室ワークベンチに自動切替。
- 調整グループは「光と色」「質感」「フィルム」「フィルムエッジ」。
- ピンチズーム、ダブルタップ拡大、静止後に 3400 px の詳細フレームを読み込み。
- 元画像と仕上がりの分割比較。フィルムエッジ有効時は、エッジと日付を切った
  同条件の比較用画像を生成するため、左右の位置が揃います。
- 800 px 本番レンダー、フィルムエッジ、キャッシュ再プリント、1600 px 仕上げを
  実測する照夜専用ベンチマーク。リアルタイムプレビューの推奨設定も表示。
- 統一エラーコード診断システム：原因と対処法を画面に表示し、元のエンジンログを診断レポートへ記録。
- 保存・共有の前に出力サイズ（3200 / 4800 / 6400 / 元画像サイズ）を選択可能。

```text
シーン光 → フィルム露光 → 現像（色素濃度）→ 引き伸ばし機
→ 印画紙 → 現像 → スキャン → sRGB
```

## スクリーンショット

| 暗室 | フィルムエッジ |
|---|---|
| ![darkroom UI](docs/screenshots/darkroom-preview.png) | ![film edge](docs/screenshots/film-edge.png) |

外周の黒い部分は印画紙の縁ではなく、未露光のベース、パーフォレーション、
駒番号、DX コード、日付裏蓋を含むフィルムの縁です。印画紙そのものに縁はありません。

### 折りたたみ・大画面レイアウト（v0.2.6）

| カバー画面（27:9 縦 1 ペイン） | 展開内画面（3:4 左右 2 ペイン） | 展開内画面（42MP 縦 RAW + エッジ） |
| :---: | :---: | :---: |
| ![カバー画面](docs/screenshots/foldable-cover-portrait.png) | ![展開内画面 2 ペイン](docs/screenshots/foldable-inner-dualpane.png) | ![展開内画面 42MP RAW](docs/screenshots/foldable-inner-raw.png) |

![edge lettering at 4x](docs/screenshots/edge-print-zoom.png)

上の画像は上端の文字を 4 倍に拡大したものです。文字は正立し、切れていません。
どちらも以前は不具合でした。詳細は `docs/acceptance-2026-10-29.md` の項目 10 に
あります。

## クレジットとライセンス

帰属表示は 2 層必要です。

| 内容 | 出典 | ライセンス |
|---|---|---|
| フィルム物理モデル、28 種の実測色設定、プリント LUT | [andreavolpato/spektrafilm](https://github.com/andreavolpato/spektrafilm) by Andrea Volpato | 設定と LUT: **CC BY-SA 4.0** |
| C++/Vulkan ネイティブエンジン移植、C ABI | [JamesQiu2005/SpektraLab](https://github.com/JamesQiu2005/SpektraLab) by Hanze Qiu | **GPL-3.0-or-later** |
| Android 層、JNI、UI、LibRaw 統合 | 本プロジェクト | **GPL-3.0-or-later** |

元プロジェクトは Andrea Volpato の **spektrafilm** です。SpektraLab はその
C++/Metal 移植で、照夜は Vulkan バックエンドを Android に接続しています。
エンジンは `engine/` 以下に必要部分だけを収録しています。上流 `fd891c6` との
差分は `patches/0001-android-port.patch` にあります。

本アプリは GPL-3.0-or-later の派生作品であり、配布時も同じ条件でソースを
公開する必要があります。spektrafilm 由来のプロファイルと LUT は
**CC BY-SA 4.0** です。著作者表示、ライセンス、変更点を保持してください。

## リポジトリ構成

```text
app/src/main/               Compose UI、ViewModel、JNI、アセット
engine/                     上流エンジンの必要部分
scripts/                    LibRaw / ネイティブビルド
patches/                    Android 移植パッチ
```

## ビルド

JDK 21、Android SDK platform 37、build-tools、NDK r28c 以降、
LibRaw 0.22.2 のソースが必要です。

```bash
export JAVA_HOME=/path/to/jdk-21
export ANDROID_HOME=/path/to/Android/Sdk
export ANDROID_NDK_ROOT=/path/to/android-ndk-r28c
export LIBRAW_SRC=/path/to/LibRaw-0.22.2

bash scripts/build-libraw.sh
bash scripts/build-native.sh
./gradlew assembleDebug
```

`scripts/env.sh` は `$ANDROID_NDK_ROOT`、`../deps/`、`third_party/` の順に
NDK と LibRaw を探します。NDK と LibRaw はリポジトリに含みません。

対象 ABI は `arm64-v8a` のみ、`minSdk` は 26、`targetSdk` は 36 です。
エミュレーターでは Vulkan パイプラインが動作しません。

## インストール

[Releases](https://github.com/Shawn-SU-1/zhaoye/releases/latest) から
`Zhaoye-0.2.6.8-arm64-v8a.apk` を取得するか、
[Lanzou Cloud](https://wwbjy.lanzouv.com/b0hebl34b)（パスワード `23nt`）を利用してください。
[Baidu Netdisk](https://pan.baidu.com/s/1f_aZvZQsR4no8KrLcxiJHQ?pwd=h1ec)（抽出コード
`h1ec`）も利用できます。
サイドロードのため、提供元不明アプリのインストール許可を求められる場合があります。

署名証明書 SHA-256:
`c4b5c76576838005bf90de0a55331341d9b3132e0ace0077a581385f3b43ca65`

```bash
sha256sum Zhaoye-0.2.6.8-arm64-v8a.apk
# 63175ab6c885aecdc8c6f3264b43d3e4026af9c1b6ae92549570debb1bede7e7
```

以前の debug ビルドが入っている場合は、署名が異なるためアンインストールしてから
インストールしてください。

## 実機での性能

Xiaomi MIX FOLD（`cetus` / Snapdragon 888 / Adreno 660 / Android 11、v0.2.6 Vulkan バッチ処理 + パイプラインキャッシュ）：

- 800 px フル現像（ウォーム）: **151.4 ms**（約 343 ms から 2.27× 高速化）
- キャッシュ再プリント: **49.6–76.5 ms**（約 101 ms から短縮）
- フィルムエッジ付き 800 px: **203.1 ms**（約 651 ms から 3.21× 高速化）
- 1600 px 仕上げ（ウォーム）: **471.8 ms**（約 1.5 秒から 3.18× 高速化）
- 42 MP Sony ARW 6400 px + エッジ出力: **24.3 秒**（`6400×4240`）
- 42 MP 縦 ARW 元画像サイズ + エッジ出力: **33.6 秒**（`5822×8784`、51.1 MP）

Xiaomi 15 Ultra（`xuanyuan` / Snapdragon 8 Elite / Adreno 830 / Android 17、v0.2.6.1–v0.2.6.8）：

- 800 px フル現像（ウォーム）: **24.9 ms**（キャッシュ再プリント **7.2 ms** / 35mm エッジ **39.9 ms**）
- 1600 px 仕上げ（ウォーム）: **107.7 ms**（キャッシュ再プリント **26.6 ms** / 35mm エッジ **173.8 ms**）
- 42 MP Sony ARW 6400 px + エッジ タイル出力（v0.2.6.8）: **13.4 秒**（`6400×5910`、6.5 MB）／元画像サイズ + エッジ: **19.3 秒**（`8333×7695`、64.1 MP）／縦 2:3 6400 px + 縦エッジ: **16.1 秒**（`5541×6000`）

vivo V2531A（`PD2531` / Adreno 613 / `128 MiB` 上限 / Android 16、v0.2.6.8）：

- 2000 px + エッジ: **7.3 秒**／3200 px + エッジ: **16.9 秒**／42 MP RAW 3200 px + エッジ: **17.0 秒**（粒子行バンド分割により 2 秒 GPU ウォッチドッグ落ちを解消）

性能は GPU ドライバーに大きく依存します。アプリ設定のベンチマークで実機の値を
確認してください。

## RAW

LibRaw 0.22.2 を `libspektralab.so` に静的リンクしています。

```text
file → LibRaw（half-size AHD、ProPhoto、16-bit）
     → box downscale → spk_open
```

デコード、縮小、セッション作成は 1 回の JNI 呼び出しで行います。42 MP の
フルデコードはピーク 688 MB になるため、約 3984 px の half-size AHD を使用します。

ARW、NEF、CR2/CR3、DNG、RAF、ORF、RW2 など、LibRaw が対応する形式を扱えます。
Nikon の HE/HE* 圧縮 NEF は LibRaw 0.22.2 では非対応で、明示的なエラーになります。

## フィルムエッジ

`engine/src/pipeline/overscan.cpp` がゲート形状、パーフォレーション、縁の文字、
DX バーコード、日付裏蓋、光漏れ、かぶりを実装しています。Apple の
CoreGraphics/CoreText と Accelerate は Android 用ラスター層に置き換え、
4 つの Metal kernel は Vulkan GLSL 版を追加しています。

同梱の DroidSans フォントを `assets/engine/fonts/` から読み込むため、ROM の
フォントには依存しません。

## 既知の制限

- `arm64-v8a` のみ。Android 8.0 以上、Vulkan 1.1 対応実機が必要です。
- リアルタイムプレビューは古い GPU では 60 fps ではありません。ベンチマークの
  推奨に従ってオフにできます。
- 出力サイズは 3200、4800、6400、元画像サイズ。元画像サイズは RAW 向けで、
  JPEG は 3200 にフォールバックします。
- 16 MP 超の出力は自動でオーバーラップタイル現像に切り替わり、`node_geometry` の
  64-bit DMA 行スライスにより Adreno 660 の 256 MiB SSBO 制限を回避して 42 MP
  元画像サイズも安定出力できます。
- 半コマ合成、CLI、MCP は未対応です。上流実装が Apple サービスに依存するため、
  移植ではなく再実装が必要です。
- Android の動画付き写真は、多くの場合フォトピッカーが主画像を JPEG/HEIF として
  公開するため、その静止画部分を読み込んで編集できます。内蔵動画の検出・フレーム
  編集・動画付き写真としての再書き出しにはまだ対応していません。

詳しくは [ROADMAP.md](ROADMAP.md) を参照してください。

## 大きな画像の出力

7968×5320 の float32 RGB は 485 MiB に達します。Adreno 660 は 512 MiB の
ストレージバッファー上限を報告しますが、シェーダーの SSBO 参照は実際には
**256 MiB**（`2^28` バイト）で打ち切られます。

v0.2.6 では 160 px halo 付きのオーバーラップタイル現像に加え、`node_geometry` で
192 MiB 超の入力から必要行のみを 64-bit DMA（`vkCmdCopyBuffer`）で切り出すことで、
Adreno 660 でも 42 MP 縦 RAW の元画像サイズ＋フィルムエッジ（`5822×8784`）を
継ぎ目・黒帯なしで約 33.6 秒で安定出力できます。

## トラブルシューティング

[Issue](https://github.com/Shawn-SU-1/zhaoye/issues/new/choose) を作成し、
**設定 → ログを書き出す** で生成される診断レポートを添付してください。
機種、Android バージョン、ABI、メモリ、エンジン capabilities、直近のアプリ
イベント、logcat が含まれます。写真のファイル名やパスが含まれる場合があるため、
公開したくない行は削除してください。
