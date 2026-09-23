import json
import tempfile
import unittest
import urllib.parse
from pathlib import Path
from unittest.mock import patch

from tiktok_profit.client import TikTokShopClient
from tiktok_profit.signing import generate_sign


class _Response:
    def __init__(self, payload):
        self._body = json.dumps(payload).encode("utf-8")

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, traceback):
        return False

    def read(self):
        return self._body


class TikTokShopClientTests(unittest.TestCase):
    def test_upload_product_image_signs_query_and_builds_multipart_body(self):
        image_bytes = b"\xff\xd8product-image-bytes\xff\xd9"
        client = TikTokShopClient(
            "app-key",
            "app-secret",
            "access-token",
            "https://open-api.example.test",
        )

        with tempfile.TemporaryDirectory() as directory:
            image_path = Path(directory) / "product.jpg"
            image_path.write_bytes(image_bytes)
            with (
                patch("tiktok_profit.client.time.time", return_value=1_700_000_000),
                patch("tiktok_profit.client.secrets.token_hex", return_value="fixed"),
                patch(
                    "tiktok_profit.client.urllib.request.urlopen",
                    return_value=_Response(
                        {"code": 0, "data": {"uri": "image-uri", "url": "image-url"}}
                    ),
                ) as urlopen,
            ):
                payload = client.upload_product_image(image_path)

        self.assertEqual(payload["data"]["uri"], "image-uri")
        request = urlopen.call_args.args[0]
        self.assertEqual(urlopen.call_args.kwargs, {"timeout": 45})
        self.assertEqual(request.method, "POST")
        parsed_url = urllib.parse.urlsplit(request.full_url)
        self.assertEqual(parsed_url.path, "/product/202309/images/upload")
        query = {
            key: values[0]
            for key, values in urllib.parse.parse_qs(parsed_url.query).items()
        }
        self.assertEqual(query["app_key"], "app-key")
        self.assertEqual(query["timestamp"], "1700000000")
        self.assertNotIn("access_token", query)

        content_type = request.get_header("Content-type")
        self.assertEqual(
            content_type,
            "multipart/form-data; boundary=TikTokShopBoundaryfixed",
        )
        self.assertEqual(request.get_header("X-tts-access-token"), "access-token")
        expected_sign = generate_sign(
            parsed_url.path,
            {"app_key": "app-key", "timestamp": 1_700_000_000},
            "app-secret",
            request.data,
            content_type=content_type,
        )
        self.assertEqual(query["sign"], expected_sign)
        self.assertIn(
            b'Content-Disposition: form-data; name="use_case"\r\n\r\nMAIN_IMAGE\r\n',
            request.data,
        )
        self.assertIn(
            b'Content-Disposition: form-data; name="data"; filename="product.jpg"',
            request.data,
        )
        self.assertIn(b"Content-Type: image/jpeg\r\n\r\n" + image_bytes, request.data)


if __name__ == "__main__":
    unittest.main()
