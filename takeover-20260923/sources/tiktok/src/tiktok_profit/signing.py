from __future__ import annotations

import hashlib
import hmac
import json
from collections.abc import Mapping
from typing import Any


EXCLUDED_SIGN_KEYS = {"sign", "access_token"}


def canonical_json(body: Any) -> str:
    return json.dumps(body, ensure_ascii=False, separators=(",", ":"))


def generate_sign(
    path: str,
    query: Mapping[str, Any],
    app_secret: str,
    body: Any | None = None,
    content_type: str = "application/json",
) -> str:
    pairs = "".join(
        f"{key}{query[key]}"
        for key in sorted(query)
        if key not in EXCLUDED_SIGN_KEYS and query[key] is not None
    )
    message = f"{path}{pairs}"
    if body is not None and not content_type.lower().startswith("multipart/form-data"):
        message += canonical_json(body)
    wrapped = f"{app_secret}{message}{app_secret}"
    return hmac.new(app_secret.encode(), wrapped.encode(), hashlib.sha256).hexdigest()

