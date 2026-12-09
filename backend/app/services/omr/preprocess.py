"""
Normalizes a page before recognition: grayscale, a fixed working width, straightened, then
split into ink and paper.

The fixed width is what makes later thresholds (in pixels) behave the same for a phone photo
and a 600 dpi scan. Skew is found by rotating a small copy and keeping the angle whose rows are
most sharply light-or-dark, which is when the staff lines run level.
"""

from dataclasses import dataclass

import numpy as np
from PIL import Image

WORKING_WIDTH = 2000
MAX_SKEW_DEGREES = 5.0
SKEW_STEP_DEGREES = 0.25
_SKEW_PROBE_WIDTH = 800


@dataclass
class Page:
    gray: np.ndarray
    """uint8, 0 is black."""
    ink: np.ndarray
    """bool, True where there is ink."""
    skew_degrees: float


def to_grayscale(image: Image.Image) -> Image.Image:
    return image.convert("L")


def scale_to_width(image: Image.Image, width: int = WORKING_WIDTH) -> Image.Image:
    height = max(1, round(image.height * width / image.width))
    return image.resize((width, height), Image.Resampling.LANCZOS)


def otsu_threshold(gray: np.ndarray) -> int:
    """The gray level that best separates ink from paper."""
    histogram = np.bincount(gray.ravel(), minlength=256).astype(np.float64)
    total = histogram.sum()
    if total == 0:
        return 128
    levels = np.arange(256)
    weight_dark = np.cumsum(histogram)
    weight_light = total - weight_dark
    sum_dark = np.cumsum(histogram * levels)
    mean_dark = np.divide(sum_dark, weight_dark, out=np.zeros(256), where=weight_dark > 0)
    mean_light = np.divide(
        sum_dark[-1] - sum_dark, weight_light, out=np.zeros(256), where=weight_light > 0
    )
    between = weight_dark * weight_light * (mean_dark - mean_light) ** 2
    return int(np.argmax(between))


def binarize(gray: np.ndarray) -> np.ndarray:
    threshold = otsu_threshold(gray)
    # A blank page has no real split; keep only clearly dark pixels so it reads as empty.
    threshold = min(threshold, 200)
    return gray <= threshold


def estimate_skew(gray_image: Image.Image) -> float:
    """Degrees to rotate (counter-clockwise) so the staff lines are level."""
    # Binarize first, then shrink by keeping any ink in each block: averaging would fade a
    # two-pixel staff line to a gray that no longer counts as ink.
    ink = binarize(np.asarray(gray_image, dtype=np.uint8))
    factor = max(1, int(np.ceil(ink.shape[1] / _SKEW_PROBE_WIDTH)))
    height = ink.shape[0] // factor * factor
    width = ink.shape[1] // factor * factor
    pooled = ink[:height, :width].reshape(height // factor, factor, width // factor, factor)
    probe = Image.fromarray(np.where(pooled.any(axis=(1, 3)), 0, 255).astype(np.uint8))
    best_angle, best_score = 0.0, -1.0
    steps = int(MAX_SKEW_DEGREES / SKEW_STEP_DEGREES)
    for k in range(-steps, steps + 1):
        angle = k * SKEW_STEP_DEGREES
        rotated = probe.rotate(angle, resample=Image.Resampling.NEAREST, fillcolor=255)
        rows = (np.asarray(rotated) < 128).sum(axis=1).astype(np.float64)
        score = float((rows**2).sum())
        if score > best_score:
            best_angle, best_score = angle, score
    return best_angle


def preprocess(image: Image.Image) -> Page:
    gray_image = scale_to_width(to_grayscale(image))
    skew = estimate_skew(gray_image)
    if skew:
        gray_image = gray_image.rotate(
            skew, resample=Image.Resampling.BICUBIC, expand=False, fillcolor=255
        )
    gray = np.asarray(gray_image, dtype=np.uint8)
    return Page(gray=gray, ink=binarize(gray), skew_degrees=skew)
