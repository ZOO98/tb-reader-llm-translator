/* global globalThis */
(function (root) {
  "use strict";

  const DEFAULT_SETTINGS = {
    // 1. Reverse-proxy LLM API settings
    apiFormat: "openai", // "openai" | "anthropic"
    apiBaseUrl: "",
    useExactUrl: false,
    apiKey: "",
    model: "gpt-4o-mini",
    temperature: 0.2,
    timeoutSec: 60,
    customHeadersJson: "",
    systemPrompt:
      "你是专业邮件翻译助手。请将输入的多段邮件文本准确、自然、地道地翻译为目标语言。保留专有名词、代码标识符、版本号、链接地址、邮箱地址和人名不乱译；保持原有语气与礼貌程度。",

    // 2. Translation experience settings
    targetLanguage: "简体中文",
    displayMode: "bilingual", // "bilingual" | "translated"
    bilingualStyle: "editorial", // "editorial" | "hairline" | "underline"
    translateSubject: true,
    skipMostlyChinese: true,
    enableCache: true,

    // 3. Right-pane email typography settings
    readerEnabled: true,
    readerTheme: "editorial", // "editorial" | "canvas" | "paper" | "dark"
    readerFontSize: 15.5,
    readerLineHeight: 1.72,
    readerMaxWidth: 700,
    smartPlainFormatting: true,
    showInlineToolbar: true
  };

  function resolveChatEndpoint(baseUrl, apiFormat, useExactUrl) {
    const raw = (baseUrl || "").trim();
    if (!raw) return "";
    if (useExactUrl) return raw;

    const clean = raw.replace(/\/+$/, "");
    if (apiFormat === "anthropic") {
      if (/\/messages$/i.test(clean)) return clean;
      if (/\/v\d+([a-z0-9_-]*)?$/i.test(clean)) return `${clean}/messages`;
      return `${clean}/v1/messages`;
    }

    if (/\/chat\/completions$/i.test(clean)) return clean;
    if (/\/(v\d+[a-z0-9_-]*|openai|compatible-mode\/v1)$/i.test(clean)) {
      return `${clean}/chat/completions`;
    }
    try {
      const u = new URL(clean);
      if (u.pathname && u.pathname !== "/" && /\/v\d/i.test(u.pathname)) {
        return `${clean}/chat/completions`;
      }
    } catch (_) {
      // ignore invalid URL while typing
    }
    return `${clean}/v1/chat/completions`;
  }

  function resolveModelsEndpoint(baseUrl, apiFormat, useExactUrl) {
    const raw = (baseUrl || "").trim();
    if (!raw) return "";
    const clean = raw.replace(/\/+$/, "");
    if (/\/chat\/completions$/i.test(clean)) {
      return clean.replace(/\/chat\/completions$/i, "/models");
    }
    if (/\/messages$/i.test(clean)) {
      return clean.replace(/\/messages$/i, "/models");
    }
    if (/\/(v\d+[a-z0-9_-]*|openai|compatible-mode\/v1)$/i.test(clean)) {
      return `${clean}/models`;
    }
    try {
      const u = new URL(clean);
      if (u.pathname && u.pathname !== "/" && /\/v\d/i.test(u.pathname)) {
        return `${clean}/models`;
      }
    } catch (_) {
      // ignore
    }
    return `${clean}/v1/models`;
  }

  root.TBReaderDefaults = {
    DEFAULT_SETTINGS,
    resolveChatEndpoint,
    resolveModelsEndpoint
  };
})(typeof globalThis !== "undefined" ? globalThis : window);
