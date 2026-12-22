import base64
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPConnection
import json
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
from threading import Thread
import unittest
from unittest.mock import patch
from urllib.error import URLError

from receiver import Cms, DeliveryUnavailable, Inbox, InvalidEvent, PATH, Server, deliver_one, normalize


def alert(serial=17, action="checkIn"):
    return {"eventType": "AccessControllerEvent", "dateTime": "2026-12-20T20:00:00+03:00",
            "AccessControllerEvent": {"serialNo": serial, "employeeNoString": "EXAMPLE01", "attendanceStatus": action,
                                      "name": "Synthetic Example", "pictureURL": "never-store"}}


def event(serial=17, action="checkIn"):
    return normalize(json.dumps(alert(serial, action)).encode(), "application/json")


class HttpTests(unittest.TestCase):
    def setUp(self):
        self.temp = TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name) / "inbox.sqlite3"
        self.inbox = Inbox(self.path)
        key = b"aru-hikvision:synthetic-notification-password"
        self.authorization = "Basic " + base64.b64encode(key).decode()
        self.server = Server(0, self.inbox, key)
        self.addCleanup(self.server.server_close)
        thread = Thread(target=self.server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(thread.join, 2)
        self.addCleanup(self.server.shutdown)

    def post(self, body=None, headers=None):
        if body is None:
            body = json.dumps(alert()).encode()
        h = {"Content-Type": "application/json", "Authorization": self.authorization}
        h.update(headers or {})
        c = HTTPConnection(*self.server.server_address, timeout=3)
        try:
            c.request("POST", PATH, body=body, headers=h)
            r = c.getresponse()
            return r.status, r.getheader("WWW-Authenticate"), r.read()
        finally:
            c.close()

    def test_committed_before_ack_and_duplicate_after_restart(self):
        self.assertEqual(self.post()[0], 200)
        renewed = Inbox(self.path)
        row = renewed.pending()
        self.assertEqual(json.loads(row[1]), event())
        self.assertEqual(renewed.accept(event()), "duplicate")
        self.assertEqual(renewed.status_counts(), {"pending": 1})

    def test_concurrent_retries_store_one_record(self):
        with ThreadPoolExecutor(max_workers=4) as pool:
            self.assertEqual(list(pool.map(lambda _: self.post()[0], range(8))), [200] * 8)
        self.assertEqual(self.inbox.status_counts(), {"pending": 1})

    def test_conflict_cannot_replace_original(self):
        self.assertEqual(self.post()[0], 200)
        adjusted = json.dumps(alert(17, "checkOut")).encode()
        self.assertEqual(self.post(adjusted)[0], 409)
        self.assertEqual(json.loads(self.inbox.pending()[1]), event())

    def test_auth_invalid_image_and_oversized_requests_do_not_write(self):
        status, challenge, _ = self.post(headers={"Authorization": "Basic Zm9v"})
        self.assertEqual(status, 401)
        self.assertIn("Basic", challenge)
        self.assertEqual(self.post(headers={"Content-Type": "multipart/form-data"})[0], 415)
        self.assertEqual(self.post(b"x" * (16 * 1024 + 1))[0], 413)
        self.assertEqual(self.post(b"{}")[0], 400)
        self.assertEqual(self.inbox.status_counts(), {})

    def test_storage_failure_and_backpressure_are_retryable(self):
        with patch.object(self.inbox, "accept", side_effect=sqlite3.OperationalError()):
            self.assertEqual(self.post()[0], 503)
        with patch("receiver.MAX_PENDING", 1):
            self.assertEqual(self.post()[0], 200)
            self.assertEqual(self.post(json.dumps(alert(18)).encode())[0], 503)
        self.assertEqual(self.inbox.status_counts(), {"pending": 1})

    def test_ignore_door_event_and_process_image_free_xml(self):
        self.assertEqual(self.post(json.dumps(alert(16, "undefined")).encode())[0], 200)
        xml = b"""<?xml version="1.0" encoding="UTF-8"?>
          <EventNotificationAlert xmlns="http://www.hikvision.com/ver20/XMLSchema">
            <eventType>AccessControllerEvent</eventType><dateTime>2026-12-20T20:00:00+03:00</dateTime>
            <AccessControllerEvent><serialNo>017</serialNo><employeeNoString>EXAMPLE01</employeeNoString>
              <attendanceStatus>checkIn</attendanceStatus></AccessControllerEvent>
          </EventNotificationAlert>"""
        self.assertEqual(self.post(xml, {"Content-Type": "application/xml"})[0], 200)
        self.assertEqual(json.loads(self.inbox.pending()[1]), event())
        self.assertEqual(self.inbox.status_counts(), {"pending": 1})

    def test_reject_wrong_timestamp_and_duplicate_or_unsafe_fields(self):
        unsafe = b'<!DOCTYPE alert [<!ENTITY hidden "text">]><EventNotificationAlert/>'
        self.assertEqual(self.post(unsafe, {"Content-Type": "text/xml"})[0], 400)
        self.assertEqual(self.post(b'{"eventType":"x","eventType":"y"}')[0], 400)
        wrong = alert()
        wrong["dateTime"] = "2026-12-20T20:00:00+00:00"
        self.assertEqual(self.post(json.dumps(wrong).encode())[0], 400)
        self.assertIsNone(self.inbox.pending())


class CmsTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.inbox = Inbox(Path(temp.name) / "inbox.sqlite3")
        self.config = {"terminal_serial": "SYNTHETIC_TERMINAL", "cutover": "2026-12-01T00:00:00+03:00",
                       "publishable_key": "fixture-public-key", "device_key": "a" * 64}
        self.cms = Cms(self.config)

    def test_retry_lost_response_uses_same_native_serial_and_clears_payload(self):
        self.inbox.accept(event())
        reviewed = []

        class Response:
            def __enter__(self):
                return self

            def __exit__(self, *args):
                pass

            def read(self, _maximum):
                return b'{"status":"duplicate"}'

        def upstream(request, *, timeout):
            self.assertEqual(timeout, 8)
            self.assertEqual(request.full_url,
                             "https://rpehngjvwcnipvkouluu.supabase.co/rest/v1/rpc/cms_aru_hikvision_device")
            self.assertEqual(request.get_header("X-hikvision-key"), self.config["device_key"])
            self.assertIsNone(request.get_header("Authorization"))
            reviewed.append(json.loads(request.data))
            if len(reviewed) == 1:
                raise URLError("synthetic lost reply after CMS commit")
            return Response()

        with patch.object(self.cms.opener, "open", side_effect=upstream):
            with self.assertRaises(DeliveryUnavailable):
                deliver_one(self.inbox, self.cms)
            self.assertEqual(self.inbox.status_counts(), {"pending": 1})
            self.assertTrue(deliver_one(self.inbox, self.cms))
        self.assertEqual(reviewed[0], reviewed[1])
        self.assertEqual(reviewed[0]["p_event"], event())
        self.assertEqual(reviewed[0]["p_terminal_serial"], self.config["terminal_serial"])
        with self.inbox.connect() as db:
            self.assertEqual(db.execute("SELECT payload, status FROM deliveries").fetchone(), (None, "duplicate"))
        self.assertEqual(self.inbox.accept(event()), "duplicate")

    def test_disabled_or_wrong_cutover_leaves_event_pending_and_reviews_remain_private(self):
        self.inbox.accept(event())
        for status in ("disabled", "cutover_changed", "unexpected"):
            with patch.object(self.cms, "send", return_value=status), self.assertRaises(DeliveryUnavailable):
                deliver_one(self.inbox, self.cms)
        with patch.object(self.cms, "send", return_value="review_order"):
            self.assertTrue(deliver_one(self.inbox, self.cms))
        self.assertEqual(self.inbox.status_counts(), {"review_order": 1})
        self.assertEqual(self.inbox.accept(event()), "duplicate")

    def test_action_mapping_and_exact_id(self):
        for source, target in (("checkIn", "start"), ("breakOut", "temporary_exit"),
                               ("breakIn", "return"), ("checkOut", "end")):
            self.assertEqual(event("001", source), {"source_event_id": "1", "employee_id": "EXAMPLE01",
                                                   "occurred_at": "2026-12-20T20:00:00+03:00", "action": target})
        with self.assertRaises(InvalidEvent):
            event(True)


if __name__ == "__main__":
    unittest.main()
