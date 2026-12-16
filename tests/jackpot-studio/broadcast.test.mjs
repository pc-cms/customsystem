import assert from "node:assert/strict";
import { test } from "node:test";
import { broadcastScreen, displayFeed, projectBroadcast, subscriptions, validBroadcast } from "../../src/features/jackpot-studio/broadcast.ts";

const own = { sourceId: "arusha-collector", namespace: "collector.normalized.v1", jackpotId: "1071" };
const shared = { sourceId: "studio-mwanza-ace", namespace: "ace.raw.v1", jackpotId: "12" };
const other = { ...shared, jackpotId: "11" };
const ref = { player: "00000000-0000-4000-8000-000000000038", slug: "published-jackpot-12", label: "Mwanza · TV", binding: shared };
const layout = { layers: [{ type: "odometer", binding: own }, { type: "odometer", binding: null, broadcast: ref }] };
const row = binding => ({ key: JSON.stringify([binding.sourceId, binding.namespace, binding.jackpotId]), jackpotId: binding.jackpotId, amount: "987654321" });
const source = (binding, records) => ({ id: binding.sourceId, namespace: binding.namespace, name: "Source", records });
const release = {
  release: { screen: { layers: [{ type: "odometer", binding: shared }] } },
  feed: { now: 1, sources: [source(shared, [row(shared), row(other)])], wins: [{ ...other, id: "wrong-win" }, { ...shared, id: "approved-win" }] },
};

test("a public projection grants precisely one published namespace and ID", () => {
  assert.deepEqual(subscriptions(layout), [ref]);
  const grant = projectBroadcast(ref, release);
  assert.equal(grant.feed.sources[0].records.length, 1);
  assert.equal(grant.feed.sources[0].records[0].jackpotId, "12");
  assert.deepEqual(grant.feed.wins.map(win => win.id), ["approved-win"]);
  const home = { now: 2, sources: [source(own, [row(own)])], wins: [] };
  const shown = displayFeed(home, [grant]);
  assert.deepEqual(shown.sources.flatMap(value => value.records.map(record => record.jackpotId)), ["1071", "12"]);
  assert.equal(home.sources.length, 1);
  assert.equal(layout.layers[1].binding, null);
  assert.deepEqual(broadcastScreen(layout, [grant]).layers[1].binding, shared);
});

test("unpublished or changed grants never resolve and other catalogue entries remain inaccessible", () => {
  assert.equal(projectBroadcast(ref, null), null);
  for (const layers of [
    [{ type: "odometer", binding: other }],
    [{ type: "odometer", hidden: true, binding: shared }],
    [{ type: "odometer", binding: shared, broadcast: ref }],
    [{ type: "odometer", binding: shared }, { type: "odometer", binding: other }],
    [{ type: "odometer", binding: { ...shared, namespace: "collector.normalized.v1" } }],
  ]) {
    assert.equal(projectBroadcast(ref, { ...release, release: { screen: { layers } } }), null);
  }
  assert.equal(validBroadcast({ ...ref, player: "https://example.invalid/studio" }), false);
  assert.equal(broadcastScreen(layout, []).layers[1].binding, null);
  assert.equal(subscriptions({ layers: [{ type: "odometer", hidden: true, broadcast: ref }] }).length, 0);
});
