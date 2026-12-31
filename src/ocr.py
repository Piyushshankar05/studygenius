"""Extract text from uploaded or camera-captured photos using OCR."""

from io import BytesIO
from pathlib import Path
import subprocess
import sys
import tempfile

from PIL import Image, ImageOps

IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp", ".bmp"}

_WIN_OCR_SCRIPT = r"""
param([string]$ImagePath)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskGeneric = (
    [System.WindowsRuntimeSystemExtensions].GetMethods() |
    Where-Object {
        $_.Name -eq 'AsTask' -and
        $_.GetParameters().Count -eq 1 -and
        $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
    }
)[0]

function Await($WinRtTask, $ResultType) {
    $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
    $netTask = $asTask.Invoke($null, @($WinRtTask))
    $netTask.Wait(-1) | Out-Null
    $netTask.Result
}

[Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime] | Out-Null
[Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null

$fullPath = (Resolve-Path -LiteralPath $ImagePath).Path
$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($fullPath)) ([Windows.Storage.StorageFile])
$stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])

$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if (-not $engine) {
    throw "Windows OCR language pack is not available."
}
$result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
foreach ($line in $result.Lines) {
    Write-Output $line.Text
}
"""


def _prepare_image_bytes(data: bytes) -> bytes:
    """Normalize orientation (EXIF from phone cameras) and save as clean PNG."""
    with Image.open(BytesIO(data)) as img:
        img = ImageOps.exif_transpose(img)
        if img.mode not in ("RGB", "L"):
            img = img.convert("RGB")
        # Light upscale for tiny screenshots improves OCR accuracy
        if img.width < 1000:
            scale = 2 if img.width < 600 else 1.5
            img = img.resize(
                (int(img.width * scale), int(img.height * scale)),
                Image.Resampling.LANCZOS,
            )
        buf = BytesIO()
        img.save(buf, format="PNG")
        return buf.getvalue()


def is_server_ocr_available() -> bool:
    """Return True when native server-side OCR is available."""
    return sys.platform == "win32"


def extract_text_from_image_bytes(data: bytes) -> str:
    """Extract readable text lines from image bytes (PNG, JPG, WEBP, BMP)."""
    png_bytes = _prepare_image_bytes(data)

    if sys.platform == "win32":
        with tempfile.TemporaryDirectory() as tmpdir:
            img_path = Path(tmpdir) / "capture.png"
            script_path = Path(tmpdir) / "ocr.ps1"
            img_path.write_bytes(png_bytes)
            script_path.write_text(_WIN_OCR_SCRIPT, encoding="utf-8")

            proc = subprocess.run(
                [
                    "powershell",
                    "-NoProfile",
                    "-ExecutionPolicy",
                    "Bypass",
                    "-File",
                    str(script_path),
                    "-ImagePath",
                    str(img_path),
                ],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=30,
            )
            if proc.returncode != 0:
                raise RuntimeError(
                    f"OCR failed: {(proc.stderr or proc.stdout).strip()}"
                )
            return "\n".join(
                line.strip() for line in proc.stdout.splitlines() if line.strip()
            ).strip()

    raise RuntimeError(
        "Built-in image OCR currently uses Windows OCR on Windows. "
        "Please install pytesseract + Tesseract on non-Windows systems."
    )
