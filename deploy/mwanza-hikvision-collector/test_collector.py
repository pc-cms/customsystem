import runpy
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

mwz = runpy.run_path(str(Path(__file__).with_name("collector.py")))
Device, Cms = mwz["Device"], mwz["Cms"]
delivery = mwz["DELIVERY"]
cfg = {"site": mwz["CMS_SITE"], "username": "mwz-fixture", "anon_key": "fixture-anon",
       "gateway_key": "a" * 64, "device_key": "b" * 64}
device_cfg = {"serial": "SYNTHETIC-LD7005461", "login": "fixture", "password": "fixture", "test_id": "PILOT"}


class TestMwanza(unittest.TestCase):
    def test_fixed_device_and_scope(self):
        device = Device(device_cfg)
        self.assertRaises(mwz["CollectorError"], Device, dict(device_cfg, serial="OTHER"))
        self.assertRaises(mwz["CollectorError"], device._read, "/ISAPI/Intelligent/FDLib")
        cms = Cms(cfg)
        self.assertRaises(mwz["DeliveryError"], Cms, dict(cfg, site="hik.arusha.casinosystem.app"))
        with patch.object(cms.http, "open") as op:
            op.return_value.__enter__.return_value.read.return_value = b'{"status":"ready"}'
            self.assertEqual(cms.rpc(), {"status":"ready"})
            request = op.call_args.args[0]
            self.assertEqual(request.full_url, mwz["CMS_RPC"])
            self.assertIn(b'"p_event": null', request.data)
            self.assertIn(b'"p_hostname": "hik.mwanza.casinosystem.app"', request.data)

    def test_retry_preserves_pending_and_dedup_uses_original_id(self):
        stamp = datetime.fromisoformat("2027-01-01T10:30:00+03:00")
        item = {"attendanceStatus": "checkIn", "employeeNoString": "0009", "serialNo": 42,
                "time": stamp.isoformat(timespec="seconds")}
        class FakeDevice:
            config = {"test_id": "PILOT"}
            def search(self, start, end, test_only=False):
                return [item, item]

        class FakeCms:
            def __init__(self):
                self.status = "unavailable"
            def rpc(self, event):
                if event["employee_id"] != "0009" or event["source_event_id"] != "42":
                    raise AssertionError("ID changed")
                return {"status": self.status}

        with TemporaryDirectory() as t:
            queue = delivery["open_state"](Path(t) / "mwz.sqlite", stamp)
            self.addCleanup(queue.close)
            self.assertEqual(delivery["scan"](queue, FakeDevice(), stamp + timedelta(seconds=16)), 1)
            cms = FakeCms()
            self.assertRaises(mwz["DeliveryError"], delivery["deliver"], queue, cms)
            self.assertEqual(queue.execute("select count(*) from delivery where status='pending'").fetchone()[0], 1)
            cms.status = "accepted"
            self.assertEqual(delivery["deliver"](queue, cms)["accepted"], 1)
            self.assertEqual(queue.execute("select count(*) from delivery").fetchone()[0], 0)


if __name__ == "__main__":
    unittest.main()
