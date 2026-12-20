(() => {
  "use strict";

  const STORAGE_KEY = "kanaflow_n5_v1";
  const DAY_MS = 24 * 60 * 60 * 1000;

  // ==================== 50 音資料 ====================
  const KANA_SEION = [
    ["あ", "ア", "a"], ["い", "イ", "i"], ["う", "ウ", "u"], ["え", "エ", "e"], ["お", "オ", "o"],
    ["か", "カ", "ka"], ["き", "キ", "ki"], ["く", "ク", "ku"], ["け", "ケ", "ke"], ["こ", "コ", "ko"],
    ["さ", "サ", "sa"], ["し", "シ", "shi"], ["す", "ス", "su"], ["せ", "セ", "se"], ["そ", "ソ", "so"],
    ["た", "タ", "ta"], ["ち", "チ", "chi"], ["つ", "ツ", "tsu"], ["て", "テ", "te"], ["と", "ト", "to"],
    ["な", "ナ", "na"], ["に", "ニ", "ni"], ["ぬ", "ヌ", "nu"], ["ね", "ネ", "ne"], ["の", "ノ", "no"],
    ["は", "ハ", "ha"], ["ひ", "ヒ", "hi"], ["ふ", "フ", "fu"], ["へ", "ヘ", "he"], ["ほ", "ホ", "ho"],
    ["ま", "マ", "ma"], ["み", "ミ", "mi"], ["む", "ム", "mu"], ["め", "メ", "me"], ["も", "モ", "mo"],
    ["や", "ヤ", "ya"], null, ["ゆ", "ユ", "yu"], null, ["よ", "ヨ", "yo"],
    ["ら", "ラ", "ra"], ["り", "リ", "ri"], ["る", "ル", "ru"], ["れ", "レ", "re"], ["ろ", "ロ", "ro"],
    ["わ", "ワ", "wa"], null, null, null, ["を", "ヲ", "o / wo"],
    ["ん", "ン", "n"], null, null, null, null
  ];

  const KANA_DAKUON = [
    ["が", "ガ", "ga"], ["ぎ", "ギ", "gi"], ["ぐ", "グ", "gu"], ["げ", "ゲ", "ge"], ["ご", "ゴ", "go"],
    ["ざ", "ザ", "za"], ["じ", "ジ", "ji"], ["ず", "ズ", "zu"], ["ぜ", "ゼ", "ze"], ["ぞ", "ゾ", "zo"],
    ["だ", "ダ", "da"], ["ぢ", "ヂ", "ji"], ["づ", "ヅ", "zu"], ["で", "デ", "de"], ["ど", "ド", "do"],
    ["ば", "バ", "ba"], ["び", "ビ", "bi"], ["ぶ", "ブ", "bu"], ["べ", "ベ", "be"], ["ぼ", "ボ", "bo"],
    ["ぱ", "パ", "pa"], ["ぴ", "ピ", "pi"], ["ぷ", "プ", "pu"], ["ぺ", "ペ", "pe"], ["ぽ", "ポ", "po"]
  ];

  // ==================== 狀態管理 ====================
  const defaultPersisted = () => ({
    srs: {}, // { [id]: { interval, repetitions, easeFactor, dueAt, lastReviewedAt } }
    shadowScores: {}, // { [id]: { bestScore, attempts, lastTranscript } }
    customVocab: [],
    customShadowing: [],
    stats: {
      streak: 0,
      lastStudyDate: "",
      todayDate: "",
      todayCount: 0
    },
    settings: {
      apiKey: "",
      model: "gemini-2.5-flash",
      voiceName: ""
    }
  });

  function loadPersisted() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultPersisted();
      const parsed = JSON.parse(raw);
      return {
        ...defaultPersisted(),
        ...parsed,
        stats: { ...defaultPersisted().stats, ...(parsed.stats || {}) },
        settings: { ...defaultPersisted().settings, ...(parsed.settings || {}) }
      };
    } catch {
      return defaultPersisted();
    }
  }

  const persisted = loadPersisted();

  const ui = {
    category: "all", // all | daily | travel
    mode: "flashcards", // flashcards | shadowing
    fcFilter: "due", // due | all | mastered
    fcSubtopic: "all",
    fcShowReading: true,
    fcDeck: [],
    fcIndex: 0,
    fcFlipped: false,
    shSelectedId: null,
    shRate: 1.0,
    shLoop: false,
    shBlind: false,
    shShowReading: true,
    shShowZh: true,
    kanaScript: "hiragana",
    verbFilter: "core", // core | all | group1 | group2 | group3
    adjFilter: "all", // all | i-adj | na-adj
    quizMode: "verbs", // verbs | adjectives | nouns | existence
    quizCurrent: null,
    quizAnswered: false,
    quizCorrect: 0,
    quizTotal: 0,
    quizLastKey: "",
    isSpeakingLoop: false,
    loopTimer: null,
    isRecording: false,
    recognition: null,
    voices: [],
    hasServerKey: false,
    isStaticHost: false
  };

  function savePersisted() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(persisted));
    } catch (err) {
      console.warn("無法寫入 localStorage:", err);
    }
  }

  function todayStr() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function recordStudyActivity() {
    const today = todayStr();
    const stats = persisted.stats;

    if (stats.todayDate !== today) {
      stats.todayDate = today;
      stats.todayCount = 0;
    }
    stats.todayCount += 1;

    if (stats.lastStudyDate !== today) {
      if (stats.lastStudyDate) {
        const prev = new Date(stats.lastStudyDate + "T00:00:00");
        const curr = new Date(today + "T00:00:00");
        const diffDays = Math.round((curr - prev) / DAY_MS);
        stats.streak = diffDays === 1 ? stats.streak + 1 : 1;
      } else {
        stats.streak = 1;
      }
      stats.lastStudyDate = today;
    }

    savePersisted();
    renderStats();
  }

  // ==================== 資料存取 Helpers ====================
  function getAllVocab() {
    return [...(window.JAPANESE_STUDY_DATA?.vocab || []), ...persisted.customVocab];
  }

  function getAllShadowing() {
    return [...(window.JAPANESE_STUDY_DATA?.shadowing || []), ...persisted.customShadowing];
  }

  function isCardDue(cardId) {
    const rec = persisted.srs[cardId];
    if (!rec) return true;
    return rec.dueAt <= Date.now();
  }

  function isCardMastered(cardId) {
    const rec = persisted.srs[cardId];
    return Boolean(rec && rec.repetitions >= 2 && rec.interval >= 3);
  }

  function getCardSrsStatus(cardId) {
    const rec = persisted.srs[cardId];
    if (!rec) return { label: "新單字", cls: "srs-new" };
    if (rec.dueAt <= Date.now()) return { label: "待複習", cls: "srs-due" };
    if (isCardMastered(cardId)) return { label: `已熟練 · ${rec.interval}天後`, cls: "srs-mastered" };
    return { label: `${rec.interval}天後複習`, cls: "srs-new" };
  }

  // ==================== DOM Helpers ====================
  const $ = (id) => document.getElementById(id);

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function showToast(message) {
    const container = $("toast-container");
    const el = document.createElement("div");
    el.className = "toast";
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = "0";
      el.style.transition = "opacity 0.25s ease";
      setTimeout(() => el.remove(), 260);
    }, 2600);
  }

  function openModal(id) {
    $(id).classList.remove("hidden");
  }

  function closeModal(id) {
    $(id).classList.add("hidden");
  }

  // ==================== 日文語音合成 (TTS ja-JP) ====================
  function loadVoices() {
    if (!("speechSynthesis" in window)) return;
    const all = window.speechSynthesis.getVoices();
    const jaVoices = all.filter((v) => v.lang && v.lang.toLowerCase().startsWith("ja"));
    ui.voices = jaVoices;

    const select = $("tts-voice-select");
    if (!select) return;
    const current = persisted.settings.voiceName;
    select.innerHTML = `<option value="">自動選擇最佳日文語音</option>`;
    jaVoices.forEach((v) => {
      const opt = document.createElement("option");
      opt.value = v.name;
      opt.textContent = `${v.name} (${v.lang})`;
      if (v.name === current) opt.selected = true;
      select.appendChild(opt);
    });
  }

  function pickPreferredVoice() {
    if (!ui.voices.length) loadVoices();
    if (persisted.settings.voiceName) {
      const found = ui.voices.find((v) => v.name === persisted.settings.voiceName);
      if (found) return found;
    }
    const preferredNames = ["Kyoko", "Google 日本語", "O-Ren", "Hattori", "Nanami", "Haruka", "Ayumi", "Ichiro"];
    for (const name of preferredNames) {
      const match = ui.voices.find((v) => v.name.includes(name));
      if (match) return match;
    }
    return ui.voices.find((v) => v.lang === "ja-JP") || ui.voices[0] || null;
  }

  function stopSpeaking() {
    ui.isSpeakingLoop = false;
    if (ui.loopTimer) {
      clearTimeout(ui.loopTimer);
      ui.loopTimer = null;
    }
    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    $("sh-stop-btn")?.classList.add("hidden");
  }

  function speakText(text, rate = 1.0, onEnd = null) {
    if (!("speechSynthesis" in window)) {
      showToast("目前瀏覽器不支援語音朗讀功能");
      return;
    }
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = "ja-JP";
    utter.rate = rate;
    const voice = pickPreferredVoice();
    if (voice) utter.voice = voice;
    if (onEnd) utter.onend = onEnd;
    window.speechSynthesis.speak(utter);
  }

  // ==================== 頂部狀態與伺服器連線偵測 ====================
  function isRecentAddition(addedAt) {
    if (!addedAt) return false;
    const latest = window.JAPANESE_STUDY_DATA?.meta?.lastUpdated;
    const vocabDates = new Set((window.JAPANESE_STUDY_DATA?.vocab || []).map((v) => v.addedAt).filter(Boolean));
    if (latest && addedAt === latest && vocabDates.size > 1) {
      return true;
    }
    if (vocabDates.size <= 1) return false;
    const ts = new Date(addedAt + "T00:00:00").getTime();
    return !Number.isNaN(ts) && Date.now() - ts <= 7 * DAY_MS;
  }

  function renderContentMeta() {
    const el = $("content-update-info");
    if (!el) return;
    const meta = window.JAPANESE_STUDY_DATA?.meta;
    const totalV = (window.JAPANESE_STUDY_DATA?.vocab || []).length;
    const totalS = (window.JAPANESE_STUDY_DATA?.shadowing || []).length;
    const g = getGrammarData();
    const totalVerbs = (g.verbConjugations || []).length;
    const totalQuiz =
      (g.adjectiveQuiz || []).length +
      (g.nounQuiz || []).length +
      (g.existenceQuiz || []).length;
    const statsText = `內建 ${totalV} 張單字卡 · ${totalS} 組跟讀句 · ${totalVerbs} 個動詞 · ${totalQuiz} 題文法測驗`;
    if (meta && meta.lastUpdated) {
      el.textContent = `🔄 題庫最後更新：${meta.lastUpdated}（${meta.lastTheme || "每週精選"}）｜${statsText}`;
    } else {
      el.textContent = `📚 ${statsText}`;
    }
  }

  function renderStats() {
    const today = todayStr();
    const count = persisted.stats.todayDate === today ? persisted.stats.todayCount : 0;
    $("streak-count").textContent = persisted.stats.streak || 0;
    $("today-count").textContent = count;

    const allVocab = getAllVocab().filter(
      (c) => ui.category === "all" || c.category === ui.category
    );
    const dueCount = allVocab.filter((c) => isCardDue(c.id)).length;
    $("due-badge").textContent = `${dueCount} 待複習`;
  }

  function updateApiStatusUI() {
    const dot = $("api-status-dot");
    const statusBox = $("server-key-status-box");
    const inlineHint = $("ai-key-inline-hint");
    const hasCustomKey = Boolean(persisted.settings.apiKey.trim());

    if (hasCustomKey) {
      dot.className = "status-dot dot-ok";
      statusBox.className = "info-banner ok";
      statusBox.textContent = "✅ 已設定你的瀏覽器自訂 Gemini API Key（將優先使用此金鑰）。";
      inlineHint.textContent = `目前模型：${persisted.settings.model}（自訂金鑰）`;
    } else if (ui.hasServerKey) {
      dot.className = "status-dot dot-ok";
      statusBox.className = "info-banner ok";
      statusBox.textContent = "✅ 已偵測到本機伺服器 .env 的 GEMINI_API_KEY，無需重複輸入即可使用 AI 回饋。";
      inlineHint.textContent = `目前模型：${persisted.settings.model}（伺服器 .env 金鑰）`;
    } else {
      dot.className = "status-dot dot-warn";
      statusBox.className = "info-banner warn";
      statusBox.textContent = ui.isStaticHost
        ? "ℹ️ 目前為純靜態網頁模式（如 GitHub Pages 或直接開檔）。請在下方填入你的 Gemini API Key（僅存於本機瀏覽器）以啟用 AI 點評。"
        : "⚠️ 尚未偵測到伺服器 .env 金鑰，也尚未填入自訂 Key。請設定 .env 或在下方填入免費的 Gemini API Key。";
      inlineHint.textContent = "尚未設定 Gemini API Key（點擊右上角「設定」填入）";
    }
  }

  async function detectServerConfig() {
    if (window.location.protocol === "file:") {
      ui.isStaticHost = true;
      ui.hasServerKey = false;
      updateApiStatusUI();
      return;
    }

    try {
      const res = await fetch("/api/config", { cache: "no-store" });
      if (!res.ok) throw new Error("No backend");
      const contentType = res.headers.get("content-type") || "";
      if (!contentType.includes("application/json")) throw new Error("Static host");
      const data = await res.json();
      ui.hasServerKey = Boolean(data.hasServerKey);
      ui.isStaticHost = false;
    } catch {
      ui.isStaticHost = true;
      ui.hasServerKey = false;
    }
    updateApiStatusUI();
  }

  // ==================== 單字記憶卡 (SRS) ====================
  function populateSubtopicDropdown() {
    const select = $("vocab-subtopic-filter");
    const cards = getAllVocab().filter(
      (c) => ui.category === "all" || c.category === ui.category
    );
    const subtopics = Array.from(new Set(cards.map((c) => c.subtopic)));

    const prev = ui.fcSubtopic;
    select.innerHTML = `<option value="all">所有情境子題</option>`;
    subtopics.forEach((st) => {
      const opt = document.createElement("option");
      opt.value = st;
      opt.textContent = st;
      select.appendChild(opt);
    });

    if (subtopics.includes(prev)) {
      select.value = prev;
    } else {
      ui.fcSubtopic = "all";
      select.value = "all";
    }
  }

  function rebuildFlashcardDeck(keepCardId = null) {
    const allInCat = getAllVocab().filter((c) => {
      if (ui.category !== "all" && c.category !== ui.category) return false;
      if (ui.fcSubtopic !== "all" && c.subtopic !== ui.fcSubtopic) return false;
      return true;
    });

    let deck = allInCat;
    if (ui.fcFilter === "due") {
      deck = allInCat.filter((c) => isCardDue(c.id));
    } else if (ui.fcFilter === "mastered") {
      deck = allInCat.filter((c) => isCardMastered(c.id));
    }

    ui.fcDeck = deck;

    if (keepCardId) {
      const idx = deck.findIndex((c) => c.id === keepCardId);
      ui.fcIndex = idx >= 0 ? idx : 0;
    } else if (ui.fcIndex >= deck.length) {
      ui.fcIndex = 0;
    }

    ui.fcFlipped = false;
    renderFlashcard();
    renderStats();
  }

  function computeNextInterval(rec, quality) {
    const prevReps = rec ? rec.repetitions : 0;
    const prevInterval = rec ? rec.interval : 0;
    const prevEase = rec ? rec.easeFactor : 2.5;

    if (quality === 1) {
      return { interval: 0, repetitions: 0, easeFactor: Math.max(1.3, prevEase - 0.2), label: "稍後重出" };
    }
    if (quality === 2) {
      const interval = prevInterval <= 1 ? 1 : Math.max(1, Math.round(prevInterval * 1.2));
      return { interval, repetitions: prevReps + 1, easeFactor: Math.max(1.3, prevEase - 0.12), label: `${interval} 天後` };
    }
    if (quality === 3) {
      const interval = prevReps === 0 ? 3 : Math.max(3, Math.round(prevInterval * prevEase));
      return { interval, repetitions: prevReps + 1, easeFactor: prevEase, label: `${interval} 天後` };
    }
    const interval = prevReps === 0 ? 7 : Math.max(7, Math.round(prevInterval * prevEase * 1.3));
    return { interval, repetitions: prevReps + 1, easeFactor: Math.min(3.0, prevEase + 0.15), label: `${interval} 天後` };
  }

  function renderFlashcard() {
    const allInCat = getAllVocab().filter(
      (c) => ui.category === "all" || c.category === ui.category
    );
    const masteredCount = allInCat.filter((c) => isCardMastered(c.id)).length;
    $("fc-mastery-summary").textContent = `已熟練 ${masteredCount} / ${allInCat.length}`;

    const stage = $("fc-stage");
    const empty = $("fc-empty-state");

    if (!ui.fcDeck.length) {
      stage.classList.add("hidden");
      empty.classList.remove("hidden");
      $("fc-progress-text").textContent = "0 / 0 張";
      $("fc-progress-fill").style.width = "100%";
      return;
    }

    stage.classList.remove("hidden");
    empty.classList.add("hidden");

    const card = ui.fcDeck[ui.fcIndex];
    const total = ui.fcDeck.length;
    $("fc-progress-text").textContent = `第 ${ui.fcIndex + 1} / ${total} 張`;
    $("fc-progress-fill").style.width = `${Math.round(((ui.fcIndex + 1) / total) * 100)}%`;

    const isDaily = card.category === "daily";
    const catBadge = $("fc-cat-badge");
    catBadge.textContent = isDaily ? "🏠 日常生活" : "🗾 日本旅遊";
    catBadge.className = `badge ${isDaily ? "badge-daily" : "badge-travel"}`;

    $("fc-subtopic-badge").textContent = card.subtopic || "綜合";
    $("fc-new-badge").classList.toggle("hidden", !isRecentAddition(card.addedAt));

    const srsStatus = getCardSrsStatus(card.id);
    const srsBadge = $("fc-srs-badge");
    srsBadge.textContent = srsStatus.label;
    srsBadge.className = `srs-badge ${srsStatus.cls}`;

    // Front
    const showDistinctReading = ui.fcShowReading && card.reading && card.reading !== card.word;
    $("fc-reading").textContent = showDistinctReading ? card.reading : "";
    $("fc-word").textContent = card.word;
    $("fc-pos").textContent = card.partOfSpeech || "名詞";
    $("fc-romaji").textContent = ui.fcShowReading ? (card.romaji || "") : "";
    $("fc-romaji").classList.toggle("hidden", !ui.fcShowReading || !card.romaji);

    // Back
    $("fc-back-word").textContent = card.word;
    const backReadingEl = $("fc-back-reading");
    if (card.reading && card.reading !== card.word) {
      backReadingEl.textContent = card.reading;
      backReadingEl.classList.remove("hidden");
    } else {
      backReadingEl.textContent = "";
      backReadingEl.classList.add("hidden");
    }
    $("fc-back-pos").textContent = card.partOfSpeech || "名詞";
    $("fc-meaning").textContent = card.meaning;
    $("fc-example-ja").textContent = card.example;
    const exReadingEl = $("fc-example-reading");
    exReadingEl.textContent = card.exampleReading || "";
    exReadingEl.classList.toggle("hidden", !card.exampleReading);
    $("fc-example-zh").textContent = card.exampleZh || "";
    $("fc-tip").textContent = card.usageTip || "試著把這個單字大聲朗讀 3 遍，並搭配例句一起記住助詞用法！";

    // Preview next SRS intervals
    const rec = persisted.srs[card.id];
    $("next-again").textContent = computeNextInterval(rec, 1).label;
    $("next-hard").textContent = computeNextInterval(rec, 2).label;
    $("next-good").textContent = computeNextInterval(rec, 3).label;
    $("next-easy").textContent = computeNextInterval(rec, 4).label;

    // Flip state
    const cardEl = $("flashcard");
    if (ui.fcFlipped) {
      cardEl.classList.add("flipped");
      $("srs-controls").classList.remove("hidden");
    } else {
      cardEl.classList.remove("flipped");
      $("srs-controls").classList.add("hidden");
    }
  }

  function flipFlashcard() {
    if (!ui.fcDeck.length) return;
    ui.fcFlipped = !ui.fcFlipped;
    renderFlashcard();
  }

  function rateCurrentCard(quality) {
    if (!ui.fcDeck.length) return;
    const card = ui.fcDeck[ui.fcIndex];
    const next = computeNextInterval(persisted.srs[card.id], quality);

    persisted.srs[card.id] = {
      interval: next.interval,
      repetitions: next.repetitions,
      easeFactor: next.easeFactor,
      dueAt: quality === 1 ? Date.now() : Date.now() + next.interval * DAY_MS,
      lastReviewedAt: Date.now()
    };

    recordStudyActivity();

    if (quality === 1) {
      showToast("已排回稍後複習，等一下再來挑戰！");
      if (ui.fcDeck.length > 1) {
        const [removed] = ui.fcDeck.splice(ui.fcIndex, 1);
        ui.fcDeck.push(removed);
        if (ui.fcIndex >= ui.fcDeck.length) ui.fcIndex = 0;
      }
      ui.fcFlipped = false;
      renderFlashcard();
      return;
    }

    showToast(`已記錄！這張單字將於 ${next.label} 再次複習`);

    if (ui.fcFilter === "due") {
      ui.fcDeck.splice(ui.fcIndex, 1);
      if (ui.fcIndex >= ui.fcDeck.length) ui.fcIndex = 0;
    } else {
      ui.fcIndex = (ui.fcIndex + 1) % ui.fcDeck.length;
    }

    ui.fcFlipped = false;
    renderFlashcard();
    renderStats();
  }

  function renderVocabOverview(query = "") {
    const listEl = $("vocab-overview-list");
    const q = query.trim().toLowerCase();
    const cards = getAllVocab().filter((c) => {
      if (ui.category !== "all" && c.category !== ui.category) return false;
      if (!q) return true;
      return (
        (c.word || "").toLowerCase().includes(q) ||
        (c.reading || "").toLowerCase().includes(q) ||
        (c.romaji || "").toLowerCase().includes(q) ||
        (c.meaning || "").toLowerCase().includes(q) ||
        (c.subtopic || "").toLowerCase().includes(q)
      );
    });

    if (!cards.length) {
      listEl.innerHTML = `<p style="text-align:center;color:var(--text-light);padding:20px;">找不到符合的 N5 單字</p>`;
      return;
    }

    listEl.innerHTML = "";
    cards.forEach((c) => {
      const srs = getCardSrsStatus(c.id);
      const isCustom = c.id.startsWith("custom-v-");
      const showRead = c.reading && c.reading !== c.word ? `<span class="overview-reading">${escapeHtml(c.reading)}</span>` : "";
      const item = document.createElement("div");
      item.className = "overview-item";
      item.innerHTML = `
        <div class="overview-item-main">
          <div class="overview-word">${escapeHtml(c.word)}${showRead} <span class="badge ${c.category === "daily" ? "badge-daily" : "badge-travel"}" style="margin-left:6px;">${escapeHtml(c.subtopic)}</span></div>
          <div class="overview-meaning">${escapeHtml(c.meaning)}</div>
        </div>
        <div class="overview-actions">
          <span class="srs-badge ${srs.cls}">${srs.label}</span>
          <button class="btn-chip speak-mini" type="button" title="朗讀">🔊</button>
          ${isCustom ? `<button class="btn-chip del-mini" type="button" title="刪除自訂單字">🗑️</button>` : ""}
        </div>
      `;

      item.querySelector(".overview-item-main").addEventListener("click", () => {
        ui.fcFilter = "all";
        ui.fcSubtopic = "all";
        document.querySelectorAll(".seg-btn").forEach((b) => {
          b.classList.toggle("active", b.dataset.filter === "all");
        });
        $("vocab-subtopic-filter").value = "all";
        rebuildFlashcardDeck(c.id);
        closeModal("vocab-list-modal");
      });

      item.querySelector(".speak-mini").addEventListener("click", (e) => {
        e.stopPropagation();
        speakText(c.reading || c.word, 0.95);
      });

      const delBtn = item.querySelector(".del-mini");
      if (delBtn) {
        delBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          persisted.customVocab = persisted.customVocab.filter((v) => v.id !== c.id);
          delete persisted.srs[c.id];
          savePersisted();
          populateSubtopicDropdown();
          rebuildFlashcardDeck();
          renderVocabOverview($("vocab-search-input").value);
          showToast("已刪除自訂單字卡");
        });
      }

      listEl.appendChild(item);
    });
  }

  // ==================== 50 音速查表 ====================
  function renderKanaModal() {
    const idx = ui.kanaScript === "hiragana" ? 0 : 1;

    const fillGrid = (containerId, list) => {
      const grid = $(containerId);
      grid.innerHTML = "";
      list.forEach((entry) => {
        if (!entry) {
          const empty = document.createElement("div");
          empty.className = "kana-cell empty";
          grid.appendChild(empty);
          return;
        }
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "kana-cell";
        btn.innerHTML = `
          <span class="kana-char">${entry[idx]}</span>
          <span class="kana-romaji">${entry[2]}</span>
        `;
        btn.addEventListener("click", () => {
          speakText(entry[0], 0.9);
        });
        grid.appendChild(btn);
      });
    };

    fillGrid("kana-seion-grid", KANA_SEION);
    fillGrid("kana-dakuon-grid", KANA_DAKUON);
  }

  // ==================== 聽力跟讀 (Shadowing) ====================
  function getFilteredSentences() {
    return getAllShadowing().filter(
      (s) => ui.category === "all" || s.category === ui.category
    );
  }

  function getCurrentSentence() {
    const list = getFilteredSentences();
    if (!list.length) return null;
    const found = list.find((s) => s.id === ui.shSelectedId);
    if (found) return found;
    ui.shSelectedId = list[0].id;
    return list[0];
  }

  function highlightKeywords(sentence, keywords = []) {
    let html = escapeHtml(sentence);
    if (!keywords || !keywords.length) return html;
    keywords.forEach((kw) => {
      if (!kw) return;
      const escapedKw = kw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const regex = new RegExp(`(${escapedKw})`, "g");
      html = html.replace(regex, "<mark>$1</mark>");
    });
    return html;
  }

  function renderShadowingList() {
    const list = getFilteredSentences();
    $("shadow-count-badge").textContent = list.length;
    const container = $("sentence-list");
    container.innerHTML = "";

    const current = getCurrentSentence();

    list.forEach((item) => {
      const scoreRec = persisted.shadowScores[item.id];
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `sentence-item ${current && current.id === item.id ? "active" : ""}`;
      const isNew = isRecentAddition(item.addedAt);
      btn.innerHTML = `
        <div class="sentence-item-top">
          <div class="tag-group" style="gap:4px;">
            <span class="badge ${item.category === "daily" ? "badge-daily" : "badge-travel"}">${escapeHtml(item.subtopic)}</span>
            ${isNew ? `<span class="badge badge-new" style="font-size:10px;padding:1px 6px;">NEW</span>` : ""}
          </div>
          ${scoreRec ? `<span class="sentence-score-tag">最高 ${scoreRec.bestScore}%</span>` : `<span style="font-size:11px;color:var(--text-light);">${escapeHtml(item.difficulty || "N5")}</span>`}
        </div>
        <div class="sentence-item-ja">${escapeHtml(item.ja)}</div>
      `;
      btn.addEventListener("click", () => {
        stopSpeaking();
        stopRecordingIfActive();
        ui.shSelectedId = item.id;
        $("sh-transcript-input").value = "";
        $("local-diff-box").classList.add("hidden");
        $("ai-feedback-card").classList.add("hidden");
        renderShadowingWorkspace();
        renderShadowingList();
      });
      container.appendChild(btn);
    });
  }

  function renderShadowingWorkspace() {
    const s = getCurrentSentence();
    if (!s) return;

    const isDaily = s.category === "daily";
    const catBadge = $("sh-cat-badge");
    catBadge.textContent = isDaily ? "🏠 日常生活" : "🗾 日本旅遊";
    catBadge.className = `badge ${isDaily ? "badge-daily" : "badge-travel"}`;

    $("sh-subtopic-badge").textContent = s.subtopic || "情境練習";
    $("sh-diff-badge").textContent = s.difficulty || "N5 基礎";

    const targetJa = $("sh-target-ja");
    targetJa.innerHTML = highlightKeywords(s.ja, s.keywords);
    targetJa.classList.toggle("blurred", ui.shBlind);

    const targetReading = $("sh-target-reading");
    targetReading.textContent = s.reading || "";
    targetReading.classList.toggle("hidden", !ui.shShowReading || !s.reading);
    targetReading.classList.toggle("blurred", ui.shBlind);

    const targetRomaji = $("sh-target-romaji");
    targetRomaji.textContent = s.romaji || "";
    targetRomaji.classList.toggle("hidden", !ui.shShowReading || !s.romaji);
    targetRomaji.classList.toggle("blurred", ui.shBlind);

    const targetZh = $("sh-target-zh");
    targetZh.textContent = s.zh || "";
    targetZh.classList.toggle("hidden", !ui.shShowZh);

    $("sh-key-focus").textContent = s.keyFocus || "注意長音、促音停頓與句尾語調，先用 0.85x 跟讀兩次再切回原速！";
  }

  function playCurrentShadowing() {
    const s = getCurrentSentence();
    if (!s) return;
    stopSpeaking();

    $("sh-stop-btn").classList.remove("hidden");

    const runPlay = () => {
      speakText(s.ja, ui.shRate, () => {
        if (ui.shLoop && ui.isSpeakingLoop) {
          ui.loopTimer = setTimeout(runPlay, 900);
        } else {
          $("sh-stop-btn").classList.add("hidden");
        }
      });
    };

    ui.isSpeakingLoop = ui.shLoop;
    runPlay();
  }

  // ==================== 日文語音辨識 (STT ja-JP) ====================
  function setupSpeechRecognition() {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    const badge = $("speech-support-badge");
    const btn = $("sh-record-btn");

    if (!SpeechRec) {
      badge.textContent = "⚠️ 此瀏覽器不支援語音辨識（可手動輸入測試）";
      badge.className = "support-badge support-warn";
      btn.disabled = true;
      btn.style.opacity = "0.55";
      $("sh-record-label").textContent = "請改用 Chrome / Edge 使用麥克風辨識";
      return;
    }

    badge.textContent = "✅ 支援瀏覽器麥克風辨識 (ja-JP)";
    badge.className = "support-badge support-ok";

    const rec = new SpeechRec();
    rec.lang = "ja-JP";
    rec.continuous = true;
    rec.interimResults = true;

    let finalTranscript = "";

    rec.onstart = () => {
      ui.isRecording = true;
      finalTranscript = "";
      btn.classList.add("recording");
      $("sh-record-label").textContent = "聆聽中... 念完請點擊停止";
      $("sh-transcript-input").value = "";
    };

    rec.onresult = (event) => {
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const piece = event.results[i][0].transcript;
        if (event.results[i].isFinal) {
          finalTranscript += piece;
        } else {
          interim += piece;
        }
      }
      const combined = (finalTranscript + interim).trim();
      $("sh-transcript-input").value = combined;
      if (combined) runLocalDiff(combined, false);
    };

    rec.onerror = (event) => {
      ui.isRecording = false;
      btn.classList.remove("recording");
      $("sh-record-label").textContent = "點擊開始日文跟讀錄音";
      if (event.error === "not-allowed") {
        showToast("請允許瀏覽器存取麥克風權限（建議在 localhost 或 HTTPS 下開啟）");
      } else if (event.error !== "no-speech" && event.error !== "aborted") {
        showToast(`語音辨識發生錯誤：${event.error}`);
      }
    };

    rec.onend = () => {
      ui.isRecording = false;
      btn.classList.remove("recording");
      $("sh-record-label").textContent = "點擊開始日文跟讀錄音";
      const spoken = $("sh-transcript-input").value.trim();
      if (spoken) {
        runLocalDiff(spoken, true);
      }
    };

    ui.recognition = rec;
  }

  function stopRecordingIfActive() {
    if (ui.isRecording && ui.recognition) {
      try {
        ui.recognition.stop();
      } catch {
        // ignore
      }
    }
  }

  function toggleRecording() {
    if (!ui.recognition) return;
    stopSpeaking();
    if (ui.isRecording) {
      ui.recognition.stop();
    } else {
      try {
        ui.recognition.start();
      } catch {
        showToast("正在重新啟動麥克風，請再點一次");
      }
    }
  }

  // ==================== 日文即時字句比對 (LCS Diff) ====================
  function katakanaToHiragana(str) {
    return str.replace(/[\u30a1-\u30f6]/g, (ch) =>
      String.fromCharCode(ch.charCodeAt(0) - 0x60)
    );
  }

  function normalizeJapaneseChars(text) {
    const cleaned = String(text || "")
      .replace(/[。、，．,.?!？！「」『』（）()・･\s　〜～\-]/g, "")
      .replace(/[Ａ-Ｚａ-ｚ０-９]/g, (s) => String.fromCharCode(s.charCodeAt(0) - 0xfee0))
      .toLowerCase();
    const displayChars = Array.from(cleaned);
    const normChars = displayChars.map((ch) => katakanaToHiragana(ch));
    return { displayChars, normChars };
  }

  function computeCharLcsDiff(targetStr, spokenStr) {
    const t = normalizeJapaneseChars(targetStr);
    const s = normalizeJapaneseChars(spokenStr);
    const m = t.normChars.length;
    const n = s.normChars.length;

    const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
    for (let i = 1; i <= m; i++) {
      for (let j = 1; j <= n; j++) {
        if (t.normChars[i - 1] === s.normChars[j - 1]) {
          dp[i][j] = dp[i - 1][j - 1] + 1;
        } else {
          dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1]);
        }
      }
    }

    const rawTokens = [];
    let i = m;
    let j = n;
    let matched = 0;
    let extras = 0;

    while (i > 0 || j > 0) {
      if (i > 0 && j > 0 && t.normChars[i - 1] === s.normChars[j - 1]) {
        rawTokens.push({ text: t.displayChars[i - 1], type: "match" });
        matched += 1;
        i -= 1;
        j -= 1;
      } else if (i > 0 && (j === 0 || dp[i - 1][j] >= dp[i][j - 1])) {
        rawTokens.push({ text: t.displayChars[i - 1], type: "missing" });
        i -= 1;
      } else {
        rawTokens.push({ text: s.displayChars[j - 1], type: "extra" });
        extras += 1;
        j -= 1;
      }
    }

    rawTokens.reverse();

    // 合併相鄰同類型的字元，視覺更清晰
    const tokens = [];
    rawTokens.forEach((tok) => {
      const last = tokens[tokens.length - 1];
      if (last && last.type === tok.type) {
        last.text += tok.text;
      } else {
        tokens.push({ ...tok });
      }
    });

    const rawAcc = m > 0 ? matched / m : 0;
    const extraPenalty = m > 0 ? Math.min(0.25, (extras / m) * 0.25) : 0;
    const score = Math.max(0, Math.round((rawAcc - extraPenalty) * 100));

    return { tokens, score, matched, total: m };
  }

  function computeJapaneseDiff(sentenceObj, spokenText) {
    const primary = computeCharLcsDiff(sentenceObj.ja, spokenText);
    if (sentenceObj.reading) {
      const byReading = computeCharLcsDiff(sentenceObj.reading, spokenText);
      if (byReading.score > primary.score) {
        return byReading;
      }
    }
    return primary;
  }

  function runLocalDiff(spokenText, saveScore = false) {
    const s = getCurrentSentence();
    if (!s || !spokenText.trim()) {
      $("local-diff-box").classList.add("hidden");
      return null;
    }

    const diff = computeJapaneseDiff(s, spokenText);
    $("local-diff-box").classList.remove("hidden");
    $("local-score-pill").textContent = `準確度 ${diff.score}%（${diff.matched}/${diff.total} 字）`;

    const wordsEl = $("local-diff-words");
    wordsEl.innerHTML = diff.tokens
      .map((t) => `<span class="diff-token diff-${t.type}">${escapeHtml(t.text)}</span>`)
      .join("");

    if (saveScore) {
      const prev = persisted.shadowScores[s.id] || { bestScore: 0, attempts: 0 };
      persisted.shadowScores[s.id] = {
        bestScore: Math.max(prev.bestScore, diff.score),
        attempts: prev.attempts + 1,
        lastTranscript: spokenText
      };
      recordStudyActivity();
      renderShadowingList();
    }

    return diff;
  }

  // ==================== Gemini AI 日文跟讀深度回饋 ====================
  function buildGeminiPrompt(sentenceObj, spokenText, localScore) {
    const contextLabel = sentenceObj.category === "daily" ? "JLPT N5 日常生活會話" : "JLPT N5 日本旅遊會話";
    return `你是一位親切且專業的台灣日文 N5 口說老師，專精於「${contextLabel}」。
學生剛完成一句日文 N5 聽力跟讀練習，以下是目標範本與語音辨識結果：
- 學習情境：${contextLabel}（${sentenceObj.subtopic}）
- 目標日文原句：${sentenceObj.ja}
- 目標平假名讀音：${sentenceObj.reading || "無"}
- 中文原意：${sentenceObj.zh || "無"}
- 學生跟讀語音辨識文字：${spokenText}
- 字元初步比對準確度：${localScore}%

注意：日文語音辨識常將漢字與平假名互換（例如「駅」辨識成「えき」），如果發音完全相同請不要扣分。
請以繁體中文（台灣習慣用語）輸出嚴格 JSON 格式（不要有多餘前言或 Markdown 標記），包含以下欄位：
{
  "score": 0到100的整數綜合評分,
  "summary": "2句話以內的鼓勵與核心總評",
  "pronunciationNotes": ["最多3條具體診斷，指出漏讀、誤讀，以及台灣初學者常見的日文長音、促音、濁音/清音或助詞發音原因"],
  "grammarAndTone": "針對句子的 N5 文法重點（如助詞、ます形、て形）與禮貌語氣（丁寧語）的簡短說明（70字內）",
  "alternatives": [
    { "label": "情境標籤（如：更簡短口語說法 / 更禮貌說法）", "ja": "自然道地的 N5 級日文替代句", "reading": "平假名讀音", "zh": "繁體中文翻譯" },
    { "label": "情境標籤", "ja": "自然道地的 N5 級日文替代句", "reading": "平假名讀音", "zh": "繁體中文翻譯" }
  ],
  "nextTryTip": "一句具體可執行的下次日文跟讀練習建議"
}`;
  }

  function parseJsonLoose(text) {
    const cleaned = String(text || "")
      .trim()
      .replace(/^```json\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/```$/i, "")
      .trim();
    return JSON.parse(cleaned);
  }

  async function requestGeminiFeedback() {
    const s = getCurrentSentence();
    if (!s) return;

    const spokenText = $("sh-transcript-input").value.trim();
    if (!spokenText) {
      showToast("請先按下錄音跟讀，或在文字框輸入你唸的日文內容！");
      $("sh-transcript-input").focus();
      return;
    }

    const diff = runLocalDiff(spokenText, true);
    const localScore = diff ? diff.score : 0;

    const customKey = persisted.settings.apiKey.trim();
    const model = persisted.settings.model || "gemini-2.5-flash";

    if (!customKey && !ui.hasServerKey) {
      showToast("請先在右上角「設定」填入 Gemini API Key，或設定本機 .env");
      openModal("settings-modal");
      return;
    }

    const card = $("ai-feedback-card");
    const loading = $("ai-loading");
    const errBox = $("ai-error");
    const resultBox = $("ai-result-content");
    const triggerBtn = $("sh-ai-feedback-btn");

    card.classList.remove("hidden");
    loading.classList.remove("hidden");
    errBox.classList.add("hidden");
    resultBox.classList.add("hidden");
    $("ai-score-badge").textContent = "分析中...";
    triggerBtn.disabled = true;

    card.scrollIntoView({ behavior: "smooth", block: "nearest" });

    try {
      let feedbackData;

      if (!ui.isStaticHost) {
        const headers = { "Content-Type": "application/json" };
        if (customKey) headers["X-Gemini-Api-Key"] = customKey;

        const res = await fetch("/api/feedback", {
          method: "POST",
          headers,
          body: JSON.stringify({
            category: s.category,
            subtopic: s.subtopic,
            targetJa: s.ja,
            targetReading: s.reading || "",
            targetZh: s.zh || "",
            spokenText,
            localScore,
            model
          })
        });

        const payload = await res.json();
        if (!res.ok) {
          throw new Error(payload.error || `伺服器錯誤 (${res.status})`);
        }
        feedbackData = payload.feedback;
      } else {
        const prompt = buildGeminiPrompt(s, spokenText, localScore);
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(customKey)}`;

        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: {
              temperature: 0.4,
              responseMimeType: "application/json"
            }
          })
        });

        const data = await res.json();
        if (!res.ok) {
          throw new Error(data?.error?.message || `Gemini API 錯誤 (${res.status})`);
        }

        const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
        feedbackData = parseJsonLoose(rawText);
      }

      renderAiFeedback(feedbackData);
    } catch (err) {
      errBox.textContent = `無法取得 Gemini AI 回饋：${err.message}。請確認 API Key 是否正確或稍後再試。`;
      errBox.classList.remove("hidden");
      $("ai-score-badge").textContent = "連線失敗";
    } finally {
      loading.classList.add("hidden");
      triggerBtn.disabled = false;
    }
  }

  function renderAiFeedback(data) {
    const score = typeof data.score === "number" ? data.score : "--";
    $("ai-score-badge").textContent = `${score} / 100`;
    $("ai-summary-text").textContent = data.summary || "很棒的 N5 跟讀練習！繼續保持每天開口說日文的習慣。";

    const notes = Array.isArray(data.pronunciationNotes) && data.pronunciationNotes.length
      ? data.pronunciationNotes
      : ["整體發音清楚，可以再留意長音拍數與句尾語調的自然起伏。"];

    $("ai-pronunciation-list").innerHTML = notes
      .map((n) => `<li>${escapeHtml(n)}</li>`)
      .join("");

    $("ai-grammar-text").textContent = data.grammarAndTone || "使用禮貌的です／ます形，非常符合此情境的使用習慣。";

    const alts = Array.isArray(data.alternatives) ? data.alternatives : [];
    const altContainer = $("ai-alternatives-list");
    altContainer.innerHTML = "";

    alts.forEach((alt) => {
      const jaText = alt.ja || alt.en || "";
      const div = document.createElement("div");
      div.className = "alt-item";
      div.innerHTML = `
        <div>
          <div class="alt-label">${escapeHtml(alt.label || "道地替代說法")}</div>
          <div class="alt-ja">${escapeHtml(jaText)}</div>
          ${alt.reading ? `<div class="alt-reading">${escapeHtml(alt.reading)}</div>` : ""}
          <div class="alt-zh">${escapeHtml(alt.zh || "")}</div>
        </div>
        <button class="btn-chip alt-speak-btn" type="button">🔊 聽發音</button>
      `;
      div.querySelector(".alt-speak-btn").addEventListener("click", () => {
        speakText(jaText, 0.92);
      });
      altContainer.appendChild(div);
    });

    $("ai-next-tip").textContent = data.nextTryTip || "下次試著調快語速至 1.0x，並模仿母語者的語調停頓。";
    $("ai-result-content").classList.remove("hidden");
  }

  // ==================== 動詞變化與句型 (Grammar) ====================
  function getGrammarData() {
    return window.JAPANESE_STUDY_DATA?.grammar || {
      verbFormsSummary: [],
      verbConjugations: [],
      adjectivePatterns: [],
      nounPatterns: [],
      existencePatterns: [],
      adjectiveQuiz: [],
      nounQuiz: [],
      existenceQuiz: []
    };
  }

  function renderVerbSummaryTable() {
    const tbody = $("verb-summary-tbody");
    if (!tbody) return;
    const rows = getGrammarData().verbFormsSummary || [];
    tbody.innerHTML = "";

    rows.forEach((row) => {
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td>
          <div class="form-name-cell">
            <span class="tone-pill tone-${escapeHtml(row.tone || "dict")}">${escapeHtml(row.tag || "")}</span>
            <span>${escapeHtml(row.name)}</span>
          </div>
        </td>
        <td>${escapeHtml(row.usage)}</td>
        <td>
          <div class="grammar-example-wrap">
            <div>
              <div class="grammar-ja-main">${escapeHtml(row.exampleJa)}</div>
              ${row.exampleReading ? `<div class="grammar-ja-reading">${escapeHtml(row.exampleReading)}</div>` : ""}
            </div>
            <button class="btn-chip speak-ex-btn" type="button" title="朗讀例句">🔊</button>
          </div>
        </td>
        <td>${escapeHtml(row.exampleZh)}</td>
      `;
      tr.querySelector(".speak-ex-btn").addEventListener("click", () => {
        speakText(row.exampleJa, 0.92);
      });
      tbody.appendChild(tr);
    });
  }

  function renderVerbConjugationTable() {
    const tbody = $("verb-conj-tbody");
    if (!tbody) return;
    const allVerbs = getGrammarData().verbConjugations || [];
    const coreCount = allVerbs.filter((v) => v.isCore).length;
    const coreBtn = $("verb-filter-core-btn");
    const allBtn = $("verb-filter-all-btn");
    if (coreBtn) coreBtn.textContent = `精選代表 (${coreCount})`;
    if (allBtn) allBtn.textContent = `全部 N5 (${allVerbs.length})`;

    const filtered = allVerbs.filter((v) => {
      if (ui.verbFilter === "core") return v.isCore;
      if (ui.verbFilter === "all") return true;
      return v.group === ui.verbFilter;
    });

    tbody.innerHTML = "";
    filtered.forEach((v) => {
      const tr = document.createElement("tr");
      const isNew = isRecentAddition(v.addedAt);
      const makeCell = (word, reading) => {
        const showReading = reading && reading !== word;
        return `
          <button class="verb-cell-btn" type="button" data-speak="${escapeHtml(reading || word)}" title="點擊朗讀">
            <span class="verb-cell-word"><span>${escapeHtml(word)}</span><span class="mini-spk">🔊</span></span>
            ${showReading ? `<span class="verb-cell-reading">${escapeHtml(reading)}</span>` : ""}
          </button>
        `;
      };

      tr.innerHTML = `
        <td>
          <div style="display:flex;flex-direction:column;align-items:flex-start;gap:4px;">
            <span class="verb-group-badge vg-${escapeHtml(v.group)}">${escapeHtml(v.groupLabel)}</span>
            ${isNew ? `<span class="badge badge-new" style="font-size:10px;padding:1px 6px;">NEW</span>` : ""}
          </div>
        </td>
        <td>${makeCell(v.dict, v.dictReading)}</td>
        <td>${makeCell(v.masu, v.masuReading)}</td>
        <td>${makeCell(v.te, v.teReading)}</td>
        <td>${makeCell(v.nai, v.naiReading)}</td>
        <td><strong>${escapeHtml(v.meaning)}</strong></td>
      `;

      tr.querySelectorAll(".verb-cell-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          speakText(btn.dataset.speak, 0.92);
        });
      });
      tbody.appendChild(tr);

      if (v.note) {
        const noteTr = document.createElement("tr");
        noteTr.className = "verb-note-row";
        noteTr.innerHTML = `<td colspan="6">💡 ${escapeHtml(v.note)}</td>`;
        tbody.appendChild(noteTr);
      }
    });
  }

  function renderAdjectiveTable() {
    const tbody = $("adjective-tbody");
    if (!tbody) return;
    const allRows = getGrammarData().adjectivePatterns || [];
    const rows = allRows.filter((r) => ui.adjFilter === "all" || r.adjType === ui.adjFilter);
    tbody.innerHTML = "";

    rows.forEach((row) => {
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td><span class="tone-pill adj-badge-${escapeHtml(row.adjType || "i-adj")}">${escapeHtml(row.categoryLabel)}</span></td>
        <td><span class="pattern-code">${escapeHtml(row.form)}</span></td>
        <td>
          <div class="grammar-example-wrap">
            <div>
              <div class="grammar-ja-main">${escapeHtml(row.exampleJa)}</div>
              ${row.exampleReading ? `<div class="grammar-ja-reading">${escapeHtml(row.exampleReading)}</div>` : ""}
            </div>
            <button class="btn-chip speak-ex-btn" type="button" title="朗讀例句">🔊</button>
          </div>
        </td>
        <td>${escapeHtml(row.exampleZh)}</td>
      `;
      tr.querySelector(".speak-ex-btn").addEventListener("click", () => {
        speakText(row.exampleJa, 0.92);
      });
      tbody.appendChild(tr);
    });
  }

  function renderNounTable() {
    const tbody = $("noun-tbody");
    if (!tbody) return;
    const rows = getGrammarData().nounPatterns || [];
    tbody.innerHTML = "";

    rows.forEach((row) => {
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td><span class="tone-pill noun-badge-${escapeHtml(row.badgeType || "noun-pos")}">${escapeHtml(row.usageLabel)}</span></td>
        <td><span class="pattern-code">${escapeHtml(row.pattern)}</span></td>
        <td>
          <div class="grammar-example-wrap">
            <div>
              <div class="grammar-ja-main">${escapeHtml(row.exampleJa)}</div>
              ${row.exampleReading ? `<div class="grammar-ja-reading">${escapeHtml(row.exampleReading)}</div>` : ""}
            </div>
            <button class="btn-chip speak-ex-btn" type="button" title="朗讀例句">🔊</button>
          </div>
        </td>
        <td>${escapeHtml(row.exampleZh)}</td>
      `;
      tr.querySelector(".speak-ex-btn").addEventListener("click", () => {
        speakText(row.exampleJa, 0.92);
      });
      tbody.appendChild(tr);
    });
  }

  function renderExistenceTable() {
    const tbody = $("existence-tbody");
    if (!tbody) return;
    const rows = getGrammarData().existencePatterns || [];
    tbody.innerHTML = "";

    rows.forEach((row) => {
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td><span class="tone-pill ex-badge-${escapeHtml(row.badgeType || "inanimate")}">${escapeHtml(row.categoryLabel)}</span></td>
        <td><span class="pattern-code">${escapeHtml(row.pattern)}</span></td>
        <td>
          <div class="grammar-example-wrap">
            <div>
              <div class="grammar-ja-main">${escapeHtml(row.exampleJa)}</div>
              ${row.exampleReading ? `<div class="grammar-ja-reading">${escapeHtml(row.exampleReading)}</div>` : ""}
            </div>
            <button class="btn-chip speak-ex-btn" type="button" title="朗讀例句">🔊</button>
          </div>
        </td>
        <td>${escapeHtml(row.exampleZh)}</td>
      `;
      tr.querySelector(".speak-ex-btn").addEventListener("click", () => {
        speakText(row.exampleJa, 0.92);
      });
      tbody.appendChild(tr);
    });
  }

  function shuffleArray(arr) {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function buildVerbQuizQuestion() {
    const verbs = getGrammarData().verbConjugations || [];
    if (!verbs.length) return null;

    const forms = [
      { key: "masu", label: "ます形（敬體）" },
      { key: "te", label: "て形（連接／請求／進行）" },
      { key: "nai", label: "ない形（否定）" }
    ];

    let verb = verbs[Math.floor(Math.random() * verbs.length)];
    let form = forms[Math.floor(Math.random() * forms.length)];
    for (let tries = 0; tries < 6; tries++) {
      const key = `v-${verb.id}-${form.key}`;
      if (key !== ui.quizLastKey) break;
      verb = verbs[Math.floor(Math.random() * verbs.length)];
      form = forms[Math.floor(Math.random() * forms.length)];
    }
    ui.quizLastKey = `v-${verb.id}-${form.key}`;

    const formatChoice = (word, reading) =>
      reading && reading !== word ? `${word}（${reading}）` : word;

    const answer = formatChoice(verb[form.key], verb[`${form.key}Reading`]);
    const distractorPool = [];

    if (verb.distractors && Array.isArray(verb.distractors[form.key])) {
      distractorPool.push(...verb.distractors[form.key]);
    }

    // 補充同動詞其他形或他動詞同形作為誘答選項
    ["dict", "masu", "te", "nai"].forEach((k) => {
      if (k !== form.key) {
        distractorPool.push(formatChoice(verb[k], verb[`${k}Reading`]));
      }
    });

    const uniqueDistractors = [];
    for (const d of distractorPool) {
      if (d && d !== answer && !uniqueDistractors.includes(d)) {
        uniqueDistractors.push(d);
      }
      if (uniqueDistractors.length === 3) break;
    }

    const options = shuffleArray([answer, ...uniqueDistractors]);
    const dictDisplay = formatChoice(verb.dict, verb.dictReading);

    return {
      tag: `${verb.groupLabel} · 動詞四形`,
      question: `「${dictDisplay}」的【${form.label}】是哪一個？`,
      subhint: `中文意思：${verb.meaning}`,
      options,
      answer,
      speakText: verb[`${form.key}Reading`] || verb[form.key],
      explain: `正確變化：${verb.dict} → ${verb.masu}（ます形）／ ${verb.te}（て形）／ ${verb.nai}（ない形）。${verb.note || ""}`
    };
  }

  function buildPoolQuizQuestion(pool, tagLabel, prefix) {
    if (!pool || !pool.length) return null;

    let item = pool[Math.floor(Math.random() * pool.length)];
    for (let tries = 0; tries < 6; tries++) {
      const key = `${prefix}-${item.prompt}-${item.answer}`;
      if (key !== ui.quizLastKey) break;
      item = pool[Math.floor(Math.random() * pool.length)];
    }
    ui.quizLastKey = `${prefix}-${item.prompt}-${item.answer}`;

    const fullSentence = item.prompt.replace(/（\s*）/g, item.answer);
    return {
      tag: tagLabel,
      question: item.prompt,
      subhint: `中文意思：${item.zh}`,
      options: shuffleArray(item.options),
      answer: item.answer,
      speakText: fullSentence,
      explain: item.explain
    };
  }

  function loadNextQuizQuestion() {
    const g = getGrammarData();
    let q = null;
    if (ui.quizMode === "verbs") {
      q = buildVerbQuizQuestion();
    } else if (ui.quizMode === "adjectives") {
      q = buildPoolQuizQuestion(g.adjectiveQuiz, "形容詞句型（い / な）", "adj");
    } else if (ui.quizMode === "nouns") {
      q = buildPoolQuizQuestion(g.nounQuiz, "名詞句（名詞＋です）", "noun");
    } else {
      q = buildPoolQuizQuestion(g.existenceQuiz, "存在句（あります / います）", "ex");
    }
    if (!q) return;

    ui.quizCurrent = q;
    ui.quizAnswered = false;

    $("quiz-tag").textContent = q.tag;
    $("quiz-streak-pill").textContent = `本次答對 ${ui.quizCorrect} / ${ui.quizTotal} 題`;
    $("quiz-question").textContent = q.question;
    $("quiz-subhint").textContent = q.subhint;
    $("quiz-feedback").classList.add("hidden");

    const optContainer = $("quiz-options");
    optContainer.innerHTML = "";
    q.options.forEach((opt) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "quiz-opt-btn";
      btn.textContent = opt;
      btn.addEventListener("click", () => handleQuizAnswer(opt, btn));
      optContainer.appendChild(btn);
    });
  }

  function handleQuizAnswer(selected, clickedBtn) {
    if (ui.quizAnswered || !ui.quizCurrent) return;
    ui.quizAnswered = true;
    ui.quizTotal += 1;

    const isCorrect = selected === ui.quizCurrent.answer;
    if (isCorrect) ui.quizCorrect += 1;

    document.querySelectorAll(".quiz-opt-btn").forEach((btn) => {
      btn.disabled = true;
      if (btn.textContent === ui.quizCurrent.answer) {
        btn.classList.add("correct");
      } else if (btn === clickedBtn && !isCorrect) {
        btn.classList.add("wrong");
      }
    });

    const fb = $("quiz-feedback");
    fb.className = `quiz-feedback ${isCorrect ? "ok" : "err"}`;
    $("quiz-feedback-title").textContent = isCorrect
      ? `🎉 答對了！答案就是「${ui.quizCurrent.answer}」`
      : `💡 差一點！正確答案是「${ui.quizCurrent.answer}」`;
    $("quiz-feedback-explain").textContent = ui.quizCurrent.explain;
    $("quiz-streak-pill").textContent = `本次答對 ${ui.quizCorrect} / ${ui.quizTotal} 題`;

    recordStudyActivity();
    speakText(ui.quizCurrent.speakText, 0.92);
  }

  // ==================== 事件綁定 ====================
  function bindEvents() {
    // 主題分類切換
    document.querySelectorAll(".cat-pill").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".cat-pill").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        ui.category = btn.dataset.category;
        populateSubtopicDropdown();
        rebuildFlashcardDeck();
        renderShadowingList();
        renderShadowingWorkspace();
      });
    });

    // 模式分頁切換
    document.querySelectorAll(".mode-tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        stopSpeaking();
        stopRecordingIfActive();
        document.querySelectorAll(".mode-tab").forEach((t) => t.classList.remove("active"));
        tab.classList.add("active");
        ui.mode = tab.dataset.mode;
        $("flashcards-view").classList.toggle("active", ui.mode === "flashcards");
        $("shadowing-view").classList.toggle("active", ui.mode === "shadowing");
        $("grammar-view").classList.toggle("active", ui.mode === "grammar");
      });
    });

    // 單字卡篩選
    document.querySelectorAll(".seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        ui.fcFilter = btn.dataset.filter;
        ui.fcIndex = 0;
        rebuildFlashcardDeck();
      });
    });

    $("vocab-subtopic-filter").addEventListener("change", (e) => {
      ui.fcSubtopic = e.target.value;
      ui.fcIndex = 0;
      rebuildFlashcardDeck();
    });

    $("fc-show-reading-toggle").addEventListener("change", (e) => {
      ui.fcShowReading = e.target.checked;
      renderFlashcard();
    });

    $("fc-show-all-btn").addEventListener("click", () => {
      ui.fcFilter = "all";
      document.querySelectorAll(".seg-btn").forEach((b) => {
        b.classList.toggle("active", b.dataset.filter === "all");
      });
      rebuildFlashcardDeck();
    });

    $("fc-go-shadowing-btn").addEventListener("click", () => {
      document.querySelector('.mode-tab[data-mode="shadowing"]').click();
    });

    // 單字卡翻面與發音
    $("flashcard").addEventListener("click", (e) => {
      if (e.target.closest("button")) return;
      flipFlashcard();
    });

    $("fc-speak-normal").addEventListener("click", (e) => {
      e.stopPropagation();
      const card = ui.fcDeck[ui.fcIndex];
      if (card) speakText(card.reading || card.word, 0.95);
    });

    $("fc-speak-slow").addEventListener("click", (e) => {
      e.stopPropagation();
      const card = ui.fcDeck[ui.fcIndex];
      if (card) speakText(card.reading || card.word, 0.72);
    });

    $("fc-back-speak-word").addEventListener("click", (e) => {
      e.stopPropagation();
      const card = ui.fcDeck[ui.fcIndex];
      if (card) speakText(card.reading || card.word, 0.95);
    });

    $("fc-speak-example").addEventListener("click", (e) => {
      e.stopPropagation();
      const card = ui.fcDeck[ui.fcIndex];
      if (card) speakText(card.example, 0.92);
    });

    document.querySelectorAll(".srs-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        rateCurrentCard(Number(btn.dataset.quality));
      });
    });

    $("fc-prev-btn").addEventListener("click", () => {
      if (!ui.fcDeck.length) return;
      ui.fcIndex = (ui.fcIndex - 1 + ui.fcDeck.length) % ui.fcDeck.length;
      ui.fcFlipped = false;
      renderFlashcard();
    });

    $("fc-next-btn").addEventListener("click", () => {
      if (!ui.fcDeck.length) return;
      ui.fcIndex = (ui.fcIndex + 1) % ui.fcDeck.length;
      ui.fcFlipped = false;
      renderFlashcard();
    });

    // 鍵盤快捷鍵
    document.addEventListener("keydown", (e) => {
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (document.querySelector(".modal-backdrop:not(.hidden)")) {
        if (e.key === "Escape") {
          document.querySelectorAll(".modal-backdrop").forEach((m) => m.classList.add("hidden"));
        }
        return;
      }
      if (ui.mode !== "flashcards" || !ui.fcDeck.length) return;

      if (e.code === "Space") {
        e.preventDefault();
        flipFlashcard();
      } else if (e.key.toLowerCase() === "r") {
        const card = ui.fcDeck[ui.fcIndex];
        if (card) speakText(ui.fcFlipped ? card.example : (card.reading || card.word), 0.92);
      } else if (ui.fcFlipped && ["1", "2", "3", "4"].includes(e.key)) {
        rateCurrentCard(Number(e.key));
      } else if (e.key === "ArrowRight") {
        $("fc-next-btn").click();
      } else if (e.key === "ArrowLeft") {
        $("fc-prev-btn").click();
      }
    });

    // 聽力跟讀控制
    $("sh-play-btn").addEventListener("click", playCurrentShadowing);
    $("sh-stop-btn").addEventListener("click", stopSpeaking);

    document.querySelectorAll(".speed-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".speed-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        ui.shRate = Number(btn.dataset.rate);
      });
    });

    $("loop-toggle").addEventListener("change", (e) => {
      ui.shLoop = e.target.checked;
      if (!ui.shLoop) ui.isSpeakingLoop = false;
    });

    $("blind-mode-toggle").addEventListener("change", (e) => {
      ui.shBlind = e.target.checked;
      $("sh-target-ja").classList.toggle("blurred", ui.shBlind);
      $("sh-target-reading").classList.toggle("blurred", ui.shBlind);
      $("sh-target-romaji").classList.toggle("blurred", ui.shBlind);
    });

    $("sh-target-ja").addEventListener("click", () => {
      if (ui.shBlind) {
        $("sh-target-ja").classList.toggle("blurred");
        $("sh-target-reading").classList.toggle("blurred");
        $("sh-target-romaji").classList.toggle("blurred");
      }
    });

    $("show-reading-toggle").addEventListener("change", (e) => {
      ui.shShowReading = e.target.checked;
      renderShadowingWorkspace();
    });

    $("show-zh-toggle").addEventListener("change", (e) => {
      ui.shShowZh = e.target.checked;
      $("sh-target-zh").classList.toggle("hidden", !ui.shShowZh);
    });

    $("sh-record-btn").addEventListener("click", toggleRecording);

    $("sh-transcript-input").addEventListener("input", (e) => {
      const val = e.target.value;
      if (val.trim()) {
        runLocalDiff(val, false);
      } else {
        $("local-diff-box").classList.add("hidden");
      }
    });

    $("sh-clear-transcript-btn").addEventListener("click", () => {
      $("sh-transcript-input").value = "";
      $("local-diff-box").classList.add("hidden");
      $("ai-feedback-card").classList.add("hidden");
    });

    $("sh-ai-feedback-btn").addEventListener("click", requestGeminiFeedback);

    // 50 音速查表 Modal
    $("open-kana-btn").addEventListener("click", () => {
      renderKanaModal();
      openModal("kana-modal");
    });

    document.querySelectorAll(".kana-tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".kana-tab-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        ui.kanaScript = btn.dataset.script;
        renderKanaModal();
      });
    });

    // Modals 開關
    document.querySelectorAll("[data-close-modal]").forEach((btn) => {
      btn.addEventListener("click", () => closeModal(btn.dataset.closeModal));
    });

    document.querySelectorAll(".modal-backdrop").forEach((backdrop) => {
      backdrop.addEventListener("click", (e) => {
        if (e.target === backdrop) backdrop.classList.add("hidden");
      });
    });

    // 設定 Modal
    $("open-settings-btn").addEventListener("click", () => {
      $("gemini-api-key-input").value = persisted.settings.apiKey || "";
      $("gemini-model-select").value = persisted.settings.model || "gemini-2.5-flash";
      loadVoices();
      updateApiStatusUI();
      openModal("settings-modal");
    });

    $("toggle-key-visibility").addEventListener("click", () => {
      const input = $("gemini-api-key-input");
      const isPwd = input.type === "password";
      input.type = isPwd ? "text" : "password";
      $("toggle-key-visibility").textContent = isPwd ? "隱藏" : "顯示";
    });

    $("save-settings-btn").addEventListener("click", () => {
      persisted.settings.apiKey = $("gemini-api-key-input").value.trim();
      persisted.settings.model = $("gemini-model-select").value;
      persisted.settings.voiceName = $("tts-voice-select").value;
      savePersisted();
      updateApiStatusUI();
      closeModal("settings-modal");
      showToast("設定已儲存！");
    });

    // 匯出 / 匯入 / 重置資料
    $("export-data-btn").addEventListener("click", () => {
      const safeExport = {
        ...persisted,
        settings: { ...persisted.settings, apiKey: "" }
      };
      const blob = new Blob([JSON.stringify(safeExport, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `kanaflow-n5-backup-${todayStr()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast("已匯出學習紀錄（已自動略過 API Key）");
    });

    $("import-data-input").addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const imported = JSON.parse(reader.result);
          const keepKey = persisted.settings.apiKey;
          Object.assign(persisted, defaultPersisted(), imported);
          if (!persisted.settings.apiKey) persisted.settings.apiKey = keepKey;
          savePersisted();
          populateSubtopicDropdown();
          rebuildFlashcardDeck();
          renderShadowingList();
          renderShadowingWorkspace();
          renderStats();
          showToast("學習紀錄匯入成功！");
        } catch {
          showToast("匯入失敗：檔案格式不是有效的 JSON");
        }
      };
      reader.readAsText(file);
      e.target.value = "";
    });

    $("reset-progress-btn").addEventListener("click", () => {
      if (!window.confirm("確定要清空所有複習進度、跟讀分數與自訂題庫嗎？（API Key 設定會保留）")) {
        return;
      }
      const keepSettings = { ...persisted.settings };
      Object.assign(persisted, defaultPersisted(), { settings: keepSettings });
      savePersisted();
      populateSubtopicDropdown();
      rebuildFlashcardDeck();
      renderShadowingList();
      renderShadowingWorkspace();
      renderStats();
      closeModal("settings-modal");
      showToast("已重置所有學習進度");
    });

    // 新增單字卡
    $("open-add-vocab-btn").addEventListener("click", () => openModal("add-vocab-modal"));
    $("add-vocab-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const newCard = {
        id: `custom-v-${Date.now()}`,
        category: $("new-category").value,
        subtopic: $("new-subtopic").value.trim() || "自訂字卡",
        word: $("new-word").value.trim(),
        reading: $("new-reading").value.trim(),
        romaji: $("new-romaji").value.trim(),
        partOfSpeech: $("new-pos").value.trim() || "自訂",
        meaning: $("new-meaning").value.trim(),
        example: $("new-example").value.trim(),
        exampleReading: $("new-example-reading").value.trim(),
        exampleZh: $("new-example-zh").value.trim(),
        usageTip: $("new-tip").value.trim()
      };
      persisted.customVocab.unshift(newCard);
      savePersisted();
      e.target.reset();
      closeModal("add-vocab-modal");
      populateSubtopicDropdown();
      rebuildFlashcardDeck(newCard.id);
      showToast(`已新增單字「${newCard.word}」`);
    });

    // 字庫總覽
    $("open-vocab-list-btn").addEventListener("click", () => {
      $("vocab-search-input").value = "";
      renderVocabOverview("");
      openModal("vocab-list-modal");
    });
    $("vocab-search-input").addEventListener("input", (e) => {
      renderVocabOverview(e.target.value);
    });

    // 新增自訂跟讀句
    $("open-add-shadow-btn").addEventListener("click", () => openModal("add-shadow-modal"));
    $("add-shadow-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const newSentence = {
        id: `custom-s-${Date.now()}`,
        category: $("new-sh-category").value,
        subtopic: $("new-sh-subtopic").value.trim() || "自訂練習",
        difficulty: "自訂",
        ja: $("new-sh-ja").value.trim(),
        reading: $("new-sh-reading").value.trim(),
        romaji: "",
        zh: $("new-sh-zh").value.trim(),
        keyFocus: "自訂情境句：先用 0.85x 熟悉假名節奏與長短音，再以原速流暢跟讀！",
        keywords: []
      };
      persisted.customShadowing.unshift(newSentence);
      savePersisted();
      e.target.reset();
      closeModal("add-shadow-modal");
      ui.shSelectedId = newSentence.id;
      renderShadowingList();
      renderShadowingWorkspace();
      showToast("已新增自訂日文跟讀句！");
    });

    // 動詞 / 形容詞變化篩選 & 互動測驗
    document.querySelectorAll(".verb-filter-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".verb-filter-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        ui.verbFilter = btn.dataset.verbFilter;
        renderVerbConjugationTable();
      });
    });

    document.querySelectorAll(".adj-filter-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".adj-filter-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        ui.adjFilter = btn.dataset.adjFilter;
        renderAdjectiveTable();
      });
    });

    document.querySelectorAll(".quiz-mode-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".quiz-mode-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        ui.quizMode = btn.dataset.quizMode;
        ui.quizLastKey = "";
        loadNextQuizQuestion();
      });
    });

    $("quiz-next-btn").addEventListener("click", loadNextQuizQuestion);
    $("quiz-speak-answer-btn").addEventListener("click", () => {
      if (ui.quizCurrent?.speakText) {
        speakText(ui.quizCurrent.speakText, 0.92);
      }
    });
  }

  // ==================== 初始化 ====================
  function init() {
    if ("speechSynthesis" in window) {
      loadVoices();
      window.speechSynthesis.onvoiceschanged = loadVoices;
    }

    setupSpeechRecognition();
    bindEvents();
    populateSubtopicDropdown();
    rebuildFlashcardDeck();
    renderShadowingList();
    renderShadowingWorkspace();
    renderVerbSummaryTable();
    renderVerbConjugationTable();
    renderAdjectiveTable();
    renderNounTable();
    renderExistenceTable();
    loadNextQuizQuestion();
    renderStats();
    renderContentMeta();
    detectServerConfig();
  }

  document.addEventListener("DOMContentLoaded", init);
})();
