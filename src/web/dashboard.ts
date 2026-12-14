export function renderDashboardHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Signal Radar — Opportunity Research Desk</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600&family=Source+Sans+3:ital,wght@0,400;0,500;0,600;0,700;1,400&display=swap" rel="stylesheet" />
  <style>
    :root {
      --shell-bg: #143328;
      --shell-hover: #1d4638;
      --shell-active: #235443;
      --shell-rule: #254f3f;
      --shell-ink: #f7f5f0;
      --shell-muted: #b2cbbd;
      --shell-cta-bg: #efe8d8;
      --shell-cta-hover: #ffffff;
      --shell-cta-ink: #122d23;

      --ground: #f5f2eb;
      --rail: #efece3;
      --rail-hover: #e7e3d8;
      --sheet: #ffffff;
      --sheet-subtle: #faf8f4;
      --rule: #dcd6c8;
      --rule-strong: #c2b9a8;

      --ink: #171a18;
      --ink-2: #3d4540;
      --ink-muted: #565f58;

      --forest: #165b42;
      --forest-hover: #114733;
      --forest-deep: #0e3828;
      --forest-soft: #e4f1ec;
      --forest-line: #b2d5c7;

      --rust: #9e3223;
      --rust-soft: #fbece9;
      --rust-line: #e4b8b0;

      --ochre: #8c5008;
      --ochre-soft: #fbf2e3;
      --ochre-line: #e4ca9a;

      --cobalt: #1c5387;
      --cobalt-soft: #eaf2fa;
      --cobalt-line: #b7cfe7;

      --plum: #643a7a;
      --plum-soft: #f3ecf7;
      --plum-line: #d4bde0;

      --font-sans: "Source Sans 3", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      --font-mono: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;

      --radius-sm: 6px;
      --radius-md: 10px;
      --radius-lg: 12px;
      --shadow-float: 0 14px 36px rgba(18, 34, 27, 0.18), 0 3px 8px rgba(18, 34, 27, 0.08);
      --ease-out: cubic-bezier(0.22, 1, 0.36, 1);
    }

    *, *::before, *::after { box-sizing: border-box; }

    html {
      font-size: 16px;
      background: var(--ground);
      color: var(--ink);
      -webkit-font-smoothing: antialiased;
    }

    body {
      margin: 0;
      min-height: 100vh;
      font-family: var(--font-sans);
      background: var(--ground);
      color: var(--ink);
      line-height: 1.5;
      caret-color: var(--forest);
    }

    ::selection {
      background: var(--forest-soft);
      color: var(--forest-deep);
    }

    * {
      scrollbar-width: thin;
      scrollbar-color: var(--rule-strong) transparent;
    }
    *::-webkit-scrollbar { width: 8px; height: 8px; }
    *::-webkit-scrollbar-track { background: transparent; }
    *::-webkit-scrollbar-thumb {
      background: var(--rule-strong);
      border-radius: 999px;
      border: 2px solid transparent;
      background-clip: content-box;
    }

    a {
      color: var(--forest);
      text-decoration: underline;
      text-underline-offset: 3px;
      text-decoration-thickness: 1px;
      text-decoration-color: var(--forest-line);
      transition: color 0.15s ease, text-decoration-color 0.15s ease;
    }
    a:hover {
      color: var(--forest-deep);
      text-decoration-color: var(--forest);
    }

    button, input, select {
      font: inherit;
      color: inherit;
    }

    :focus-visible {
      outline: 2px solid var(--forest);
      outline-offset: 2px;
    }
    .topbar :focus-visible {
      outline-color: var(--shell-cta-bg);
    }

    .mono {
      font-family: var(--font-mono);
      font-variant-numeric: tabular-nums;
    }
    .num {
      font-variant-numeric: tabular-nums;
    }
    .sr-only {
      position: absolute;
      width: 1px;
      height: 1px;
      padding: 0;
      margin: -1px;
      overflow: hidden;
      clip: rect(0, 0, 0, 0);
      white-space: nowrap;
      border: 0;
    }

    /* ---------------- Top Shell Bar ---------------- */
    .topbar {
      position: sticky;
      top: 0;
      z-index: 40;
      background: var(--shell-bg);
      color: var(--shell-ink);
      border-bottom: 1px solid var(--shell-rule);
    }
    .topbar-inner {
      max-width: 1480px;
      margin: 0 auto;
      padding: 0 20px;
      min-height: 56px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 10px;
      flex: none;
      text-decoration: none;
      color: var(--shell-ink);
    }
    .brand-mark {
      width: 28px;
      height: 28px;
      border-radius: 7px;
      background: var(--shell-active);
      border: 1px solid rgba(239, 232, 216, 0.22);
      display: grid;
      place-items: center;
      color: var(--shell-cta-bg);
    }
    .brand-title {
      margin: 0;
      font-size: 16px;
      font-weight: 700;
      letter-spacing: -0.015em;
      line-height: 1.2;
      white-space: nowrap;
    }

    .main-nav {
      display: flex;
      align-items: stretch;
      gap: 2px;
      overflow-x: auto;
      scrollbar-width: none;
      align-self: stretch;
    }
    .main-nav::-webkit-scrollbar { display: none; }
    .nav-tab {
      position: relative;
      display: inline-flex;
      align-items: center;
      gap: 7px;
      padding: 0 12px;
      min-height: 56px;
      background: transparent;
      border: 0;
      color: var(--shell-muted);
      font-size: 14px;
      font-weight: 500;
      white-space: nowrap;
      cursor: pointer;
      transition: color 0.15s ease, background 0.15s ease;
    }
    .nav-tab:hover {
      color: var(--shell-ink);
      background: rgba(255, 255, 255, 0.05);
    }
    .nav-tab.active {
      color: var(--shell-ink);
      font-weight: 600;
      background: rgba(255, 255, 255, 0.08);
    }
    .nav-tab.active::after {
      content: "";
      position: absolute;
      left: 10px;
      right: 10px;
      bottom: 0;
      height: 2px;
      background: var(--shell-cta-bg);
    }
    .nav-count {
      font-family: var(--font-mono);
      font-size: 11px;
      font-weight: 500;
      padding: 1px 6px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.1);
      color: var(--shell-muted);
      font-variant-numeric: tabular-nums;
    }
    .nav-tab.active .nav-count {
      background: rgba(239, 232, 216, 0.2);
      color: var(--shell-ink);
    }

    .top-actions {
      display: flex;
      align-items: center;
      gap: 8px;
      flex: none;
    }
    .top-divider {
      width: 1px;
      height: 22px;
      background: var(--shell-rule);
      margin: 0 2px;
    }
    .btn-shell {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      height: 34px;
      padding: 0 11px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--shell-rule);
      background: transparent;
      color: var(--shell-ink);
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
      transition: background 0.15s ease, border-color 0.15s ease;
    }
    .btn-shell:hover:not(:disabled) {
      background: var(--shell-hover);
      border-color: rgba(239, 232, 216, 0.35);
    }
    .btn-shell-primary {
      background: var(--shell-cta-bg);
      border-color: var(--shell-cta-bg);
      color: var(--shell-cta-ink);
    }
    .btn-shell-primary:hover:not(:disabled) {
      background: var(--shell-cta-hover);
      border-color: var(--shell-cta-hover);
    }
    .btn-shell:disabled {
      opacity: 0.52;
      cursor: not-allowed;
    }

    /* ---------------- Pipeline Strip ---------------- */
    .pipeline-bar {
      background: var(--rail);
      border-bottom: 1px solid var(--rule);
    }
    .pipeline-bar-inner {
      max-width: 1480px;
      margin: 0 auto;
      padding: 8px 20px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
    }
    .flow-steps {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }
    .flow-node {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 4px 8px;
      border-radius: var(--radius-sm);
      border: 1px solid transparent;
      background: transparent;
      transition: background 0.15s ease, border-color 0.15s ease;
    }
    .flow-node:hover {
      background: var(--rail-hover);
      border-color: var(--rule);
    }
    .flow-link {
      display: inline-flex;
      align-items: baseline;
      gap: 6px;
      background: transparent;
      border: 0;
      padding: 0;
      cursor: pointer;
      text-align: left;
    }
    .flow-label {
      font-size: 13px;
      font-weight: 600;
      color: var(--ink-2);
    }
    .flow-val {
      font-family: var(--font-mono);
      font-size: 13px;
      font-weight: 600;
      color: var(--ink);
    }
    .flow-sub {
      font-size: 11.5px;
      color: var(--ochre);
      font-weight: 600;
    }
    .flow-arrow {
      color: var(--ink-muted);
      display: inline-flex;
      align-items: center;
      flex: none;
    }

    .pipeline-meta {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .engine-chip {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      height: 30px;
      padding: 0 9px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--rule);
      background: var(--sheet);
      font-size: 12.5px;
      font-weight: 600;
      color: var(--ink-2);
    }
    .engine-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: var(--forest);
      flex: none;
    }
    .engine-dot.offline { background: var(--ochre); }

    .pillar-toggle-wrap {
      display: inline-flex;
      align-items: center;
      gap: 5px;
    }
    .btn-subtle {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      height: 30px;
      padding: 0 10px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--rule);
      background: var(--sheet);
      color: var(--ink);
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
      transition: border-color 0.15s ease, background 0.15s ease;
    }
    .btn-subtle:hover {
      border-color: var(--forest);
      background: var(--sheet-subtle);
    }
    .btn-subtle[aria-expanded="true"] {
      border-color: var(--forest);
      background: var(--forest-soft);
      color: var(--forest-deep);
    }

    /* ---------------- Collapsible 12-Pillar Tray ---------------- */
    .pillar-tray {
      display: none;
      background: var(--sheet-subtle);
      border-bottom: 1px solid var(--rule);
    }
    .pillar-tray.open { display: block; }
    .pillar-tray-inner {
      max-width: 1480px;
      margin: 0 auto;
      padding: 14px 20px 16px;
    }
    .pillar-tray-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 10px;
      flex-wrap: wrap;
    }
    .pillar-tray-desc {
      font-size: 13px;
      color: var(--ink-muted);
      margin: 0;
    }
    .pillar-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
      gap: 8px;
    }
    .pillar-item {
      display: flex;
      flex-direction: column;
      gap: 6px;
      padding: 9px 11px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--rule);
      background: var(--sheet);
      transition: border-color 0.15s ease, background 0.15s ease;
    }
    .pillar-item:hover {
      border-color: var(--forest);
      background: var(--forest-soft);
    }
    .pillar-item.active {
      border-color: var(--forest);
      background: var(--forest-soft);
    }
    .pillar-item-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
    }
    .pillar-select-btn {
      flex: 1 1 auto;
      min-width: 0;
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 0;
      border: 0;
      background: transparent;
      text-align: left;
      font-size: 13px;
      font-weight: 600;
      color: var(--ink);
      cursor: pointer;
    }
    .pillar-select-btn:hover { color: var(--forest-deep); }
    .pillar-item-right {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      flex: none;
    }
    .pillar-idx {
      font-family: var(--font-mono);
      font-size: 11px;
      color: var(--ink-muted);
    }
    .pillar-count {
      font-family: var(--font-mono);
      font-size: 12px;
      font-weight: 600;
      color: var(--forest);
      flex: none;
    }
    .pillar-bar {
      height: 4px;
      width: 100%;
      border-radius: 999px;
      background: var(--rail);
      overflow: hidden;
    }
    .pillar-bar-fill {
      height: 100%;
      background: var(--forest);
      border-radius: 999px;
    }

    /* ---------------- Universal ? Help Button ---------------- */
    .help-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 18px;
      height: 18px;
      padding: 0;
      border-radius: 50%;
      border: 1px solid var(--rule-strong);
      background: var(--sheet);
      color: var(--ink-muted);
      font-family: var(--font-sans);
      font-size: 11px;
      font-weight: 700;
      line-height: 1;
      cursor: pointer;
      vertical-align: middle;
      flex: none;
      transition: border-color 0.15s ease, background 0.15s ease, color 0.15s ease;
    }
    .help-btn:hover,
    .help-btn[aria-expanded="true"] {
      border-color: var(--forest);
      background: var(--forest);
      color: #ffffff;
    }
    .help-btn--dark {
      border-color: rgba(239, 232, 216, 0.4);
      background: transparent;
      color: var(--shell-muted);
    }
    .help-btn--dark:hover,
    .help-btn--dark[aria-expanded="true"] {
      border-color: var(--shell-cta-bg);
      background: var(--shell-cta-bg);
      color: var(--shell-cta-ink);
    }

    /* ---------------- Floating ? Popover ---------------- */
    .help-popover {
      position: fixed;
      z-index: 90;
      width: min(350px, calc(100vw - 24px));
      padding: 14px 16px;
      border-radius: var(--radius-md);
      background: var(--sheet);
      color: var(--ink);
      box-shadow: var(--shadow-float);
      opacity: 0;
      visibility: hidden;
      transform: translateY(4px);
      pointer-events: none;
      transition: opacity 0.16s var(--ease-out), transform 0.16s var(--ease-out), visibility 0.16s ease;
    }
    .help-popover.open {
      opacity: 1;
      visibility: visible;
      transform: translateY(0);
      pointer-events: auto;
    }
    .help-pop-head {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 10px;
      margin-bottom: 6px;
    }
    .help-pop-title {
      margin: 0;
      font-size: 14.5px;
      font-weight: 700;
      color: var(--ink);
      line-height: 1.3;
    }
    .help-pop-tag {
      display: inline-block;
      margin-top: 2px;
      font-family: var(--font-sans);
      font-size: 12px;
      color: var(--forest);
      font-weight: 600;
    }
    .help-pop-close {
      width: 24px;
      height: 24px;
      border: 0;
      border-radius: 5px;
      background: transparent;
      color: var(--ink-muted);
      cursor: pointer;
      display: grid;
      place-items: center;
      flex: none;
    }
    .help-pop-close:hover {
      background: var(--rail);
      color: var(--ink);
    }
    .help-pop-body {
      font-size: 13.5px;
      line-height: 1.5;
      color: var(--ink-2);
      margin: 0;
    }
    .help-pop-body p { margin: 0 0 8px; }
    .help-pop-body p:last-child { margin-bottom: 0; }
    .help-pop-note {
      margin-top: 10px;
      padding: 8px 10px;
      border-radius: var(--radius-sm);
      background: var(--sheet-subtle);
      border: 1px solid var(--rule);
      font-size: 12.5px;
      color: var(--ink-2);
    }
    .help-pop-foot {
      margin-top: 10px;
      padding-top: 8px;
      border-top: 1px solid var(--rule);
      display: flex;
      justify-content: flex-end;
    }
    .help-pop-foot button {
      border: 0;
      background: transparent;
      color: var(--forest);
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
      padding: 2px 4px;
    }
    .help-pop-foot button:hover { text-decoration: underline; }

    /* ---------------- Run Actions Dropdown (Fixed Portal) ---------------- */
    .run-menu {
      position: fixed;
      z-index: 80;
      width: 310px;
      padding: 6px;
      border-radius: var(--radius-md);
      background: var(--sheet);
      color: var(--ink);
      box-shadow: var(--shadow-float);
      display: none;
    }
    .run-menu.open { display: block; }
    .run-menu-item {
      width: 100%;
      display: flex;
      flex-direction: column;
      gap: 2px;
      padding: 9px 10px;
      border: 0;
      border-radius: var(--radius-sm);
      background: transparent;
      text-align: left;
      cursor: pointer;
      transition: background 0.12s ease;
    }
    .run-menu-item:hover:not(:disabled) {
      background: var(--rail);
    }
    .run-menu-item:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }
    .run-menu-item strong {
      font-size: 13.5px;
      font-weight: 600;
      color: var(--ink);
      display: flex;
      align-items: center;
      gap: 7px;
    }
    .run-menu-item span {
      font-size: 12px;
      color: var(--ink-muted);
      line-height: 1.35;
    }
    .run-menu-sep {
      height: 1px;
      background: var(--rule);
      margin: 4px 6px;
    }

    /* ---------------- Slide-over Field Guide Drawer ---------------- */
    .drawer-backdrop {
      position: fixed;
      inset: 0;
      z-index: 84;
      background: rgba(20, 35, 28, 0.35);
      opacity: 0;
      visibility: hidden;
      pointer-events: none;
      transition: opacity 0.2s ease, visibility 0.2s ease;
    }
    .drawer-backdrop.open {
      opacity: 1;
      visibility: visible;
      pointer-events: auto;
    }
    .guide-drawer {
      position: fixed;
      top: 0;
      right: 0;
      bottom: 0;
      z-index: 85;
      width: min(500px, 100vw);
      background: var(--sheet);
      color: var(--ink);
      box-shadow: var(--shadow-float);
      display: flex;
      flex-direction: column;
      visibility: hidden;
      transform: translateX(100%);
      transition: transform 0.24s var(--ease-out), visibility 0.24s ease;
    }
    .guide-drawer.open {
      visibility: visible;
      transform: translateX(0);
    }
    .guide-head {
      padding: 16px 20px;
      border-bottom: 1px solid var(--rule);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      background: var(--sheet-subtle);
    }
    .guide-head h2 {
      margin: 0;
      font-size: 17px;
      font-weight: 700;
    }
    .guide-body {
      padding: 18px 20px 28px;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 20px;
    }
    .guide-section h3 {
      margin: 0 0 8px;
      font-size: 15px;
      font-weight: 700;
      color: var(--ink);
    }
    .guide-section p {
      margin: 0 0 8px;
      font-size: 13.5px;
      color: var(--ink-2);
    }
    .guide-list {
      margin: 0;
      padding: 0;
      list-style: none;
      display: grid;
      gap: 8px;
    }
    .guide-list li {
      padding: 9px 11px;
      border-radius: var(--radius-sm);
      background: var(--sheet-subtle);
      border: 1px solid var(--rule);
      font-size: 13px;
      color: var(--ink-2);
    }
    .guide-list li strong {
      color: var(--ink);
    }

    /* ---------------- Main Shell Container ---------------- */
    .workspace {
      max-width: 1480px;
      margin: 0 auto;
      padding: 18px 20px 48px;
    }

    /* ---------------- Job Status Banner ---------------- */
    .job-banner {
      display: none;
      align-items: center;
      gap: 12px;
      flex-wrap: wrap;
      padding: 10px 14px;
      margin-bottom: 16px;
      border-radius: var(--radius-md);
      border: 1px solid var(--cobalt-line);
      background: var(--cobalt-soft);
      color: var(--ink);
      font-size: 13.5px;
    }
    .job-banner.show { display: flex; }
    .job-banner.done {
      border-color: var(--forest-line);
      background: var(--forest-soft);
    }
    .job-banner.failed {
      border-color: var(--rust-line);
      background: var(--rust-soft);
    }
    .job-icon {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      color: var(--cobalt);
      flex: none;
    }
    .job-banner.done .job-icon { color: var(--forest); }
    .job-banner.failed .job-icon { color: var(--rust); }
    .job-icon .spin { animation: spin 0.9s linear infinite; }
    .job-banner.done .job-icon .spin,
    .job-banner.failed .job-icon .spin { animation: none; }
    @keyframes spin { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) {
      .job-icon .spin { animation: none; }
      .guide-drawer, .help-popover { transition: none; }
    }
    .job-text { flex: 1 1 240px; min-width: 0; overflow-wrap: anywhere; }
    .job-steps { display: flex; gap: 6px; flex-wrap: wrap; }
    .job-step {
      font-family: var(--font-mono);
      font-size: 11px;
      font-weight: 500;
      padding: 2px 8px;
      border-radius: 999px;
      border: 1px solid var(--rule-strong);
      background: var(--sheet);
      color: var(--ink-muted);
    }
    .job-step.active {
      border-color: var(--cobalt);
      color: var(--cobalt);
      font-weight: 600;
    }
    .job-step.complete {
      border-color: var(--forest-line);
      background: var(--forest-soft);
      color: var(--forest-deep);
    }
    .job-elapsed {
      font-family: var(--font-mono);
      font-size: 12px;
      color: var(--ink-muted);
    }

    /* ---------------- Shared Buttons & Badges ---------------- */
    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      height: 34px;
      padding: 0 12px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--rule-strong);
      background: var(--sheet);
      color: var(--ink);
      font-size: 13.5px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
      transition: background 0.14s ease, border-color 0.14s ease, color 0.14s ease;
    }
    .btn:hover:not(:disabled) {
      border-color: var(--forest);
      background: var(--sheet-subtle);
    }
    .btn:disabled {
      opacity: 0.48;
      cursor: not-allowed;
    }
    .btn-primary {
      background: var(--forest);
      border-color: var(--forest);
      color: #ffffff;
    }
    .btn-primary:hover:not(:disabled) {
      background: var(--forest-hover);
      border-color: var(--forest-hover);
    }
    .btn-danger-outline {
      border-color: var(--rule-strong);
      color: var(--ink-2);
      background: transparent;
    }
    .btn-danger-outline:hover:not(:disabled) {
      border-color: var(--rust);
      background: var(--rust-soft);
      color: var(--rust);
    }
    .btn-sm {
      height: 29px;
      padding: 0 10px;
      font-size: 12.5px;
    }

    .tag {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      font-size: 12px;
      font-weight: 600;
      line-height: 1.25;
      padding: 3px 8px;
      border-radius: 999px;
      border: 1px solid var(--rule);
      background: var(--sheet-subtle);
      color: var(--ink-2);
      white-space: nowrap;
    }
    .tag.forest { color: var(--forest-deep); background: var(--forest-soft); border-color: var(--forest-line); }
    .tag.rust { color: var(--rust); background: var(--rust-soft); border-color: var(--rust-line); }
    .tag.ochre { color: var(--ochre); background: var(--ochre-soft); border-color: var(--ochre-line); }
    .tag.cobalt { color: var(--cobalt); background: var(--cobalt-soft); border-color: var(--cobalt-line); }
    .tag.plum { color: var(--plum); background: var(--plum-soft); border-color: var(--plum-line); }
    .tag-btn {
      cursor: pointer;
      transition: filter 0.14s ease, border-color 0.14s ease;
    }
    .tag-btn:hover { border-color: var(--forest); }

    .dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      flex: none;
      display: inline-block;
    }
    .dot.forest { background: var(--forest); }
    .dot.rust { background: var(--rust); }
    .dot.ochre { background: var(--ochre); }
    .dot.cobalt { background: var(--cobalt); }
    .dot.plum { background: var(--plum); }
    .dot.muted { background: var(--rule-strong); }

    input[type="text"], input[type="search"], select {
      height: 34px;
      padding: 0 10px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--rule-strong);
      background: var(--sheet);
      color: var(--ink);
      font-size: 13.5px;
      transition: border-color 0.14s ease;
    }
    input::placeholder { color: var(--ink-muted); }
    input:hover, select:hover { border-color: var(--ink-muted); }
    input:focus, select:focus { border-color: var(--forest); outline: none; box-shadow: 0 0 0 2px var(--forest-soft); }

    /* ---------------- Master-Detail Workbench (Opportunities & Clusters) ---------------- */
    .split-desk {
      display: grid;
      grid-template-columns: minmax(310px, 370px) minmax(0, 1fr);
      gap: 18px;
      align-items: start;
    }
    .index-rail {
      background: var(--rail);
      border: 1px solid var(--rule);
      border-radius: var(--radius-lg);
      overflow: hidden;
      position: sticky;
      top: 72px;
      scroll-margin-top: 72px;
      max-height: calc(100vh - 92px);
      display: flex;
      flex-direction: column;
    }
    .rail-head {
      padding: 12px 14px;
      border-bottom: 1px solid var(--rule);
      display: flex;
      flex-direction: column;
      gap: 8px;
      background: var(--rail);
    }
    .rail-title-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .rail-title {
      margin: 0;
      font-size: 14px;
      font-weight: 700;
      color: var(--ink);
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .rail-count {
      font-family: var(--font-mono);
      font-size: 11.5px;
      color: var(--ink-muted);
    }
    .rail-search {
      width: 100%;
      height: 32px;
      font-size: 13px;
    }
    .rail-pills {
      display: flex;
      gap: 5px;
      flex-wrap: wrap;
    }
    .filter-pill {
      height: 26px;
      padding: 0 9px;
      border-radius: 999px;
      border: 1px solid var(--rule-strong);
      background: var(--sheet);
      color: var(--ink-2);
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      transition: background 0.14s ease, border-color 0.14s ease, color 0.14s ease;
    }
    .filter-pill:hover { border-color: var(--forest); }
    .filter-pill.active {
      background: var(--forest);
      border-color: var(--forest);
      color: #ffffff;
    }

    .rail-list {
      overflow-y: auto;
      padding: 6px;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .rail-row {
      width: 100%;
      padding: 11px 12px;
      border-radius: var(--radius-md);
      border: 1px solid transparent;
      background: transparent;
      text-align: left;
      cursor: pointer;
      display: flex;
      flex-direction: column;
      gap: 6px;
      transition: background 0.14s ease, border-color 0.14s ease;
    }
    .rail-row:hover {
      background: var(--rail-hover);
      border-color: var(--rule);
    }
    .rail-row.selected {
      background: var(--sheet);
      border-color: var(--forest);
    }
    .rail-row-top {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 10px;
    }
    .rail-row-title {
      font-size: 14px;
      font-weight: 600;
      color: var(--ink);
      line-height: 1.3;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }
    .rail-rank {
      font-family: var(--font-mono);
      font-size: 11.5px;
      color: var(--ink-muted);
      margin-right: 4px;
    }
    .rail-score-box {
      flex: none;
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 3px;
      min-width: 48px;
    }
    .rail-score-num {
      font-family: var(--font-mono);
      font-size: 13px;
      font-weight: 700;
      line-height: 1;
    }
    .rail-score-num.forest { color: var(--forest); }
    .rail-score-num.ochre { color: var(--ochre); }
    .rail-score-num.cobalt { color: var(--cobalt); }
    .score-meter {
      width: 46px;
      height: 4px;
      border-radius: 999px;
      background: var(--rule-strong);
      overflow: hidden;
    }
    .score-meter-fill {
      height: 100%;
      border-radius: 999px;
    }
    .score-meter-fill.forest { background: var(--forest); }
    .score-meter-fill.ochre { background: var(--ochre); }
    .score-meter-fill.cobalt { background: var(--cobalt); }
    .rail-row-meta {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 12px;
      color: var(--ink-muted);
    }
    .rail-type {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      min-width: 0;
    }
    .rail-dots {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      flex: none;
    }

    /* ---------------- Tear-Sheet Detail Pane ---------------- */
    .tear-sheet {
      background: var(--sheet);
      border: 1px solid var(--rule);
      border-radius: var(--radius-lg);
      padding: 24px 28px 28px;
      scroll-margin-top: 72px;
    }
    .sheet-head {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 16px;
      flex-wrap: wrap;
      padding-bottom: 16px;
      border-bottom: 1px solid var(--rule);
    }
    .sheet-head-main {
      flex: 1 1 380px;
      min-width: 0;
    }
    .sheet-title {
      margin: 0;
      font-size: 22px;
      font-weight: 700;
      letter-spacing: -0.02em;
      line-height: 1.25;
      color: var(--ink);
      text-wrap: balance;
    }
    .sheet-meta-strip {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
      margin-top: 10px;
    }
    .meta-unit {
      display: inline-flex;
      align-items: center;
      gap: 5px;
    }
    .sheet-actions {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      flex: none;
    }

    .sheet-verdict {
      margin: 16px 0 0;
      font-size: 15.5px;
      line-height: 1.55;
      color: var(--ink);
      max-width: 72ch;
    }

    .vector-coverage {
      margin-top: 16px;
      padding: 11px 14px;
      border-radius: var(--radius-md);
      background: var(--sheet-subtle);
      border: 1px solid var(--rule);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
    }
    .vector-coverage-label {
      font-size: 12.5px;
      font-weight: 700;
      color: var(--ink-2);
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .vector-pills {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .vector-pill-dim {
      background: transparent;
      border-style: dashed;
      border-color: var(--rule-strong);
      color: var(--ink-muted);
    }

    /* 6-Axis Scorecard & YC Tarpit Strip */
    .scorecard-band {
      margin-top: 12px;
      padding: 13px 16px;
      border-radius: var(--radius-md);
      background: var(--sheet-subtle);
      border: 1px solid var(--rule);
    }
    .scorecard-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin-bottom: 10px;
      flex-wrap: wrap;
    }
    .scorecard-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 10px 20px;
    }
    .axis-row {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .axis-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      font-size: 12.5px;
      color: var(--ink-2);
    }
    .axis-label {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      font-weight: 600;
    }
    .axis-val {
      font-family: var(--font-mono);
      font-size: 12px;
      font-weight: 600;
    }
    .axis-val.forest { color: var(--forest); }
    .axis-val.ochre { color: var(--ochre); }
    .axis-val.rust { color: var(--rust); }
    .axis-track {
      height: 4px;
      border-radius: 999px;
      background: var(--rule-strong);
      overflow: hidden;
    }
    .axis-fill {
      height: 100%;
      border-radius: 999px;
    }
    .axis-fill.forest { background: var(--forest); }
    .axis-fill.ochre { background: var(--ochre); }
    .axis-fill.rust { background: var(--rust); }
    .tarpit-line {
      margin-top: 11px;
      padding-top: 10px;
      border-top: 1px dashed var(--rule);
      font-size: 13px;
      line-height: 1.48;
      color: var(--ink-2);
      display: flex;
      align-items: baseline;
      gap: 6px;
      flex-wrap: wrap;
    }
    .tarpit-line strong { color: var(--ink); font-weight: 600; }

    .quarantine-strip {
      margin-top: 14px;
      padding: 10px 14px;
      border-radius: var(--radius-md);
      border: 1px solid var(--rust-line);
      background: var(--rust-soft);
      color: var(--rust);
      font-size: 13px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
    }

    /* Collapsible On-Demand Disclosures (Validation Plan & Alternative Wedges) */
    .disclosure-stack {
      margin-top: 18px;
      border-top: 1px solid var(--rule);
    }
    details.disclosure-item {
      border-bottom: 1px solid var(--rule);
    }
    details.disclosure-item summary {
      list-style: none;
      cursor: pointer;
      padding: 12px 2px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      font-size: 14px;
      font-weight: 700;
      color: var(--ink);
    }
    details.disclosure-item summary::-webkit-details-marker { display: none; }
    details.disclosure-item summary:hover { color: var(--forest); }
    .disclosure-caret {
      color: var(--ink-muted);
      transition: transform 0.16s ease;
      display: inline-flex;
    }
    details.disclosure-item[open] .disclosure-caret { transform: rotate(90deg); }
    .disclosure-body {
      padding: 2px 0 14px;
      display: grid;
      gap: 10px;
    }
    .val-step {
      font-size: 13.5px;
      line-height: 1.5;
      color: var(--ink-2);
      padding-left: 12px;
      border-left: 2px solid var(--forest-line);
      max-width: 72ch;
    }
    .val-step strong { color: var(--ink); }
    .val-meta {
      margin-top: 3px;
      font-size: 12px;
      color: var(--ink-muted);
    }
    .wedge-alt-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 14px;
    }
    .wedge-alt-cell {
      padding: 10px 12px;
      border-radius: var(--radius-sm);
      background: var(--sheet-subtle);
      border: 1px solid var(--rule);
      font-size: 13px;
      line-height: 1.48;
      color: var(--ink-2);
    }
    .wedge-alt-cell strong { color: var(--ink); display: block; margin-bottom: 4px; }

    .rail-foot {
      padding: 8px 12px;
      border-top: 1px solid var(--rule);
      background: var(--rail);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
      font-size: 12px;
    }
    .rail-foot-btn {
      border: 0;
      background: transparent;
      color: var(--ink-muted);
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      padding: 2px 4px;
      border-radius: 4px;
    }
    .rail-foot-btn:hover { color: var(--forest); background: var(--rail-hover); }
    .rail-foot-btn.active { color: var(--forest-deep); background: var(--forest-soft); }

    .lens-grid {
      margin-top: 12px;
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 12px;
    }
    .lens-span-full { grid-column: 1 / -1; }
    .lens-actions {
      margin-top: 12px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
    }

    /* Editorial 2-column ledger sections (NO nested cards) */
    .ledger-grid {
      margin-top: 20px;
      border-top: 1px solid var(--rule);
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .ledger-cell {
      padding: 18px 0;
      border-bottom: 1px solid var(--rule);
    }
    .ledger-cell:nth-child(odd) {
      padding-right: 22px;
      border-right: 1px solid var(--rule);
    }
    .ledger-cell:nth-child(even) {
      padding-left: 22px;
    }
    .ledger-cell-head {
      display: flex;
      align-items: center;
      gap: 6px;
      margin-bottom: 8px;
    }
    .ledger-cell h3 {
      margin: 0;
      font-size: 14px;
      font-weight: 700;
      color: var(--ink);
      letter-spacing: -0.01em;
    }
    .ledger-body {
      margin: 0;
      font-size: 14px;
      line-height: 1.58;
      color: var(--ink-2);
      max-width: 68ch;
      overflow-wrap: anywhere;
    }
    .ledger-sub {
      margin-top: 10px;
      padding-top: 9px;
      border-top: 1px dashed var(--rule);
      font-size: 13.5px;
      color: var(--ink-2);
      max-width: 68ch;
    }
    .ledger-sub strong {
      color: var(--ink);
      font-weight: 600;
    }
    .risk-list {
      margin: 10px 0 0;
      padding: 0;
      list-style: none;
      display: grid;
      gap: 7px;
      max-width: 68ch;
    }
    .risk-list li {
      position: relative;
      padding-left: 15px;
      font-size: 13.5px;
      line-height: 1.5;
      color: var(--ink-2);
    }
    .risk-list li::before {
      content: "";
      position: absolute;
      left: 0;
      top: 8px;
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: var(--rust);
    }
    .inline-cite {
      display: inline-flex;
      align-items: center;
      gap: 2px;
      font-family: var(--font-mono);
      font-size: 11.5px;
      padding: 0 5px;
      margin: 0 2px;
      border-radius: 4px;
      background: var(--forest-soft);
      color: var(--forest-deep);
      text-decoration: none;
      vertical-align: baseline;
    }
    .inline-cite:hover {
      background: var(--forest);
      color: #ffffff;
    }

    /* Evidence Receipts section */
    .receipts-block {
      margin-top: 22px;
    }
    .section-head-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 10px;
      flex-wrap: wrap;
    }
    .section-title {
      margin: 0;
      font-size: 15px;
      font-weight: 700;
      color: var(--ink);
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .receipt-list {
      list-style: none;
      margin: 0;
      padding: 0;
      border-top: 1px solid var(--rule);
    }
    .receipt-row {
      display: grid;
      grid-template-columns: auto auto minmax(0, 1fr) auto;
      align-items: center;
      gap: 10px;
      padding: 9px 4px;
      border-bottom: 1px solid var(--rule);
      font-size: 13.5px;
    }
    .receipt-link {
      color: var(--ink);
      text-decoration: none;
      font-weight: 500;
      overflow-wrap: anywhere;
    }
    .receipt-link:hover {
      color: var(--forest);
      text-decoration: underline;
    }
    .receipt-host {
      font-family: var(--font-mono);
      font-size: 11.5px;
      color: var(--ink-muted);
      white-space: nowrap;
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }

    .prompt-panel {
      margin-top: 18px;
      border-radius: var(--radius-md);
      border: 1px solid var(--rule-strong);
      background: #17201c;
      color: #e4ece7;
      overflow: hidden;
    }
    .prompt-panel-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 9px 14px;
      background: #101714;
      border-bottom: 1px solid #26352f;
      font-size: 12.5px;
      color: #b2cbbd;
    }
    pre.prompt-code {
      margin: 0;
      padding: 14px;
      font-family: var(--font-mono);
      font-size: 12px;
      line-height: 1.55;
      white-space: pre-wrap;
      max-height: 320px;
      overflow: auto;
      color: #e4ece7;
    }

    /* ---------------- Full-Width Ledger Views (Signals, Sources, Watchlists) ---------------- */
    .view-panel {
      background: var(--sheet);
      border: 1px solid var(--rule);
      border-radius: var(--radius-lg);
      overflow: hidden;
    }
    .view-toolbar {
      padding: 14px 18px;
      background: var(--sheet-subtle);
      border-bottom: 1px solid var(--rule);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
    }
    .view-toolbar-left {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .view-toolbar-title {
      margin: 0;
      font-size: 16px;
      font-weight: 700;
      display: inline-flex;
      align-items: center;
      gap: 7px;
    }
    .view-toolbar-desc {
      margin: 2px 0 0;
      font-size: 13px;
      color: var(--ink-muted);
    }
    .filter-bar {
      padding: 12px 18px;
      border-bottom: 1px solid var(--rule);
      background: var(--rail);
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .active-chips {
      padding: 8px 18px;
      border-bottom: 1px solid var(--rule);
      background: var(--forest-soft);
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      font-size: 12.5px;
      color: var(--forest-deep);
    }

    .table-wrap {
      overflow-x: auto;
    }
    table.ledger-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 13.5px;
    }
    .ledger-table th {
      text-align: left;
      padding: 10px 14px;
      border-bottom: 1px solid var(--rule-strong);
      background: var(--sheet-subtle);
      color: var(--ink-muted);
      font-size: 12px;
      font-weight: 700;
      white-space: nowrap;
    }
    .th-inner {
      display: inline-flex;
      align-items: center;
      gap: 5px;
    }
    .ledger-table td {
      padding: 12px 14px;
      border-bottom: 1px solid var(--rule);
      vertical-align: top;
      color: var(--ink);
    }
    .ledger-table tbody tr:last-child td { border-bottom: 0; }
    .ledger-table tbody tr.clickable:hover { background: var(--sheet-subtle); }

    .signal-quote {
      margin-top: 4px;
      font-size: 12.5px;
      color: var(--ink-muted);
      line-height: 1.45;
      max-width: 72ch;
    }
    .signal-extra {
      margin-top: 8px;
      padding-top: 8px;
      border-top: 1px dashed var(--rule);
      display: flex;
      flex-wrap: wrap;
      gap: 10px 18px;
      font-size: 12px;
      color: var(--ink-muted);
    }
    .signal-extra strong { color: var(--ink-2); }

    .urgency-bar {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      white-space: nowrap;
    }
    .urgency-pips {
      display: inline-flex;
      gap: 2px;
    }
    .u-pip {
      width: 6px;
      height: 11px;
      border-radius: 2px;
      background: var(--rule);
    }
    .u-pip.on.high { background: var(--rust); }
    .u-pip.on.mid { background: var(--ochre); }
    .u-pip.on.low { background: var(--forest); }

    /* Watchlist form */
    .watch-form-card {
      background: var(--sheet);
      border: 1px solid var(--rule);
      border-radius: var(--radius-lg);
      padding: 18px 20px;
      margin-bottom: 16px;
    }
    .watch-form-grid {
      margin-top: 12px;
      display: grid;
      grid-template-columns: minmax(210px, 260px) minmax(180px, 1fr) minmax(240px, 1.3fr) auto;
      gap: 10px;
      align-items: end;
    }
    .form-field {
      display: flex;
      flex-direction: column;
      gap: 5px;
    }
    .form-field label {
      font-size: 12.5px;
      font-weight: 600;
      color: var(--ink-2);
      display: inline-flex;
      align-items: center;
      gap: 5px;
    }
    .form-hint {
      margin-top: 8px;
      font-size: 12.5px;
      color: var(--ink-muted);
    }

    /* ---------------- Empty, Error & Skeleton States ---------------- */
    .empty-state {
      text-align: center;
      padding: 48px 24px;
      background: var(--sheet);
      border: 1px dashed var(--rule-strong);
      border-radius: var(--radius-lg);
      color: var(--ink-muted);
    }
    .empty-state h3 {
      margin: 0 0 6px;
      font-size: 17px;
      color: var(--ink);
    }
    .empty-state p {
      margin: 0 auto 16px;
      max-width: 52ch;
      font-size: 14px;
    }
    .error-banner {
      padding: 14px 16px;
      border-radius: var(--radius-md);
      border: 1px solid var(--rust-line);
      background: var(--rust-soft);
      color: var(--rust);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 16px;
      font-size: 13.5px;
    }
    .skel {
      border-radius: 6px;
      background: linear-gradient(90deg, var(--rail) 25%, var(--sheet-subtle) 50%, var(--rail) 75%);
      background-size: 200% 100%;
      animation: shimmer 1.4s ease infinite;
    }
    @keyframes shimmer {
      0% { background-position: 200% 0; }
      100% { background-position: -200% 0; }
    }
    @media (prefers-reduced-motion: reduce) { .skel { animation: none; } }

    /* ---------------- Toast ---------------- */
    .toast {
      position: fixed;
      bottom: 20px;
      right: 20px;
      z-index: 95;
      max-width: min(380px, calc(100vw - 32px));
      padding: 11px 15px;
      border-radius: var(--radius-md);
      background: var(--shell-bg);
      color: var(--shell-ink);
      font-size: 13.5px;
      font-weight: 500;
      box-shadow: var(--shadow-float);
      display: none;
    }

    /* ---------------- Mobile & Tablet Responsive ---------------- */
    .mobile-back {
      display: none;
      margin-bottom: 12px;
    }
    @media (max-width: 1280px) {
      .topbar-inner { flex-wrap: wrap; padding: 8px 16px; min-height: auto; gap: 8px; }
      .main-nav { order: 3; width: 100%; border-top: 1px solid var(--shell-rule); margin: 0 -16px; padding: 0 16px; }
      .nav-tab { min-height: 44px; padding: 0 11px; font-size: 13.5px; }
      .index-rail { top: 112px; scroll-margin-top: 116px; max-height: calc(100vh - 130px); }
      .tear-sheet { scroll-margin-top: 116px; }
    }
    @media (max-width: 1060px) {
      .split-desk { grid-template-columns: 1fr; }
      .index-rail { position: static; max-height: 360px; }
      .tear-sheet { padding: 18px 18px 22px; }
      .ledger-grid { grid-template-columns: 1fr; }
      .ledger-cell:nth-child(odd) { padding-right: 0; border-right: 0; }
      .ledger-cell:nth-child(even) { padding-left: 0; }
      .watch-form-grid { grid-template-columns: 1fr; }
      .scorecard-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .wedge-alt-grid { grid-template-columns: 1fr; }
      .lens-grid { grid-template-columns: 1fr; }
      .mobile-back { display: inline-flex; }
    }
    @media (max-width: 680px) {
      .topbar-inner { padding: 8px 12px; }
      .main-nav { margin: 0 -12px; padding: 0 12px; }
      .top-actions { gap: 6px; }
      .top-divider { display: none; }
      .btn-shell { padding: 0 9px; font-size: 12.5px; }
      .workspace { padding: 14px 12px 40px; }
      .pipeline-bar-inner { padding: 8px 12px; }
      .receipt-row { grid-template-columns: auto minmax(0, 1fr); gap: 6px 8px; }
      .receipt-host { grid-column: 1 / -1; }
      .btn-label-hide-sm { display: none; }
      .index-rail, .tear-sheet { scroll-margin-top: 124px; }
    }
  </style>
</head>
<body>
  <header class="topbar">
    <div class="topbar-inner">
      <a href="#opportunities" class="brand" onclick="event.preventDefault(); switchTab('opportunities')">
        <span class="brand-mark" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="9"></circle>
            <circle cx="12" cy="12" r="4"></circle>
            <line x1="12" y1="3" x2="12" y2="7"></line>
            <line x1="19" y1="12" x2="21" y2="12"></line>
          </svg>
        </span>
        <h1 class="brand-title">Signal Radar</h1>
      </a>

      <nav class="main-nav" aria-label="Dashboard sections">
        <button class="nav-tab active" data-tab="opportunities" aria-current="page" onclick="switchTab('opportunities')">
          <span>Opportunities</span>
          <span class="nav-count" id="navCountOpp">0</span>
        </button>
        <button class="nav-tab" data-tab="clusters" onclick="switchTab('clusters')">
          <span>Clusters</span>
          <span class="nav-count" id="navCountClu">0</span>
        </button>
        <button class="nav-tab" data-tab="signals" onclick="switchTab('signals')">
          <span>Signals</span>
          <span class="nav-count" id="navCountSig">0</span>
        </button>
        <button class="nav-tab" data-tab="sources" onclick="switchTab('sources')">
          <span>Sources</span>
          <span class="nav-count" id="navCountSrc">0</span>
        </button>
        <button class="nav-tab" data-tab="watchlists" onclick="switchTab('watchlists')">
          <span>Watchlists</span>
          <span class="nav-count" id="navCountWat">0</span>
        </button>
      </nav>

      <div class="top-actions">
        <button class="btn-shell" id="btnGuide" onclick="toggleGuide(true)" title="Open plain-English glossary of scores, vectors, and pillars">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="10"></circle>
            <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"></path>
            <line x1="12" y1="17" x2="12.01" y2="17"></line>
          </svg>
          <span>Field Guide</span>
        </button>
        <button class="btn-shell" onclick="downloadExport()" aria-label="Export ranked Opportunity Dossiers as Markdown" title="Download ranked Opportunity Dossiers as a Markdown file">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
            <polyline points="7 10 12 15 17 10"></polyline>
            <line x1="12" y1="15" x2="12" y2="3"></line>
          </svg>
          <span class="btn-label-hide-sm">Export .md</span>
        </button>
        <span class="top-divider" aria-hidden="true"></span>
        <button class="btn-shell" id="btnRunMenu" aria-label="Choose a pipeline stage to run" aria-haspopup="menu" aria-expanded="false" onclick="toggleRunMenu(this)" title="Choose a partial pipeline stage to run">
          <span class="btn-label-hide-sm">Stages</span>
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <polyline points="6 9 12 15 18 9"></polyline>
          </svg>
        </button>
        <button class="btn-shell btn-shell-primary" id="btnPipeline" onclick="triggerRun('pipeline')">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <polygon points="6 4 20 12 6 20 6 4"></polygon>
          </svg>
          <span>Run Pipeline</span>
        </button>
      </div>
    </div>
  </header>

  <section class="pipeline-bar" aria-label="Pipeline funnel and engine status">
    <div class="pipeline-bar-inner">
      <div class="flow-steps" id="flowSteps">
        <span class="flow-label">Loading pipeline overview…</span>
      </div>
      <div class="pipeline-meta">
        <div class="engine-chip" id="engineChip">
          <span class="engine-dot" id="engineDot"></span>
          <span id="engineLabel">Checking engine…</span>
          <button class="help-btn" type="button" data-help="engine-mode" aria-label="Explain AI and synthesis engine configuration">?</button>
        </div>
        <div class="pillar-toggle-wrap">
          <button class="btn-subtle" id="btnPillarTray" type="button" aria-expanded="false" onclick="togglePillarTray()">
            <span id="pillarToggleLabel">Pillars</span>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <polyline points="6 9 12 15 18 9"></polyline>
            </svg>
          </button>
          <button class="help-btn" type="button" data-help="pillars-overview" aria-label="Explain the 12 Context Pillars">?</button>
        </div>
      </div>
    </div>
  </section>

  <section class="pillar-tray" id="pillarTray" aria-label="12 Context Pillars breakdown">
    <div class="pillar-tray-inner">
      <div class="pillar-tray-head">
        <p class="pillar-tray-desc"><strong>12 Independent Data Pillars</strong> — Click any pillar to filter the Live Signals stream, or click <strong>?</strong> on a pillar to see what sources it monitors.</p>
        <button class="btn btn-sm" type="button" onclick="togglePillarTray(false)">Close</button>
      </div>
      <div class="pillar-grid" id="pillarGrid"></div>
    </div>
  </section>

  <div class="workspace">
    <div id="errorHost"></div>

    <div id="jobBanner" class="job-banner" role="status" aria-live="polite">
      <span class="job-icon" id="jobIcon" aria-hidden="true"></span>
      <div class="job-text" id="jobText"></div>
      <div class="job-steps" id="jobSteps"></div>
      <span class="job-elapsed" id="jobElapsed"></span>
      <button id="jobDismiss" class="help-pop-close" type="button" style="display:none" onclick="renderJobBanner(null)" aria-label="Dismiss job status">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <line x1="18" y1="6" x2="6" y2="18"></line>
          <line x1="6" y1="6" x2="18" y2="18"></line>
        </svg>
      </button>
    </div>

    <main id="content"></main>
  </div>

  <!-- Fixed-position portals so overlays never clip inside scroll containers -->
  <div id="runMenu" class="run-menu" role="menu" aria-label="Pipeline run options">
    <button class="run-menu-item" id="btnPipelineMenu" role="menuitem" onclick="closeRunMenu(); triggerRun('pipeline')">
      <strong>Run Full Pipeline</strong>
      <span>Fetch new data across all active collectors, extract atoms, re-cluster, and synthesize dossiers.</span>
    </button>
    <div class="run-menu-sep"></div>
    <button class="run-menu-item" id="btnCollect" role="menuitem" onclick="closeRunMenu(); triggerRun('collect')">
      <strong>Collect Live Data Only</strong>
      <span>Pull fresh raw items from configured collectors without running AI extraction or clustering.</span>
    </button>
    <button class="run-menu-item" id="btnAnalyze" role="menuitem" onclick="closeRunMenu(); triggerRun('analyze')">
      <strong>Re-Triangulate &amp; Synthesize</strong>
      <span>Re-process queued items, rebuild clusters, and regenerate Opportunity Dossiers from existing data.</span>
    </button>
  </div>

  <div id="helpPopover" class="help-popover" role="dialog" aria-modal="false" aria-labelledby="helpPopTitle" aria-hidden="true" inert>
    <div class="help-pop-head">
      <div>
        <h3 class="help-pop-title" id="helpPopTitle"></h3>
        <span class="help-pop-tag" id="helpPopTag"></span>
      </div>
      <button class="help-pop-close" type="button" onclick="closeHelp(true)" aria-label="Close explanation">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <line x1="18" y1="6" x2="6" y2="18"></line>
          <line x1="6" y1="6" x2="18" y2="18"></line>
        </svg>
      </button>
    </div>
    <div class="help-pop-body" id="helpPopBody"></div>
    <div class="help-pop-note" id="helpPopNote" style="display:none"></div>
    <div class="help-pop-foot">
      <button type="button" onclick="closeHelp(); toggleGuide(true)">Open full Field Guide →</button>
    </div>
  </div>

  <div id="guideBackdrop" class="drawer-backdrop" onclick="toggleGuide(false)"></div>
  <aside id="guideDrawer" class="guide-drawer" role="dialog" aria-modal="true" aria-labelledby="guideTitle" aria-hidden="true" inert>
    <div class="guide-head">
      <h2 id="guideTitle">Signal Radar Field Guide</h2>
      <button class="btn btn-sm" type="button" onclick="toggleGuide(false)">Close</button>
    </div>
    <div class="guide-body" id="guideBody"></div>
  </aside>

  <div id="toast" class="toast" role="status" aria-live="polite"></div>

  <script>
    const state = {
      tab: 'opportunities',
      loading: true,
      error: null,
      overview: null,
      opportunities: [],
      clusters: [],
      signals: [],
      sources: [],
      watchTargets: [],
      ideaLens: null,
      selectedOppIdx: 0,
      selectedClusterIdx: 0,
      oppFilter: { q: '', mode: 'all' },
      clusterFilter: { q: '' },
      filters: { pillar: '', vector: '', q: '' },
      sourceFilter: { status: 'all', pillar: '' },
      expandedSignalIds: new Set(),
      showAllReceipts: false,
      promptVisible: false,
      pillarTrayOpen: false
    };

    const VECTOR_META = {
      pain_friction: {
        label: 'Active Pain',
        tone: 'rust',
        summary: 'Direct user complaints, broken workflows, workarounds, or frustration with incumbents.',
        why: 'Proves a real problem exists right now—not a hypothetical inconvenience.'
      },
      willingness_to_pay: {
        label: 'Money / WTP',
        tone: 'forest',
        summary: 'Proof that buyers already allocate budget here: paid contracts, hiring salaries, permits, or paid-tool reviews.',
        why: 'Separates vocal free complaints from problems people actually open wallets to solve.'
      },
      timing_trigger: {
        label: 'Why Now',
        tone: 'ochre',
        summary: 'A recent catalyst forcing change: competitor price hikes, new compliance rules, recalls, or market shocks.',
        why: 'Explains why buyers will switch today instead of ignoring the problem for another year.'
      },
      capability_enabler: {
        label: 'Tech Unlock',
        tone: 'cobalt',
        summary: 'New open-source tools, API momentum, scientific breakthroughs, or platform shifts making an old problem newly solvable.',
        why: 'Gives a solo builder leverage that incumbents did not have two years ago.'
      },
      market_saturation: {
        label: 'Competition',
        tone: 'plum',
        summary: 'Overlapping launches on Product Hunt, Y Combinator batches, or crowded utility categories.',
        why: 'Flags cliché or heavily crowded ideas so you avoid building into a wall of clones.'
      }
    };

    const WATCH_KIND_META = {
      pricing_page: {
        label: 'Pricing / Changelog Diff',
        placeholder: 'https://linear.app/pricing',
        hint: 'Monitors a competitor pricing or changelog URL for structural changes (Pillar 12: Timing Triggers).'
      },
      subreddit: {
        label: 'Subreddit',
        placeholder: 'plumbing (without r/)',
        hint: 'Pulls pain posts and tool requests from a niche subreddit at $0 via Arctic Shift (Pillar 1).'
      },
      discourse_forum: {
        label: 'Discourse Forum',
        placeholder: 'https://community.n8n.io',
        hint: 'Reads public .json topics from any Discourse community forum at $0 (Pillar 1).'
      },
      ats_company: {
        label: 'Hiring Board (ATS)',
        placeholder: 'greenhouse:stripe or ashby:linear or lever:netflix',
        hint: 'Tracks open roles & salary bands from public Greenhouse, Ashby, or Lever boards (Pillar 5: Money / WTP).'
      },
      rss_feed: {
        label: 'RSS Feed',
        placeholder: 'https://example.com/feed.xml',
        hint: 'Monitors any public RSS/Atom feed for fresh industry signals.'
      }
    };

    const HELP_DOCS = {
      'raw-signals': {
        title: 'Raw Signals',
        tag: 'Stage 1 of 4 · Ingestion',
        body: 'Unfiltered items fetched directly from live public sources—forum posts, GitHub issues, building permits, job listings, regulatory dockets, and pricing pages.',
        note: 'Queued items are newly fetched raw records waiting to be turned into structured Signal Atoms on the next Analyze or Full Pipeline run.'
      },
      'signal-atoms': {
        title: 'Signal Atoms',
        tag: 'Stage 2 of 4 · Structured Extraction',
        body: 'Atomic takeaways distilled from Raw Signals. Each atom captures one clear claim, a verbatim quote, the affected persona, industry, incumbent tool, Urgency (1–5), and 1 of 5 Signal Vectors.',
        note: 'Extraction runs via LLM when enabled, or via the $0 deterministic heuristic extractor when offline or over the per-run call cap.'
      },
      'clusters': {
        title: 'Triangulated Clusters',
        tag: 'Stage 3 of 4 · Convergence',
        body: 'Groups of related Signal Atoms that talk about the same problem, incumbent, or domain across multiple independent sources and pillars.',
        note: 'Single-source chatter rarely becomes a strong cluster; Signal Radar rewards topics where independent pillars confirm each other.'
      },
      'opportunities': {
        title: 'Opportunity Dossiers',
        tag: 'Stage 4 of 4 · Ranked Action Briefs',
        body: 'Complete product and business briefs synthesized from the top Triangulated Clusters—covering the problem thesis, why-now catalyst, payment proof, 2-week wedge MVP, pricing, risks, and source receipts.',
        note: 'Ranked highest to lowest by Conviction Score (0–100) so your best morning candidates sit at the top.'
      },
      'pillars-overview': {
        title: 'The 12 Context Pillars',
        tag: 'Data Diversity Model',
        body: 'Signal Radar pulls from 12 completely different worlds of public data—from angry forum threads and app reviews to hiring budgets, federal rules, civic permits, SEC filings, and competitor pricing pages.',
        note: 'Why 12 pillars? One Reddit rant is noise. A Reddit rant + a $140k job posting + a competitor price hike is a verified business opportunity.'
      },
      'engine-mode': {
        title: 'Synthesis & Extraction Engine',
        tag: 'Cost & AI Mode',
        body: 'Shows whether Signal Radar is auto-synthesizing prose briefs with your configured LLM or running in $0 deterministic mode with copyable Prompt Packs.',
        note: 'Even with an LLM configured, MAX_LLM_CALLS_PER_RUN caps spend per run and safely falls back to $0 Evidence Dossiers if budget is reached.'
      },
      'conviction': {
        title: 'Conviction Score (0–100)',
        tag: 'Evidence-Capped Confidence',
        body: 'Measures how strongly real-world evidence backs this opportunity—NOT how flashy the idea sounds. Even an AI cannot inflate a score past its evidence ceiling.',
        note: '75–92 Strong · 55–74 Moderate · Below 55 Early. Hard caps: max 92 overall; ≤82 if Pain or Money/WTP is missing; ≤72 if both are missing; ≤70 for a single source; ≤68 for 1 pillar; ≤66 for ≤2 signals.'
      },
      'triangulation': {
        title: 'Triangulation Score',
        tag: 'Cross-Pillar Convergence Formula',
        body: 'Ranks clusters before dossiers are written. Higher scores mean unrelated data streams independently converged on the same problem.',
        note: 'Formula: +18 per pillar, +6 per source, +14 per vector, up to +18 for volume, +4× avg urgency, plus convergence bonuses (Pain+WTP +16, Pain+Why Now +12, Pain+Tech Unlock +12, 3+ vectors +14). Saturation-only clusters are cut by 60%.'
      },
      'vectors-overview': {
        title: 'The 5 Signal Vectors',
        tag: 'What Evidence Must Prove',
        body: 'Great opportunities appear where four positive vectors overlap: Active Pain × Money / WTP × Why Now × Tech Unlock—while Competition stays low.',
        note: 'Look for dossiers with filled badges across multiple vectors. A single-vector dossier usually needs direct customer interviews before building.'
      },
      'synthesis-mode': {
        title: 'AI Synthesized vs. $0 Evidence Pack',
        tag: 'How This Brief Was Written',
        body: 'AI Synthesized means your configured LLM read the live evidence receipts and wrote a custom business thesis, MVP wedge, and pricing proposal. $0 Evidence Dossier stitches the raw receipts deterministically at zero cost.',
        note: 'Both modes include the complete Copy AI Prompt Pack so you can paste the exact receipts into any external chat model.'
      },
      'saturation': {
        title: 'Competition / Saturation Check',
        tag: 'Anti-Cliché Filter',
        body: 'Checks the opportunity keywords against recent Product Hunt launches, Y Combinator batches, and optional live search results (Serper) to spot crowded categories.',
        note: 'Low overlap is a strong anti-cliché signal. Overlapping launches do not kill an idea, but mean you need a sharper wedge.'
      },
      'prompt-pack': {
        title: 'AI Prompt Pack',
        tag: 'Ready-to-Paste Strategy Brief',
        body: 'Copies a structured Markdown brief packed with this cluster’s exact quotes, URLs, pillar breakdown, and strict anti-cliché instructions.',
        note: 'Paste it straight into Claude, ChatGPT, or Gemini to brainstorm landing pages, outreach scripts, customer interview questions, or alternative MVPs.'
      },
      'problem-thesis': {
        title: 'Problem Thesis',
        tag: 'Core Pain Summary',
        body: 'Synthesizes the specific operational friction surfaced in the evidence links—who is stuck, what breaks, and why current tools fail them.'
      },
      'why-now': {
        title: 'Why Now / Catalyst',
        tag: 'Timing Trigger',
        body: 'The recent shift making this viable right now: a competitor price hike, accelerating platform adoption, regulatory change, or new technical capability.'
      },
      'wtp-proof': {
        title: 'Willingness-to-Pay Proof',
        tag: 'Budget Signal',
        body: 'Concrete evidence buyers already spend money in this neighborhood—hiring salaries, building permits, paid subscriptions, or costly downtime.',
        note: 'If this says "indirect spend inferred," validate budget with 5–10 target buyers before writing code.'
      },
      'target-customer': {
        title: 'Target Customer & Distribution',
        tag: 'Buyer & First 50 Channel',
        body: 'Names the exact person who feels the pain and the exact communities, forums, or directories where the evidence actually came from.'
      },
      'wedge-mvp': {
        title: 'Proposed 2-Week Wedge MVP & Pricing',
        tag: 'Narrowest Shippable V1',
        body: 'The smallest focused product or service you can ship in 2–4 weeks to land your first 10 paying customers, paired with an initial pricing anchor.'
      },
      'devils-advocate': {
        title: 'Competition & Devil’s Advocate Risks',
        tag: 'Brutal Reality Check',
        body: 'Deliberate counter-arguments explaining how incumbents, technical complexity, or distribution friction could kill this idea—so you test the scariest risk first.'
      },
      'evidence-receipts': {
        title: 'Verbatim Evidence Receipts',
        tag: 'Source Provenance',
        body: 'Every dossier traces back to real public URLs collected during pipeline runs. Click any title to verify the original post, filing, or job ad yourself.',
        note: 'Click a Pillar pill on any receipt to jump straight to all Live Signals from that pillar.'
      },
      'urgency': {
        title: 'Urgency Score (1–5)',
        tag: 'Signal Intensity',
        body: 'Rates how pressing the underlying signal is on a 1 to 5 scale (1 = mild curiosity, 3 = recurring operational friction, 5 = acute financial, legal, or downtime pain).',
        note: 'Higher average urgency boosts a cluster’s Triangulation Score.'
      },
      'cost-tier': {
        title: 'Collector Cost Tiers',
        tag: 'Zero-Subscription Design',
        body: '$0 Zero-Key works immediately out of the box. $0 Free Key unlocks extra official APIs (GitHub, SAM.gov, Regulations.gov, YouTube) using free keys in .env. Micro PAYG ($1–$5) adds optional pay-as-you-go search or X/Twitter power-ups.'
      },
      'collector-status': {
        title: 'Collector Run Status',
        tag: 'Health Check',
        body: 'OK means the collector fetched cleanly on its last run. Ready means configured and awaiting its first run. Needs Key means add the required free or optional API key to activate it. Skipped means the collector was intentionally bypassed during the last sweep. Error shows the exact failure message.'
      },
      'watchlists-overview': {
        title: 'Custom Watchlists',
        tag: 'Tailor Your Radar',
        body: 'Add specific competitors, niche subreddits, Discourse communities, or public company hiring boards you care about. Signal Radar checks them automatically on every collection sweep.',
        note: 'Watch targets feed Pillar 1 (Subreddits & Forums), Pillar 5 (ATS Hiring Boards), and Pillar 12 (Structured Pricing Diffs).'
      },
      'scorecard-overview': {
        title: '6-Axis Quality Scorecard',
        tag: 'Adversarial Critic Breakdown',
        body: 'Each dossier is audited across 6 independent dimensions (0–10) by a skeptical YC/MicroConf Critic so you can spot the strongest pillar and weakest risk in two seconds.',
        note: 'Conviction Score weights Pain (22%), Money/WTP (22%), Timing (14%), Solo Fit (14%), Reach (14%), and Anti-Tarpit (14%), then enforces hard evidence ceilings.'
      },
      'axis-pain': {
        title: 'Pain Intensity & Frequency (0–10)',
        tag: 'Scorecard Axis',
        body: 'Measures whether buyers hit this problem daily/weekly with real operational pain (8–10) versus a mild once-a-year annoyance (0–4).'
      },
      'axis-wtp': {
        title: 'Money / WTP Proof (0–10)',
        tag: 'Scorecard Axis',
        body: 'Measures verifiable budget already moving—paid 1–3★ reviews, hiring salaries, costly manual workarounds—versus hobbyists who expect free tools.'
      },
      'axis-timing': {
        title: 'Why Now / Timing (0–10)',
        tag: 'Scorecard Axis',
        body: 'Scores how clear the recent catalyst is: a competitor price hike, broken update, adoption spike, rule deadline, or new technical unlock.'
      },
      'axis-solo': {
        title: 'Solo-Builder Fit (0–10)',
        tag: 'Scorecard Axis',
        body: 'Measures whether this matches your Idea Lens: buildable as a focused V1 within your target MVP weeks without heavy enterprise procurement or clinical/banking red tape.'
      },
      'axis-reach': {
        title: 'Distribution Clarity (0–10)',
        tag: 'Scorecard Axis',
        body: 'Scores how directly you can reach the first 50 paying buyers inside the exact communities, forums, or app marketplaces where the signals appeared.'
      },
      'axis-tarpit': {
        title: 'Anti-Tarpit & Moat (0–10)',
        tag: 'Scorecard Axis',
        body: 'Applies Y Combinator’s Tarpit test: rewards single-player utility and narrow workflow wedges, and penalizes 2-sided cold-start marketplaces or features incumbents can toggle on overnight.'
      },
      'market-state': {
        title: 'Market Landscape State',
        tag: 'Honest Competition Readout',
        body: 'Distinguishes three market realities: Open Wedge (manual spreadsheet/glue workflows, low crowding), Incumbent Gap (paid incumbents exist with angry 1–3★ reviews—strong WTP!), and Crowded Clones (3+ recent PH/YC launches chasing the exact same angle).',
        note: 'Per YC’s framework, Incumbent Gap is often BETTER than zero competitors because it proves buyers already pay.'
      },
      'tarpit-check': {
        title: 'YC Tarpit & Graveyard Check',
        tag: 'Adversarial Guardrail',
        body: 'Explicitly tests whether an idea sounds obvious but hides a structural trap (chicken-and-egg cold start, non-paying hobbyists, or easy incumbent copy). Ideas failing this check are auto-quarantined.'
      },
      'cluster-coherence': {
        title: 'Cluster Coherence (1–5)',
        tag: 'Anti-Mashup Audit',
        body: 'Measures how tightly all member signals belong to ONE concrete problem space—combining semantic embedding cohesion with an LLM Odd-One-Out audit.',
        note: 'Prevents accidental keyword mashups (such as unrelated countries’ regulations or hobby showcases glued to random AI models).'
      },
      'collector-yield': {
        title: 'Collector Signal Yield',
        tag: 'Noise Filter Efficiency',
        body: 'Shows how many fetched items passed the Stage 1.5 + LLM noise gate and became usable Signal Atoms (kept / processed).',
        note: 'High yield means clean B2B pain; low yield means noisy chatter. Use Mute/Enable to tune your active sources anytime.'
      },
      'idea-lens': {
        title: 'Founder Idea Lens',
        tag: 'Personalization Filter',
        body: 'Steers synthesis and the Adversarial Critic toward opportunities you can actually build and sell—matching your capacity, preferred business models, price range, and excluded industries.',
        note: 'Saved in SQLite/D1 and applied automatically on every future Analyze or Pipeline run.'
      }
    };

    const ICONS = {
      arrow: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"></polyline></svg>',
      copy: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>',
      code: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="16 18 22 12 16 6"></polyline><polyline points="8 6 2 12 8 18"></polyline></svg>',
      external: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path><polyline points="15 3 21 3 21 9"></polyline><line x1="10" y1="14" x2="21" y2="3"></line></svg>',
      spin: '<svg class="spin" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-6.219-8.56"></path></svg>',
      check: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg>',
      alert: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>',
      layers: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 2 7 12 12 22 7 12 2"></polygon><polyline points="2 17 12 22 22 17"></polyline><polyline points="2 12 12 17 22 12"></polyline></svg>',
      play: '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4"></polygon></svg>',
      star: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon></svg>',
      starFilled: '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon></svg>',
      dismiss: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>'
    };

    function esc(s) {
      return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
    }

    function safeUrl(u) {
      const s = String(u ?? '').trim();
      return /^https?:\\/\\//i.test(s) ? s : '#';
    }

    function hostOf(u) {
      try {
        return new URL(u).hostname.replace(/^www\\./, '');
      } catch {
        return 'source';
      }
    }

    function formatProse(text) {
      const raw = String(text ?? '');
      // Replace raw parenthetical URLs or bare URLs with crisp domain citations so prose stays readable
      const re = /\\((https?:\\/\\/[^)\\s]+(?:,\\s*https?:\\/\\/[^)\\s]+)*)\\)|(https?:\\/\\/[^\\s),;]+)/g;
      let out = '';
      let last = 0;
      let m;
      while ((m = re.exec(raw)) !== null) {
        out += esc(raw.slice(last, m.index));
        if (m[1]) {
          const urls = m[1].split(/,\\s*/).filter(Boolean);
          out += ' ' + urls.map((u) => {
            const clean = u.replace(/[.,;]+$/, '');
            return '<a class="inline-cite" href="' + esc(safeUrl(clean)) + '" target="_blank" rel="noopener noreferrer">' + esc(hostOf(clean)) + '</a>';
          }).join(' ');
        } else if (m[2]) {
          const clean = m[2].replace(/[.,;]+$/, '');
          const trail = m[2].slice(clean.length);
          out += '<a class="inline-cite" href="' + esc(safeUrl(clean)) + '" target="_blank" rel="noopener noreferrer">' + esc(hostOf(clean)) + '</a>' + esc(trail);
        }
        last = re.lastIndex;
      }
      out += esc(raw.slice(last));
      return out;
    }

    function pillarMeta(id) {
      return state.overview?.pillars?.[id] || { number: 0, label: id, shortLabel: id, description: '' };
    }

    function sourceName(id) {
      const found = state.sources.find((s) => s.id === id);
      if (found) return found.name;
      return String(id || '').replace(/_/g, ' ').replace(/\\b\\w/g, (c) => c.toUpperCase());
    }

    function vectorInfo(v) {
      return VECTOR_META[v] || { label: String(v || '').replace(/_/g, ' '), tone: '', summary: '', why: '' };
    }

    function scoreTone(score) {
      if (score >= 75) return 'forest';
      if (score >= 55) return 'ochre';
      return 'cobalt';
    }

    function scoreWord(score) {
      if (score >= 75) return 'Strong';
      if (score >= 55) return 'Moderate';
      return 'Early';
    }

    function isLowSaturation(opp) {
      if (opp && opp.marketState) return opp.marketState === 'open_wedge' || opp.marketState === 'incumbent_gap';
      return /LOW direct overlap/i.test(String((opp && opp.saturationCheck) || opp || ''));
    }

    function marketStateBadge(opp) {
      const ms = opp && opp.marketState;
      if (ms === 'open_wedge') return { text: 'Open Wedge', tone: 'forest' };
      if (ms === 'incumbent_gap') return { text: 'Incumbent Gap', tone: 'cobalt' };
      if (ms === 'crowded_clones') return { text: 'Crowded Clones', tone: 'plum' };
      const str = String((opp && opp.saturationCheck) || '');
      if (/LOW direct overlap/i.test(str)) return { text: 'Open Wedge', tone: 'forest' };
      const m = str.match(/found (\\d+) overlapping/i);
      if (m) return { text: m[1] + ' Similar Launches', tone: 'plum' };
      return { text: 'Check Market', tone: 'ochre' };
    }

    function axisTone(val) {
      if (val >= 7.5) return 'forest';
      if (val >= 5) return 'ochre';
      return 'rust';
    }

    function helpBtn(key, label, extraAttrs) {
      return '<button class="help-btn" type="button" data-help="' + esc(key) + '"' + (extraAttrs ? ' ' + extraAttrs : '') + ' aria-expanded="false" aria-label="Explain ' + esc(label) + '">?</button>';
    }

    function fmtDate(iso) {
      if (!iso) return 'Not yet';
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return String(iso);
      return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    }

    function toast(msg) {
      const el = document.getElementById('toast');
      el.textContent = msg;
      el.style.display = 'block';
      clearTimeout(window.__t);
      window.__t = setTimeout(() => { el.style.display = 'none'; }, 3500);
    }

    async function api(path, opts) {
      const res = await fetch(path, Object.assign({ credentials: 'same-origin' }, opts || {}));
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = res.status === 401
          ? 'Authentication required — reload the page and sign in'
          : (typeof data.error === 'string' ? data.error : (data.error ? JSON.stringify(data.error) : 'Request failed (' + res.status + ')'));
        const err = new Error(msg);
        err.status = res.status;
        err.data = data;
        throw err;
      }
      data.__status = res.status;
      return data;
    }

    // ---------------- Universal ? Help Popover ----------------
    let activeHelpTrigger = null;

    function resolveHelpPayload(trigger) {
      const key = trigger.dataset.help;
      if (key === 'engine-mode') {
        const llm = state.overview?.llm;
        if (!llm) return HELP_DOCS['engine-mode'];
        const detail = llm.enabled
          ? 'Provider: ' + llm.provider + ' · Extract: ' + (llm.extractEnabled ? llm.extractModel : 'Heuristic ($0)') + ' · Synth/Critic: ' + llm.synthModel + ' · Embed: ' + (llm.embedModel || 'tfidf') + ' · Cap: ≤' + llm.maxCallsPerRun + ' calls/run.' + (state.overview.lastRunAt ? ' Last run: ' + fmtDate(state.overview.lastRunAt) + '.' : '')
          : 'Currently running in $0 offline mode (heuristic extraction + deterministic evidence dossiers + copyable Prompt Packs). Set OPENROUTER_API_KEY, GEMINI_API_KEY, or Ollama to enable auto-synthesis & Critic.';
        return {
          title: llm.enabled ? 'AI Synthesis Enabled (' + llm.provider + ')' : '$0 Offline Mode Active',
          tag: 'Engine & Spend Cap',
          body: HELP_DOCS['engine-mode'].body,
          note: detail
        };
      }
      if (key === 'pillar-info') {
        const pId = trigger.dataset.pillar;
        const m = pillarMeta(pId);
        return {
          title: 'Pillar ' + m.number + ': ' + m.label,
          tag: 'Pillar ' + m.number + ' of 12',
          body: m.description || 'Independent real-world data stream feeding Signal Radar.',
          note: 'Click the pillar button or badge to filter Live Signals strictly to this pillar.'
        };
      }
      if (key === 'vector-info') {
        const vId = trigger.dataset.vector;
        const v = vectorInfo(vId);
        return {
          title: v.label,
          tag: 'Signal Vector',
          body: v.summary,
          note: v.why
        };
      }
      if (key === 'dossier-conviction') {
        const idx = Number(trigger.dataset.oppIdx);
        const opp = state.opportunities[idx];
        const base = HELP_DOCS.conviction;
        if (!opp) return base;
        const links = opp.evidenceLinks || [];
        const cluster = state.clusters.find((c) => c.id === opp.clusterId) || null;
        const atomCount = cluster ? cluster.atomCount : links.length;
        const pillarCount = cluster ? cluster.pillarCount : new Set(links.map((e) => e.pillar)).size;
        const sourceCount = cluster && (cluster.atoms || []).length
          ? new Set(cluster.atoms.map((a) => a.source)).size
          : new Set(links.map((e) => hostOf(e.url))).size;
        const vecs = new Set(cluster && (cluster.vectors || []).length ? cluster.vectors : links.map((e) => e.vector));
        const hasPain = vecs.has('pain_friction');
        const hasWtp = vecs.has('willingness_to_pay');

        const caps = [];
        if (atomCount <= 2) caps.push({ limit: 66, reason: 'only ' + atomCount + ' signal' + (atomCount === 1 ? '' : 's') });
        if (pillarCount <= 1) caps.push({ limit: 68, reason: 'single pillar' });
        if (sourceCount <= 1) caps.push({ limit: 70, reason: 'single source' });
        if (!hasPain && !hasWtp) caps.push({ limit: 72, reason: 'missing both Active Pain and Money / WTP' });
        else if (!hasPain || !hasWtp) caps.push({ limit: 82, reason: 'missing ' + (hasPain ? 'Money / WTP' : 'Active Pain') });
        caps.sort((a, b) => a.limit - b.limit);

        const ceiling = caps.length ? caps[0].limit : 92;
        const summaryLine = 'Scored ' + opp.convictionScore + '/100 (' + scoreWord(opp.convictionScore) + ') from ' + atomCount + ' signal' + (atomCount === 1 ? '' : 's') + ' across ' + pillarCount + ' pillar' + (pillarCount === 1 ? '' : 's') + ', ' + sourceCount + ' source' + (sourceCount === 1 ? '' : 's') + ', and ' + vecs.size + ' vector' + (vecs.size === 1 ? '' : 's') + '.';
        const capLine = caps.length
          ? 'Evidence ceiling: ≤' + ceiling + ' (' + caps.map((c) => '≤' + c.limit + ': ' + c.reason).join('; ') + ').'
          : 'No lower evidence caps apply (max ceiling 92 with multi-pillar Pain + Money / WTP convergence).';

        return {
          title: 'Conviction ' + opp.convictionScore + '/100 (' + scoreWord(opp.convictionScore) + ')',
          tag: base.tag,
          body: base.body,
          note: summaryLine + ' ' + capLine
        };
      }
      if (key === 'cluster-score') {
        const idx = Number(trigger.dataset.clusterIdx);
        const c = state.clusters[idx];
        const base = HELP_DOCS.triangulation;
        if (!c) return base;
        return {
          title: 'Triangulation Score: ' + c.triangulationScore,
          tag: base.tag,
          body: base.body,
          note: 'This cluster combines ' + c.atomCount + ' signals across ' + c.pillarCount + ' pillar(s) and ' + c.vectorCount + ' vector(s). ' + base.note
        };
      }
      return HELP_DOCS[key] || { title: 'About this item', tag: 'Signal Radar', body: 'Part of the Signal Radar 12-pillar triangulation pipeline.' };
    }

    function openHelp(trigger) {
      if (activeHelpTrigger === trigger) {
        closeHelp(true);
        return;
      }
      closeRunMenu();
      if (activeHelpTrigger) {
        activeHelpTrigger.setAttribute('aria-expanded', 'false');
        if (activeHelpTrigger.removeAttribute) activeHelpTrigger.removeAttribute('aria-describedby');
      }
      activeHelpTrigger = trigger;
      trigger.setAttribute('aria-expanded', 'true');
      trigger.setAttribute('aria-describedby', 'helpPopover');

      const doc = resolveHelpPayload(trigger);
      const pop = document.getElementById('helpPopover');
      document.getElementById('helpPopTitle').textContent = doc.title;
      document.getElementById('helpPopTag').textContent = doc.tag || '';
      document.getElementById('helpPopBody').innerHTML = '<p>' + esc(doc.body) + '</p>';
      const noteEl = document.getElementById('helpPopNote');
      if (doc.note) {
        noteEl.textContent = doc.note;
        noteEl.style.display = 'block';
      } else {
        noteEl.style.display = 'none';
      }

      pop.inert = false;
      pop.setAttribute('aria-hidden', 'false');
      pop.classList.add('open');
      positionPopover(pop, trigger);
    }

    function positionPopover(pop, trigger) {
      const rect = trigger.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        closeHelp();
        return;
      }
      if (rect.bottom < 0 || rect.top > window.innerHeight || rect.right < 0 || rect.left > window.innerWidth) {
        closeHelp();
        return;
      }
      const pw = pop.offsetWidth || 340;
      const ph = pop.offsetHeight || 180;
      const pad = 12;
      let left = rect.left + rect.width / 2 - pw / 2;
      left = Math.max(pad, Math.min(window.innerWidth - pw - pad, left));
      let top = rect.bottom + 8;
      if (top + ph > window.innerHeight - pad && rect.top - ph - 8 >= pad) {
        top = rect.top - ph - 8;
      } else {
        top = Math.min(window.innerHeight - ph - pad, Math.max(pad, top));
      }
      pop.style.left = Math.round(left) + 'px';
      pop.style.top = Math.round(top) + 'px';
    }

    function closeHelp(restoreFocus) {
      const pop = document.getElementById('helpPopover');
      pop.classList.remove('open');
      pop.setAttribute('aria-hidden', 'true');
      pop.inert = true;
      if (activeHelpTrigger) {
        const prev = activeHelpTrigger;
        prev.setAttribute('aria-expanded', 'false');
        if (prev.removeAttribute) prev.removeAttribute('aria-describedby');
        activeHelpTrigger = null;
        if (restoreFocus && prev.focus) prev.focus();
      }
    }

    // ---------------- Run Menu Portal ----------------
    function toggleRunMenu(trigger) {
      const menu = document.getElementById('runMenu');
      const isOpen = menu.classList.contains('open');
      if (isOpen) {
        closeRunMenu();
        return;
      }
      closeHelp();
      menu.classList.add('open');
      trigger.setAttribute('aria-expanded', 'true');
      const rect = trigger.getBoundingClientRect();
      const mw = menu.offsetWidth || 310;
      const left = Math.max(12, Math.min(window.innerWidth - mw - 12, rect.right - mw));
      menu.style.left = Math.round(left) + 'px';
      menu.style.top = Math.round(rect.bottom + 8) + 'px';
    }

    function closeRunMenu() {
      const menu = document.getElementById('runMenu');
      menu.classList.remove('open');
      const btn = document.getElementById('btnRunMenu');
      if (btn) btn.setAttribute('aria-expanded', 'false');
    }

    // ---------------- Field Guide Drawer ----------------
    function toggleGuide(forceOpen) {
      const drawer = document.getElementById('guideDrawer');
      const backdrop = document.getElementById('guideBackdrop');
      const wasOpen = drawer.classList.contains('open');
      const open = typeof forceOpen === 'boolean' ? forceOpen : !wasOpen;
      closeHelp();
      closeRunMenu();
      drawer.classList.toggle('open', open);
      backdrop.classList.toggle('open', open);
      drawer.setAttribute('aria-hidden', String(!open));
      drawer.inert = !open;
      if (open) {
        renderGuideContent();
        const closeBtn = drawer.querySelector && drawer.querySelector('button');
        if (closeBtn && closeBtn.focus) closeBtn.focus();
      } else if (wasOpen) {
        const trigger = document.getElementById('btnGuide');
        if (trigger && trigger.focus) trigger.focus();
      }
    }

    function renderGuideContent() {
      const pillars = state.overview?.pillars || {};
      const vecItems = Object.entries(VECTOR_META).map(([k, v]) =>
        '<li><span class="tag ' + v.tone + '" style="margin-right:6px">' + esc(v.label) + '</span> <strong>' + esc(v.summary) + '</strong> ' + esc(v.why) + '</li>'
      ).join('');
      const pillarItems = Object.entries(pillars).map(([, m]) =>
        '<li><strong>' + m.number + '. ' + esc(m.label) + ':</strong> ' + esc(m.description) + '</li>'
      ).join('');

      document.getElementById('guideBody').innerHTML =
        '<div class="guide-section">' +
          '<h3>How the 4-Stage Pipeline Works</h3>' +
          '<p>Signal Radar turns noisy public internet feeds into evidence-backed product briefs in four steps:</p>' +
          '<ul class="guide-list">' +
            '<li><strong>1. Raw Signals:</strong> Live posts, reviews, jobs, permits, filings, and pricing diffs pulled from 12 independent pillars.</li>' +
            '<li><strong>2. Signal Atoms:</strong> Structured takeaways extracted from raw items—each tagged with a Signal Vector, industry, persona, and Urgency (1–5).</li>' +
            '<li><strong>3. Triangulated Clusters:</strong> Related atoms grouped across independent sources and ranked by Triangulation Score.</li>' +
            '<li><strong>4. Opportunity Dossiers:</strong> Top clusters synthesized into structured briefs (with 2-week wedge MVPs, pricing, risks, receipts, and Prompt Packs), ranked by Conviction Score (0–100).</li>' +
          '</ul>' +
        '</div>' +
        '<div class="guide-section">' +
          '<h3>The 5 Signal Vectors</h3>' +
          '<p>Strong opportunities sit where multiple positive vectors overlap while competition stays low:</p>' +
          '<ul class="guide-list">' + vecItems + '</ul>' +
        '</div>' +
        '<div class="guide-section">' +
          '<h3>How Scores Are Calculated</h3>' +
          '<ul class="guide-list">' +
            '<li><strong>Conviction Score (0–100):</strong> Evidence-capped confidence. <strong>75+</strong> = Strong multi-pillar backing, <strong>55–74</strong> = Moderate, <strong>&lt;55</strong> = Early. Hard ceilings prevent hype: max 92; ≤82 if Pain or Money/WTP is missing; ≤72 if both are missing; ≤68 for a single pillar; ≤66 for ≤2 signals.</li>' +
            '<li><strong>Triangulation Score:</strong> +18/pillar, +6/source, +14/vector, up to +18 volume, +4× avg urgency, plus bonuses when Pain overlaps Money/WTP (+16), Timing (+12), or Tech Unlock (+12).</li>' +
            '<li><strong>Urgency (1–5):</strong> Individual signal pain severity from 1 (mild note) to 5 (urgent legal, financial, or downtime pain).</li>' +
          '</ul>' +
        '</div>' +
        (pillarItems
          ? '<div class="guide-section"><h3>All 12 Context Pillars</h3><ul class="guide-list">' + pillarItems + '</ul></div>'
          : '');
    }

    // ---------------- Collapsible 12-Pillar Tray ----------------
    function togglePillarTray(forceOpen) {
      state.pillarTrayOpen = typeof forceOpen === 'boolean' ? forceOpen : !state.pillarTrayOpen;
      const tray = document.getElementById('pillarTray');
      const btn = document.getElementById('btnPillarTray');
      tray.classList.toggle('open', state.pillarTrayOpen);
      btn.setAttribute('aria-expanded', String(state.pillarTrayOpen));
    }

    // ---------------- Global Event Delegation ----------------
    document.addEventListener('click', (e) => {
      const helpTrigger = e.target.closest('[data-help]');
      if (helpTrigger) {
        e.preventDefault();
        e.stopPropagation();
        openHelp(helpTrigger);
        return;
      }
      const pillarTrigger = e.target.closest('[data-pillar-filter]');
      if (pillarTrigger) {
        e.preventDefault();
        filterByPillar(pillarTrigger.dataset.pillarFilter);
        return;
      }
      const runCollectorTrigger = e.target.closest('[data-run-collector]');
      if (runCollectorTrigger && !runCollectorTrigger.disabled) {
        e.preventDefault();
        runSingleCollector(runCollectorTrigger.dataset.runCollector);
        return;
      }
      if (!e.target.closest('#helpPopover')) closeHelp();
      if (!e.target.closest('#runMenu') && !e.target.closest('#btnRunMenu')) closeRunMenu();
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeHelp(true);
        closeRunMenu();
        toggleGuide(false);
        return;
      }
      if (document.activeElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (state.tab === 'opportunities') {
          const list = getFilteredOpportunities();
          if (!list.length) return;
          const pos = list.findIndex((x) => x.idx === state.selectedOppIdx);
          const nextPos = e.key === 'ArrowDown' ? Math.min(list.length - 1, pos + 1) : Math.max(0, pos - 1);
          if (nextPos !== pos && list[nextPos]) {
            e.preventDefault();
            selectOpportunity(list[nextPos].idx, false, true);
          }
        } else if (state.tab === 'clusters') {
          const list = getFilteredClusters();
          if (!list.length) return;
          const pos = list.findIndex((x) => x.idx === state.selectedClusterIdx);
          const nextPos = e.key === 'ArrowDown' ? Math.min(list.length - 1, pos + 1) : Math.max(0, pos - 1);
          if (nextPos !== pos && list[nextPos]) {
            e.preventDefault();
            selectCluster(list[nextPos].idx, false, true);
          }
        }
      }
    });

    function onViewportScroll() {
      closeRunMenu();
      if (activeHelpTrigger) {
        const pop = document.getElementById('helpPopover');
        if (pop.classList.contains('open')) positionPopover(pop, activeHelpTrigger);
      }
    }

    window.addEventListener('resize', onViewportScroll);
    window.addEventListener('scroll', onViewportScroll, true);

    // ---------------- Data Loading & Rendering ----------------
    function renderSkeleton() {
      const root = document.getElementById('content');
      root.innerHTML =
        '<div class="split-desk">' +
          '<div class="index-rail" style="padding:14px;gap:10px">' +
            '<div class="skel" style="height:30px;width:100%"></div>' +
            '<div class="skel" style="height:62px;width:100%"></div>' +
            '<div class="skel" style="height:62px;width:100%"></div>' +
            '<div class="skel" style="height:62px;width:100%"></div>' +
          '</div>' +
          '<div class="tear-sheet">' +
            '<div class="skel" style="height:28px;width:62%;margin-bottom:12px"></div>' +
            '<div class="skel" style="height:18px;width:40%;margin-bottom:20px"></div>' +
            '<div class="skel" style="height:64px;width:100%;margin-bottom:18px"></div>' +
            '<div class="skel" style="height:140px;width:100%"></div>' +
          '</div>' +
        '</div>';
    }

    function renderErrorHost() {
      const host = document.getElementById('errorHost');
      if (!state.error) { host.innerHTML = ''; return; }
      host.innerHTML =
        '<div class="error-banner" role="alert">' +
          '<span><strong>Could not load dashboard data:</strong> ' + esc(state.error) + '</span>' +
          '<button class="btn btn-sm" type="button" onclick="refreshAll()">Retry</button>' +
        '</div>';
    }

    async function refreshAll() {
      state.error = null;
      renderErrorHost();
      if (state.loading) renderSkeleton();
      try {
        const [overview, opps, clusters, sources, targets, lensRes] = await Promise.all([
          api('/api/overview'),
          api('/api/opportunities?limit=60&status=all'),
          api('/api/clusters?limit=30&includeAtoms=true'),
          api('/api/sources'),
          api('/api/watch-targets'),
          api('/api/idea-lens').catch(() => ({ lens: null }))
        ]);
        state.loading = false;
        state.overview = overview;
        state.opportunities = opps.opportunities || [];
        state.clusters = clusters.clusters || [];
        state.sources = sources.sources || [];
        state.watchTargets = targets.targets || [];
        state.ideaLens = lensRes.lens || null;
        if (state.selectedOppIdx >= state.opportunities.length) state.selectedOppIdx = 0;
        if (state.selectedClusterIdx >= state.clusters.length) state.selectedClusterIdx = 0;
        renderChrome();
        if (state.tab === 'signals') await loadSignals();
        else renderTab();
      } catch (e) {
        state.loading = false;
        state.error = e.message || 'Network error';
        renderErrorHost();
        if (!state.overview) {
          document.getElementById('content').innerHTML =
            '<div class="empty-state"><h3>Dashboard unavailable</h3><p>' + esc(state.error) + '</p>' +
            '<button class="btn btn-primary" type="button" onclick="refreshAll()">Try Again</button></div>';
        }
      }
    }

    async function loadSignals() {
      const params = new URLSearchParams();
      if (state.filters.pillar) params.set('pillar', state.filters.pillar);
      if (state.filters.vector) params.set('vector', state.filters.vector);
      if (state.filters.q) params.set('q', state.filters.q);
      params.set('limit', '150');
      try {
        const data = await api('/api/signals?' + params.toString());
        state.signals = data.atoms || [];
        renderTab();
      } catch (e) {
        toast('Could not load signals: ' + e.message);
      }
    }

    function renderChrome() {
      const o = state.overview;
      if (!o) return;

      document.getElementById('navCountOpp').textContent = String(o.totals.opportunities);
      document.getElementById('navCountClu').textContent = String(o.totals.clusters);
      document.getElementById('navCountSig').textContent = o.totals.signalAtoms.toLocaleString();
      document.getElementById('navCountSrc').textContent = o.collectors.configured + '/' + o.collectors.total;
      document.getElementById('navCountWat').textContent = String(state.watchTargets.length);

      // 4-stage pipeline flow strip
      const stages = [
        { key: 'raw-signals', label: 'Raw Signals', val: o.totals.rawItems.toLocaleString(), sub: o.totals.unprocessedRaw > 0 ? '+' + o.totals.unprocessedRaw + ' queued' : '', tab: 'sources' },
        { key: 'signal-atoms', label: 'Signal Atoms', val: o.totals.signalAtoms.toLocaleString(), sub: '', tab: 'signals' },
        { key: 'clusters', label: 'Clusters', val: o.totals.clusters.toLocaleString(), sub: '', tab: 'clusters' },
        { key: 'opportunities', label: 'Opportunities', val: o.totals.opportunities.toLocaleString(), sub: '', tab: 'opportunities' }
      ];
      document.getElementById('flowSteps').innerHTML = stages.map((st, idx) =>
        (idx > 0 ? '<span class="flow-arrow">' + ICONS.arrow + '</span>' : '') +
        '<div class="flow-node">' +
          '<button class="flow-link" type="button" onclick="switchTab(\\'' + st.tab + '\\')">' +
            '<span class="flow-label">' + esc(st.label) + '</span>' +
            '<span class="flow-val">' + esc(st.val) + '</span>' +
            (st.sub ? '<span class="flow-sub">' + esc(st.sub) + '</span>' : '') +
          '</button>' +
          helpBtn(st.key, st.label) +
        '</div>'
      ).join('');

      // Compact engine chip
      const dot = document.getElementById('engineDot');
      const engineLabel = document.getElementById('engineLabel');
      if (o.llm.enabled) {
        dot.className = 'engine-dot';
        engineLabel.textContent = 'AI Synth · ' + o.llm.provider;
      } else {
        dot.className = 'engine-dot offline';
        engineLabel.textContent = '$0 Dossier Mode';
      }

      // 12-pillar tray toggle + grid
      document.getElementById('pillarToggleLabel').textContent = o.totals.activePillars + ' / 12 Pillars';
      const counts = Object.fromEntries((o.byPillar || []).map((x) => [x.pillar, x.count]));
      const maxCount = Math.max(1, ...Object.values(counts));
      document.getElementById('pillarGrid').innerHTML = Object.entries(o.pillars).map(([id, meta]) => {
        const cnt = counts[id] || 0;
        const pct = Math.round((cnt / maxCount) * 100);
        const active = state.tab === 'signals' && state.filters.pillar === id;
        return '<div class="pillar-item' + (active ? ' active' : '') + '">' +
          '<div class="pillar-item-top">' +
            '<button type="button" class="pillar-select-btn" data-pillar-filter="' + esc(id) + '">' +
              '<span class="pillar-idx">' + String(meta.number).padStart(2, '0') + '</span>' +
              '<span>' + esc(meta.shortLabel) + '</span>' +
            '</button>' +
            '<span class="pillar-item-right">' +
              '<span class="pillar-count">' + cnt.toLocaleString() + '</span>' +
              helpBtn('pillar-info', meta.label, 'data-pillar="' + esc(id) + '"') +
            '</span>' +
          '</div>' +
          '<div class="pillar-bar"><div class="pillar-bar-fill" style="width:' + pct + '%"></div></div>' +
        '</div>';
      }).join('');
    }

    function filterByPillar(pillarId) {
      state.filters.pillar = pillarId;
      togglePillarTray(false);
      switchTab('signals');
    }

    function switchTab(tab) {
      closeHelp();
      closeRunMenu();
      state.tab = tab;
      document.querySelectorAll('.nav-tab').forEach((el) => {
        const on = el.dataset.tab === tab;
        el.classList.toggle('active', on);
        el.setAttribute('aria-current', on ? 'page' : 'false');
      });
      if (state.overview) renderChrome();
      if (tab === 'signals') loadSignals();
      else renderTab();
    }

    function renderTab() {
      const root = document.getElementById('content');
      if (state.tab === 'opportunities') return renderOpportunities(root);
      if (state.tab === 'clusters') return renderClusters(root);
      if (state.tab === 'signals') return renderSignals(root);
      if (state.tab === 'sources') return renderSources(root);
      if (state.tab === 'watchlists') return renderWatchlists(root);
    }

    // ---------------- Tab 1: Opportunities (Master-Detail Tear-Sheet) ----------------
    function oppStatus(opp) {
      return (opp && opp.status) || 'active';
    }

    function getFilteredOpportunities() {
      const q = state.oppFilter.q.trim().toLowerCase();
      const mode = state.oppFilter.mode;
      return state.opportunities
        .map((opp, idx) => ({ opp, idx }))
        .filter(({ opp }) => {
          const st = oppStatus(opp);
          if (mode === 'quarantined') {
            if (st !== 'quarantined') return false;
          } else if (mode === 'dismissed') {
            if (st !== 'dismissed') return false;
          } else {
            // Hide quarantined & dismissed from primary views so the morning desk stays high-signal
            if (st === 'quarantined' || st === 'dismissed') return false;
            if (mode === 'shortlisted' && st !== 'shortlisted') return false;
            if (mode === 'strong' && opp.convictionScore < 75) return false;
            if (mode === 'low_crowding' && !isLowSaturation(opp)) return false;
          }
          if (q) {
            const hay = [opp.title, opp.businessType, opp.oneLiner, opp.targetCustomer, opp.problemThesis].join(' ').toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        });
    }

    async function setOpportunityTriage(id, status, dismissReason) {
      try {
        const res = await api('/api/opportunities/' + id + '/status', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status, dismissReason: dismissReason || null })
        });
        const idx = state.opportunities.findIndex((o) => o.id === id);
        if (idx >= 0 && res.opportunity) state.opportunities[idx] = res.opportunity;
        const label = status === 'shortlisted' ? 'Shortlisted opportunity.' : status === 'dismissed' ? 'Dismissed — future runs will learn to avoid similar angles.' : 'Restored opportunity to active feed.';
        toast(label);
        renderTab();
        // Refresh overview counts quietly
        api('/api/overview').then((ov) => { state.overview = ov; renderChrome(); }).catch(() => {});
      } catch (e) {
        toast('Could not update status: ' + e.message);
      }
    }

    function selectOpportunity(idx, shouldScrollMobile, revealRow) {
      state.selectedOppIdx = idx;
      state.showAllReceipts = false;
      state.promptVisible = false;
      const detailHost = document.getElementById('oppDetailHost');
      const railList = document.getElementById('oppRailList');
      if (detailHost && railList) {
        const filtered = getFilteredOpportunities();
        const activeEntry = filtered.find((x) => x.idx === idx) || null;
        if (railList.querySelectorAll) {
          railList.querySelectorAll('.rail-row').forEach((btn) => {
            const on = Number(btn.dataset.oppIdx) === idx;
            btn.classList.toggle('selected', on);
            btn.setAttribute('aria-pressed', String(on));
            if (on && revealRow && btn.scrollIntoView) btn.scrollIntoView({ block: 'nearest' });
          });
        }
        detailHost.innerHTML = buildOpportunityDetailHtml(activeEntry);
      } else {
        renderOpportunities(document.getElementById('content'));
      }
      if (shouldScrollMobile && window.innerWidth <= 1060) {
        const sheet = document.getElementById('activeDossier');
        if (sheet && sheet.scrollIntoView) sheet.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }

    function selectCluster(idx, shouldScrollMobile, revealRow) {
      state.selectedClusterIdx = idx;
      const detailHost = document.getElementById('clusterDetailHost');
      const railList = document.getElementById('clusterRailList');
      if (detailHost && railList) {
        const filtered = getFilteredClusters();
        const active = filtered.find((x) => x.idx === idx) || null;
        if (railList.querySelectorAll) {
          railList.querySelectorAll('.rail-row').forEach((btn) => {
            const on = Number(btn.dataset.clusterIdx) === idx;
            btn.classList.toggle('selected', on);
            btn.setAttribute('aria-pressed', String(on));
            if (on && revealRow && btn.scrollIntoView) btn.scrollIntoView({ block: 'nearest' });
          });
        }
        detailHost.innerHTML = buildClusterDetailHtml(active);
      } else {
        renderClusters(document.getElementById('content'));
      }
      if (shouldScrollMobile && window.innerWidth <= 1060) {
        const sheet = document.getElementById('activeCluster');
        if (sheet && sheet.scrollIntoView) sheet.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }

    function scrollToRail(railId) {
      const el = document.getElementById(railId);
      if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    function jumpToClusterById(clusterId) {
      state.clusterFilter.q = '';
      const foundIdx = state.clusters.findIndex((c) => c.id === clusterId);
      if (foundIdx >= 0) state.selectedClusterIdx = foundIdx;
      switchTab('clusters');
    }

    function jumpToOpportunityByIdx(oppIdx) {
      state.oppFilter = { q: '', mode: 'all' };
      state.selectedOppIdx = oppIdx;
      state.showAllReceipts = false;
      state.promptVisible = false;
      switchTab('opportunities');
    }

    function buildOpportunityRailRows(filtered, activeEntry) {
      if (!filtered.length) {
        return '<div style="padding:24px 12px;text-align:center;font-size:13px;color:var(--ink-muted)">No opportunities match your filter.<br/><button class="btn btn-sm" style="margin-top:10px" type="button" onclick="resetOppFilters()">Reset Filters</button></div>';
      }
      return filtered.map(({ opp, idx }, displayRank) => {
        const tone = scoreTone(opp.convictionScore);
        const selected = Boolean(activeEntry && activeEntry.idx === idx);
        const linkCount = (opp.evidenceLinks || []).length;
        const vecSet = [...new Set((opp.evidenceLinks || []).map((e) => e.vector))];
        const dots = vecSet.slice(0, 5).map((v) => '<span class="dot ' + (vectorInfo(v).tone || 'muted') + '" title="' + esc(vectorInfo(v).label) + '"></span>').join('');
        const isShort = oppStatus(opp) === 'shortlisted';
        const momentum = (opp.runsSeen || 1) > 1 ? ' · ' + opp.runsSeen + ' runs' : '';
        return '<button type="button" class="rail-row' + (selected ? ' selected' : '') + '" data-opp-idx="' + idx + '" aria-pressed="' + String(selected) + '" onclick="selectOpportunity(' + idx + ', true)">' +
          '<div class="rail-row-top">' +
            '<div class="rail-row-title"><span class="rail-rank">#' + (displayRank + 1) + '</span>' + (isShort ? '<span style="color:var(--ochre);margin-right:4px;vertical-align:-1px">' + ICONS.starFilled + '</span>' : '') + esc(opp.title) + '</div>' +
            '<div class="rail-score-box">' +
              '<span class="rail-score-num ' + tone + '">' + opp.convictionScore + '</span>' +
              '<span class="score-meter"><span class="score-meter-fill ' + tone + '" style="width:' + Math.min(100, Math.max(4, opp.convictionScore)) + '%"></span></span>' +
            '</div>' +
          '</div>' +
          '<div class="rail-row-meta">' +
            '<span class="rail-type">' + esc(opp.businessType) + '<span class="mono" style="font-size:11px">' + esc(momentum) + '</span></span>' +
            '<span class="rail-dots" title="' + linkCount + ' evidence receipt' + (linkCount === 1 ? '' : 's') + '" aria-label="' + linkCount + ' evidence receipt' + (linkCount === 1 ? '' : 's') + '">' + dots + '<span class="mono" style="margin-left:4px">' + linkCount + '</span></span>' +
          '</div>' +
        '</button>';
      }).join('');
    }

    function buildScorecardHtml(o) {
      if (!o.scorecard && !o.tarpitCheck) return '';
      const sc = o.scorecard;
      const axes = sc
        ? [
            { label: 'Pain & Freq', help: 'axis-pain', val: sc.painSeverity },
            { label: 'Money / WTP', help: 'axis-wtp', val: sc.wtpProof },
            { label: 'Why Now', help: 'axis-timing', val: sc.timingCatalyst },
            { label: 'Solo Fit', help: 'axis-solo', val: sc.soloFit },
            { label: 'Buyer Reach', help: 'axis-reach', val: sc.distributionClarity },
            { label: 'Anti-Tarpit', help: 'axis-tarpit', val: sc.antiTarpit }
          ]
        : [];
      const barsHtml = axes.map((a) => {
        const v = Math.max(0, Math.min(10, Number(a.val) || 0));
        const t = axisTone(v);
        return '<div class="axis-row">' +
          '<div class="axis-top">' +
            '<span class="axis-label">' + esc(a.label) + ' ' + helpBtn(a.help, a.label) + '</span>' +
            '<span class="axis-val ' + t + '">' + v.toFixed(1).replace(/\\.0$/, '') + '/10</span>' +
          '</div>' +
          '<div class="axis-track"><div class="axis-fill ' + t + '" style="width:' + Math.round(v * 10) + '%"></div></div>' +
        '</div>';
      }).join('');

      return '<div class="scorecard-band">' +
        '<div class="scorecard-head">' +
          '<span class="vector-coverage-label">6-Axis Critic Scorecard ' + helpBtn('scorecard-overview', '6-Axis Quality Scorecard') + '</span>' +
          ((o.runsSeen || 1) > 1 ? '<span class="tag forest mono">Seen in ' + o.runsSeen + ' runs</span>' : '') +
        '</div>' +
        (barsHtml ? '<div class="scorecard-grid">' + barsHtml + '</div>' : '') +
        (o.tarpitCheck
          ? '<div class="tarpit-line"><strong>YC Tarpit Check:</strong> <span>' + formatProse(o.tarpitCheck) + '</span> ' + helpBtn('tarpit-check', 'YC Tarpit Check') + '</div>'
          : '') +
      '</div>';
    }

    function buildOpportunityDetailHtml(activeEntry) {
      if (!activeEntry) {
        return '<div class="empty-state"><h3>No matching opportunity selected</h3><p>Clear your filter on the left to inspect ranked Opportunity Dossiers.</p></div>';
      }
      const o = activeEntry.opp;
      const idx = activeEntry.idx;
      const tone = scoreTone(o.convictionScore);
      const marketBadge = marketStateBadge(o);
      const st = oppStatus(o);
      const links = o.evidenceLinks || [];
      const vecCounts = {};
      links.forEach((e) => { vecCounts[e.vector] = (vecCounts[e.vector] || 0) + 1; });

      const vectorPillsHtml = ['pain_friction', 'willingness_to_pay', 'timing_trigger', 'capability_enabler', 'market_saturation'].map((vId) => {
        const info = vectorInfo(vId);
        const cnt = vecCounts[vId] || 0;
        return '<span class="tag ' + (cnt ? info.tone : 'vector-pill-dim') + '">' +
          '<span class="dot ' + (cnt ? info.tone : 'muted') + '"></span>' +
          esc(info.label) + ' <span class="mono">' + cnt + '</span> ' +
          helpBtn('vector-info', info.label, 'data-vector="' + esc(vId) + '"') +
        '</span>';
      }).join('');

      const shownLinks = state.showAllReceipts ? links : links.slice(0, 6);
      const receiptsHtml = shownLinks.map((e) => {
        const vi = vectorInfo(e.vector);
        const pm = pillarMeta(e.pillar);
        const url = safeUrl(e.url);
        return '<li class="receipt-row">' +
          '<span class="tag ' + vi.tone + '">' + esc(vi.label) + '</span>' +
          '<button type="button" class="tag tag-btn" data-pillar-filter="' + esc(e.pillar) + '" title="Filter Live Signals to ' + esc(pm.label) + '">' + esc(pm.shortLabel) + '</button>' +
          '<a class="receipt-link" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + esc(e.title) + '</a>' +
          '<span class="receipt-host">' + esc(hostOf(url)) + ' ' + ICONS.external + '</span>' +
        '</li>';
      }).join('');

      const hasCluster = state.clusters.some((c) => c.id === o.clusterId);
      const risksHtml = (o.devilsAdvocateRisks || []).length
        ? '<ul class="risk-list">' + o.devilsAdvocateRisks.map((r) => '<li>' + formatProse(r) + '</li>').join('') + '</ul>'
        : '';
      const competitorsHtml = (o.namedCompetitors || []).length
        ? '<div class="ledger-sub"><strong>Named incumbents / competitors:</strong> ' + o.namedCompetitors.map((c) => '<span class="tag" style="margin:2px 4px 2px 0">' + esc(c) + '</span>').join('') + '</div>'
        : '';

      const valSteps = o.validationPlan || [];
      const altWedges = o.alternativeWedges || [];
      const disclosuresHtml = (valSteps.length || altWedges.length)
        ? '<div class="disclosure-stack">' +
            (valSteps.length
              ? '<details class="disclosure-item">' +
                  '<summary><span>First 48-Hour Validation Plan (<span class="mono">' + valSteps.length + '</span> steps)</span><span class="disclosure-caret">' + ICONS.arrow + '</span></summary>' +
                  '<div class="disclosure-body">' +
                    valSteps.map((v, i) =>
                      '<div class="val-step"><strong>' + (i + 1) + '. ' + formatProse(v.step) + '</strong>' +
                      '<div class="val-meta"><strong>Where:</strong> ' + formatProse(v.channel) + (v.goal ? ' · <strong>Pass bar:</strong> ' + esc(v.goal) : '') + '</div></div>'
                    ).join('') +
                  '</div>' +
                '</details>'
              : '') +
            (altWedges.length
              ? '<details class="disclosure-item">' +
                  '<summary><span>Alternative Business Wedges Considered (<span class="mono">' + altWedges.length + '</span>)</span><span class="disclosure-caret">' + ICONS.arrow + '</span></summary>' +
                  '<div class="disclosure-body"><div class="wedge-alt-grid">' +
                    altWedges.map((w) =>
                      '<div class="wedge-alt-cell"><strong>' + esc(w.title) + ' <span class="tag cobalt" style="margin-left:4px">' + esc(w.businessType) + '</span></strong>' +
                      '<div>' + formatProse(w.angle) + '</div>' +
                      (w.mvp ? '<div style="margin-top:6px;font-size:12.5px;color:var(--ink-muted)"><strong>V1:</strong> ' + formatProse(w.mvp) + '</div>' : '') +
                      '</div>'
                    ).join('') +
                  '</div></div>' +
                '</details>'
              : '') +
          '</div>'
        : '';

      const triageStrip = (st === 'quarantined' || st === 'dismissed')
        ? '<div class="quarantine-strip">' +
            '<span><strong>' + (st === 'quarantined' ? 'Quarantined by Critic:' : 'Dismissed:') + '</strong> ' + esc(o.quarantineReason || o.dismissReason || 'Hidden from primary feed.') + '</span>' +
            '<button class="btn btn-sm" type="button" onclick="setOpportunityTriage(' + o.id + ', \\'active\\')">Restore to Active</button>' +
          '</div>'
        : '';

      return '<article class="tear-sheet" id="activeDossier">' +
        '<button type="button" class="btn btn-sm mobile-back" onclick="scrollToRail(\\'oppRail\\')">Back to ranked list</button>' +
        '<div class="sheet-head">' +
          '<div class="sheet-head-main">' +
            '<h2 class="sheet-title">' + esc(o.title) + '</h2>' +
            '<div class="sheet-meta-strip">' +
              '<span class="meta-unit"><span class="tag ' + tone + '"><span class="mono">' + o.convictionScore + '/100</span> · ' + scoreWord(o.convictionScore) + ' Conviction</span>' + helpBtn('dossier-conviction', 'Conviction Score', 'data-opp-idx="' + idx + '"') + '</span>' +
              '<span class="tag cobalt">' + esc(o.businessType) + '</span>' +
              '<span class="meta-unit"><span class="tag ' + marketBadge.tone + '">' + esc(marketBadge.text) + '</span>' + helpBtn('market-state', 'Market Landscape State') + '</span>' +
              '<span class="meta-unit"><span class="tag">' + (o.synthesisMode === 'llm' ? 'AI Synthesized' : '$0 Evidence Dossier') + '</span>' + helpBtn('synthesis-mode', 'Synthesis Mode') + '</span>' +
            '</div>' +
          '</div>' +
          '<div class="sheet-actions">' +
            '<button class="btn' + (st === 'shortlisted' ? ' btn-primary' : '') + '" type="button" onclick="setOpportunityTriage(' + o.id + ', \\'' + (st === 'shortlisted' ? 'active' : 'shortlisted') + '\\')" title="Save this opportunity to your Shortlist">' + (st === 'shortlisted' ? ICONS.starFilled + ' Shortlisted' : ICONS.star + ' Shortlist') + '</button>' +
            (st !== 'dismissed'
              ? '<button class="btn btn-danger-outline" type="button" onclick="setOpportunityTriage(' + o.id + ', \\'dismissed\\', \\'Not a fit\\')" title="Dismiss and teach future runs to avoid similar angles">' + ICONS.dismiss + ' Dismiss</button>'
              : '') +
            '<span class="meta-unit">' +
              '<button class="btn btn-primary" type="button" onclick="copyPrompt(' + idx + ')">' + ICONS.copy + ' Copy Prompt Pack</button>' +
              helpBtn('prompt-pack', 'AI Prompt Pack') +
            '</span>' +
            '<button class="btn" type="button" onclick="togglePromptPanel()">' + ICONS.code + ' ' + (state.promptVisible ? 'Hide Prompt' : 'Prompt') + '</button>' +
            (hasCluster ? '<button class="btn" type="button" onclick="jumpToClusterById(' + o.clusterId + ')">' + ICONS.layers + ' Cluster</button>' : '') +
          '</div>' +
        '</div>' +

        triageStrip +

        '<p class="sheet-verdict">' + formatProse(o.oneLiner) + '</p>' +

        '<div class="vector-coverage">' +
          '<span class="vector-coverage-label">Evidence Vector Coverage ' + helpBtn('vectors-overview', 'Signal Vectors') + '</span>' +
          '<div class="vector-pills">' + vectorPillsHtml + '</div>' +
        '</div>' +

        buildScorecardHtml(o) +

        '<div class="ledger-grid">' +
          '<section class="ledger-cell">' +
            '<div class="ledger-cell-head"><h3>Problem Thesis</h3>' + helpBtn('problem-thesis', 'Problem Thesis') + '</div>' +
            '<p class="ledger-body">' + formatProse(o.problemThesis) + '</p>' +
          '</section>' +
          '<section class="ledger-cell">' +
            '<div class="ledger-cell-head"><h3>Why Now / Catalyst</h3>' + helpBtn('why-now', 'Why Now Catalyst') + '</div>' +
            '<p class="ledger-body">' + formatProse(o.whyNowTrigger) + '</p>' +
          '</section>' +
          '<section class="ledger-cell">' +
            '<div class="ledger-cell-head"><h3>Willingness-to-Pay Proof</h3>' + helpBtn('wtp-proof', 'Willingness-to-Pay Proof') + '</div>' +
            '<p class="ledger-body">' + formatProse(o.willingnessToPayProof) + '</p>' +
          '</section>' +
          '<section class="ledger-cell">' +
            '<div class="ledger-cell-head"><h3>Target Customer &amp; Distribution</h3>' + helpBtn('target-customer', 'Target Customer and Distribution') + '</div>' +
            '<p class="ledger-body">' + formatProse(o.targetCustomer) + '</p>' +
            '<div class="ledger-sub"><strong>First 50 buyers channel:</strong> ' + formatProse(o.distributionChannel) + '</div>' +
          '</section>' +
          '<section class="ledger-cell">' +
            '<div class="ledger-cell-head"><h3>Proposed Wedge MVP</h3>' + helpBtn('wedge-mvp', 'Proposed Wedge MVP') + '</div>' +
            '<p class="ledger-body">' + formatProse(o.proposedWedgeMvp) + '</p>' +
            '<div class="ledger-sub"><strong>Monetization:</strong> ' + formatProse(o.monetizationModel) + '</div>' +
          '</section>' +
          '<section class="ledger-cell">' +
            '<div class="ledger-cell-head"><h3>Competition &amp; Devil’s Advocate Risks</h3>' + helpBtn('devils-advocate', 'Competition and Risks') + '</div>' +
            '<p class="ledger-body">' + formatProse(o.saturationCheck) + '</p>' +
            competitorsHtml +
            risksHtml +
          '</section>' +
        '</div>' +

        disclosuresHtml +

        '<section class="receipts-block">' +
          '<div class="section-head-row">' +
            '<h3 class="section-title">Verbatim Evidence Receipts (<span class="mono">' + links.length + '</span>) ' + helpBtn('evidence-receipts', 'Verbatim Evidence Receipts') + '</h3>' +
            (links.length > 6
              ? '<button class="btn btn-sm" type="button" onclick="toggleReceipts()">' + (state.showAllReceipts ? 'Show fewer' : 'Show all ' + links.length + ' receipts') + '</button>'
              : '') +
          '</div>' +
          (links.length
            ? '<ul class="receipt-list">' + receiptsHtml + '</ul>'
            : '<p class="ledger-body" style="color:var(--ink-muted)">No linked evidence URLs recorded for this dossier.</p>') +
        '</section>' +

        (state.promptVisible
          ? '<div class="prompt-panel">' +
              '<div class="prompt-panel-head">' +
                '<span>AI Strategist Prompt Pack — paste into Claude, ChatGPT, or Gemini</span>' +
                '<button class="btn btn-sm" type="button" onclick="copyPrompt(' + idx + ')">Copy Prompt</button>' +
              '</div>' +
              '<pre class="prompt-code">' + esc(o.promptPack) + '</pre>' +
            '</div>'
          : '') +
      '</article>';
    }

    function updateOpportunitiesContent() {
      const filtered = getFilteredOpportunities();
      if (filtered.length && !filtered.some((x) => x.idx === state.selectedOppIdx)) {
        state.selectedOppIdx = filtered[0].idx;
      }
      const activeEntry = filtered.find((x) => x.idx === state.selectedOppIdx) || filtered[0] || null;
      const visibleTotal = state.opportunities.filter((o) => { const s = oppStatus(o); return s !== 'quarantined' && s !== 'dismissed'; }).length;
      const quarCount = state.opportunities.filter((o) => oppStatus(o) === 'quarantined').length;
      const dismCount = state.opportunities.filter((o) => oppStatus(o) === 'dismissed').length;
      const denom = state.oppFilter.mode === 'quarantined' ? quarCount : state.oppFilter.mode === 'dismissed' ? dismCount : visibleTotal;
      const countEl = document.getElementById('oppRailCount');
      const listEl = document.getElementById('oppRailList');
      const detailEl = document.getElementById('oppDetailHost');
      if (countEl) countEl.textContent = filtered.length + ' of ' + denom;
      if (listEl) listEl.innerHTML = buildOpportunityRailRows(filtered, activeEntry);
      if (detailEl) detailEl.innerHTML = buildOpportunityDetailHtml(activeEntry);
      const pillsHost = document.getElementById('oppFilterPills');
      if (pillsHost && pillsHost.querySelectorAll) {
        pillsHost.querySelectorAll('.filter-pill').forEach((btn) => {
          btn.classList.toggle('active', btn.dataset.mode === state.oppFilter.mode);
        });
      }
    }

    function setOppMode(mode) {
      state.oppFilter.mode = mode;
      renderOpportunities(document.getElementById('content'));
    }

    function resetOppFilters() {
      state.oppFilter = { q: '', mode: 'all' };
      const inp = document.getElementById('oppSearch');
      if (inp) inp.value = '';
      updateOpportunitiesContent();
    }

    function onOppSearch(val) {
      state.oppFilter.q = val;
      updateOpportunitiesContent();
    }

    function toggleReceipts() {
      state.showAllReceipts = !state.showAllReceipts;
      const filtered = getFilteredOpportunities();
      const activeEntry = filtered.find((x) => x.idx === state.selectedOppIdx) || filtered[0] || null;
      const detailEl = document.getElementById('oppDetailHost');
      if (detailEl) detailEl.innerHTML = buildOpportunityDetailHtml(activeEntry);
      else renderTab();
    }

    function renderOpportunities(root) {
      if (!state.opportunities.length) {
        root.innerHTML =
          '<div class="empty-state">' +
            '<h3>No Opportunity Dossiers yet</h3>' +
            '<p>Run the pipeline to gather live signals across all 12 zero-cost pillars, audit coherent clusters, and vet your top business opportunities here.</p>' +
            '<button class="btn btn-primary" type="button" onclick="triggerRun(\\'pipeline\\')">Run Full Pipeline</button>' +
          '</div>';
        return;
      }

      const visibleTotal = state.opportunities.filter((o) => { const s = oppStatus(o); return s !== 'quarantined' && s !== 'dismissed'; }).length;
      const shortCount = state.opportunities.filter((o) => oppStatus(o) === 'shortlisted').length;
      const quarCount = state.opportunities.filter((o) => oppStatus(o) === 'quarantined').length;
      const dismCount = state.opportunities.filter((o) => oppStatus(o) === 'dismissed').length;

      const filtered = getFilteredOpportunities();
      if (filtered.length && !filtered.some((x) => x.idx === state.selectedOppIdx)) {
        state.selectedOppIdx = filtered[0].idx;
      }
      const activeEntry = filtered.find((x) => x.idx === state.selectedOppIdx) || filtered[0] || null;
      const denom = state.oppFilter.mode === 'quarantined' ? quarCount : state.oppFilter.mode === 'dismissed' ? dismCount : visibleTotal;

      root.innerHTML =
        '<div class="split-desk">' +
          '<aside class="index-rail" id="oppRail" aria-label="Ranked Opportunity Index">' +
            '<div class="rail-head">' +
              '<div class="rail-title-row">' +
                '<h2 class="rail-title">Vetted Opportunities ' + helpBtn('conviction', 'Opportunity Ranking and Conviction') + '</h2>' +
                '<span class="rail-count" id="oppRailCount">' + filtered.length + ' of ' + denom + '</span>' +
              '</div>' +
              '<input class="rail-search" id="oppSearch" type="search" aria-label="Filter opportunities" placeholder="Filter by topic, customer, model…" value="' + esc(state.oppFilter.q) + '" oninput="onOppSearch(this.value)" onsearch="onOppSearch(this.value)" />' +
              '<div class="rail-pills" id="oppFilterPills">' +
                '<button type="button" class="filter-pill' + (state.oppFilter.mode === 'all' ? ' active' : '') + '" data-mode="all" onclick="setOppMode(\\'all\\')">Active</button>' +
                '<button type="button" class="filter-pill' + (state.oppFilter.mode === 'strong' ? ' active' : '') + '" data-mode="strong" onclick="setOppMode(\\'strong\\')">Strong 75+</button>' +
                '<button type="button" class="filter-pill' + (state.oppFilter.mode === 'shortlisted' ? ' active' : '') + '" data-mode="shortlisted" onclick="setOppMode(\\'shortlisted\\')">Shortlisted' + (shortCount ? ' (' + shortCount + ')' : '') + '</button>' +
                '<button type="button" class="filter-pill' + (state.oppFilter.mode === 'low_crowding' ? ' active' : '') + '" data-mode="low_crowding" onclick="setOppMode(\\'low_crowding\\')">Open / Gap</button>' +
              '</div>' +
            '</div>' +
            '<div class="rail-list" id="oppRailList">' + buildOpportunityRailRows(filtered, activeEntry) + '</div>' +
            ((quarCount > 0 || dismCount > 0)
              ? '<div class="rail-foot">' +
                  (quarCount > 0
                    ? '<button type="button" class="rail-foot-btn' + (state.oppFilter.mode === 'quarantined' ? ' active' : '') + '" onclick="setOppMode(\\'' + (state.oppFilter.mode === 'quarantined' ? 'all' : 'quarantined') + '\\')">Quarantined (' + quarCount + ')</button>'
                    : '') +
                  (dismCount > 0
                    ? '<button type="button" class="rail-foot-btn' + (state.oppFilter.mode === 'dismissed' ? ' active' : '') + '" onclick="setOppMode(\\'' + (state.oppFilter.mode === 'dismissed' ? 'all' : 'dismissed') + '\\')">Dismissed (' + dismCount + ')</button>'
                    : '') +
                '</div>'
              : '') +
          '</aside>' +
          '<div id="oppDetailHost">' + buildOpportunityDetailHtml(activeEntry) + '</div>' +
        '</div>';
    }

    function copyPrompt(idx) {
      const o = state.opportunities[idx];
      if (!o) return;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(o.promptPack)
          .then(() => toast('Copied AI Prompt Pack — paste it into any LLM.'))
          .catch(() => fallbackCopy(o.promptPack));
      } else {
        fallbackCopy(o.promptPack);
      }
    }

    function fallbackCopy(text) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        toast('Copied AI Prompt Pack to clipboard.');
      } catch {
        toast('Unable to copy automatically — click View Prompt to copy manually.');
      }
      ta.remove();
    }

    function togglePromptPanel() {
      state.promptVisible = !state.promptVisible;
      const filtered = getFilteredOpportunities();
      const activeEntry = filtered.find((x) => x.idx === state.selectedOppIdx) || filtered[0] || null;
      const detailEl = document.getElementById('oppDetailHost');
      if (detailEl) detailEl.innerHTML = buildOpportunityDetailHtml(activeEntry);
      else renderTab();
    }

    // ---------------- Tab 2: Triangulated Clusters (Master-Detail) ----------------
    function getFilteredClusters() {
      const q = state.clusterFilter.q.trim().toLowerCase();
      return state.clusters
        .map((c, idx) => ({ c, idx }))
        .filter(({ c }) => {
          if (!q) return true;
          const hay = [c.title, c.themeSummary, (c.industries || []).join(' '), (c.topKeywords || []).join(' ')].join(' ').toLowerCase();
          return hay.includes(q);
        });
    }

    function buildClusterRailRows(filtered, active) {
      if (!filtered.length) {
        return '<div style="padding:24px 12px;text-align:center;font-size:13px;color:var(--ink-muted)">No clusters match “' + esc(state.clusterFilter.q) + '”.<br/><button class="btn btn-sm" style="margin-top:10px" type="button" onclick="resetClusterFilter()">Reset Filter</button></div>';
      }
      const maxScore = Math.max(100, ...state.clusters.map((x) => x.triangulationScore || 0));
      return filtered.map(({ c, idx }) => {
        const selected = Boolean(active && active.idx === idx);
        const pct = Math.min(100, Math.round(((c.triangulationScore || 0) / maxScore) * 100));
        const tone = c.pillarCount >= 2 && c.vectorCount >= 2 ? 'forest' : 'ochre';
        const dots = (c.vectors || []).map((v) => '<span class="dot ' + (vectorInfo(v).tone || 'muted') + '" title="' + esc(vectorInfo(v).label) + '"></span>').join('');
        return '<button type="button" class="rail-row' + (selected ? ' selected' : '') + '" data-cluster-idx="' + idx + '" aria-pressed="' + String(selected) + '" onclick="selectCluster(' + idx + ', true)">' +
          '<div class="rail-row-top">' +
            '<div class="rail-row-title"><span class="rail-rank">#' + (idx + 1) + '</span>' + esc(c.title) + '</div>' +
            '<div class="rail-score-box">' +
              '<span class="rail-score-num ' + tone + '">' + c.triangulationScore + '</span>' +
              '<span class="score-meter"><span class="score-meter-fill ' + tone + '" style="width:' + pct + '%"></span></span>' +
            '</div>' +
          '</div>' +
          '<div class="rail-row-meta">' +
            '<span class="rail-type">' + c.pillarCount + ' pillar' + (c.pillarCount === 1 ? '' : 's') + ' · ' + c.atomCount + ' signal' + (c.atomCount === 1 ? '' : 's') + '</span>' +
            '<span class="rail-dots">' + dots + '</span>' +
          '</div>' +
        '</button>';
      }).join('');
    }

    function buildClusterDetailHtml(active) {
      if (!active) {
        return '<div class="empty-state"><h3>No matching cluster</h3><p>Clear your cluster search filter to inspect all triangulated themes.</p></div>';
      }
      const c = active.c;
      const oppIdx = state.opportunities.findIndex((o) => o.clusterId === c.id);
      const atoms = c.atoms || [];
      return '<article class="tear-sheet" id="activeCluster">' +
        '<button type="button" class="btn btn-sm mobile-back" onclick="scrollToRail(\\'clusterRail\\')">Back to cluster list</button>' +
        '<div class="sheet-head">' +
          '<div class="sheet-head-main">' +
            '<h2 class="sheet-title">' + esc(c.title) + '</h2>' +
            '<div class="sheet-meta-strip">' +
              '<span class="meta-unit"><span class="tag forest">Triangulation <span class="mono">' + c.triangulationScore + '</span></span>' + helpBtn('cluster-score', 'Triangulation Score', 'data-cluster-idx="' + active.idx + '"') + '</span>' +
              (c.coherenceScore ? '<span class="meta-unit"><span class="tag ' + (c.coherenceScore >= 3.8 ? 'forest' : 'ochre') + '">Coherence <span class="mono">' + Number(c.coherenceScore).toFixed(1) + '/5</span></span>' + helpBtn('cluster-coherence', 'Cluster Coherence') + '</span>' : '') +
              '<span class="tag cobalt">' + c.pillarCount + ' Pillar' + (c.pillarCount === 1 ? '' : 's') + '</span>' +
              '<span class="tag ochre">' + c.vectorCount + ' Vector' + (c.vectorCount === 1 ? '' : 's') + '</span>' +
              '<span class="tag">' + c.atomCount + ' Signals</span>' +
            '</div>' +
          '</div>' +
          '<div class="sheet-actions">' +
            (oppIdx >= 0
              ? '<button class="btn btn-primary" type="button" onclick="jumpToOpportunityByIdx(' + oppIdx + ')">Open Dossier #' + (oppIdx + 1) + '</button>'
              : '<span class="tag">Not in top dossiers</span>') +
          '</div>' +
        '</div>' +

        '<p class="sheet-verdict">' + esc(c.themeSummary) + '</p>' +

        '<div class="vector-coverage">' +
          '<span class="vector-coverage-label">Converging Pillars &amp; Vectors ' + helpBtn('vectors-overview', 'Signal Vectors') + '</span>' +
          '<div class="vector-pills">' +
            (c.pillars || []).map((p) => {
              const pm = pillarMeta(p);
              return '<button type="button" class="tag tag-btn" data-pillar-filter="' + esc(p) + '">' + esc(pm.shortLabel) + '</button>';
            }).join('') +
            (c.vectors || []).map((v) => {
              const vi = vectorInfo(v);
              return '<span class="tag ' + vi.tone + '">' + esc(vi.label) + ' ' + helpBtn('vector-info', vi.label, 'data-vector="' + esc(v) + '"') + '</span>';
            }).join('') +
          '</div>' +
        '</div>' +

        ((c.topKeywords || []).length
          ? '<div style="margin-top:14px;display:flex;align-items:center;gap:6px;flex-wrap:wrap"><span style="font-size:12.5px;font-weight:700;color:var(--ink-muted)">Keywords:</span>' +
            c.topKeywords.slice(0, 8).map((k) => '<span class="tag mono" style="font-size:11.5px">' + esc(k) + '</span>').join('') +
            '</div>'
          : '') +

        '<section class="receipts-block">' +
          '<div class="section-head-row">' +
            '<h3 class="section-title">Member Signal Atoms (<span class="mono">' + atoms.length + '</span>) ' + helpBtn('signal-atoms', 'Signal Atoms') + '</h3>' +
          '</div>' +
          '<ul class="receipt-list">' +
            atoms.map((a) => {
              const vi = vectorInfo(a.signalVector);
              const url = safeUrl(a.sourceUrl);
              return '<li class="receipt-row">' +
                '<span class="tag ' + vi.tone + '">' + esc(vi.label) + '</span>' +
                '<span class="tag">' + esc(sourceName(a.source)) + '</span>' +
                '<div><a class="receipt-link" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + esc(a.summary) + '</a>' +
                (a.quoteEvidence ? '<div class="signal-quote">“' + esc(a.quoteEvidence) + '”</div>' : '') + '</div>' +
                '<span>' + renderUrgency(a.urgencyScore) + '</span>' +
              '</li>';
            }).join('') +
          '</ul>' +
        '</section>' +
      '</article>';
    }

    function updateClustersContent() {
      const filtered = getFilteredClusters();
      if (filtered.length && !filtered.some((x) => x.idx === state.selectedClusterIdx)) {
        state.selectedClusterIdx = filtered[0].idx;
      }
      const active = filtered.find((x) => x.idx === state.selectedClusterIdx) || filtered[0] || null;
      const countEl = document.getElementById('clusterRailCount');
      const listEl = document.getElementById('clusterRailList');
      const detailEl = document.getElementById('clusterDetailHost');
      if (countEl) countEl.textContent = filtered.length + ' of ' + state.clusters.length;
      if (listEl) listEl.innerHTML = buildClusterRailRows(filtered, active);
      if (detailEl) detailEl.innerHTML = buildClusterDetailHtml(active);
    }

    function onClusterSearch(val) {
      state.clusterFilter.q = val;
      updateClustersContent();
    }

    function resetClusterFilter() {
      state.clusterFilter.q = '';
      const inp = document.getElementById('clusterSearch');
      if (inp) inp.value = '';
      updateClustersContent();
    }

    function renderClusters(root) {
      if (!state.clusters.length) {
        root.innerHTML =
          '<div class="empty-state">' +
            '<h3>No Triangulated Clusters yet</h3>' +
            '<p>Run the pipeline or Re-Triangulate to group converging signals across the 12 pillars.</p>' +
            '<button class="btn btn-primary" type="button" onclick="triggerRun(\\'analyze\\')">Re-Triangulate</button>' +
          '</div>';
        return;
      }

      const filtered = getFilteredClusters();
      if (filtered.length && !filtered.some((x) => x.idx === state.selectedClusterIdx)) {
        state.selectedClusterIdx = filtered[0].idx;
      }
      const active = filtered.find((x) => x.idx === state.selectedClusterIdx) || filtered[0] || null;

      root.innerHTML =
        '<div class="split-desk">' +
          '<aside class="index-rail" id="clusterRail" aria-label="Triangulated Clusters Index">' +
            '<div class="rail-head">' +
              '<div class="rail-title-row">' +
                '<h2 class="rail-title">Triangulated Clusters ' + helpBtn('triangulation', 'Triangulation Score') + '</h2>' +
                '<span class="rail-count" id="clusterRailCount">' + filtered.length + ' of ' + state.clusters.length + '</span>' +
              '</div>' +
              '<input class="rail-search" id="clusterSearch" type="search" aria-label="Filter clusters" placeholder="Filter by keyword, industry…" value="' + esc(state.clusterFilter.q) + '" oninput="onClusterSearch(this.value)" onsearch="onClusterSearch(this.value)" />' +
            '</div>' +
            '<div class="rail-list" id="clusterRailList">' + buildClusterRailRows(filtered, active) + '</div>' +
          '</aside>' +
          '<div id="clusterDetailHost">' + buildClusterDetailHtml(active) + '</div>' +
        '</div>';
    }

    // ---------------- Tab 3: Live Signal Stream ----------------
    function toggleSignalRow(id) {
      if (state.expandedSignalIds.has(id)) state.expandedSignalIds.delete(id);
      else state.expandedSignalIds.add(id);
      renderTab();
    }

    function renderUrgency(score) {
      const n = Math.max(1, Math.min(5, Number(score) || 1));
      const cls = n >= 4 ? 'high' : n >= 3 ? 'mid' : 'low';
      let pips = '';
      for (let i = 1; i <= 5; i++) {
        pips += '<span class="u-pip' + (i <= n ? ' on ' + cls : '') + '"></span>';
      }
      return '<span class="urgency-bar" title="Urgency ' + n + ' out of 5"><span class="urgency-pips">' + pips + '</span><span class="mono" style="font-size:12px">' + n + '/5</span></span>';
    }

    function renderSignals(root) {
      const pillars = state.overview?.pillars || {};
      const activeChips = [];
      if (state.filters.pillar) {
        activeChips.push('<span>Pillar: <strong>' + esc(pillarMeta(state.filters.pillar).label) + '</strong></span>');
      }
      if (state.filters.vector) {
        activeChips.push('<span>Vector: <strong>' + esc(vectorInfo(state.filters.vector).label) + '</strong></span>');
      }
      if (state.filters.q) {
        activeChips.push('<span>Query: <strong>“' + esc(state.filters.q) + '”</strong></span>');
      }

      root.innerHTML =
        '<section class="view-panel">' +
          '<div class="view-toolbar">' +
            '<div>' +
              '<h2 class="view-toolbar-title">Live Signal Stream ' + helpBtn('signal-atoms', 'Signal Atoms') + '</h2>' +
              '<p class="view-toolbar-desc">Structured takeaways extracted across all 12 pillars. Click any row to inspect persona, incumbent, and keywords.</p>' +
            '</div>' +
            '<span class="tag mono">' + state.signals.length + ' shown</span>' +
          '</div>' +
          '<div class="filter-bar">' +
            '<select id="fPillar" aria-label="Filter by Context Pillar" onchange="state.filters.pillar=this.value;loadSignals()">' +
              '<option value="">All 12 Pillars</option>' +
              Object.entries(pillars).map(([id, m]) => '<option value="' + id + '"' + (state.filters.pillar === id ? ' selected' : '') + '>' + m.number + '. ' + esc(m.label) + '</option>').join('') +
            '</select>' +
            '<select id="fVector" aria-label="Filter by Signal Vector" onchange="state.filters.vector=this.value;loadSignals()">' +
              '<option value="">All 5 Signal Vectors</option>' +
              Object.entries(VECTOR_META).map(([v, m]) => '<option value="' + v + '"' + (state.filters.vector === v ? ' selected' : '') + '>' + esc(m.label) + '</option>').join('') +
            '</select>' +
            '<input id="fQ" type="search" aria-label="Search live signals" style="min-width:240px;flex:1 1 220px" placeholder="Search keyword, incumbent, pain…" value="' + esc(state.filters.q) + '" onkeydown="if(event.key===\\'Enter\\'){state.filters.q=this.value;loadSignals()}" onsearch="state.filters.q=this.value;loadSignals()" />' +
            '<button class="btn btn-primary" type="button" onclick="state.filters.q=document.getElementById(\\'fQ\\').value;loadSignals()">Search</button>' +
            '<button class="btn" type="button" onclick="state.filters={pillar:\\'\\',vector:\\'\\',q:\\'\\'};loadSignals()">Reset</button>' +
          '</div>' +
          (activeChips.length
            ? '<div class="active-chips"><span>Filtered by:</span> ' + activeChips.join(' · ') +
              ' <button class="btn btn-sm" style="margin-left:auto" type="button" onclick="state.filters={pillar:\\'\\',vector:\\'\\',q:\\'\\'};loadSignals()">Clear all</button></div>'
            : '') +
          '<div class="table-wrap">' +
            '<table class="ledger-table">' +
              '<thead><tr>' +
                '<th>Signal &amp; Verbatim Quote</th>' +
                '<th><span class="th-inner">Vector ' + helpBtn('vectors-overview', 'Signal Vectors') + '</span></th>' +
                '<th><span class="th-inner">Pillar &amp; Source ' + helpBtn('pillars-overview', 'Context Pillars') + '</span></th>' +
                '<th>Industry / Model</th>' +
                '<th><span class="th-inner">Urgency ' + helpBtn('urgency', 'Urgency Score') + '</span></th>' +
              '</tr></thead>' +
              '<tbody>' +
                (state.signals.length
                  ? state.signals.map((a) => {
                      const vi = vectorInfo(a.signalVector);
                      const pm = pillarMeta(a.pillar);
                      const open = state.expandedSignalIds.has(a.id);
                      const url = safeUrl(a.sourceUrl);
                      return '<tr class="clickable" onclick="if(!event.target.closest(\\'a,button\\'))toggleSignalRow(' + a.id + ')">' +
                        '<td>' +
                          '<div style="display:flex;align-items:baseline;justify-content:space-between;gap:10px">' +
                            '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer" style="font-weight:600">' + esc(a.summary) + '</a>' +
                            '<button type="button" class="btn btn-sm" style="height:24px;padding:0 7px;font-size:11.5px;flex:none" aria-expanded="' + String(open) + '" onclick="toggleSignalRow(' + a.id + ')">' + (open ? 'Less' : 'Details') + '</button>' +
                          '</div>' +
                          (a.quoteEvidence ? '<div class="signal-quote">“' + esc(a.quoteEvidence) + '”</div>' : '') +
                          (open
                            ? '<div class="signal-extra">' +
                                (a.jobToBeDone ? '<span><strong>Job:</strong> ' + esc(a.jobToBeDone) + '</span>' : '') +
                                (a.currentWorkaround && a.currentWorkaround !== 'None stated' ? '<span><strong>Workaround:</strong> ' + esc(a.currentWorkaround) + '</span>' : '') +
                                '<span><strong>Persona:</strong> ' + esc(a.personaIcp || 'General') + '</span>' +
                                '<span><strong>Buyer / Freq:</strong> ' + esc((a.buyerType || 'b2b_smb').replace(/_/g, ' ')) + ' · ' + esc(a.painFrequency || 'weekly') + '</span>' +
                                '<span><strong>Incumbent / Tool:</strong> ' + esc(a.incumbentOrTool || 'None') + '</span>' +
                                '<span><strong>Extraction:</strong> ' + esc(a.extractionMode === 'llm' ? 'LLM' : 'Heuristic ($0)') + '</span>' +
                                ((a.keywords || []).length ? '<span><strong>Keywords:</strong> ' + esc(a.keywords.join(', ')) + '</span>' : '') +
                              '</div>'
                            : '') +
                        '</td>' +
                        '<td><span class="tag ' + vi.tone + '">' + esc(vi.label) + '</span></td>' +
                        '<td><div>' + esc(pm.shortLabel) + '</div><div style="font-size:12px;color:var(--ink-muted);margin-top:2px">' + esc(sourceName(a.source)) + '</div></td>' +
                        '<td><div>' + esc(a.industry) + '</div><div style="font-size:12px;color:var(--ink-muted);margin-top:2px">' + esc(a.businessModelFit) + '</div></td>' +
                        '<td>' + renderUrgency(a.urgencyScore) + '</td>' +
                      '</tr>';
                    }).join('')
                  : '<tr><td colspan="5" style="text-align:center;color:var(--ink-muted);padding:36px">No signals match your current filters.</td></tr>') +
              '</tbody>' +
            '</table>' +
          '</div>' +
        '</section>';
    }

    // ---------------- Tab 4: Sources & Collectors ----------------
    function collectorStatusInfo(s) {
      if (s.enabled === false) {
        return { bucket: 'muted', label: 'Muted', tone: '' };
      }
      if (!s.configured) {
        return { bucket: 'needs_key', label: 'Needs Key', tone: 'ochre' };
      }
      const raw = s.lastRun ? s.lastRun.status : 'ready';
      if (raw === 'error') return { bucket: 'errors', label: 'Error', tone: 'rust' };
      if (raw === 'ok') return { bucket: 'ready', label: 'OK', tone: 'forest' };
      if (raw === 'skipped') return { bucket: 'ready', label: 'Skipped', tone: 'ochre' };
      return { bucket: 'ready', label: 'Ready', tone: 'cobalt' };
    }

    async function toggleCollectorEnabled(id, nextEnabled) {
      try {
        await api('/api/sources/' + encodeURIComponent(id), {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ enabled: nextEnabled })
        });
        toast((nextEnabled ? 'Enabled ' : 'Muted ') + id + '.');
        await refreshAll();
      } catch (e) {
        toast('Error: ' + e.message);
      }
    }

    function renderSources(root) {
      const pillars = state.overview?.pillars || {};
      const counts = { all: state.sources.length, ready: 0, needsKey: 0, errors: 0, muted: 0 };
      state.sources.forEach((s) => {
        const info = collectorStatusInfo(s);
        if (info.bucket === 'errors') counts.errors++;
        else if (info.bucket === 'needs_key') counts.needsKey++;
        else if (info.bucket === 'muted') counts.muted++;
        else counts.ready++;
      });

      const list = state.sources.filter((s) => {
        if (state.sourceFilter.pillar && s.pillar !== state.sourceFilter.pillar) return false;
        const info = collectorStatusInfo(s);
        if (state.sourceFilter.status === 'ready' && info.bucket !== 'ready') return false;
        if (state.sourceFilter.status === 'needs_key' && info.bucket !== 'needs_key') return false;
        if (state.sourceFilter.status === 'errors' && info.bucket !== 'errors') return false;
        if (state.sourceFilter.status === 'muted' && info.bucket !== 'muted') return false;
        return true;
      });

      root.innerHTML =
        '<section class="view-panel">' +
          '<div class="view-toolbar">' +
            '<div>' +
              '<h2 class="view-toolbar-title">Sources &amp; Collectors (12 Pillars) ' + helpBtn('pillars-overview', '12 Context Pillars') + '</h2>' +
              '<p class="view-toolbar-desc">Every collector feeding Signal Radar. Core collectors run at $0 with zero keys; mute noisy feeds or run any source on demand.</p>' +
            '</div>' +
            '<div class="rail-pills">' +
              '<button type="button" class="filter-pill' + (state.sourceFilter.status === 'all' ? ' active' : '') + '" onclick="state.sourceFilter.status=\\'all\\';renderTab()">All (' + counts.all + ')</button>' +
              '<button type="button" class="filter-pill' + (state.sourceFilter.status === 'ready' ? ' active' : '') + '" onclick="state.sourceFilter.status=\\'ready\\';renderTab()">Active (' + counts.ready + ')</button>' +
              '<button type="button" class="filter-pill' + (state.sourceFilter.status === 'muted' ? ' active' : '') + '" onclick="state.sourceFilter.status=\\'muted\\';renderTab()">Muted (' + counts.muted + ')</button>' +
              '<button type="button" class="filter-pill' + (state.sourceFilter.status === 'needs_key' ? ' active' : '') + '" onclick="state.sourceFilter.status=\\'needs_key\\';renderTab()">Needs Key (' + counts.needsKey + ')</button>' +
              '<button type="button" class="filter-pill' + (state.sourceFilter.status === 'errors' ? ' active' : '') + '" onclick="state.sourceFilter.status=\\'errors\\';renderTab()">Errors (' + counts.errors + ')</button>' +
            '</div>' +
          '</div>' +
          '<div class="filter-bar">' +
            '<select aria-label="Filter collectors by pillar" onchange="state.sourceFilter.pillar=this.value;renderTab()">' +
              '<option value="">All 12 Pillars</option>' +
              Object.entries(pillars).map(([id, m]) => '<option value="' + id + '"' + (state.sourceFilter.pillar === id ? ' selected' : '') + '>' + m.number + '. ' + esc(m.label) + '</option>').join('') +
            '</select>' +
            '<span class="mono" style="font-size:12px;color:var(--ink-muted);margin-left:auto">Showing ' + list.length + ' of ' + state.sources.length + ' collectors</span>' +
          '</div>' +
          '<div class="table-wrap">' +
            '<table class="ledger-table">' +
              '<thead><tr>' +
                '<th>Collector</th>' +
                '<th><span class="th-inner">Pillar ' + helpBtn('pillars-overview', 'Pillar') + '</span></th>' +
                '<th><span class="th-inner">Cost Tier ' + helpBtn('cost-tier', 'Cost Tier') + '</span></th>' +
                '<th><span class="th-inner">Status ' + helpBtn('collector-status', 'Collector Status') + '</span></th>' +
                '<th><span class="th-inner">Signal Yield ' + helpBtn('collector-yield', 'Collector Signal Yield') + '</span></th>' +
                '<th>Fetched / New</th>' +
                '<th style="text-align:right">Action</th>' +
              '</tr></thead>' +
              '<tbody>' +
                (list.length
                  ? list.map((s) => {
                      const pm = pillarMeta(s.pillar);
                      const tier = s.costTier === 'free_no_key'
                        ? '<span class="tag forest">$0 Zero-Key</span>'
                        : s.costTier === 'free_key'
                          ? '<span class="tag cobalt">$0 Free Key</span>'
                          : '<span class="tag ochre">Micro PAYG</span>';
                      const stInfo = collectorStatusInfo(s);
                      const envHint = !s.configured && (s.requiredEnv || []).length ? 'Set ' + s.requiredEnv.join(', ') + ' in .env / secrets' : '';
                      const isBusy = Boolean(trackedJobId);
                      const y = s.yieldStat;
                      const yieldPct = y && y.processedRaw > 0 ? Math.round((y.keptAtoms / y.processedRaw) * 100) : null;
                      const yieldHtml = yieldPct !== null
                        ? '<span class="mono" style="font-weight:600;color:' + (yieldPct >= 65 ? 'var(--forest)' : yieldPct >= 35 ? 'var(--ochre)' : 'var(--rust)') + '">' + yieldPct + '%</span><div style="font-size:11px;color:var(--ink-muted)">' + y.keptAtoms + '/' + y.processedRaw + ' kept</div>'
                        : '<span style="color:var(--ink-muted)">—</span>';
                      return '<tr>' +
                        '<td>' +
                          '<strong>' + esc(s.name) + '</strong>' +
                          '<div style="font-size:12.5px;color:var(--ink-2);margin-top:2px">' + esc(s.description) + '</div>' +
                          '<div style="font-size:12px;color:var(--ink-muted);margin-top:2px">' + esc(s.estimatedCostNote) + (envHint ? ' · <span class="mono">' + esc(envHint) + '</span>' : '') + '</div>' +
                        '</td>' +
                        '<td><button type="button" class="tag tag-btn" data-pillar-filter="' + esc(s.pillar) + '">' + pm.number + '. ' + esc(pm.shortLabel) + '</button></td>' +
                        '<td>' + tier + '</td>' +
                        '<td><span class="tag ' + stInfo.tone + '">' + esc(stInfo.label) + '</span>' + (s.lastRun?.message ? '<div style="font-size:12px;color:var(--ink-muted);margin-top:4px;max-width:30ch;overflow-wrap:anywhere;word-break:break-word">' + esc(s.lastRun.message) + '</div>' : '') + '</td>' +
                        '<td class="mono" style="font-size:12.5px;white-space:nowrap">' + yieldHtml + '</td>' +
                        '<td class="mono" style="font-size:12.5px;white-space:nowrap">' + (s.lastRun ? s.lastRun.fetched + ' / +' + s.lastRun.inserted + '<div style="font-size:11px;color:var(--ink-muted)">' + s.lastRun.durationMs + ' ms</div>' : '—') + '</td>' +
                        '<td style="text-align:right;white-space:nowrap">' +
                          '<button class="btn btn-sm" style="margin-right:6px" type="button" onclick="toggleCollectorEnabled(\\'' + esc(s.id) + '\\', ' + String(s.enabled === false) + ')">' + (s.enabled === false ? 'Enable' : 'Mute') + '</button>' +
                          '<button class="btn btn-sm" type="button" ' + (!s.configured || isBusy ? 'disabled ' : '') + 'title="' + esc(envHint || 'Run this collector now') + '" data-run-collector="' + esc(s.id) + '">' + ICONS.play + ' Run</button>' +
                        '</td>' +
                      '</tr>';
                    }).join('')
                  : '<tr><td colspan="7" style="text-align:center;color:var(--ink-muted);padding:32px">No collectors match this filter.</td></tr>') +
              '</tbody>' +
            '</table>' +
          '</div>' +
        '</section>';
    }

    // ---------------- Tab 5: Custom Watchlists & Idea Lens ----------------
    function updateWatchHint() {
      const sel = document.getElementById('wKind');
      const inp = document.getElementById('wTarget');
      const hint = document.getElementById('wHint');
      if (!sel || !inp || !hint) return;
      const meta = WATCH_KIND_META[sel.value] || WATCH_KIND_META.pricing_page;
      inp.placeholder = meta.placeholder;
      hint.textContent = meta.hint;
    }

    async function saveIdeaLensForm() {
      const builderMode = document.getElementById('lensBuilderMode').value;
      const maxMvpWeeks = Math.max(1, Math.min(26, Number(document.getElementById('lensMaxWeeks').value) || 4));
      const targetPriceBand = document.getElementById('lensPriceBand').value.trim() || '$29–$299/mo';
      const preferredModels = document.getElementById('lensModels').value.split(',').map((s) => s.trim()).filter(Boolean);
      const excludedDomains = document.getElementById('lensExcluded').value.split(',').map((s) => s.trim()).filter(Boolean);
      const customFocus = document.getElementById('lensFocus').value.trim();
      if (!preferredModels.length) return toast('Enter at least one preferred business model.');
      try {
        const res = await api('/api/idea-lens', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ builderMode, maxMvpWeeks, targetPriceBand, preferredModels, excludedDomains, customFocus })
        });
        state.ideaLens = res.lens;
        toast('Saved Founder Idea Lens — applies on next Analyze / Pipeline run.');
      } catch (e) {
        toast('Could not save Idea Lens: ' + e.message);
      }
    }

    function renderWatchlists(root) {
      const defaultMeta = WATCH_KIND_META.pricing_page;
      const lens = state.ideaLens || {
        builderMode: 'solo',
        maxMvpWeeks: 4,
        targetPriceBand: '$29–$299/mo',
        preferredModels: ['B2B Micro-SaaS', 'DevTool', 'Ecosystem Plugin', 'Data / Monitoring Tool', 'Productized Service'],
        excludedDomains: ['Enterprise banking / sovereign FX', 'Sports betting / gambling', 'Regulated clinical hardware'],
        customFocus: ''
      };

      root.innerHTML =
        '<section class="watch-form-card">' +
          '<h2 class="view-toolbar-title">Founder Idea Lens ' + helpBtn('idea-lens', 'Founder Idea Lens') + '</h2>' +
          '<p class="view-toolbar-desc">Tell the Synthesizer &amp; Adversarial Critic what kind of ideas fit your skills, timeline, and budget so irrelevant enterprise pitches get filtered out.</p>' +
          '<form onsubmit="event.preventDefault(); saveIdeaLensForm()">' +
            '<div class="lens-grid">' +
              '<div class="form-field">' +
                '<label for="lensBuilderMode">Builder Capacity</label>' +
                '<select id="lensBuilderMode">' +
                  '<option value="solo"' + (lens.builderMode === 'solo' ? ' selected' : '') + '>Solo Builder / Indie Founder</option>' +
                  '<option value="small_team"' + (lens.builderMode === 'small_team' ? ' selected' : '') + '>Small Team (2–5 people)</option>' +
                  '<option value="any"' + (lens.builderMode === 'any' ? ' selected' : '') + '>Any Scale (Broad Market)</option>' +
                '</select>' +
              '</div>' +
              '<div class="form-field">' +
                '<label for="lensMaxWeeks">Max MVP Build Time (weeks)</label>' +
                '<input id="lensMaxWeeks" type="text" inputmode="numeric" value="' + esc(String(lens.maxMvpWeeks || 4)) + '" required />' +
              '</div>' +
              '<div class="form-field">' +
                '<label for="lensPriceBand">Target Price Band</label>' +
                '<input id="lensPriceBand" type="text" value="' + esc(lens.targetPriceBand || '$29–$299/mo') + '" required />' +
              '</div>' +
              '<div class="form-field lens-span-full">' +
                '<label for="lensModels">Preferred Business Models (comma-separated)</label>' +
                '<input id="lensModels" type="text" value="' + esc((lens.preferredModels || []).join(', ')) + '" required />' +
              '</div>' +
              '<div class="form-field lens-span-full">' +
                '<label for="lensExcluded">Excluded / Avoid Domains (comma-separated)</label>' +
                '<input id="lensExcluded" type="text" value="' + esc((lens.excludedDomains || []).join(', ')) + '" />' +
              '</div>' +
              '<div class="form-field lens-span-full">' +
                '<label for="lensFocus">Optional Focus Note (skills, niches, or ecosystems you love)</label>' +
                '<input id="lensFocus" type="text" placeholder="e.g. TypeScript/Cloudflare builder, love Shopify/n8n/accounting automation" value="' + esc(lens.customFocus || '') + '" />' +
              '</div>' +
            '</div>' +
            '<div class="lens-actions">' +
              '<span class="form-hint" style="margin:0">Applies automatically to both the AI Synthesizer, YC Tarpit Critic, and copyable Prompt Packs.</span>' +
              '<button class="btn btn-primary" type="submit">Save Idea Lens</button>' +
            '</div>' +
          '</form>' +
        '</section>' +

        '<section class="watch-form-card">' +
          '<h2 class="view-toolbar-title">Add Custom Watch Target ' + helpBtn('watchlists-overview', 'Custom Watchlists') + '</h2>' +
          '<p class="view-toolbar-desc">Point Signal Radar at specific competitors, communities, or hiring boards to monitor on every collection run.</p>' +
          '<form class="watch-form-grid" onsubmit="event.preventDefault(); addWatch()">' +
            '<div class="form-field">' +
              '<label for="wKind">Source Type</label>' +
              '<select id="wKind" onchange="updateWatchHint()">' +
                '<option value="pricing_page">Pricing / Changelog Page (Structured Diff)</option>' +
                '<option value="subreddit">Subreddit ($0 Arctic Shift)</option>' +
                '<option value="discourse_forum">Discourse Forum URL ($0 .json)</option>' +
                '<option value="ats_company">Hiring Board (Greenhouse / Ashby / Lever)</option>' +
                '<option value="rss_feed">RSS / Atom Feed</option>' +
              '</select>' +
            '</div>' +
            '<div class="form-field">' +
              '<label for="wLabel">Display Label</label>' +
              '<input id="wLabel" type="text" placeholder="e.g. Linear Pricing or r/plumbing" required />' +
            '</div>' +
            '<div class="form-field">' +
              '<label for="wTarget">Target URL or Identifier</label>' +
              '<input id="wTarget" type="text" placeholder="' + esc(defaultMeta.placeholder) + '" required />' +
            '</div>' +
            '<button class="btn btn-primary" type="submit">Add Target</button>' +
          '</form>' +
          '<div class="form-hint" id="wHint">' + esc(defaultMeta.hint) + '</div>' +
        '</section>' +

        '<section class="view-panel">' +
          '<div class="view-toolbar">' +
            '<div>' +
              '<h3 class="view-toolbar-title">Active Watch Targets</h3>' +
            '</div>' +
            '<span class="tag mono">' + state.watchTargets.length + ' active</span>' +
          '</div>' +
          '<div class="table-wrap">' +
            '<table class="ledger-table">' +
              '<thead><tr><th>Type</th><th>Label</th><th>Target</th><th>Last Checked</th><th style="text-align:right">Action</th></tr></thead>' +
              '<tbody>' +
                (state.watchTargets.length
                  ? state.watchTargets.map((t) => {
                      const km = WATCH_KIND_META[t.kind] || { label: t.kind };
                      return '<tr>' +
                        '<td><span class="tag">' + esc(km.label) + '</span></td>' +
                        '<td><strong>' + esc(t.label) + '</strong></td>' +
                        '<td class="mono" style="font-size:12.5px;overflow-wrap:anywhere">' + esc(t.target) + '</td>' +
                        '<td style="font-size:12.5px;color:var(--ink-muted);white-space:nowrap">' + esc(fmtDate(t.lastCheckedAt)) + '</td>' +
                        '<td style="text-align:right"><button class="btn btn-sm btn-danger-outline" type="button" onclick="delWatch(' + t.id + ')">Remove</button></td>' +
                      '</tr>';
                    }).join('')
                  : '<tr><td colspan="5" style="text-align:center;color:var(--ink-muted);padding:32px">No custom targets yet—default watch targets populate automatically on your first collection run.</td></tr>') +
              '</tbody>' +
            '</table>' +
          '</div>' +
        '</section>';
    }

    async function addWatch() {
      const kind = document.getElementById('wKind').value;
      const label = document.getElementById('wLabel').value.trim();
      const target = document.getElementById('wTarget').value.trim();
      if (!label || !target) return toast('Enter both a label and a target.');
      try {
        await api('/api/watch-targets', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ kind, label, target })
        });
        toast('Added watch target “' + label + '”.');
        await refreshAll();
      } catch (e) {
        toast('Error: ' + e.message);
      }
    }

    async function delWatch(id) {
      try {
        await api('/api/watch-targets/' + id, { method: 'DELETE' });
        toast('Removed watch target.');
        await refreshAll();
      } catch (e) {
        toast('Error: ' + e.message);
      }
    }

    // ---------------- Background Jobs (202 Accepted + 2s Polling) ----------------
    const JOB_STEPS = {
      collect: ['collecting'],
      analyze: ['extracting', 'triangulating', 'synthesizing'],
      pipeline: ['collecting', 'extracting', 'triangulating', 'synthesizing'],
      cron_pipeline: ['collecting', 'extracting', 'triangulating', 'synthesizing']
    };
    const JOB_LABEL = {
      collect: 'Collecting live data',
      analyze: 'Re-triangulating & synthesizing',
      pipeline: 'Running full pipeline',
      cron_pipeline: 'Scheduled pipeline run'
    };
    const PHASE_HELP = {
      queued: 'starting job',
      collecting: 'fetching live feeds across active collectors',
      extracting: 'distilling raw items into structured signal atoms',
      triangulating: 'clustering converging signals across pillars',
      synthesizing: 'writing ranked Opportunity Dossiers & Prompt Packs'
    };
    const RUN_BUTTONS = ['btnCollect', 'btnAnalyze', 'btnPipeline', 'btnPipelineMenu'];
    let trackedJobId = null;
    let pollTimer = null;
    let elapsedTimer = null;
    let bannerHideTimer = null;

    function setRunButtons(disabled) {
      RUN_BUTTONS.forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.disabled = disabled;
      });
    }

    function fmtElapsed(fromIso, toIso) {
      const ms = Math.max(0, (toIso ? Date.parse(toIso) : Date.now()) - Date.parse(fromIso));
      const s = Math.floor(ms / 1000);
      return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
    }

    function renderJobBanner(job) {
      const banner = document.getElementById('jobBanner');
      if (!job) { banner.className = 'job-banner'; return; }
      clearTimeout(bannerHideTimer);
      const steps = JOB_STEPS[job.kind] || [];
      const activeIdx = job.status === 'completed' ? steps.length : steps.indexOf(job.phase);
      banner.className = 'job-banner show' + (job.status === 'completed' ? ' done' : job.status === 'failed' ? ' failed' : '');
      document.getElementById('jobIcon').innerHTML =
        job.status === 'completed' ? ICONS.check : job.status === 'failed' ? ICONS.alert : ICONS.spin;

      let text;
      if (job.status === 'running') {
        const desc = PHASE_HELP[job.phase] || job.phase;
        text = '<strong>' + esc(JOB_LABEL[job.kind] || job.kind) + '</strong> — ' + esc(desc) + '…';
      } else if (job.status === 'completed') {
        text = '<strong>' + esc(JOB_LABEL[job.kind] || job.kind) + ' finished.</strong> ' + esc(job.summary || '');
      } else {
        text = '<strong>' + esc(JOB_LABEL[job.kind] || job.kind) + ' failed.</strong> ' + esc(job.error || job.summary || 'Unknown error');
      }
      document.getElementById('jobText').innerHTML = text;
      document.getElementById('jobSteps').innerHTML = steps.map((st, i) => {
        const cls = job.status === 'completed' || i < activeIdx ? 'complete' : i === activeIdx && job.status === 'running' ? 'active' : '';
        return '<span class="job-step ' + cls + '">' + esc(st) + '</span>';
      }).join('');
      document.getElementById('jobElapsed').textContent = fmtElapsed(job.startedAt, job.finishedAt);
      const dismissBtn = document.getElementById('jobDismiss');
      if (dismissBtn) dismissBtn.style.display = job.status === 'running' ? 'none' : 'grid';
    }

    function stopPolling() {
      clearTimeout(pollTimer);
      clearInterval(elapsedTimer);
      pollTimer = null;
      elapsedTimer = null;
    }

    function trackJob(job) {
      trackedJobId = job.id;
      setRunButtons(true);
      renderJobBanner(job);
      stopPolling();
      let latest = job;
      elapsedTimer = setInterval(() => {
        document.getElementById('jobElapsed').textContent = fmtElapsed(latest.startedAt, null);
      }, 1000);
      const poll = async () => {
        try {
          const data = await api('/api/jobs/current');
          if (data.currentJob && data.currentJob.id === trackedJobId) {
            latest = data.currentJob;
            renderJobBanner(latest);
            pollTimer = setTimeout(poll, 2000);
            return;
          }
          if (data.currentJob) {
            trackJob(data.currentJob);
            return;
          }
          const finished = data.lastJob && data.lastJob.id === trackedJobId ? data.lastJob : null;
          onJobFinished(finished);
        } catch (e) {
          if (e.status === 401) { stopPolling(); toast(e.message); setRunButtons(false); return; }
          pollTimer = setTimeout(poll, 4000);
        }
      };
      pollTimer = setTimeout(poll, 2000);
    }

    async function onJobFinished(job) {
      stopPolling();
      trackedJobId = null;
      setRunButtons(false);
      if (job) {
        renderJobBanner(job);
        toast(job.status === 'completed' ? 'Finished: ' + (job.summary || job.kind) : 'Job failed: ' + (job.error || 'unknown error'));
        if (job.status === 'completed') {
          bannerHideTimer = setTimeout(() => renderJobBanner(null), 12000);
        }
      } else {
        renderJobBanner(null);
      }
      try { await refreshAll(); } catch (e) { toast('Refresh failed: ' + e.message); }
    }

    async function startJob(kind, body) {
      try {
        const res = await api('/api/run/' + kind, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body || {})
        });
        if (res.job && res.job.status === 'running') {
          trackJob(res.job);
          if (state.tab === 'sources') renderTab();
        } else if (res.job) {
          onJobFinished(res.job);
        }
      } catch (e) {
        if (e.status === 409 && e.data && e.data.job) {
          toast('A job is already running — showing its live progress.');
          trackJob(e.data.job);
          return;
        }
        toast('Error: ' + e.message);
      }
    }

    function runSingleCollector(id) {
      return startJob('collect', { collectorIds: [id] });
    }

    function triggerRun(kind) {
      return startJob(kind, {});
    }

    async function downloadExport() {
      try {
        const res = await fetch('/api/export/markdown?download=true', { credentials: 'same-origin' });
        if (!res.ok) throw new Error('Export failed (' + res.status + ')');
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'opportunities-' + new Date().toISOString().slice(0, 10) + '.md';
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        toast('Downloaded Markdown Opportunity Report.');
      } catch (e) {
        toast('Error: ' + e.message);
      }
    }

    async function resumeJobIfRunning() {
      try {
        const data = await api('/api/jobs/current');
        if (data.currentJob) trackJob(data.currentJob);
      } catch { /* non-fatal */ }
    }

    refreshAll();
    resumeJobIfRunning();
  </script>
</body>
</html>`;
}
