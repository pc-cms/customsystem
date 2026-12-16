import { upgradeProject } from "./renderer/model.mjs";
import { validateProject } from "./renderer/validate.mjs";
import type { Screen } from "./types";

const adapterFor = { "ace.raw.v1": "ace", "collector.normalized.v1": "collector" };

export function validateScreen(screen: Screen) {
  if ([screen.width, screen.height].some(value => value < 64 || value > 8192))
    throw new Error("Set both screen dimensions between 64 and 8192 pixels.");
  if (screen.layers.length > 100) throw new Error("A screen supports up to 100 layers.");
  const bindings = screen.layers.flatMap(layer => layer.binding ? [layer.binding] : []);
  const sources = bindings.map(binding => ({ id: binding.sourceId, adapter: adapterFor[binding.namespace] }));
  validateProject({ schemaVersion: 1, revision: 0, name: "Jackpot Studio", presets: [], screens: [screen] }, sources);
}

export function importScreens(input: string): Screen[] {
  const value = JSON.parse(input);
  const screens = Array.isArray(value?.screens) ? value.screens : [value];
  if (!screens.length || screens.length > 100) throw new Error("Choose one screen or a project with up to 100 screens.");
  const normalized = JSON.parse(JSON.stringify(screens).split('"/assets/').join('"/jackpot-assets/'));
  const imported = upgradeProject({ screens: normalized }).screens.map((s: Screen) => ({ ...s, id: crypto.randomUUID() }));
  imported.forEach(validateScreen);
  return imported;
}
