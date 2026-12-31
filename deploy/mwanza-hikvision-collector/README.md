# Dedicated Mwanza attendance poller

This candidate reuses the existing Arusha search, mapping, checkpoint and durable queue implementation without editing it. It keeps a different TLS pin, exact device binding, CMS scope, credential pair, and state directory. The terminal's native push remains paused. Polling requests only event metadata with pictures disabled.

Preferred host is the existing Mwanza collector `ubuntu-22`. An independently authorized SSH profile for that host was not available in the recorded assessment. Fallback is the verified Ubuntu 24.04.4 HAPA VM `cms-local-onprem-dev` from ASUS profile `arusha-cms-dev` with account `cmsdeploy`, systemd, and sudo. Do not add an inbound listener or modify Arusha/PBX/IBM services.

The receiver is the already-installed, multi-site `cms_hikvision_push` RPC. The caller uses only the CMS public anon key and two MWZ-specific secrets. The old IBM pull RPCs are still ARU-only. MWZ already has the reception and actual attendance flags. No migration or Lovable deployment belongs in this plan. Provision the canonical MWZ source, route and credential together using the existing managed operator workflow, initially with `accept_events=false`. Require the full authenticated ISAPI serial, not a derived prefix. Supply a prospective matching EAT cutoff in CMS and the local encrypted credential. Rollback disables only the MWZ route and stops only the isolated service while retaining its queue/receipts.

## Separate protected handoffs

On HAPA, the device operator only enters the Hikvision password. Pass the existing device login and confirmed excluded pilot Employee ID as non-secret arguments. The helper checks the pinned endpoint and returns the exact authenticated serial before encrypting the device credential.

```sh
ssh -t arusha-cms-dev 'sudo /usr/bin/python3 /opt/mwanza-hikvision/deploy/mwanza-hikvision-collector/provision_separate.py device --login DEVICE_LOGIN --pilot-id MWZ_PILOT_ID'
```

The CMS operator runs `provision_separate.py cms --serial SERIAL --cutoff EAT_ISO_TIMESTAMP` separately in an authorized HAPA root TTY. It prompts for the CMS publishable key, generates scoped credentials on the host, saves them encrypted and emits only the public username, cutoff and key verifiers for the approved CMS registration. Use the same future time for `first_live_at` in the CMS source. The route must be enabled with `accept_events=false` for the null-event preflight. The existing CMS Admin inactive registration is ARU-only. An authorized MWZ CMS operator is required for registration.

## Combined protected handoff

Once the candidate checkout and both MWZ receiver keys are available, open an interactive authorized SSH session on the chosen host. The intended fallback command is:

```sh
ssh -t arusha-cms-dev 'sudo /usr/bin/python3 /opt/mwanza-hikvision/deploy/mwanza-hikvision-collector/provision.py'
```

The helper reads passwords and keys through non-echoing prompts and encrypts the device and CMS credentials on that host for systemd. No password, token, or actual credential is part of this repository. It does not enable or start the service. Do not collect the device password through a chat, command argument, or transcript.

On the host, with the intended immutable bundle under `/opt/mwanza-hikvision` and the managed MWZ source in auth-only mode, execute an isolated check before installing or starting a persistent unit:

```sh
sudo systemd-run --wait --collect --unit=mwanza-hikvision-auth-check \
  -p DynamicUser=yes \
  -p LoadCredentialEncrypted=device:/etc/credstore.encrypted/mwz-hikvision-device.cred \
  -p LoadCredentialEncrypted=cms:/etc/credstore.encrypted/mwz-hikvision-cms.cred \
  /usr/bin/python3 /opt/mwanza-hikvision/deploy/mwanza-hikvision-collector/collector.py --check
```

The check verifies TLS and exact serial, then sends a null event to the MWZ receiver. It must not add a receipt. Before switching the MWZ route to acceptance, confirm the prospective cutoff and start the dedicated unit. Verify the first actual accepted fact in MWZ and that its exact replay leaves one fact and one receipt. Keep ARU unchanged. Never relay historical marks.
