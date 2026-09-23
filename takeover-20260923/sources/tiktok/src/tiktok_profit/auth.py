from __future__ import annotations

import hashlib
import hmac
import json
import secrets
import time
import urllib.parse
import urllib.request
from typing import Any


def make_state(secret: str) -> str:
    nonce = secrets.token_urlsafe(20)
    timestamp = str(int(time.time()))
    signature = hmac.new(secret.encode(), f"{nonce}.{timestamp}".encode(), hashlib.sha256).hexdigest()
    return f"{nonce}.{timestamp}.{signature}"


def validate_state(state: str, secret: str, max_age_seconds: int = 900) -> bool:
    try:
        nonce, timestamp, supplied_signature = state.rsplit(".", 2)
        issued_at = int(timestamp)
    except (TypeError, ValueError):
        return False
    if issued_at > int(time.time()) + 30 or int(time.time()) - issued_at > max_age_seconds:
        return False
    expected_signature = hmac.new(
        secret.encode(), f"{nonce}.{timestamp}".encode(), hashlib.sha256
    ).hexdigest()
    return hmac.compare_digest(supplied_signature, expected_signature)


def authorization_url(service_id: str, state: str) -> str:
    return "https://services.us.tiktokshop.com/open/authorize?" + urllib.parse.urlencode(
        {"service_id": service_id, "state": state}
    )


def _auth_get(auth_base: str, path: str, params: dict[str, str]) -> dict[str, Any]:
    url = f"{auth_base}{path}?{urllib.parse.urlencode(params)}"
    with urllib.request.urlopen(url, timeout=45) as response:
        payload = json.loads(response.read().decode("utf-8"))
    if payload.get("code") not in (0, "0"):
        raise RuntimeError(f"TikTok授权失败: {payload.get('message', payload)}")
    return payload


def exchange_token(auth_base: str, app_key: str, app_secret: str, auth_code: str) -> dict[str, Any]:
    return _auth_get(auth_base, "/api/v2/token/get", {"app_key": app_key, "app_secret": app_secret, "auth_code": auth_code, "grant_type": "authorized_code"})


def refresh_token(auth_base: str, app_key: str, app_secret: str, token: str) -> dict[str, Any]:
    return _auth_get(auth_base, "/api/v2/token/refresh", {"app_key": app_key, "app_secret": app_secret, "refresh_token": token, "grant_type": "refresh_token"})
