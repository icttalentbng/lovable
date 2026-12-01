(() => {
  "use strict";
  if (window.__SH_INJECT_BRIDGE_INSTALLED__) return;
  window.__SH_INJECT_BRIDGE_INSTALLED__ = true;

  let cachedToken = "";
  let cachedMagicUrl = "";

  function readTokenFromLocalStorage() {
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith("firebase:authUser:")) {
          const parsed = JSON.parse(localStorage.getItem(k) || "{}");
          const tok = parsed?.stsTokenManager?.accessToken;
          if (tok && String(tok).split(".").length === 3) return tok;
        }
      }
    } catch (_) {}
    return "";
  }

  function readTokenFromIndexedDB() {
    return new Promise((resolve) => {
      try {
        const req = indexedDB.open("firebaseLocalStorageDb");
        req.onsuccess = () => {
          try {
            const db = req.result;
            const tx = db.transaction("firebaseLocalStorage", "readonly");
            const store = tx.objectStore("firebaseLocalStorage");
            const all = store.getAll();
            all.onsuccess = () => {
              const items = all.result || [];
              const found = items.find(
                (x) => x && x.fbase_key && /^firebase:authUser:/.test(x.fbase_key)
              );
              const tok = found?.value?.stsTokenManager?.accessToken || "";
              resolve(tok && String(tok).split(".").length === 3 ? tok : "");
            };
            all.onerror = () => resolve("");
          } catch (_) {
            resolve("");
          }
        };
        req.onerror = () => resolve("");
      } catch (_) {
        resolve("");
      }
    });
  }

  async function getLovableToken() {
    if (cachedToken) return cachedToken;
    const ls = readTokenFromLocalStorage();
    if (ls) {
      cachedToken = ls;
      return ls;
    }
    const idb = await readTokenFromIndexedDB();
    if (idb) cachedToken = idb;
    return idb;
  }

  async function fetchProjectMagicLink() {
    try {
      const match = window.location.pathname.match(/\/projects\/([0-9a-fA-F-]+)/);
      if (!match) return "";
      const projectId = match[1];
      if (cachedMagicUrl && cachedMagicUrl.includes(projectId)) {
        return cachedMagicUrl;
      }
      const token = await getLovableToken();
      if (!token) return "";

      const resp = await fetch(`https://api.lovable.dev/projects/${projectId}/magic-codes`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!resp.ok) return "";
      const data = await resp.json();
      const codeId = data?.magic_codes?.[0]?.id;
      if (!codeId) return "";

      const magicUrl = `https://lovable.dev/projects/${projectId}?magic_link=${codeId}`;
      cachedMagicUrl = magicUrl;
      window.postMessage(
        { type: "SH_MAGIC_LINK_UPDATED", inviteUrl: magicUrl, projectId, token },
        "*"
      );
      return magicUrl;
    } catch (_) {
      return "";
    }
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window || !event.data) return;
    if (event.data.type === "SH_REFRESH_MAGIC_LINK") {
      cachedMagicUrl = "";
      fetchProjectMagicLink();
    }
  });

  // Periodically check for project magic link on SPA navigation
  let lastPath = "";
  setInterval(() => {
    if (window.location.pathname !== lastPath) {
      lastPath = window.location.pathname;
      fetchProjectMagicLink();
    }
  }, 1500);
  setTimeout(fetchProjectMagicLink, 1200);
})();
