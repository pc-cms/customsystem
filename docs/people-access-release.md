# People access entry points (1.3.770)

The existing permission matrix denies guest Reception to ordinary managers and may deny the CCTV journal to HR. Dedicated /people/staff and /people/cases routes use independent staff_presence and disciplinary_cases keys through the normal RoleGuard, licence check and sidebar filter. Backend role, location, active-account and server-flag checks remain mandatory. Existing guest Reception and Incidents permissions stay unchanged.

After publication apply only the five reviewed configuration rows in people-access-config.sql. Reception/Manager/HR can use the new staff screen; Manager/HR can use the new case screen. Existing per-user overrides retain priority. Super Admin keeps its existing UI behavior; server casino scope still applies. Cloud implicit Enterprise licensing remains unchanged; independently licensed on-prem installations need these module keys in their licence before enabling them.

The dedicated case screen uses authorized case RPCs, without loading the legacy CCTV journal, guests or payroll. CCTV/manager source linking remains in Incidents. HR can review assigned matters and record policy without receiving broad CCTV access. Disabled locations display an unavailable message; an empty source list no longer renders an unusable intake form.

Publish with Arusha server flags off, apply the narrow module configuration, then restore only Arusha flags. After loading the update, sign out and sign back in to reload the cached permission list. Rollback starts by disabling server flags; preserve all facts and installed schema. No new migrations or Lovable agent pass are required for this frontend/configuration fix.
