// Isolated database fixture. Run with a PGlite installation as the first argument.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire, stripTypeScriptTypes } from "node:module";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
const require = createRequire(resolve(process.argv[2], "package.json"));
const { PGlite } = require("@electric-sql/pglite");
const db = new PGlite();
const aru = "00000000-0000-4000-8000-000000000001";
const mwz = "00000000-0000-4000-8000-000000000002";
const user = "00000000-0000-4000-8000-000000000003";
const sess = "00000000-0000-4000-8000-000000000004";
const id = "00000000-0000-4000-8000-000000000005";
await db.exec(
  "create role anon; create role authenticated; create role service_role; " +
  "create schema auth; create schema storage; " +
  "create table public.casinos(id uuid primary key,slug text unique); " +
  "create table public.profiles(user_id uuid, casino_id uuid, disabled_at timestamptz); " +
  "create table public.user_roles(user_id uuid, role text); " +
  "create table auth.sessions(id uuid,user_id uuid,not_after timestamptz); " +
  "create table public.permissions(can_view boolean, can_write boolean); " +
  "create table storage.buckets(id text primary key,name text,public boolean,file_size_limit int,allowed_mime_types text[]); " +
  "create table storage.objects(bucket_id text,name text); alter table storage.objects enable row level security; " +
  "grant insert on storage.objects to authenticated; grant usage on schema storage to authenticated; " +
  "create function storage.foldername(path text) returns text[] language sql as $$ select string_to_array(path,'/') $$; " +
  "create function auth.uid() returns uuid language sql as $$ select '" + user + "'::uuid $$; " +
  "create function auth.jwt() returns jsonb language sql as $$ select jsonb_build_object('session_id','" + sess + "') $$; " +
  "create function public.effective_module_perms(uuid) returns table(module_key text,can_view boolean,can_write boolean) " +
  "language sql as $$ select 'finance_review',p.can_view,p.can_write from public.permissions p $$; " +
  "insert into public.casinos values('" + aru + "','arusha'),('" + mwz + "','mwanza'); " +
  "insert into public.profiles values('" + user + "','" + aru + "',null); " +
  "insert into auth.sessions values('" + sess + "','" + user + "',null); " +
  "insert into public.user_roles values('" + user + "','finance_manager'); " +
  "insert into public.permissions values(true,true);"
);
await db.exec(await readFile(new URL("../../drizzle/migrations/0083_jackpot_studio_native.sql", import.meta.url), "utf8"));
await db.exec(await readFile(new URL("../../drizzle/migrations/0099_jackpot_screen_catalog.sql", import.meta.url), "utf8"));
const as = (role, sql, args = []) => db.transaction(async trx => {
  await trx.exec("set local role " + role);
  return (await trx.query(sql, args)).rows[0]?.result;
});
const rpc = (name, args, role = "authenticated") =>
  as(role, "select public." + name + "(" + args.map((_, i) => "$" + (i + 1)).join(",") + ") as result", args);
const draft = { id, name: "Arusha 1920", width: 1920, height: 1080, background: {}, ads: {}, music: {}, winner: {}, layers: [
  { type: "odometer", hidden: false, binding: { sourceId: "aru", namespace: "collector.normalized.v1", jackpotId: "1066" } },
] };
await assert.rejects(rpc("jp_native_list", [aru], "anon"), { code: "42501" });
await assert.rejects(rpc("jp_native_list", [mwz]), { code: "42501" });
await assert.rejects(as("authenticated", "select * from jackpot_studio.screens"), { code: "42501" });
assert.deepEqual(await rpc("jp_native_list", [aru]), { screens: [], writable: true });
const row = await rpc("jp_native_save", [aru, 0, draft]);
const player = (...args) => rpc("jp_native_player", args.length ? args : [row.player_key, row.slug], "anon");
assert.equal(row.slug, "arusha-1920");
assert.equal(await player(), null);
assert.equal(await player(row.player_key, null), null);
const published = await rpc("jp_native_publish", [aru, id, 1]);
assert.equal(published.published_revision, 1);
assert.deepEqual(await rpc("jp_native_publish", [aru, id, 1]), published);
const change = await rpc("jp_native_save", [aru, 1, { ...draft, name: "Changed name" }]);
assert.equal(change.slug, row.slug);
assert.equal((await player()).release.screen.name, "Arusha 1920");
assert.deepEqual((await player(row.player_key, null)).release, (await player()).release);
assert.equal(await player("00000000-0000-4000-8000-000000000008", null), null);
assert.equal(await player(row.player_key, "wrong-slug"), null);
await rpc("jp_native_player_seen", [row.player_key,"wrong-slug",1],"anon");
assert.equal((await rpc("jp_native_list",[aru])).screens[0].last_player_seen,null);
await rpc("jp_native_player_seen", [row.player_key,row.slug,1],"anon");
assert.ok((await rpc("jp_native_list",[aru])).screens[0].last_player_seen);
await assert.rejects(rpc("jp_native_save", [aru, 1, draft]), { code: "40001" });
await assert.rejects(rpc("jp_native_archive", [aru, id, 2]), { code: "40001" });
assert.equal((await rpc("jp_native_versions", [aru, id])).length, 1);
const archive = (site, updated, archived, role = "authenticated") =>
  rpc("jp_native_set_archived", [site, id, updated, archived], role);
await assert.rejects(archive(aru, change.updated_at, true, "anon"), { code: "42501" });
await assert.rejects(archive(mwz, change.updated_at, true), { code: "42501" });
await assert.rejects(archive(aru, published.updated_at, true), { code: "40001" });
const deleted = await archive(aru, change.updated_at, true);
assert.deepEqual((await rpc("jp_native_list", [aru])).screens, []);
assert.equal((await rpc("jp_native_archived", [aru]))[0].draft.id, id);
assert.equal(await player(), null);
assert.equal(await player(row.player_key, null), null);
await rpc("jp_native_player_seen", [row.player_key, null, 1], "anon");
assert.equal((await rpc("jp_native_archived", [aru]))[0].last_player_seen, null);
await assert.rejects(rpc("jp_native_publish", [aru, id, 2]), { code: "40001" });
const restored = await archive(aru, deleted.updated_at, false);
assert.equal(restored.player_key, row.player_key);
assert.equal((await player()).release.screen.name, "Arusha 1920");
assert.deepEqual((await player(row.player_key, null)).release, (await player()).release);
await rpc("jp_native_player_seen", [row.player_key, null, 1], "anon");
assert.ok((await rpc("jp_native_list", [aru])).screens[0].last_player_seen);
const long = "90071992547409919999";
const digest = "a".repeat(64);
await db.query("insert into jackpot_studio.ingest_sources values('arusha','registered','collector.normalized.v1',$1,$2,true)",[aru,digest]);
const bulletin = {sequence:1,records:[],wins:[]};
const deliver = (location, source, namespace, hash, role="service_role") =>
  rpc("jp_native_ingest_registered",[location,source,namespace,hash,bulletin],role);
assert.equal(await deliver("arusha","registered","collector.normalized.v1","b".repeat(64)),false);
assert.equal(await deliver("mwanza","registered","collector.normalized.v1",digest),false);
assert.equal(await deliver("arusha","registered","ace.raw.v1",digest),false);
await assert.rejects(deliver("arusha","registered","collector.normalized.v1",digest,"authenticated"),{code:"42501"});
assert.equal(await deliver("arusha","registered","collector.normalized.v1",digest),true);
await db.exec("delete from jackpot_studio.live_sources where id='registered'");
const key = "synthetic-jackpot-test-key-123";
const keyHash = createHash("sha256").update(key).digest("hex");
await db.query("update jackpot_studio.ingest_sources set key_sha256=$1",[keyHash]);
const code = (await readFile(new URL("../../supabase/functions/jp-studio-feed/index.ts", import.meta.url),"utf8")).replace(/^[^\n]+\n/,"");
let receive;
const stub = () => ({rpc:async (name,args) => {
  assert.equal(name,"jp_native_ingest_registered");
  assert.deepEqual(Object.keys(args).sort(),["digest","location","payload","source","source_namespace"]);
  const data=await rpc(name,[args.location,args.source,args.source_namespace,args.digest,args.payload],"service_role");
  return {data,error:null};
}});
new Function("Deno","createClient",stripTypeScriptTypes(code))({env:{get:()=>""},serve:fn=>{receive=fn}},stub);
const edgeCall=(presented,source="registered") => receive(new Request("https://synthetic.invalid",{
  method:"POST",headers:{"x-jp-ingest-key":presented},
  body:JSON.stringify({sequence:Date.now(),location_code:"arusha",source_id:source,namespace:"collector.normalized.v1",
    name:"Arusha",currency:"TZS",records:[{jackpotId:"1066",name:"Premier",amount:long,updatedAt:Date.now()}],wins:[]})
}));
assert.equal((await edgeCall("wrong-synthetic-key-123")).status,401);
assert.equal((await edgeCall(key,"wrong-source")).status,401);
assert.equal((await edgeCall(key)).status,200);
assert.equal((await rpc("jp_native_feed",[aru])).sources[0].records[0].amount,long);
await db.exec("delete from jackpot_studio.live_sources where id='registered'");
console.log("PASS edge authentication and exact ingest RPC contract");
const payload = { sequence: 10, records: [{ jackpotId: "1066", amount: long }, { jackpotId: "7", amount: "500" }], wins: [] };
await assert.rejects(rpc("jp_native_ingest", [aru, "aru", "collector.normalized.v1", payload]), { code: "42501" });
await rpc("jp_native_ingest", [aru, "aru", "collector.normalized.v1", payload], "service_role");
await rpc("jp_native_ingest", [aru, "aru", "ace.raw.v1", payload], "service_role");
await rpc("jp_native_ingest", [mwz, "aru", "collector.normalized.v1", payload], "service_role");
await rpc("jp_native_ingest", [aru, "aru", "collector.normalized.v1", { ...payload, records: [], sequence: 9 }], "service_role");
const sources = (await player()).feed.sources;
assert.equal(sources.length, 1);
assert.equal(sources[0].namespace, "collector.normalized.v1");
assert.deepEqual(sources[0].records, [{ jackpotId: "1066", amount: long }]);
assert.equal((await rpc("jp_native_feed", [aru])).sources.length, 2);
const fresh = {...payload, sequence: 11, records: [{jackpotId:"1066",amount:long,updatedAt:66,lastGood:long,lastNonZero:long}]};
const stale = {...fresh, sequence: 12, records: [{jackpotId:"1066",amount:"0",updatedAt:65,lastGood:"0",lastNonZero:null}]};
await rpc("jp_native_ingest", [aru, "aru", "collector.normalized.v1", fresh], "service_role");
await rpc("jp_native_ingest", [aru, "aru", "collector.normalized.v1", stale], "service_role");
const preserved = (await player()).feed.sources[0].records[0];
assert.equal(preserved.lastGood,long);
assert.equal(preserved.problem,"out-of-order");
await as("authenticated", "insert into storage.objects values('jackpot-studio-media',$1)", [aru + "/image"]);
await assert.rejects(as("authenticated", "insert into storage.objects values('jackpot-studio-media',$1)", [mwz + "/image"]), { code: "42501" });
await db.exec("update public.permissions set can_write=false");
assert.equal((await rpc("jp_native_list", [aru])).writable, false);
await assert.rejects(rpc("jp_native_publish", [aru, id, 2]), { code: "42501" });
await assert.rejects(archive(aru, restored.updated_at, true), { code: "42501" });
await assert.rejects(rpc("jp_native_archived", [aru]), { code: "42501" });
await db.exec("update public.user_roles set role='super_admin'");
assert.equal((await rpc("jp_native_list", [aru])).writable, true);

await db.exec(await readFile(new URL("../../drizzle/migrations/0103_jackpot_named_tv_links.sql", import.meta.url), "utf8"));
const named = (casino, name) => rpc("jp_native_named_player", [casino, name], "anon");
const checkNamedRelease = async name => {
  const expected = await player();
  const actual = await named("arusha", name);
  assert.deepEqual(actual.release, expected.release);
  assert.deepEqual(actual.feed.sources, expected.feed.sources);
};
assert.equal((await rpc("jp_native_list", [aru])).screens[0].tv_name, "arusha-1920");
await checkNamedRelease("arusha-1920");
assert.equal(await named("mwanza", "arusha-1920"), null);
assert.equal(await named("arusha", "changed-name"), null);
await assert.rejects(as("anon", "select * from jackpot_studio.tv_names"), { code: "42501" });
await assert.rejects(as("anon", "select jackpot_studio.named_player_key('arusha','arusha-1920')"), { code: "42501" });
const renamed = await rpc("jp_native_publish", [aru, id, 2]);
assert.equal(renamed.tv_name, "changed-name");
await checkNamedRelease("changed-name");
await checkNamedRelease("arusha-1920");
const copy = await rpc("jp_native_save", [aru, 0, { ...draft, id: crypto.randomUUID(), name: "Changed name" }]);
assert.equal(copy.tv_name, null);
assert.equal((await rpc("jp_native_publish", [aru, copy.draft.id, 1])).tv_name, "changed-name-2");
await db.query("update public.profiles set casino_id=$1", [mwz]);
const other = await rpc("jp_native_save", [mwz, 0, { ...draft, id: crypto.randomUUID(), name: "Changed name", width: 2000 }]);
assert.equal((await rpc("jp_native_publish", [mwz, other.draft.id, 1])).tv_name, "changed-name");
assert.equal((await named("mwanza", "changed-name")).release.screen.width, 2000);
assert.equal((await named("arusha", "changed-name")).release.screen.width, 1920);
await db.query("update public.profiles set casino_id=$1", [aru]);
const archivedByName = await archive(aru, renamed.updated_at, true);
assert.equal(await named("arusha", "changed-name"), null);
assert.equal(await named("arusha", "arusha-1920"), null);
assert.ok(await named("mwanza", "changed-name"));
await archive(aru, archivedByName.updated_at, false);
await rpc("jp_native_named_player_seen", ["arusha", "changed-name", 2], "anon");
assert.ok((await rpc("jp_native_list", [aru])).screens.find(item => item.draft.id === id).last_player_seen);
await checkNamedRelease("changed-name");
console.log("PASS named TV links, backfill, rename, collision, deletion, and casino scope");

await db.exec("update auth.sessions set not_after=now()-interval '1 second'");
await assert.rejects(rpc("jp_native_list", [aru]), { code: "42501" });
console.log("PASS CMS session, role, scope, compare-and-save, immutable TV snapshot, stable URL, filtered feed and media isolation");
await db.close();
