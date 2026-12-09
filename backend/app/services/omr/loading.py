"""
Turns an uploaded file into page images: checks its type from its first bytes, enforces the
size and page limits, and renders each PDF page in order.
"""

import io

from PIL import Image, UnidentifiedImageError

from app.services.omr.errors import OmrError

MAX_UPLOAD_BYTES = 10 * 1024 * 1024
MAX_PAGES = 10
# Printed music reads well at about 200 dpi; PDF user space is 72 units per inch.
PDF_RENDER_SCALE = 200 / 72

SUPPORTED = "Upload a PDF, PNG or JPG of printed sheet music."


def sniff_type(data: bytes) -> str | None:
    """The file type its magic number names: 'pdf', 'png', 'jpeg' or None."""
    if data.startswith(b"%PDF-"):
        return "pdf"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if data.startswith(b"\xff\xd8\xff"):
        return "jpeg"
    return None


def load_pages(data: bytes) -> list[Image.Image]:
    """Every page of an upload as an RGB image, in page order."""
    if not data:
        raise OmrError("That file is empty. " + SUPPORTED)
    if len(data) > MAX_UPLOAD_BYTES:
        raise OmrError(
            f"That file is {len(data) / (1024 * 1024):.1f} MB. Sheet music uploads can be up to "
            f"{MAX_UPLOAD_BYTES // (1024 * 1024)} MB."
        )
    kind = sniff_type(data)
    if kind is None:
        raise OmrError("That file type isn't supported. " + SUPPORTED)
    if kind == "pdf":
        return _pdf_pages(data)
    try:
        image = Image.open(io.BytesIO(data))
        image.load()
    except (UnidentifiedImageError, OSError) as exc:
        raise OmrError("That image couldn't be opened. It may be damaged.") from exc
    return [image.convert("RGB")]


def _pdf_pages(data: bytes) -> list[Image.Image]:
    import pypdfium2 as pdfium

    try:
        document = pdfium.PdfDocument(data)
    except pdfium.PdfiumError as exc:
        message = str(exc).lower()
        if "password" in message:
            raise OmrError(
                "That PDF is password protected. Remove the password and upload it again."
            ) from exc
        raise OmrError("That PDF couldn't be opened. It may be damaged.") from exc
    try:
        count = len(document)
        if count == 0:
            raise OmrError("That PDF has no pages.")
        if count > MAX_PAGES:
            raise OmrError(
                f"That PDF has {count} pages. Sheet music uploads can be up to {MAX_PAGES} pages."
            )
        pages = []
        for index in range(count):
            page = document[index]
            try:
                pages.append(page.render(scale=PDF_RENDER_SCALE).to_pil().convert("RGB"))
            finally:
                page.close()
        return pages
    finally:
        document.close()
