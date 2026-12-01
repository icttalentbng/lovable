(() => {
  "use strict";
  if (window.__LZ_PROMPT_REQUEST_BRIDGE_INSTALLED__) return;
  window.__LZ_PROMPT_REQUEST_BRIDGE_INSTALLED__ = true;

  const nativeFetch = window.fetch.bind(window);
  const MAX_AGE = 10 * 60 * 1000;

  function getPendingPrompt() {
    try {
      const prompt = String(sessionStorage.getItem("__lz_pending_prompt_text") || "").trim();
      const createdAt = Number(sessionStorage.getItem("__lz_pending_prompt_created_at") || 0);
      const age = Date.now() - createdAt;
      return prompt && createdAt > 0 && age >= 0 && age <= MAX_AGE ? prompt : "";
    } catch (_) { return ""; }
  }
  function hasAttachments(body) {
    return Boolean(body && (body.attachments?.length || body.images?.length || body.files?.length || body.file_attachments?.length || body.media?.length));
  }
  function textFrom(value) {
    if (typeof value === "string") return value.trim();
    if (Array.isArray(value)) return value.map(textFrom).filter(Boolean).join(" ").trim();
    if (value && typeof value === "object") {
      if (typeof value.text === "string" && value.text.trim()) return value.text.trim();
      if (typeof value.content === "string" && value.content.trim()) return value.content.trim();
      if (Array.isArray(value.content)) return textFrom(value.content);
      if (Array.isArray(value.parts)) return textFrom(value.parts);
    }
    return "";
  }
  function getMessage(body) {
    if (!body || typeof body !== "object") return "";
    for (const key of ["message", "content", "text", "user_message", "prompt"]) {
      const value = textFrom(body[key]);
      if (value) return value;
    }
    if (Array.isArray(body.messages) && body.messages.length) return textFrom(body.messages[body.messages.length - 1]);
    return "";
  }
  function shouldPatch(url, method, body, pending) {
    // Once the user creates a Prompt File, patch the NEXT project chat dispatch.
    // Do not depend on attachment metadata or the outgoing text: on a fresh project
    // Lovable may still submit a stale short message (for example, "Hi") on the first try.
    return Boolean(
      pending &&
      /\/projects\/[^/]+\/chat(?:\?|$)/i.test(url) &&
      /^(POST|PUT)$/i.test(method)
    );
  }
  const SHORT_ATTACHMENT_MESSAGE = "Carry out what is required in the file.";
  function setShortMessage(body) {
    // Replace all top-level message aliases so a stale "Hi" cannot survive in a parallel field.
    const keys = ["message", "content", "text", "user_message", "prompt"];
    let replaced = false;
    for (const key of keys) {
      if (!Object.prototype.hasOwnProperty.call(body, key)) continue;
      if (typeof body[key] === "string") {
        body[key] = SHORT_ATTACHMENT_MESSAGE;
        replaced = true;
      } else if (body[key] && typeof body[key] === "object") {
        const value = body[key];
        if (typeof value.content === "string") { value.content = SHORT_ATTACHMENT_MESSAGE; replaced = true; }
        else if (typeof value.text === "string") { value.text = SHORT_ATTACHMENT_MESSAGE; replaced = true; }
      }
    }
    // Also patch the final chat message if the API uses a messages array.
    if (Array.isArray(body.messages) && body.messages.length) {
      const index = body.messages.length - 1;
      const last = body.messages[index];
      if (typeof last === "string") body.messages[index] = SHORT_ATTACHMENT_MESSAGE;
      else if (last && typeof last === "object") {
        if (typeof last.content === "string") last.content = SHORT_ATTACHMENT_MESSAGE;
        else if (typeof last.text === "string") last.text = SHORT_ATTACHMENT_MESSAGE;
        else if (Array.isArray(last.content)) {
          const part = last.content.find(x => x && typeof x === "object" && (typeof x.text === "string" || typeof x.content === "string"));
          if (part) {
            if (typeof part.text === "string") part.text = SHORT_ATTACHMENT_MESSAGE;
            else part.content = SHORT_ATTACHMENT_MESSAGE;
          } else last.content = SHORT_ATTACHMENT_MESSAGE;
        } else body.messages[index] = { ...last, content: SHORT_ATTACHMENT_MESSAGE };
      } else body.messages[index] = SHORT_ATTACHMENT_MESSAGE;
      replaced = true;
    }
    if (!replaced) body.message = SHORT_ATTACHMENT_MESSAGE;
  }
  function clearPending() {
    try {
      sessionStorage.removeItem("__lz_pending_prompt_text");
      sessionStorage.removeItem("__lz_pending_prompt_created_at");
    } catch (_) {}
  }

  window.fetch = async function(input, init) {
    const pending = getPendingPrompt();
    if (!pending) return nativeFetch(input, init);
    let url = "";
    let method = "GET";
    let bodyText = "";
    let fromRequest = false;
    try {
      if (input instanceof Request) {
        url = input.url;
        method = (init && init.method) || input.method || "GET";
        if (init && Object.prototype.hasOwnProperty.call(init, "body")) bodyText = typeof init.body === "string" ? init.body : "";
        else { bodyText = await input.clone().text(); fromRequest = true; }
      } else {
        url = String(input || "");
        method = (init && init.method) || "GET";
        bodyText = typeof init?.body === "string" ? init.body : "";
      }
      const body = JSON.parse(bodyText || "{}");
      if (!shouldPatch(url, method, body, pending)) return nativeFetch(input, init);

      // Send only a short instruction in the chat bubble. The complete prompt stays in prompt.text.
      // Preserve all attachment fields and the rest of Lovable's request body.
      setShortMessage(body);

      const patchedText = JSON.stringify(body);
      let response;
      if (input instanceof Request && fromRequest && !(init && Object.prototype.hasOwnProperty.call(init, "body"))) {
        const patchedRequest = new Request(input, { body: patchedText });
        response = await nativeFetch(patchedRequest, init);
      } else {
        response = await nativeFetch(input, { ...(init || {}), body: patchedText });
      }
      if (response && (response.ok || response.status === 202)) clearPending();
      return response;
    } catch (err) {
      console.warn("[LAST ZONE] Prompt bridge could not patch the outgoing request:", err);
      return nativeFetch(input, init);
    }
  };

  // inject.js keeps the last manually sent prompt in a private closure variable.
  // After a normal message such as "Hi", that variable can be stale when a file is
  // attached. Override only the extension-bridge payload for an active Prompt File:
  // keep the chat bubble short and forward the current file prompt as originalPrompt.
  const nativePostMessage = window.postMessage.bind(window);
  window.postMessage = function(...args) {
    const data = args[0];
    const pendingPrompt = getPendingPrompt();
    const isExtensionChatBridgeRequest = Boolean(
      data && typeof data === "object" && (
        data.type === "LASTZONE_INJECT_CHAT" ||
        (Object.prototype.hasOwnProperty.call(data, "rawBody") &&
         Object.prototype.hasOwnProperty.call(data, "projectId") &&
         Object.prototype.hasOwnProperty.call(data, "token") &&
         Object.prototype.hasOwnProperty.call(data, "message") &&
         Object.prototype.hasOwnProperty.call(data, "originalPrompt"))
      )
    );
    if (pendingPrompt && isExtensionChatBridgeRequest) {
      args[0] = {
        ...data,
        message: SHORT_ATTACHMENT_MESSAGE,
        originalPrompt: pendingPrompt
      };
      console.info("[LAST ZONE] Prompt File bridge payload corrected; stale previous prompt ignored.");
    }
    return nativePostMessage(...args);
  };

})();
