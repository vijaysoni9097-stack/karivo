#!/usr/bin/env python3
"""Companion Desktop launcher for Karivo's offline license issuer."""
import os
from pathlib import Path
import runpy
import sys

repository = Path(os.environ.get("KARIVO_REPO", str(Path.home() / "git/karivo"))).expanduser()
script = repository / "tools/create_karivo_license.py"
if not script.is_file():
    print("Karivo's license tool was not found. Set KARIVO_REPO to the Karivo project folder.", file=sys.stderr)
    raise SystemExit(1)
runpy.run_path(str(script), run_name="__main__")
