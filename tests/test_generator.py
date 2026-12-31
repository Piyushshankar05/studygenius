"""Pytest unit tests for src/generator.py and src/parser.py."""

from io import BytesIO
from PIL import Image, ImageDraw, ImageFont
import pytest

from src.generator import (
    compute_stats,
    extract_definitions,
    extract_keywords,
    generate_flashcards,
    generate_quiz,
    generate_true_false,
    generate_written_questions,
    grade_written_answer,
)
from src.parser import extract_text_from_bytes, load_sample_notes


def test_sample_notes_loads():
    notes = load_sample_notes()
    assert len(notes) > 200
    assert "Data Leakage" in notes


def test_extract_definitions_colon_and_dash():
    text = """
    Python: A high-level programming language known for readability and simplicity.
    Algorithm - A step-by-step procedure used to solve a computational problem.
    http: Should be ignored as a URL prefix rather than a term.
    """
    defs = extract_definitions(text)
    terms = {term for term, _ in defs}
    assert "Python" in terms
    assert "Algorithm" in terms
    assert "http" not in terms


def test_generate_flashcards_respects_max_and_content():
    notes = load_sample_notes()
    cards = generate_flashcards(notes, max_cards=6, seed=42)
    assert len(cards) == 6
    for card in cards:
        assert card.front.strip()
        assert card.back.strip()


def test_generate_quiz_has_valid_options_and_answers():
    notes = load_sample_notes()
    quiz = generate_quiz(notes, max_questions=5, seed=42)
    assert len(quiz) == 5
    for q in quiz:
        assert q.answer in q.options
        assert 2 <= len(q.options) <= 4
        assert len(set(q.options)) == len(q.options)
        assert q.explanation.strip()


def test_empty_input_returns_empty_lists():
    assert generate_flashcards("") == []
    assert generate_quiz("   \n  ") == []
    stats = compute_stats("")
    assert stats["words"] == 0
    assert stats["study_minutes"] == 0


def test_extract_keywords_filters_stopwords():
    text = "Neural networks learn patterns from training data. Neural networks improve accuracy."
    kw = dict(extract_keywords(text, top_n=5))
    assert "neural" in kw
    assert "networks" in kw
    assert "from" not in kw


def test_parser_txt_and_unsupported_extension():
    content = "Biology: The study of living organisms and their ecosystems."
    assert extract_text_from_bytes(content.encode("utf-8"), "bio.txt") == content
    with pytest.raises(ValueError, match="Unsupported file type"):
        extract_text_from_bytes(b"hello", "notes.docx")


def test_generate_written_questions_and_grading():
    notes = load_sample_notes()
    written = generate_written_questions(notes, max_questions=4, seed=42)
    assert len(written) == 4
    for item in written:
        assert item.question.strip()
        assert item.answer.strip()
        assert len(item.key_terms) >= 1

    model = "A technique that splits training data into multiple folds to measure how reliably a model generalizes."
    terms = ["technique", "splits", "training", "data", "multiple", "folds"]

    good = grade_written_answer(
        "It splits training data into multiple folds as a technique to check generalization.",
        model,
        terms,
    )
    assert good["score"] == 1.0
    assert good["status"] == "correct"

    partial = grade_written_answer("It splits training data to test models.", model, terms)
    assert partial["score"] == 0.5
    assert partial["status"] == "partial"

    skipped = grade_written_answer("   ", model, terms)
    assert skipped["score"] == 0.0
    assert skipped["status"] == "skipped"


def test_parser_image_ocr_extracts_text():
    img = Image.new("RGB", (900, 220), "white")
    draw = ImageDraw.Draw(img)
    try:
        font = ImageFont.truetype("arial.ttf", 28)
    except Exception:
        font = ImageFont.load_default()
    draw.text((30, 60), "Gravity: A force that attracts objects together.", fill="black", font=font)
    buf = BytesIO()
    img.save(buf, format="PNG")

    text = extract_text_from_bytes(buf.getvalue(), "notes.png")
    assert "Gravity" in text
    assert "force" in text.lower()


def test_generate_true_false_items():
    notes = load_sample_notes()
    items = generate_true_false(notes, max_questions=6, seed=42)
    assert len(items) == 6
    assert any(item.answer is True for item in items)
    assert any(item.answer is False for item in items)
    for item in items:
        assert item.statement.strip()
        assert item.explanation.strip()
