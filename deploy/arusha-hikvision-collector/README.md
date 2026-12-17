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

The CMS receiver is in `drizzle/migrations/0099_aru_hikvision_receiver.sql`.
Apply it with the normal transactional CMS migration runner after verifying
the production project, deployed Staff Attendance schema and applied 0098
migration. Verify 0099 is the only pending migration. Installation leaves the
source table and terminal attendance ledger empty.
Verify the release on a disposable database with the existing people-release
fixtures with the global Employee ID schema through 0097 and `cms/receiver.test.sql`. Run the sender checks with
`python3 -B check_direct_delivery.py`.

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
attendance. Run it with the source disabled first. It must report a verified
terminal and a disabled source before a later cutover. The sender keeps a local SQLite checkpoint and queue in the
protected service state directory. A response lost after a successful write is
replayed with the same identifier. Items requiring staff, shift or time review
remain in the queue and are counted in the journal. Inspect these items within
the approved private administration path.

Staff Master provides the exact Employee ID. The receiver uses the existing
shift plan and corrections ledger. It records the four attendance statuses and
uses the current CMS elapsed-hours rule. To pause direct delivery, disable the
specific source by its Arusha casino, collector identity and terminal binding.
Verify the startup check reports it disabled. Accepted facts and pending items
are retained, and Reception Staff Check-In continues.
