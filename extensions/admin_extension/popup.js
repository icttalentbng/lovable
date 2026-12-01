document.addEventListener("DOMContentLoaded", () => {
  const accLabelInput = document.getElementById("accLabelInput");
  const accGroupInput = document.getElementById("accGroupInput");
  const accEmailInput = document.getElementById("accEmailInput");
  const saveAccBtn = document.getElementById("saveAccBtn");
  const refreshBtn = document.getElementById("refreshBtn");
  const accountsList = document.getElementById("accountsList");
  const openDashBtn = document.getElementById("openDashBtn");
  const serverUrlInput = document.getElementById("serverUrlInput");
  const apiKeyInput = document.getElementById("apiKeyInput");
  const saveServerBtn = document.getElementById("saveServerBtn");
  const statusMsg = document.getElementById("statusMsg");

  function setStatus(text, isOk = true) {
    statusMsg.textContent = text;
    statusMsg.className = "status " + (isOk ? "ok" : "err");
  }

  function loadAccounts() {
    chrome.runtime.sendMessage({ action: "listAccounts" }, (res) => {
      if (!res || !res.ok) {
        accountsList.textContent = (res && (res.message || res.error)) || "Failed to load";
        return;
      }
      const list = res.accounts || [];
      if (list.length === 0) {
        accountsList.textContent = "Pool is empty. Log in to lovable.dev and click Save.";
        return;
      }
      accountsList.innerHTML = "";
      list.forEach((acc) => {
        const row = document.createElement("div");
        row.className = "acc-item";
        const info = document.createElement("span");
        info.textContent = `#${acc.id} ${acc.label} [${acc.poolGroup || "default"}] (${acc.healthStatus || "?"})`;

        const delBtn = document.createElement("button");
        delBtn.className = "small danger";
        delBtn.textContent = "Del";
        delBtn.addEventListener("click", () => {
          chrome.runtime.sendMessage({ action: "deleteAccount", accountId: acc.id }, () => {
            loadAccounts();
            setStatus(`Deleted ${acc.label}`, true);
          });
        });

        row.appendChild(info);
        row.appendChild(delBtn);
        accountsList.appendChild(row);
      });
    });
  }

  chrome.runtime.sendMessage({ action: "getServerConfig" }, (cfg) => {
    if (cfg) {
      serverUrlInput.value = cfg.serverUrl || "";
      apiKeyInput.value = cfg.apiKey || "";
    }
    loadAccounts();
  });

  saveAccBtn.addEventListener("click", () => {
    const label = accLabelInput.value.trim();
    const poolGroup = accGroupInput.value.trim() || "default";
    const email = accEmailInput.value.trim();
    if (!label) return setStatus("Enter an account label", false);
    saveAccBtn.disabled = true;
    chrome.runtime.sendMessage({ action: "saveCurrentAccount", label, email, poolGroup }, (res) => {
      saveAccBtn.disabled = false;
      if (res && res.ok) {
        accLabelInput.value = "";
        accEmailInput.value = "";
        loadAccounts();
        setStatus(`Saved "${res.label}" (${res.cookieCount} cookies)`, true);
      } else {
        setStatus((res && (res.message || res.error)) || "Save failed", false);
      }
    });
  });

  refreshBtn.addEventListener("click", loadAccounts);

  openDashBtn.addEventListener("click", () => {
    chrome.runtime.sendMessage({ action: "openDashboard" });
  });

  saveServerBtn.addEventListener("click", () => {
    chrome.runtime.sendMessage(
      {
        action: "setServerConfig",
        serverUrl: serverUrlInput.value.trim(),
        apiKey: apiKeyInput.value.trim(),
      },
      () => {
        loadAccounts();
        setStatus("Admin config saved", true);
      }
    );
  });
});
