from __future__ import annotations

import html
import threading
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from .auth import authorization_url, exchange_token, make_state, validate_state
from .config import Settings
from .repository import Repository


def serve_oauth(settings: Settings, repository: Repository) -> str:
    settings.require_api_credentials()
    if not settings.service_id:
        raise ValueError("缺少 TIKTOK_SERVICE_ID")
    if len(settings.state_secret) < 32:
        raise ValueError("TIKTOK_STATE_SECRET 至少需要32个字符")

    redirect = urllib.parse.urlparse(settings.redirect_uri)
    if redirect.scheme not in {"http", "https"}:
        raise ValueError("Redirect URI 必须使用 http 或 https")
    port = redirect.port or 8000
    callback_path = redirect.path or "/"
    state = make_state(settings.state_secret)
    url = authorization_url(settings.service_id, state)

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format, *args):
            return

        def _respond(self, status: int, title: str, message: str) -> None:
            body = f"""<!doctype html><html lang=\"zh-CN\"><meta charset=\"utf-8\">
            <title>{html.escape(title)}</title><style>body{{font-family:-apple-system,sans-serif;max-width:680px;margin:80px auto;padding:24px}}h1{{color:#111}}p{{line-height:1.7}}.ok{{color:#087f5b}}.error{{color:#c92a2a}}</style>
            <h1 class=\"{'ok' if status == 200 else 'error'}\">{html.escape(title)}</h1><p>{html.escape(message)}</p></html>"""
            encoded = body.encode("utf-8")
            self.send_response(status)
            self.send_header("content-type", "text/html; charset=utf-8")
            self.send_header("content-length", str(len(encoded)))
            self.end_headers()
            self.wfile.write(encoded)

        def do_GET(self):
            parsed = urllib.parse.urlparse(self.path)
            if parsed.path != callback_path:
                self._respond(404, "地址不正确", "请使用本程序生成的 TikTok 授权链接。")
                return
            query = urllib.parse.parse_qs(parsed.query)
            print(f"收到 OAuth 回调，参数字段: {sorted(query)}", flush=True)
            authorization_code = (query.get("code") or query.get("auth_code") or [""])[0]
            if query.get("error") or not authorization_code:
                print("OAuth 回调未包含授权码", flush=True)
                self._respond(400, "授权未完成", query.get("error", ["TikTok未返回授权码"])[0])
                threading.Thread(target=self.server.shutdown, daemon=True).start()
                return
            returned_state = query.get("state", [""])[0]
            if returned_state != state or not validate_state(returned_state, settings.state_secret):
                self._respond(400, "安全校验失败", "state 无效或已过期，请重新启动授权流程。")
                threading.Thread(target=self.server.shutdown, daemon=True).start()
                return
            try:
                payload = exchange_token(
                    settings.auth_base,
                    settings.app_key,
                    settings.app_secret,
                    authorization_code,
                )
                data = payload["data"]
                if data.get("user_type") not in (None, 0, "0"):
                    raise RuntimeError("返回的不是卖家授权 Token")
                repository.save_seller(data)
            except Exception as exc:
                print(f"OAuth Token 交换失败: {type(exc).__name__}: {exc}", flush=True)
                self._respond(502, "保存授权失败", str(exc))
            else:
                print("OAuth Token 已保存", flush=True)
                self._respond(200, "TikTok Shop 授权成功", "凭证已经保存，可以关闭此页面并返回 Codex。")
            finally:
                threading.Thread(target=self.server.shutdown, daemon=True).start()

    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    print(f"本地回调服务已启动: {settings.redirect_uri}", flush=True)
    print(f"请打开授权链接:\n{url}", flush=True)
    server.serve_forever()
    server.server_close()
    return url
