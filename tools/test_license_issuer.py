import base64
from datetime import datetime, timezone
import json
import shlex
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

import create_karivo_license as issuer


@unittest.skipUnless(shutil.which("openssl"), "OpenSSL is required for issuer tests")
class LicenseIssuerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.directory = tempfile.TemporaryDirectory()
        cls.root = Path(cls.directory.name)
        cls.private = cls.root / "private.pem"
        cls.public = cls.root / "public.pem"
        cls.openssl = shutil.which("openssl")
        subprocess.run([cls.openssl, "genpkey", "-algorithm", "RSA", "-pkeyopt", "rsa_keygen_bits:2048", "-out", str(cls.private)], capture_output=True, check=True)
        public = subprocess.run([cls.openssl, "pkey", "-in", str(cls.private), "-pubout"], capture_output=True, check=True)
        cls.public.write_bytes(public.stdout)

    @classmethod
    def tearDownClass(cls):
        cls.directory.cleanup()

    def test_calendar_year_clamps_february_29(self):
        start = datetime(2028, 2, 29, 12, 30, tzinfo=timezone.utc)
        self.assertEqual(issuer.add_one_year(start), datetime(2029, 2, 28, 12, 30, tzinfo=timezone.utc))

    def test_parse_start_requires_timezone_and_normalizes_offsets(self):
        now = datetime(2026, 11, 4, 12, tzinfo=timezone.utc)
        self.assertEqual(issuer.parse_start("2026-11-04T17:30:00+05:30", now), now)
        self.assertEqual(issuer.parse_start("2026-11-04", now).hour, 0)
        with self.assertRaises(ValueError):
            issuer.parse_start("2026-11-04T12:00:00", now)

    def test_signed_license_verifies_and_never_overwrites_an_existing_file(self):
        output = self.root / "issued.karivo-license.json"
        start = datetime.now(timezone.utc).replace(microsecond=0)
        payload = issuer.issue("KARIVO-" + "a" * 64, "श्री Bullion", start, self.private, self.public, output, self.openssl)
        envelope = json.loads(output.read_text())
        decoded = base64.b64decode(envelope["payload"])
        signature = self.root / "signature.bin"
        signature.write_bytes(base64.b64decode(envelope["signature"]))
        verified = subprocess.run([self.openssl, "dgst", "-sha256", "-verify", str(self.public), "-signature", str(signature), "-sigopt", "rsa_padding_mode:pss", "-sigopt", "rsa_pss_saltlen:32"], input=decoded, capture_output=True)
        self.assertEqual(verified.returncode, 0)
        self.assertEqual(json.loads(decoded)["customerName"], "श्री Bullion")
        self.assertEqual(payload["expiresAtUtc"], issuer.utc_text(issuer.add_one_year(start)))
        original = output.read_bytes()
        with self.assertRaises(FileExistsError):
            issuer.issue("KARIVO-" + "a" * 64, "Another customer", start, self.private, self.public, output, self.openssl)
        self.assertEqual(output.read_bytes(), original)

    def test_rejects_foreign_or_malformed_activation_requests(self):
        request = self.root / "request.json"
        for data in (["invalid"], {"product": "HisabPro", "schemaVersion": 1}, {"product": "karivo", "schemaVersion": 1, "installationId": 123}):
            request.write_text(json.dumps(data))
            with self.assertRaises(ValueError):
                issuer.read_request(request)

    def test_rejects_wrong_key_before_creating_output(self):
        bad_public = self.root / "different-public.pem"
        bad_public.write_text("-----BEGIN PUBLIC KEY-----\nYWJj\n-----END PUBLIC KEY-----\n")
        output = self.root / "rejected.karivo-license.json"
        with self.assertRaises(ValueError):
            issuer.issue("KARIVO-" + "a" * 64, "Customer", datetime.now(timezone.utc), self.private, bad_public, output, self.openssl)
        self.assertFalse(output.exists())

    def test_accepts_paths_pasted_or_dragged_from_finder(self):
        path = self.root / "Karivo request with spaces.json"
        path.write_text('{"product":"karivo","schemaVersion":1,"installationId":"KARIVO-' + 'a' * 64 + '"}')
        for value in (str(path), shlex.quote(str(path)), str(path).replace(" ", "\\ ")):
            self.assertEqual(issuer.input_path(value), path)
            self.assertEqual(issuer.read_request(issuer.input_path(value)), "KARIVO-" + "a" * 64)

    def test_rejects_invalid_ids_and_control_characters(self):
        for computer_id, customer in (("other-id", "Customer"), ("KARIVO-" + "a" * 64, "bad\u0085name")):
            with self.assertRaises(ValueError):
                issuer.issue(computer_id, customer, datetime.now(timezone.utc), self.private, self.public, self.root / "invalid.json", self.openssl)


if __name__ == "__main__":
    unittest.main()
