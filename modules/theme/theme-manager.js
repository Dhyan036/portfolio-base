/**
 * YOUR NAME PORTFOLIO — THEME MANAGER MODULE
 * Handles light/dark theme with localStorage persistence and system preference.
 */

const ThemeManager = (function () {
  'use strict';

  // Private state
  const STORAGE_KEY = 'portfolio-theme';
  const THEMES = {
    LIGHT: 'light',
    DARK: 'dark',
  };

  let currentTheme = THEMES.LIGHT;
  let observers = [];


  /* ------------------------------------------------------------------ */
  /* Floating control                                                   */
  /* ------------------------------------------------------------------ */

  // The control sits pinned to the bottom corner so it is reachable without
  // scrolling to the footer. It lives here rather than in the footer module so
  // every page that has a theme gets it; its styles are in css/style.css beside
  // the other theme-toggle rules.
  const FLOAT_ID = 'theme-float-toggle';

  /**
   * Get stored theme. Light is the hard default — no system preference fallback.
   * This ensures the portfolio always starts light for a clean engineering look.
   */
  function getPreferredTheme() {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === THEMES.DARK || stored === THEMES.LIGHT) {
      return stored;
    }
    // Hard default: always light
    return THEMES.LIGHT;
  }

  /**
   * Apply theme to document
   */
  function applyTheme(theme) {
    if (theme !== THEMES.DARK && theme !== THEMES.LIGHT) {
      console.warn('[ThemeManager] Invalid theme:', theme);
      return;
    }

    currentTheme = theme;
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem(STORAGE_KEY, theme);

    // Update UI if initialized
    updateUI(theme);

    // Notify observers
    notifyObservers(theme);
  }

  /**
   * Toggle between light and dark
   */
  function toggle() {
    const next = currentTheme === THEMES.DARK ? THEMES.LIGHT : THEMES.DARK;
    applyTheme(next);
  }

  /**
   * Get current theme
   */
  function getTheme() {
    return currentTheme;
  }

  /**
   * Check if dark mode
   */
  function isDark() {
    return currentTheme === THEMES.DARK;
  }

  /**
   * Initialize DOM references and event listeners
   */
  function init() {
    buildFloatingToggle();

    // Apply initial theme
    applyTheme(getPreferredTheme());

    // No system preference listener — light is the hard default.

    return this;
  }

  /**
   * Create the pinned control, once per page.
   */
  function buildFloatingToggle() {
    if (document.getElementById(FLOAT_ID)) return;

    const button = document.createElement('button');
    button.id = FLOAT_ID;
    button.type = 'button';
    button.innerHTML =
      '<span class="theme-float-icon" aria-hidden="true">☀️</span>' +
      '<span class="theme-float-label">LIGHT</span>';
    button.addEventListener('click', toggle);
    document.body.appendChild(button);
  }

  /**
   * Update toggle button UI
   */
  function updateUI(theme) {
    const dark = theme === THEMES.DARK;
    const floating = document.getElementById(FLOAT_ID);
    if (floating) {
      const icon = floating.querySelector('.theme-float-icon');
      const label = floating.querySelector('.theme-float-label');
      if (icon) icon.textContent = dark ? '🌙' : '☀️';
      if (label) label.textContent = dark ? 'DARK' : 'LIGHT';
      floating.setAttribute('aria-pressed', dark ? 'true' : 'false');
      floating.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
    }
  }

  /**
   * Subscribe to theme changes
   */
  function onThemeChange(callback) {
    if (typeof callback === 'function') {
      observers.push(callback);
    }
    return () => {
      observers = observers.filter(cb => cb !== callback);
    };
  }

  /**
   * Notify all observers
   */
  function notifyObservers(theme) {
    observers.forEach(cb => {
      try {
        cb(theme);
      } catch (error) {
        console.error('[ThemeManager] Observer error:', error);
      }
    });
  }

  // Auto-init if DOM ready
  if (document.readyState !== 'loading') {
    init();
  } else {
    document.addEventListener('DOMContentLoaded', init);
  }

  // Public API
  return {
    init,
    applyTheme,
    toggle,
    getTheme,
    isDark,
    onThemeChange,
    THEMES,
  };
})();
