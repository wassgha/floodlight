/** Probe IndexedDB without throwing in opaque / storage-blocked contexts. */
export async function indexedDbAvailable(): Promise<boolean> {
  try {
    if (typeof indexedDB === "undefined") return false;
    return await new Promise((resolve) => {
      const req = indexedDB.open("floodlight-idb-probe");
      req.onsuccess = () => {
        try {
          req.result.close();
        } catch {
          // ignore
        }
        try {
          indexedDB.deleteDatabase("floodlight-idb-probe");
        } catch {
          // ignore
        }
        resolve(true);
      };
      req.onerror = () => resolve(false);
      req.onblocked = () => resolve(true);
    });
  } catch {
    return false;
  }
}
