// Keep the large image separate so searches only load the text records.
let opening;
function database() {
  return opening ||= new Promise((resolve,reject) => {
    const req = indexedDB.open("snapask-history",1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("threads",{keyPath:"id"}).createIndex("updated","updated");
      req.result.createObjectStore("images");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function transaction(mode, fn) {
  const db = await database();
  return new Promise((resolve,reject) => {
    const tx = db.transaction(["threads","images"],mode);
    tx.onabort = () => reject(tx.error);
    const result = fn(tx.objectStore("threads"),tx.objectStore("images"));
    tx.oncomplete = () => resolve(result?.result);
  });
}
export const list = () => transaction("readonly", t => t.index("updated").getAll()).then(rows=>rows.reverse());
export const imageFor = id => transaction("readonly", (_,images) => images.get(id));
export const erase = id => transaction("readwrite", (threads,images) => {
  if (id) { threads.delete(id); images.delete(id); }
  else { threads.clear(); images.clear(); }
});
export function save(id, turns, model, base) {
  return transaction("readwrite",(threads,images) => {
    images.put(turns.map(t=>t.images || []),id);
    const text = turns.map(({role,content})=>({role,content}));
    threads.put({id, updated:Date.now(), turns:text, model, base});
    const all = threads.index("updated").getAllKeys();
    all.onsuccess = () => {
      for (const old of all.result.slice(0,-30)) {
        threads.delete(old);
        images.delete(old);
      }
    };
  });
}
