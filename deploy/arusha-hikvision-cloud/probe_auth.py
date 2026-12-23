"""Verify a Hikvision route without sending event data."""

import argparse
import base64
from getpass import GetPassWarning, getpass
import json
import re
import sys
import warnings
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, Request, build_opener

SITES = ("arusha", "dodoma", "mbeya", "mwanza")
REGION = "eu-central-1"


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def post(target, username=None, fixture_password=None):
    headers = {"Content-Type": "application/json", "User-Agent": "Arusha-CMS-Auth-Verification/1.0"}
    if fixture_password is not None:
        credentials = base64.b64encode(f"{username}:{fixture_password}".encode("ascii")).decode("ascii")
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


def route_ready(result, status, region):
    return result["status"] == status and result["empty"] and result["execution"] and result["edge_region"] == region


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--site", choices=SITES, default="arusha")
    parser.add_argument("--region", default=REGION, help="Approved origin execution region")
    parser.add_argument("--username", help="Temporary synthetic device username in auth-only mode")
    parser.add_argument("--synthetic-basic", action="store_true",
                        help="Check a configured auth-only route with a temporary password")
    args = parser.parse_args()
    if args.synthetic_basic and not re.fullmatch(r"[a-z0-9][a-z0-9_-]{2,47}", args.username or ""):
        parser.error("--synthetic-basic needs a valid temporary --username")
    route = f"https://hik.{args.site}.casinosystem.app/api/hikvision/events"
    try:
        if args.synthetic_basic:
            # Abort if the terminal cannot mask input. The password never goes into process arguments.
            with warnings.catch_warnings():
                warnings.simplefilter("error", GetPassWarning)
                password = getpass("Temporary synthetic Basic password: ")
            firmware_password = args.site == "arusha" and re.fullmatch(r"[A-Za-z0-9]{16}", password)
            if not firmware_password and not re.fullmatch(r"[A-Za-z0-9_-]{20,96}", password):
                print("Invalid fixture password format", file=sys.stderr)
                return 1
            missing = post(route)
            correct_empty = post(route, args.username, password)
            print(json.dumps({"without_credentials": missing, "correct_synthetic_empty": correct_empty}))
            return 0 if missing["status"] == 401 and missing["basic_challenge"] and route_ready(
                correct_empty, 204, args.region
            ) else 1

        locked = post(route)
        rejected_auth = post(route, "probe-device", "public-invalid-probe-marker")
        print(json.dumps({"locked_empty": locked, "fixture_auth_at_worker": rejected_auth}))
        return 0 if route_ready(locked, 503, args.region) and rejected_auth["status"] == 403 and rejected_auth["empty"] else 1
    except (OSError, ValueError, GetPassWarning):
        print("Probe could not complete over HTTPS", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
