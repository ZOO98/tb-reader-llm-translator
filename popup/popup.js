/* global browser */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  let currentSettings = {};

  function render() {
    const configured = Boolean(currentSettings.apiBaseUrl && currentSettings.model);
    const pill = $("api-status");
    pill.textContent = configured ? "已就绪" : "待配置";
    pill.className = `pill ${configured ? "pill-ok" : "pill-warn"}`;

    $("api-model").textContent = configured
      ? `模型：${currentSettings.model}`
      : "尚未填写反代地址或模型，点击下方设置";

    $("chk-reader").checked = currentSettings.readerEnabled !== false;
    const themeMap = { card: "canvas", minimal: "editorial", warm: "paper" };
    const activeTheme = themeMap[currentSettings.readerTheme] || currentSettings.readerTheme || "editorial";
    document.querySelectorAll(".theme-btn").forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.theme === activeTheme);
    });
  }

  async function updateSettings(partial) {
    const resp = await browser.runtime.sendMessage({
      type: "SAVE_SETTINGS",
      settings: partial
    });
    if (resp && resp.settings) {
      currentSettings = resp.settings;
      render();
    }
  }

  async function init() {
    const resp = await browser.runtime.sendMessage({ type: "GET_SETTINGS" });
    if (resp && resp.settings) currentSettings = resp.settings;
    render();

    $("btn-translate").addEventListener("click", async () => {
      await browser.runtime.sendMessage({
        type: "TRIGGER_ACTIVE_TAB",
        command: "CMD_TRANSLATE_TOGGLE"
      });
      window.close();
    });

    $("chk-reader").addEventListener("change", () => {
      updateSettings({ readerEnabled: $("chk-reader").checked });
    });

    document.querySelectorAll(".theme-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        updateSettings({ readerTheme: btn.dataset.theme });
      });
    });

    $("btn-options").addEventListener("click", () => {
      browser.runtime.openOptionsPage();
      window.close();
    });
  }

  document.addEventListener("DOMContentLoaded", init);
})();
