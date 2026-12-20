#!/usr/bin/env python3
"""
KanaFlow Studio（日文 N5 實戰教室）題庫自動更新腳本（純 Python 3 標準函式庫，免安裝套件）
用途：
- 由 GitHub Actions 每週定時執行（或本機手動執行）
- 呼叫 Gemini API 生成不重複的：
  1. JLPT N5「日常生活」與「日本旅遊」單字卡與跟讀句
  2. 新 N5 常用動詞（自動擴充至動詞四形變化表與動詞測驗題庫；保留 4 個核心代表動詞不動）
  3. 形容詞句型 / 名詞句 / 存在句的新互動測驗題（保留 ①～⑤ 基本規則講義不動）
- 更新 data.json 並同步重新產生供前端直接載入的 data.js
"""

import argparse
import datetime
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_JSON_PATH = ROOT_DIR / "data.json"
DATA_JS_PATH = ROOT_DIR / "data.js"

FALLBACK_MODELS = [
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite",
    "gemini-2.0-flash",
]

WEEKLY_THEMES = [
    ("時間、星期與日常作息", "餐廳點餐與拉麵店會話"),
    ("家庭稱謂與興趣休閒", "飯店入住與寄放行李"),
    ("天氣季節與生活形容詞", "便利商店與超市結帳"),
    ("N5 核心動詞與ます形", "電車轉乘與地鐵問路"),
    ("數字、價格與常用量詞", "藥妝店購物與免稅退稅"),
    ("場所方位與存在句（あります・います）", "觀光景點門票與拍照"),
    ("邀約與請求（〜ませんか・〜てください）", "機場入境與交通購票"),
    ("日常身體狀況與生活用品", "旅遊突發狀況與緊急求助"),
]

VALID_VERB_GROUPS = {
    "group1": "一類（五段）",
    "group2": "二類（一段）",
    "group3": "三類（不規則）",
}


def load_dotenv(env_path: Path) -> None:
    if not env_path.is_file():
        return
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = value


def write_data_js(data: dict) -> None:
    header = (
        "// 此檔案由 scripts/update_content.py 依據 data.json 自動產生，請勿手動修改格式\n"
        "// 內建題庫：JLPT N5 日常生活 + 日本旅遊實戰 + N5 核心文法與變化\n\n"
    )
    js_content = header + "window.JAPANESE_STUDY_DATA = " + json.dumps(
        data, ensure_ascii=False, indent=2
    ) + ";\n"
    DATA_JS_PATH.write_text(js_content, encoding="utf-8")


def parse_json_loose(text: str) -> dict:
    cleaned = text.strip()
    cleaned = re.sub(r"^```json\s*", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"^```\s*", "", cleaned)
    cleaned = re.sub(r"\s*```$", "", cleaned)
    return json.loads(cleaned.strip())


def call_gemini(api_key: str, prompt: str, preferred_model: str = "gemini-2.5-flash") -> dict:
    models_to_try = [preferred_model] + [m for m in FALLBACK_MODELS if m != preferred_model]
    last_err = None

    for model in models_to_try:
        endpoint = (
            f"https://generativelanguage.googleapis.com/v1beta/models/"
            f"{urllib.parse.quote(model)}:generateContent?key={urllib.parse.quote(api_key)}"
        )
        body = json.dumps(
            {
                "contents": [{"parts": [{"text": prompt}]}],
                "generationConfig": {
                    "temperature": 0.7,
                    "responseMimeType": "application/json",
                },
            }
        ).encode("utf-8")

        req = urllib.request.Request(
            endpoint,
            data=body,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                raw = resp.read().decode("utf-8")
                payload = json.loads(raw)
            candidates = payload.get("candidates") or []
            parts = candidates[0].get("content", {}).get("parts", []) if candidates else []
            text = parts[0].get("text", "") if parts else ""
            if not text:
                raise RuntimeError(f"模型 {model} 未回傳有效內容")
            print(f"[INFO] 成功透過 {model} 生成本週 N5 新題庫")
            return parse_json_loose(text)
        except (urllib.error.HTTPError, urllib.error.URLError, RuntimeError, json.JSONDecodeError) as exc:
            last_err = exc
            print(f"[WARN] 模型 {model} 失敗：{exc}", file=sys.stderr)

    raise RuntimeError(f"所有 Gemini 模型皆呼叫失敗：{last_err}")


def build_generation_prompt(
    existing_words: list,
    existing_sentences: list,
    existing_verbs: list,
    existing_quizzes: list,
    daily_theme: str,
    travel_theme: str,
    vocab_per_cat: int,
    shadow_per_cat: int,
    verbs_per_week: int,
    quiz_per_type: int,
    custom_topic: str = "",
) -> str:
    topic_instruction = (
        f"本次特別指定主題：「{custom_topic}」。請將日常生活與日本旅遊題目盡量貼合此主題，同時嚴格控制在 JLPT N5 初級程度。"
        if custom_topic
        else f"本週日常生活主題：「{daily_theme}」；本週日本旅遊主題：「{travel_theme}」。"
    )

    recent_words_str = "、".join(existing_words[:120])
    recent_sentences_str = " | ".join(existing_sentences[:40])
    recent_verbs_str = "、".join(existing_verbs[:100])
    recent_quizzes_str = " | ".join(existing_quizzes[:50])

    return f"""你是一位專業的台灣日文 JLPT N5 課程設計師，正在為網頁版日文學習軟體「KanaFlow Studio」編寫每週更新的 N5 實戰題庫。
目標對象：台灣的日文初學者（目標通過 JLPT N5 並能在日本自由行順利開口溝通）。
{topic_instruction}

請一次生成以下 4 個部分（全部嚴格控制在 JLPT N5 程度，且日文變化必須 100% 精準無誤）：
1. 單字卡：{vocab_per_cat} 個「日常生活」(category: "daily") N5 單字，以及 {vocab_per_cat} 個「日本旅遊」(category: "travel") N5 單字。
2. 聽力跟讀句：{shadow_per_cat} 句「日常生活」(category: "daily") 與 {shadow_per_cat} 句「日本旅遊」(category: "travel") 的 N5 丁寧語跟讀句（長度約 12～28 字）。
3. 動詞四形變化：{verbs_per_week} 個新的 JLPT N5 常用動詞（包含辭書形、ます形、て形、ない形與平假名讀音、簡短變化小提醒）。
4. 互動文法測驗題：
   - adjectiveQuiz（い形容詞／な形容詞的現在/過去、肯定/否定變化）：{quiz_per_type} 題
   - nounQuiz（名詞＋です／じゃないです／ではありません／でした／じゃなかったです／ではありませんでした／は）：{quiz_per_type} 題
   - existenceQuiz（あります／います／ありません／いません）：{quiz_per_type} 題
   每題的 prompt 必須包含挖空「（　　　）」，options 必須提供剛好 4 個不重複選項，且 answer 必須完全等於 options 裡其中一個選項。

【絕對不可與以下現有單字重複】：
{recent_words_str}

【不可與以下現有跟讀句雷同】：
{recent_sentences_str}

【絕對不可與以下現有動詞重複】：
{recent_verbs_str}

【不可與以下現有測驗題重複】：
{recent_quizzes_str}

請嚴格輸出 JSON 格式（所有中文說明皆使用台灣繁體中文，不要有多餘前言）：
{{
  "themeTitle": "簡短精煉的本週主題標題（16字內）",
  "vocab": [
    {{
      "category": "daily 或 travel",
      "subtopic": "簡短情境分類（4～6字，如：時間作息、餐廳點餐）",
      "word": "日文單字（使用 N5 常見漢字或假名表記）",
      "reading": "完整的平假名讀音",
      "romaji": "平文式羅馬拼音（長音可用 ō / ū 等表示）",
      "partOfSpeech": "詞性（如：名詞 / 一類動詞 / 二類動詞 / 三類動詞 / い形容詞 / な形容詞 / 副詞 / 寒暄語）",
      "meaning": "清楚精準的繁體中文釋義",
      "example": "自然道地的 N5 日文例句（丁寧語）",
      "exampleReading": "例句的完整平假名讀音",
      "exampleZh": "例句的繁體中文翻譯",
      "usageTip": "一句給台灣初學者的超實用補充提醒"
    }}
  ],
  "shadowing": [
    {{
      "category": "daily 或 travel",
      "subtopic": "簡短情境分類（4～6字）",
      "difficulty": "N5 基礎 或 N5 進階",
      "ja": "道地日文跟讀句子（N5 丁寧語）",
      "reading": "整句的平假名讀音",
      "romaji": "整句羅馬拼音",
      "zh": "繁體中文翻譯",
      "keyFocus": "一句具體的長音、促音、助詞或語調跟讀重點提示",
      "keywords": ["句中2到3個值得標記的關鍵詞，必須完全出現在 ja 字串中"]
    }}
  ],
  "verbs": [
    {{
      "group": "group1 或 group2 或 group3",
      "groupLabel": "一類（五段） 或 二類（一段） 或 三類（不規則）",
      "dict": "辭書形（如：読む）",
      "dictReading": "辭書形平假名（如：よむ）",
      "masu": "ます形（如：読みます）",
      "masuReading": "ます形平假名（如：よみます）",
      "te": "て形（如：読んで）",
      "teReading": "て形平假名（如：よんで）",
      "nai": "ない形（如：読まない）",
      "naiReading": "ない形平假名（如：よまない）",
      "meaning": "繁體中文意思（如：閱讀）",
      "note": "一句給初學者的變化規則提醒（如：一類「む」結尾，て形變撥音濁音「んで」。）"
    }}
  ],
  "adjectiveQuiz": [
    {{
      "prompt": "含（　　　）挖空的 N5 日文句子",
      "zh": "繁體中文翻譯與提示（如：這家店很熱鬧。（な形容詞：にぎやか））",
      "answer": "正確答案字串",
      "options": ["正確答案字串", "誘答選項2", "誘答選項3", "誘答選項4"],
      "explain": "簡潔清楚的 N5 文法解析（50字內）"
    }}
  ],
  "nounQuiz": [
    {{
      "prompt": "含（　　　）挖空的 N5 日文句子",
      "zh": "繁體中文翻譯與時態提示",
      "answer": "正確答案字串",
      "options": ["正確答案字串", "誘答選項2", "誘答選項3", "誘答選項4"],
      "explain": "簡潔清楚的 N5 文法解析（50字內）"
    }}
  ],
  "existenceQuiz": [
    {{
      "prompt": "含（　　　）挖空的 N5 日文句子",
      "zh": "繁體中文翻譯",
      "answer": "あります 或 います 或 ありません 或 いません",
      "options": ["あります", "います", "ありません", "いません"],
      "explain": "說明為何是無生命（あります）或有生命（います）與肯定/否定（50字內）"
    }}
  ]
}}"""


def normalize_key(text: str) -> str:
    """移除日文與西文標點與空白，保留漢字、假名與英數字以利精準去重。"""
    cleaned = re.sub(r"[。、，．,.?!？！「」『』（）()・･\s　〜～\-]", "", text.lower())
    return cleaned.strip()


def merge_quiz_items(existing_list: list, new_items: list, today_str: str) -> list:
    existing_keys = {
        normalize_key(f"{q.get('prompt', '')}|{q.get('answer', '')}")
        for q in existing_list
    }
    added = []
    for item in new_items or []:
        prompt = (item.get("prompt") or "").strip()
        zh = (item.get("zh") or "").strip()
        answer = (item.get("answer") or "").strip()
        explain = (item.get("explain") or "").strip()
        raw_options = item.get("options")

        if not prompt or not answer or not isinstance(raw_options, list):
            continue
        if "（" not in prompt and "(" not in prompt:
            continue

        # 統一空白括號格式
        prompt = re.sub(r"\(\s*\)", "（　　　）", prompt)

        options = []
        for opt in raw_options:
            s = str(opt).strip()
            if s and s not in options:
                options.append(s)

        if answer not in options:
            options.insert(0, answer)
        if len(options) != 4:
            continue

        key = normalize_key(f"{prompt}|{answer}")
        if not key or key in existing_keys:
            continue
        existing_keys.add(key)

        added.append(
            {
                "prompt": prompt,
                "zh": zh,
                "answer": answer,
                "options": options,
                "explain": explain or f"正確答案為「{answer}」。",
                "addedAt": today_str,
            }
        )
    return added


def merge_new_content(data: dict, generated: dict, today_str: str) -> dict:
    existing_vocab_keys = {normalize_key(v.get("word", "")) for v in data.get("vocab", [])}
    existing_shadow_keys = {normalize_key(s.get("ja", "")) for s in data.get("shadowing", [])}

    grammar = data.setdefault("grammar", {})
    existing_verbs = grammar.setdefault("verbConjugations", [])
    existing_verb_keys = {normalize_key(v.get("dict", "")) for v in existing_verbs}

    stamp = today_str.replace("-", "")
    added_vocab = []
    added_shadow = []
    added_verbs = []

    # 1. 合併新單字卡
    for idx, item in enumerate(generated.get("vocab", []), start=1):
        cat = item.get("category")
        word = (item.get("word") or "").strip()
        reading = (item.get("reading") or word).strip()
        meaning = (item.get("meaning") or "").strip()
        example = (item.get("example") or "").strip()
        if cat not in ("daily", "travel") or not word or not meaning or not example:
            continue
        key = normalize_key(word)
        if not key or key in existing_vocab_keys:
            continue
        existing_vocab_keys.add(key)

        prefix = "day" if cat == "daily" else "trv"
        added_vocab.append(
            {
                "id": f"{prefix}-v-{stamp}-{idx}",
                "category": cat,
                "subtopic": (item.get("subtopic") or "本週精選").strip(),
                "word": word,
                "reading": reading,
                "romaji": (item.get("romaji") or "").strip(),
                "partOfSpeech": (item.get("partOfSpeech") or "名詞").strip(),
                "meaning": meaning,
                "example": example,
                "exampleReading": (item.get("exampleReading") or "").strip(),
                "exampleZh": (item.get("exampleZh") or "").strip(),
                "usageTip": (item.get("usageTip") or "").strip(),
                "addedAt": today_str,
            }
        )

    # 2. 合併新跟讀句
    for idx, item in enumerate(generated.get("shadowing", []), start=1):
        cat = item.get("category")
        ja = (item.get("ja") or "").strip()
        zh = (item.get("zh") or "").strip()
        if cat not in ("daily", "travel") or not ja:
            continue
        key = normalize_key(ja)
        if not key or key in existing_shadow_keys:
            continue
        existing_shadow_keys.add(key)

        prefix = "day" if cat == "daily" else "trv"
        keywords = item.get("keywords")
        if not isinstance(keywords, list):
            keywords = []
        keywords = [str(k).strip() for k in keywords if str(k).strip() and str(k).strip() in ja][:4]

        diff_val = item.get("difficulty")
        if diff_val not in ("N5 基礎", "N5 進階"):
            diff_val = "N5 基礎"

        added_shadow.append(
            {
                "id": f"{prefix}-s-{stamp}-{idx}",
                "category": cat,
                "subtopic": (item.get("subtopic") or "本週精選").strip(),
                "difficulty": diff_val,
                "ja": ja,
                "reading": (item.get("reading") or "").strip(),
                "romaji": (item.get("romaji") or "").strip(),
                "zh": zh,
                "keyFocus": (item.get("keyFocus") or "注意長音、促音停頓與句尾語調。").strip(),
                "keywords": keywords,
                "addedAt": today_str,
            }
        )

    # 3. 合併新 N5 動詞（保留 4 個核心代表動詞不動，新動詞插在核心代表動詞之後）
    for idx, item in enumerate(generated.get("verbs", []), start=1):
        group = item.get("group")
        dict_form = (item.get("dict") or "").strip()
        masu_form = (item.get("masu") or "").strip()
        te_form = (item.get("te") or "").strip()
        nai_form = (item.get("nai") or "").strip()
        meaning = (item.get("meaning") or "").strip()
        if group not in VALID_VERB_GROUPS or not all([dict_form, masu_form, te_form, nai_form, meaning]):
            continue
        key = normalize_key(dict_form)
        if not key or key in existing_verb_keys:
            continue
        existing_verb_keys.add(key)

        added_verbs.append(
            {
                "id": f"vc-{stamp}-{idx}",
                "isCore": False,
                "group": group,
                "groupLabel": (item.get("groupLabel") or VALID_VERB_GROUPS[group]).strip(),
                "dict": dict_form,
                "dictReading": (item.get("dictReading") or dict_form).strip(),
                "masu": masu_form,
                "masuReading": (item.get("masuReading") or masu_form).strip(),
                "te": te_form,
                "teReading": (item.get("teReading") or te_form).strip(),
                "nai": nai_form,
                "naiReading": (item.get("naiReading") or nai_form).strip(),
                "meaning": meaning,
                "note": (item.get("note") or "").strip(),
                "addedAt": today_str,
            }
        )

    # 4. 合併形容詞 / 名詞句 / 存在句新測驗題（①～⑤ 基本講義陣列保持完全不變）
    adj_quiz_list = grammar.setdefault("adjectiveQuiz", [])
    noun_quiz_list = grammar.setdefault("nounQuiz", [])
    ex_quiz_list = grammar.setdefault("existenceQuiz", [])

    added_adj_quiz = merge_quiz_items(adj_quiz_list, generated.get("adjectiveQuiz", []), today_str)
    added_noun_quiz = merge_quiz_items(noun_quiz_list, generated.get("nounQuiz", []), today_str)
    added_ex_quiz = merge_quiz_items(ex_quiz_list, generated.get("existenceQuiz", []), today_str)

    # 寫回 data：新單字與跟讀放最前面；新動詞接在 isCore 代表動詞之後
    data["vocab"] = added_vocab + data.get("vocab", [])
    data["shadowing"] = added_shadow + data.get("shadowing", [])

    if added_verbs:
        core_verbs = [v for v in existing_verbs if v.get("isCore")]
        other_verbs = [v for v in existing_verbs if not v.get("isCore")]
        grammar["verbConjugations"] = core_verbs + added_verbs + other_verbs

    grammar["adjectiveQuiz"] = added_adj_quiz + adj_quiz_list
    grammar["nounQuiz"] = added_noun_quiz + noun_quiz_list
    grammar["existenceQuiz"] = added_ex_quiz + ex_quiz_list

    total_added = (
        len(added_vocab)
        + len(added_shadow)
        + len(added_verbs)
        + len(added_adj_quiz)
        + len(added_noun_quiz)
        + len(added_ex_quiz)
    )
    if total_added > 0:
        theme_title = (generated.get("themeTitle") or "每週 N5 精選更新").strip()
        data["meta"] = {
            "lastUpdated": today_str,
            "lastTheme": theme_title,
        }

    return {
        "vocab": added_vocab,
        "shadowing": added_shadow,
        "verbs": added_verbs,
        "adjectiveQuiz": added_adj_quiz,
        "nounQuiz": added_noun_quiz,
        "existenceQuiz": added_ex_quiz,
    }


def main() -> int:
    load_dotenv(ROOT_DIR / ".env")

    parser = argparse.ArgumentParser(description="KanaFlow Studio（日文 N5）題庫自動更新工具")
    parser.add_argument("--sync-js", action="store_true", help="僅從 data.json 重新產生 data.js，不呼叫 AI")
    parser.add_argument("--dry-run", action="store_true", help="測試呼叫 AI 並印出結果，不寫入檔案")
    parser.add_argument("--topic", default="", help="自訂本次生成的主題（選填）")
    parser.add_argument("--vocab-per-cat", type=int, default=4, help="每個分類新增幾張單字卡（預設 4）")
    parser.add_argument("--shadow-per-cat", type=int, default=2, help="每個分類新增幾組跟讀句（預設 2）")
    parser.add_argument("--verbs-per-week", type=int, default=2, help="每週新增幾個 N5 動詞（預設 2）")
    parser.add_argument("--quiz-per-type", type=int, default=2, help="形容詞/名詞句/存在句各新增幾題測驗（預設 2）")
    parser.add_argument("--model", default="gemini-2.5-flash", help="優先使用的 Gemini 模型")
    args = parser.parse_args()

    if not DATA_JSON_PATH.is_file():
        print(f"[ERROR] 找不到 {DATA_JSON_PATH}", file=sys.stderr)
        return 1

    data = json.loads(DATA_JSON_PATH.read_text(encoding="utf-8"))
    grammar = data.get("grammar", {})

    if args.sync_js:
        write_data_js(data)
        total_verbs = len(grammar.get("verbConjugations", []))
        total_quizzes = (
            len(grammar.get("adjectiveQuiz", []))
            + len(grammar.get("nounQuiz", []))
            + len(grammar.get("existenceQuiz", []))
        )
        print(
            f"[OK] 已從 data.json 同步產生 data.js（單字 {len(data['vocab'])} 張、"
            f"跟讀 {len(data['shadowing'])} 句、動詞 {total_verbs} 個、文法測驗 {total_quizzes} 題）"
        )
        return 0

    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key:
        print("[ERROR] 缺少環境變數 GEMINI_API_KEY！請在 GitHub Secrets 或本機 .env 設定。", file=sys.stderr)
        return 1

    today = datetime.date.today()
    today_str = today.isoformat()
    week_num = today.isocalendar()[1]
    daily_theme, travel_theme = WEEKLY_THEMES[week_num % len(WEEKLY_THEMES)]

    existing_words = [v.get("word", "") for v in data.get("vocab", [])]
    existing_sentences = [s.get("ja", "") for s in data.get("shadowing", [])]
    existing_verbs = [v.get("dict", "") for v in grammar.get("verbConjugations", [])]
    existing_quizzes = [
        q.get("prompt", "")
        for key in ("adjectiveQuiz", "nounQuiz", "existenceQuiz")
        for q in grammar.get(key, [])
    ]

    prompt = build_generation_prompt(
        existing_words=existing_words,
        existing_sentences=existing_sentences,
        existing_verbs=existing_verbs,
        existing_quizzes=existing_quizzes,
        daily_theme=daily_theme,
        travel_theme=travel_theme,
        vocab_per_cat=max(1, min(args.vocab_per_cat, 8)),
        shadow_per_cat=max(1, min(args.shadow_per_cat, 5)),
        verbs_per_week=max(1, min(args.verbs_per_week, 6)),
        quiz_per_type=max(1, min(args.quiz_per_type, 4)),
        custom_topic=args.topic.strip(),
    )

    generated = call_gemini(api_key, prompt, preferred_model=args.model)
    added = merge_new_content(data, generated, today_str)

    added_quiz_total = (
        len(added["adjectiveQuiz"]) + len(added["nounQuiz"]) + len(added["existenceQuiz"])
    )
    print(
        f"[OK] 本次生成：新增 {len(added['vocab'])} 張單字卡、{len(added['shadowing'])} 組跟讀句、"
        f"{len(added['verbs'])} 個 N5 動詞、{added_quiz_total} 題文法測驗"
    )
    for v in added["vocab"]:
        print(f"  + [單字:{v['category']}] {v['word']}（{v['reading']}）— {v['meaning']}")
    for s in added["shadowing"]:
        print(f"  + [跟讀:{s['category']}] {s['ja']}")
    for vb in added["verbs"]:
        print(f"  + [動詞:{vb['groupLabel']}] {vb['dict']} → {vb['masu']} / {vb['te']} / {vb['nai']}（{vb['meaning']}）")
    for key, label in (("adjectiveQuiz", "形容詞測驗"), ("nounQuiz", "名詞句測驗"), ("existenceQuiz", "存在句測驗")):
        for q in added[key]:
            print(f"  + [{label}] {q['prompt']} => {q['answer']}")

    if not any(added.values()):
        print("[WARN] 本次沒有新增任何不重複題目，略過寫入。")
        return 0

    if args.dry_run:
        print("[DRY-RUN] 測試模式，未寫入檔案。")
        return 0

    DATA_JSON_PATH.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    write_data_js(data)
    g_after = data.get("grammar", {})
    total_q = (
        len(g_after.get("adjectiveQuiz", []))
        + len(g_after.get("nounQuiz", []))
        + len(g_after.get("existenceQuiz", []))
    )
    print(
        f"[DONE] 已更新 data.json 與 data.js（總計：單字 {len(data['vocab'])} 張、"
        f"跟讀 {len(data['shadowing'])} 句、動詞 {len(g_after.get('verbConjugations', []))} 個、文法測驗 {total_q} 題）"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
