(() => {
  "use strict";
  if (window.__LZ_PROMPT_FILE_HELPER_INSTALLED__) return;
  window.__LZ_PROMPT_FILE_HELPER_INSTALLED__ = true;

  const SHORT_ATTACHMENT_MESSAGE = "Carry out what is required in the file.";
  const PROMPT_FILE_NAME = "prompt.txt";

  async function nextFileName() {
    return PROMPT_FILE_NAME;
  }

  let busy = false;
  let isAutoSending = false;
  let wrapEnabled = true;

  try {
    chrome.storage.local.get(["selfhost_prompt_wrap"], (res) => {
      if (res && res.selfhost_prompt_wrap !== undefined) {
        wrapEnabled = Boolean(res.selfhost_prompt_wrap);
      }
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes.selfhost_prompt_wrap) {
        wrapEnabled = Boolean(changes.selfhost_prompt_wrap.newValue);
      }
    });
  } catch (_) {}

  const visible = el => !!el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length);

  function findEditor() {
    const selectors = [
      '[data-lexical-editor="true"]',
      '[contenteditable="true"][role="textbox"]',
      'textarea[placeholder]', 'textarea',
      '[contenteditable="true"]'
    ];
    for (const selector of selectors) {
      const el = [...document.querySelectorAll(selector)].find(x => visible(x));
      if (el) return el;
    }
    return null;
  }

  function readEditor(el) {
    return !el ? "" : (el.matches("textarea,input") ? el.value : (el.innerText || el.textContent || ""));
  }

  function setEditor(el, value) {
    if (!el) return false;
    const target = String(value ?? "");
    if (el.matches("textarea,input")) {
      const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      if (setter) setter.call(el, target); else el.value = target;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return String(el.value || "").trim() === target.trim();
    }

    el.focus();
    let nativeEditWorked = false;
    try {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(el);
      selection.removeAllRanges();
      selection.addRange(range);
      nativeEditWorked = document.execCommand("insertText", false, target);
    } catch (_) {}

    if (!nativeEditWorked || String(el.innerText || el.textContent || "").trim() !== target.trim()) {
      el.focus();
      el.textContent = target;
      el.dispatchEvent(new InputEvent("input", {
        bubbles: true,
        inputType: target ? "insertText" : "deleteContent",
        data: target || null
      }));
    }
    return String(el.innerText || el.textContent || "").trim() === target.trim();
  }

  function findFileInput() {
    return [...document.querySelectorAll('input[type="file"]')].find(x => !x.disabled) || null;
  }

  function findAttachButton(editor) {
    const root = editor?.closest("form") || editor?.parentElement?.parentElement?.parentElement || document;
    return [...root.querySelectorAll('button,[role="button"]')].find(btn => {
      const label = [btn.getAttribute("aria-label"), btn.getAttribute("title"), btn.getAttribute("data-testid"), btn.textContent].filter(Boolean).join(" ").toLowerCase();
      return /attach|upload|add file|add attachment|paperclip|file upload/.test(label);
    }) || null;
  }

  function findSendButton(editor) {
    let node = editor;
    for (let i = 0; node && i < 8; i++, node = node.parentElement) {
      const buttons = [...(node.querySelectorAll?.("button,[role='button']") || [])];
      const sendBtn = buttons.find(btn => {
        const label = [btn.getAttribute("aria-label"), btn.getAttribute("title"), btn.getAttribute("data-testid"), btn.id, btn.textContent]
          .filter(Boolean).join(" ").toLowerCase();
        return /send|submit|chatinput-send-message-button/.test(label);
      });
      if (sendBtn) return sendBtn;
    }
    return null;
  }

  function wait(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

  async function attachPromptAndWrap() {
    if (busy) return false;
    const editor = findEditor();
    const prompt = readEditor(editor).trim();
    if (!editor || !prompt) return false;

    // If it's already the short message, no need to wrap again
    if (prompt === SHORT_ATTACHMENT_MESSAGE) return true;

    busy = true;
    try {
      const fileName = await nextFileName();
      const file = new File([`${prompt}\n`], fileName, { type: "text/plain", lastModified: Date.now() });
      let input = findFileInput();
      if (!input) {
        findAttachButton(editor)?.click();
        await wait(350);
        input = findFileInput();
      }
      if (!input) throw new Error("Lovable file input was not found.");

      const transfer = new DataTransfer();
      transfer.items.add(file);
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "files")?.set;
      if (setter) setter.call(input, transfer.files); else input.files = transfer.files;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      await wait(800);

      sessionStorage.setItem("__lz_pending_prompt_text", prompt);
      sessionStorage.setItem("__lz_pending_prompt_created_at", String(Date.now()));
      const composer = findEditor();
      setEditor(composer, SHORT_ATTACHMENT_MESSAGE);
      await wait(150);
      console.info("[LAST ZONE] ✅ Auto-packaged prompt into " + fileName + " and set short instruction.");
      return true;
    } catch (err) {
      console.warn("[LAST ZONE] Prompt File helper auto-wrap failed:", err);
      return false;
    } finally {
      busy = false;
    }
  }

  // Auto-intercept Send button clicks & Enter key
  async function handleAutoWrapAndSend(e, isEnterKey) {
    if (isAutoSending || busy) return;
    const editor = findEditor();
    if (!editor) return;
    const prompt = readEditor(editor).trim();
    if (!prompt || prompt === SHORT_ATTACHMENT_MESSAGE) return;

    // Prevent immediate send so we can package it first
    e.preventDefault();
    e.stopImmediatePropagation();

    const ok = await attachPromptAndWrap();
    if (ok) {
      isAutoSending = true;
      try {
        await wait(200);
        const sendBtn = findSendButton(editor);
        if (sendBtn) {
          sendBtn.click();
        } else {
          const comp = findEditor();
          comp?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true }));
        }
      } finally {
        setTimeout(() => { isAutoSending = false; }, 800);
      }
    }
  }

  document.addEventListener("click", (e) => {
    if (!wrapEnabled || isAutoSending || busy) return;
    const btn = e.target && e.target.closest ? e.target.closest('button,[role="button"]') : null;
    if (!btn) return;
    const label = [btn.getAttribute("aria-label"), btn.getAttribute("title"), btn.getAttribute("data-testid"), btn.id, btn.textContent]
      .filter(Boolean).join(" ").toLowerCase();
    if (/send|submit|chatinput-send-message-button/.test(label)) {
      handleAutoWrapAndSend(e, false);
    }
  }, true);

  document.addEventListener("keydown", (e) => {
    if (!wrapEnabled || isAutoSending || busy) return;
    if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const editor = findEditor();
      if (editor && (e.target === editor || editor.contains(e.target))) {
        handleAutoWrapAndSend(e, true);
      }
    }
  }, true);

  // Clean up any legacy button if it was previously injected
  function removeLegacyButton() {
    const btn = document.getElementById("lz-prompt-file-pro-button");
    if (btn) btn.remove();
  }
  removeLegacyButton();
  setInterval(removeLegacyButton, 2000);
})();
