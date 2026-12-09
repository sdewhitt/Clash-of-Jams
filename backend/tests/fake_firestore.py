"""
An in-memory stand-in for the Firestore client, so route tests never touch the real database.

Covers only what the routers call: documents and subcollections, where() with
FieldFilter / Or, order_by, limit, stream/get, get_all and transactions. Data
lives in one dict keyed by document path ("scenarios/abc").
"""

from copy import deepcopy
from typing import Any
from uuid import uuid4

from google.cloud.firestore_v1.base_query import FieldFilter, Or
from google.cloud.firestore_v1.transforms import ArrayRemove, ArrayUnion, Increment

_OPS = {
    "==": lambda a, b: a == b,
    "!=": lambda a, b: a != b,
    "<": lambda a, b: a < b,
    "<=": lambda a, b: a <= b,
    ">": lambda a, b: a > b,
    ">=": lambda a, b: a >= b,
    "in": lambda a, b: a in b,
    "not-in": lambda a, b: a not in b,
    "array_contains": lambda a, b: isinstance(a, list) and b in a,
    "array_contains_any": lambda a, b: isinstance(a, list) and any(item in a for item in b),
}

_MISSING = object()


def _field(data: dict, path: str) -> Any:
    """A field by dotted path ("matchmaking.instrument"), or _MISSING."""
    value: Any = data
    for part in path.split("."):
        if not isinstance(value, dict) or part not in value:
            return _MISSING
        value = value[part]
    return value


class FakeFirestore:
    def __init__(self) -> None:
        self.docs: dict[str, dict] = {}

    def collection(self, name: str) -> "FakeCollection":
        return FakeCollection(self, name)

    def collection_group(self, name):
        return FakeQuery(self, f"**/{name}")

    def get_all(self, refs, field_paths=None, transaction=None) -> list["FakeSnapshot"]:
        return [ref.get() for ref in refs]

    def transaction(self) -> "FakeTransaction":
        return FakeTransaction()

    def put(self, path: str, data: dict) -> None:
        """Seed a document directly."""
        self.docs[path] = deepcopy(data)

    def data(self, path: str) -> dict | None:
        return deepcopy(self.docs.get(path))

    def paths(self, collection: str) -> list[str]:
        """Paths of the documents directly inside `collection`."""
        if collection.startswith("**/"):
            name = collection.split("/")[1]
            return [p for p in self.docs if p.split("/")[-2] == name]
        prefix = f"{collection}/"
        return [p for p in self.docs if p.startswith(prefix) and "/" not in p[len(prefix):]]


class FakeSnapshot:
    def __init__(self, ref: "FakeDocRef", data: dict | None) -> None:
        self.reference = ref
        self.id = ref.id
        self._data = data

    @property
    def exists(self) -> bool:
        return self._data is not None

    def to_dict(self) -> dict | None:
        return deepcopy(self._data)

    def get(self, field: str) -> Any:
        return self._data[field]


class FakeDocRef:
    def __init__(self, db: FakeFirestore, path: str) -> None:
        self.db = db
        self.path = path
        self.id = path.rsplit("/", 1)[-1]

    @property
    def parent(self):
        return FakeCollection(self.db, self.path.rsplit("/", 1)[0])

    def get(self, field_paths=None, transaction=None) -> FakeSnapshot:
        return FakeSnapshot(self, self.db.data(self.path))

    def set(self, data: dict) -> None:
        self.db.put(self.path, data)

    def update(self, data: dict) -> None:
        self.db.docs[self.path].update(deepcopy(data))

    def delete(self) -> None:
        self.db.docs.pop(self.path, None)

    def collection(self, name: str) -> "FakeCollection":
        return FakeCollection(self.db, f"{self.path}/{name}")


class FakeQuery:
    def __init__(self, db: FakeFirestore, path: str, filters=(), order=(), limit=None) -> None:
        self.db = db
        self.path = path
        self._filters = tuple(filters)
        self._order = tuple(order)
        self._limit = limit

    def _with(self, **changes) -> "FakeQuery":
        args = {"filters": self._filters, "order": self._order, "limit": self._limit, **changes}
        return FakeQuery(self.db, self.path, **args)

    def where(self, field_path=None, op_string=None, value=None, *, filter=None) -> "FakeQuery":
        condition = filter if filter is not None else FieldFilter(field_path, op_string, value)
        return self._with(filters=(*self._filters, condition))

    def order_by(self, field: str, direction: str = "ASCENDING") -> "FakeQuery":
        return self._with(order=(*self._order, (field, direction)))

    def limit(self, count: int) -> "FakeQuery":
        return self._with(limit=count)

    def stream(self, transaction=None):
        snaps = [FakeDocRef(self.db, p).get() for p in self.db.paths(self.path)]
        snaps = [s for s in snaps if all(_matches(s.to_dict(), f) for f in self._filters)]
        for field, direction in reversed(self._order):
            snaps.sort(key=lambda s, f=field: s.get(f), reverse=direction == "DESCENDING")
        return iter(snaps[: self._limit] if self._limit is not None else snaps)

    def get(self) -> list[FakeSnapshot]:
        return list(self.stream())


class FakeCollection(FakeQuery):
    def __init__(self, db: FakeFirestore, path: str) -> None:
        super().__init__(db, path)

    @property
    def parent(self):
        return FakeDocRef(self.db, self.path.rsplit("/", 1)[0])

    def document(self, doc_id: str | None = None) -> FakeDocRef:
        # Like Firestore, no id means a fresh random one.
        return FakeDocRef(self.db, f"{self.path}/{doc_id or uuid4().hex[:20]}")


class FakeTransaction:
    """Applies writes straight away; tests call the transactional body directly."""

    def set(self, ref: FakeDocRef, data: dict) -> None:
        ref.set(data)

    def create(self, ref: FakeDocRef, data: dict) -> None:
        assert not ref.get().exists
        ref.set(data)

    def delete(self, ref: FakeDocRef) -> None:
        ref.delete()

    def update(self, ref: FakeDocRef, data: dict) -> None:
        current = ref.get().to_dict()
        changes = dict(data)
        for field, value in data.items():
            if isinstance(value, ArrayUnion):
                changes[field] = list(dict.fromkeys([*current.get(field, []), *value.values]))
            elif isinstance(value, ArrayRemove):
                changes[field] = [item for item in current.get(field, []) if item not in value.values]
            elif isinstance(value, Increment):
                changes[field] = current.get(field, 0) + value.value
        ref.update(changes)


def _matches(data: dict, condition) -> bool:
    if isinstance(condition, Or):
        return any(_matches(data, f) for f in condition.filters)
    value = _field(data, condition.field_path)
    if value is _MISSING:  # Firestore never matches a missing field
        return False
    return _OPS[condition.op_string](value, condition.value)
