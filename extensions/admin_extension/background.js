const DEFAULT_SERVER_URL = "http://127.0.0.1:3000";
const DEFAULT_ADMIN_KEY = "local-admin-key";

async function readBundledCustomConfig() {
  try {
    const resp = await fetch(chrome.runtime.getURL("custom_config.json"));
    if (resp.ok) return await resp.json();
  } catch (_) {}
  return {};
}

async function getServerConfig() {
  const [res, custom] = await Promise.all([
    chrome.storage.local.get(["admin_server_url", "admin_api_key"]),
    readBundledCustomConfig(),
  ]);
  const baseUrl = res.admin_server_url || custom.serverUrl || DEFAULT_SERVER_URL;
  return {
    serverUrl: String(baseUrl).replace(/\/+$/, ""),
    apiKey: res.admin_api_key || custom.apiKey || DEFAULT_ADMIN_KEY,
  };
}

async function saveCurrentAccount(label, email, poolGroup) {
  try {
    const cleanLabel = String(label || "").trim();
    if (!cleanLabel) return { ok: false, message: "Please enter an account label" };
    const cookies = await chrome.cookies.getAll({ domain: "lovable.dev" });
    if (!cookies || cookies.length === 0) {
      return { ok: false, message: "No lovable.dev cookies found. Log in to lovable.dev first." };
    }
    const { serverUrl, apiKey } = await getServerConfig();
    const resp = await fetch(`${serverUrl}/api/accounts`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": apiKey },
      body: JSON.stringify({
        label: cleanLabel,
        email: String(email || "").trim(),
        poolGroup: String(poolGroup || "default").trim() || "default",
        cookies,
      }),
    });
    return await resp.json();
  } catch (err) {
    return { ok: false, message: err.message || "Failed to save account" };
  }
}

async function listAccounts() {
  try {
    const { serverUrl, apiKey } = await getServerConfig();
    const resp = await fetch(`${serverUrl}/api/accounts`, {
      headers: { "x-api-key": apiKey },
    });
    return await resp.json();
  } catch (err) {
    return { ok: false, accounts: [], message: err.message };
  }
}

async function deleteAccount(accountId) {
  try {
    const { serverUrl, apiKey } = await getServerConfig();
    const resp = await fetch(`${serverUrl}/api/accounts/${encodeURIComponent(accountId)}`, {
      method: "DELETE",
      headers: { "x-api-key": apiKey },
    });
    return await resp.json();
  } catch (err) {
    return { ok: false, message: err.message };
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.action === "saveCurrentAccount") {
    saveCurrentAccount(msg.label, msg.email, msg.poolGroup).then(sendResponse);
    return true;
  }
  if (msg.action === "listAccounts") {
    listAccounts().then(sendResponse);
    return true;
  }
  if (msg.action === "deleteAccount") {
    deleteAccount(msg.accountId).then(sendResponse);
    return true;
  }
  if (msg.action === "openDashboard") {
    getServerConfig().then(({ serverUrl }) => {
      chrome.tabs.create({ url: `${serverUrl}/` });
      sendResponse({ ok: true });
    });
    return true;
  }
  if (msg.action === "getServerConfig") {
    getServerConfig().then(sendResponse);
    return true;
  }
  if (msg.action === "setServerConfig") {
    chrome.storage.local
      .set({ admin_server_url: msg.serverUrl, admin_api_key: msg.apiKey })
      .then(() => sendResponse({ ok: true }));
    return true;
  }
});
