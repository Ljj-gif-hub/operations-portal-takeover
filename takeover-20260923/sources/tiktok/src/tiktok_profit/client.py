from __future__ import annotations

import json
import mimetypes
import secrets
import subprocess
import time
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Iterator, Mapping
from pathlib import Path
from typing import Any

from .signing import canonical_json, generate_sign


class TikTokAPIError(RuntimeError):
    def __init__(self, message: str, *, code: int | str | None = None, request_id: str | None = None):
        super().__init__(message)
        self.code = code
        self.request_id = request_id


class TikTokShopClient:
    def __init__(self, app_key: str, app_secret: str, access_token: str, base_url: str):
        self.app_key = app_key
        self.app_secret = app_secret
        self.access_token = access_token
        self.base_url = base_url.rstrip("/")

    def request(self, method: str, path: str, *, params: Mapping[str, Any] | None = None, body: Any | None = None) -> dict[str, Any]:
        query = {k: v for k, v in (params or {}).items() if v is not None}
        query.update(app_key=self.app_key, timestamp=int(time.time()))
        query["sign"] = generate_sign(path, query, self.app_secret, body)
        url = f"{self.base_url}{path}?{urllib.parse.urlencode(query)}"
        data = canonical_json(body).encode() if body is not None else None
        request = urllib.request.Request(
            url,
            data=data,
            method=method.upper(),
            headers={"content-type": "application/json", "x-tts-access-token": self.access_token},
        )
        try:
            with urllib.request.urlopen(request, timeout=45) as response:
                payload = json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            response_body = exc.read().decode("utf-8", errors="replace")
            raise TikTokAPIError(f"TikTok HTTP {exc.code}", code=exc.code) from None
        except urllib.error.URLError as exc:
            # The macOS system Python occasionally receives an SSL EOF from
            # TikTok while curl can establish the same HTTPS connection.  For
            # read-only calls, use curl as a transport fallback.  The token is
            # supplied via stdin (not command-line arguments or logs).
            if method.upper() != "GET" or body is not None:
                raise TikTokAPIError("TikTok network request failed") from None
            config = "\n".join(
                [
                    f'url = "{url}"',
                    'request = "GET"',
                    'header = "content-type: application/json"',
                    f'header = "x-tts-access-token: {self.access_token}"',
                    'max-time = 45',
                    'silent',
                    'show-error',
                ]
            )
            try:
                result = subprocess.run(
                    ["curl", "--config", "-"],
                    input=config,
                    text=True,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                    timeout=50,
                    check=False,
                )
                if result.returncode:
                    raise RuntimeError(result.stderr.strip() or f"curl exited {result.returncode}")
                payload = json.loads(result.stdout)
            except Exception as fallback_exc:
                raise TikTokAPIError(
                    "TikTok network request and curl fallback failed"
                ) from None
        if payload.get("code") not in (None, 0, "0"):
            raise TikTokAPIError("TikTok API error", code=payload.get("code"), request_id=payload.get("request_id"))
        return payload

    def paginate(self, path: str, *, params: Mapping[str, Any] | None = None, items_key: str, page_size: int = 50) -> Iterator[tuple[list[dict[str, Any]], dict[str, Any]]]:
        page_token: str | None = None
        while True:
            page_params = dict(params or {})
            page_params.update(page_size=page_size, page_token=page_token)
            payload = self.request("GET", path, params=page_params)
            data = payload.get("data") or {}
            items = data.get(items_key) or []
            yield items, payload
            next_token = data.get("next_page_token")
            if not next_token or next_token == page_token:
                break
            page_token = next_token

    def authorized_shops(self) -> dict[str, Any]:
        return self.request("GET", "/authorization/202309/shops")

    def upload_product_image(
        self,
        file_path: str | Path,
        use_case: str = "MAIN_IMAGE",
    ) -> dict[str, Any]:
        """Upload a local image to TikTok Shop's product image store."""
        image_path = Path(file_path)
        if not image_path.is_file():
            raise FileNotFoundError(image_path)

        filename = image_path.name
        if "\r" in filename or "\n" in filename:
            raise ValueError("图片文件名不能包含换行符")
        escaped_filename = filename.replace("\\", "\\\\").replace('"', '\\"')
        boundary = f"TikTokShopBoundary{secrets.token_hex(16)}"
        content_type = f"multipart/form-data; boundary={boundary}"
        image_content_type = mimetypes.guess_type(filename)[0] or "application/octet-stream"
        image_bytes = image_path.read_bytes()
        body = b"".join(
            [
                f"--{boundary}\r\n".encode("ascii"),
                b'Content-Disposition: form-data; name="use_case"\r\n\r\n',
                use_case.encode("utf-8"),
                b"\r\n",
                f"--{boundary}\r\n".encode("ascii"),
                (
                    'Content-Disposition: form-data; name="data"; '
                    f'filename="{escaped_filename}"\r\n'
                ).encode("utf-8"),
                f"Content-Type: {image_content_type}\r\n\r\n".encode("ascii"),
                image_bytes,
                b"\r\n",
                f"--{boundary}--\r\n".encode("ascii"),
            ]
        )

        path = "/product/202309/images/upload"
        query: dict[str, Any] = {
            "app_key": self.app_key,
            "timestamp": int(time.time()),
        }
        query["sign"] = generate_sign(
            path,
            query,
            self.app_secret,
            body,
            content_type=content_type,
        )
        url = f"{self.base_url}{path}?{urllib.parse.urlencode(query)}"
        request = urllib.request.Request(
            url,
            data=body,
            method="POST",
            headers={
                "content-type": content_type,
                "x-tts-access-token": self.access_token,
            },
        )

        try:
            with urllib.request.urlopen(request, timeout=45) as response:
                response_body = response.read()
        except urllib.error.HTTPError as exc:
            response_text = exc.read().decode("utf-8", errors="replace")
            safe_text = self._redact_access_token(response_text)
            detail = f": {safe_text[:500]}" if safe_text else ""
            raise TikTokAPIError(f"TikTok HTTP {exc.code}{detail}") from None
        except urllib.error.URLError as exc:
            reason = self._redact_access_token(str(exc.reason))
            raise TikTokAPIError(f"TikTok网络请求失败: {reason}") from None

        try:
            payload = json.loads(response_body.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise TikTokAPIError("TikTok返回了无效的 JSON 响应") from exc
        if not isinstance(payload, dict):
            raise TikTokAPIError("TikTok返回了无效的 API 响应")
        if payload.get("code") not in (None, 0, "0"):
            message = self._redact_access_token(
                str(payload.get("message") or "TikTok API错误")
            )
            raise TikTokAPIError(
                message,
                code=payload.get("code"),
                request_id=payload.get("request_id"),
            )
        return payload

    def _redact_access_token(self, text: str) -> str:
        if not self.access_token:
            return text
        return text.replace(self.access_token, "[REDACTED]")
