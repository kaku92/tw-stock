# 台股漲跌分析與隔日預測

學習用的台股統計模型網頁（不是投資建議）。

- **網頁（手機、電腦都能開）：** https://kaku92.github.io/tw-stock/
- **自動更新：** 週一到週五 台灣時間早上、盤中每小時、13:30 收盤後（13:37 起），由 GitHub Actions 執行 `scripts/update.py`（15:43、17:23 那兩次也跑 `scripts/scan.py`）。
- **開盤前接力：** 上面的排程常遲到或漏跑，所以 `preopen.yml` 半夜先啟動、等到台灣 05:35 和 08:20 再準時叫更新（時間邏輯在 `scripts/preopen.sh`，可用 `DRY=1 NOW=<epoch>` 測試）。
- **盤後分析（每天自動）：** 每次更新後執行 `scripts/postmarket.js`：記下開盤前的預測並在收盤後對答案（`data/journal.json`）、拆解當天漲跌、整理 PTT 股票板「盤後閒聊」推文和熱門文章、鉅亨網新聞（`data/crowd.json`），輸出 `data/postmarket.js` 給網頁的「盤後分析」區。討論區情緒會跟隔天漲跌比對；資料夠多（120 天）後模型會自己回測決定要不要用。
- **Threads（選用）：** Threads 不登入只看得到少數貼文。如果你申請了 Meta 開發者的 Threads API 權杖（需要 `threads_keyword_search` 權限），把它存成 repo 的 Secret `THREADS_TOKEN`，就會一起整理。
- **改自選股票：** 編輯 [`我的股票.txt`](我的股票.txt)（一行一檔：代號 名稱），存檔後會自動更新資料。
- **馬上更新：** Actions → 更新股價資料 → Run workflow。
- **在電腦上用：** 下載整個資料夾，按兩下 `更新資料.bat`，再打開 `index.html`（原本的方法，照常可用）。

「我的持股」只存在各自裝置的瀏覽器裡，不會上傳。
