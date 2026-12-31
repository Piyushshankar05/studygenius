"""Extract plain text from TXT, Markdown, PDF, or photo/image study notes."""

from io import BytesIO
from pathlib import Path

from pypdf import PdfReader

from src.ocr import IMAGE_EXTENSIONS, extract_text_from_image_bytes

TEXT_EXTENSIONS = {".txt", ".md", ".markdown"}
SUPPORTED_EXTENSIONS = TEXT_EXTENSIONS | {".pdf"} | IMAGE_EXTENSIONS


def extract_text_from_bytes(data: bytes, filename: str) -> str:
    """Extract clean text from TXT, MD, PDF, or image file bytes.

    Raises ValueError for unsupported file extensions.
    """
    ext = Path(filename).suffix.lower()

    if ext in TEXT_EXTENSIONS:
        return data.decode("utf-8", errors="replace").strip()

    if ext == ".pdf":
        reader = PdfReader(BytesIO(data))
        pages = []
        for page in reader.pages:
            text = page.extract_text() or ""
            if text.strip():
                pages.append(text.strip())
        return "\n\n".join(pages).strip()

    if ext in IMAGE_EXTENSIONS:
        return extract_text_from_image_bytes(data)

    raise ValueError(
        f"Unsupported file type '{ext}'. Upload a PDF, TXT, MD, or image (PNG, JPG, WEBP)."
    )


def load_sample_notes(path: Path | None = None) -> str:
    """Load the built-in sample notes file."""
    if path is None:
        path = Path(__file__).resolve().parent.parent / "data" / "sample_notes.txt"
    return path.read_text(encoding="utf-8").strip()
