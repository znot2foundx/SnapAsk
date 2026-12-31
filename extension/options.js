import { settings, credential, choice, keyName } from "./profiles.js";
import { apiPath } from "./api.js";
const $ = id => document.getElementById(id);
async function showShortcut() {
  const action = (await chrome.commands.getAll()).find(c => c.name === "_execute_action");
  $("shortcut").textContent = action?.shortcut || "未绑定，请设置 Alt + 4";
}
$("configure").onclick = () => chrome.tabs.create({url:"chrome://extensions/shortcuts"});
window.addEventListener("focus", showShortcut);
showShortcut();
const state = await settings();
const { profiles } = state;
const say = message => { $("status").textContent = message; };
let editing;
function endpoint() {
  $("endpoint").textContent = "填写到版本路径即可，自动添加 " + apiPath($("protocol").value);
}
async function edit(id) {
  editing = profiles.find(p => p.id === id);
  const item = editing;
  $("profiles").replaceChildren(...profiles.map(p => new Option(p.name, p.id)));
  if (!item) $("profiles").add(new Option("新服务", ""));
  $("profiles").value = item?.id || "";
  $("name").value = item?.name || "";
  $("model").value = item?.models.join(", ") || "";
  $("base").value = item?.base || "";
  $("protocol").value = item?.protocol || "chat";
  $("stream").checked = item?.stream !== false;
  $("key").value = "";
  $("remove").disabled = !item;
  $("clear").disabled = true;
  say("");
  endpoint();
  const hasKey = item && await credential(item);
  if (editing !== item) return;
  $("clear").disabled = !hasKey;
  $("key").placeholder = hasKey ? "已配置，留空沿用当前密钥" : "粘贴对应服务的密钥";
}
$("add").onclick = () => { edit(""); $("name").focus(); };
$("profiles").onchange = e => edit(e.target.value);
$("protocol").onchange = endpoint;
$("base").oninput = () => {
  $("key").value = "";
  $("key").placeholder = "请核对域名后填写密钥";
};
$("remember").checked = state.remember;
$("remember").onchange = () => chrome.storage.local.set({ remember:$("remember").checked });

$("settings").onsubmit = async event => {
  event.preventDefault();
  try {
    const url = new URL($("base").value.trim());
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash)
      throw new Error("请填写 HTTPS 基础地址，不含登录信息、查询参数或片段。");
    const base = url.href.replace(/\/+$/, "").replace(/\/(?:chat\/completions|responses)$/, "");
    const models = [...new Set($("model").value.split(/[,，\s]+/).filter(Boolean))];
    const name = $("name").value.trim(), key = $("key").value.trim();
    if (!models.length || !name || /\s/.test(key)) throw new Error("请核对名称、模型名和密钥。");
    const old = editing;
    const profile = { id:old?.id || crypto.randomUUID(), name, base, models,
      protocol:$("protocol").value, stream:$("stream").checked };
    const secret = key || (old && await credential(profile));
    if (!secret) throw new Error("请填写该地址对应的 API Key。");
    if (old) profiles.splice(profiles.indexOf(old), 1, profile);
    else profiles.push(profile);
    await chrome.storage.local.set({ profiles, selected:choice(profile.id, models[0]),
      [keyName(profile.id)]:{ base, key:secret } });
    await edit(profile.id);
    say("已保存。回到网页即可选择模型，首次发送时验证连接。");
  } catch (err) {
    say(err.message);
  }
};
$("clear").onclick = async () => {
  await chrome.storage.local.remove(keyName(editing.id));
  await edit(editing.id);
  say("已清除这个服务的密钥。");
};
$("remove").onclick = async () => {
  if (!editing || !confirm("删除这个服务和保存在本机的密钥？历史记录会保留。")) return;
  const old = editing;
  profiles.splice(profiles.indexOf(old),1);
  await chrome.storage.local.remove(keyName(old.id));
  const { selected } = await chrome.storage.local.get("selected");
  const first = profiles[0];
  await chrome.storage.local.set({ profiles, selected: selected && JSON.parse(selected)[0] !== old.id ?
    selected : first ? choice(first.id, first.models[0]) : "" });
  await edit(first?.id);
};
await edit(state.selected ? JSON.parse(state.selected)[0] : profiles[0]?.id);
