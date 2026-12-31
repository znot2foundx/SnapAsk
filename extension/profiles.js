export const defaultBase = "https://api.openai.com/v1";
export const keyName = id => "auth:" + id;
export const choice = (id, model) => JSON.stringify([id, model]);

export async function settings() {
  let { profiles, selected, prefs, remember = true } =
    await chrome.storage.local.get(["profiles", "selected", "prefs", "remember"]);
  if (!profiles) {
    const base = prefs?.base || defaultBase;
    const model = prefs?.model || "gpt-5.4-mini";
    profiles = [{ id:"first", name:new URL(base).hostname, base, protocol:"chat", models:[model], stream:true }];
    selected = choice("first", model);
    await chrome.storage.local.set({ profiles, selected });
    await chrome.storage.local.remove("prefs");
  }
  return { profiles, selected, remember };
}

export function resolveModel(profiles, value) {
  for (const profile of profiles) {
    for (const model of profile.models) {
      if (value === choice(profile.id, model)) return { ...profile, model };
    }
  }
}

export async function credential(profile) {
  const slot = keyName(profile.id);
  const auth = (await chrome.storage.local.get(slot))[slot];
  return auth?.base === profile.base ? auth.key : "";
}
