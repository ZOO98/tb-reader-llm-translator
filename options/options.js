/* global browser, TBReaderDefaults */
(function () {
  "use strict";

  const { DEFAULT_SETTINGS, resolveChatEndpoint } = TBReaderDefaults;
  const $ = (id) => document.getElementById(id);

  function collectForm() {
    const themeRadio = document.querySelector('input[name="readerTheme"]:checked');
    return {
      apiFormat: $("apiFormat").value,
      apiBaseUrl: $("apiBaseUrl").value.trim(),
      useExactUrl: $("useExactUrl").checked,
      apiKey: $("apiKey").value.trim(),
      model: $("model").value.trim(),
      temperature: parseFloat($("temperature").value) || 0.2,
      timeoutSec: parseInt($("timeoutSec").value, 10) || 60,
      systemPrompt: $("systemPrompt").value.trim() || DEFAULT_SETTINGS.systemPrompt,
      customHeadersJson: $("customHeadersJson").value.trim(),
      displayMode: $("displayMode").value,
      bilingualStyle: $("bilingualStyle").value,
      targetLanguage: $("targetLanguage").value.trim() || "简体中文",
      translateSubject: $("translateSubject").checked,
      skipMostlyChinese: $("skipMostlyChinese").checked,
      enableCache: $("enableCache").checked,
      readerEnabled: $("readerEnabled").checked,
      smartPlainFormatting: $("smartPlainFormatting").checked,
      showInlineToolbar: $("showInlineToolbar").checked,
      readerTheme: themeRadio ? themeRadio.value : "editorial",
      readerFontSize: parseFloat($("readerFontSize").value) || 15.5,
      readerLineHeight: parseFloat($("readerLineHeight").value) || 1.72,
      readerMaxWidth: parseInt($("readerMaxWidth").value, 10) || 700
    };
  }

  function applyForm(s) {
    const themeMap = { card: "canvas", minimal: "editorial", warm: "paper" };
    const normalizedTheme = themeMap[s.readerTheme] || s.readerTheme || "editorial";

    $("apiFormat").value = s.apiFormat || "openai";
    $("apiBaseUrl").value = s.apiBaseUrl || "";
    $("useExactUrl").checked = Boolean(s.useExactUrl);
    $("apiKey").value = s.apiKey || "";
    $("model").value = s.model || "gpt-4o-mini";
    $("temperature").value = s.temperature ?? 0.2;
    $("timeoutSec").value = s.timeoutSec ?? 60;
    $("systemPrompt").value = s.systemPrompt || DEFAULT_SETTINGS.systemPrompt;
    $("customHeadersJson").value = s.customHeadersJson || "";
    $("displayMode").value = s.displayMode || "bilingual";
    $("bilingualStyle").value = s.bilingualStyle || "editorial";
    $("targetLanguage").value = s.targetLanguage || "简体中文";
    $("translateSubject").checked = s.translateSubject !== false;
    $("skipMostlyChinese").checked = s.skipMostlyChinese !== false;
    $("enableCache").checked = s.enableCache !== false;
    $("readerEnabled").checked = s.readerEnabled !== false;
    $("smartPlainFormatting").checked = s.smartPlainFormatting !== false;
    $("showInlineToolbar").checked = s.showInlineToolbar !== false;

    const radio = document.querySelector(`input[name="readerTheme"][value="${normalizedTheme}"]`);
    if (radio) radio.checked = true;

    $("readerFontSize").value = s.readerFontSize || 15.5;
    $("readerLineHeight").value = s.readerLineHeight || 1.72;
    $("readerMaxWidth").value = s.readerMaxWidth || 700;

    updateEndpointPreview();
    updateLivePreview();
  }

  function updateEndpointPreview() {
    const resolved = resolveChatEndpoint(
      $("apiBaseUrl").value,
      $("apiFormat").value,
      $("useExactUrl").checked
    );
    $("resolved-endpoint").textContent = resolved || "（请填写地址）";
  }

  function updateLivePreview() {
    const fs = $("readerFontSize").value;
    const lh = $("readerLineHeight").value;
    const mw = $("readerMaxWidth").value;
    const themeRadio = document.querySelector('input[name="readerTheme"]:checked');
    const theme = themeRadio ? themeRadio.value : "editorial";
    const mode = $("displayMode").value;
    const biStyle = $("bilingualStyle").value;

    $("val-fontSize").textContent = `${fs}px`;
    $("val-lineHeight").textContent = Number(lh).toFixed(2);
    $("val-maxWidth").textContent = `${mw}px`;

    const canvas = $("live-preview-canvas");
    const card = $("live-preview-card");
    canvas.className = `preview-canvas theme-${theme} bistyle-${mode === "translated" ? "editorial" : biStyle}`;
    card.style.fontSize = `${fs}px`;
    card.style.lineHeight = lh;

    const origParas = card.querySelectorAll(".pv-orig");
    for (const p of origParas) {
      p.style.display = mode === "translated" ? "none" : "";
    }
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = $("save-toast");
    el.textContent = msg;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.textContent = "";
    }, 2800);
  }

  async function saveAll() {
    const data = collectForm();
    if (data.customHeadersJson) {
      try {
        JSON.parse(data.customHeadersJson);
      } catch (_) {
        showToast("额外请求头不是合法 JSON");
        return;
      }
    }
    if (typeof browser !== "undefined" && browser.runtime && browser.runtime.sendMessage) {
      await browser.runtime.sendMessage({ type: "SAVE_SETTINGS", settings: data });
    }
    showToast("✓ 设置已保存并实时生效");
  }

  async function refreshCacheCount() {
    if (typeof browser === "undefined" || !browser.runtime) return;
    try {
      const resp = await browser.runtime.sendMessage({ type: "GET_CACHE_STATS" });
      if (resp && resp.ok) {
        $("cache-count").textContent = String(resp.count || 0);
      }
    } catch (_) {
      // ignore
    }
  }

  async function init() {
    let settings = Object.assign({}, DEFAULT_SETTINGS);
    if (typeof browser !== "undefined" && browser.runtime && browser.runtime.sendMessage) {
      try {
        const resp = await browser.runtime.sendMessage({ type: "GET_SETTINGS" });
        if (resp && resp.settings) settings = resp.settings;
      } catch (_) {
        // ignore in standalone preview
      }
    }
    applyForm(settings);
    refreshCacheCount();

    ["apiBaseUrl", "apiFormat", "useExactUrl"].forEach((id) => {
      $(id).addEventListener("input", updateEndpointPreview);
      $(id).addEventListener("change", updateEndpointPreview);
    });

    ["readerFontSize", "readerLineHeight", "readerMaxWidth", "displayMode", "bilingualStyle"].forEach((id) => {
      $(id).addEventListener("input", updateLivePreview);
      $(id).addEventListener("change", updateLivePreview);
    });

    document.querySelectorAll('input[name="readerTheme"]').forEach((r) => {
      r.addEventListener("change", updateLivePreview);
    });

    $("btn-toggle-key").addEventListener("click", () => {
      const input = $("apiKey");
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      $("btn-toggle-key").textContent = show ? "隐藏" : "显示";
    });

    $("btn-save").addEventListener("click", saveAll);

    $("btn-fetch-models").addEventListener("click", async () => {
      const btn = $("btn-fetch-models");
      const resultEl = $("test-result");
      btn.disabled = true;
      btn.textContent = "拉取中…";
      resultEl.className = "test-result";
      resultEl.textContent = "";

      try {
        const resp = await browser.runtime.sendMessage({
          type: "FETCH_MODELS",
          settings: collectForm()
        });
        if (!resp || !resp.ok) {
          resultEl.className = "test-result is-err";
          resultEl.textContent = (resp && resp.error) || "拉取模型失败";
        } else if (!resp.models || !resp.models.length) {
          resultEl.className = "test-result is-err";
          resultEl.textContent = "接口未返回模型列表，请手动填写。";
        } else {
          const sel = $("models-select");
          sel.textContent = "";
          const currentModel = $("model").value.trim();
          for (const m of resp.models) {
            const opt = document.createElement("option");
            opt.value = m;
            opt.textContent = m;
            if (m === currentModel) opt.selected = true;
            sel.appendChild(opt);
          }
          $("models-count").textContent = `共 ${resp.models.length} 个模型`;
          $("models-picker-wrap").classList.remove("hidden");
          resultEl.className = "test-result is-ok";
          resultEl.textContent = `已拉取 ${resp.models.length} 个可用模型。`;
        }
      } catch (err) {
        resultEl.className = "test-result is-err";
        resultEl.textContent = `拉取异常：${err.message || err}`;
      } finally {
        btn.disabled = false;
        btn.textContent = "拉取模型列表";
      }
    });

    $("models-select").addEventListener("change", () => {
      $("model").value = $("models-select").value;
    });

    $("btn-test").addEventListener("click", async () => {
      const btn = $("btn-test");
      const resultEl = $("test-result");
      btn.disabled = true;
      btn.textContent = "测试中…";
      resultEl.className = "test-result";
      resultEl.textContent = "正在请求反代接口…";

      try {
        const resp = await browser.runtime.sendMessage({
          type: "TEST_CONNECTION",
          settings: collectForm()
        });
        if (resp && resp.ok) {
          resultEl.className = "test-result is-ok";
          resultEl.textContent = `✓ 连接成功 (${resp.latencyMs}ms) · 回复：${resp.reply}`;
        } else {
          resultEl.className = "test-result is-err";
          resultEl.textContent = `✗ ${(resp && resp.error) || "测试失败"}`;
        }
      } catch (err) {
        resultEl.className = "test-result is-err";
        resultEl.textContent = `✗ 异常：${err.message || err}`;
      } finally {
        btn.disabled = false;
        btn.textContent = "测试连通性";
      }
    });

    $("btn-clear-cache").addEventListener("click", async () => {
      if (typeof browser !== "undefined" && browser.runtime) {
        await browser.runtime.sendMessage({ type: "CLEAR_CACHE" });
        await refreshCacheCount();
        showToast("已清空本地翻译缓存");
      }
    });
  }

  document.addEventListener("DOMContentLoaded", init);
})();
