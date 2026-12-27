# SkillPeel 快速開始（繁體中文）

## 1. 安裝與建置

建議使用 Git、Node.js 22 或 24 和 npm。首次安裝通常需要連網下載依賴，建置後可離線掃描。

```sh
git clone https://github.com/lonnrek96/SkillPeel.git
cd SkillPeel
npm ci
npm run build
node dist/cli/bin.js check examples/skills/valid-skill
```

掃描自己的技能庫時，請將下方路徑換成技能庫的絕對路徑。單一技能用 `check`，整個目錄用 `scan`。報告可能含有原文片段，分享前請先確認內容。

## 2. 掃描公開範例

```sh
node dist/cli/bin.js scan examples/skills --lang zh-TW
```

`examples/skills` 包含兩個不含私人資料的自建技能：
- `valid-skill`：必要欄位與引用完整，顯示 `正常`。
- `broken-ref-skill`：第 8 行引用不存在的 `references/missing-guide.md`，報出 `P1 REF001`，退出碼為 `1`（`需修正`）。

## 3. 補齊檔案並重掃

複製 `examples/skills` 後補上 `broken-ref-skill/references/missing-guide.md`，重跑 `scan`，確認 `REF001` 消失且退出碼變為 `0`（`通過`）。

## 4. 查詢規則與上下文預算

```sh
node dist/cli/bin.js explain REF001
node dist/cli/bin.js budget examples/skills
node dist/cli/bin.js conflicts examples/skills
```

用 `node dist/cli/bin.js explain` 列出規則 ID。例如加上 `--only REF001` 就只檢查引用缺檔。執行 `scan`、`check` 或 `snapshot` 時，`--only` 優先於設定檔的 `onlyRules`。清單為空、含有未知 ID，或選中的規則全部被停用時，退出碼為 `2`。

使用 `--baseline` 比對時，請將 `--snapshot-out` 和 `--cache` 存到基準檔以外的位置。若輸出直接或透過連結指向基準檔，工具會在寫入前停止，退出碼為 `2`。

`conflicts` 會列出同範圍及跨範圍的配對數。只有[目錄範圍和平台](../PLATFORM-COMPATIBILITY.md#conflict-scope)都相同的技能才會比對觸發條件。若同範圍為 0 組，就沒有符合這項比對條件的配對。

若掃描完成後沒找到技能，也沒有其他發現，預設會顯示「未找到技能」，退出碼仍為 `0`。在 CI 建議加上 `--fail-on-empty`。這樣即使有基準檔，掃不到技能也會回傳 `2`。

```sh
node dist/cli/bin.js scan skills --fail-on-empty --format sarif > report.sarif
```

`scan`、`conflicts` 和 `snapshot` 都支援這個選項，也可以在設定檔寫入 `{"failOnEmpty": true}`。檢查單一技能請用 `check`，缺少入口檔時會回報 `STRUCT001`。

HTML 會列出略過、失敗或未完成的原因。讀取 JSON 時請核對 `discoveryKind` 和 `completeness`。讀取 SARIF 時請看 `runs[0].invocations[0]` 裡的 `executionSuccessful`、`properties.outcome` 和 `toolExecutionNotifications`。只看空的 `results` 無法判斷掃描是否完成。

## 5. 檢查外掛與單獨移植

```sh
node dist/cli/bin.js scan ./my-plugin --lang zh-TW
node dist/cli/bin.js check ./my-plugin/skills/report --plugin-root ./my-plugin
node dist/cli/bin.js scan ./my-plugin --strict
```

第一個指令掃描整個外掛，會自動辨識範圍內的 `plugin.json` 或 `.codex-plugin/plugin.json`。第二個只檢查單一技能，明確指定可以核對的外掛目錄。若只掃描技能本身，工具不會往上搜尋。第三個以嚴格模式檢查每個技能能否獨立移植。

同一套件內經確認有效的跨技能引用、根目錄的 `README.md`、`docs/` 下的 Markdown 文件引用，以及僅大小寫不同的名稱都會列為 P2 提示。缺檔、錯誤章節、跨套件引用和其他外掛名稱不符仍會攔截。套件辨識只核對檔案和結構，宿主實際執行結果仍需另外驗證。詳見[支援範圍](../PLATFORM-COMPATIBILITY.md#plugin-packages)。

掃描 `tools/` 或 `src/` 下的技能原始碼時，若同層的 `install.py` 明確以相同名稱從暫存區複製到安裝目錄，且名稱符合技能宣告，`STRUCT005` 會列為 P2。用 `--strict` 可保留原本的目錄名稱檢查。掃描器不會執行安裝程式。
