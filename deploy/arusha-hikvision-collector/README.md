# Arusha Hikvision Attendance Collector

This is a read-only pilot for the existing IBM server at `10.208.53.55` and the
Hikvision terminal at `192.168.1.17`. It uses Python 3 and systemd. The installer
checks the host IP before installing the dedicated service
`arusha-hikvision-collector.service`.

The pilot verifies the terminal certificate, model, firmware and serial number.
It checks the number of existing users and can count the four attendance marks
for one designated pilot profile. It sends no records to CMS or payroll. It cannot
enroll staff or alter the terminal. Events outside the designated profile are
discarded and the journal contains counts and error codes only.

## Install from the authorized IBM console

Transfer this directory from a reviewed commit through the existing server
administration path. Run the following from this directory on IBM.

```sh
sudo sh install.sh
sudo /usr/bin/python3 -I -B /opt/arusha-hikvision-collector/collector.py configure
sudo /usr/bin/python3 -I -B /opt/arusha-hikvision-collector/collector.py check
sudo systemctl enable --now arusha-hikvision-collector.service
systemctl is-active arusha-hikvision-collector.service
sudo journalctl -u arusha-hikvision-collector.service -n 20 --no-pager
```

During configuration enter the SHA-256 certificate fingerprint independently
verified on the terminal or through the existing trusted IBM route, then the
Hikvision login and password. The password prompt is hidden. The credential
is written only after the authenticated identity and roster count are verified.
It stays in a root-readable file with mode 0600 and is passed to the process
using systemd LoadCredential. The process uses a dynamic user and only needs
network access to the terminal.

Enter the ID of a dedicated synthetic profile if one has been safely set up.
A blank test ID allows the connection and count check only. Later select the
synthetic ID and restart the service.

```sh
sudo /usr/bin/python3 -I -B /opt/arusha-hikvision-collector/collector.py set-test-profile
sudo systemctl restart arusha-hikvision-collector.service
```

Use a test card or PIN only after verifying it cannot actuate a door. Confirm
all four counts after making the marks. Each report covers the preceding
30 minutes and may overlap the previous report. No real marks, raw event
payloads, images, stored timesheets or credentials are written to the journal.

The ISAPI requests are a read-only device identity query, a user count and
a paginated event search with the synthetic Employee ID and images disabled.
The candidate filter uses the Hikvision event status fields and EAT timestamps.
Verify the installed firmware's response schema and four labels before
integrating live delivery. A missing field or unsupported status must not be
inferred from the time or an open-door event.

## Source and verification

- [Hikvision Time and Attendance integration](https://tpp.hikvision.com/solutions/TimeAttendance-Integration)
- [Hikvision access API reference](https://open.hikvision.com/hardware/v2/08%E5%8D%8F%E8%AE%AE%E9%80%8F%E4%BC%A0/%E6%98%8E%E7%9C%B8%E9%97%A8%E7%A6%81.html)
- [systemd credential handling](https://www.freedesktop.org/software/systemd/man/255/systemd.exec.html)

Run `python3 -B check_collector.py` and `sh -n install.sh` locally. The test
covers exact identity and ID handling, paginated image-free queries, the four
synthetic statuses, duplicate and conflicting events, invalid replies and
credential retry behavior. After installation, the live `check` and
`systemctl is-active` commands supply the missing host and device evidence.

## Staff Master enrollment

`people_import.py` is a separate operator command. It accepts a fresh JSON snapshot
of active Arusha employees on standard input containing only exact Employee IDs
and names.

```json
{"casino":"ARU","source":"Staff Master","active_total":1,"staff":[{"employee_id":"EXAMPLE001","name":"Synthetic Example"}]}
```

Run it without arguments to perform an inventory and validation pass. It prints
counts and exception categories. Resolve missing IDs in the authoritative Staff
Master before proceeding. The importer preserves the spelling and identifier verbatim and reads the terminal's
length limits before enrollment. Use uppercase letters and digits for Arusha. The
physical terminal accepted an alphanumeric ID with leading zeros and rejected a
hyphenated ID. The preflight counts incompatible values and leaves their original values unchanged.

After the pilot and roster checks are complete, execute with `--apply --limit 1`
to verify the first new record. Then complete the remaining rows with `--apply`
using the same complete roster and a fresh preflight. Each new Employee ID is
queried again before creation. Existing people remain untouched, and the importer
stops if the device returns an uncertain result or assigns access rights or credentials.
An unassigned door entry in readback can contain its door number with no schedule.
The synthetic round trip on the terminal verified exact ID retention, repeat
preflight and removal of the temporary profile.
Transfer the snapshot through the authorized private IBM administration path.
Keep it out of source control, chat, and the service journal.

## Direct delivery to the working Arusha CMS

IBM reads the authenticated Hikvision ISAPI over the existing LAN route. The
collector posts an Employee ID, EAT timestamp, attendance action and terminal
event identifier to the existing CMS Data API over HTTPS. The CMS site uses
the Supabase project pinned in `supabase/config.toml`. The browser hostname is
the frontend. The collector never sends names, images or biometric data.

The draft CMS receiver is in `drizzle/migrations/0109_aru_hikvision_receiver.sql`.
Its journal entry follows the 1.3.821 release marker at 0108. The index and
timestamp are provisional. Before any production release, compare the current
release branch and the read-only Arusha migration ledger by timestamp and hash.
Stop if they differ or if another migration has taken the index or timestamp.
Confirm the receiver would be the only pending migration. Installation leaves
the source and terminal attendance ledger empty.

From the repo root run
`node deploy/arusha-hikvision-collector/cms/drizzle-replay.mjs` with
`@electric-sql/pglite` available locally. The test uses the people-release
fixtures and the release's
journal prefix in memory, runs the normal Drizzle migrator twice, and then
checks the receiver with synthetic marks. From this directory run
`python3 -B check_direct_delivery.py` for sender queue and cutoff checks.

Use a dedicated, confirmed Supabase Auth account. The CMS Auth trigger creates
an application profile and a role for a new user. Remove those automatically
generated app records for this dedicated account and verify it has no entries in
`public.user_roles`, `public.profiles`, or `public.user_casino_access`.
The receiver rejects an account that retains any of these records.

Register one Arusha source in `people_private.aru_hikvision_source`, bind the
Auth ID to the verified terminal serial, set a future `first_live_at` in whole
seconds and register the existing pilot ID in `pilot_employee_id`. Keep the
source disabled while validating the roster and completing the physical pilot.
Update the IBM device configuration and the CMS source together if the pilot
changes.
Complete the original pilot before the live cutoff. Finish open Reception shifts
at Reception. The terminal receiver holds further marks for shifts opened before
the cutoff, including Break Out and Check Out.
For a shift opened after cutoff, a terminal Check In takes precedence over
the sole uncorrected Reception Check In when both match the same approved
rota shift. The attendance view uses the terminal time and the immutable
ledger keeps the original Reception mark linked to it. Keep shifts with an
unmatched plan, additional activity or a pending correction in review.

Store the dedicated account credentials only in a root-readable CMS credential
file on IBM. The JSON fields are `origin`, `publishable_key`, `email` and
`password`. The origin is the verified CMS Supabase URL, the key is the
project's publishable or anon key and the account is the dedicated source.
Allow only the approved CMS API destination through the collector's existing
egress rules. Keep the default certificate validation for the CMS API.

When the routes, roster and cutoff are verified, set the source enabled and
add an override to the existing IBM service:

```ini
[Service]
LoadCredential=cms:/etc/arusha-hikvision-collector/cms.json
StateDirectory=arusha-hikvision-delivery
ExecStartPre=/usr/bin/python3 -I -B /opt/arusha-hikvision-collector/direct_delivery.py --check
ExecStart=
ExecStart=/usr/bin/python3 -I -B /opt/arusha-hikvision-collector/direct_delivery.py
```

The startup check validates the CMS source and device binding without writing
attendance. Run it with the source disabled before cutover. The sender keeps its
checkpoint and queue in a protected SQLite database. If a response is lost after
CMS writes an event, the sender retries with the same event identifier.

### First shift and review

1. Confirm the four terminal actions in the pilot and choose a clean EAT cutoff.
   Reception closes shifts opened before the cutoff and remains available for
   fallback. After activation, compare the IBM journal's accepted, duplicate,
   pending and `review_held` counts with Staff Attendance during the first shift.
2. The journal reports `review_held` every successful cycle, including cycles
   that accept other events. Fixing a rota or Employee ID does not resend a held
   event. IT can inspect the original at the authorized IBM console with the
   read-only query below. Share only the necessary event details with the duty
   manager using the approved internal path.
3. The duty manager compares the original Employee ID, time and action with
   Reception and the rota. In **Reception → Staff Check-In → Corrections**,
   Reception submits a **New correction** against the existing session when
   there is one. For a confirmed missed mark, add the missing action only. Use
   the actual EAT time and put the terminal event ID in **Supporting record**.
   A different authorized manager or HR verifies the source and approves. Check
   Staff Attendance for a single shift and the corrected action. Record the CMS
   correction reference in the handover so the held event is not submitted twice.

For an authorized IBM operator, omit the event ID to list held items by ID,
time and reason. Supply one exact event ID to read its original record.

```sh
sudo /usr/bin/python3 -I -B - /var/lib/arusha-hikvision-delivery/delivery.sqlite3 <<'PY'
import sqlite3
import sys
from pathlib import Path

with sqlite3.connect(Path(sys.argv[1]).resolve().as_uri() + "?mode=ro", uri=True) as db:
    if len(sys.argv) == 3:
        rows = db.execute(
            "SELECT status, body FROM delivery WHERE status <> 'pending' AND event_id = ?",
            (sys.argv[2],),
        )
    else:
        rows = db.execute(
            "SELECT event_id, occurred_at, status FROM delivery WHERE status <> 'pending' "
            "ORDER BY occurred_at, length(event_id), event_id"
        )
    for row in rows:
        print(*row, sep="\t")
PY
```

### Pause and resume

Disable the specific CMS source by its Arusha casino, collector identity and
terminal binding. Verify the startup check reports it disabled. Keep the same
`first_live_at`. If the running collector stays up, it continues scanning and
queues new terminal marks locally. Pending marks are sent in time order when
the same source and cutoff resume, including marks recorded during the pause.
CMS applies its normal shift and duplicate checks. Reconcile pending marks
against any manual activity before enabling catch-up. If the collector was
stopped, it also reads the events still retained on the terminal from its
saved checkpoint after restart. Review items remain held in either case.

A changed cutoff blocks delivery and reopening with the old queue. Keep
`delivery.sqlite3` and its checkpoint intact. Restore the agreed cutoff to
resume from that state, or reconcile the preserved queue before approving a
new cutoff.
