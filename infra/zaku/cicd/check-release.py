"""Fail closed unless the approved source SHA has HelpUDoc's required checks."""

import json
import re
import sys
from urllib.parse import urlencode
from urllib.request import Request, urlopen

REQUIRED_CHECKS = ("CI status", "gitleaks")
GITHUB_ACTIONS_APP_ID = 15368


def verify_release(sha: str) -> None:
    if not re.fullmatch(r"[0-9a-f]{40}", sha):
        raise ValueError("Expected a full Git commit SHA.")

    for name in REQUIRED_CHECKS:
        query = urlencode({"check_name": name, "filter": "latest", "per_page": 100})
        request = Request(
            f"https://api.github.com/repos/plc1220/HelpUDoc/commits/{sha}/check-runs?{query}",
            headers={"Accept": "application/vnd.github+json", "User-Agent": "helpudoc-zaku-release"},
        )
        with urlopen(request, timeout=10) as response:
            checks = json.load(response)["check_runs"]
        matching = [
            check for check in checks
            if check["name"] == name
            and check["head_sha"] == sha
            and check["app"]["id"] == GITHUB_ACTIONS_APP_ID
        ]
        if not matching or any(
            check["status"] != "completed" or check["conclusion"] != "success"
            for check in matching
        ):
            raise ValueError(f"{name} must pass for {sha}.")
        print(f"{name} passed for {sha}.")


if __name__ == "__main__":
    verify_release(sys.argv[1])
