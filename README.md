# StudyGenius — Quiz, Written Q&A & Flashcard Studio

A clean, modern, **100% free** study web application that turns **PDFs, photos, camera captures, Markdown, or pasted notes** into **MCQ quizzes**, **written typed-answer questions with auto-grading**, and **3D flip flashcards**.

- **Zero API keys required** — works completely free both locally and on Vercel.
- **Smart OCR:** Uses native Windows OCR locally and free in-browser `Tesseract.js` OCR on cloud/Linux hosts (including Vercel).
- **Responsive Mobile & Desktop UI** with light/dark mode, sticky header, and footer.

## Features

- **Full-screen Upload Home:** Drag-and-drop PDF, PNG/JPG/WEBP, TXT/MD, live **Camera Photo Capture**, or **Paste Text**.
- **Question Count Selector:** Pick `10`, `20`, `30`, `40`, `50`, `All`, or a custom count (`1–100`).
- **3 Practice Modes:**
  1. **MCQ Quiz** — 4-option questions, score summary, explanations, and Wrong/All filter.
  2. **Type Answers** — open-ended questions graded via keyword overlap + similarity with matched/missing key terms and model answers.
  3. **Flashcards** — 3D flip cards (`Space`, `←`, `→` shortcuts), shuffle, and mastery tracking.
- **Results & Export:** Combined score summary, top key terms chart, and CSV/JSON export.

## Local Run

```powershell
cd study-quiz-generator
python -m venv .venv
.\.venv\Scripts\activate
pip install -r requirements.txt
python server.py
```

Open `http://127.0.0.1:8501`.

## Tests

```powershell
pytest -v
```
