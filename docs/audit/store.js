// Keeps the audit in progress across a reload.
//
// The walk takes twenty minutes or more and the desk tab sits there the whole
// time, so a stray close or a machine going to sleep should not mean reading
// the export in again. What is held is the parsed export, which carries
// resident names, so it stays on the machine, never syncs, and is thrown away
// once the audit is filed or a day has gone by.

const KEY = "apex.audit.current";
const DAY = 24 * 60 * 60 * 1000;

const area = () => {
  try {
    if (globalThis.chrome?.storage?.local) return chrome.storage.local;
  } catch {
    /* not in an extension page */
  }
  return null;
};

export async function save(state) {
  const body = { ...state, savedAt: Date.now() };
  const box = area();
  if (box) {
    await box.set({ [KEY]: body });
    return;
  }
  try {
    localStorage.setItem(KEY, JSON.stringify(body));
  } catch {
    /* private window with storage blocked: the audit still works, it just
       will not survive a reload. */
  }
}

export async function load() {
  const box = area();
  let body = null;
  try {
    if (box) body = (await box.get(KEY))?.[KEY] ?? null;
    else body = JSON.parse(localStorage.getItem(KEY) || "null");
  } catch {
    return null;
  }
  if (!body) return null;
  // Yesterday's audit is not worth resuming, and holding resident names
  // longer than the job needs them is not worth doing either.
  if (!body.savedAt || Date.now() - body.savedAt > DAY) {
    await clear();
    return null;
  }
  return body;
}

export async function clear() {
  const box = area();
  try {
    if (box) await box.remove(KEY);
    else localStorage.removeItem(KEY);
  } catch {
    /* nothing to clear */
  }
}
