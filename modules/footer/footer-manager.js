/**
 * PORTFOLIO BASE — FOOTER MANAGER MODULE
 * Injects and manages the site footer.
 */

const FooterManager = (function () {
  'use strict';

  // DOM reference
  let footerEl = null;

  /**
   * Build footer HTML
   */
  function buildFooterHTML() {
    const config = AppConfig.getFooter();
    const author = AppConfig.getAuthor();
    const year = config.currentYear;

    return `
      <div class="container">
        <div class="footer-grid">
          <!-- Brand Column -->
          <div>
            <div style="display: flex; align-items: center; gap: 12px; margin-bottom: 12px;">
              <img class="avatar avatar-square" src="assets/placeholder.svg" alt="" width="40" height="40" loading="lazy">
              <div class="footer-brand" style="margin-bottom: 0;">${AppConfig.getNav().brand.label}</div>
            </div>
            <p class="footer-desc">
              Building machines, breaking things, figuring out how they work. A
              collection of robotics projects, prototypes, research and field notes
              documenting the journey from an idea to a working machine.
            </p>
          </div>

          <!-- Connect Column -->
          <div>
            <div class="footer-col-title">Connect</div>
            <ul class="footer-links">
              ${config.links.connect.map(link => `
                <li><a href="${link.href}" ${link.external ? 'target="_blank" rel="noopener"' : ''}>${link.label}</a></li>
              `).join('')}
            </ul>
          </div>

        </div>

        <!-- Bottom Bar. The theme control lives in the pinned floating button
             (modules/theme/theme-manager.js), not down here. -->
        <div class="footer-bottom">
          &copy; ${year} ${author.name}.
        </div>
      </div>
    `;
  }

  /**
   * Render footer
   */
  function render() {
    footerEl = document.getElementById('site-footer');
    if (!footerEl) return;

    footerEl.className = 'site-footer';
    footerEl.innerHTML = buildFooterHTML();
  }

  /**
   * Initialize
   */
  function init() {
    render();
  }

  // Auto-init
  if (document.readyState !== 'loading') {
    init();
  } else {
    document.addEventListener('DOMContentLoaded', init);
  }

  // Re-render when content updates
  document.addEventListener('portfolio:updated', () => {
    if (footerEl) render();
  });

  // Public API
  return {
    init,
    render,
  };
})();
