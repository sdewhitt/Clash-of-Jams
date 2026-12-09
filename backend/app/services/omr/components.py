"""
Image primitives for the sheet music reader: connected components and binary morphology.

Everything works on boolean numpy arrays where True is ink. Labelling is run-based (each row's
horizontal runs are unioned with the overlapping runs of the row above), which keeps the Python
loop to one pass over the runs rather than one over every pixel.
"""

from dataclasses import dataclass

import numpy as np


@dataclass(frozen=True)
class Component:
    """One connected blob of ink. Bounds are inclusive of top/left, exclusive of bottom/right."""

    label: int
    top: int
    left: int
    bottom: int
    right: int
    area: int

    @property
    def width(self) -> int:
        return self.right - self.left

    @property
    def height(self) -> int:
        return self.bottom - self.top

    @property
    def center_x(self) -> float:
        return (self.left + self.right - 1) / 2

    @property
    def center_y(self) -> float:
        return (self.top + self.bottom - 1) / 2

    @property
    def fill(self) -> float:
        """Share of the bounding box that is ink."""
        return self.area / max(1, self.width * self.height)


def label_components(binary: np.ndarray) -> tuple[np.ndarray, list[Component]]:
    """Labels 8-connected ink. Returns the label image (0 is background) and the components."""
    height, width = binary.shape
    padded = np.zeros((height, width + 2), dtype=np.int8)
    padded[:, 1:-1] = binary
    edges = np.diff(padded, axis=1)
    run_rows, run_starts = np.nonzero(edges == 1)
    _, run_ends = np.nonzero(edges == -1)
    count = len(run_rows)
    labels = np.zeros((height, width), dtype=np.int32)
    if count == 0:
        return labels, []

    parent = list(range(count))

    def find(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    row_first = np.searchsorted(run_rows, np.arange(height + 1))
    rows = run_rows.tolist()
    starts = run_starts.tolist()
    ends = run_ends.tolist()
    for row in range(1, height):
        a, a_end = int(row_first[row]), int(row_first[row + 1])
        b, b_end = int(row_first[row - 1]), int(row_first[row])
        # Two pointers over this row's runs and the row above; diagonal contact counts.
        while a < a_end and b < b_end:
            if starts[b] <= ends[a] and starts[a] <= ends[b]:
                root_a, root_b = find(a), find(b)
                if root_a != root_b:
                    parent[max(root_a, root_b)] = min(root_a, root_b)
            if ends[a] < ends[b]:
                a += 1
            else:
                b += 1

    roots = [find(i) for i in range(count)]
    compact: dict[int, int] = {}
    run_labels = np.empty(count, dtype=np.int32)
    for i, root in enumerate(roots):
        run_labels[i] = compact.setdefault(root, len(compact) + 1)
    for i in range(count):
        labels[rows[i], starts[i] : ends[i]] = run_labels[i]

    n = len(compact)
    top = np.full(n + 1, height, dtype=np.int64)
    left = np.full(n + 1, width, dtype=np.int64)
    bottom = np.zeros(n + 1, dtype=np.int64)
    right = np.zeros(n + 1, dtype=np.int64)
    area = np.zeros(n + 1, dtype=np.int64)
    np.minimum.at(top, run_labels, run_rows)
    np.maximum.at(bottom, run_labels, run_rows + 1)
    np.minimum.at(left, run_labels, run_starts)
    np.maximum.at(right, run_labels, run_ends)
    np.add.at(area, run_labels, run_ends - run_starts)
    components = [
        Component(
            label=k,
            top=int(top[k]),
            left=int(left[k]),
            bottom=int(bottom[k]),
            right=int(right[k]),
            area=int(area[k]),
        )
        for k in range(1, n + 1)
    ]
    return labels, components


def _window_sum(binary: np.ndarray, size: int, axis: int) -> np.ndarray:
    """Count of ink in a centred window of `size` along `axis`, same shape as the input."""
    before = size // 2
    after = size - 1 - before
    pad = [(0, 0), (0, 0)]
    pad[axis] = (before + 1, after)
    cumulative = np.cumsum(np.pad(binary.astype(np.int32), pad), axis=axis)
    length = binary.shape[axis]
    upper = np.take(cumulative, np.arange(size, size + length), axis=axis)
    lower = np.take(cumulative, np.arange(0, length), axis=axis)
    return upper - lower


def erode(binary: np.ndarray, size: int, axis: int) -> np.ndarray:
    if size <= 1:
        return binary.copy()
    return _window_sum(binary, size, axis) == size


def dilate(binary: np.ndarray, size: int, axis: int) -> np.ndarray:
    if size <= 1:
        return binary.copy()
    return _window_sum(binary, size, axis) > 0


def opening(binary: np.ndarray, size: int, axis: int) -> np.ndarray:
    """Removes ink thinner than `size` along `axis`."""
    return dilate(erode(binary, size, axis), size, axis)


def closing(binary: np.ndarray, size: int, axis: int) -> np.ndarray:
    """Bridges gaps shorter than `size` along `axis`."""
    return erode(dilate(binary, size, axis), size, axis)


def fill_holes(binary: np.ndarray) -> np.ndarray:
    """Ink plus every background region that does not touch the border."""
    labels, regions = label_components(~binary)
    height, width = binary.shape
    outside = {
        region.label
        for region in regions
        if region.top == 0 or region.left == 0 or region.bottom == height or region.right == width
    }
    holes = np.isin(labels, [r.label for r in regions if r.label not in outside])
    return binary | holes


def longest_runs(binary: np.ndarray) -> np.ndarray:
    """The longest horizontal run of ink in each row."""
    height, width = binary.shape
    padded = np.zeros((height, width + 2), dtype=np.int8)
    padded[:, 1:-1] = binary
    edges = np.diff(padded, axis=1)
    rows, starts = np.nonzero(edges == 1)
    _, ends = np.nonzero(edges == -1)
    result = np.zeros(height, dtype=np.int64)
    np.maximum.at(result, rows, ends - starts)
    return result
