# Clash of Jams — Backend

FastAPI service for scenario, review, leaderboard and instrument-rating APIs.
Elo match finalization uses Firestore transactions. See
[Elo implementation and demo](../docs/elo.md) for the rating policy, trusted
server integration and local emulator walkthrough.

Matchmaking creates a shared persistent lobby from an automatically joined
rating-based queue. Run one API worker/replica. See
[Matchmaking implementation and demo](../docs/matchmaking.md) for the policy,
500-player fixture, tests and multiplayer handoff.

The authenticated WebSocket session server now supports shared readiness,
one-minute demo play, preset messages, reconnect/forfeit and Elo results. See
[Multiplayer implementation and demo](../docs/multiplayer.md) for setup and
the measured 50-player benchmark. Use one worker without reload during matches.

## Running it

```bash
python -m venv .venv
.venv\Scripts\activate          # macOS/Linux: source .venv/bin/activate
pip install -e ".[dev]"
cp .env.example .env            # then set AUTH_DISABLED=true for local work

uvicorn app.main:app --reload   # http://127.0.0.1:8000
```

Interactive docs at `/docs`, OpenAPI JSON at `/openapi.json`.

| Command         | What it does           |
| --------------- | ---------------------- |
| `pytest`        | Test suite             |
| `ruff check .`  | Lint                   |
| `ruff format .` | Format, write in place |

### Coverage

```bash
pytest --cov                          # line + branch coverage, per file, in the terminal
pytest --cov --cov-report=html        # browsable report in htmlcov/index.html
```

Coverage measures `app/` and `algs/` (config lives in `pyproject.toml` under
`[tool.coverage.*]`). Tests marked `*_emulator.py` are skipped unless
`FIRESTORE_EMULATOR_HOST` is set, so their code shows as uncovered in a plain run.

## Layout

```
app/
  main.py          create_app(): CORS, router mounting
  config.py        Settings, read from env / .env
  dependencies.py  Firebase ID token -> CurrentUser
  schemas.py       Pydantic request/response models
  routers/
    health.py      GET /health
    scenarios.py   the pattern to copy for new routers
tests/
```

## Routes

Versioned routes live under `/api/v1`; `/health` sits outside it so deployment
probes do not track the API version.

| Method | Path                                         | Notes                   |
| ------ | -------------------------------------------- | ----------------------- |
| GET    | `/health`                                    | No auth                 |
| GET    | `/api/v1/scenarios`                          | The caller's scenarios  |
| POST   | `/api/v1/scenarios`                          | 201 with the new record |
| GET    | `/api/v1/scenarios/{id}`                     | 404 if not the caller's |
| GET    | `/api/v1/skill-ratings/{instrument}`         | Caller’s instrument Elo |
| GET    | `/api/v1/skill-ratings/{instrument}/history` | Caller’s rating events  |
| POST   | `/api/v1/matchmaking/queue`                 | Join caller's queue     |
| GET    | `/api/v1/matchmaking/queue`                 | Queue or assigned lobby |
| DELETE | `/api/v1/matchmaking/queue`                 | Ticket-scoped leave     |
| GET    | `/api/v1/multiplayer/{matchId}`             | Participant snapshot    |
| WS     | `/api/v1/multiplayer/{matchId}/socket`      | Authenticated session   |
| GET    | `/api/v1/multiplayer/metrics`               | Admin-only latency data |

## Auth

The frontend signs in with the Firebase Web SDK and sends the ID token as
`Authorization: Bearer <token>`. `app/dependencies.py` verifies it with the
Firebase Admin SDK and injects a `CurrentUser`; inject it into a route with:

```python
from app.dependencies import CurrentUserDep


@router.get("/thing")
def read_thing(user: CurrentUserDep): ...
```

Verification needs credentials — either `GOOGLE_APPLICATION_CREDENTIALS`
pointing at a service account key, or Application Default Credentials from
`gcloud auth application-default login`. To work without either, set
`AUTH_DISABLED=true` and every request is attributed to `AUTH_DEV_UID`.

## Field names

Python is snake_case, the TypeScript interfaces and the Firestore documents are
camelCase. `ApiModel` in `app/schemas.py` bridges the two with an alias
generator, so `author_difficulty` here is `authorDifficulty` on the wire and in
the OpenAPI schema. Subclass it for anything a route accepts or returns, and
write the fields in snake_case:

```python
class ScenarioCreate(ApiModel):
    author_difficulty: int = 1  # clients send authorDifficulty
```

Validation accepts either spelling, so Python callers keep using keyword
arguments. Serialization is the asymmetric half: FastAPI renders responses by
alias, but a bare `model_dump()` returns snake_case — code writing a model to
Firestore wants `model_dump(by_alias=True)`.

## Adding a router

1. New module in `app/routers/`, with `router = APIRouter(prefix=..., tags=[...])`.
2. Request/response models in `app/schemas.py`, subclassing `ApiModel` so the
   wire names match `frontend/src/lib/schema/types.ts` (see Field names).
3. `app.include_router(...)` in `app/main.py`, under `settings.api_prefix`.

## Next

- Replace `_STORE` in `routers/scenarios.py` with Firestore via the Admin SDK.
- Port the remaining shapes from `frontend/src/lib/schema/types.ts`.
- Session/match lifecycle and run-submission routers; call `finalize_match`
  after authoritative scoring to complete a rated versus match.
- Run submission: when a run is created, also increment its scenario's
  `playCount` (`firestore.Increment(1)`, in the same batch as the run). Every
  run counts as a play, accepted or not. Until then,
  `python scripts/seed_leaderboards.py` recounts it from existing runs.
