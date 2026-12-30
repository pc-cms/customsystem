#!/usr/bin/env python3
"""Separate Mwanza poller. No device writes or Arusha credentials/state."""
import argparse
import json
import os
from pathlib import Path
import re
import runpy
from datetime import datetime, timedelta
import ssl
import sys
import time
from urllib.error import HTTPError, URLError
from urllib.request import HTTPPasswordMgrWithDefaultRealm, HTTPSHandler, ProxyHandler, build_opener, Request

SHARED = Path(__file__).resolve().parent.parent / "arusha-hikvision-collector"
DELIVERY = runpy.run_path(str(SHARED / "direct_delivery.py"))
BASE = DELIVERY["BASE"]
CollectorError = BASE["CollectorError"]
DeliveryError = DELIVERY["DeliveryError"]
DEVICE_HOST = "10.2.8.152"
DEVICE_ORIGIN = "https://" + DEVICE_HOST
PIN = "39c3109ba9c52839d575afcf3940e75c3875ad433bd032767d884f1b6eb053c8"
CMS_SITE = "hik.mwanza.casinosystem.app"
CMS_RPC = DELIVERY["HARDCODED_ORIGIN"] + "/rest/v1/rpc/cms_hikvision_push"


class MwanzaHTTPS(HTTPSHandler):
    def __init__(self):
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        context.check_hostname = False
        context.verify_mode = ssl.CERT_NONE
        context.minimum_version = ssl.TLSVersion.TLSv1_2
        super().__init__(context=context)

    def https_open(self, request):
        if request.host != DEVICE_HOST:
            raise CollectorError("mwz_unexpected_device_origin")
        # Uses the same established exact DER pin enforcement as the Arusha collector.
        # The connection checks the pin before any HTTP request or Digest credentials.
        return self.do_open(
            lambda host, **kwargs: BASE["PinnedConnection"](host, pin=PIN, **kwargs),
            request, context=self._context,
        )


class Device(BASE["Device"]):
    def __init__(self, config):
        self.config = config
        if not re.fullmatch(r"[A-Za-z0-9_-]*LD7005461", config.get("serial", "")):
            raise CollectorError("mwz_exact_device_serial_required")
        if not all(isinstance(config.get(k), str) and config[k] for k in ("login", "password", "test_id")):
            raise CollectorError("mwz_device_credential_or_pilot_missing")
        passwords = HTTPPasswordMgrWithDefaultRealm()
        passwords.add_password(None, DEVICE_ORIGIN, config["login"], config["password"])
        self.http = build_opener(ProxyHandler({}), MwanzaHTTPS(), BASE["NoRedirect"](), BASE["SingleChallengeDigest"](passwords))

    def _read(self, path, body=None):
        if path not in ("/ISAPI/System/deviceInfo", "/ISAPI/AccessControl/AcsEvent?format=json"):
            raise CollectorError("mwz_unexpected_device_path")
        headers = {"Accept": "application/json, application/xml"}
        if body is not None:
            headers["Content-Type"] = "application/json"
            body = json.dumps(body, separators=(",", ":")).encode()
        req = Request(DEVICE_ORIGIN + path, data=body, headers=headers)
        try:
            with self.http.open(req, timeout=8) as response:
                payload = response.read(BASE["MAX_BODY"] + 1)
        except HTTPError as error:
            raise CollectorError(f"mwz_device_http_{error.code}") from None
        except (URLError, OSError):
            raise CollectorError("mwz_device_connection_failed") from None
        if len(payload) > BASE["MAX_BODY"]:
            raise CollectorError("mwz_device_response_too_large")
        return payload


class Cms:
    def __init__(self, config):
        if config.get("site") != CMS_SITE or not re.fullmatch(r"mwz-[a-z0-9_-]{1,40}", config.get("username", "")):
            raise DeliveryError("mwz_cms_scope_required")
        if not all(re.fullmatch(r"[a-f0-9]{64}", config.get(key, "")) for key in ("gateway_key", "device_key")):
            raise DeliveryError("mwz_scoped_keys_required")
        if not isinstance(config.get("anon_key"), str) or not config["anon_key"]:
            raise DeliveryError("mwz_cms_anon_key_required")
        self.config = config
        self.http = build_opener(ProxyHandler({}), BASE["NoRedirect"]())

    def rpc(self, event=None):
        headers = {
            "apikey": self.config["anon_key"],
            "Authorization": "Bearer " + self.config["anon_key"],
            "x-hikvision-gateway-key": self.config["gateway_key"],
            "x-hikvision-device-key": self.config["device_key"],
            "Content-Type": "application/json",
        }
        body = {"p_hostname": CMS_SITE, "p_device_username": self.config["username"], "p_event": event}
        request = Request(CMS_RPC, json.dumps(body).encode(), headers, method="POST")
        try:
            with self.http.open(request, timeout=8) as response:
                payload = response.read(65537)
            if len(payload) > 65536:
                raise DeliveryError("mwz_cms_response_too_large")
            return BASE["decode"](payload)
        except HTTPError as error:
            raise DeliveryError(f"mwz_cms_http_{error.code}") from None
        except (URLError, OSError, CollectorError):
            raise DeliveryError("mwz_cms_connection_or_response_failed") from None


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    os.umask(0o077)
    credentials = Path(os.environ["CREDENTIALS_DIRECTORY"])
    device = Device(BASE["decode"]((credentials / "device").read_bytes()))
    cms = Cms(BASE["decode"]((credentials / "cms").read_bytes()))
    if device.verify() != cms.config.get("terminal_serial"):
        raise DeliveryError("mwz_cms_terminal_binding_mismatch")
    if cms.rpc().get("status") != "ready":
        raise DeliveryError("mwz_cms_source_not_ready")
    if args.check:
        print("MWZ exact device verified; scoped CMS auth-only check ready")
        return
    cutover = DELIVERY["parse_time"](cms.config.get("first_live_at"))
    state = Path(os.environ["STATE_DIRECTORY"]) / "delivery.sqlite3"
    if not state.exists() and cutover < datetime.now(BASE["EAT"]) - timedelta(minutes=5):
        raise DeliveryError("mwz_fresh_activation_cutoff_required")
    with DELIVERY["open_state"](state, cutover) as connection:
        while True:
            try:
                now = datetime.now(BASE["EAT"]).replace(microsecond=0)
                scanned = DELIVERY["scan"](connection, device, now)
                delivered = DELIVERY["deliver"](connection, cms)
                print(json.dumps({"queued": scanned, "delivery": delivered}), flush=True)
            except (DeliveryError, CollectorError) as error:
                print(str(error), file=sys.stderr, flush=True)
                if str(error) in {"terminal_certificate_mismatch", "mwz_cms_http_401", "mwz_device_http_401",
                                  "mwz_device_http_403"}:
                    return 78
            time.sleep(DELIVERY["SAMPLE_INTERVAL"])


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (CollectorError, DeliveryError) as error:
        print(str(error), file=sys.stderr)
        sys.exit(78)
    except (OSError, KeyError, ValueError, TypeError, AttributeError):
        print("mwz_configuration_error", file=sys.stderr)
        sys.exit(78)
