/* global browser */
(function () {
  "use strict";

  if (window.__TBR_INJECTED__) return;
  window.__TBR_INJECTED__ = true;

  const CLOSING_RE = /^(thanks|thank you|regards|best regards|kind regards|warm regards|sincerely|cheers|best|yours truly|yours sincerely|cordially|respectfully|br,|rgds|此致|敬礼|祝好|顺颂|谢谢|感谢|谨上)[,!！，:\s]*$/i;

  const STATE = {
    settings: null,
    emailType: "simple", // "plain" | "simple" | "rich"
    readerActive: false,
    messageId: null,
    subject: "",
    translating: false,
    hasTranslation: false,
    viewMode: "bilingual", // "bilingual" | "translated" | "original"
    blocks: [],
    rawBackupEl: null,
    plainStructuredEl: null,
    shellEl: null,
    cardEl: null,
    toolbarEl: null,
    bannerEl: null,
    subjectBarEl: null
  };

  /* ================================
     DOM & Formatting Helpers
     ================================ */
  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (k === "className") node.className = v;
        else if (k === "textContent") node.textContent = v;
        else if (k.startsWith("on") && typeof v === "function") {
          node.addEventListener(k.slice(2).toLowerCase(), v);
        } else if (v !== undefined && v !== null) {
          node.setAttribute(k, String(v));
        }
      }
    }
    if (children) {
      for (const child of Array.isArray(children) ? children : [children]) {
        if (child === null || child === undefined) continue;
        node.appendChild(
          typeof child === "string" ? document.createTextNode(child) : child
        );
      }
    }
    return node;
  }

  function isMostlyUrlOrCode(text) {
    const t = text.trim();
    if (!t || t.length < 2) return true;
    if (/^(https?:\/\/\S+|mailto:\S+|\S+@\S+\.\S+)$/i.test(t)) return true;
    if (/^[\d\s\-+.,:/()[\]{}%$#@!*_=<>|\\"';?~`]+$/.test(t)) return true;
    return false;
  }

  function calcCjkRatio(text) {
    const cjk = (text.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g) || []).length;
    const latin = (text.match(/[A-Za-z]/g) || []).length;
    const total = cjk + latin;
    if (total === 0) return 0;
    return cjk / total;
  }

  function parseRgbLuminance(colorStr) {
    if (!colorStr || colorStr === "transparent" || colorStr === "rgba(0, 0, 0, 0)") {
      return null;
    }
    const m = colorStr.match(/rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\s*\)/i);
    if (!m) return null;
    if (m[4] !== undefined && parseFloat(m[4]) < 0.15) return null;
    const r = parseInt(m[1], 10) / 255;
    const g = parseInt(m[2], 10) / 255;
    const b = parseInt(m[3], 10) / 255;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  function isNearWhite(colorStr) {
    const lum = parseRgbLuminance(colorStr);
    if (lum === null) return true;
    return lum > 0.94;
  }

  function computeContentHash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return "h" + (h >>> 0).toString(16);
  }

  function formatCompactUrlLabel(href) {
    try {
      const u = new URL(href);
      const host = u.hostname.replace(/^www\./i, "");
      const segs = u.pathname.split("/").filter(Boolean);
      if (segs.length === 0) return host;
      if (segs.length === 1 && segs[0].length <= 22) {
        return `${host}/${segs[0]}`;
      }
      const first = segs[0].length > 16 ? segs[0].slice(0, 14) + "…" : segs[0];
      const last = segs[segs.length - 1];
      const shortLast = last.length > 18 ? last.slice(0, 16) + "…" : last;
      if (segs.length === 2 && (first.length + shortLast.length) <= 28) {
        return `${host}/${first}/${shortLast}`;
      }
      return `${host}/${first}/…/${shortLast}`;
    } catch (_) {
      return href.length > 36 ? href.slice(0, 34) + "…" : href;
    }
  }

  /* ================================
     Accurate Visual-Structure Classifier
     (Fixes Outlook MsoNormal / Gmail false-rich bug!)
     ================================ */
  function classifyEmail() {
    const body = document.body;
    if (!body) return "simple";

    // 1. Plain-text emails (Thunderbird .moz-text-plain / .moz-text-flowed / bare <pre>)
    const plainWrap = body.querySelector(".moz-text-plain, .moz-text-flowed");
    if (plainWrap) {
      const nonPlainRich = body.querySelector("table, img, h1, h2, section, article");
      if (!nonPlainRich) return "plain";
    }
    const topEls = Array.from(body.children).filter(
      (c) => !c.hasAttribute("data-tbr-ui") && c.tagName !== "STYLE" && c.tagName !== "SCRIPT"
    );
    if (topEls.length === 1 && topEls[0].tagName === "PRE") {
      return "plain";
    }

    // 2. Explicit dark/colored body background
    const bodyBg = getComputedStyle(body).backgroundColor;
    const bodyLum = parseRgbLuminance(bodyBg);
    if (bodyLum !== null && bodyLum < 0.88) {
      return "rich";
    }

    // 3. Real hero/banner images (ignore tiny 1px tracking pixels or small signature icons)
    const imgs = Array.from(body.querySelectorAll("img"));
    let realVisualImgs = 0;
    for (const img of imgs) {
      const w = parseInt(img.getAttribute("width") || "0", 10) || img.naturalWidth || img.getBoundingClientRect().width;
      const h = parseInt(img.getAttribute("height") || "0", 10) || img.naturalHeight || img.getBoundingClientRect().height;
      if (w >= 260 && h >= 60) return "rich";
      if (w >= 48 && h >= 48) realVisualImgs++;
    }
    if (realVisualImgs >= 3) return "rich";

    // 4. Genuine designed layout tables (multi-nested or colored marketing tables)
    const tables = Array.from(body.querySelectorAll("table"));
    let styledLayoutTables = 0;
    for (const tbl of tables) {
      const bg = tbl.getAttribute("bgcolor") || getComputedStyle(tbl).backgroundColor;
      const hasColoredBg = bg && !isNearWhite(bg);
      const hasNestedTable = Boolean(tbl.querySelector("table"));
      const role = (tbl.getAttribute("role") || "").toLowerCase();
      if (hasColoredBg && (hasNestedTable || role === "presentation")) {
        return "rich";
      }
      if (hasNestedTable || role === "presentation") {
        styledLayoutTables++;
      }
    }
    if (styledLayoutTables >= 3) return "rich";

    // 5. Explicit marketing card containers with colored background/hero styling
    const styledBoxes = body.querySelectorAll("div[style], section[style], td[style]");
    let coloredBlocks = 0;
    for (const box of styledBoxes) {
      const st = (box.getAttribute("style") || "").toLowerCase();
      if (/background-image\s*:\s*url|linear-gradient/i.test(st)) return "rich";
      const bg = getComputedStyle(box).backgroundColor;
      if (bg && !isNearWhite(bg)) {
        const rect = box.getBoundingClientRect();
        if (rect.width >= 260 && rect.height >= 40) {
          coloredBlocks++;
        }
      }
      if (coloredBlocks >= 2) return "rich";
    }

    // Otherwise: Outlook MsoNormal, Gmail, Apple Mail, Academic/Work prose -> auto-beautify!
    return "simple";
  }

  /* ================================
     Plain-Text Semantic Micro-Typography
     ================================ */
  function enhanceInlinePlainTokens(fragment, text) {
    // Matches: @handle, "UPPER_OR_TOKEN", or `code`
    const tokenRe = /(@[A-Za-z0-9_-]{2,32})|("([A-Za-z0-9_./:-]{2,36})")|(`([^`]{1,48})`)/g;
    let last = 0;
    let m;
    while ((m = tokenRe.exec(text)) !== null) {
      if (m.index > last) {
        fragment.appendChild(document.createTextNode(text.slice(last, m.index)));
      }
      if (m[1]) {
        fragment.appendChild(el("span", { className: "tbr-mention", textContent: m[1] }));
      } else if (m[2]) {
        const inner = m[3];
        // Only style short identifier-like quoted tokens (e.g. "CODEARTS", "v2.0"), keep normal phrases untouched
        if (/^[A-Z0-9_./:-]{2,}$/.test(inner) || /^[a-z0-9_-]+[-_/.][a-z0-9_.-]+$/i.test(inner)) {
          fragment.appendChild(el("span", { className: "tbr-inline-token", textContent: inner }));
        } else {
          fragment.appendChild(document.createTextNode(m[2]));
        }
      } else if (m[4]) {
        fragment.appendChild(el("span", { className: "tbr-inline-token", textContent: m[5] }));
      }
      last = tokenRe.lastIndex;
    }
    if (last < text.length) {
      fragment.appendChild(document.createTextNode(text.slice(last)));
    }
  }

  function enhanceAnchorToChip(anchor) {
    const href = anchor.getAttribute("href") || "";
    const txt = (anchor.textContent || "").trim();
    if (!/^https?:\/\//i.test(href)) return anchor;
    // Only convert raw URLs (where visible text IS the URL itself) into sleek compact chips
    if (/^https?:\/\//i.test(txt) && txt.length >= 26) {
      anchor.classList.add("tbr-link-chip");
      anchor.setAttribute("title", href);
      anchor.textContent = "";
      anchor.appendChild(document.createTextNode(formatCompactUrlLabel(href)));
      anchor.appendChild(el("span", { className: "tbr-link-chip-arrow", textContent: "↗" }));
    }
    return anchor;
  }

  function buildPlainStructuredView(plainRoot, smartFormat) {
    const doc = el("div", { className: "tbr-plain-doc" });
    const pre =
      plainRoot.tagName === "PRE"
        ? plainRoot
        : plainRoot.querySelector(":scope > pre, pre.moz-quote-pre");

    const sourceContainer = pre || plainRoot;
    let currentPara = null;
    const paras = [];

    function flushPara() {
      if (!currentPara) return;
      while (
        currentPara.firstChild &&
        currentPara.firstChild.nodeType === Node.TEXT_NODE &&
        /^\s*$/.test(currentPara.firstChild.nodeValue)
      ) {
        currentPara.removeChild(currentPara.firstChild);
      }
      while (
        currentPara.lastChild &&
        currentPara.lastChild.nodeType === Node.TEXT_NODE &&
        /^\s*$/.test(currentPara.lastChild.nodeValue)
      ) {
        currentPara.removeChild(currentPara.lastChild);
      }
      if (currentPara.firstChild && currentPara.firstChild.nodeType === Node.TEXT_NODE) {
        currentPara.firstChild.nodeValue = currentPara.firstChild.nodeValue.replace(/^\n+/, "");
      }
      if (currentPara.lastChild && currentPara.lastChild.nodeType === Node.TEXT_NODE) {
        currentPara.lastChild.nodeValue = currentPara.lastChild.nodeValue.replace(/\n+$/, "");
      }

      const txt = (currentPara.textContent || "").trim();
      if (txt) {
        if (/^[-=_*]{4,}$/.test(txt)) {
          doc.appendChild(el("hr", { className: "tbr-plain-sep" }));
        } else {
          if (paras.length === 0 && txt.length <= 60 && /^(hi|hey|hello|dear|您好|你好)/i.test(txt)) {
            currentPara.classList.add("tbr-plain-greeting");
          }
          const lines = txt.split("\n");
          if (lines.length >= 3 && lines.every((l) => /^\s{2,}/.test(l) || !l.trim())) {
            currentPara.classList.add("tbr-plain-code");
          }
          doc.appendChild(currentPara);
          paras.push(currentPara);
        }
      }
      currentPara = null;
    }

    function ensurePara() {
      if (!currentPara) {
        currentPara = el("div", { className: "tbr-plain-para" });
      }
      return currentPara;
    }

    const childNodes = Array.from(sourceContainer.childNodes);
    for (const node of childNodes) {
      if (node.nodeType === Node.TEXT_NODE) {
        const text = (node.nodeValue || "").replace(/\r\n/g, "\n");
        const parts = text.split(/\n{2,}/);
        for (let i = 0; i < parts.length; i++) {
          if (i > 0) flushPara();
          const segment = parts[i];
          if (segment) {
            const p = ensurePara();
            if (smartFormat) {
              const frag = document.createDocumentFragment();
              enhanceInlinePlainTokens(frag, segment);
              p.appendChild(frag);
            } else {
              p.appendChild(document.createTextNode(segment));
            }
          }
        }
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        const tag = node.tagName.toUpperCase();
        if (tag === "BLOCKQUOTE" || node.classList.contains("moz-txt-sig")) {
          flushPara();
          doc.appendChild(node.cloneNode(true));
        } else if (tag === "BR") {
          ensurePara().appendChild(document.createTextNode("\n"));
        } else if (tag === "A") {
          const cloned = node.cloneNode(true);
          ensurePara().appendChild(smartFormat ? enhanceAnchorToChip(cloned) : cloned);
        } else {
          ensurePara().appendChild(node.cloneNode(true));
        }
      }
    }
    flushPara();

    // Mark closing sign-off block (e.g. "Thanks,\nThe GitHub Team")
    if (smartFormat && paras.length >= 2) {
      const lastP = paras[paras.length - 1];
      const lines = (lastP.textContent || "").trim().split("\n");
      if (lines.length <= 4 && CLOSING_RE.test(lines[0].trim())) {
        lastP.classList.add("tbr-plain-closing");
      } else if (paras.length >= 3) {
        const prevP = paras[paras.length - 2];
        if (CLOSING_RE.test((prevP.textContent || "").trim()) && (lastP.textContent || "").trim().length <= 45) {
          prevP.classList.add("tbr-plain-closing");
          lastP.classList.add("tbr-plain-closing-name");
        }
      }
    }

    enhanceLongQuotes(doc);
    return doc;
  }

  /* ================================
     Prose HTML Polish (Outlook / Gmail / Academic)
     ================================ */
  function polishProseHtml(container) {
    // 1. Collapse empty spacer <p>&nbsp;</p> or <div><br></div> from Outlook/Word
    const blocks = Array.from(container.querySelectorAll("p, div"));
    for (const blk of blocks) {
      if (blk.hasAttribute("data-tbr-ui")) continue;
      if (blk.querySelector("img, table, hr, iframe, video, svg")) continue;
      const txt = (blk.textContent || "").replace(/\u00a0/g, "").trim();
      if (!txt && blk.children.length <= 2) {
        const onlyEmptyChildren = Array.from(blk.children).every(
          (c) => c.tagName === "BR" || c.tagName === "O:P" || (c.textContent || "").replace(/\u00a0/g, "").trim() === ""
        );
        if (onlyEmptyChildren) {
          blk.classList.add("tbr-empty-spacer");
        }
      }
    }

    // 2. Detect closing sign-off paragraphs (e.g. "Best regards," followed by sender name)
    const visibleParas = Array.from(container.querySelectorAll("p, div")).filter((p) => {
      if (p.classList.contains("tbr-empty-spacer") || p.hasAttribute("data-tbr-ui")) return false;
      if (p.querySelector("p, div")) return false;
      return (p.textContent || "").trim().length > 0;
    });
    if (visibleParas.length >= 2) {
      for (let i = Math.max(0, visibleParas.length - 3); i < visibleParas.length; i++) {
        const t = (visibleParas[i].textContent || "").trim();
        const firstLine = t.split("\n")[0].trim();
        if (CLOSING_RE.test(firstLine) && t.length <= 80) {
          visibleParas[i].classList.add("tbr-prose-closing");
          break;
        }
      }
    }

    // 3. Compact long raw URL links in prose HTML too
    const links = container.querySelectorAll("a[href]");
    for (const a of links) {
      if (a.closest("[data-tbr-ui]")) continue;
      enhanceAnchorToChip(a);
    }

    enhanceLongQuotes(container);
  }

  function enhanceLongQuotes(container) {
    const quotes = Array.from(container.querySelectorAll("blockquote"));
    for (const q of quotes) {
      if (q.parentElement && q.parentElement.closest("blockquote")) continue;
      const txt = (q.textContent || "").trim();
      if (txt.length < 280) continue;
      if (q.previousElementSibling && q.previousElementSibling.classList.contains("tbr-quote-toggle")) continue;

      q.classList.add("tbr-quote-collapsed");
      const toggle = el("button", {
        type: "button",
        className: "tbr-quote-toggle",
        "data-tbr-ui": "true",
        textContent: "··· 显示引用内容",
        onClick: () => {
          const collapsed = q.classList.toggle("tbr-quote-collapsed");
          toggle.textContent = collapsed ? "··· 显示引用内容" : "收起引用内容";
        }
      });
      q.insertAdjacentElement("beforebegin", toggle);
    }
  }

  /* ================================
     Theme & Layout Application
     ================================ */
  function applyThemeVars(settings) {
    const root = document.documentElement;
    root.classList.remove(
      "tbr-theme-editorial",
      "tbr-theme-canvas",
      "tbr-theme-paper",
      "tbr-theme-dark",
      "tbr-bistyle-editorial",
      "tbr-bistyle-hairline",
      "tbr-bistyle-underline"
    );
    const themeMap = { card: "canvas", minimal: "editorial", warm: "paper" };
    const theme = themeMap[settings.readerTheme] || settings.readerTheme || "editorial";
    root.classList.add(`tbr-theme-${theme}`);

    const biStyle = settings.bilingualStyle || "editorial";
    root.classList.add(`tbr-bistyle-${biStyle}`);

    root.style.setProperty("--tbr-font-size", `${settings.readerFontSize || 15.5}px`);
    root.style.setProperty("--tbr-line-height", String(settings.readerLineHeight || 1.72));
    root.style.setProperty("--tbr-max-width", `${settings.readerMaxWidth || 700}px`);
  }

  function setupLayout(settings) {
    const root = document.documentElement;
    const body = document.body;
    if (!body) return;

    STATE.emailType = classifyEmail();
    root.classList.add(`tbr-mode-${STATE.emailType}`);
    applyThemeVars(settings);

    if (STATE.emailType === "plain") {
      const rawBackup = el("div", { className: "tbr-raw-backup" });
      const origChildren = Array.from(body.childNodes);
      for (const n of origChildren) {
        if (n.nodeType === Node.ELEMENT_NODE && n.hasAttribute("data-tbr-ui")) continue;
        rawBackup.appendChild(n);
      }
      const plainRoot = rawBackup.querySelector(".moz-text-plain, .moz-text-flowed, pre") || rawBackup;
      const structured = buildPlainStructuredView(plainRoot, settings.smartPlainFormatting !== false);

      const card = el("div", { className: "tbr-reader-card" }, structured);
      const shell = el("div", { className: "tbr-reader-shell" }, card);

      STATE.rawBackupEl = rawBackup;
      STATE.plainStructuredEl = structured;
      STATE.cardEl = card;
      STATE.shellEl = shell;

      body.appendChild(rawBackup);
      body.appendChild(shell);
    } else if (STATE.emailType === "simple") {
      const card = el("div", { className: "tbr-reader-card" });
      const origChildren = Array.from(body.childNodes);
      for (const n of origChildren) {
        if (n.nodeType === Node.ELEMENT_NODE && n.hasAttribute("data-tbr-ui")) continue;
        card.appendChild(n);
      }
      polishProseHtml(card);
      const shell = el("div", { className: "tbr-reader-shell" }, card);
      STATE.cardEl = card;
      STATE.shellEl = shell;
      body.appendChild(shell);
    }

    // Automatically apply reader layout immediately (no need to click translate!)
    const autoEnable = STATE.emailType !== "rich" && settings.readerEnabled !== false;
    setReaderActive(autoEnable);
  }

  function setReaderActive(active) {
    const root = document.documentElement;
    STATE.readerActive = active;

    if (STATE.emailType === "plain") {
      root.classList.toggle("tbr-enhanced", active);
      if (STATE.rawBackupEl) STATE.rawBackupEl.classList.toggle("tbr-hidden", active);
      if (STATE.shellEl) STATE.shellEl.style.display = active ? "" : "none";
    } else if (STATE.emailType === "simple") {
      root.classList.toggle("tbr-enhanced", active);
    } else {
      // Rich HTML: user can optionally force clean reading layout on/off
      if (active && !STATE.shellEl) {
        const card = el("div", { className: "tbr-reader-card" });
        const origChildren = Array.from(document.body.childNodes);
        for (const n of origChildren) {
          if (n.nodeType === Node.ELEMENT_NODE && n.hasAttribute("data-tbr-ui")) continue;
          card.appendChild(n);
        }
        const shell = el("div", { className: "tbr-reader-shell" }, card);
        STATE.cardEl = card;
        STATE.shellEl = shell;
        document.body.appendChild(shell);
      }
      root.classList.toggle("tbr-mode-simple", active);
      root.classList.toggle("tbr-mode-rich", !active);
      root.classList.toggle("tbr-enhanced", active);
    }

    renderToolbar();
  }

  /* ================================
     Whisper-Quiet Command Strip
     ================================ */
  function buildToolbar() {
    if (STATE.toolbarEl) return STATE.toolbarEl;
    const bar = el("div", { id: "tbr-toolbar", "data-tbr-ui": "true" });
    document.body.insertBefore(bar, document.body.firstChild);
    STATE.toolbarEl = bar;
    renderToolbar();
    return bar;
  }

  function renderToolbar() {
    const bar = STATE.toolbarEl;
    if (!bar) return;

    const showBar =
      (STATE.settings && STATE.settings.showInlineToolbar !== false) ||
      STATE.translating ||
      STATE.hasTranslation;
    bar.classList.toggle("tbr-hidden", !showBar);
    bar.textContent = "";

    const inner = el("div", { className: "tbr-tb-inner" });

    // Left: whisper-quiet layout switch
    const left = el("div", { className: "tbr-tb-left" });
    const layoutText = STATE.readerActive ? "精排阅读 · 已开启" : "精排阅读 · 原样";
    left.appendChild(
      el("button", {
        type: "button",
        className: `tbr-ghost-btn${STATE.readerActive ? " is-on" : ""}`,
        textContent: layoutText,
        title: "点击切换 精排阅读 / 原始样式 (Alt+R)",
        onClick: () => setReaderActive(!STATE.readerActive)
      })
    );

    // Right: clean monochrome translation controls
    const right = el("div", { className: "tbr-tb-right" });

    if (STATE.translating) {
      right.appendChild(
        el("span", { className: "tbr-status-text" }, [
          el("span", { className: "tbr-spinner" }),
          "正在翻译…"
        ])
      );
    } else if (STATE.hasTranslation) {
      const seg = el("div", { className: "tbr-seg" }, [
        el("button", {
          type: "button",
          className: `tbr-seg-btn${STATE.viewMode === "bilingual" ? " is-active" : ""}`,
          textContent: "双语",
          onClick: () => setViewMode("bilingual")
        }),
        el("button", {
          type: "button",
          className: `tbr-seg-btn${STATE.viewMode === "translated" ? " is-active" : ""}`,
          textContent: "仅中文",
          onClick: () => setViewMode("translated")
        }),
        el("button", {
          type: "button",
          className: `tbr-seg-btn${STATE.viewMode === "original" ? " is-active" : ""}`,
          textContent: "原文",
          onClick: () => setViewMode("original")
        })
      ]);
      right.appendChild(seg);
      right.appendChild(
        el("button", {
          type: "button",
          className: "tbr-icon-btn",
          textContent: "↻",
          title: "忽略缓存重新翻译",
          onClick: () => triggerTranslate(true)
        })
      );
    } else {
      right.appendChild(
        el("button", {
          type: "button",
          className: "tbr-cta-btn",
          textContent: "译 翻译中文",
          title: "使用反代大模型一键翻译此邮件 (Alt+T)",
          onClick: () => triggerTranslate(false)
        })
      );
    }

    right.appendChild(
      el("button", {
        type: "button",
        className: "tbr-icon-btn",
        textContent: "⚙",
        title: "打开反代 API 与排版设置",
        onClick: () => browser.runtime.sendMessage({ type: "OPEN_OPTIONS" })
      })
    );

    inner.appendChild(left);
    inner.appendChild(right);
    bar.appendChild(inner);
  }

  function showBanner(kind, text, actions) {
    clearBanner();
    const banner = el("div", {
      id: "tbr-banner",
      className: kind === "error" ? "tbr-banner-error" : "tbr-banner-info",
      "data-tbr-ui": "true"
    });
    banner.appendChild(el("span", { textContent: text }));
    const actWrap = el("div", { className: "tbr-banner-actions" });
    if (actions && actions.length) {
      for (const a of actions) {
        actWrap.appendChild(
          el("button", {
            type: "button",
            className: a.primary ? "tbr-cta-btn" : "tbr-ghost-btn",
            textContent: a.label,
            onClick: a.onClick
          })
        );
      }
    }
    actWrap.appendChild(
      el("button", {
        type: "button",
        className: "tbr-ghost-btn",
        textContent: "关闭",
        onClick: clearBanner
      })
    );
    banner.appendChild(actWrap);

    if (STATE.toolbarEl && STATE.toolbarEl.parentNode) {
      STATE.toolbarEl.parentNode.insertBefore(banner, STATE.toolbarEl.nextSibling);
    } else {
      document.body.insertBefore(banner, document.body.firstChild);
    }
    STATE.bannerEl = banner;
  }

  function clearBanner() {
    if (STATE.bannerEl && STATE.bannerEl.parentNode) {
      STATE.bannerEl.parentNode.removeChild(STATE.bannerEl);
    }
    STATE.bannerEl = null;
  }

  function renderTranslatedSubject(translatedSubject) {
    if (STATE.subjectBarEl && STATE.subjectBarEl.parentNode) {
      STATE.subjectBarEl.parentNode.removeChild(STATE.subjectBarEl);
      STATE.subjectBarEl = null;
    }
    if (!translatedSubject) return;

    const bar = el(
      "div",
      { id: "tbr-subject-bar", "data-tbr-ui": "true" },
      [
        el("div", { className: "tbr-subject-eyebrow", textContent: "译文主题" }),
        el("div", { className: "tbr-subject-text", textContent: translatedSubject })
      ]
    );

    if (STATE.cardEl && STATE.readerActive) {
      STATE.cardEl.insertBefore(bar, STATE.cardEl.firstChild);
    } else if (STATE.toolbarEl && STATE.toolbarEl.parentNode) {
      STATE.toolbarEl.parentNode.insertBefore(bar, STATE.toolbarEl.nextSibling);
    } else {
      document.body.insertBefore(bar, document.body.firstChild);
    }
    STATE.subjectBarEl = bar;
  }

  /* ================================
     DOM Extraction & Bilingual Rendering
     ================================ */
  function clearTranslations() {
    for (const blk of STATE.blocks) {
      if (blk.transEl && blk.transEl.parentNode) {
        blk.transEl.parentNode.removeChild(blk.transEl);
      }
      if (blk.origTarget) {
        blk.origTarget.classList.remove("tbr-orig-hidden", "tbr-has-trans");
      }
    }
    STATE.blocks = [];
    if (STATE.subjectBarEl && STATE.subjectBarEl.parentNode) {
      STATE.subjectBarEl.parentNode.removeChild(STATE.subjectBarEl);
      STATE.subjectBarEl = null;
    }
    STATE.hasTranslation = false;
    document.documentElement.classList.remove("tbr-view-bilingual", "tbr-view-translated", "tbr-view-original");
  }

  function setViewMode(mode) {
    STATE.viewMode = mode;
    const root = document.documentElement;
    root.classList.remove("tbr-view-bilingual", "tbr-view-translated", "tbr-view-original");
    root.classList.add(`tbr-view-${mode}`);
    renderToolbar();
  }

  function getActiveContentRoot() {
    if (STATE.emailType === "plain") {
      return STATE.readerActive ? STATE.plainStructuredEl : STATE.rawBackupEl;
    }
    if (STATE.cardEl) {
      return STATE.cardEl;
    }
    return document.body;
  }

  function extractCleanTextForTranslation(node) {
    // For compact link chips, send the real href so translation stays accurate
    const clone = node.cloneNode(true);
    clone.querySelectorAll("a.tbr-link-chip").forEach((a) => {
      const href = a.getAttribute("href");
      if (href) a.textContent = href;
    });
    return (clone.innerText || clone.textContent || "").trim();
  }

  function collectTranslatableBlocks() {
    const root = getActiveContentRoot();
    if (!root) return [];

    if (STATE.emailType === "plain" && STATE.readerActive && STATE.plainStructuredEl) {
      const result = [];
      const candidates = root.querySelectorAll(".tbr-plain-para, blockquote");
      for (const node of candidates) {
        if (node.classList.contains("tbr-plain-code")) continue;
        if (node.closest(".tbr-trans-block, [data-tbr-ui], .tbr-quote-collapsed")) continue;
        if (node.tagName !== "BLOCKQUOTE" && node.closest("blockquote")) continue;
        const text = extractCleanTextForTranslation(node);
        if (isMostlyUrlOrCode(text)) continue;
        result.push({
          el: node,
          origTarget: node,
          insertMode: "after",
          isClosing: node.classList.contains("tbr-plain-closing"),
          text
        });
      }
      return result;
    }

    const BLOCK_SELECTOR = "p, li, h1, h2, h3, h4, h5, h6, td, th, blockquote, div, dd, dt, pre";
    const candidates = Array.from(root.querySelectorAll(BLOCK_SELECTOR));
    const collectedSet = new Set();
    const result = [];

    for (const node of candidates) {
      if (
        node.hasAttribute("data-tbr-ui") ||
        node.classList.contains("tbr-empty-spacer") ||
        node.closest("[data-tbr-ui], .tbr-trans-block, .tbr-raw-backup.tbr-hidden, .tbr-quote-collapsed, script, style, noscript, svg")
      ) {
        continue;
      }
      if (node.tagName === "CODE" || (node.tagName === "PRE" && !node.classList.contains("moz-quote-pre"))) {
        continue;
      }
      if (node.classList.contains("tbr-reader-shell") || node.classList.contains("tbr-reader-card")) {
        continue;
      }

      const cs = getComputedStyle(node);
      if (cs.display === "none" || cs.visibility === "hidden") continue;

      const nestedBlocks = node.querySelectorAll(BLOCK_SELECTOR);
      let hasMeaningfulNestedBlock = false;
      for (const child of nestedBlocks) {
        if (child === node) continue;
        if (child.classList.contains("tbr-empty-spacer") || child.closest("script, style, noscript, svg, [data-tbr-ui]")) continue;
        const childText = (child.innerText || child.textContent || "").trim();
        if (childText.length >= 2 && !isMostlyUrlOrCode(childText)) {
          hasMeaningfulNestedBlock = true;
          break;
        }
      }
      if (hasMeaningfulNestedBlock) continue;

      let ancestorCollected = false;
      let p = node.parentElement;
      while (p && p !== root) {
        if (collectedSet.has(p)) {
          ancestorCollected = true;
          break;
        }
        p = p.parentElement;
      }
      if (ancestorCollected) continue;

      const text = extractCleanTextForTranslation(node);
      if (isMostlyUrlOrCode(text)) continue;

      collectedSet.add(node);
      const tag = node.tagName.toUpperCase();
      const isCellOrList = tag === "TD" || tag === "TH" || tag === "LI";
      result.push({
        el: node,
        origTarget: node,
        insertMode: isCellOrList ? "inside" : "after",
        isClosing: node.classList.contains("tbr-prose-closing"),
        text
      });
    }

    return result;
  }

  function renderTranslatedInlineContent(container, text) {
    // Turn raw URLs inside Chinese translation into clean compact chips too!
    const urlRe = /(https?:\/\/[^\s)）\]】"'<>]+)/g;
    let last = 0;
    let m;
    while ((m = urlRe.exec(text)) !== null) {
      if (m.index > last) {
        container.appendChild(document.createTextNode(text.slice(last, m.index)));
      }
      const href = m[1].replace(/[.,;!?。，；！？]+$/, "");
      const trailing = m[1].slice(href.length);
      const a = el("a", {
        href,
        target: "_blank",
        rel: "noopener noreferrer",
        className: "tbr-link-chip",
        title: href
      }, [
        formatCompactUrlLabel(href),
        el("span", { className: "tbr-link-chip-arrow", textContent: "↗" })
      ]);
      container.appendChild(a);
      if (trailing) container.appendChild(document.createTextNode(trailing));
      last = urlRe.lastIndex;
    }
    if (last < text.length) {
      container.appendChild(document.createTextNode(text.slice(last)));
    }
  }

  function applyTranslationToDom(blocks, translations, translatedSubject, displayMode) {
    clearTranslations();

    for (let i = 0; i < blocks.length; i++) {
      const blk = blocks[i];
      const translated = (translations[i] || "").trim();
      if (!translated) continue;

      const transEl = el("div", {
        className: `tbr-trans-block${blk.isClosing ? " tbr-trans-closing" : ""}`,
        "data-tbr-ui": "true"
      });
      renderTranslatedInlineContent(transEl, translated);

      let origTarget = blk.el;
      if (blk.insertMode === "inside") {
        let wrap = blk.el.querySelector(":scope > .tbr-orig-wrap");
        if (!wrap) {
          wrap = el("span", { className: "tbr-orig-wrap" });
          while (blk.el.firstChild) {
            wrap.appendChild(blk.el.firstChild);
          }
          blk.el.appendChild(wrap);
        }
        origTarget = wrap;
        blk.el.appendChild(transEl);
      } else {
        blk.el.insertAdjacentElement("afterend", transEl);
      }

      origTarget.classList.add("tbr-orig-hidden", "tbr-has-trans");
      STATE.blocks.push({
        el: blk.el,
        origTarget,
        insertMode: blk.insertMode,
        text: blk.text,
        transEl
      });
    }

    if (translatedSubject) {
      renderTranslatedSubject(translatedSubject);
    }

    STATE.hasTranslation = STATE.blocks.length > 0 || Boolean(translatedSubject);
    setViewMode(displayMode || (STATE.settings && STATE.settings.displayMode) || "bilingual");
  }

  /* ================================
     Translation Flow
     ================================ */
  async function triggerTranslate(force) {
    if (STATE.translating) return;
    clearBanner();

    if (STATE.emailType === "plain" && !STATE.readerActive) {
      setReaderActive(true);
    }

    const blocks = collectTranslatableBlocks();
    if (!blocks.length) {
      showBanner("info", "当前邮件未检测到可翻译的正文文本。");
      return;
    }

    const joined = blocks.map((b) => b.text).join("\n");
    if (!force && STATE.settings && STATE.settings.skipMostlyChinese && calcCjkRatio(joined) >= 0.65) {
      showBanner("info", "检测到当前邮件主要为中文，已跳过翻译以节省 Token。", [
        { label: "仍然翻译", primary: true, onClick: () => triggerTranslate(true) }
      ]);
      return;
    }

    STATE.translating = true;
    renderToolbar();

    try {
      const contentKey = STATE.messageId
        ? `msg:${STATE.messageId}`
        : `hash:${computeContentHash((STATE.subject || "") + "\n" + joined)}`;

      const resp = await browser.runtime.sendMessage({
        type: "TRANSLATE_EMAIL",
        cacheKey: contentKey,
        subject: STATE.subject || "",
        texts: blocks.map((b) => b.text),
        force: Boolean(force)
      });

      STATE.translating = false;

      if (!resp || !resp.ok) {
        renderToolbar();
        if (resp && resp.needConfig) {
          showBanner("info", resp.error || "请先配置您的反代大模型 API 地址与 Key。", [
            {
              label: "立即配置",
              primary: true,
              onClick: () => browser.runtime.sendMessage({ type: "OPEN_OPTIONS" })
            }
          ]);
        } else {
          showBanner("error", `翻译失败：${(resp && resp.error) || "未知错误"}`, [
            { label: "重试", onClick: () => triggerTranslate(true) },
            {
              label: "检查 API 设置",
              onClick: () => browser.runtime.sendMessage({ type: "OPEN_OPTIONS" })
            }
          ]);
        }
        return;
      }

      applyTranslationToDom(
        blocks,
        resp.translations || [],
        resp.translatedSubject || "",
        (STATE.settings && STATE.settings.displayMode) || "bilingual"
      );
      renderToolbar();
    } catch (err) {
      STATE.translating = false;
      renderToolbar();
      showBanner("error", `翻译异常：${err && err.message ? err.message : String(err)}`);
    }
  }

  /* ================================
     Selection Translation Popover
     ================================ */
  function showSelectionPopover(originalText, translatedText, isLoading, isError) {
    let pop = document.getElementById("tbr-selection-popover");
    if (!pop) {
      pop = el("div", { id: "tbr-selection-popover", "data-tbr-ui": "true" });
      document.body.appendChild(pop);
    }
    pop.textContent = "";

    const head = el("div", { className: "tbr-pop-head" }, [
      el("span", { textContent: isLoading ? "悦读译 · 正在翻译划词…" : "悦读译 · 划词译文" }),
      el("button", {
        type: "button",
        className: "tbr-pop-close",
        textContent: "×",
        title: "关闭",
        onClick: () => pop.remove()
      })
    ]);

    const orig = el("div", {
      className: "tbr-pop-orig",
      textContent: originalText.length > 260 ? originalText.slice(0, 260) + "…" : originalText
    });

    const result = el("div", {
      className: "tbr-pop-result",
      textContent: isLoading ? "正在请求反代大模型…" : translatedText
    });
    if (isError) result.style.color = "#b91c1c";

    pop.appendChild(head);
    pop.appendChild(orig);
    pop.appendChild(result);
  }

  async function translateSelection(selectionText) {
    const text = (selectionText || (window.getSelection && window.getSelection().toString()) || "").trim();
    if (!text) return;
    showSelectionPopover(text, "", true, false);
    try {
      const resp = await browser.runtime.sendMessage({ type: "TRANSLATE_SELECTION", text });
      if (!resp || !resp.ok) {
        showSelectionPopover(text, (resp && resp.error) || "翻译失败", false, true);
        return;
      }
      showSelectionPopover(text, resp.translation || "", false, false);
    } catch (err) {
      showSelectionPopover(text, err.message || String(err), false, true);
    }
  }

  /* ================================
     Message Listeners
     ================================ */
  browser.runtime.onMessage.addListener((msg) => {
    if (!msg || typeof msg !== "object") return;

    if (msg.type === "CMD_TRANSLATE_TOGGLE") {
      if (STATE.translating) return Promise.resolve({ ok: true });
      if (!STATE.hasTranslation) {
        triggerTranslate(false);
      } else if (STATE.viewMode === "bilingual") {
        setViewMode("translated");
      } else if (STATE.viewMode === "translated") {
        setViewMode("original");
      } else {
        setViewMode("bilingual");
      }
      return Promise.resolve({ ok: true });
    }

    if (msg.type === "CMD_TRANSLATE_FORCE") {
      triggerTranslate(true);
      return Promise.resolve({ ok: true });
    }

    if (msg.type === "CMD_TRANSLATE_SELECTION") {
      translateSelection(msg.text || "");
      return Promise.resolve({ ok: true });
    }

    if (msg.type === "CMD_TOGGLE_READER") {
      setReaderActive(!STATE.readerActive);
      return Promise.resolve({ ok: true });
    }

    if (msg.type === "SETTINGS_UPDATED" && msg.settings) {
      STATE.settings = msg.settings;
      applyThemeVars(msg.settings);
      if (STATE.emailType !== "rich") {
        setReaderActive(Boolean(msg.settings.readerEnabled));
      }
      renderToolbar();
      return Promise.resolve({ ok: true });
    }
  });

  /* ================================
     Bootstrap
     ================================ */
  async function init() {
    try {
      const info = await browser.runtime.sendMessage({ type: "GET_INIT_STATE" });
      STATE.settings = (info && info.settings) || {
        readerEnabled: true,
        readerTheme: "editorial",
        bilingualStyle: "editorial",
        readerFontSize: 15.5,
        readerLineHeight: 1.72,
        readerMaxWidth: 700,
        smartPlainFormatting: true,
        showInlineToolbar: true,
        displayMode: "bilingual",
        skipMostlyChinese: true
      };
      STATE.messageId = (info && info.messageId) || null;
      STATE.subject = (info && info.subject) || "";

      setupLayout(STATE.settings);
      buildToolbar();
    } catch (err) {
      console.error("[TB-Reader] init error:", err);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
