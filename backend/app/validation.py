"""turn FastAPI validation errors into message that tells use what was wrong"""


import re

from fastapi import Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

GENERIC = "Some of the information sent is invalid. Please check it and try again."
UNREADABLE = "The request couldn't be read. Please try again"


def field_label(loc: tuple) -> str | None:
    names = [str(part) for part in loc[1:] if not isinstance(part, int)]
    if not names:
        return None
    words = re.sub(r"(?<=[a-z0-9])(?=[A-Z])", " ", names[-1]).replace("_", " ")
    return words.lower().capitalize()

def describe(error: dict) -> str:
    """one pydantic error as a sentence"""
    kind = error.get("type","")
    ctx = error.get("ctx", {})
    if kind == "json_invalid":
        return UNREADABLE
    label = field_label(tuple(error.get("loc", ())))
    if label is None:
        return GENERIC

    if kind == "missing":
        return f"{label} is required."
    if kind == "string_too_short":
        if ctx.get("min_length") == 1:
            return f"{label} can't be empty."
        return f"{label} must be at least {ctx['min_length']} characters."
    if kind == "string_too_long":
        return f"{label} must be at most {ctx['max_length']} characters."
    if kind == "too_short":
        return f"{label} needs at least {ctx['min_length']} items."
    if kind == "too_long":
        return f"{label} can have at most {ctx['max_length']} items."
    if kind in ("greater_than_equal", "greater_than"):
        return f"{label} must be at least {ctx.get('ge', ctx.get('gt'))}."
    if kind in ("less_than_equal", "less_than"):
        return f"{label} must be at most {ctx.get('le', ctx.get('lt'))}."
    if kind in ("enum", "literal_error"):
        return f"{label} isn't one of the allowed choices."
    return f"{label}: {error.get('msg', 'is not valid')}."



async def validation_error_handler(_request: Request, exc: RequestValidationError) -> JSONResponse:
    errors = exc.errors()
    return JSONResponse(
        status_code=422,
        content={
            "detail": describe(errors[0]) if errors else GENERIC,
            "errors": jsonable_encoder(errors),
        },
    )