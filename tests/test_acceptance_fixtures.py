"""Generate SP-05 to SP-09 JSON on stdout. Embedded examples are data only."""
import json, re, posixpath as pp
import sys, unittest

def lines(*rows):
    return "\n".join(rows) + "\n"

def skill(name, desc, *body):
    return lines("---", "name: " + name, "description: " + desc, "---", *body)

def units(s):
    return len(re.findall(r"[A-Za-z0-9]+|[\u4e00-\u9fff]", s))

def build():
    groups = {f"SP{i:02}": [] for i in range(5, 10)}
    def case(group, title, files):
        rows = []
        groups[group].append(dict(scenario=title, files=files, expected=rows))
        def add(kind, status, note, *refs, **extra):
            evidence = [dict(file=f, line=n, quote=q) for f, n, q in refs]
            # Scenario IDs are local test identifiers, not public rule IDs.
            rows.append(dict(case_id=f"{group}.{title}.{len(rows) + 1}", kind=kind, status=status, note=note, evidence=evidence, **extra))
        return add

    p = "report/SKILL.md"
    def at(n, q):
        return p, n, q
    add = case("SP05", "合法但可改善", {p: skill("report", "產生報表", "建立摘要。")})
    add("規格", "符合", "必要欄位齊全且名稱相符", at(2, "report"), at(3, "產生報表"))
    add("平台建議", "建議", "示例平台建議補充使用時機", at(3, "產生報表"))
    add("平台建議", "未知", "未指定其他平台的長度限制", at(3, "產生報表"))
    for key, kept in [("name", "description: 產生報表"), ("description", "name: report")]:
        add = case("SP05", "缺少 " + key, {p: lines("---", kept, "---", "建立摘要。")})
        add("規格", "錯誤", "標頭缺少 " + key, at(1, "---"), at(2, kept), at(3, "---"), fixture_rule="required." + key)
    add = case("SP05", "無效 YAML", {p: skill("report", "[daily, weekly", "建立摘要。")})
    add("規格", "錯誤", "序列未閉合", at(3, "[daily, weekly"), at(4, "---"), fixture_rule="frontmatter.invalid")
    add("規格", "未知", "解析失敗時不推定缺欄", at(3, "[daily"))
    add = case("SP05", "目錄名稱不符", {p: skill("summary", "產生報表", "建立摘要。")})
    add("規格", "錯誤", "summary 與父目錄 report 不同", at(2, "name: summary"), fixture_rule="name.directory")

    a, b, c, u = ("report/" + x for x in ("docs/a.md", "docs/b.md", "Guide.md", "old.md"))
    files = {p: skill("report", "查閱文件", "[A](docs/a.md)", "[缺](gone.md)",
                      "[指南](guide.md)", "[主題]({topic}.md)"),
             a: lines("[B](b.md)"), b: lines("[A](a.md)"), c: lines("指南"), u: lines("舊版")}
    add = case("SP06", "相對路徑與可達性", files)
    first, ab, ba = at(5, "docs/a.md"), (a, 1, "b.md"), (b, 1, "a.md")
    add("直接", "符合", "A 存在", first, (a, 1, "[B]"), path=[p, a])
    add("缺失", "錯誤", "找不到目標", at(6, "gone.md"), missing="report/gone.md")
    add("間接", "符合", "經 A 可達 B", first, ab, (b, 1, "[A]"), path=[p, a, b])
    add("循環", "觀察", "回到 A 即停止展開", ab, ba, path=[a, b, a])
    add("大小寫", "未知", "區分大小寫時缺失，忽略時可達", at(7, "guide.md"), (c, 1, "指南"))
    add("動態", "未知", "topic 未綁定", at(8, "{topic}.md"))
    add("孤立", "候選", "無明確入邊，仍可能動態載入", (u, 1, "舊版"), at(8, "{topic}.md"))

    files = {p: skill("report", "整理 CSV reports", "讀取 data 2026", "[表](docs/a.md)",
                      "[再讀](./docs/a.md)", "[選讀]({topic}.md)"),
             a: lines("欄位 ID", "範例 A1"), u: lines("未選取 extra")}
    add = case("SP07", "分層估算與重複引用", files)
    method = "每個基本漢字 U+4E00–9FFF 或連續 ASCII 英數串算一單位，含連結原文，非真實 token"
    add("描述", "估算", method + "，只計欄位值", at(3, "整理 CSV reports"), units=4)
    add("正文", "估算", method + "，第 5 至 8 行", at(5, "讀取 data"), at(8, "{topic}"), units=17)
    add("按需", "估算", method + "，計整份 A", (a, 1, "欄位"), (a, 2, "範例 A1"), units=6)
    add("去重", "符合", "兩處指向同一檔，內容只計一次", at(6, "docs/a.md"), at(7, "./docs/a.md"), target=a)
    add("按需", "排除", "未選取檔案不計", (u, 1, "未選取"))
    add("按需", "未知", "動態增量未定，不併入已知量", at(8, "{topic}"))

    pairs = [
        ("同範圍同名", "候選", "local", "report", "產生月報", "report", "彙整季報"),
        ("跨平台副本", "未知", "remote", "report", "產生月報", "report", "產生月報"),
        ("刻意協作", "觀察", "local", "draft", "起草後交給 review", "review", "審閱 draft 草稿"),
        ("觸發近似", "候選", "local", "digest", "摘要會議紀錄", "recap", "為會議紀錄製作摘要"),
        ("用途相異", "排除", "local", "chart", "繪製圖表", "lint", "檢查拼字")]
    for title, status, platform, x, dx, y, dy in pairs:
        left, right = f"local/a/{x}/SKILL.md", f"{platform}/b/{y}/SKILL.md"
        add = case("SP08", title, {left: skill(x, dx, dx), right: skill(y, dy, dy)})
        l, r = [(left, 2, x), (left, 3, dx)], [(right, 2, y), (right, 3, dy)]
        for src, dst in [(l, r), (r, l)]:
            add("配對", status, title + "，首層目錄代表平台及作用範圍", *src, *dst,
                source=src[0][0], target=dst[0][0])

    cli = "report/cli.py"
    base = ("import argparse", "p = argparse.ArgumentParser(allow_abbrev=False)")
    decl = "p.add_argument('-o', '--output')"
    add = case("SP09", "靜態選項與改名", {
        p: skill("report", "產生報表", "使用 -o FILE", "或 --output FILE", "匯出請用 --save FILE"),
        cli: lines(*base, decl, "# renamed --save to --output", "p.parse_args()")})
    for n, arg in [(5, "-o"), (6, "--output")]:
        add("別名", "符合", "同一選項", at(n, arg), (cli, 3, "'" + arg + "'"))
    add("改名", "錯誤", "文件仍用舊名，現為 --output", at(7, "--save"),
        (cli, 4, "renamed --save to --output"), (cli, 3, "--output"), (cli, 5, "parse_args"))
    add = case("SP09", "動態委派", {
        p: skill("report", "外掛報表", "使用 --theme dark"),
        cli: lines(*base, "from plugins import dispatch", "args, rest = p.parse_known_args()",
                   "dispatch(rest)")})
    add("委派", "未知", "外掛可能接受此參數", at(5, "--theme"), (cli, 4, "parse_known_args"),
        (cli, 5, "dispatch(rest)"))
    return groups

def encode(data):
    return json.dumps(data, ensure_ascii=False, sort_keys=True, separators=(",", ":"))

class Checks(unittest.TestCase):
    def setUp(self):
        self.g = build()

    def test_json(self):
        s = encode(self.g)
        self.assertEqual(json.loads(s), self.g)
        self.assertEqual(encode(build()), s)
        self.assertEqual([sum(len(c["expected"]) for c in v) for v in self.g.values()],
                         [8, 7, 6, 10, 4])
        self.assertEqual([len(self.g[f"SP{i:02}"]) for i in range(5, 10)], [5, 1, 1, 5, 2])

    def test_fixture_identity(self):
        ids = [row["case_id"] for cases in self.g.values() for case in cases
               for row in case["expected"]]
        self.assertEqual(len(set(ids)), 35)
        errors = [row["fixture_rule"] for case in self.g["SP05"]
                  for row in case["expected"] if row["status"] == "錯誤"]
        self.assertCountEqual(errors, ["required.name", "required.description",
                                       "frontmatter.invalid", "name.directory"])

    def test_evidence(self):
        for cases in self.g.values():
            self.assertEqual(len({c["scenario"] for c in cases}), len(cases))
            for c in cases:
                self.assertTrue(c["expected"])
                for row in c["expected"]:
                    self.assertTrue(row["evidence"] and row["note"])
                    for e in row["evidence"]:
                        self.assertTrue(e["quote"])
                        self.assertGreater(e["line"], 0)
                        self.assertIn(e["quote"], c["files"][e["file"]].splitlines()[e["line"]-1])

    def test_header(self):
        cases = self.g["SP05"]
        for c, key in zip(cases[1:3], ["name", "description"]):
            self.assertNotIn(key + ":", c["files"]["report/SKILL.md"])
        self.assertEqual([c["expected"][0]["status"] for c in cases], ["符合"] + ["錯誤"]*4)
        self.assertIn("description: [daily, weekly\n", cases[3]["files"]["report/SKILL.md"])
        self.assertIn("name: summary\n", cases[4]["files"]["report/SKILL.md"])
        self.assertEqual(cases[0]["expected"][1]["kind"], "平台建議")

    def test_paths(self):
        c = self.g["SP06"][0]
        for row in c["expected"]:
            seq = row.get("path", [])
            for i, (src, dst) in enumerate(zip(seq, seq[1:])):
                self.assertIn(dst, c["files"])
                e = row["evidence"][i]
                self.assertEqual(src, e["file"])
                self.assertEqual(dst, pp.normpath(pp.join(pp.dirname(src), e["quote"])))
        ref, actual = c["expected"][4]["evidence"]
        name = pp.basename(actual["file"])
        self.assertNotEqual(ref["quote"], name)
        self.assertEqual(ref["quote"].lower(), name.lower())
        self.assertNotIn(c["expected"][1]["missing"], c["files"])
        self.assertEqual(c["expected"][-1]["status"], "候選")

    def test_counts(self):
        c = self.g["SP07"][0]
        rows, files = c["expected"], c["files"]
        src = files["report/SKILL.md"].splitlines()
        paths = {pp.normpath("report/" + e["quote"]) for e in rows[3]["evidence"]}
        self.assertEqual(paths, {rows[3]["target"]})
        counts = [units(src[2].split(": ", 1)[1]), units("\n".join(src[4:])),
                  sum(units(files[t]) for t in paths)]
        self.assertEqual(counts, [r["units"] for r in rows[:3]])

    def test_pairs(self):
        for c in self.g["SP08"]:
            a, b = c["expected"]
            self.assertEqual(set(c["files"]), {a["source"], a["target"]})
            self.assertEqual((a["source"], a["target"]), (b["target"], b["source"]))
            self.assertEqual(a["evidence"][2:] + a["evidence"][:2], b["evidence"])
            self.assertTrue(a["status"] == b["status"] != "錯誤")

    def test_cli_text(self):
        static, dynamic = self.g["SP09"]
        decl = static["files"]["report/cli.py"].splitlines()[2]
        self.assertNotIn("--save", decl)
        self.assertEqual([r["status"] for r in static["expected"]], ["符合", "符合", "錯誤"])
        self.assertEqual(dynamic["expected"][0]["status"], "未知")

if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(Checks)
    result = unittest.TextTestRunner().run(suite)
    if not result.wasSuccessful():
        sys.exit(1)
    sys.stdout.buffer.write((encode(build()) + "\n").encode("utf-8"))
