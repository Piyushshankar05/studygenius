/* StudyGenius Client: Upload -> Setup -> MCQ / True-False / Type Answers (Voice) / Flashcards / Share / Streak / PWA */

const HISTORY_KEY = "sg-history-v1";
const STREAK_KEY = "sg-streak-v1";

const state = {
  pack: null,
  desiredCount: 20,
  timerMinutes: 0,
  ocrLang: "eng",
  pendingFile: null,
  pendingFilename: "",
  cardIndex: 0,
  flipped: false,
  mastered: new Set(),
  answers: {},
  quizSubmitted: false,
  quizFilter: "all",
  quizViewMode: "all",
  focusIndex: 0,
  markedReview: new Set(),
  tfAnswers: {},
  tfSubmitted: false,
  tfScoreSummary: null,
  writtenAnswers: {},
  writtenReport: null,
  mcqScoreSummary: null,
  cameraStream: null,
  capturedBlob: null,
  previewUrl: null,
  timerHandle: null,
  timerRemaining: 0,
  timerPaused: false,
  timerMode: null,
  deferredInstallPrompt: null,
};

const $ = (id) => document.getElementById(id);

function showToast(message, isError = false) {
  const el = $("toast");
  el.textContent = message;
  el.classList.toggle("error", isError);
  el.classList.remove("hidden");
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => el.classList.add("hidden"), 3200);
}

function setStatus(message, kind = "") {
  const el = $("upload-status");
  if (!message) { el.classList.add("hidden"); return; }
  el.textContent = message;
  el.className = `upload-status ${kind}`.trim();
  el.classList.remove("hidden");
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/* --- Voice: Read Aloud (TTS) + Speak to Answer (STT) --- */
function speakText(text) {
  if (!("speechSynthesis" in window)) {
    return showToast("Voice read-aloud is not supported in this browser.", true);
  }
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(String(text || ""));
  utter.lang = state.ocrLang === "hin" ? "hi-IN" : "en-US";
  utter.rate = 0.98;
  window.speechSynthesis.speak(utter);
}

function startVoiceDictation(targetIndex, btnEl) {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) {
    return showToast("Voice typing requires Chrome or Edge.", true);
  }
  const rec = new SpeechRec();
  rec.lang = state.ocrLang === "hin" ? "hi-IN" : "en-US";
  rec.interimResults = false;
  rec.maxAlternatives = 1;

  btnEl.classList.add("listening");
  btnEl.textContent = "Listening...";

  rec.onresult = (event) => {
    const transcript = event.results?.[0]?.[0]?.transcript || "";
    if (!transcript) return;
    const prev = (state.writtenAnswers[targetIndex] || "").trim();
    const next = prev ? `${prev} ${transcript}` : transcript;
    state.writtenAnswers[targetIndex] = next;
    renderWritten();
    showToast("Voice captured");
  };
  rec.onerror = () => showToast("Could not hear clearly. Try again.", true);
  rec.onend = () => {
    btnEl.classList.remove("listening");
    btnEl.textContent = "Speak";
  };
  rec.start();
}

/* --- Daily Study Streak --- */
function _todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function _yesterdayStr() {
  const d = new Date(Date.now() - 86400000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function getStreak() {
  try {
    const data = JSON.parse(localStorage.getItem(STREAK_KEY) || "null");
    if (!data) return 0;
    const today = _todayStr();
    if (data.lastDate === today || data.lastDate === _yesterdayStr()) return data.count || 0;
    return 0;
  } catch { return 0; }
}

function recordStudyDay() {
  const today = _todayStr();
  let count = 1;
  try {
    const prev = JSON.parse(localStorage.getItem(STREAK_KEY) || "null");
    if (prev?.lastDate === today) count = prev.count || 1;
    else if (prev?.lastDate === _yesterdayStr()) count = (prev.count || 0) + 1;
  } catch {}
  localStorage.setItem(STREAK_KEY, JSON.stringify({ count, lastDate: today }));
  renderStreakBadges();
}

function renderStreakBadges() {
  const streak = getStreak();
  const label = streak === 1 ? "Streak: 1 day" : `Streak: ${streak} days`;
  const homePill = $("home-streak-pill");
  homePill.textContent = label;
  homePill.classList.toggle("hidden", streak === 0);
  $("choose-streak-pill").textContent = label;
  $("results-streak-pill").textContent = label;
}

/* --- Shareable Quiz Link (URL Hash, Zero Database) --- */
function _encodeSharePayload(obj) {
  const json = JSON.stringify(obj);
  const bytes = new TextEncoder().encode(json);
  let bin = "";
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function _decodeSharePayload(b64url) {
  const b64 = b64url.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}

async function copyShareLink() {
  if (!state.pack) return showToast("Load or upload notes first.", true);
  const slim = {
    source: state.pack.source,
    stats: state.pack.stats,
    quiz: (state.pack.quiz || []).slice(0, 15),
    tf: (state.pack.tf || []).slice(0, 15),
    written: (state.pack.written || []).slice(0, 8),
    flashcards: (state.pack.flashcards || []).slice(0, 15),
    keywords: (state.pack.keywords || []).slice(0, 10),
    preview: (state.pack.preview || "").slice(0, 1200),
  };
  const url = `${window.location.origin}${window.location.pathname}#share=${_encodeSharePayload(slim)}`;
  try {
    await navigator.clipboard.writeText(url);
    showToast("Shareable quiz link copied!");
  } catch {
    prompt("Copy this shareable quiz link:", url);
  }
}

function tryLoadSharedFromHash() {
  const hash = window.location.hash || "";
  if (!hash.startsWith("#share=")) return false;
  try {
    const encoded = hash.slice("#share=".length);
    const data = _decodeSharePayload(encoded);
    if (data && (data.quiz || data.flashcards)) {
      applyPack(data);
      switchView("choose");
      showToast(`Loaded shared quiz: ${data.source}`);
      return true;
    }
  } catch {
    showToast("Shared quiz link could not be decoded.", true);
  }
  return false;
}

/* --- Timer Engine --- */
function formatTime(secs) {
  const s = Math.max(0, Math.floor(secs));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

function stopTimer() {
  if (state.timerHandle) { clearInterval(state.timerHandle); state.timerHandle = null; }
  state.timerPaused = false;
  ["quiz-timer-box", "tf-timer-box", "written-timer-box"].forEach((id) => $(id).classList.add("hidden"));
}

function renderTimerUi() {
  const map = {
    quiz: ["quiz-timer-box", "quiz-timer-text", "quiz-timer-pause-btn"],
    tf: ["tf-timer-box", "tf-timer-text", "tf-timer-pause-btn"],
    written: ["written-timer-box", "written-timer-text", "written-timer-pause-btn"],
  };
  ["quiz-timer-box", "tf-timer-box", "written-timer-box"].forEach((id) => $(id).classList.add("hidden"));
  if (!state.timerMinutes || !map[state.timerMode]) return;
  const [boxId, txtId, btnId] = map[state.timerMode];
  const box = $(boxId);
  box.classList.remove("hidden");
  box.classList.toggle("warn", state.timerRemaining <= 60 && state.timerRemaining > 20);
  box.classList.toggle("danger", state.timerRemaining <= 20);
  $(txtId).textContent = formatTime(state.timerRemaining);
  $(btnId).textContent = state.timerPaused ? "Resume" : "Pause";
}

function startTimerForMode(mode) {
  stopTimer();
  if (!state.timerMinutes || state.timerMinutes <= 0) return;
  if (mode === "quiz" && (state.quizSubmitted || !state.pack?.quiz?.length)) return;
  if (mode === "tf" && (state.tfSubmitted || !state.pack?.tf?.length)) return;
  if (mode === "written" && (state.writtenReport || !state.pack?.written?.length)) return;
  state.timerMode = mode;
  state.timerRemaining = state.timerMinutes * 60;
  state.timerPaused = false;
  renderTimerUi();
  state.timerHandle = setInterval(() => {
    if (state.timerPaused) return;
    state.timerRemaining -= 1;
    renderTimerUi();
    if (state.timerRemaining <= 0) {
      const expired = state.timerMode;
      stopTimer();
      showToast("Time is up! Submitting automatically.");
      if (expired === "quiz" && !state.quizSubmitted) submitQuiz();
      if (expired === "tf" && !state.tfSubmitted) submitTf();
      if (expired === "written" && !state.writtenReport) checkWrittenAnswers();
    }
  }, 1000);
}

function toggleTimerPause() {
  if (!state.timerHandle) return;
  state.timerPaused = !state.timerPaused;
  renderTimerUi();
}

/* --- History --- */
function loadHistory() {
  try { return JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]"); }
  catch { return []; }
}

function saveHistoryEntry(entry) {
  recordStudyDay();
  const list = loadHistory();
  list.unshift({
    id: Date.now(),
    date: new Date().toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }),
    ...entry,
  });
  localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, 40)));
  renderHistory();
}

function renderHistory() {
  const list = loadHistory();
  const wrap = $("history-table-wrap");
  const summary = $("history-summary-line");
  if (!list.length) {
    summary.textContent = "No past tests saved yet.";
    wrap.innerHTML = `<p class="muted" style="margin:0;">Complete any quiz to track your progress here.</p>`;
    return;
  }
  const best = Math.max(...list.map((h) => h.percent));
  const avg = Math.round(list.reduce((a, b) => a + b.percent, 0) / list.length);
  summary.textContent = `${list.length} attempts • Best: ${best}% • Average: ${avg}%`;
  const rows = list.map((h) => `
    <tr>
      <td>${escapeHtml(h.date)}</td>
      <td>${escapeHtml(h.source)}</td>
      <td><span class="status-pill">${escapeHtml(h.mode)}</span></td>
      <td><strong>${escapeHtml(String(h.score))} / ${h.total}</strong></td>
      <td><span class="status-pill ${h.percent >= 75 ? "ok" : h.percent >= 45 ? "partial" : "bad"}">${h.percent}%</span></td>
      <td>${escapeHtml(h.timer || "No Timer")}</td>
    </tr>`).join("");
  wrap.innerHTML = `<div class="history-scroll"><table class="history-table"><thead><tr><th>Date</th><th>Notes / File</th><th>Mode</th><th>Score</th><th>Percent</th><th>Timer</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

/* --- Print Paper & Answer Key --- */
function openPrintWindow(includeAnswers) {
  if (!state.pack) return showToast("Upload notes first.", true);
  const quiz = state.pack.quiz || [];
  const written = state.pack.written || [];
  if (!quiz.length && !written.length) return showToast("No questions to print.", true);
  const win = window.open("", "_blank");
  if (!win) return showToast("Popup blocked — allow popups to print PDF.", true);
  const title = includeAnswers ? `${state.pack.source} — Answer Key` : `${state.pack.source} — Question Paper`;
  const timerNote = state.timerMinutes ? `${state.timerMinutes} Minutes` : "No Time Limit";
  const letters = ["A", "B", "C", "D"];
  const mcqHtml = quiz.map((q, i) => {
    if (includeAnswers) return `<div class="item"><strong>${i + 1}.</strong> ${escapeHtml(q.answer)}<div class="exp">${escapeHtml(q.explanation)}</div></div>`;
    const opts = q.options.map((o, j) => `<li><strong>(${letters[j] || j + 1})</strong> ${escapeHtml(o)}</li>`).join("");
    return `<div class="item"><p><strong>Q${i + 1}.</strong> ${escapeHtml(q.question)}</p><ul class="opts">${opts}</ul></div>`;
  }).join("");
  const writtenHtml = written.map((w, i) => {
    if (includeAnswers) return `<div class="item"><strong>W${i + 1}.</strong> ${escapeHtml(w.question)}<div class="exp"><strong>Answer:</strong> ${escapeHtml(w.answer)}</div></div>`;
    return `<div class="item"><p><strong>W${i + 1}.</strong> ${escapeHtml(w.question)}</p><div class="lines"></div><div class="lines"></div></div>`;
  }).join("");
  win.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
    <style>
      body{font-family:Arial,sans-serif;color:#111;max-width:780px;margin:28px auto;padding:0 20px;line-height:1.5}
      h1{font-size:20px;margin:0 0 6px}
      .meta{font-size:13px;color:#555;border-bottom:2px solid #222;padding-bottom:10px;margin-bottom:18px;display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px}
      h2{font-size:15px;margin:22px 0 10px;border-bottom:1px solid #ccc;padding-bottom:4px}
      .item{margin-bottom:14px;page-break-inside:avoid;font-size:13.5px}
      .item p{margin:0 0 6px;white-space:pre-wrap}
      .opts{list-style:none;padding:0;margin:0;display:grid;grid-template-columns:1fr 1fr;gap:4px 18px}
      .exp{color:#333;font-size:12.5px;margin-top:3px;padding-left:10px;border-left:2px solid #999}
      .lines{border-bottom:1px solid #bbb;height:24px;margin-top:4px}
      .print-btn{padding:8px 16px;background:#2563eb;color:#fff;border:none;border-radius:6px;cursor:pointer;margin-bottom:14px}
      @media print{.print-btn{display:none}}
    </style></head><body>
    <button class="print-btn" onclick="window.print()">Print / Save as PDF</button>
    <h1>${escapeHtml(title)}</h1>
    <div class="meta"><span><strong>Source:</strong> ${escapeHtml(state.pack.source)}</span><span><strong>Time:</strong> ${timerNote}</span>${includeAnswers ? "" : "<span><strong>Name:</strong> ___________________</span>"}</div>
    ${quiz.length ? `<h2>Part A: Multiple Choice Questions (${quiz.length})</h2>${mcqHtml}` : ""}
    ${written.length ? `<h2>Part B: Written Answer Questions (${written.length})</h2>${writtenHtml}` : ""}
    </body></html>`);
  win.document.close();
}

/* --- View Switching --- */
function switchView(name) {
  const needsPack = ["choose", "quiz", "tf", "written", "flashcards", "analytics"].includes(name);
  if (needsPack && !state.pack) {
    showToast("Upload a PDF, photo, or try Sample notes first.", true);
    name = "upload";
  }
  document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
  const target = $(`view-${name}`);
  if (target) target.classList.add("active");
  document.querySelectorAll(".nav-link").forEach((btn) => btn.classList.toggle("active", btn.dataset.nav === name));
  if (["quiz", "tf", "written"].includes(name)) startTimerForMode(name);
  else stopTimer();
  if (name === "analytics") renderHistory();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function updateEnterState() {
  $("enter-btn").disabled = !(Boolean(state.pendingFile) || $("notes-input").value.trim().length > 0);
}

function setPendingFile(fileOrBlob, filename) {
  state.pendingFile = fileOrBlob;
  state.pendingFilename = filename;
  if (state.previewUrl) URL.revokeObjectURL(state.previewUrl);
  state.previewUrl = null;
  const isImage = /\.(png|jpe?g|webp|bmp)$/i.test(filename) || (fileOrBlob.type || "").startsWith("image/");
  const imgEl = $("image-preview");
  if (isImage) { state.previewUrl = URL.createObjectURL(fileOrBlob); imgEl.src = state.previewUrl; imgEl.classList.remove("hidden"); }
  else { imgEl.classList.add("hidden"); }
  $("ready-filename").textContent = filename;
  $("ready-preview").classList.remove("hidden");
  $("dropzone-title").textContent = "Tap to replace file or photo";
  setStatus("");
  updateEnterState();
}

function clearPendingUpload() {
  state.pendingFile = null;
  state.pendingFilename = "";
  if (state.previewUrl) { URL.revokeObjectURL(state.previewUrl); state.previewUrl = null; }
  $("ready-preview").classList.add("hidden");
  $("image-preview").classList.add("hidden");
  $("file-input").value = "";
  $("mobile-camera-input").value = "";
  $("dropzone-title").textContent = "Tap to pick PDF or Photo";
  setStatus("");
  updateEnterState();
}

function applyPack(pack) {
  stopTimer();
  state.pack = pack;
  state.cardIndex = 0;
  state.flipped = false;
  state.mastered = new Set();
  state.answers = {};
  state.quizSubmitted = false;
  state.quizFilter = "all";
  state.focusIndex = 0;
  state.markedReview = new Set();
  state.tfAnswers = {};
  state.tfSubmitted = false;
  state.tfScoreSummary = null;
  state.writtenAnswers = {};
  state.writtenReport = null;
  state.mcqScoreSummary = null;

  const qCount = (pack.quiz || []).length;
  const tfCount = (pack.tf || []).length;
  const wCount = (pack.written || []).length;
  const cCount = (pack.flashcards || []).length;

  $("choose-source-label").textContent = pack.source;
  $("choose-words-label").textContent = `• ${pack.stats?.words || 0} words`;
  $("mode-quiz-count").textContent = `${qCount} questions →`;
  $("mode-tf-count").textContent = `${tfCount} statements →`;
  $("mode-written-count").textContent = `${wCount} questions →`;
  $("mode-cards-count").textContent = `${cCount} cards →`;
  $("nav-quiz-count").textContent = qCount;
  $("nav-tf-count").textContent = tfCount;
  $("nav-written-count").textContent = wCount;
  $("nav-card-count").textContent = cCount;

  const hintEl = $("count-limit-hint");
  if (state.desiredCount < 100 && qCount < state.desiredCount) {
    hintEl.textContent = `You selected ${state.desiredCount} — this file supports up to ${qCount} MCQs right now.`;
    hintEl.classList.remove("hidden");
  } else {
    hintEl.classList.add("hidden");
  }
  renderFlashcard();
  renderQuiz();
  renderTf();
  renderWritten();
  renderAnalytics();
  renderResultsSummary();
}

async function runClientOcr(fileOrBlob, lang) {
  if (!window.Tesseract) {
    await new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js";
      s.onload = resolve;
      s.onerror = () => reject(new Error("Could not load browser OCR library."));
      document.head.appendChild(s);
    });
  }
  const result = await window.Tesseract.recognize(fileOrBlob, lang || "eng");
  return (result?.data?.text || "").trim();
}

async function handleEnter() {
  const btn = $("enter-btn");
  const pasteText = $("notes-input").value.trim();
  if (state.pendingFile) {
    const isImage = /\.(png|jpe?g|webp|bmp)$/i.test(state.pendingFilename) || (state.pendingFile.type || "").startsWith("image/");
    btn.disabled = true;
    btn.textContent = isImage ? "Reading photo..." : "Reading file...";
    setStatus(isImage ? "Reading photo..." : "Extracting text from document...");
    const form = new FormData();
    form.append("file", state.pendingFile, state.pendingFilename);
    form.append("ocr_lang", state.ocrLang);
    form.append("max_questions", String(state.desiredCount));
    form.append("max_written", String(Math.min(60, state.desiredCount)));
    form.append("max_cards", String(state.desiredCount));
    try {
      const res = await fetch("/api/upload", { method: "POST", body: form });
      let data = await res.json();
      if (!res.ok) { setStatus(data.error || "Could not read file.", "bad"); showToast(data.error || "Upload failed", true); return; }
      if (data.needs_client_ocr) {
        setStatus("Running free in-browser OCR on your photo...");
        const ocrText = await runClientOcr(state.pendingFile, data.ocr_lang || state.ocrLang);
        if (!ocrText) { setStatus("No readable text found. Try a clearer, well-lit photo.", "bad"); return; }
        const genRes = await fetch("/api/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: ocrText, source: state.pendingFilename, max_questions: state.desiredCount, max_written: Math.min(60, state.desiredCount), max_cards: state.desiredCount }),
        });
        data = await genRes.json();
        if (!genRes.ok) { setStatus(data.error || "Could not build study pack.", "bad"); return; }
      }
      applyPack(data);
      setStatus("");
      switchView("choose");
    } catch (err) {
      setStatus(err?.message || "Could not connect to server.", "bad");
    } finally {
      btn.disabled = false; btn.textContent = "Enter →"; updateEnterState();
    }
    return;
  }
  if (pasteText) {
    btn.disabled = true; btn.textContent = "Preparing...";
    try {
      const res = await fetch("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: pasteText, source: "Pasted Notes", max_questions: state.desiredCount, max_written: Math.min(60, state.desiredCount), max_cards: state.desiredCount }),
      });
      const data = await res.json();
      if (!res.ok) { setStatus(data.error || "Could not process notes.", "bad"); return; }
      applyPack(data); setStatus(""); switchView("choose");
    } finally {
      btn.disabled = false; btn.textContent = "Enter →"; updateEnterState();
    }
  }
}

async function handleLoadSample() {
  const res = await fetch(`/api/sample?max_questions=${state.desiredCount}&max_written=${Math.min(60, state.desiredCount)}&max_cards=${state.desiredCount}`);
  applyPack(await res.json());
  switchView("choose");
}

function renderResultsSummary() {
  const mcq = state.mcqScoreSummary;
  $("summary-mcq-score").textContent = mcq ? `${mcq.correct} / ${mcq.total} (${mcq.pct}%)` : "Not attempted";
  const tf = state.tfScoreSummary;
  $("summary-tf-score").textContent = tf ? `${tf.correct} / ${tf.total} (${tf.pct}%)` : "Not attempted";
  const wr = state.writtenReport;
  $("summary-written-score").textContent = wr ? `${wr.total_score} / ${wr.max_score} (${wr.percent}%)` : "Not attempted";
  $("summary-cards-score").textContent = `${state.mastered.size} / ${(state.pack?.flashcards || []).length}`;
}

/* --- Flashcards --- */
function renderFlashcard() {
  const cards = state.pack?.flashcards || [];
  $("flip-card").classList.toggle("flipped", state.flipped);
  if (!cards.length) {
    $("card-counter").textContent = "Card 0 of 0";
    $("mastery-label").textContent = "0 mastered (0%)";
    $("mastery-fill").style.width = "0%";
    $("card-front-text").textContent = "No flashcards generated from this material.";
    $("card-back-text").textContent = "";
    $("prev-card-btn").disabled = true; $("next-card-btn").disabled = true; $("master-card-btn").disabled = true;
    renderResultsSummary();
    return;
  }
  const total = cards.length;
  state.cardIndex = Math.max(0, Math.min(state.cardIndex, total - 1));
  const card = cards[state.cardIndex];
  $("card-tag-front").textContent = card.tag;
  $("card-tag-back").textContent = card.tag;
  $("card-front-text").textContent = card.front;
  $("card-back-text").textContent = card.back;
  $("card-counter").textContent = `Card ${state.cardIndex + 1} of ${total}`;
  const pct = Math.round((state.mastered.size / total) * 100);
  $("mastery-label").textContent = `${state.mastered.size} mastered (${pct}%)`;
  $("mastery-fill").style.width = `${pct}%`;
  $("master-card-btn").textContent = state.mastered.has(state.cardIndex) ? "Mastered (Undo)" : "Mark Mastered";
  $("master-card-btn").disabled = false;
  $("prev-card-btn").disabled = state.cardIndex === 0;
  $("next-card-btn").disabled = state.cardIndex === total - 1;
  renderResultsSummary();
}

function flipCard() {
  if (!state.pack?.flashcards?.length) return;
  state.flipped = !state.flipped;
  $("flip-card").classList.toggle("flipped", state.flipped);
}

/* --- MCQ Quiz --- */
function buildQuizCardElement(q, idx) {
  const picked = state.answers[idx];
  const isCorrect = picked === q.answer;
  const card = document.createElement("div");
  card.className = "quiz-card";
  const optionsHtml = q.options.map((opt) => {
    let cls = "option-btn";
    if (state.quizSubmitted) {
      if (opt === q.answer) cls += " correct";
      else if (opt === picked && opt !== q.answer) cls += " wrong";
    } else if (opt === picked) cls += " selected";
    return `<button class="${cls}" data-q="${idx}" data-opt="${escapeHtml(opt)}" ${state.quizSubmitted ? "disabled" : ""}>${escapeHtml(opt)}</button>`;
  }).join("");
  let explanationHtml = "";
  if (state.quizSubmitted) {
    if (isCorrect) explanationHtml = `<div class="quiz-explanation ok">Correct — ${escapeHtml(q.explanation)}</div>`;
    else if (picked === undefined) explanationHtml = `<div class="quiz-explanation skip">Skipped. Answer: <strong>${escapeHtml(q.answer)}</strong> — ${escapeHtml(q.explanation)}</div>`;
    else explanationHtml = `<div class="quiz-explanation bad">Incorrect. Answer: <strong>${escapeHtml(q.answer)}</strong> — ${escapeHtml(q.explanation)}</div>`;
  }
  card.innerHTML = `<div class="quiz-q" style="justify-content:space-between;"><div style="display:flex;gap:12px;align-items:flex-start;"><span class="q-index">${idx + 1}</span><div class="q-prompt">${escapeHtml(q.question)}</div></div><button class="voice-btn" type="button" data-speak-q="${idx}">Listen</button></div><div class="options-grid">${optionsHtml}</div>${explanationHtml}`;
  card.querySelectorAll(".option-btn").forEach((btn) => btn.addEventListener("click", () => { state.answers[Number(btn.dataset.q)] = btn.dataset.opt; renderQuiz(); }));
  card.querySelector("[data-speak-q]").addEventListener("click", () => speakText(q.question));
  return card;
}

function renderQuiz() {
  const quiz = state.pack?.quiz || [];
  const list = $("quiz-list");
  const focusWrap = $("quiz-focus-wrap");
  const footerBar = $("quiz-footer-bar");
  $("view-all-btn").classList.toggle("active", state.quizViewMode === "all");
  $("view-focus-btn").classList.toggle("active", state.quizViewMode === "focus");
  $("quiz-score-card").classList.toggle("hidden", !state.quizSubmitted);
  $("submit-quiz-btn").classList.toggle("hidden", state.quizSubmitted || !quiz.length);
  $("submit-quiz-top-btn").classList.toggle("hidden", state.quizSubmitted || !quiz.length);
  const answeredCount = Object.keys(state.answers).length;
  $("quiz-answered-label").textContent = `${answeredCount} of ${quiz.length} answered`;
  $("quiz-progress-summary").textContent = `${answeredCount} / ${quiz.length} answered`;
  if (!quiz.length) { list.classList.remove("hidden"); focusWrap.classList.add("hidden"); list.innerHTML = `<div class="panel muted">No MCQ questions available.</div>`; return; }

  let correctCount = 0;
  let wrongCount = 0;
  quiz.forEach((q, idx) => {
    if (state.answers[idx] === q.answer) correctCount++;
    else wrongCount++;
  });

  if (state.quizSubmitted) {
    const pct = Math.round((correctCount / quiz.length) * 100);
    state.mcqScoreSummary = { correct: correctCount, total: quiz.length, pct };
    $("score-value").textContent = `${correctCount} / ${quiz.length}`;
    $("score-percent").textContent = `${pct}%`;
    $("retry-wrong-btn").classList.toggle("hidden", wrongCount === 0);
    document.querySelectorAll(".filter-chip").forEach((chip) => chip.classList.toggle("active", chip.dataset.filter === state.quizFilter));
    renderResultsSummary();
  }

  if (state.quizViewMode === "all") {
    list.classList.remove("hidden"); focusWrap.classList.add("hidden"); footerBar.classList.remove("hidden");
    list.innerHTML = "";
    quiz.forEach((q, idx) => {
      if (state.quizSubmitted && state.quizFilter === "wrong" && state.answers[idx] === q.answer) return;
      list.appendChild(buildQuizCardElement(q, idx));
    });
  } else {
    list.classList.add("hidden"); focusWrap.classList.remove("hidden"); footerBar.classList.add("hidden");
    const total = quiz.length;
    state.focusIndex = Math.max(0, Math.min(state.focusIndex, total - 1));
    const idx = state.focusIndex;
    $("focus-counter").textContent = `Question ${idx + 1} of ${total}`;
    $("focus-status-label").textContent = state.markedReview.has(idx) ? "Marked for review" : state.answers[idx] !== undefined ? "Answered" : "Not answered yet";
    $("focus-progress-fill").style.width = `${Math.round(((idx + 1) / total) * 100)}%`;
    const pal = $("focus-palette"); pal.innerHTML = "";
    quiz.forEach((q, i) => {
      const dot = document.createElement("button"); dot.type = "button";
      const cls = ["pal-dot"];
      if (i === idx) cls.push("current");
      if (state.quizSubmitted) cls.push(state.answers[i] === q.answer ? "ok" : "bad");
      else if (state.markedReview.has(i)) cls.push("review");
      else if (state.answers[i] !== undefined) cls.push("answered");
      dot.className = cls.join(" "); dot.textContent = String(i + 1);
      dot.addEventListener("click", () => { state.focusIndex = i; renderQuiz(); });
      pal.appendChild(dot);
    });
    const host = $("focus-card-host"); host.innerHTML = ""; host.appendChild(buildQuizCardElement(quiz[idx], idx));
    $("focus-prev-btn").disabled = idx === 0;
    $("focus-review-btn").textContent = state.markedReview.has(idx) ? "Unmark Review" : "Mark for Review";
    $("focus-next-btn").textContent = idx === total - 1 && !state.quizSubmitted ? "Finish & Check Score" : "Next →";
    $("focus-next-btn").disabled = idx === total - 1 && state.quizSubmitted;
    $("focus-skip-btn").classList.toggle("hidden", state.quizSubmitted || idx === total - 1);
    $("focus-review-btn").classList.toggle("hidden", state.quizSubmitted);
  }
}

/* --- True / False --- */
function renderTf() {
  const items = state.pack?.tf || [];
  const list = $("tf-list");
  list.innerHTML = "";
  $("tf-score-card").classList.toggle("hidden", !state.tfSubmitted);
  $("submit-tf-btn").classList.toggle("hidden", state.tfSubmitted || !items.length);
  $("submit-tf-top-btn").classList.toggle("hidden", state.tfSubmitted || !items.length);
  $("tf-answered-label").textContent = `${Object.keys(state.tfAnswers).length} of ${items.length} answered`;

  if (!items.length) {
    list.innerHTML = `<div class="panel muted">No True/False statements available (requires definitions in your notes).</div>`;
    return;
  }

  let correctCount = 0;
  items.forEach((item, idx) => {
    const picked = state.tfAnswers[idx];
    const isCorrect = picked === item.answer;
    if (isCorrect) correctCount++;

    const card = document.createElement("div");
    card.className = "quiz-card";
    const mkCls = (val) => {
      let c = "option-btn tf-btn";
      if (state.tfSubmitted) {
        if (val === item.answer) c += " correct";
        else if (picked === val && val !== item.answer) c += " wrong";
      } else if (picked === val) c += " selected";
      return c;
    };
    let exp = "";
    if (state.tfSubmitted) {
      if (isCorrect) exp = `<div class="quiz-explanation ok">${escapeHtml(item.explanation)}</div>`;
      else if (picked === undefined) exp = `<div class="quiz-explanation skip">Skipped. ${escapeHtml(item.explanation)}</div>`;
      else exp = `<div class="quiz-explanation bad">${escapeHtml(item.explanation)}</div>`;
    }
    card.innerHTML = `
      <div class="quiz-q" style="justify-content:space-between;">
        <div style="display:flex;gap:12px;align-items:flex-start;">
          <span class="q-index">${idx + 1}</span>
          <div class="q-prompt">${escapeHtml(item.statement)}</div>
        </div>
        <button class="voice-btn" type="button" data-speak-tf="${idx}">Listen</button>
      </div>
      <div class="tf-buttons">
        <button class="${mkCls(true)}" data-tf="${idx}" data-val="true" ${state.tfSubmitted ? "disabled" : ""}>True</button>
        <button class="${mkCls(false)}" data-tf="${idx}" data-val="false" ${state.tfSubmitted ? "disabled" : ""}>False</button>
      </div>
      ${exp}
    `;
    card.querySelectorAll("[data-tf]").forEach((btn) => btn.addEventListener("click", () => {
      state.tfAnswers[Number(btn.dataset.tf)] = btn.dataset.val === "true";
      renderTf();
    }));
    card.querySelector("[data-speak-tf]").addEventListener("click", () => speakText(item.statement));
    list.appendChild(card);
  });

  if (state.tfSubmitted) {
    const pct = Math.round((correctCount / items.length) * 100);
    state.tfScoreSummary = { correct: correctCount, total: items.length, pct };
    $("tf-score-value").textContent = `${correctCount} / ${items.length}`;
    $("tf-score-percent").textContent = `${pct}%`;
    renderResultsSummary();
  }
}

function submitTf() {
  const items = state.pack?.tf || [];
  if (!items.length) return;
  stopTimer();
  state.tfSubmitted = true;
  let correctCount = 0;
  items.forEach((it, i) => { if (state.tfAnswers[i] === it.answer) correctCount++; });
  const pct = Math.round((correctCount / items.length) * 100);
  saveHistoryEntry({ source: state.pack?.source || "Notes", mode: "True/False", score: correctCount, total: items.length, percent: pct, timer: state.timerMinutes ? `${state.timerMinutes} min` : "No Timer" });
  renderTf();
  window.scrollTo({ top: 0, behavior: "smooth" });
  showToast(`True/False Score: ${correctCount} / ${items.length} (${pct}%)`);
}

/* --- Written / Typed + Voice --- */
function updateWrittenCount() {
  const items = state.pack?.written || [];
  $("written-answered-label").textContent = `${items.filter((_, i) => (state.writtenAnswers[i] || "").trim().length > 0).length} of ${items.length} typed`;
}

function renderWritten() {
  const items = state.pack?.written || [];
  const list = $("written-list");
  list.innerHTML = "";
  const report = state.writtenReport;
  $("written-score-card").classList.toggle("hidden", !report);
  $("check-written-btn").classList.toggle("hidden", Boolean(report) || !items.length);
  $("check-written-top-btn").classList.toggle("hidden", Boolean(report) || !items.length);
  if (!items.length) { list.innerHTML = `<div class="panel muted">No written questions available.</div>`; updateWrittenCount(); return; }

  items.forEach((item, idx) => {
    const card = document.createElement("div");
    card.className = "quiz-card";
    const res = report?.results?.[idx];
    const currentVal = state.writtenAnswers[idx] || "";
    let badgeHtml = "";
    let feedbackHtml = "";
    if (res) {
      const clsMap = { correct: "ok", partial: "partial", incorrect: "bad", skipped: "partial" };
      const labelMap = { correct: `Correct (${res.score}/1)`, partial: `Partial (${res.score}/1)`, incorrect: `Needs Review (0/1)`, skipped: `Skipped (0/1)` };
      badgeHtml = `<span class="status-pill ${clsMap[res.status]}">${labelMap[res.status]}</span>`;
      const hitChips = (res.matched_terms || []).map((t) => `<span class="term-chip hit">✓ ${escapeHtml(t)}</span>`).join("");
      const missChips = (res.missing_terms || []).map((t) => `<span class="term-chip miss">${escapeHtml(t)}</span>`).join("");
      feedbackHtml = `<div class="quiz-explanation ${clsMap[res.status] === "partial" ? "skip" : clsMap[res.status]}"><div><strong>${escapeHtml(res.feedback)}</strong></div><div class="model-answer-box"><strong>Model answer:</strong> ${escapeHtml(item.answer)}</div>${(hitChips || missChips) ? `<div class="term-chips">${hitChips}${missChips}</div>` : ""}</div>`;
    }
    card.innerHTML = `
      <div class="quiz-q" style="justify-content:space-between;flex-wrap:wrap;">
        <div style="display:flex;gap:12px;align-items:flex-start;">
          <span class="q-index">${idx + 1}</span>
          <div><div class="q-prompt">${escapeHtml(item.question)}</div><span class="muted">${escapeHtml(item.tag)}</span></div>
        </div>
        <div class="mini-action-row">
          <button class="voice-btn" type="button" data-speak-w="${idx}">Listen</button>
          ${report ? badgeHtml : `<button class="voice-btn" type="button" data-mic-w="${idx}">Speak</button>`}
        </div>
      </div>
      <textarea class="written-textarea" data-widx="${idx}" placeholder="Type or tap Speak to answer..." ${report ? "disabled" : ""}>${escapeHtml(currentVal)}</textarea>
      ${feedbackHtml}
    `;
    card.querySelector("[data-speak-w]").addEventListener("click", () => speakText(item.question));
    const micBtn = card.querySelector("[data-mic-w]");
    if (micBtn) micBtn.addEventListener("click", () => startVoiceDictation(idx, micBtn));
    list.appendChild(card);
  });

  if (report) {
    $("written-score-value").textContent = `${report.total_score} / ${report.max_score}`;
    $("written-score-percent").textContent = `${report.percent}%`;
    $("written-count-correct").textContent = `${report.counts.correct} Correct`;
    $("written-count-partial").textContent = `${report.counts.partial} Partial`;
    $("written-count-wrong").textContent = `${report.counts.incorrect + report.counts.skipped} Review`;
    renderResultsSummary();
  }
  list.querySelectorAll(".written-textarea").forEach((ta) => ta.addEventListener("input", () => { state.writtenAnswers[Number(ta.dataset.widx)] = ta.value; updateWrittenCount(); }));
  updateWrittenCount();
}

async function checkWrittenAnswers() {
  const items = state.pack?.written || [];
  if (!items.length) return;
  stopTimer();
  const res = await fetch("/api/grade-written", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ items: items.map((item, idx) => ({ user_answer: state.writtenAnswers[idx] || "", model_answer: item.answer, key_terms: item.key_terms })) }),
  });
  const data = await res.json();
  if (!res.ok) return showToast(data.error || "Could not grade answers.", true);
  state.writtenReport = data;
  saveHistoryEntry({ source: state.pack?.source || "Notes", mode: "Type Answers", score: data.total_score, total: data.max_score, percent: data.percent, timer: state.timerMinutes ? `${state.timerMinutes} min` : "No Timer" });
  renderWritten();
  window.scrollTo({ top: 0, behavior: "smooth" });
  showToast(`Score: ${data.total_score} / ${data.max_score} (${data.percent}%)`);
}

function renderAnalytics() {
  const kws = state.pack?.keywords || [];
  $("kw-count-label").textContent = `${kws.length} terms`;
  const max = kws.length ? Math.max(...kws.map((k) => k.count)) : 1;
  $("keyword-bars").innerHTML = kws.length
    ? kws.map((k) => `<div class="kw-row"><span class="kw-name">${escapeHtml(k.term)}</span><div class="kw-track"><div class="kw-fill" style="width:${Math.round((k.count / max) * 100)}%"></div></div><span class="kw-count">${k.count}</span></div>`).join("")
    : `<p class="muted">No keywords found.</p>`;
  $("source-preview").textContent = state.pack?.preview || "";
  renderHistory();
}

function downloadFile(content, filename, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a"); a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

async function regenerateAll(silent = false) {
  const res = await fetch("/api/regenerate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: state.pack?.full_text || state.pack?.preview || "", source: state.pack?.source || "Study Notes", max_questions: state.desiredCount, max_written: Math.min(60, state.desiredCount), max_cards: state.desiredCount }),
  });
  const data = await res.json();
  if (res.ok) { applyPack(data); if (!silent) showToast(`Updated: ${data.quiz.length} MCQs ready`); }
}

function setDesiredCount(val) {
  const n = Math.max(1, Math.min(100, Number(val) || 20));
  state.desiredCount = n;
  $("custom-count-input").value = n;
  document.querySelectorAll(".count-pill").forEach((pill) => pill.classList.toggle("active", Number(pill.dataset.count) === n));
  if (state.pack) regenerateAll(true);
}

function setTimerMinutes(val) {
  const m = Math.max(0, Math.min(180, Number(val) || 0));
  state.timerMinutes = m;
  $("custom-timer-input").value = m;
  document.querySelectorAll(".timer-pill").forEach((pill) => pill.classList.toggle("active", Number(pill.dataset.minutes) === m));
}

function stopCameraStream() {
  if (state.cameraStream) { state.cameraStream.getTracks().forEach((t) => t.stop()); state.cameraStream = null; }
}

async function openCameraModal() {
  if (!navigator.mediaDevices?.getUserMedia) { $("mobile-camera-input").click(); return; }
  state.capturedBlob = null;
  $("camera-video").classList.remove("hidden"); $("camera-shot").classList.add("hidden");
  $("camera-capture-btn").classList.remove("hidden"); $("camera-retake-btn").classList.add("hidden"); $("camera-use-btn").classList.add("hidden");
  $("camera-modal").classList.remove("hidden");
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    state.cameraStream = stream;
    $("camera-video").srcObject = stream;
  } catch {
    $("camera-modal").classList.add("hidden");
    showToast("Camera unavailable — opening photo picker.");
    $("mobile-camera-input").click();
  }
}

function closeCameraModal() { stopCameraStream(); $("camera-modal").classList.add("hidden"); }

function captureSnapshot() {
  const video = $("camera-video");
  const canvas = $("camera-canvas");
  if (!video.videoWidth) return;
  canvas.width = video.videoWidth; canvas.height = video.videoHeight;
  canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
  canvas.toBlob((blob) => {
    if (!blob) return;
    state.capturedBlob = blob;
    $("camera-shot").src = URL.createObjectURL(blob);
    $("camera-video").classList.add("hidden"); $("camera-shot").classList.remove("hidden");
    $("camera-capture-btn").classList.add("hidden"); $("camera-retake-btn").classList.remove("hidden"); $("camera-use-btn").classList.remove("hidden");
  }, "image/png", 0.95);
}

function setTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem("sg-theme-v2", theme);
  $("theme-icon-moon").classList.toggle("hidden", theme === "dark");
  $("theme-icon-sun").classList.toggle("hidden", theme === "light");
}

function submitQuiz() {
  const quiz = state.pack?.quiz || [];
  if (!quiz.length) return;
  stopTimer();
  state.quizSubmitted = true;
  let correctCount = 0;
  quiz.forEach((q, i) => { if (state.answers[i] === q.answer) correctCount++; });
  const pct = Math.round((correctCount / quiz.length) * 100);
  saveHistoryEntry({ source: state.pack?.source || "Notes", mode: "MCQ Quiz", score: correctCount, total: quiz.length, percent: pct, timer: state.timerMinutes ? `${state.timerMinutes} min` : "No Timer" });
  renderQuiz();
  window.scrollTo({ top: 0, behavior: "smooth" });
  showToast(`MCQ Score: ${correctCount} / ${quiz.length} (${pct}%)`);
}

function retryWrongMcqs() {
  const quiz = state.pack?.quiz || [];
  const wrongOnly = quiz.filter((q, i) => state.answers[i] !== q.answer);
  if (!wrongOnly.length) return showToast("You got every question right!");
  state.pack = { ...state.pack, quiz: wrongOnly };
  state.answers = {};
  state.quizSubmitted = false;
  state.quizFilter = "all";
  state.focusIndex = 0;
  state.markedReview = new Set();
  state.mcqScoreSummary = null;
  $("nav-quiz-count").textContent = wrongOnly.length;
  $("mode-quiz-count").textContent = `${wrongOnly.length} questions →`;
  renderQuiz();
  startTimerForMode("quiz");
  showToast(`Retrying ${wrongOnly.length} missed question(s)`);
}

/* --- Wire Events --- */
$("brand-home").addEventListener("click", (e) => { e.preventDefault(); switchView("upload"); });
$("new-upload-nav-btn").addEventListener("click", () => switchView("upload"));
$("change-file-btn").addEventListener("click", () => switchView("upload"));
document.querySelectorAll("[data-nav]").forEach((el) => el.addEventListener("click", (e) => { e.preventDefault(); switchView(el.dataset.nav); }));
$("theme-toggle").addEventListener("click", () => setTheme(document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark"));

document.querySelectorAll("[data-lang]").forEach((btn) => btn.addEventListener("click", () => {
  state.ocrLang = btn.dataset.lang;
  document.querySelectorAll("[data-lang]").forEach((b) => b.classList.toggle("active", b === btn));
}));

const fileInput = $("file-input");
const mobileCamInput = $("mobile-camera-input");
const dropzone = $("dropzone");
fileInput.addEventListener("change", () => { const f = fileInput.files[0]; if (f) setPendingFile(f, f.name); });
mobileCamInput.addEventListener("change", () => { const f = mobileCamInput.files[0]; if (f) setPendingFile(f, f.name || "camera-photo.jpg"); });
["dragenter", "dragover"].forEach((evt) => dropzone.addEventListener(evt, (e) => { e.preventDefault(); dropzone.classList.add("dragover"); }));
["dragleave", "drop"].forEach((evt) => dropzone.addEventListener(evt, (e) => { e.preventDefault(); dropzone.classList.remove("dragover"); }));
dropzone.addEventListener("drop", (e) => { const f = e.dataTransfer.files[0]; if (f) setPendingFile(f, f.name); });

$("clear-upload-btn").addEventListener("click", clearPendingUpload);
$("toggle-paste-btn").addEventListener("click", () => { $("paste-wrap").classList.toggle("hidden"); if (!$("paste-wrap").classList.contains("hidden")) $("notes-input").focus(); });
$("notes-input").addEventListener("input", updateEnterState);
$("load-sample-btn").addEventListener("click", handleLoadSample);
$("enter-btn").addEventListener("click", handleEnter);

document.addEventListener("keydown", (e) => {
  if ($("view-upload").classList.contains("active")) {
    if (e.key === "Enter" && e.target.tagName !== "TEXTAREA" && !$("enter-btn").disabled) { e.preventDefault(); handleEnter(); }
    return;
  }
  if ($("view-flashcards").classList.contains("active")) {
    if (e.target.tagName === "TEXTAREA" || e.target.tagName === "INPUT") return;
    if (e.code === "Space") { e.preventDefault(); flipCard(); }
    else if (e.code === "ArrowRight") $("next-card-btn").click();
    else if (e.code === "ArrowLeft") $("prev-card-btn").click();
  }
});

$("open-camera-btn").addEventListener("click", openCameraModal);
$("close-camera-btn").addEventListener("click", closeCameraModal);
$("camera-capture-btn").addEventListener("click", captureSnapshot);
$("camera-retake-btn").addEventListener("click", () => {
  state.capturedBlob = null;
  $("camera-shot").classList.add("hidden"); $("camera-video").classList.remove("hidden");
  $("camera-capture-btn").classList.remove("hidden"); $("camera-retake-btn").classList.add("hidden"); $("camera-use-btn").classList.add("hidden");
});
$("camera-use-btn").addEventListener("click", () => { const blob = state.capturedBlob; closeCameraModal(); if (blob) setPendingFile(blob, "camera-photo.png"); });

$("speak-card-btn").addEventListener("click", () => {
  const c = state.pack?.flashcards?.[state.cardIndex];
  if (c) speakText(state.flipped ? c.back : c.front);
});
$("flip-card").addEventListener("click", flipCard);
$("flip-card-btn").addEventListener("click", flipCard);
$("prev-card-btn").addEventListener("click", () => { if (state.cardIndex > 0) { state.cardIndex--; state.flipped = false; renderFlashcard(); } });
$("next-card-btn").addEventListener("click", () => { if (state.pack && state.cardIndex < state.pack.flashcards.length - 1) { state.cardIndex++; state.flipped = false; renderFlashcard(); } });
$("master-card-btn").addEventListener("click", () => { if (state.mastered.has(state.cardIndex)) state.mastered.delete(state.cardIndex); else state.mastered.add(state.cardIndex); renderFlashcard(); });
$("shuffle-cards-btn").addEventListener("click", () => {
  const cards = state.pack?.flashcards;
  if (!cards?.length) return;
  for (let i = cards.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [cards[i], cards[j]] = [cards[j], cards[i]]; }
  state.cardIndex = 0; state.flipped = false; state.mastered = new Set();
  renderFlashcard(); showToast("Cards shuffled");
});
$("reset-progress-btn").addEventListener("click", () => { state.mastered = new Set(); state.cardIndex = 0; state.flipped = false; renderFlashcard(); });

$("quiz-timer-pause-btn").addEventListener("click", toggleTimerPause);
$("tf-timer-pause-btn").addEventListener("click", toggleTimerPause);
$("written-timer-pause-btn").addEventListener("click", toggleTimerPause);

$("view-all-btn").addEventListener("click", () => { state.quizViewMode = "all"; renderQuiz(); });
$("view-focus-btn").addEventListener("click", () => { state.quizViewMode = "focus"; renderQuiz(); });
$("focus-prev-btn").addEventListener("click", () => { if (state.focusIndex > 0) { state.focusIndex--; renderQuiz(); } });
$("focus-skip-btn").addEventListener("click", () => { const t = state.pack?.quiz?.length || 0; if (state.focusIndex < t - 1) { state.focusIndex++; renderQuiz(); } });
$("focus-review-btn").addEventListener("click", () => { if (state.markedReview.has(state.focusIndex)) state.markedReview.delete(state.focusIndex); else state.markedReview.add(state.focusIndex); renderQuiz(); });
$("focus-next-btn").addEventListener("click", () => { const t = state.pack?.quiz?.length || 0; if (state.focusIndex < t - 1) { state.focusIndex++; renderQuiz(); } else if (!state.quizSubmitted) submitQuiz(); });

$("submit-quiz-btn").addEventListener("click", submitQuiz);
$("submit-quiz-top-btn").addEventListener("click", submitQuiz);
$("retry-wrong-btn").addEventListener("click", retryWrongMcqs);
$("retake-quiz-btn").addEventListener("click", () => { state.answers = {}; state.quizSubmitted = false; state.quizFilter = "all"; state.focusIndex = 0; state.markedReview = new Set(); state.mcqScoreSummary = null; renderQuiz(); renderResultsSummary(); startTimerForMode("quiz"); });
$("new-quiz-btn").addEventListener("click", () => regenerateAll(false));
document.querySelectorAll(".filter-chip").forEach((chip) => chip.addEventListener("click", () => { state.quizFilter = chip.dataset.filter; renderQuiz(); }));

$("submit-tf-btn").addEventListener("click", submitTf);
$("submit-tf-top-btn").addEventListener("click", submitTf);
$("retake-tf-btn").addEventListener("click", () => { state.tfAnswers = {}; state.tfSubmitted = false; state.tfScoreSummary = null; renderTf(); renderResultsSummary(); startTimerForMode("tf"); });
$("new-tf-btn").addEventListener("click", () => regenerateAll(false));

$("check-written-btn").addEventListener("click", checkWrittenAnswers);
$("check-written-top-btn").addEventListener("click", checkWrittenAnswers);
$("retake-written-btn").addEventListener("click", () => { state.writtenAnswers = {}; state.writtenReport = null; renderWritten(); renderResultsSummary(); startTimerForMode("written"); });
$("new-written-btn").addEventListener("click", () => regenerateAll(false));

document.querySelectorAll(".count-pill").forEach((pill) => pill.addEventListener("click", () => setDesiredCount(pill.dataset.count)));
$("custom-count-input").addEventListener("change", (e) => setDesiredCount(e.target.value));
document.querySelectorAll(".timer-pill").forEach((pill) => pill.addEventListener("click", () => setTimerMinutes(pill.dataset.minutes)));
$("custom-timer-input").addEventListener("change", (e) => setTimerMinutes(e.target.value));

$("clear-history-btn").addEventListener("click", () => { localStorage.removeItem(HISTORY_KEY); renderHistory(); showToast("History cleared"); });
$("share-link-btn").addEventListener("click", copyShareLink);
$("share-link-top-btn").addEventListener("click", copyShareLink);
$("print-paper-top-btn").addEventListener("click", () => openPrintWindow(false));
$("print-paper-btn").addEventListener("click", () => openPrintWindow(false));
$("print-key-btn").addEventListener("click", () => openPrintWindow(true));

$("download-csv-btn").addEventListener("click", () => {
  const cards = state.pack?.flashcards || [];
  if (!cards.length) return showToast("No flashcards to export.", true);
  const esc = (v) => `"${String(v).replace(/"/g, '""')}"`;
  downloadFile(["Tag,Front,Back", ...cards.map((c) => [c.tag, c.front, c.back].map(esc).join(","))].join("\n"), "flashcards.csv", "text/csv;charset=utf-8;");
  showToast("Downloaded flashcards.csv");
});
$("download-json-btn").addEventListener("click", () => {
  if (!state.pack) return;
  downloadFile(JSON.stringify(state.pack, null, 2), "study-pack.json", "application/json");
  showToast("Downloaded study-pack.json");
});

/* --- PWA Install & Service Worker --- */
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/static/sw.js").catch(() => {});
}
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  state.deferredInstallPrompt = e;
  $("install-app-btn").classList.remove("hidden");
});
$("install-app-btn").addEventListener("click", async () => {
  if (!state.deferredInstallPrompt) return;
  state.deferredInstallPrompt.prompt();
  await state.deferredInstallPrompt.userChoice;
  state.deferredInstallPrompt = null;
  $("install-app-btn").classList.add("hidden");
});

/* --- Boot --- */
setTheme(localStorage.getItem("sg-theme-v2") || "dark");
renderStreakBadges();
renderHistory();
if (!tryLoadSharedFromHash()) switchView("upload");
