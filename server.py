"""Lightweight Starlette web server powering StudyGenius (local + Vercel ready)."""

from dataclasses import asdict
from pathlib import Path
import random

from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import FileResponse, JSONResponse
from starlette.routing import Mount, Route
from starlette.staticfiles import StaticFiles
import uvicorn

from src.generator import (
    compute_stats,
    extract_keywords,
    generate_flashcards,
    generate_quiz,
    generate_true_false,
    generate_written_questions,
    grade_written_answer,
)
from src.ocr import IMAGE_EXTENSIONS, is_server_ocr_available
from src.parser import extract_text_from_bytes, load_sample_notes

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"
MAX_UPLOAD_BYTES = 4 * 1024 * 1024  # Safe limit for Vercel serverless (4.5 MB cap)


def _build_pack_payload(
    text: str,
    source: str,
    max_cards: int = 20,
    max_questions: int = 20,
    max_written: int = 15,
    seed: int | None = None,
) -> dict:
    if seed is None:
        seed = random.randint(1, 99999)
    max_cards = max(1, min(100, int(max_cards)))
    max_questions = max(1, min(100, int(max_questions)))
    max_written = max(1, min(60, int(max_written)))

    cards = [asdict(c) for c in generate_flashcards(text, max_cards=max_cards, seed=seed)]
    quiz = [asdict(q) for q in generate_quiz(text, max_questions=max_questions, seed=seed)]
    written = [
        asdict(w)
        for w in generate_written_questions(text, max_questions=max_written, seed=seed)
    ]
    tf = [asdict(t) for t in generate_true_false(text, max_questions=max_questions, seed=seed)]
    keywords = [{"term": t, "count": c} for t, c in extract_keywords(text, top_n=12)]
    stats = compute_stats(text)

    return {
        "source": source,
        "seed": seed,
        "stats": stats,
        "flashcards": cards,
        "quiz": quiz,
        "tf": tf,
        "written": written,
        "keywords": keywords,
        "preview": text[:4000],
        # Returned so browser stays stateless across serverless Vercel invocations
        "full_text": text[:50000],
    }


async def index(request: Request):
    return FileResponse(STATIC_DIR / "index.html")


async def api_sample(request: Request):
    text = load_sample_notes()
    return JSONResponse(
        _build_pack_payload(
            text=text,
            source="ML Basics (Sample Notes)",
            max_cards=request.query_params.get("max_cards", 20),
            max_questions=request.query_params.get("max_questions", 20),
            max_written=request.query_params.get("max_written", 15),
            seed=42,
        )
    )


async def api_generate(request: Request):
    body = await request.json()
    text = (body.get("text") or "").strip()
    if not text:
        return JSONResponse({"error": "Please provide study notes text."}, status_code=400)

    return JSONResponse(
        _build_pack_payload(
            text=text,
            source=(body.get("source") or "Pasted Notes").strip(),
            max_cards=body.get("max_cards", 20),
            max_questions=body.get("max_questions", 20),
            max_written=body.get("max_written", 15),
            seed=body.get("seed"),
        )
    )


async def api_regenerate(request: Request):
    body = await request.json()
    text = (body.get("text") or "").strip()
    source = (body.get("source") or "Study Notes").strip()
    if not text:
        text = load_sample_notes()
        source = "ML Basics (Sample Notes)"

    return JSONResponse(
        _build_pack_payload(
            text=text,
            source=source,
            max_cards=body.get("max_cards", 20),
            max_questions=body.get("max_questions", 20),
            max_written=body.get("max_written", 15),
        )
    )


async def api_upload(request: Request):
    form = await request.form()
    upload = form.get("file")
    if upload is None:
        return JSONResponse({"error": "No file uploaded."}, status_code=400)

    filename = getattr(upload, "filename", "notes.txt") or "notes.txt"
    ocr_lang = (form.get("ocr_lang") or "eng").strip()
    if ocr_lang not in {"eng", "hin", "eng+hin"}:
        ocr_lang = "eng"
    ext = Path(filename).suffix.lower()

    # On Linux/Vercel, or when Hindi OCR is chosen, use free client-side Tesseract.js OCR
    if ext in IMAGE_EXTENSIONS and (not is_server_ocr_available() or "hin" in ocr_lang):
        return JSONResponse({"needs_client_ocr": True, "source": filename, "ocr_lang": ocr_lang})

    raw = await upload.read()
    if len(raw) > MAX_UPLOAD_BYTES:
        return JSONResponse(
            {"error": "File is larger than 4 MB. Please upload a smaller PDF or photo."},
            status_code=400,
        )

    try:
        text = extract_text_from_bytes(raw, filename)
    except ValueError as exc:
        return JSONResponse({"error": str(exc)}, status_code=400)
    except Exception as exc:
        return JSONResponse({"error": f"Failed to read file: {exc}"}, status_code=400)

    if not text.strip():
        return JSONResponse(
            {
                "error": (
                    "No readable text was found. For photos, ensure good lighting and clear printed text."
                )
            },
            status_code=400,
        )

    return JSONResponse(
        _build_pack_payload(
            text=text,
            source=filename,
            max_cards=form.get("max_cards", 20),
            max_questions=form.get("max_questions", 20),
            max_written=form.get("max_written", 15),
        )
    )


async def api_grade_written(request: Request):
    body = await request.json()
    items = body.get("items") or []
    results = []
    total_score = 0.0
    counts = {"correct": 0, "partial": 0, "incorrect": 0, "skipped": 0}

    for item in items:
        grade = grade_written_answer(
            user_answer=item.get("user_answer", ""),
            model_answer=item.get("model_answer", ""),
            key_terms=item.get("key_terms") or [],
        )
        total_score += grade["score"]
        counts[grade["status"]] += 1
        results.append(grade)

    max_score = len(items)
    overall_pct = round((total_score / max_score) * 100) if max_score else 0

    return JSONResponse(
        {
            "total_score": round(total_score, 1),
            "max_score": max_score,
            "percent": overall_pct,
            "counts": counts,
            "results": results,
        }
    )


routes = [
    Route("/", index),
    Route("/api/sample", api_sample, methods=["GET"]),
    Route("/api/generate", api_generate, methods=["POST"]),
    Route("/api/regenerate", api_regenerate, methods=["POST"]),
    Route("/api/upload", api_upload, methods=["POST"]),
    Route("/api/grade-written", api_grade_written, methods=["POST"]),
    Mount("/static", StaticFiles(directory=STATIC_DIR), name="static"),
]

app = Starlette(routes=routes)

if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=8501)
