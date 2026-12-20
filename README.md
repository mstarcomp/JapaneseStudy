# KanaFlow Studio｜日文 N5 實戰教室

以純 **HTML + CSS + JavaScript** 打造的網頁版日文 N5 學習工具，專為 **JLPT N5 日文初學者**設計，結合**日常生活**與**日本旅遊實戰**雙主題，支援 **SRS 單字記憶卡**、**50 音發音速查表**、**聽力跟讀（Shadowing）**與 **Gemini AI 日文口說深度點評**。

## ✨ 核心功能

- **🏠 日常生活 × 🗾 日本旅遊雙主題 N5 題庫**
  - 內建 24 張高頻 JLPT N5 單字卡（含漢字、平假名讀音、羅馬拼音、詞性、丁寧語例句與 N5 文法小提醒）與 16 組情境跟讀句，並支援自訂新增單字卡與跟讀句。
- **🗂️ 單字記憶卡（SRS 間隔重複）**
  - 3D 翻卡動畫、標準 / 慢速 0.75x 日文語音朗讀（`ja-JP`）、假名讀音開關（可挑戰直接認讀漢字）、SM-2 記憶排程（再練一次 / 有點模糊 / 記住了 / 超熟練）與鍵盤快捷鍵操作。
- **あ 互動式 50 音發音速查表**
  - 內建平假名 / 片假名（清音 46 音＋濁音・半濁音 25 音），點擊任何假名即可即時發音朗讀。
- **🎙️ 日文聽力跟讀（Shadowing）＋ Gemini AI 回饋**
  - 支援 0.7x～1.15x 語速調整、單句循環播放、盲聽遮字模式、假名/拼音開關、瀏覽器日文語音辨識（`ja-JP`）與智慧漢字/假名相容即時比對。
  - 串接 **Gemini API** 提供漏字與長音/促音/助詞發音診斷、N5 文法語氣分析，以及更道地的日文替代說法（附假名讀音與發音朗讀）。
- **💾 免登入本機保存**
  - 所有學習進度、每日連續天數（Streak）與自訂題庫皆存在瀏覽器 `localStorage`，並支援 JSON 備份與還原。

---

## 🚀 快速開始（本機執行）

不需要安裝 Node.js 或任何套件，直接使用 macOS 內建 Python 3 即可啟動：

```bash
# 1. （選用）設定 .env 放入 Gemini API Key，也可跳過改在網頁右上角「設定」填入
cp .env.example .env

# 2. 啟動本機網頁伺服器
python3 server.py
```

打開瀏覽器前往 `http://localhost:8000` 即可開始使用！

---

## 🌐 部署到 GitHub Pages（免費公開網頁）

本專案前端為純靜態 HTML/CSS/JS，推送到 GitHub 後可直接開啟 GitHub Pages：

1. 在 GitHub 建立新的公開儲存庫（例如 `JapaneseStudy`），將本資料夾所有檔案推送上去。
2. 前往 GitHub 專案頁面的 **Settings → Pages**。
3. 在 **Build and deployment** 中，將 Branch 選為 `main`、資料夾選為 `/ (root)` 並按 **Save**。
4. 等待約 1 分鐘後，即可透過 `https://<你的帳號>.github.io/<儲存庫名稱>/` 開啟網頁。
5. 在 GitHub Pages 上使用 AI 點評時，請點選網頁右上角**「設定」**填入自己的 Gemini API Key（僅安全存於你自己的瀏覽器，不會暴露在 GitHub 程式碼中）。

---

## 🤖 啟用每週自動更新 N5 題庫（GitHub Actions）

本專案已內建 `.github/workflows/update-content.yml` 與 `scripts/update_content.py`，會在**每週一台灣時間早上 8:00** 自動呼叫 Gemini API 擴充題庫，並自動提交回 `main` 分支（GitHub Pages 會隨之自動更新）：
- **①～⑤ 基本文法規則講義固定不變**（隨時查得到最乾淨的核心重點）
- **自動新增**：日常生活與日本旅遊單字卡、跟讀句、**2 個新 N5 動詞**（自動加入動詞四形變化表與測驗），以及**形容詞 / 名詞句 / 存在句各 2 題新互動測驗題**。

只需設定 1 個 Secret 即可啟用：
1. 打開你的 GitHub 專案頁面 → **Settings** → 左欄 **Secrets and variables** → **Actions**。
2. 點擊 **New repository secret**：
   - **Name**：`GEMINI_API_KEY`
   - **Secret**：貼上你在 [Google AI Studio](https://aistudio.google.com/apikey) 申請的免費 API Key
3. 點擊 **Add secret** 完成！

**想立刻測試看看？**
前往專案上方的 **Actions** 分頁 → 點左側 **Weekly Japanese N5 Content Update** → 點右側 **Run workflow** 按鈕，就能馬上觸發一次題庫更新（還可以自由填寫想生成的主題，例如「京都神社參拜」或「居酒屋點餐」）。
