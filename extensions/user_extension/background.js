const DEFAULT_SERVER_URL = "http://127.0.0.1:3000";
const DEFAULT_CLIENT_KEY = "local-client-key";

const PROVIDER_DEFAULTS = {
  gemini: { model: "gemini-2.5-flash" },
  openai: { model: "gpt-4o-mini", url: "https://api.openai.com/v1/chat/completions" },
  openrouter: { model: "google/gemini-2.5-flash", url: "https://openrouter.ai/api/v1/chat/completions" },
  groq: { model: "llama-3.3-70b-versatile", url: "https://api.groq.com/openai/v1/chat/completions" },
};

const BUILTIN_TEMPLATES = [
  {
    id: "builtin_crud",
    name: "Admin CRUD + Table",
    preset: "feature",
    text: "Build a clean Admin CRUD page with search, filter, create/edit modal, and delete confirmation. Keep existing layout and responsive design.",
    builtin: true,
  },
  {
    id: "builtin_auth",
    name: "Supabase Auth + Protected Routes",
    preset: "feature",
    text: "Add login/signup flow with email & password, session persistence, and protected routes redirecting unauthenticated users to /login.",
    builtin: true,
  },
  {
    id: "builtin_fix",
    name: "Minimal Bug Fix",
    preset: "bugfix",
    text: "Fix only the specific bug described below without changing unrelated UI or rewriting working files:\n- Bug: ",
    builtin: true,
  },
];

const PRESET_RULES = {
  feature:
    "Implement cleanly in a single pass. Keep existing design, routes, and working logic intact. Avoid unnecessary refactoring or placeholder data.",
  bugfix:
    "Identify the exact root cause and apply the minimal, surgical fix. Do NOT redesign unrelated UI or rewrite working components.",
  ui: "Update only the requested visual/layout elements. Maintain consistent spacing, responsive behavior, and existing state/API bindings.",
  refactor:
    "Consolidate duplicate logic into clean reusable helpers without changing external behavior or UI.",
};

function estimateTokens(text) {
  const s = String(text || "");
  return s ? Math.max(1, Math.ceil(s.length / 4)) : 0;
}

function ruleBasedOptimize(rawPrompt, preset = "feature", customRule = "") {
  let cleaned = String(rawPrompt || "").replace(/\r\n?/g, "\n").trim();
  if (!cleaned) return "";
  cleaned = cleaned
    .replace(/^(?:hi|hello|hey|please|pls|ช่วย|รบกวนช่วย|อยากให้ช่วย)\b[\s,.:!-]*/i, "")
    .replace(/\b(?:thank you|thanks|ขอบคุณครับ|ขอบคุณค่ะ|นะครับ|นะคะ)\b[.!]*$/i, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  const rule = PRESET_RULES[preset] || PRESET_RULES.feature;
  const extra = customRule ? `\n- ${customRule.trim()}` : "";
  return `## Task\n${cleaned}\n\n## Execution Rules (One-Shot Precision)\n- ${rule}${extra}\n- Make all required changes completely in this turn to avoid follow-up fixes.`;
}

async function readBundledCustomConfig() {
  try {
    const resp = await fetch(chrome.runtime.getURL("custom_config.json"));
    if (resp.ok) return await resp.json();
  } catch (_) {}
  return {};
}

async function generateHardwareDeviceId() {
  try {
    const ua = navigator.userAgent || "";
    const match = ua.match(/\(([^)]+)\)/);
    const osPart = match ? match[1] : navigator.platform || "unknown-os";
    const raw = [
      osPart,
      navigator.hardwareConcurrency || 0,
      navigator.deviceMemory || 0,
      typeof Intl !== "undefined" && Intl.DateTimeFormat ? Intl.DateTimeFormat().resolvedOptions().timeZone || "" : "",
      (navigator.languages && navigator.languages[0]) || navigator.language || "",
    ].join("|");
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
    const hex = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
    return "dev-hw-" + hex.slice(0, 14);
  } catch (_) {
    return "dev-hw-" + (navigator.hardwareConcurrency || 4) + "-" + (navigator.deviceMemory || 8);
  }
}

async function getDeviceId() {
  try {
    const stored = await chrome.storage.local.get(["selfhost_device_id"]);
    if (stored?.selfhost_device_id?.startsWith("dev-hw-")) return stored.selfhost_device_id;
  } catch (_) {}
  const id = await generateHardwareDeviceId();
  await chrome.storage.local.set({ selfhost_device_id: id }).catch(() => {});
  return id;
}

async function getServerConfig() {
  const [res, custom] = await Promise.all([
    chrome.storage.local.get(["user_server_url", "user_api_key"]),
    readBundledCustomConfig(),
  ]);
  const baseUrl = res.user_server_url || custom.serverUrl || DEFAULT_SERVER_URL;
  return {
    serverUrl: String(baseUrl).replace(/\/+$/, ""),
    apiKey: res.user_api_key || custom.apiKey || DEFAULT_CLIENT_KEY,
  };
}

async function verifyLicense(rawKey) {
  try {
    const licenseKey = String(rawKey || "").trim().toUpperCase();
    if (!licenseKey) return { ok: false, message: "Please enter a license key" };
    const hwid = await getDeviceId();
    const { serverUrl } = await getServerConfig();
    const resp = await fetch(`${serverUrl}/api/verify-license`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ licenseKey, hwid }),
    });
    const data = await resp.json();
    if (data && data.ok) {
      await chrome.storage.local.set({ selfhost_license: data.license });
      return { ok: true, license: data.license };
    }
    await chrome.storage.local.remove(["selfhost_license"]);
    return { ok: false, message: (data && data.message) || "Invalid or deactivated license key" };
  } catch (err) {
    return { ok: false, message: err.message || "Failed to connect to server" };
  }
}

async function clearLovableCookies() {
  const all = await chrome.cookies.getAll({});
  for (const c of all) {
    if (!c.domain || !c.domain.includes("lovable.dev")) continue;
    if (c.name.startsWith("lovable-") || c.name.includes("session") || c.name === "__dpl") {
      const proto = c.secure ? "https:" : "http:";
      const domain = c.domain.replace(/^\./, "");
      await chrome.cookies.remove({ url: `${proto}//${domain}${c.path || "/"}`, name: c.name, storeId: c.storeId }).catch(() => {});
    }
  }
}

async function injectLovableCookies(cookies) {
  for (const c of cookies) {
    if (!c.domain || !c.domain.includes("lovable.dev")) continue;
    const proto = c.secure !== false ? "https:" : "http:";
    const host = c.domain.startsWith(".") ? c.domain.slice(1) : c.domain;
    const payload = {
      url: `${proto}//${host}${c.path || "/"}`,
      name: c.name,
      value: c.value,
      path: c.path || "/",
      secure: c.secure !== undefined ? Boolean(c.secure) : true,
      httpOnly: c.httpOnly !== undefined ? Boolean(c.httpOnly) : false,
    };
    if (c.domain.startsWith(".")) payload.domain = c.domain;
    if (c.sameSite) {
      const ss = String(c.sameSite).toLowerCase();
      if (ss === "none" || ss === "no_restriction") {
        payload.sameSite = "no_restriction";
        payload.secure = true;
      } else if (ss === "lax" || ss === "strict") {
        payload.sameSite = ss;
      }
    }
    if (c.expirationDate) payload.expirationDate = c.expirationDate;
    await chrome.cookies.set(payload).catch(() => {});
  }
}

async function switchAccount(explicitInviteUrl) {
  try {
    const stored = await chrome.storage.local.get(["selfhost_license", "selfhost_invite_url"]);
    const licenseKey = stored.selfhost_license?.license_key || "";
    if (!licenseKey) return { ok: false, message: "No active license key. Activate first." };

    const inviteUrl = explicitInviteUrl || stored.selfhost_invite_url || null;
    const { serverUrl, apiKey } = await getServerConfig();
    const resp = await fetch(`${serverUrl}/api/switch`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": apiKey },
      body: JSON.stringify({ licenseKey, inviteUrl }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.success || !data.session) {
      return { ok: false, message: data.message || data.error || `Server error (${resp.status})` };
    }

    const cookies = data.session.cookies || [];
    if (cookies.length > 0) {
      await clearLovableCookies();
      await injectLovableCookies(cookies);
    }

    if (stored.selfhost_license) {
      stored.selfhost_license.credits = data.credits;
      stored.selfhost_license.switch_count = data.switchCount;
      stored.selfhost_license.daily_switches_count = data.dailySwitchesCount;
      await chrome.storage.local.set({ selfhost_license: stored.selfhost_license });
    }

    try {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      const activeTab = tabs && tabs[0];
      if (activeTab?.url?.includes("lovable.dev")) {
        if (data.targetUrl) await chrome.tabs.update(activeTab.id, { url: data.targetUrl });
        else await chrome.tabs.reload(activeTab.id);
      }
    } catch (_) {}

    return {
      ok: true,
      label: data.label,
      credits: data.credits,
      switchCount: data.switchCount,
      dailySwitchesCount: data.dailySwitchesCount,
      dailySwitchLimit: data.dailySwitchLimit,
    };
  } catch (err) {
    return { ok: false, message: err.message || "Failed to connect to server" };
  }
}

async function recordAiHistoryAndStats({ rawPrompt, optimizedPrompt, preset, mode, inputTokens, outputTokens, totalTokens }) {
  const res = await chrome.storage.local.get(["local_ai_stats", "prompt_history"]);
  const stats = res.local_ai_stats || { totalTokensUsed: 0, optimizeCount: 0, lastTokens: 0 };
  stats.totalTokensUsed = Number(stats.totalTokensUsed || 0) + Number(totalTokens || 0);
  stats.optimizeCount = Number(stats.optimizeCount || 0) + 1;
  stats.lastTokens = Number(totalTokens || 0);

  const history = Array.isArray(res.prompt_history) ? res.prompt_history : [];
  history.unshift({
    id: Date.now().toString(36),
    timestamp: new Date().toISOString(),
    preset,
    mode,
    rawPrompt,
    optimizedPrompt,
    inputTokens,
    outputTokens,
    totalTokens,
  });
  if (history.length > 20) history.length = 20;

  await chrome.storage.local.set({ local_ai_stats: stats, prompt_history: history });
  return { stats, history };
}

async function callProviderOptimize({ provider, apiKey, model, prompt, preset, customRule }) {
  const systemMsg =
    "Rewrite the user's prompt for Lovable (AI web app builder) so it succeeds in ONE shot, saving credits. " +
    "Make it concise, structured (Task, Requirements, Constraints), preserve all specific details/URLs/names, " +
    "and forbid unrelated changes. Output ONLY the improved prompt." +
    (customRule ? `\nAdditional User Rule: ${customRule}` : "");

  const userContent = `Preset: ${preset}\nUser Prompt:\n${prompt}`;

  if (provider === "gemini") {
    const m = model || PROVIDER_DEFAULTS.gemini.model;
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const resp = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contents: [{ parts: [{ text: `${systemMsg}\n\n${userContent}` }] }] }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data?.error?.message || `Gemini HTTP ${resp.status}`);
    const out = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    if (!out) throw new Error("Empty response from Gemini");
    const meta = data.usageMetadata || {};
    return {
      text: out,
      inputTokens: Number(meta.promptTokenCount || estimateTokens(prompt)),
      outputTokens: Number(meta.candidatesTokenCount || estimateTokens(out)),
      totalTokens: Number(meta.totalTokenCount || 0) || estimateTokens(prompt) + estimateTokens(out),
      mode: `gemini:${m}`,
    };
  }

  // OpenAI-compatible (openai, openrouter, groq)
  const cfg = PROVIDER_DEFAULTS[provider];
  if (!cfg) throw new Error("Unknown provider");
  const m = model || cfg.model;
  const resp = await fetch(cfg.url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: m,
      messages: [
        { role: "system", content: systemMsg },
        { role: "user", content: userContent },
      ],
      temperature: 0.3,
    }),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(data?.error?.message || `${provider} HTTP ${resp.status}`);
  const out = data?.choices?.[0]?.message?.content?.trim();
  if (!out) throw new Error(`Empty response from ${provider}`);
  const usage = data.usage || {};
  return {
    text: out,
    inputTokens: Number(usage.prompt_tokens || estimateTokens(prompt)),
    outputTokens: Number(usage.completion_tokens || estimateTokens(out)),
    totalTokens: Number(usage.total_tokens || 0) || estimateTokens(prompt) + estimateTokens(out),
    mode: `${provider}:${m}`,
  };
}

async function optimizePrompt(rawPrompt, preset = "feature") {
  const prompt = String(rawPrompt || "").trim();
  if (!prompt) return { ok: false, message: "Prompt is empty" };

  const inputTokens = estimateTokens(prompt);
  const res = await chrome.storage.local.get([
    "user_ai_provider",
    "user_gemini_api_key",
    "user_gemini_model",
    "user_custom_system_rule",
  ]);
  const provider = (res.user_ai_provider || "gemini").toLowerCase();
  const apiKey = (res.user_gemini_api_key || "").trim();
  const model = (res.user_gemini_model || "").trim();
  const customRule = (res.user_custom_system_rule || "").trim();

  if (apiKey && provider !== "local") {
    try {
      const aiRes = await callProviderOptimize({ provider, apiKey, model, prompt, preset, customRule });
      const { stats } = await recordAiHistoryAndStats({
        rawPrompt: prompt,
        optimizedPrompt: aiRes.text,
        preset,
        mode: aiRes.mode,
        inputTokens: aiRes.inputTokens,
        outputTokens: aiRes.outputTokens,
        totalTokens: aiRes.totalTokens,
      });
      return {
        ok: true,
        optimizedPrompt: aiRes.text,
        mode: aiRes.mode,
        inputTokens: aiRes.inputTokens,
        outputTokens: aiRes.outputTokens,
        totalTokens: aiRes.totalTokens,
        stats,
      };
    } catch (err) {
      const fallback = ruleBasedOptimize(prompt, preset, customRule);
      const outTok = estimateTokens(fallback);
      const { stats } = await recordAiHistoryAndStats({
        rawPrompt: prompt,
        optimizedPrompt: fallback,
        preset,
        mode: "local_fallback",
        inputTokens,
        outputTokens: outTok,
        totalTokens: 0,
      });
      return {
        ok: true,
        optimizedPrompt: fallback,
        mode: "local_fallback",
        warning: err.message,
        inputTokens,
        outputTokens: outTok,
        totalTokens: 0,
        stats,
      };
    }
  }

  const optimized = ruleBasedOptimize(prompt, preset, customRule);
  const outTok = estimateTokens(optimized);
  const { stats } = await recordAiHistoryAndStats({
    rawPrompt: prompt,
    optimizedPrompt: optimized,
    preset,
    mode: "local_rules",
    inputTokens,
    outputTokens: outTok,
    totalTokens: 0,
  });
  return {
    ok: true,
    optimizedPrompt: optimized,
    mode: "local_rules",
    inputTokens,
    outputTokens: outTok,
    totalTokens: 0,
    stats,
  };
}

chrome.runtime.onInstalled.addListener(async () => {
  await getDeviceId();
  const custom = await readBundledCustomConfig();
  const res = await chrome.storage.local.get(["selfhost_prompt_wrap"]);
  if (res.selfhost_prompt_wrap === undefined) {
    await chrome.storage.local.set({ selfhost_prompt_wrap: custom.autoWrapDefault !== false });
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.action === "verifyLicense") {
    verifyLicense(msg.key).then(sendResponse);
    return true;
  }
  if (msg.action === "getLicense") {
    chrome.storage.local.get(["selfhost_license"], async (res) => {
      const key = res.selfhost_license?.license_key;
      if (!key) return sendResponse(null);
      const check = await verifyLicense(key);
      sendResponse(check.ok ? check.license : null);
    });
    return true;
  }
  if (msg.action === "getDeviceId") {
    getDeviceId().then(sendResponse);
    return true;
  }
  if (msg.action === "logoutLicense") {
    chrome.storage.local.remove(["selfhost_license"]).then(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg.action === "switchAccount") {
    switchAccount(msg.inviteUrl).then(sendResponse);
    return true;
  }
  if (msg.action === "optimizePrompt") {
    optimizePrompt(msg.prompt, msg.preset).then(sendResponse);
    return true;
  }
  if (msg.action === "getAiSettings") {
    chrome.storage.local
      .get(["user_ai_provider", "user_gemini_api_key", "user_gemini_model", "user_custom_system_rule", "local_ai_stats"])
      .then((res) =>
        sendResponse({
          ok: true,
          provider: res.user_ai_provider || "gemini",
          apiKey: res.user_gemini_api_key || "",
          model: res.user_gemini_model || "gemini-2.5-flash",
          customRule: res.user_custom_system_rule || "",
          stats: res.local_ai_stats || { totalTokensUsed: 0, optimizeCount: 0, lastTokens: 0 },
        })
      );
    return true;
  }
  if (msg.action === "setAiSettings") {
    chrome.storage.local
      .set({
        user_ai_provider: String(msg.provider || "gemini").trim().toLowerCase(),
        user_gemini_api_key: String(msg.apiKey || "").trim(),
        user_gemini_model: String(msg.model || "").trim(),
        user_custom_system_rule: String(msg.customRule || "").trim(),
      })
      .then(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg.action === "resetAiStats") {
    chrome.storage.local
      .set({ local_ai_stats: { totalTokensUsed: 0, optimizeCount: 0, lastTokens: 0 } })
      .then(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg.action === "getTemplates") {
    chrome.storage.local.get(["user_prompt_templates"]).then((res) => {
      const custom = Array.isArray(res.user_prompt_templates) ? res.user_prompt_templates : [];
      sendResponse({ ok: true, templates: [...BUILTIN_TEMPLATES, ...custom] });
    });
    return true;
  }
  if (msg.action === "saveTemplate") {
    chrome.storage.local.get(["user_prompt_templates"]).then(async (res) => {
      const custom = Array.isArray(res.user_prompt_templates) ? res.user_prompt_templates : [];
      custom.push({
        id: "tpl_" + Date.now().toString(36),
        name: String(msg.name || "Custom Template").trim(),
        preset: String(msg.preset || "feature"),
        text: String(msg.text || "").trim(),
        builtin: false,
      });
      await chrome.storage.local.set({ user_prompt_templates: custom });
      sendResponse({ ok: true });
    });
    return true;
  }
  if (msg.action === "deleteTemplate") {
    chrome.storage.local.get(["user_prompt_templates"]).then(async (res) => {
      const custom = (Array.isArray(res.user_prompt_templates) ? res.user_prompt_templates : []).filter(
        (t) => t.id !== msg.id
      );
      await chrome.storage.local.set({ user_prompt_templates: custom });
      sendResponse({ ok: true });
    });
    return true;
  }
  if (msg.action === "getPromptHistory") {
    chrome.storage.local.get(["prompt_history"]).then((res) => {
      sendResponse({ ok: true, history: Array.isArray(res.prompt_history) ? res.prompt_history : [] });
    });
    return true;
  }
  if (msg.action === "clearPromptHistory") {
    chrome.storage.local.set({ prompt_history: [] }).then(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg.action === "saveInviteUrl") {
    chrome.storage.local.set({ selfhost_invite_url: msg.inviteUrl || "" }).then(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg.action === "getInviteUrl") {
    chrome.storage.local.get(["selfhost_invite_url"]).then((res) => sendResponse({ ok: true, inviteUrl: res.selfhost_invite_url || "" }));
    return true;
  }
  if (msg.action === "getPromptWrap") {
    chrome.storage.local.get(["selfhost_prompt_wrap"]).then((res) => sendResponse({ ok: true, enabled: res.selfhost_prompt_wrap !== false }));
    return true;
  }
  if (msg.action === "setPromptWrap") {
    chrome.storage.local.set({ selfhost_prompt_wrap: Boolean(msg.enabled) }).then(() => sendResponse({ ok: true, enabled: Boolean(msg.enabled) }));
    return true;
  }
  if (msg.action === "getServerConfig") {
    getServerConfig().then(sendResponse);
    return true;
  }
  if (msg.action === "setServerConfig") {
    chrome.storage.local
      .set({ user_server_url: msg.serverUrl, user_api_key: msg.apiKey })
      .then(() => sendResponse({ ok: true }));
    return true;
  }
});
