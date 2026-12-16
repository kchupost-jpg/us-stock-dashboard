# 美股監測儀表板（公開版）

公開分享版美股監測工具：大盤指數、熱門股票同 ETF，附大盤風險儀表同近 6 個月至 5 年大圖表。

- **版面**：`index.html`（GitHub Pages / Cloudflare Worker 均可提供）
- **每日自動更新**：GitHub Actions 逢星期一至五 21:20 UTC（美股收市後）執行 `scripts/fetch_data.py`，更新 `data.json` 快照
- **手動即時刷新**：Cloudflare Worker（`worker/worker.js`）提供 `/api/dashboard` 同 `/api/history?symbol=XXX`，即時向 Yahoo Finance 攞最新可用資料
- **資料來源**：Yahoo Finance，報價可能延遲

只供監測參考，唔係投資建議。
