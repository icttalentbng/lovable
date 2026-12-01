(() => {
  "use strict";
  if (window.top !== window) return;
  if (window.__SH_USER_PANEL_INSTALLED__) return;
  window.__SH_USER_PANEL_INSTALLED__ = true;

  let currentInviteUrl = "";
  let lastRawPrompt = "";

  window.addEventListener("message", (event) => {
    if (event.source !== window || !event.data) return;
    if (event.data.type === "SH_MAGIC_LINK_UPDATED" && event.data.inviteUrl) {
      currentInviteUrl = event.data.inviteUrl;
      chrome.runtime.sendMessage({ action: "saveInviteUrl", inviteUrl: currentInviteUrl });
      const badge = document.getElementById("sh-magic-badge");
      if (badge) {
        badge.textContent = "● Magic Link Ready";
        badge.style.color = "#34d399";
      }
    }
  });

  function findEditor() {
    const selectors = [
      '[data-lexical-editor="true"]',
      '[contenteditable="true"][role="textbox"]',
      "textarea[placeholder]",
      "textarea",
      '[contenteditable="true"]',
    ];
    for (const sel of selectors) {
      const el = [...document.querySelectorAll(sel)].find(
        (x) => x.offsetWidth || x.offsetHeight || x.getClientRects().length
      );
      if (el) return el;
    }
    return null;
  }

  function readEditor(el) {
    if (!el) return "";
    return el.matches("textarea,input") ? el.value : el.innerText || el.textContent || "";
  }

  function writeEditor(el, text) {
    if (!el) return;
    if (el.matches("textarea,input")) {
      const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      if (setter) setter.call(el, text);
      else el.value = text;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return;
    }
    el.focus();
    try {
      const sel = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(el);
      sel.removeAllRanges();
      sel.addRange(range);
      if (document.execCommand("insertText", false, text)) return;
    } catch (_) {}
    el.textContent = text;
    el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
  }

  function estTokens(s) {
    const t = String(s || "").trim();
    return t ? Math.max(1, Math.ceil(t.length / 4)) : 0;
  }

  function mountPanel() {
    if (document.getElementById("sh-floating-root")) return;
    const root = document.createElement("div");
    root.id = "sh-floating-root";
    root.style.cssText =
      "position:fixed;bottom:18px;right:18px;z-index:2147483647;font-family:system-ui,-apple-system,sans-serif;";

    root.innerHTML = `
      <div id="sh-panel-card" style="display:none;width:320px;background:rgba(12,14,22,0.97);backdrop-filter:blur(14px);color:#e6e8f0;border:1px solid #2b3044;border-radius:12px;padding:14px;box-shadow:0 18px 40px rgba(0,0,0,0.55);margin-bottom:10px;font-size:12px;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
          <strong style="font-size:13px;">Yalla AI Pro</strong>
          <span id="sh-magic-badge" style="font-size:10px;color:#9aa0b4;">○ No Magic Link</span>
        </div>

        <div style="display:flex;gap:4px;margin-bottom:10px;background:#141826;padding:3px;border-radius:8px;">
          <button class="sh-tab" data-tab="tools" style="flex:1;padding:5px;border:0;border-radius:6px;background:#262d45;color:#fff;font-size:11px;font-weight:600;cursor:pointer;">Tools</button>
          <button class="sh-tab" data-tab="templates" style="flex:1;padding:5px;border:0;border-radius:6px;background:transparent;color:#949bb0;font-size:11px;font-weight:600;cursor:pointer;">Templates</button>
          <button class="sh-tab" data-tab="history" style="flex:1;padding:5px;border:0;border-radius:6px;background:transparent;color:#949bb0;font-size:11px;font-weight:600;cursor:pointer;">History</button>
        </div>

        <!-- TAB: TOOLS -->
        <div id="sh-pane-tools">
          <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-bottom:10px;">
            <div style="background:#141826;border:1px solid #23283d;border-radius:7px;padding:6px;text-align:center;">
              <div id="sh-cr-rem" style="font-weight:700;font-size:13px;color:#34d399;">-</div>
              <div style="font-size:9px;color:#949bb0;">Credits Left</div>
            </div>
            <div style="background:#141826;border:1px solid #23283d;border-radius:7px;padding:6px;text-align:center;">
              <div id="sh-cr-used" style="font-weight:700;font-size:13px;color:#f59e0b;">-</div>
              <div style="font-size:9px;color:#949bb0;">Credits Used</div>
            </div>
            <div style="background:#141826;border:1px solid #23283d;border-radius:7px;padding:6px;text-align:center;">
              <div id="sh-ai-tok" style="font-weight:700;font-size:13px;color:#38bdf8;">0</div>
              <div style="font-size:9px;color:#949bb0;">AI Tokens Used</div>
            </div>
          </div>

          <div style="margin-bottom:10px;">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
              <label style="font-size:11px;color:#9aa0b4;">Smart Prompt Mode</label>
              <span id="sh-editor-tok" style="font-size:10px;color:#949bb0;">Editor: ~0 tok</span>
            </div>
            <select id="sh-preset" style="width:100%;padding:7px;border-radius:7px;background:#181b28;color:#fff;border:1px solid #2b3044;font-size:12px;">
              <option value="feature">One-Shot Feature (Structured)</option>
              <option value="bugfix">Bug Fix (Minimal Diff)</option>
              <option value="ui">UI Polish (Keep Logic)</option>
              <option value="refactor">Clean Refactor</option>
            </select>
            <div style="display:flex;gap:6px;margin-top:6px;">
              <button id="sh-opt-btn" style="flex:1;padding:8px;border:0;border-radius:7px;background:linear-gradient(90deg,#7c3aed,#06b6d4);color:#fff;font-weight:600;cursor:pointer;">Optimize Prompt</button>
              <button id="sh-undo-btn" title="Restore original prompt" style="display:none;padding:8px 10px;border:1px solid #2b3044;border-radius:7px;background:#1d2233;color:#e6e8f0;cursor:pointer;">Undo</button>
            </div>
          </div>

          <label style="display:flex;align-items:center;gap:6px;margin-bottom:10px;cursor:pointer;font-size:12px;">
            <input type="checkbox" id="sh-wrap-toggle" checked />
            Auto-Wrap as prompt.txt
          </label>

          <button id="sh-switch-btn" style="width:100%;padding:9px;border:0;border-radius:7px;background:#1f6feb;color:#fff;cursor:pointer;font-size:12px;font-weight:600;">⚡ Switch Account (Continue Project)</button>
        </div>

        <!-- TAB: TEMPLATES -->
        <div id="sh-pane-templates" style="display:none;">
          <div id="sh-tpl-list" style="max-height:170px;overflow-y:auto;margin-bottom:8px;"></div>
          <div style="display:flex;gap:6px;">
            <input id="sh-tpl-name" placeholder="New template name" style="flex:1;padding:6px 8px;border-radius:6px;border:1px solid #2b3044;background:#181b28;color:#fff;font-size:11px;" />
            <button id="sh-tpl-save" style="padding:6px 10px;border:0;border-radius:6px;background:#16a34a;color:#fff;font-size:11px;font-weight:600;cursor:pointer;">+ Save</button>
          </div>
        </div>

        <!-- TAB: HISTORY -->
        <div id="sh-pane-history" style="display:none;">
          <div id="sh-hist-list" style="max-height:190px;overflow-y:auto;margin-bottom:8px;"></div>
          <button id="sh-hist-clear" style="width:100%;padding:6px;border:1px solid #2b3044;border-radius:6px;background:#1c2033;color:#cbd5e1;font-size:11px;cursor:pointer;">Clear History</button>
        </div>

        <div id="sh-panel-status" style="margin-top:8px;font-size:11px;min-height:14px;color:#9aa0b4;"></div>
      </div>
      <button id="sh-toggle-btn" style="float:right;padding:9px 14px;border:1px solid #3b425c;border-radius:999px;background:#141724;color:#fff;font-size:12px;font-weight:600;cursor:pointer;box-shadow:0 6px 18px rgba(0,0,0,0.45);">⚡ AI Tools</button>
    `;

    (document.body || document.documentElement).appendChild(root);

    const card = document.getElementById("sh-panel-card");
    const toggleBtn = document.getElementById("sh-toggle-btn");
    const optBtn = document.getElementById("sh-opt-btn");
    const undoBtn = document.getElementById("sh-undo-btn");
    const presetSel = document.getElementById("sh-preset");
    const wrapToggle = document.getElementById("sh-wrap-toggle");
    const switchBtn = document.getElementById("sh-switch-btn");
    const statusEl = document.getElementById("sh-panel-status");
    const crRem = document.getElementById("sh-cr-rem");
    const crUsed = document.getElementById("sh-cr-used");
    const aiTok = document.getElementById("sh-ai-tok");
    const edTok = document.getElementById("sh-editor-tok");
    const tplList = document.getElementById("sh-tpl-list");
    const tplName = document.getElementById("sh-tpl-name");
    const tplSave = document.getElementById("sh-tpl-save");
    const histList = document.getElementById("sh-hist-list");
    const histClear = document.getElementById("sh-hist-clear");

    function setPanelStatus(msg, ok = true) {
      statusEl.textContent = msg;
      statusEl.style.color = ok ? "#34d399" : "#f87171";
    }

    root.querySelectorAll(".sh-tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        root.querySelectorAll(".sh-tab").forEach((b) => {
          b.style.background = "transparent";
          b.style.color = "#949bb0";
        });
        btn.style.background = "#262d45";
        btn.style.color = "#fff";
        ["tools", "templates", "history"].forEach((t) => {
          document.getElementById("sh-pane-" + t).style.display = t === btn.dataset.tab ? "block" : "none";
        });
        if (btn.dataset.tab === "templates") loadTemplates();
        if (btn.dataset.tab === "history") loadHistory();
      });
    });

    function loadTemplates() {
      chrome.runtime.sendMessage({ action: "getTemplates" }, (res) => {
        if (!res || !res.ok) return;
        tplList.innerHTML = "";
        res.templates.forEach((t) => {
          const item = document.createElement("div");
          item.style.cssText = "background:#141826;border:1px solid #23283d;border-radius:7px;padding:7px;margin-bottom:6px;";
          const title = document.createElement("div");
          title.style.cssText = "font-weight:600;font-size:11px;margin-bottom:4px;display:flex;justify-content:space-between;";
          title.textContent = t.name;
          const row = document.createElement("div");
          row.style.cssText = "display:flex;gap:6px;";
          const ins = document.createElement("button");
          ins.textContent = "Insert";
          ins.style.cssText = "flex:1;padding:4px;border:0;border-radius:5px;background:#1f6feb;color:#fff;font-size:10px;cursor:pointer;";
          ins.addEventListener("click", () => {
            const ed = findEditor();
            if (ed) {
              writeEditor(ed, t.text);
              presetSel.value = t.preset || "feature";
              edTok.textContent = `Editor: ~${estTokens(t.text)} tok`;
              setPanelStatus(`Inserted "${t.name}"`);
            }
          });
          row.appendChild(ins);
          if (!t.builtin) {
            const del = document.createElement("button");
            del.textContent = "Del";
            del.style.cssText = "padding:4px 8px;border:0;border-radius:5px;background:#7f1d1d;color:#fecaca;font-size:10px;cursor:pointer;";
            del.addEventListener("click", () => {
              chrome.runtime.sendMessage({ action: "deleteTemplate", id: t.id }, loadTemplates);
            });
            row.appendChild(del);
          }
          item.appendChild(title);
          item.appendChild(row);
          tplList.appendChild(item);
        });
      });
    }

    function loadHistory() {
      chrome.runtime.sendMessage({ action: "getPromptHistory" }, (res) => {
        if (!res || !res.ok) return;
        const items = res.history || [];
        if (items.length === 0) {
          histList.innerHTML = '<div style="color:#949bb0;text-align:center;padding:12px;">No prompt history yet.</div>';
          return;
        }
        histList.innerHTML = "";
        items.forEach((h) => {
          const item = document.createElement("div");
          item.style.cssText = "background:#141826;border:1px solid #23283d;border-radius:7px;padding:7px;margin-bottom:6px;";
          const meta = document.createElement("div");
          meta.style.cssText = "font-size:10px;color:#949bb0;margin-bottom:3px;display:flex;justify-content:space-between;";
          meta.textContent = `${h.mode} | ~${h.inputTokens}->${h.outputTokens} tok`;
          const preview = document.createElement("div");
          preview.style.cssText = "font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-bottom:5px;";
          preview.textContent = h.rawPrompt;
          const row = document.createElement("div");
          row.style.cssText = "display:flex;gap:6px;";
          const bRaw = document.createElement("button");
          bRaw.textContent = "Use Raw";
          bRaw.style.cssText = "flex:1;padding:4px;border:1px solid #2b3044;border-radius:5px;background:#1c2033;color:#cbd5e1;font-size:10px;cursor:pointer;";
          bRaw.addEventListener("click", () => {
            const ed = findEditor();
            if (ed) { writeEditor(ed, h.rawPrompt); setPanelStatus("Loaded raw prompt"); }
          });
          const bOpt = document.createElement("button");
          bOpt.textContent = "Use Optimized";
          bOpt.style.cssText = "flex:1;padding:4px;border:0;border-radius:5px;background:#7c3aed;color:#fff;font-size:10px;cursor:pointer;";
          bOpt.addEventListener("click", () => {
            const ed = findEditor();
            if (ed) { writeEditor(ed, h.optimizedPrompt); setPanelStatus("Loaded optimized prompt"); }
          });
          row.appendChild(bRaw);
          row.appendChild(bOpt);
          item.appendChild(meta);
          item.appendChild(preview);
          item.appendChild(row);
          histList.appendChild(item);
        });
      });
    }

    tplSave.addEventListener("click", () => {
      const ed = findEditor();
      const txt = readEditor(ed).trim();
      const name = tplName.value.trim();
      if (!name || !txt) return setPanelStatus("Enter name & editor text first", false);
      chrome.runtime.sendMessage({ action: "saveTemplate", name, preset: presetSel.value, text: txt }, () => {
        tplName.value = "";
        loadTemplates();
        setPanelStatus(`Saved template "${name}"`);
      });
    });

    histClear.addEventListener("click", () => {
      chrome.runtime.sendMessage({ action: "clearPromptHistory" }, () => {
        loadHistory();
        setPanelStatus("History cleared");
      });
    });

    function refreshTelemetry() {
      chrome.runtime.sendMessage({ action: "getLicense" }, (lic) => {
        if (lic) {
          crRem.textContent = lic.credits ?? 0;
          crUsed.textContent = lic.switch_count ?? 0;
        }
      });
      chrome.runtime.sendMessage({ action: "getAiSettings" }, (res) => {
        if (res && res.ok) aiTok.textContent = Number(res.stats?.totalTokensUsed || 0).toLocaleString();
      });
      const ed = findEditor();
      if (ed) edTok.textContent = `Editor: ~${estTokens(readEditor(ed))} tok`;
    }

    fetch(chrome.runtime.getURL("custom_config.json"))
      .then((r) => (r.ok ? r.json() : null))
      .then((cfg) => {
        if (!cfg) return;
        if (cfg.floatingButtonText) toggleBtn.textContent = cfg.floatingButtonText;
        if (cfg.floatingButtonColor) toggleBtn.style.background = cfg.floatingButtonColor;
        if (cfg.accentGradientStart && cfg.accentGradientEnd) {
          optBtn.style.background = `linear-gradient(90deg, ${cfg.accentGradientStart}, ${cfg.accentGradientEnd})`;
        }
        if (cfg.defaultPreset) presetSel.value = cfg.defaultPreset;
      })
      .catch(() => {});

    toggleBtn.addEventListener("click", () => {
      const opening = card.style.display === "none";
      card.style.display = opening ? "block" : "none";
      if (opening) {
        refreshTelemetry();
        window.postMessage({ type: "SH_REFRESH_MAGIC_LINK" }, "*");
      }
    });

    chrome.runtime.sendMessage({ action: "getPromptWrap" }, (res) => {
      if (res && res.ok) wrapToggle.checked = res.enabled;
    });

    chrome.runtime.sendMessage({ action: "getInviteUrl" }, (res) => {
      if (res && res.inviteUrl) {
        currentInviteUrl = res.inviteUrl;
        const badge = document.getElementById("sh-magic-badge");
        if (badge) {
          badge.textContent = "● Magic Link Ready";
          badge.style.color = "#34d399";
        }
      }
    });

    wrapToggle.addEventListener("change", () => {
      chrome.runtime.sendMessage(
        { action: "setPromptWrap", enabled: wrapToggle.checked },
        () => setPanelStatus(`prompt.txt wrap: ${wrapToggle.checked ? "ON" : "OFF"}`)
      );
    });

    optBtn.addEventListener("click", () => {
      const editor = findEditor();
      const raw = readEditor(editor).trim();
      if (!raw) return setPanelStatus("Editor is empty", false);
      lastRawPrompt = raw;
      optBtn.disabled = true;
      setPanelStatus("Optimizing...");
      chrome.runtime.sendMessage(
        { action: "optimizePrompt", prompt: raw, preset: presetSel.value },
        (res) => {
          optBtn.disabled = false;
          if (res && res.ok && res.optimizedPrompt) {
            writeEditor(editor, res.optimizedPrompt);
            undoBtn.style.display = "inline-block";
            edTok.textContent = `Editor: ~${res.outputTokens || estTokens(res.optimizedPrompt)} tok`;
            if (res.stats) aiTok.textContent = Number(res.stats.totalTokensUsed || 0).toLocaleString();
            const tokNote = res.totalTokens ? ` (${res.totalTokens} AI tok)` : "";
            setPanelStatus(`Optimized [${res.mode}]${tokNote}`, true);
          } else {
            setPanelStatus((res && res.message) || "Optimize failed", false);
          }
        }
      );
    });

    undoBtn.addEventListener("click", () => {
      const editor = findEditor();
      if (editor && lastRawPrompt) {
        writeEditor(editor, lastRawPrompt);
        undoBtn.style.display = "none";
        edTok.textContent = `Editor: ~${estTokens(lastRawPrompt)} tok`;
        setPanelStatus("Restored original prompt");
      }
    });

    switchBtn.addEventListener("click", () => {
      switchBtn.disabled = true;
      setPanelStatus("Switching account...");
      chrome.runtime.sendMessage(
        { action: "switchAccount", inviteUrl: currentInviteUrl || null },
        (res) => {
          switchBtn.disabled = false;
          if (res && res.ok) {
            crRem.textContent = res.credits ?? 0;
            crUsed.textContent = res.switchCount ?? 0;
            setPanelStatus(`Switched (${res.credits} credits left)`, true);
          } else {
            setPanelStatus((res && res.message) || "Switch failed", false);
          }
        }
      );
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountPanel);
  else mountPanel();
})();
