import unittest

from tiktok_profit.signing import canonical_json, generate_sign


class SigningTests(unittest.TestCase):
    def test_official_signature_example(self):
        self.assertEqual(
            generate_sign(
                "/authorization/202309/shops",
                {"app_key": "29a39d", "timestamp": 1623812664},
                "e59af819cc",
            ),
            "b596b73e0cc6de07ac26f036364178ab16b0a907af13d43f0a0cd2345f582dc8",
        )

    def test_sign_excludes_sign_and_access_token(self):
        base = generate_sign("/x", {"a": 1}, "secret")
        self.assertEqual(
            base,
            generate_sign(
                "/x",
                {"a": 1, "sign": "ignored", "access_token": "ignored"},
                "secret",
            ),
        )

    def test_canonical_json_is_compact(self):
        self.assertEqual(canonical_json({"b": 2, "a": "中"}), '{"b":2,"a":"中"}')


if __name__ == "__main__":
    unittest.main()
