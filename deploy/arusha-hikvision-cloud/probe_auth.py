"""Verify the deployed Arusha Hikvision route without sending event data."""

import argparse
import base64
from getpass import GetPassWarning, getpass
import json
import re
import sys
import warnings
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, Request, build_opener

ROUTE = "https://hik.arusha.casinosystem.app/api/hikvision/events"
ORIGIN = "https://rpehngjvwcnipvkouluu.supabase.co/functions/v1/hikvision-events?forceFunctionRegion=eu-central-1"
REGION = "eu-central-1"
USERNAME = "aru-hikvision"


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def post(target, fixture_password=None):
    headers = {"Content-Type": "application/json", "User-Agent": "Arusha-CMS-Auth-Verification/1.0"}
    if fixture_password is not None:
        credentials = base64.b64encode(f"{USERNAME}:{fixture_password}".encode("ascii")).decode("ascii")
        headers["Authorization"] = "Basic " + credentials

    try:
        response = build_opener(NoRedirect()).open(
            Request(target, data=b"", headers=headers, method="POST"), timeout=10,
        )
    except HTTPError as error:
        response = error
    with response:
        return {
            "status": response.status,
            "empty": not bool(response.read(1)),
            "execution": bool(response.headers.get("x-deno-execution-id")),
            "edge_region": response.headers.get("x-sb-edge-region"),
            "basic_challenge": response.headers.get("WWW-Authenticate", "").startswith("Basic "),
        }


def route_ready(result, status):
    return result["status"] == status and result["empty"] and result["execution"] and result["edge_region"] == REGION


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--synthetic-basic", action="store_true",
                        help="Use an approved temporary synthetic password only against the exact CMS origin")
    args = parser.parse_args()
    try:
        if args.synthetic_basic:
            # Abort if the terminal cannot mask input. The password never goes into process arguments.
            with warnings.catch_warnings():
                warnings.simplefilter("error", GetPassWarning)
                password = getpass("Temporary synthetic Basic password: ")
            if not re.fullmatch(r"[A-Za-z0-9_-]{20,96}", password):
                print("Invalid fixture password format", file=sys.stderr)
                return 1
            missing = post(ORIGIN)
            correct_empty = post(ORIGIN, password)
            print(json.dumps({"without_credentials": missing, "correct_synthetic_empty": correct_empty}))
            return 0 if route_ready(missing, 401) and missing["basic_challenge"] and route_ready(correct_empty, 400) else 1

        locked = post(ROUTE)
        rejected_auth = post(ROUTE, "public-invalid-probe-marker")
        print(json.dumps({"locked_empty": locked, "fixture_auth_at_worker": rejected_auth}))
        return 0 if route_ready(locked, 503) and rejected_auth["status"] == 403 and rejected_auth["empty"] else 1
    except (OSError, ValueError, GetPassWarning):
        print("Probe could not complete over HTTPS", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
