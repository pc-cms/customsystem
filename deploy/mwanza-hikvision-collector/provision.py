#!/usr/bin/env python3
"""Run from an approved HAPA root TTY after the Mwanza CMS source is bound."""
import getpass
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import warnings

warnings.filterwarnings("error", category=getpass.GetPassWarning)
STORE = Path("/etc/credstore.encrypted")


def main():
    if os.geteuid() != 0 or not sys.stdin.isatty() or not sys.stderr.isatty():
        raise SystemExit("Use the authorized root terminal on the selected host.")
    os.umask(0o077)
    device_path = STORE / "mwz-hikvision-device.cred"
    cms_path = STORE / "mwz-hikvision-cms.cred"
    if not STORE.is_dir() or device_path.exists() or cms_path.exists():
        raise SystemExit("Protected directory unavailable or Mwanza credentials already exist.")
    serial = input("Verified canonical Mwanza serial: ").strip()
    if not re.fullmatch(r"[A-Za-z0-9_-]*LD7005461", serial):
        raise SystemExit("Unexpected terminal serial.")
    device = {
        "serial": serial, "login": input("Mwanza read-only device login: "),
        "password": getpass.getpass("Mwanza device password: "),
        "test_id": input("Excluded pilot Employee ID: "),
    }
    cms = {
        "site": "hik.mwanza.casinosystem.app", "terminal_serial": serial,
        "first_live_at": input("Approved CMS source cutoff (ISO 8601 with +03:00): "),
        "username": input("Registered mwz- receiver username: "),
        "anon_key": getpass.getpass("CMS publishable/anon key: "),
        "gateway_key": getpass.getpass("Scoped MWZ gateway key: "),
        "device_key": getpass.getpass("Scoped MWZ receiver key: "),
    }
    if not all(device.values()) or not all(cms.values()):
        raise SystemExit("Required input missing.")
    if not re.fullmatch(r"mwz-[a-z0-9_-]{1,40}", cms["username"]) or not all(
        re.fullmatch(r"[a-f0-9]{64}", cms[key]) for key in ("gateway_key", "device_key")
    ):
        raise SystemExit("Invalid scoped receiver values.")
    if not re.fullmatch(r"20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d\+03:00", cms["first_live_at"]):
        raise SystemExit("Invalid EAT cutoff format.")
    created = []
    try:
        for name, target, value in (("device", device_path, device), ("cms", cms_path, cms)):
            with target.open("xb") as output:
                created.append(target)
                subprocess.run(
                    ["/usr/bin/systemd-creds", "encrypt", "--with-key=host", "--name=" + name, "-", "-"],
                    input=json.dumps(value).encode(), stdout=output, stderr=subprocess.DEVNULL, check=True,
                )
    except (OSError, subprocess.CalledProcessError):
        for target in created:
            target.unlink(missing_ok=True)
        raise SystemExit("Credential encryption failed. No services started.") from None
    print("Encrypted Mwanza credentials provisioned. No services started.")


if __name__ == "__main__":
    main()
