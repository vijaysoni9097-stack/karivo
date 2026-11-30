#!/usr/bin/env python3
"""Issue one-year, offline Karivo licenses. Requires Python 3.9+ and OpenSSL.

The protected private key stays on the issuer's computer. Only the generated
license JSON belongs on a customer's pendrive. No network requests are made.
"""
from __future__ import annotations

import argparse
import base64
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import subprocess
import sys
import unicodedata
import uuid

PROJECT = Path(__file__).resolve().parent.parent
PUBLIC_KEY = PROJECT / "src-tauri/licensing/public_key.pem"
DEFAULT_KEY = Path.home() / ".config/hisabpro-license-signing/private.pem"


def input_path(value: str) -> Path:
    """Accept pasted paths and Finder paths dragged into a Terminal prompt."""
    value = value.strip()
    direct = Path(value).expanduser()
    if direct.exists():
        return direct
    if os.name == "nt":
        return Path(value.strip('"')).expanduser()
    parts = shlex.split(value)
    if len(parts) == 1:
        return Path(parts[0]).expanduser()
    return direct


def add_one_year(start: datetime) -> datetime:
    try:
        return start.replace(year=start.year + 1)
    except ValueError:
        return start.replace(year=start.year + 1, day=28)


def utc_text(value: datetime) -> str:
    return value.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def parse_start(value: str, now: datetime) -> datetime:
    if not value.strip():
        return now.replace(microsecond=0)
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        return datetime.fromisoformat(value).replace(tzinfo=timezone.utc)
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        raise ValueError("Include Z or a UTC offset in a start timestamp.")
    return parsed.astimezone(timezone.utc).replace(microsecond=0)


def read_request(path: Path) -> str:
    if path.stat().st_size > 8192:
        raise ValueError("The activation request is too large.")
    request = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(request,dict) or request.get("product") != "karivo" or request.get("schemaVersion") != 1:
        raise ValueError("Choose an activation request exported by Karivo.")
    installation_id=request.get("installationId", "")
    if not isinstance(installation_id,str):
        raise ValueError("The request's computer ID is invalid.")
    return installation_id


def public_der(pem: bytes) -> bytes:
    lines = [line for line in pem.splitlines() if not line.startswith(b"-----")]
    return base64.b64decode(b"".join(lines), validate=True)


def run_openssl(openssl: str, arguments: list[str], payload: bytes | None = None) -> bytes:
    result = subprocess.run([openssl, *arguments], input=payload, capture_output=True, check=False)
    if result.returncode:
        # Never print key contents or complete cryptographic command output.
        raise ValueError("OpenSSL could not read or sign with this private key. Check its path and permissions.")
    return result.stdout


def issue(installation_id: str, customer: str, start: datetime, private_key: Path,
          public_key: Path, output: Path, openssl: str, now: datetime | None = None) -> dict:
    now = (now or datetime.now(timezone.utc)).replace(microsecond=0)
    if not re.fullmatch(r"KARIVO-[0-9a-f]{64}", installation_id):
        raise ValueError("Paste the complete Karivo computer ID, or use an exported activation request.")
    customer = customer.strip()
    if not customer or len(customer) > 100 or any(unicodedata.category(char)=="Cc" for char in customer):
        raise ValueError("Enter a customer/business name of 1–100 characters without control characters.")
    expires = add_one_year(start)
    if expires <= now:
        raise ValueError("The calculated expiry is in the past.")
    if not private_key.is_file() or not public_key.is_file():
        raise ValueError("Signing or public verification key not found. Set --key / --public-key to their paths.")
    derived = run_openssl(openssl, ["pkey", "-in", str(private_key), "-pubout"])
    if public_der(derived) != public_der(public_key.read_bytes()):
        raise ValueError("This private key does not match Karivo's bundled verification key. No license was created.")
    payload = {
        "schemaVersion": 1, "product": "karivo", "licenseId": str(uuid.uuid4()),
        "customerName": customer, "installationId": installation_id,
        "issuedAtUtc": utc_text(now), "validFromUtc": utc_text(start),
        "expiresAtUtc": utc_text(expires),
    }
    encoded = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    signature = run_openssl(openssl, ["dgst", "-sha256", "-sign", str(private_key),
        "-sigopt", "rsa_padding_mode:pss", "-sigopt", "rsa_pss_saltlen:32"], encoded)
    envelope = {"payload": base64.b64encode(encoded).decode("ascii"),
                "signature": base64.b64encode(signature).decode("ascii")}
    if not output.parent.is_dir():
        raise ValueError("Choose an existing output folder or mounted pendrive.")
    # Exclusive creation prevents accidentally replacing another customer's file.
    descriptor = os.open(output, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8") as target:
            json.dump(envelope, target, indent=2, ensure_ascii=False)
            target.write("\n")
            target.flush()
            os.fsync(target.fileno())
    except BaseException:
        output.unlink(missing_ok=True)
        raise
    return payload


def main(argv: list[str] | None = None) -> int:
    # Redirected Windows consoles may use an ANSI codec. Reporting a Unicode
    # customer must not turn a successfully saved licence into a false failure.
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(errors="backslashreplace")
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group()
    source.add_argument("--request", type=Path, help="Activation request JSON exported from the customer app")
    source.add_argument("--installation-id", help="Computer ID displayed by the customer app")
    parser.add_argument("--customer", help="Customer/business name")
    parser.add_argument("--starts-at", help="UTC timestamp, or YYYY-MM-DD (midnight UTC); default: now")
    parser.add_argument("--key", type=Path, default=Path(os.environ.get("KARIVO_SIGNING_KEY", DEFAULT_KEY)))
    parser.add_argument("--public-key", type=Path, default=PUBLIC_KEY)
    parser.add_argument("--output", type=Path, help="New .karivo-license.json file, usually on your pendrive")
    parser.add_argument("--openssl", default=shutil.which("openssl"), help="OpenSSL executable path")
    args = parser.parse_args(argv)
    interactive = not args.request and not args.installation_id and not args.customer
    try:
        if not args.openssl:
            raise ValueError("OpenSSL is required on the issuer computer. Customer computers do not need Python or OpenSSL.")
        request = args.request
        installation_id = args.installation_id
        if interactive:
            print("KARIVO · One-year offline license generator")
            print("Use the computer ID or activation request from Karivo. HisabPro licenses cannot activate Karivo.")
            answer = input("Activation request file path, or paste the KARIVO- computer ID: ").strip()
            if answer.startswith("KARIVO-"):
                installation_id = answer
            else:
                request = input_path(answer)
        if request:
            installation_id = read_request(request.expanduser())
        customer = args.customer or (input("Customer/business name: ").strip() if interactive else "")
        start_text = args.starts_at
        if interactive and start_text is None:
            start_text = input("License start (UTC timestamp or YYYY-MM-DD) [now; future files activate on/after their start date]: ").strip()
        now = datetime.now(timezone.utc).replace(microsecond=0)
        start = parse_start(start_text or "", now)
        output = args.output
        if output is None:
            folder = Path.home() / "Desktop"
            if not folder.is_dir():
                folder = Path.cwd()
            default = folder / f"Karivo-{uuid.uuid4().hex[:8]}.karivo-license.json"
            if interactive:
                value = input(f"Output file path (on pendrive or Desktop) [{default}]: ").strip()
                output = input_path(value) if value else default
            else:
                output = default
        payload = issue(installation_id or "", customer, start, args.key.expanduser(),
                        args.public_key.expanduser(), output.expanduser(), args.openssl, now)
        print(f"Created: {output}")
        print(f"Customer: {payload['customerName']}")
        print(f"License starts: {payload['validFromUtc']}")
        print(f"License expires: {payload['expiresAtUtc']} (exclusive)")
        print("Copy only this license file to the pendrive, then import it in the customer's Karivo app.")
        return 0
    except (ValueError, OSError, json.JSONDecodeError, EOFError) as error:
        print(f"License not created: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
