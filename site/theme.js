/* Page/UI colour preference only: no game data, emulator clocks or save keys. */
(() => {
  "use strict";
  const key = "rtz-color-mode";
  const valid = value => ["light", "dark"].includes(value) ? value : "system";
  const system = window.matchMedia?.("(prefers-color-scheme: dark)");
  let preference = "system";
  let current;
  try { preference = valid(window.localStorage.getItem(key)); } catch (_) { /* Storage may be blocked. */ }

  function apply() {
    const theme = preference === "system" ? system?.matches ? "dark" : "light" : preference;
    const changed = theme !== current;
    current = theme;
    document.documentElement.dataset.colorMode = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "dark" ? "#141619" : "#fafafa");
    document.querySelectorAll("[data-theme-choice]").forEach(select => { select.value = preference; });
    if (changed) window.dispatchEvent(new CustomEvent("rtz:themechange", { detail: { theme } }));
  }

  function setPreference(value) {
    preference = valid(value);
    try {
      if (preference === "system") window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, preference);
    } catch (_) { /* The current page still works without persistent settings. */ }
    apply();
  }

  window.RTZ_THEME = Object.freeze({
    get current() { return current; },
    get preference() { return preference; },
    setPreference
  });
  if (system?.addEventListener) system.addEventListener("change", apply);
  else system?.addListener?.(apply);
  window.addEventListener("storage", event => {
    if (event.key === key || event.key === null) {
      try { preference = valid(window.localStorage.getItem(key)); } catch (_) { preference = "system"; }
      apply();
    }
  });
  apply(); // Synchronous head script: resolve before the stylesheet/first paint.
  function bindControls() {
    document.querySelectorAll("[data-theme-choice]").forEach(select => {
      select.addEventListener("change", () => setPreference(select.value));
    });
    apply();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bindControls, { once: true });
  else bindControls();
})();
