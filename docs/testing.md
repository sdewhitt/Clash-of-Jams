# Testing procedure

How Clash of Jams is tested, how to run each suite, and what a pull request needs before
it merges. UI and end-to-end tests have their own guide: [ui-testing.md](ui-testing.md).

## The suites

| Suite                | Where                          | Runs against                 | Command (from that folder) |
| -------------------- | ------------------------------ | ---------------------------- | -------------------------- |
| Backend unit and API | `backend/tests/test_*.py`      | In-memory `FakeFirestore`    | `pytest`                   |
| Backend emulator     | `backend/tests/*_emulator.py`  | Firestore emulator           | see [Coverage](#coverage)  |
| Frontend unit        | `frontend/src/**/*.test.ts(x)` | jsdom, mocked Firebase       | `npm test`                 |
| Firestore rules      | `frontend/tests/rules/`        | Firestore emulator           | `npm run test:rules`       |
| UI and end-to-end    | `frontend/tests/e2e/`          | Auth and Firestore emulators | `npm run test:e2e`         |

The emulator suites need **Java 21+** and Node. On macOS, prefix the command with
`JAVA_HOME=$(/usr/libexec/java_home -v 21)` if `java -version` shows an older Java.

## Before you open a pull request

From `backend/`:

```bash
ruff check .
pytest
```

From `frontend/`:

```bash
npm run lint
npm run typecheck
npm run format:check
npm test
npm run test:rules        # when you change firebase/firestore.rules
```

CI runs `backend-tests.yml` (backend suite and coverage gate) and `ui-tests.yml`
(frontend unit tests, typecheck, build, rules tests and the end-to-end smoke tests). Lint
and formatting aren't checked in CI yet, so run them yourself. A red check blocks the
merge; fix the cause rather than re-running it.

## Coverage

The backend has a **line coverage gate of 85%**, set by `MIN_LINE_COVERAGE` in
`.github/workflows/backend-tests.yml`. Coverage measures `app/` and `algs/`, with branch
coverage switched on (see `[tool.coverage.*]` in `backend/pyproject.toml`).

Measure it the way CI does, under the emulator, from `backend/`:

```bash
npx -y firebase-tools@15.32.1 emulators:exec \
  --config ../firebase/firebase.json --project demo-clash-of-jams --only firestore \
  "python -m pytest --cov --cov-report=term --cov-report=html --cov-report=json"
python scripts/check_coverage.py coverage.json --min-line 85
```

Open `htmlcov/index.html` to see which lines are missed. A plain `pytest --cov` skips the
`*_emulator.py` tests, so it reports lower coverage than CI does.

Rules for the gate:

- Never lower `MIN_LINE_COVERAGE`. When your tests raise coverage well above it, raise it
  in the same pull request.
- New backend code comes with tests in the same pull request, covering its error responses
  (400/403/404/409/422) as well as the success path.
- Don't add tests that only execute lines without asserting anything. A test must fail if
  the behaviour it names breaks.

### History

| When                                             | Line  | Branch | Tests |
| ------------------------------------------------ | ----- | ------ | ----- |
| Baseline (`docs/coverage-baseline-emulator.txt`) | 77.6% | 57.5%  | 315   |
| After story #85 (`docs/coverage-sprint-85.txt`)  | 87.2% | 74.4%  | 536   |

The least-covered files after #85, and the best places to add tests next:

| File                                | Line coverage | Missed lines |
| ----------------------------------- | ------------- | ------------ |
| `app/services/matchmaking_store.py` | 32%           | 393          |
| `app/routers/multiplayer.py`        | 78%           | 41           |
| `app/services/skill_ratings.py`     | 84%           | 26           |
| `app/routers/communities.py`        | 92%           | 21           |
| `app/services/multiplayer.py`       | 94%           | 18           |

## Writing backend tests

**API tests with the fake database.** Most tests go through the HTTP API with the
`client` fixture. The autouse `fake_db` fixture (`tests/fake_firestore.py`) replaces
every router's Firestore client with an in-memory one, so no test can reach a real
database. Auth is disabled and the caller is the `me` fixture (`"dev-user"`).

```python
def test_only_the_owner_changes_roles(client, fake_db, me):
    fake_db.put("communities/jazz", {"ownerUid": "bob"})
    fake_db.put(f"communities/jazz/members/{me}", {"uid": me, "role": "moderator"})

    response = client.patch("/api/v1/communities/jazz/members/carol", json={"role": "moderator"})

    assert response.status_code == 403
```

- Seed data with `fake_db.put(path, data)`; read it back with `fake_db.data(path)` and
  `fake_db.paths(collection)`.
- `FakeFirestore` runs `@firestore.transactional` bodies directly. When you add a new
  transactional function to a router, add its name to the unwrap list in
  `tests/conftest.py`, or its test fails with `FakeTransaction ... '_read_only'`.
- `FakeFirestore` supports simple queries only (`==`, `<`, `in`, `not-in`,
  `array_contains`, `array_contains_any`, dotted field paths). For anything more, write
  an emulator test.

**Emulator tests.** Use these for queries, transactions and batch deletes the fake can't
reproduce faithfully. Name the file `test_<area>_emulator.py` and copy the pattern in
`tests/test_account_deletion_emulator.py`:

- Skip unless `FIRESTORE_EMULATOR_HOST` is set.
- Build `Client(project=f"demo-{uuid}", credentials=AnonymousCredentials())` per test, so
  collection-wide queries never see another test's data.
- Monkeypatch the module's `get_firestore_client` to return that client.
- Replace Firebase Auth and Storage with small recorders rather than calling them.

**Naming.** Name a test for the rule it checks (`test_the_owner_cannot_leave`), not the
function it calls. Group related rules in a class (`TestJoin`, `TestRoles`). Where a test
covers a row of a requirements matrix, such as `docs/validation-matrix.md`, put the row ID
in the test name or docstring.

## Writing frontend tests

- Unit tests sit next to the code (`Thing.tsx` and `Thing.test.tsx`) and use Vitest with
  Testing Library. Mock `@/lib/firebase` and stub `@/lib/api`; never talk to real Firebase.
- Query the page by role and visible text (`getByRole('alert')`), the way a player
  reads it, not by CSS class.
- Rules tests use `@firebase/rules-unit-testing`. Every rule change needs one test it
  allows and one it denies.
