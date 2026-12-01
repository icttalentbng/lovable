document.addEventListener("DOMContentLoaded", () => {
  const activateView = document.getElementById("activateView");
  const activeView = document.getElementById("activeView");
  const keyInput = document.getElementById("keyInput");
  const activateBtn = document.getElementById("activateBtn");
  const switchBtn = document.getElementById("switchBtn");
  const logoutBtn = document.getElementById("logoutBtn");
  const licKey = document.getElementById("licKey");
  const licMeta = document.getElementById("licMeta");
  const licCredits = document.getElementById("licCredits");
  const licUsed = document.getElementById("licUsed");
  const licDaily = document.getElementById("licDaily");
  const creditBar = document.getElementById("creditBar");
  const deviceIdEl = document.getElementById("deviceId");
  const aiModeBadge = document.getElementById("aiModeBadge");
  const aiTokensUsed = document.getElementById("aiTokensUsed");
  const aiOptCount = document.getElementById("aiOptCount");
  const aiProviderSelect = document.getElementById("aiProviderSelect");
  const geminiModelInput = document.getElementById("geminiModelInput");
  const geminiKeyInput = document.getElementById("geminiKeyInput");
  const customRuleInput = document.getElementById("customRuleInput");
  const saveAiBtn = document.getElementById("saveAiBtn");
  const resetStatsBtn = document.getElementById("resetStatsBtn");
  const serverUrlInput = document.getElementById("serverUrlInput");
  const apiKeyInput = document.getElementById("apiKeyInput");
  const saveServerBtn = document.getElementById("saveServerBtn");
  const statusMsg = document.getElementById("statusMsg");

  const DEFAULT_MODELS = {
    gemini: "gemini-2.5-flash",
    openai: "gpt-4o-mini",
    openrouter: "google/gemini-2.5-flash",
    groq: "llama-3.3-70b-versatile",
    local: "offline",
  };

  function setStatus(text, isOk = true) {
    statusMsg.textContent = text;
    statusMsg.className = "status " + (isOk ? "ok" : "err");
  }

  function renderLicense(lic) {
    if (lic && lic.license_key) {
      activateView.classList.add("hidden");
      activeView.classList.remove("hidden");
      const rem = Number(lic.credits ?? 0);
      const used = Number(lic.switch_count ?? 0);
      const total = rem + used;
      const pct = total > 0 ? Math.round((rem / total) * 100) : 0;
      licKey.textContent = lic.license_key;
      const exp = lic.expires_at ? ` | exp ${lic.expires_at.slice(0, 10)}` : "";
      licMeta.textContent = `${lic.pool_group || "default"}${exp}`;
      licCredits.textContent = rem;
      licUsed.textContent = used;
      licDaily.textContent = `${lic.daily_switches_count ?? 0}/${lic.daily_switch_limit ?? 50}`;
      creditBar.style.width = `${pct}%`;
    } else {
      activateView.classList.remove("hidden");
      activeView.classList.add("hidden");
    }
  }

  function loadAiSettings() {
    chrome.runtime.sendMessage({ action: "getAiSettings" }, (res) => {
      if (!res || !res.ok) return;
      aiProviderSelect.value = res.provider || "gemini";
      geminiKeyInput.value = res.apiKey || "";
      geminiModelInput.value = res.model || DEFAULT_MODELS[aiProviderSelect.value] || "gemini-2.5-flash";
      customRuleInput.value = res.customRule || "";
      aiTokensUsed.textContent = Number(res.stats?.totalTokensUsed || 0).toLocaleString();
      aiOptCount.textContent = res.stats?.optimizeCount || 0;
      if (res.apiKey && res.provider !== "local") {
        aiModeBadge.textContent = `BYOK (${res.provider})`;
        aiModeBadge.style.color = "#34d399";
      } else {
        aiModeBadge.textContent = "Local Rules";
        aiModeBadge.style.color = "#949bb0";
      }
    });
  }

  aiProviderSelect.addEventListener("change", () => {
    geminiModelInput.value = DEFAULT_MODELS[aiProviderSelect.value] || "";
  });

  chrome.runtime.sendMessage({ action: "getDeviceId" }, (id) => {
    if (id) deviceIdEl.textContent = id;
  });

  chrome.runtime.sendMessage({ action: "getServerConfig" }, (cfg) => {
    if (cfg) {
      serverUrlInput.value = cfg.serverUrl || "";
      apiKeyInput.value = cfg.apiKey || "";
    }
  });

  chrome.runtime.sendMessage({ action: "getLicense" }, renderLicense);
  loadAiSettings();

  activateBtn.addEventListener("click", () => {
    const key = keyInput.value.trim();
    if (!key) return setStatus("Please enter a license key", false);
    activateBtn.disabled = true;
    setStatus("Verifying...");
    chrome.runtime.sendMessage({ action: "verifyLicense", key }, (res) => {
      activateBtn.disabled = false;
      if (res && res.ok) {
        renderLicense(res.license);
        setStatus("License activated!", true);
      } else {
        setStatus((res && res.message) || "Activation failed", false);
      }
    });
  });

  switchBtn.addEventListener("click", () => {
    switchBtn.disabled = true;
    setStatus("Switching account...");
    chrome.runtime.sendMessage({ action: "switchAccount" }, (res) => {
      switchBtn.disabled = false;
      if (res && res.ok) {
        const rem = Number(res.credits ?? 0);
        const used = Number(res.switchCount ?? 0);
        const total = rem + used;
        licCredits.textContent = rem;
        licUsed.textContent = used;
        licDaily.textContent = `${res.dailySwitchesCount ?? 0}/${res.dailySwitchLimit ?? 50}`;
        creditBar.style.width = `${total > 0 ? Math.round((rem / total) * 100) : 0}%`;
        setStatus("Switched successfully!", true);
      } else {
        setStatus((res && res.message) || "Switch failed", false);
      }
    });
  });

  logoutBtn.addEventListener("click", () => {
    chrome.runtime.sendMessage({ action: "logoutLicense" }, () => {
      renderLicense(null);
      setStatus("Logged out", true);
    });
  });

  saveAiBtn.addEventListener("click", () => {
    chrome.runtime.sendMessage(
      {
        action: "setAiSettings",
        provider: aiProviderSelect.value,
        apiKey: geminiKeyInput.value.trim(),
        model: geminiModelInput.value.trim(),
        customRule: customRuleInput.value.trim(),
      },
      () => {
        loadAiSettings();
        setStatus("AI settings saved locally!", true);
      }
    );
  });

  resetStatsBtn.addEventListener("click", () => {
    chrome.runtime.sendMessage({ action: "resetAiStats" }, () => {
      loadAiSettings();
      setStatus("Token counter reset", true);
    });
  });

  saveServerBtn.addEventListener("click", () => {
    chrome.runtime.sendMessage(
      {
        action: "setServerConfig",
        serverUrl: serverUrlInput.value.trim(),
        apiKey: apiKeyInput.value.trim(),
      },
      () => setStatus("Connection settings saved", true)
    );
  });
});
