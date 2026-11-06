#!/bin/zsh
# macOS Desktop shortcut; the private signing key stays on the issuer computer.
launcher_dir="${0:A:h}"
if ! command -v python3 >/dev/null 2>&1; then
  print -u2 'Python 3 is required on the license issuer computer.'
  result=1
else
  python3 "$launcher_dir/create_karivo_license.py" "$@"
  result=$?
fi
if [[ -t 0 ]]; then
  read '?Press Return to close this window.'
fi
exit "$result"
