"""The one exception the sheet music reader raises: a message fit to show the uploader."""

SUGGESTION = "Try a clearer, straight-on scan of printed music, or import MusicXML instead."


class OmrError(Exception):
    """An upload the reader can't use. `str(error)` is written for the person who uploaded it."""
