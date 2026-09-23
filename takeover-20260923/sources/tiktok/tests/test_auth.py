import time
import unittest
from unittest.mock import patch

from tiktok_profit.auth import make_state, validate_state


class AuthStateTests(unittest.TestCase):
    def test_valid_state(self):
        secret = "x" * 32
        state = make_state(secret)
        self.assertTrue(validate_state(state, secret))
        self.assertFalse(validate_state(state, "y" * 32))

    def test_expired_state(self):
        secret = "x" * 32
        with patch("tiktok_profit.auth.time.time", return_value=1_000):
            state = make_state(secret)
        with patch("tiktok_profit.auth.time.time", return_value=2_000):
            self.assertFalse(validate_state(state, secret, max_age_seconds=900))


if __name__ == "__main__":
    unittest.main()
