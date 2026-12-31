"""Offline NLP engine to turn raw study notes into flashcards, MCQs, and stats."""

from collections import Counter
from dataclasses import dataclass
from difflib import SequenceMatcher
import math
import random
import re

STOPWORDS = {
    "the", "and", "for", "that", "this", "with", "from", "are", "was", "were",
    "have", "has", "had", "not", "but", "what", "all", "can", "when", "your",
    "they", "their", "them", "been", "into", "more", "than", "then", "also",
    "each", "which", "will", "would", "could", "should", "about", "there",
    "where", "while", "these", "those", "very", "such", "only", "both", "some",
    "most", "other", "over", "after", "before", "between", "under", "again",
    "using", "used", "uses", "like", "make", "made", "does", "done", "just",
    "into", "onto", "upon", "within", "without", "through", "during", "every",
    "because", "being", "many", "much", "well", "even", "here", "how", "why",
}

_BULLET_RE = re.compile(r"^\s*(?:[-*•]|\d+[.)])\s+")
_COLON_DEF_RE = re.compile(r"^([\w\u0900-\u097F][\w\u0900-\u097F\s\-/()]{1,45}?)\s*:\s+(.{10,})$")
_DASH_DEF_RE = re.compile(r"^([\w\u0900-\u097F][\w\u0900-\u097F\s\-/()]{1,45}?)\s+[–—-]\s+(.{10,})$")
_IS_DEF_RE = re.compile(
    r"^([A-Z][\w\s\-/]{1,40}?)\s+(?:is|are|refers to|means)\s+(.{15,})$"
)
_WORD_RE = re.compile(r"[\w\u0900-\u097F][\w\u0900-\u097F\-]{2,}")


@dataclass(frozen=True)
class Flashcard:
    front: str
    back: str
    tag: str


@dataclass(frozen=True)
class QuizQuestion:
    question: str
    options: list[str]
    answer: str
    explanation: str


@dataclass(frozen=True)
class WrittenQuestion:
    question: str
    answer: str
    key_terms: list[str]
    tag: str


@dataclass(frozen=True)
class TrueFalseQuestion:
    statement: str
    answer: bool
    explanation: str


def clean_lines(text: str) -> list[str]:
    """Split text into cleaned, non-empty lines without markdown bullets."""
    lines = []
    for raw in text.splitlines():
        line = _BULLET_RE.sub("", raw).strip()
        if line and not line.startswith("#"):
            lines.append(line)
    return lines


def extract_definitions(text: str) -> list[tuple[str, str]]:
    """Extract (term, definition) pairs from notes using simple patterns."""
    pairs: list[tuple[str, str]] = []
    seen_terms: set[str] = set()

    for line in clean_lines(text):
        match = (
            _COLON_DEF_RE.match(line)
            or _DASH_DEF_RE.match(line)
            or _IS_DEF_RE.match(line)
        )
        if not match:
            continue

        term = match.group(1).strip()
        definition = match.group(2).strip()

        # Skip URLs or overly noisy prefixes
        if term.lower() in {"http", "https", "note", "example", "tip"}:
            continue
        if len(term.split()) > 6:
            continue

        key = term.lower()
        if key not in seen_terms:
            seen_terms.add(key)
            pairs.append((term, definition))

    return pairs


def extract_sentences(text: str) -> list[str]:
    """Extract informative sentences from notes."""
    sentences: list[str] = []
    seen: set[str] = set()
    for line in clean_lines(text):
        parts = re.split(r"(?<=[.!?])\s+", line)
        for part in parts:
            s = part.strip()
            if len(s) >= 30 and s.lower() not in seen:
                seen.add(s.lower())
                sentences.append(s)
    return sentences


def extract_keywords(text: str, top_n: int = 12) -> list[tuple[str, int]]:
    """Return top (keyword, count) pairs excluding common stopwords."""
    words = [
        w.lower()
        for w in _WORD_RE.findall(text)
        if w.lower() not in STOPWORDS and len(w) >= 4
    ]
    return Counter(words).most_common(top_n)


def compute_stats(text: str) -> dict[str, int | float]:
    """Compute basic reading & structure stats for the notes."""
    words = _WORD_RE.findall(text)
    sentences = extract_sentences(text)
    definitions = extract_definitions(text)
    est_minutes = max(1, math.ceil(len(words) / 180)) if words else 0
    return {
        "words": len(words),
        "sentences": len(sentences),
        "definitions": len(definitions),
        "study_minutes": est_minutes,
    }


def _pick_blank_word(sentence: str, keyword_set: set[str]) -> str | None:
    """Pick the best meaningful word in a sentence to turn into a blank."""
    candidates = [
        w
        for w in _WORD_RE.findall(sentence)
        if w.lower() not in STOPWORDS and len(w) >= 5
    ]
    if not candidates:
        return None
    # Prefer top keywords first, then longest word
    preferred = [w for w in candidates if w.lower() in keyword_set]
    pool = preferred if preferred else candidates
    return max(pool, key=len)


def generate_flashcards(
    text: str, max_cards: int = 10, seed: int = 42
) -> list[Flashcard]:
    """Generate flashcards from definitions first, then key sentences."""
    if not text.strip():
        return []

    rng = random.Random(seed)
    cards: list[Flashcard] = []

    definitions = extract_definitions(text)
    for term, definition in definitions:
        cards.append(
            Flashcard(
                front=f"What is {term}?",
                back=definition,
                tag="Definition",
            )
        )

    keywords = {k for k, _ in extract_keywords(text, top_n=25)}
    def_texts = {d.lower() for _, d in definitions}

    for sentence in extract_sentences(text):
        if len(cards) >= max_cards:
            break
        if any(d in sentence.lower() for d in def_texts):
            continue
        target = _pick_blank_word(sentence, keywords)
        if not target:
            continue
        masked = re.sub(rf"\b{re.escape(target)}\b", "______", sentence, count=1)
        cards.append(
            Flashcard(
                front=f"Fill in the blank:\n{masked}",
                back=f"{target}\n\nFull note: {sentence}",
                tag="Key Concept",
            )
        )

    rng.shuffle(cards)
    return cards[:max_cards]


def generate_quiz(
    text: str, max_questions: int = 8, seed: int = 42
) -> list[QuizQuestion]:
    """Generate 4-option multiple choice questions from study notes."""
    if not text.strip():
        return []

    rng = random.Random(seed)
    questions: list[QuizQuestion] = []

    definitions = extract_definitions(text)
    all_terms = [t for t, _ in definitions]
    keyword_list = [k.title() for k, _ in extract_keywords(text, top_n=30)]
    keyword_set = {k.lower() for k in keyword_list}

    # 1. Definition-to-Term MCQs
    if len(definitions) >= 2:
        for term, definition in definitions:
            distractor_pool = [t for t in all_terms if t.lower() != term.lower()]
            # Fallback to keywords if fewer than 3 other terms exist
            if len(distractor_pool) < 3:
                for kw in keyword_list:
                    if kw.lower() != term.lower() and kw.lower() not in {
                        d.lower() for d in distractor_pool
                    }:
                        distractor_pool.append(kw)

            num_distractors = min(3, len(distractor_pool))
            if num_distractors < 1:
                continue

            options = [term] + rng.sample(distractor_pool, num_distractors)
            rng.shuffle(options)
            questions.append(
                QuizQuestion(
                    question=f"Which term matches this definition?\n\n\"{definition}\"",
                    options=options,
                    answer=term,
                    explanation=f"{term}: {definition}",
                )
            )

    # 2. Fill-in-the-blank MCQs from remaining sentences
    used_explanations = {q.explanation.lower() for q in questions}
    for sentence in extract_sentences(text):
        if len(questions) >= max_questions:
            break
        if sentence.lower() in used_explanations:
            continue
        target = _pick_blank_word(sentence, keyword_set)
        if not target:
            continue

        distractor_pool = [
            kw for kw in keyword_list if kw.lower() != target.lower()
        ]
        if len(distractor_pool) < 3:
            continue

        blanked = re.sub(rf"\b{re.escape(target)}\b", "______", sentence, count=1)
        answer = target
        fmt = (lambda w: w.title()) if target[0].isupper() else (lambda w: w.lower())
        options = [answer] + [fmt(d) for d in rng.sample(distractor_pool, 3)]
        rng.shuffle(options)
        questions.append(
            QuizQuestion(
                question=f"Fill in the blank:\n\n{blanked}",
                options=options,
                answer=answer,
                explanation=sentence,
            )
        )

    rng.shuffle(questions)
    return questions[:max_questions]


def _extract_answer_key_terms(answer: str, max_terms: int = 6) -> list[str]:
    """Pick the most informative unique words from a reference answer."""
    seen: set[str] = set()
    terms: list[str] = []
    for raw in _WORD_RE.findall(answer):
        low = raw.lower()
        if low in STOPWORDS or len(low) < 4 or low in seen:
            continue
        seen.add(low)
        terms.append(low)
        if len(terms) >= max_terms:
            break
    return terms


def generate_written_questions(
    text: str, max_questions: int = 6, seed: int = 42
) -> list[WrittenQuestion]:
    """Generate open-ended questions where users type their own answer."""
    if not text.strip():
        return []

    rng = random.Random(seed)
    items: list[WrittenQuestion] = []

    definitions = extract_definitions(text)
    for term, definition in definitions:
        key_terms = _extract_answer_key_terms(definition)
        if not key_terms:
            continue
        items.append(
            WrittenQuestion(
                question=f"In your own words, what is {term}?",
                answer=definition,
                key_terms=key_terms,
                tag="Definition",
            )
        )

    def_texts = {d.lower() for _, d in definitions}
    keywords = {k for k, _ in extract_keywords(text, top_n=25)}
    for sentence in extract_sentences(text):
        if len(items) >= max_questions:
            break
        if any(d in sentence.lower() for d in def_texts):
            continue
        target = _pick_blank_word(sentence, keywords)
        if not target:
            continue
        key_terms = _extract_answer_key_terms(sentence)
        if not key_terms:
            continue
        items.append(
            WrittenQuestion(
                question=f"Explain the key point related to '{target}'.",
                answer=sentence,
                key_terms=key_terms,
                tag="Concept",
            )
        )

    rng.shuffle(items)
    return items[:max_questions]


def _normalize_words(text: str) -> set[str]:
    return {w.lower() for w in _WORD_RE.findall(text)}


def grade_written_answer(
    user_answer: str,
    model_answer: str,
    key_terms: list[str] | None = None,
) -> dict:
    """Grade a typed answer against a reference answer using keyword + similarity matching.

    Returns score in {0.0, 0.5, 1.0}, status, percentage, matched/missing key terms, and feedback.
    """
    cleaned_user = (user_answer or "").strip()
    if not cleaned_user:
        return {
            "score": 0.0,
            "percent": 0,
            "status": "skipped",
            "matched_terms": [],
            "missing_terms": list(key_terms or []),
            "feedback": "No answer typed.",
        }

    if not key_terms:
        key_terms = _extract_answer_key_terms(model_answer)

    user_words = _normalize_words(cleaned_user)
    user_lower = cleaned_user.lower()

    matched: list[str] = []
    missing: list[str] = []
    for term in key_terms:
        t = term.lower()
        # Accept exact word, simple substring/stem prefix (e.g. "split" matches "splits")
        if t in user_words or (len(t) >= 5 and t[:5] in user_lower):
            matched.append(term)
        else:
            missing.append(term)

    keyword_ratio = (len(matched) / len(key_terms)) if key_terms else 0.0
    seq_ratio = SequenceMatcher(None, user_lower, model_answer.lower()).ratio()
    combined = 0.72 * keyword_ratio + 0.28 * seq_ratio

    if keyword_ratio >= 0.65 or seq_ratio >= 0.78 or combined >= 0.62:
        score = 1.0
        status = "correct"
        feedback = "Great answer — covers the main concept accurately."
    elif keyword_ratio >= 0.30 or combined >= 0.32 or (len(matched) >= 1 and len(cleaned_user.split()) >= 3):
        score = 0.5
        status = "partial"
        feedback = "Partially correct — review the missing key terms below."
    else:
        score = 0.0
        status = "incorrect"
        feedback = "Needs review — compare your answer with the model answer below."

    return {
        "score": score,
        "percent": int(round(min(1.0, max(keyword_ratio, combined)) * 100)),
        "status": status,
        "matched_terms": matched,
        "missing_terms": missing,
        "feedback": feedback,
    }


def generate_true_false(
    text: str, max_questions: int = 10, seed: int = 42
) -> list[TrueFalseQuestion]:
    """Generate believable True/False statements by pairing or swapping definitions."""
    if not text.strip():
        return []

    definitions = extract_definitions(text)
    if not definitions:
        return []

    rng = random.Random(seed)
    items: list[TrueFalseQuestion] = []

    for i, (term, definition) in enumerate(definitions):
        make_false = len(definitions) >= 2 and (i % 2 == 1)
        if make_false:
            others = [(t, d) for t, d in definitions if t.lower() != term.lower()]
            other_term, other_def = rng.choice(others)
            items.append(
                TrueFalseQuestion(
                    statement=f"{term}: {other_def}",
                    answer=False,
                    explanation=f"False — that describes '{other_term}'. {term}: {definition}",
                )
            )
        else:
            items.append(
                TrueFalseQuestion(
                    statement=f"{term}: {definition}",
                    answer=True,
                    explanation=f"True — {term}: {definition}",
                )
            )

    rng.shuffle(items)
    return items[:max_questions]
