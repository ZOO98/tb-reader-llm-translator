/* global browser, TBReaderDefaults */
(function () {
  "use strict";

  const { DEFAULT_SETTINGS, resolveChatEndpoint, resolveModelsEndpoint } = TBReaderDefaults;
  const SETTINGS_KEY = "tbr_settings";
  const CACHE_KEY = "tbr_cache";
  const MAX_CACHE_ITEMS = 150;
  const SCRIPT_ID = "tbr-message-display-script";

  /* ================================
     Settings & Cache Helpers
     ================================ */
  async function getSettings() {
    const res = await browser.storage.local.get(SETTINGS_KEY);
    return Object.assign({}, DEFAULT_SETTINGS, res[SETTINGS_KEY] || {});
  }

  async function saveSettings(partial) {
    const current = await getSettings();
    const next = Object.assign({}, current, partial);
    await browser.storage.local.set({ [SETTINGS_KEY]: next });
    // Broadcast updated typography/UI settings to open tabs
    try {
      const tabs = await browser.tabs.query({});
      for (const tab of tabs) {
        browser.tabs.sendMessage(tab.id, { type: "SETTINGS_UPDATED", settings: next }).catch(() => {});
      }
    } catch (_) {
      // ignore
    }
    return next;
  }

  async function getCacheMap() {
    const res = await browser.storage.local.get(CACHE_KEY);
    return res[CACHE_KEY] && typeof res[CACHE_KEY] === "object" ? res[CACHE_KEY] : {};
  }

  async function setCacheItem(key, value) {
    const map = await getCacheMap();
    map[key] = Object.assign({}, value, { ts: Date.now() });
    const entries = Object.entries(map);
    if (entries.length > MAX_CACHE_ITEMS) {
      entries.sort((a, b) => (b[1].ts || 0) - (a[1].ts || 0));
      const trimmed = Object.fromEntries(entries.slice(0, MAX_CACHE_ITEMS));
      await browser.storage.local.set({ [CACHE_KEY]: trimmed });
    } else {
      await browser.storage.local.set({ [CACHE_KEY]: map });
    }
  }

  async function clearCache() {
    await browser.storage.local.set({ [CACHE_KEY]: {} });
  }

  /* ================================
     Register Message Display Script
     ================================ */
  async function ensureMessageDisplayScriptRegistered() {
    if (!browser.scripting || !browser.scripting.messageDisplay) {
      console.error("[TB-Reader] scripting.messageDisplay API unavailable");
      return;
    }
    try {
      const existing = await browser.scripting.messageDisplay.getRegisteredScripts({
        ids: [SCRIPT_ID]
      });
      if (existing && existing.length > 0) return;
      await browser.scripting.messageDisplay.registerScripts([
        {
          id: SCRIPT_ID,
          css: ["content/message_display.css"],
          js: ["content/message_display.js"],
          runAt: "document_idle"
        }
      ]);
    } catch (err) {
      console.error("[TB-Reader] registerScripts failed:", err);
    }
  }

  async function sendToTabWithFallback(tabId, payload) {
    try {
      return await browser.tabs.sendMessage(tabId, payload);
    } catch (_) {
      // Content script might not be injected yet (e.g., email opened before extension install)
      try {
        if (browser.scripting && browser.scripting.insertCSS && browser.scripting.executeScript) {
          await browser.scripting.insertCSS({
            target: { tabId },
            files: ["content/message_display.css"]
          });
          await browser.scripting.executeScript({
            target: { tabId },
            files: ["content/message_display.js"]
          });
        } else {
          await browser.tabs.insertCSS(tabId, { file: "content/message_display.css" });
          await browser.tabs.executeScript(tabId, { file: "content/message_display.js" });
        }
        await new Promise((r) => setTimeout(r, 120));
        return await browser.tabs.sendMessage(tabId, payload);
      } catch (err2) {
        console.warn("[TB-Reader] fallback inject failed:", err2);
        return null;
      }
    }
  }

  /* ================================
     Context Menus & Toolbar Actions
     ================================ */
  function setupMenus() {
    if (!browser.menus) return;
    browser.menus.removeAll().then(() => {
      browser.menus.create({
        id: "tbr-translate-page",
        title: "一键翻译此邮件为中文",
        contexts: ["page"]
      });
      browser.menus.create({
        id: "tbr-translate-selection",
        title: "翻译选中文本为中文",
        contexts: ["selection"]
      });
      browser.menus.create({
        id: "tbr-toggle-reader-page",
        title: "切换右侧阅读排版美化",
        contexts: ["page"]
      });
      browser.menus.create({
        id: "tbr-retranslate-action",
        title: "重新翻译（忽略缓存）",
        contexts: ["message_display_action"]
      });
      browser.menus.create({
        id: "tbr-toggle-reader-action",
        title: "切换阅读排版美化",
        contexts: ["message_display_action"]
      });
      browser.menus.create({
        id: "tbr-open-options-action",
        title: "打开反代 API 与排版设置…",
        contexts: ["message_display_action", "page"]
      });
    });
  }

  if (browser.menus && browser.menus.onClicked) {
    browser.menus.onClicked.addListener(async (info, tab) => {
      const tabId = tab && tab.id;
      if (info.menuItemId === "tbr-open-options-action") {
        browser.runtime.openOptionsPage();
        return;
      }
      if (!tabId) return;
      if (info.menuItemId === "tbr-translate-page") {
        await sendToTabWithFallback(tabId, { type: "CMD_TRANSLATE_TOGGLE" });
      } else if (info.menuItemId === "tbr-retranslate-action") {
        await sendToTabWithFallback(tabId, { type: "CMD_TRANSLATE_FORCE" });
      } else if (info.menuItemId === "tbr-translate-selection") {
        await sendToTabWithFallback(tabId, {
          type: "CMD_TRANSLATE_SELECTION",
          text: info.selectionText || ""
        });
      } else if (
        info.menuItemId === "tbr-toggle-reader-page" ||
        info.menuItemId === "tbr-toggle-reader-action"
      ) {
        await sendToTabWithFallback(tabId, { type: "CMD_TOGGLE_READER" });
      }
    });
  }

  if (browser.messageDisplayAction && browser.messageDisplayAction.onClicked) {
    browser.messageDisplayAction.onClicked.addListener(async (tab) => {
      if (tab && tab.id) {
        await sendToTabWithFallback(tab.id, { type: "CMD_TRANSLATE_TOGGLE" });
      }
    });
  }

  if (browser.commands && browser.commands.onCommand) {
    browser.commands.onCommand.addListener(async (command) => {
      const tabs = await browser.tabs.query({ active: true, currentWindow: true });
      const activeTab = tabs && tabs[0];
      if (!activeTab) return;
      if (command === "translate-current-message") {
        await sendToTabWithFallback(activeTab.id, { type: "CMD_TRANSLATE_TOGGLE" });
      } else if (command === "toggle-reader-layout") {
        await sendToTabWithFallback(activeTab.id, { type: "CMD_TOGGLE_READER" });
      }
    });
  }

  /* ================================
     LLM Reverse-Proxy HTTP Client
     ================================ */
  function parseExtraHeaders(jsonStr) {
    const raw = (jsonStr || "").trim();
    if (!raw) return {};
    try {
      const obj = JSON.parse(raw);
      return obj && typeof obj === "object" && !Array.isArray(obj) ? obj : {};
    } catch (_) {
      return {};
    }
  }

  function stripThinkingTags(text) {
    return (text || "").replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  }

  async function callLLM(settings, systemPrompt, userPrompt) {
    const endpoint = resolveChatEndpoint(
      settings.apiBaseUrl,
      settings.apiFormat,
      settings.useExactUrl
    );
    if (!endpoint) {
      const e = new Error("尚未填写反代 API 请求地址，请先在设置中配置。");
      e.needConfig = true;
      throw e;
    }
    const model = (settings.model || "").trim();
    if (!model) {
      const e = new Error("尚未填写模型名称，请先在设置中选择或填写模型。");
      e.needConfig = true;
      throw e;
    }

    const extraHeaders = parseExtraHeaders(settings.customHeadersJson);
    const headers = Object.assign({ "Content-Type": "application/json" }, extraHeaders);

    let bodyObj;
    if (settings.apiFormat === "anthropic") {
      if (settings.apiKey) {
        headers["x-api-key"] = settings.apiKey.trim();
      }
      if (!headers["anthropic-version"]) {
        headers["anthropic-version"] = "2023-06-01";
      }
      bodyObj = {
        model,
        max_tokens: 4096,
        temperature: Number.isFinite(Number(settings.temperature)) ? Number(settings.temperature) : 0.2,
        system: systemPrompt,
        messages: [{ role: "user", content: userPrompt }]
      };
    } else {
      if (settings.apiKey) {
        headers["Authorization"] = `Bearer ${settings.apiKey.trim()}`;
      }
      bodyObj = {
        model,
        temperature: Number.isFinite(Number(settings.temperature)) ? Number(settings.temperature) : 0.2,
        stream: false,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt }
        ]
      };
    }

    const controller = new AbortController();
    const timeoutMs = Math.max(10, Math.min(300, Number(settings.timeoutSec) || 60)) * 1000;
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const resp = await fetch(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(bodyObj),
        signal: controller.signal
      });

      const rawText = await resp.text();
      if (!resp.ok) {
        let detail = rawText.slice(0, 240);
        try {
          const parsedErr = JSON.parse(rawText);
          if (parsedErr.error && parsedErr.error.message) {
            detail = parsedErr.error.message;
          } else if (parsedErr.message) {
            detail = parsedErr.message;
          }
        } catch (_) {
          // keep slice
        }
        if (resp.status === 401 || resp.status === 403) {
          throw new Error(`认证失败 (HTTP ${resp.status})，请检查 API Key 是否正确：${detail}`);
        }
        if (resp.status === 404) {
          throw new Error(`接口或模型不存在 (HTTP 404)，请检查反代地址 (${endpoint}) 或模型名 (${model})：${detail}`);
        }
        if (resp.status === 429) {
          throw new Error(`触发限流或额度不足 (HTTP 429)：${detail}`);
        }
        throw new Error(`HTTP ${resp.status}: ${detail}`);
      }

      let data;
      try {
        data = JSON.parse(rawText);
      } catch (_) {
        throw new Error(`反代接口返回了非 JSON 内容：${rawText.slice(0, 160)}`);
      }

      let content = "";
      if (settings.apiFormat === "anthropic") {
        if (Array.isArray(data.content)) {
          content = data.content
            .filter((c) => c && c.type === "text")
            .map((c) => c.text)
            .join("\n");
        }
      } else {
        const msg = data && data.choices && data.choices[0] && data.choices[0].message;
        if (msg) {
          if (typeof msg.content === "string") content = msg.content;
          else if (Array.isArray(msg.content)) {
            content = msg.content
              .map((part) => (typeof part === "string" ? part : part.text || ""))
              .join("");
          }
        }
      }

      content = stripThinkingTags(content);
      if (!content) {
        throw new Error("模型返回内容为空，请检查模型配置。");
      }
      return { content, endpoint };
    } catch (err) {
      if (err && err.name === "AbortError") {
        throw new Error(`请求超时（超过 ${Math.round(timeoutMs / 1000)} 秒），请检查反代服务连通性。`);
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  /* ================================
     Batch Translation Engine
     ================================ */
  function parseBatchJson(rawContent, expectedKeys) {
    let cleaned = stripThinkingTags(rawContent);
    const fence = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fence) cleaned = fence[1].trim();

    // Try JSON object/array extraction
    const startObj = cleaned.indexOf("{");
    const endObj = cleaned.lastIndexOf("}");
    if (startObj !== -1 && endObj > startObj) {
      try {
        const parsed = JSON.parse(cleaned.slice(startObj, endObj + 1));
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          const out = {};
          for (const k of expectedKeys) {
            if (parsed[k] !== undefined && parsed[k] !== null) {
              out[k] = String(parsed[k]);
            }
          }
          if (Object.keys(out).length > 0) return out;
        }
      } catch (_) {
        // try array / fallback
      }
    }

    const startArr = cleaned.indexOf("[");
    const endArr = cleaned.lastIndexOf("]");
    if (startArr !== -1 && endArr > startArr) {
      try {
        const arr = JSON.parse(cleaned.slice(startArr, endArr + 1));
        if (Array.isArray(arr)) {
          const out = {};
          for (let i = 0; i < expectedKeys.length && i < arr.length; i++) {
            out[expectedKeys[i]] = String(arr[i] ?? "");
          }
          if (Object.keys(out).length > 0) return out;
        }
      } catch (_) {
        // ignore
      }
    }

    // Fallback: single-item direct return
    if (expectedKeys.length === 1) {
      return { [expectedKeys[0]]: cleaned };
    }

    // Fallback: [key] line markers
    const out = {};
    const regex = /\[([^\]]+)\]\s*([\s\S]*?)(?=\n\[[^\]]+\]|$)/g;
    let m;
    while ((m = regex.exec(cleaned)) !== null) {
      const k = m[1].trim();
      if (expectedKeys.includes(k)) {
        out[k] = m[2].trim();
      }
    }
    return out;
  }

  async function translateBatch(settings, itemMap) {
    const keys = Object.keys(itemMap);
    const targetLang = settings.targetLanguage || "简体中文";
    const sys = [
      settings.systemPrompt || DEFAULT_SETTINGS.systemPrompt,
      `目标语言：${targetLang}。`,
      `你必须严格返回一个合法的 JSON 对象，键名与输入 JSON 完全一致，值为对应译文字符串。不要输出任何额外解释、前缀或 Markdown 标记。`
    ].join("\n");

    const user = JSON.stringify(itemMap, null, 2);
    const { content } = await callLLM(settings, sys, user);
    return parseBatchJson(content, keys);
  }

  async function handleTranslateEmail(req) {
    const settings = await getSettings();
    const texts = Array.isArray(req.texts) ? req.texts : [];
    const subject = (req.subject || "").trim();
    const targetLang = settings.targetLanguage || "简体中文";
    const cacheId = `${req.cacheKey}|${settings.model}|${targetLang}|${settings.translateSubject ? 1 : 0}`;

    if (settings.enableCache && !req.force) {
      const cacheMap = await getCacheMap();
      const hit = cacheMap[cacheId];
      if (hit && Array.isArray(hit.translations) && hit.translations.length === texts.length) {
        return {
          ok: true,
          translations: hit.translations,
          translatedSubject: hit.translatedSubject || "",
          fromCache: true,
          model: settings.model
        };
      }
    }

    const startTs = Date.now();
    const MAX_CHARS_PER_CHUNK = 3200;
    const MAX_ITEMS_PER_CHUNK = 22;

    const chunks = [];
    let currentChunk = {};
    let currentChars = 0;
    let currentCount = 0;

    if (settings.translateSubject && subject) {
      currentChunk["subject"] = subject;
      currentChars += subject.length;
      currentCount += 1;
    }

    for (let i = 0; i < texts.length; i++) {
      const t = String(texts[i] || "");
      if (
        currentCount > 0 &&
        (currentChars + t.length > MAX_CHARS_PER_CHUNK || currentCount >= MAX_ITEMS_PER_CHUNK)
      ) {
        chunks.push(currentChunk);
        currentChunk = {};
        currentChars = 0;
        currentCount = 0;
      }
      currentChunk[String(i)] = t;
      currentChars += t.length;
      currentCount += 1;
    }
    if (currentCount > 0) {
      chunks.push(currentChunk);
    }

    const merged = {};
    for (const chunk of chunks) {
      const partial = await translateBatch(settings, chunk);
      Object.assign(merged, partial);
    }

    const translations = texts.map((_, idx) => merged[String(idx)] || "");
    const translatedSubject =
      settings.translateSubject && subject ? merged["subject"] || "" : "";

    if (settings.enableCache) {
      await setCacheItem(cacheId, { translations, translatedSubject });
    }

    return {
      ok: true,
      translations,
      translatedSubject,
      fromCache: false,
      model: settings.model,
      elapsedMs: Date.now() - startTs
    };
  }

  async function handleTranslateSelection(text) {
    const settings = await getSettings();
    const targetLang = settings.targetLanguage || "简体中文";
    const sys = `你是专业翻译助手。请将用户提供的文本准确、自然地翻译为${targetLang}，直接输出译文，不要附加解释。`;
    const { content } = await callLLM(settings, sys, text);
    return { ok: true, translation: content };
  }

  async function handleFetchModels(overrideSettings) {
    const settings = Object.assign(await getSettings(), overrideSettings || {});
    const endpoint = resolveModelsEndpoint(
      settings.apiBaseUrl,
      settings.apiFormat,
      settings.useExactUrl
    );
    if (!endpoint) {
      return { ok: false, error: "请先填写反代 API 地址。" };
    }

    const headers = Object.assign({}, parseExtraHeaders(settings.customHeadersJson));
    if (settings.apiFormat === "anthropic") {
      if (settings.apiKey) headers["x-api-key"] = settings.apiKey.trim();
      if (!headers["anthropic-version"]) headers["anthropic-version"] = "2023-06-01";
    } else if (settings.apiKey) {
      headers["Authorization"] = `Bearer ${settings.apiKey.trim()}`;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const resp = await fetch(endpoint, { method: "GET", headers, signal: controller.signal });
      const txt = await resp.text();
      if (!resp.ok) {
        return { ok: false, error: `拉取模型失败 (HTTP ${resp.status}): ${txt.slice(0, 180)}`, endpoint };
      }
      const data = JSON.parse(txt);
      const rawList = Array.isArray(data.data)
        ? data.data
        : Array.isArray(data.models)
        ? data.models
        : Array.isArray(data)
        ? data
        : [];
      const models = rawList
        .map((m) => (typeof m === "string" ? m : m.id || m.name || ""))
        .filter(Boolean)
        .sort((a, b) => a.localeCompare(b));
      return { ok: true, models, endpoint };
    } catch (err) {
      return { ok: false, error: err.message || String(err), endpoint };
    } finally {
      clearTimeout(timer);
    }
  }

  async function handleTestConnection(overrideSettings) {
    const settings = Object.assign(await getSettings(), overrideSettings || {});
    const t0 = Date.now();
    try {
      const { content, endpoint } = await callLLM(
        settings,
        "你是一个连通性测试助手。",
        "请仅回复：连接成功"
      );
      return {
        ok: true,
        reply: content.slice(0, 120),
        latencyMs: Date.now() - t0,
        endpoint
      };
    } catch (err) {
      return {
        ok: false,
        error: err.message || String(err),
        latencyMs: Date.now() - t0
      };
    }
  }

  /* ================================
     Runtime Message Router
     ================================ */
  browser.runtime.onMessage.addListener((msg, sender) => {
    if (!msg || typeof msg !== "object") return;

    if (msg.type === "GET_INIT_STATE") {
      return (async () => {
        const settings = await getSettings();
        let messageId = null;
        let subject = "";
        try {
          const tabId = sender && sender.tab && sender.tab.id;
          if (tabId && browser.messageDisplay) {
            let header = null;
            if (browser.messageDisplay.getDisplayedMessage) {
              header = await browser.messageDisplay.getDisplayedMessage(tabId);
            } else if (browser.messageDisplay.getDisplayedMessages) {
              const list = await browser.messageDisplay.getDisplayedMessages(tabId);
              const arr = Array.isArray(list) ? list : list && list.messages;
              header = arr && arr[0];
            }
            if (header) {
              messageId = header.headerMessageId || String(header.id || "");
              subject = header.subject || "";
            }
          }
        } catch (err) {
          console.warn("[TB-Reader] getDisplayedMessage failed:", err);
        }
        return { settings, messageId, subject };
      })();
    }

    if (msg.type === "TRANSLATE_EMAIL") {
      return handleTranslateEmail(msg).catch((err) => ({
        ok: false,
        error: err && err.message ? err.message : String(err),
        needConfig: Boolean(err && err.needConfig)
      }));
    }

    if (msg.type === "TRANSLATE_SELECTION") {
      return handleTranslateSelection(msg.text || "").catch((err) => ({
        ok: false,
        error: err && err.message ? err.message : String(err),
        needConfig: Boolean(err && err.needConfig)
      }));
    }

    if (msg.type === "OPEN_OPTIONS") {
      browser.runtime.openOptionsPage();
      return Promise.resolve({ ok: true });
    }

    if (msg.type === "GET_SETTINGS") {
      return getSettings().then((settings) => ({ ok: true, settings }));
    }

    if (msg.type === "SAVE_SETTINGS") {
      return saveSettings(msg.settings || {}).then((settings) => ({ ok: true, settings }));
    }

    if (msg.type === "FETCH_MODELS") {
      return handleFetchModels(msg.settings);
    }

    if (msg.type === "TEST_CONNECTION") {
      return handleTestConnection(msg.settings);
    }

    if (msg.type === "GET_CACHE_STATS") {
      return getCacheMap().then((m) => ({ ok: true, count: Object.keys(m).length }));
    }

    if (msg.type === "CLEAR_CACHE") {
      return clearCache().then(() => ({ ok: true }));
    }

    if (msg.type === "TRIGGER_ACTIVE_TAB") {
      return (async () => {
        const tabs = await browser.tabs.query({ active: true, currentWindow: true });
        if (tabs && tabs[0]) {
          await sendToTabWithFallback(tabs[0].id, { type: msg.command });
        }
        return { ok: true };
      })();
    }
  });

  /* ================================
     Startup Lifecycle
     ================================ */
  ensureMessageDisplayScriptRegistered();
  setupMenus();

  if (browser.runtime && browser.runtime.onInstalled) {
    browser.runtime.onInstalled.addListener(() => {
      ensureMessageDisplayScriptRegistered();
      setupMenus();
    });
  }
})();
