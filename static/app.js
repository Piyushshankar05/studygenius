/* Clean 3-step client flow: Upload -> Choose Mode -> Practice */

const state = {
  pack: null,
  desiredCount: 20,
  pendingFile: null,
  pendingFilename: "",
  pendingSource: null, // "file" | "text" | "sample"
  cardIndex: 0,
  flipped: false,
  mastered: new Set(),
  answers: {},
  quizSubmitted: false,
  quizFilter: "all",
  writtenAnswers: {},
  writtenReport: null,
  mcqScoreSummary: null,
  cameraStream: null,
  capturedBlob: null,
  previewUrl: null,
};

const $ = (id) => document.getElementById(id);

function showToast(message, isError = false) {
  const el = $("toast");
  el.textContent = message;
  el.classList.toggle("error", isError);
  el.classList.remove("hidden");
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => el.classList.add("hidden"), 3000);
}

function setStatus(message, kind = "") {
  const el = $("upload-status");
  if (!message) {
    el.classList.add("hidden");
    return;
  }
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

function switchView(name) {
  const needsPack = ["choose", "quiz", "written", "flashcards", "analytics"].includes(name);
  if (needsPack && !state.pack) {
    showToast("Upload a PDF, photo, or try Sample notes first.", true);
    name = "upload";
  }

  document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
  const target = $(`view-${name}`);
  if (target) target.classList.add("active");

  document.querySelectorAll(".nav-link").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.nav === name);
  });
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function updateEnterState() {
  const hasPaste = $("notes-input").value.trim().length > 0;
  const ready = Boolean(state.pendingFile) || hasPaste;
  $("enter-btn").disabled = !ready;
}

function setPendingFile(fileOrBlob, filename) {
  state.pendingFile = fileOrBlob;
  state.pendingFilename = filename;
  state.pendingSource = "file";

  if (state.previewUrl) URL.revokeObjectURL(state.previewUrl);
  state.previewUrl = null;

  const isImage =
    /\.(png|jpe?g|webp|bmp)$/i.test(filename) ||
    (fileOrBlob.type || "").startsWith("image/");

  const imgEl = $("image-preview");
  if (isImage) {
    state.previewUrl = URL.createObjectURL(fileOrBlob);
    imgEl.src = state.previewUrl;
    imgEl.classList.remove("hidden");
  } else {
    imgEl.classList.add("hidden");
  }

  $("ready-filename").textContent = filename;
  $("ready-preview").classList.remove("hidden");
  $("dropzone-title").textContent = "Click or drop to replace file";
  setStatus("");
  updateEnterState();
}

function clearPendingUpload() {
  state.pendingFile = null;
  state.pendingFilename = "";
  state.pendingSource = null;
  if (state.previewUrl) {
    URL.revokeObjectURL(state.previewUrl);
    state.previewUrl = null;
  }
  $("ready-preview").classList.add("hidden");
  $("image-preview").classList.add("hidden");
  $("file-input").value = "";
  $("mobile-camera-input").value = "";
  $("dropzone-title").textContent = "Drop PDF or image here, or click to browse";
  setStatus("");
  updateEnterState();
}

function applyPack(pack) {
  state.pack = pack;
  state.cardIndex = 0;
  state.flipped = false;
  state.mastered = new Set();
  state.answers = {};
  state.quizSubmitted = false;
  state.quizFilter = "all";
  state.writtenAnswers = {};
  state.writtenReport = null;
  state.mcqScoreSummary = null;

  const qCount = pack.quiz.length;
  const wCount = (pack.written || []).length;
  const cCount = pack.flashcards.length;

  $("choose-source-label").textContent = pack.source;
  $("choose-words-label").textContent = `• ${pack.stats.words} words`;

  $("mode-quiz-count").textContent = `${qCount} questions →`;
  $("mode-written-count").textContent = `${wCount} questions →`;
  $("mode-cards-count").textContent = `${cCount} cards →`;

  $("nav-quiz-count").textContent = qCount;
  $("nav-written-count").textContent = wCount;
  $("nav-card-count").textContent = cCount;

  const hintEl = $("count-limit-hint");
  if (state.desiredCount < 100 && qCount < state.desiredCount) {
    hintEl.textContent = `You selected ${state.desiredCount} — this document supports up to ${qCount} MCQs right now.`;
    hintEl.classList.remove("hidden");
  } else {
    hintEl.classList.add("hidden");
  }

  renderFlashcard();
  renderQuiz();
  renderWritten();
  renderAnalytics();
  renderResultsSummary();
}

/* Lazy-load free browser OCR (Tesseract.js) when running on cloud/Linux hosts */
async function runClientOcr(fileOrBlob) {
  if (!window.Tesseract) {
    await new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js";
      s.onload = resolve;
      s.onerror = () => reject(new Error("Could not load browser OCR library."));
      document.head.appendChild(s);
    });
  }
  const result = await window.Tesseract.recognize(fileOrBlob, "eng");
  return (result?.data?.text || "").trim();
}

/* --- Handle Enter (Upload -> Choose Mode) --- */
async function handleEnter() {
  const btn = $("enter-btn");
  const pasteText = $("notes-input").value.trim();

  if (state.pendingFile) {
    const isImage =
      /\.(png|jpe?g|webp|bmp)$/i.test(state.pendingFilename) ||
      (state.pendingFile.type || "").startsWith("image/");

    btn.disabled = true;
    btn.textContent = isImage ? "Reading photo..." : "Reading file...";
    setStatus(isImage ? "Extracting text from photo..." : "Extracting text from document...");

    const form = new FormData();
    form.append("file", state.pendingFile, state.pendingFilename);
    form.append("max_questions", String(state.desiredCount));
    form.append("max_written", String(Math.min(60, state.desiredCount)));
    form.append("max_cards", String(state.desiredCount));

    try {
      const res = await fetch("/api/upload", { method: "POST", body: form });
      let data = await res.json();
      if (!res.ok) {
        setStatus(data.error || "Could not read file.", "bad");
        showToast(data.error || "Upload failed", true);
        return;
      }

      // Free browser-side OCR fallback on Vercel Linux
      if (data.needs_client_ocr) {
        setStatus("Running free in-browser OCR on your photo (first run takes a few seconds)...");
        const ocrText = await runClientOcr(state.pendingFile);
        if (!ocrText) {
          setStatus("No readable text found. Try a clearer, well-lit photo.", "bad");
          return;
        }
        const genRes = await fetch("/api/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text: ocrText,
            source: state.pendingFilename,
            max_questions: state.desiredCount,
            max_written: Math.min(60, state.desiredCount),
            max_cards: state.desiredCount,
          }),
        });
        data = await genRes.json();
        if (!genRes.ok) {
          setStatus(data.error || "Could not build study pack.", "bad");
          return;
        }
      }

      applyPack(data);
      setStatus("");
      switchView("choose");
    } catch (err) {
      setStatus(err?.message || "Could not connect to server.", "bad");
    } finally {
      btn.disabled = false;
      btn.textContent = "Enter →";
      updateEnterState();
    }
    return;
  }

  if (pasteText) {
    btn.disabled = true;
    btn.textContent = "Preparing...";
    try {
      const res = await fetch("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: pasteText,
          source: "Pasted Notes",
          max_questions: state.desiredCount,
          max_written: Math.min(60, state.desiredCount),
          max_cards: state.desiredCount,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatus(data.error || "Could not process notes.", "bad");
        return;
      }
      applyPack(data);
      setStatus("");
      switchView("choose");
    } finally {
      btn.disabled = false;
      btn.textContent = "Enter →";
      updateEnterState();
    }
  }
}

async function handleLoadSample() {
  const res = await fetch(
    `/api/sample?max_questions=${state.desiredCount}&max_written=${Math.min(60, state.desiredCount)}&max_cards=${state.desiredCount}`
  );
  const data = await res.json();
  applyPack(data);
  switchView("choose");
}

/* --- Results Summary --- */
function renderResultsSummary() {
  const mcq = state.mcqScoreSummary;
  $("summary-mcq-score").textContent = mcq
    ? `${mcq.correct} / ${mcq.total} (${mcq.pct}%)`
    : "Not attempted";

  const wr = state.writtenReport;
  $("summary-written-score").textContent = wr
    ? `${wr.total_score} / ${wr.max_score} (${wr.percent}%)`
    : "Not attempted";

  const totalCards = state.pack?.flashcards?.length || 0;
  $("summary-cards-score").textContent = `${state.mastered.size} / ${totalCards}`;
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
    $("prev-card-btn").disabled = true;
    $("next-card-btn").disabled = true;
    $("master-card-btn").disabled = true;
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

  const masteredCount = state.mastered.size;
  const pct = Math.round((masteredCount / total) * 100);
  $("mastery-label").textContent = `${masteredCount} mastered (${pct}%)`;
  $("mastery-fill").style.width = `${pct}%`;

  const isMastered = state.mastered.has(state.cardIndex);
  $("master-card-btn").textContent = isMastered ? "Mastered (Undo)" : "Mark Mastered";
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
function renderQuiz() {
  const quiz = state.pack?.quiz || [];
  const list = $("quiz-list");
  list.innerHTML = "";

  $("quiz-score-card").classList.toggle("hidden", !state.quizSubmitted);
  $("submit-quiz-btn").classList.toggle("hidden", state.quizSubmitted || !quiz.length);
  $("submit-quiz-top-btn").classList.toggle("hidden", state.quizSubmitted || !quiz.length);

  if (!quiz.length) {
    list.innerHTML = `<div class="panel muted">No MCQ questions could be generated from this file.</div>`;
    $("quiz-answered-label").textContent = "0 of 0 answered";
    return;
  }

  let correctCount = 0;
  quiz.forEach((q, idx) => {
    const picked = state.answers[idx];
    const isCorrect = picked === q.answer;
    if (isCorrect) correctCount++;

    if (state.quizSubmitted && state.quizFilter === "wrong" && isCorrect) return;

    const card = document.createElement("div");
    card.className = "quiz-card";

    const optionsHtml = q.options
      .map((opt) => {
        let cls = "option-btn";
        if (state.quizSubmitted) {
          if (opt === q.answer) cls += " correct";
          else if (opt === picked && opt !== q.answer) cls += " wrong";
        } else if (opt === picked) {
          cls += " selected";
        }
        return `<button class="${cls}" data-q="${idx}" data-opt="${escapeHtml(opt)}" ${state.quizSubmitted ? "disabled" : ""}>${escapeHtml(opt)}</button>`;
      })
      .join("");

    let explanationHtml = "";
    if (state.quizSubmitted) {
      if (isCorrect) {
        explanationHtml = `<div class="quiz-explanation ok">Correct — ${escapeHtml(q.explanation)}</div>`;
      } else if (picked === undefined) {
        explanationHtml = `<div class="quiz-explanation skip">Skipped. Answer: <strong>${escapeHtml(q.answer)}</strong> — ${escapeHtml(q.explanation)}</div>`;
      } else {
        explanationHtml = `<div class="quiz-explanation bad">Incorrect. Answer: <strong>${escapeHtml(q.answer)}</strong> — ${escapeHtml(q.explanation)}</div>`;
      }
    }

    card.innerHTML = `
      <div class="quiz-q">
        <span class="q-index">${idx + 1}</span>
        <div class="q-prompt">${escapeHtml(q.question)}</div>
      </div>
      <div class="options-grid">${optionsHtml}</div>
      ${explanationHtml}
    `;
    list.appendChild(card);
  });

  if (state.quizSubmitted) {
    const pct = Math.round((correctCount / quiz.length) * 100);
    state.mcqScoreSummary = { correct: correctCount, total: quiz.length, pct };
    $("score-value").textContent = `${correctCount} / ${quiz.length}`;
    $("score-percent").textContent = `${pct}%`;
    document.querySelectorAll(".filter-chip").forEach((chip) => {
      chip.classList.toggle("active", chip.dataset.filter === state.quizFilter);
    });
    renderResultsSummary();
  }

  list.querySelectorAll(".option-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.answers[Number(btn.dataset.q)] = btn.dataset.opt;
      renderQuiz();
    });
  });

  $("quiz-answered-label").textContent = `${Object.keys(state.answers).length} of ${quiz.length} answered`;
}

/* --- Written / Typed Answer Questions --- */
function updateWrittenCount() {
  const items = state.pack?.written || [];
  const typed = items.filter((_, i) => (state.writtenAnswers[i] || "").trim().length > 0).length;
  $("written-answered-label").textContent = `${typed} of ${items.length} typed`;
}

function renderWritten() {
  const items = state.pack?.written || [];
  const list = $("written-list");
  list.innerHTML = "";

  const report = state.writtenReport;
  $("written-score-card").classList.toggle("hidden", !report);
  $("check-written-btn").classList.toggle("hidden", Boolean(report) || !items.length);
  $("check-written-top-btn").classList.toggle("hidden", Boolean(report) || !items.length);

  if (!items.length) {
    list.innerHTML = `<div class="panel muted">No written questions could be generated from this file.</div>`;
    updateWrittenCount();
    return;
  }

  items.forEach((item, idx) => {
    const card = document.createElement("div");
    card.className = "quiz-card";
    const res = report?.results?.[idx];
    const currentVal = state.writtenAnswers[idx] || "";

    let badgeHtml = "";
    let feedbackHtml = "";
    if (res) {
      const clsMap = { correct: "ok", partial: "partial", incorrect: "bad", skipped: "partial" };
      const labelMap = {
        correct: `Correct (${res.score}/1)`,
        partial: `Partial (${res.score}/1)`,
        incorrect: `Needs Review (0/1)`,
        skipped: `Skipped (0/1)`,
      };
      badgeHtml = `<span class="status-pill ${clsMap[res.status]}">${labelMap[res.status]}</span>`;

      const hitChips = (res.matched_terms || [])
        .map((t) => `<span class="term-chip hit">✓ ${escapeHtml(t)}</span>`)
        .join("");
      const missChips = (res.missing_terms || [])
        .map((t) => `<span class="term-chip miss">${escapeHtml(t)}</span>`)
        .join("");

      feedbackHtml = `
        <div class="quiz-explanation ${clsMap[res.status] === "partial" ? "skip" : clsMap[res.status]}">
          <div><strong>${escapeHtml(res.feedback)}</strong></div>
          <div class="model-answer-box"><strong>Model answer:</strong> ${escapeHtml(item.answer)}</div>
          ${(hitChips || missChips) ? `<div class="term-chips">${hitChips}${missChips}</div>` : ""}
        </div>
      `;
    }

    card.innerHTML = `
      <div class="quiz-q" style="justify-content:space-between;">
        <div style="display:flex;gap:12px;align-items:flex-start;">
          <span class="q-index">${idx + 1}</span>
          <div>
            <div class="q-prompt">${escapeHtml(item.question)}</div>
            <span class="muted">${escapeHtml(item.tag)}</span>
          </div>
        </div>
        ${badgeHtml}
      </div>
      <textarea
        class="written-textarea"
        data-widx="${idx}"
        placeholder="Type your answer here..."
        ${report ? "disabled" : ""}
      >${escapeHtml(currentVal)}</textarea>
      ${feedbackHtml}
    `;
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

  list.querySelectorAll(".written-textarea").forEach((ta) => {
    ta.addEventListener("input", () => {
      state.writtenAnswers[Number(ta.dataset.widx)] = ta.value;
      updateWrittenCount();
    });
  });

  updateWrittenCount();
}

async function checkWrittenAnswers() {
  const items = state.pack?.written || [];
  if (!items.length) return;
  const res = await fetch("/api/grade-written", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      items: items.map((item, idx) => ({
        user_answer: state.writtenAnswers[idx] || "",
        model_answer: item.answer,
        key_terms: item.key_terms,
      })),
    }),
  });
  const data = await res.json();
  if (!res.ok) return showToast(data.error || "Could not grade answers.", true);
  state.writtenReport = data;
  renderWritten();
  window.scrollTo({ top: 0, behavior: "smooth" });
  showToast(`Score: ${data.total_score} / ${data.max_score} (${data.percent}%)`);
}

/* --- Analytics & Exports --- */
function renderAnalytics() {
  const kws = state.pack?.keywords || [];
  $("kw-count-label").textContent = `${kws.length} terms`;
  const max = kws.length ? Math.max(...kws.map((k) => k.count)) : 1;

  $("keyword-bars").innerHTML = kws.length
    ? kws
        .map(
          (k) => `
      <div class="kw-row">
        <span class="kw-name">${escapeHtml(k.term)}</span>
        <div class="kw-track"><div class="kw-fill" style="width:${Math.round((k.count / max) * 100)}%"></div></div>
        <span class="kw-count">${k.count}</span>
      </div>`
        )
        .join("")
    : `<p class="muted">No keywords found.</p>`;

  $("source-preview").textContent = state.pack?.preview || "";
}

function downloadFile(content, filename, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

async function regenerateAll(silent = false) {
  const res = await fetch("/api/regenerate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      text: state.pack?.full_text || state.pack?.preview || "",
      source: state.pack?.source || "Study Notes",
      max_questions: state.desiredCount,
      max_written: Math.min(60, state.desiredCount),
      max_cards: state.desiredCount,
    }),
  });
  const data = await res.json();
  if (res.ok) {
    applyPack(data);
    if (!silent) showToast(`Updated: ${data.quiz.length} MCQs ready`);
  }
}

function setDesiredCount(val) {
  const n = Math.max(1, Math.min(100, Number(val) || 20));
  state.desiredCount = n;
  $("custom-count-input").value = n;
  document.querySelectorAll(".count-pill").forEach((pill) => {
    pill.classList.toggle("active", Number(pill.dataset.count) === n);
  });
  if (state.pack) regenerateAll(true);
}

/* --- Live Camera Modal --- */
function stopCameraStream() {
  if (state.cameraStream) {
    state.cameraStream.getTracks().forEach((t) => t.stop());
    state.cameraStream = null;
  }
}

async function openCameraModal() {
  if (!navigator.mediaDevices?.getUserMedia) {
    $("mobile-camera-input").click();
    return;
  }
  state.capturedBlob = null;
  $("camera-video").classList.remove("hidden");
  $("camera-shot").classList.add("hidden");
  $("camera-capture-btn").classList.remove("hidden");
  $("camera-retake-btn").classList.add("hidden");
  $("camera-use-btn").classList.add("hidden");
  $("camera-modal").classList.remove("hidden");

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    });
    state.cameraStream = stream;
    $("camera-video").srcObject = stream;
  } catch {
    $("camera-modal").classList.add("hidden");
    showToast("Camera unavailable — opening photo picker.");
    $("mobile-camera-input").click();
  }
}

function closeCameraModal() {
  stopCameraStream();
  $("camera-modal").classList.add("hidden");
}

function captureSnapshot() {
  const video = $("camera-video");
  const canvas = $("camera-canvas");
  if (!video.videoWidth) return;
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);

  canvas.toBlob(
    (blob) => {
      if (!blob) return;
      state.capturedBlob = blob;
      $("camera-shot").src = URL.createObjectURL(blob);
      $("camera-video").classList.add("hidden");
      $("camera-shot").classList.remove("hidden");
      $("camera-capture-btn").classList.add("hidden");
      $("camera-retake-btn").classList.remove("hidden");
      $("camera-use-btn").classList.remove("hidden");
    },
    "image/png",
    0.95
  );
}

/* --- Theme --- */
function setTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem("sg-theme-v2", theme);
  $("theme-icon-moon").classList.toggle("hidden", theme === "dark");
  $("theme-icon-sun").classList.toggle("hidden", theme === "light");
}

/* --- Event Wiring --- */
$("brand-home").addEventListener("click", (e) => {
  e.preventDefault();
  switchView("upload");
});

$("new-upload-nav-btn").addEventListener("click", () => switchView("upload"));
$("change-file-btn").addEventListener("click", () => switchView("upload"));

document.querySelectorAll("[data-nav]").forEach((el) => {
  el.addEventListener("click", (e) => {
    e.preventDefault();
    switchView(el.dataset.nav);
  });
});

$("theme-toggle").addEventListener("click", () => {
  setTheme(document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark");
});

// Upload screen events
const fileInput = $("file-input");
const mobileCamInput = $("mobile-camera-input");
const dropzone = $("dropzone");

fileInput.addEventListener("change", () => {
  const file = fileInput.files[0];
  if (file) setPendingFile(file, file.name);
});
mobileCamInput.addEventListener("change", () => {
  const file = mobileCamInput.files[0];
  if (file) setPendingFile(file, file.name || "camera-photo.jpg");
});

["dragenter", "dragover"].forEach((evt) => {
  dropzone.addEventListener(evt, (e) => {
    e.preventDefault();
    dropzone.classList.add("dragover");
  });
});
["dragleave", "drop"].forEach((evt) => {
  dropzone.addEventListener(evt, (e) => {
    e.preventDefault();
    dropzone.classList.remove("dragover");
  });
});
dropzone.addEventListener("drop", (e) => {
  const file = e.dataTransfer.files[0];
  if (file) setPendingFile(file, file.name);
});

$("clear-upload-btn").addEventListener("click", clearPendingUpload);
$("toggle-paste-btn").addEventListener("click", () => {
  $("paste-wrap").classList.toggle("hidden");
  if (!$("paste-wrap").classList.contains("hidden")) $("notes-input").focus();
});
$("notes-input").addEventListener("input", updateEnterState);
$("load-sample-btn").addEventListener("click", handleLoadSample);
$("enter-btn").addEventListener("click", handleEnter);

// Pressing Enter on Upload screen triggers Enter button (when not typing multiline text)
document.addEventListener("keydown", (e) => {
  if ($("view-upload").classList.contains("active")) {
    if (e.key === "Enter" && e.target.tagName !== "TEXTAREA" && !$("enter-btn").disabled) {
      e.preventDefault();
      handleEnter();
    }
    return;
  }
  if ($("view-flashcards").classList.contains("active")) {
    if (e.target.tagName === "TEXTAREA" || e.target.tagName === "INPUT") return;
    if (e.code === "Space") {
      e.preventDefault();
      flipCard();
    } else if (e.code === "ArrowRight") $("next-card-btn").click();
    else if (e.code === "ArrowLeft") $("prev-card-btn").click();
  }
});

// Camera modal
$("open-camera-btn").addEventListener("click", openCameraModal);
$("close-camera-btn").addEventListener("click", closeCameraModal);
$("camera-capture-btn").addEventListener("click", captureSnapshot);
$("camera-retake-btn").addEventListener("click", () => {
  state.capturedBlob = null;
  $("camera-shot").classList.add("hidden");
  $("camera-video").classList.remove("hidden");
  $("camera-capture-btn").classList.remove("hidden");
  $("camera-retake-btn").classList.add("hidden");
  $("camera-use-btn").classList.add("hidden");
});
$("camera-use-btn").addEventListener("click", () => {
  const blob = state.capturedBlob;
  closeCameraModal();
  if (blob) setPendingFile(blob, "camera-photo.png");
});

// Flashcards
$("flip-card").addEventListener("click", flipCard);
$("flip-card-btn").addEventListener("click", flipCard);
$("prev-card-btn").addEventListener("click", () => {
  if (state.cardIndex > 0) {
    state.cardIndex--;
    state.flipped = false;
    renderFlashcard();
  }
});
$("next-card-btn").addEventListener("click", () => {
  if (state.pack && state.cardIndex < state.pack.flashcards.length - 1) {
    state.cardIndex++;
    state.flipped = false;
    renderFlashcard();
  }
});
$("master-card-btn").addEventListener("click", () => {
  if (state.mastered.has(state.cardIndex)) state.mastered.delete(state.cardIndex);
  else state.mastered.add(state.cardIndex);
  renderFlashcard();
});
$("shuffle-cards-btn").addEventListener("click", () => {
  const cards = state.pack?.flashcards;
  if (!cards?.length) return;
  for (let i = cards.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  state.cardIndex = 0;
  state.flipped = false;
  state.mastered = new Set();
  renderFlashcard();
  showToast("Cards shuffled");
});
$("reset-progress-btn").addEventListener("click", () => {
  state.mastered = new Set();
  state.cardIndex = 0;
  state.flipped = false;
  renderFlashcard();
});

// Quiz
function submitQuiz() {
  if (!state.pack?.quiz?.length) return;
  state.quizSubmitted = true;
  renderQuiz();
  window.scrollTo({ top: 0, behavior: "smooth" });
}
$("submit-quiz-btn").addEventListener("click", submitQuiz);
$("submit-quiz-top-btn").addEventListener("click", submitQuiz);
$("retake-quiz-btn").addEventListener("click", () => {
  state.answers = {};
  state.quizSubmitted = false;
  state.quizFilter = "all";
  state.mcqScoreSummary = null;
  renderQuiz();
  renderResultsSummary();
});
$("new-quiz-btn").addEventListener("click", () => regenerateAll(false));
document.querySelectorAll(".filter-chip").forEach((chip) => {
  chip.addEventListener("click", () => {
    state.quizFilter = chip.dataset.filter;
    renderQuiz();
  });
});

// Written
$("check-written-btn").addEventListener("click", checkWrittenAnswers);
$("check-written-top-btn").addEventListener("click", checkWrittenAnswers);
$("retake-written-btn").addEventListener("click", () => {
  state.writtenAnswers = {};
  state.writtenReport = null;
  renderWritten();
  renderResultsSummary();
});
$("new-written-btn").addEventListener("click", () => regenerateAll(false));

// Question count pills & custom input
document.querySelectorAll(".count-pill").forEach((pill) => {
  pill.addEventListener("click", () => setDesiredCount(pill.dataset.count));
});
$("custom-count-input").addEventListener("change", (e) => setDesiredCount(e.target.value));

// Exports
$("download-csv-btn").addEventListener("click", () => {
  const cards = state.pack?.flashcards || [];
  if (!cards.length) return showToast("No flashcards to export.", true);
  const esc = (v) => `"${String(v).replace(/"/g, '""')}"`;
  const rows = ["Tag,Front,Back", ...cards.map((c) => [c.tag, c.front, c.back].map(esc).join(","))];
  downloadFile(rows.join("\n"), "flashcards.csv", "text/csv;charset=utf-8;");
  showToast("Downloaded flashcards.csv");
});
$("download-json-btn").addEventListener("click", () => {
  if (!state.pack) return;
  downloadFile(JSON.stringify(state.pack, null, 2), "study-pack.json", "application/json");
  showToast("Downloaded study-pack.json");
});

// Boot clean on full-screen Upload (dark theme default)
setTheme(localStorage.getItem("sg-theme-v2") || "dark");
switchView("upload");
