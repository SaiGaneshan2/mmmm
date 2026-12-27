(() => {
  "use strict";

  const BACKEND_URL = "http://127.0.0.1:8000/improve";
  const REQUEST_TIMEOUT_MS = 15000;
  const BUTTON_ATTR = "data-factguard-improve-btn";
  const STYLE_ID = "factguard-improve-styles";
  const DEFAULT_TOOLTIP = "Improve prompt";

  // Selectors ordered from most specific to more general fallbacks so layout
  // updates in ChatGPT do not break composer or Send button detection.
  const INPUT_SELECTORS = [
    "#prompt-textarea",
    'div[contenteditable="true"][role="textbox"]',
    'div[contenteditable="true"][data-placeholder]',
    'textarea[data-id="root"]',
    'textarea[placeholder]',
  ];

  const SEND_BUTTON_SELECTORS = [
    'button[data-testid="send-button"]',
    'button[data-testid="fruitjuice-send-button"]',
    'button[aria-label="Send prompt"]',
    'button[aria-label="Send message"]',
    'button[aria-label*="send" i]',
  ];

  // Exclude unrelated action buttons if we ever fall back to button[type="submit"].
  const EXCLUDED_BUTTON_TESTIDS = new Set([
    "stop-button",
    "composer-speech-button",
    "composer-plus-btn",
    "dictate-button",
  ]);

  const EXCLUDED_ARIA_PATTERN =
    /\b(stop|voice|speech|dictat|record|attach|upload|file|plus|add|search|reason|cancel|edit|close)\b/i;

  // Minimal pencil icon (✎) rendered via DOM APIs (avoids innerHTML).
  function createPencilIcon() {
    const icon = document.createElement("span");
    icon.className = "fg-improve-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = "✎";
    return icon;
  }

  let improveButton = null;
  let isRequestInFlight = false;
  let statusResetTimer = null;
  let scheduledSyncFrame = null;
  let currentInput = null;
  let observer = null;

  /**
   * Inject stylesheet once for clean hover, focus, loading, error, success,
   * and light/dark theme styling aligned with ChatGPT's composer UI.
   */
  function ensureStyles() {
    if (document.getElementById(STYLE_ID)) return;

    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
      .fg-improve-btn {
        box-sizing: border-box;
        width: 34px;
        height: 34px;
        min-width: 34px;
        min-height: 34px;
        padding: 0;
        margin: 0;
        margin-inline-end: 6px;
        border-radius: 9999px;
        border: 1px solid rgba(0, 0, 0, 0.14);
        background: rgba(0, 0, 0, 0.04);
        color: #0d0d0d;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        cursor: pointer;
        line-height: 1;
        transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease, opacity 140ms ease, transform 120ms ease;
        vertical-align: middle;
        position: relative;
      }

      .fg-improve-btn:hover:not(:disabled) {
        background: rgba(0, 0, 0, 0.09);
        border-color: rgba(0, 0, 0, 0.24);
      }

      .fg-improve-btn:active:not(:disabled) {
        transform: scale(0.95);
      }

      .fg-improve-btn:focus-visible {
        outline: 2px solid rgba(16, 163, 127, 0.65);
        outline-offset: 2px;
      }

      .fg-improve-btn:disabled,
      .fg-improve-btn[data-state="loading"] {
        cursor: wait;
        opacity: 0.72;
      }

      .fg-improve-icon {
        font-size: 16px;
        line-height: 1;
        display: inline-block;
        pointer-events: none;
      }

      .fg-improve-btn[data-state="loading"] .fg-improve-icon {
        visibility: hidden;
      }

      .fg-improve-btn[data-state="loading"]::after {
        content: "";
        position: absolute;
        width: 14px;
        height: 14px;
        border-radius: 9999px;
        border: 2px solid rgba(0, 0, 0, 0.2);
        border-top-color: currentColor;
        animation: fg-spin 700ms linear infinite;
      }

      .fg-improve-btn[data-state="success"] {
        border-color: rgba(16, 163, 127, 0.55);
        background: rgba(16, 163, 127, 0.12);
        color: #0e8a6b;
      }

      .fg-improve-btn[data-state="error"] {
        border-color: rgba(220, 38, 38, 0.5);
        background: rgba(220, 38, 38, 0.1);
        color: #b91c1c;
      }

      html.dark .fg-improve-btn,
      [data-theme="dark"] .fg-improve-btn {
        border-color: rgba(255, 255, 255, 0.18);
        background: rgba(255, 255, 255, 0.08);
        color: #f3f3f3;
      }

      html.dark .fg-improve-btn:hover:not(:disabled),
      [data-theme="dark"] .fg-improve-btn:hover:not(:disabled) {
        background: rgba(255, 255, 255, 0.16);
        border-color: rgba(255, 255, 255, 0.28);
      }

      html.dark .fg-improve-btn[data-state="loading"]::after,
      [data-theme="dark"] .fg-improve-btn[data-state="loading"]::after {
        border-color: rgba(255, 255, 255, 0.24);
        border-top-color: currentColor;
      }

      html.dark .fg-improve-btn[data-state="success"],
      [data-theme="dark"] .fg-improve-btn[data-state="success"] {
        border-color: rgba(52, 211, 153, 0.55);
        background: rgba(52, 211, 153, 0.14);
        color: #6ee7b7;
      }

      html.dark .fg-improve-btn[data-state="error"],
      [data-theme="dark"] .fg-improve-btn[data-state="error"] {
        border-color: rgba(248, 113, 113, 0.55);
        background: rgba(248, 113, 113, 0.14);
        color: #fca5a5;
      }

      @media (prefers-color-scheme: dark) {
        html:not(.light) .fg-improve-btn {
          border-color: rgba(255, 255, 255, 0.18);
          background: rgba(255, 255, 255, 0.08);
          color: #f3f3f3;
        }

        html:not(.light) .fg-improve-btn:hover:not(:disabled) {
          background: rgba(255, 255, 255, 0.16);
          border-color: rgba(255, 255, 255, 0.28);
        }

        html:not(.light) .fg-improve-btn[data-state="loading"]::after {
          border-color: rgba(255, 255, 255, 0.24);
          border-top-color: currentColor;
        }

        html:not(.light) .fg-improve-btn[data-state="success"] {
          border-color: rgba(52, 211, 153, 0.55);
          background: rgba(52, 211, 153, 0.14);
          color: #6ee7b7;
        }

        html:not(.light) .fg-improve-btn[data-state="error"] {
          border-color: rgba(248, 113, 113, 0.55);
          background: rgba(248, 113, 113, 0.14);
          color: #fca5a5;
        }
      }

      @keyframes fg-spin {
        to {
          transform: rotate(360deg);
        }
      }
    `;

    (document.head || document.documentElement).appendChild(style);
  }

  function isElementVisible(element) {
    if (!element || !element.isConnected) return false;
    const style = window.getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
      return false;
    }
    return element.getClientRects().length > 0;
  }

  function isSendButtonCandidate(button) {
    if (!button || button.getAttribute(BUTTON_ATTR) === "true") return false;
    if (!isElementVisible(button)) return false;

    const testId = button.getAttribute("data-testid") || "";
    if (EXCLUDED_BUTTON_TESTIDS.has(testId)) return false;

    const ariaLabel = button.getAttribute("aria-label") || "";
    if (EXCLUDED_ARIA_PATTERN.test(ariaLabel)) return false;

    return true;
  }

  /**
   * Locate the ChatGPT Send button scoped to a specific composer container.
   */
  function findSendButtonInContainer(container) {
    for (const selector of SEND_BUTTON_SELECTORS) {
      const candidates = container.querySelectorAll(selector);
      for (const candidate of candidates) {
        if (isSendButtonCandidate(candidate)) {
          return candidate;
        }
      }
    }

    // Fallback: look for a visible submit button inside the same composer form
    // that isn't a stop/voice/attach control.
    const submitButtons = container.querySelectorAll('button[type="submit"]');
    for (const candidate of submitButtons) {
      if (isSendButtonCandidate(candidate)) {
        return candidate;
      }
    }

    return null;
  }

  /**
   * Walk upward from the prompt input to find the smallest container that holds
   * both the input and its Send button (normally the composer <form>).
   */
  function findComposerContainer(input) {
    const form = input.closest("form");
    if (form && findSendButtonInContainer(form)) {
      return form;
    }

    let node = input.parentElement;
    for (let depth = 0; node && node !== document.body && depth < 6; depth++) {
      if (findSendButtonInContainer(node)) {
        return node;
      }
      node = node.parentElement;
    }

    return null;
  }

  /**
   * Detect the active ChatGPT prompt composer (input, container, send button).
   * Returns null when the composer or its Send button is not currently present.
   */
  function findComposer() {
    const seen = new Set();
    const fallbackMatches = [];

    for (const selector of INPUT_SELECTORS) {
      const inputs = document.querySelectorAll(selector);
      for (const input of inputs) {
        if (seen.has(input)) continue;
        seen.add(input);

        if (!isElementVisible(input)) continue;

        const container = findComposerContainer(input);
        if (!container) continue;

        const sendButton = findSendButtonInContainer(container);
        if (!sendButton) continue;

        const match = { input, container, sendButton };

        // Strongly prefer the primary ChatGPT composer (#prompt-textarea).
        if (input.id === "prompt-textarea") {
          return match;
        }

        // Prefer composers inside <main> over auxiliary forms (e.g., modals).
        if (input.closest("main")) {
          fallbackMatches.unshift(match);
        } else {
          fallbackMatches.push(match);
        }
      }
    }

    return fallbackMatches[0] || null;
  }

  /**
   * Find the horizontal action row holding the Send button and the direct child
   * node to insert beside. This avoids breaking single-child tooltip wrappers
   * that ChatGPT sometimes places around the Send button.
   */
  function findInsertionTarget(sendButton, container) {
    let anchor = sendButton;
    let parent = anchor.parentElement;

    for (let depth = 0; parent && parent !== container.parentElement && depth < 3; depth++) {
      const style = window.getComputedStyle(parent);
      const isFlexRow =
        (style.display === "flex" || style.display === "inline-flex") &&
        (style.flexDirection === "row" || style.flexDirection === "row-reverse");

      if (isFlexRow) {
        return {
          parent,
          anchor,
          insertAfter: style.flexDirection === "row-reverse",
        };
      }

      if (parent === container) break;
      anchor = parent;
      parent = anchor.parentElement;
    }

    // Safe fallback if the layout doesn't expose a standard flex row.
    return {
      parent: sendButton.parentElement,
      anchor: sendButton,
      insertAfter: false,
    };
  }

  /**
   * Extract the current unsent prompt text without modifying or clearing it.
   */
  function readPromptText(input) {
    if (!input) return "";

    if (input instanceof HTMLTextAreaElement || input instanceof HTMLInputElement) {
      return input.value;
    }

    if (input.isContentEditable) {
      // innerText preserves visual line breaks in ProseMirror/contenteditable
      // better than textContent while ignoring structural tags.
      return typeof input.innerText === "string" ? input.innerText : input.textContent || "";
    }

    return input.textContent || "";
  }

  function setButtonState(state, tooltip) {
    if (!improveButton) return;

    if (statusResetTimer) {
      clearTimeout(statusResetTimer);
      statusResetTimer = null;
    }

    improveButton.dataset.state = state;
    improveButton.title = tooltip || DEFAULT_TOOLTIP;
    improveButton.setAttribute("aria-label", tooltip || DEFAULT_TOOLTIP);
    improveButton.setAttribute("aria-busy", state === "loading" ? "true" : "false");
    improveButton.disabled = state === "loading";
  }

  function scheduleStatusReset(delayMs) {
    if (statusResetTimer) clearTimeout(statusResetTimer);
    statusResetTimer = setTimeout(() => {
      if (!isRequestInFlight) {
        setButtonState("idle", DEFAULT_TOOLTIP);
      }
      statusResetTimer = null;
    }, delayMs);
  }

  async function handleImproveClick(event) {
    // Prevent accidental form submission or interference with ChatGPT handlers.
    event.preventDefault();
    event.stopPropagation();

    if (isRequestInFlight) return;

    // Re-resolve the active composer in case React replaced the input node.
    const activeComposer = findComposer();
    const input = (activeComposer && activeComposer.input) || currentInput;
    const prompt = readPromptText(input).trim();

    if (!prompt) {
      return;
    }

    isRequestInFlight = true;
    setButtonState("loading", "Sending prompt to FactGuard AI…");

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const response = await fetch(BACKEND_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ prompt }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const message = `FactGuard backend returned HTTP ${response.status}.`;
        console.warn("[FactGuard AI]", message);
        setButtonState("error", `${message} Click to retry.`);
        scheduleStatusReset(2800);
        return;
      }

      // Safely read response body (if any) without assuming JSON.
      const contentType = response.headers.get("content-type") || "";
      const payload = contentType.includes("application/json")
        ? await response.json().catch(() => null)
        : await response.text().catch(() => "");

      console.info("[FactGuard AI] Prompt sent successfully.", payload);
      setButtonState("success", "Sent to FactGuard AI");
      scheduleStatusReset(1600);
    } catch (error) {
      const isTimeout = error && error.name === "AbortError";
      const message = isTimeout
        ? "FactGuard backend timed out."
        : "Cannot reach FactGuard backend at http://127.0.0.1:8000/improve.";

      console.warn("[FactGuard AI]", message, error);
      setButtonState("error", message);
      scheduleStatusReset(3000);
    } finally {
      clearTimeout(timeoutId);
      isRequestInFlight = false;
      if (improveButton && improveButton.dataset.state === "loading") {
        setButtonState("idle", DEFAULT_TOOLTIP);
      } else if (improveButton) {
        improveButton.disabled = false;
        improveButton.setAttribute("aria-busy", "false");
      }
    }
  }

  function getOrCreateButton() {
    if (improveButton) return improveButton;

    const button = document.createElement("button");
    button.type = "button";
    button.className = "fg-improve-btn";
    button.setAttribute(BUTTON_ATTR, "true");
    button.setAttribute("aria-label", DEFAULT_TOOLTIP);
    button.setAttribute("aria-busy", "false");
    button.title = DEFAULT_TOOLTIP;
    button.dataset.state = "idle";
    button.appendChild(createPencilIcon());
    button.addEventListener("click", handleImproveClick);

    improveButton = button;
    return button;
  }

  /**
   * Ensure there is at most one Improve button in the document and it stays
   * immediately beside the active composer's Send button.
   */
  function syncButton() {
    ensureStyles();

    const composer = findComposer();
    if (!composer) {
      currentInput = null;
      removeAllFactGuardButtons();
      return;
    }

    currentInput = composer.input;

    const { parent, anchor, insertAfter } = findInsertionTarget(
      composer.sendButton,
      composer.container
    );

    if (!parent || !anchor) {
      removeAllFactGuardButtons();
      return;
    }

    const button = getOrCreateButton();
    const expectedReference = insertAfter ? anchor.nextSibling : anchor;
    const isAlreadyPlaced =
      button.parentElement === parent &&
      (insertAfter
        ? anchor.nextElementSibling === button
        : button.nextElementSibling === anchor);

    if (!isAlreadyPlaced) {
      parent.insertBefore(button, expectedReference);
    }

    // Remove any unexpected duplicate buttons created across SPA transitions.
    const existingButtons = document.querySelectorAll(`[${BUTTON_ATTR}="true"]`);
    for (const el of existingButtons) {
      if (el !== button) {
        el.remove();
      }
    }
  }

  function removeAllFactGuardButtons() {
    const existingButtons = document.querySelectorAll(`[${BUTTON_ATTR}="true"]`);
    for (const el of existingButtons) {
      el.remove();
    }
  }

  function scheduleSync() {
    if (scheduledSyncFrame !== null) return;
    scheduledSyncFrame = window.requestAnimationFrame(() => {
      scheduledSyncFrame = null;
      syncButton();
    });
  }

  function isSelfMutation(mutation) {
    if (!improveButton) return false;
    if (mutation.target === improveButton || improveButton.contains(mutation.target)) {
      return true;
    }
    return false;
  }

  function startObserver() {
    if (observer) return;

    const root = document.body || document.documentElement;
    if (!root) return;

    observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (!isSelfMutation(mutation)) {
          scheduleSync();
          return;
        }
      }
    });

    observer.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-testid", "aria-label", "contenteditable"],
    });

    window.addEventListener("popstate", scheduleSync);
  }

  // Initial sync + watch for dynamic composer updates and SPA navigation.
  syncButton();
  startObserver();
})();
