export function renderDashboardHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Signal Radar — 12-Pillar Product Ideation Engine</title>
  <style>
    :root {
      --bg: #0b0f17;
      --surface: #121826;
      --surface-2: #182133;
      --border: #243047;
      --text: #e6edf7;
      --muted: #93a4be;
      --accent: #10b981;
      --accent-soft: rgba(16, 185, 129, 0.14);
      --blue: #38bdf8;
      --amber: #f59e0b;
      --rose: #f43f5e;
      --violet: #a78bfa;
      --radius: 12px;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.5;
    }
    a { color: var(--blue); text-decoration: none; }
    a:hover { text-decoration: underline; }
    .container { max-width: 1360px; margin: 0 auto; padding: 20px 24px 64px; }
    header {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
      gap: 16px; padding-bottom: 18px; border-bottom: 1px solid var(--border); margin-bottom: 20px;
    }
    .brand { display: flex; align-items: center; gap: 12px; }
    .brand-icon {
      width: 40px; height: 40px; border-radius: 10px; background: var(--accent-soft);
      border: 1px solid rgba(16, 185, 129, 0.4); display: grid; place-items: center; font-size: 20px;
    }
    .brand h1 { margin: 0; font-size: 20px; letter-spacing: -0.02em; }
    .brand p { margin: 0; font-size: 13px; color: var(--muted); }
    .actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    button {
      cursor: pointer; border-radius: 8px; border: 1px solid var(--border);
      background: var(--surface-2); color: var(--text); padding: 9px 14px;
      font-size: 13px; font-weight: 600; transition: 0.15s ease;
    }
    button:hover:not(:disabled) { border-color: var(--accent); background: #1e293b; }
    button.primary { background: var(--accent); color: #052e16; border-color: var(--accent); }
    button.primary:hover:not(:disabled) { filter: brightness(1.08); background: var(--accent); }
    button:disabled { opacity: 0.55; cursor: not-allowed; }
    .pill {
      display: inline-flex; align-items: center; gap: 5px; font-size: 11px; font-weight: 600;
      padding: 3px 9px; border-radius: 999px; border: 1px solid var(--border); background: var(--surface-2);
    }
    .pill.emerald { color: #34d399; border-color: rgba(16,185,129,0.4); background: rgba(16,185,129,0.12); }
    .pill.blue { color: #7dd3fc; border-color: rgba(56,189,248,0.4); background: rgba(56,189,248,0.12); }
    .pill.amber { color: #fcd34d; border-color: rgba(245,158,11,0.4); background: rgba(245,158,11,0.12); }
    .pill.rose { color: #fda4af; border-color: rgba(244,63,94,0.4); background: rgba(244,63,94,0.12); }
    .pill.violet { color: #c4b5fd; border-color: rgba(167,139,250,0.4); background: rgba(167,139,250,0.12); }

    .kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; margin-bottom: 18px; }
    .kpi { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 14px 16px; }
    .kpi .label { font-size: 12px; color: var(--muted); }
    .kpi .val { font-size: 26px; font-weight: 700; margin-top: 2px; letter-spacing: -0.02em; }
    .kpi .sub { font-size: 11px; color: var(--muted); margin-top: 2px; }

    .pillar-strip { display: grid; grid-template-columns: repeat(auto-fill, minmax(185px, 1fr)); gap: 8px; margin-bottom: 20px; }
    .pillar-chip {
      background: var(--surface); border: 1px solid var(--border); border-radius: 9px;
      padding: 8px 11px; display: flex; justify-content: space-between; align-items: center; font-size: 12px;
      cursor: pointer; transition: 0.15s;
    }
    .pillar-chip:hover { border-color: var(--accent); }
    .pillar-chip .cnt { font-weight: 700; color: var(--accent); }

    .tabs { display: flex; gap: 6px; border-bottom: 1px solid var(--border); margin-bottom: 18px; flex-wrap: wrap; }
    .tab {
      background: transparent; border: none; border-bottom: 2px solid transparent; border-radius: 0;
      padding: 10px 14px; color: var(--muted); font-size: 13px; font-weight: 600;
    }
    .tab.active { color: var(--accent); border-bottom-color: var(--accent); }
    .tab:hover { color: var(--text); background: transparent; }

    .toast {
      position: fixed; bottom: 20px; right: 20px; background: #1e293b; border: 1px solid var(--accent);
      color: var(--text); padding: 11px 16px; border-radius: 10px; font-size: 13px; display: none; z-index: 99;
      box-shadow: 0 10px 30px rgba(0,0,0,0.45);
    }

    .card {
      background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius);
      padding: 18px; margin-bottom: 14px;
    }
    .card-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; margin-bottom: 10px; }
    .card h2, .card h3 { margin: 0; font-size: 16px; letter-spacing: -0.01em; }
    .meta-row { display: flex; flex-wrap: wrap; gap: 6px; margin: 8px 0 12px; }
    .grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 12px; }
    .field { background: var(--surface-2); border: 1px solid var(--border); border-radius: 9px; padding: 11px 13px; font-size: 13px; }
    .field strong { display: block; font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); margin-bottom: 4px; }
    .evidence-list { list-style: none; padding: 0; margin: 8px 0 0; display: grid; gap: 6px; }
    .evidence-list li {
      font-size: 12.5px; background: var(--surface-2); border: 1px solid var(--border);
      padding: 7px 10px; border-radius: 8px; display: flex; gap: 8px; align-items: center; flex-wrap: wrap;
    }
    .filters { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 14px; }
    input, select {
      background: var(--surface); border: 1px solid var(--border); color: var(--text);
      padding: 8px 11px; border-radius: 8px; font-size: 13px;
    }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { text-align: left; padding: 10px 11px; border-bottom: 1px solid var(--border); vertical-align: top; }
    th { color: var(--muted); font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; }
    pre.prompt-box {
      background: #070a10; border: 1px solid var(--border); border-radius: 8px; padding: 12px;
      font-size: 12px; white-space: pre-wrap; max-height: 280px; overflow: auto; color: #cbd5e1; margin-top: 10px;
    }
    .job-banner {
      display: none; align-items: center; gap: 12px; flex-wrap: wrap;
      background: var(--surface); border: 1px solid var(--border); border-left: 3px solid var(--blue);
      border-radius: var(--radius); padding: 11px 14px; margin-bottom: 16px; font-size: 13px;
    }
    .job-banner.show { display: flex; }
    .job-banner.done { border-left-color: var(--accent); }
    .job-banner.failed { border-left-color: var(--rose); }
    .job-banner .spinner {
      width: 14px; height: 14px; border-radius: 50%; border: 2px solid var(--border);
      border-top-color: var(--blue); animation: spin 0.9s linear infinite; flex: none;
    }
    .job-banner.done .spinner, .job-banner.failed .spinner { display: none; }
    .job-banner .steps { display: flex; gap: 6px; flex-wrap: wrap; }
    .job-banner .step { font-size: 11px; padding: 2px 8px; border-radius: 999px; border: 1px solid var(--border); color: var(--muted); }
    .job-banner .step.active { color: var(--blue); border-color: var(--blue); }
    .job-banner .step.complete { color: var(--accent); border-color: rgba(16, 185, 129, 0.5); }
    .job-banner .job-text { flex: 1 1 260px; min-width: 0; overflow-wrap: anywhere; }
    .job-banner .elapsed { color: var(--muted); font-variant-numeric: tabular-nums; }
    @keyframes spin { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { .job-banner .spinner { animation: none; } }
    .empty { text-align: center; padding: 48px 20px; color: var(--muted); background: var(--surface); border: 1px dashed var(--border); border-radius: var(--radius); }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <div class="brand">
        <div class="brand-icon">📡</div>
        <div>
          <h1>Signal Radar</h1>
          <p>12-Pillar Live Dynamic Context Aggregator & Cross-Vector Product Ideation Engine ($0 Core)</p>
        </div>
      </div>
      <div class="actions">
        <span id="llmBadge" class="pill violet">LLM: loading...</span>
        <button onclick="downloadExport()" title="Download latest Opportunity Dossiers as Markdown">⬇ Export .md</button>
        <button id="btnCollect" onclick="triggerRun('collect')">Collect Live Data</button>
        <button id="btnAnalyze" onclick="triggerRun('analyze')">Re-Triangulate</button>
        <button id="btnPipeline" class="primary" onclick="triggerRun('pipeline')">▶ Run Full Pipeline</button>
      </div>
    </header>

    <div id="jobBanner" class="job-banner" role="status" aria-live="polite">
      <div class="spinner" aria-hidden="true"></div>
      <div class="job-text" id="jobText"></div>
      <div class="steps" id="jobSteps"></div>
      <span class="elapsed" id="jobElapsed"></span>
    </div>

    <div id="kpiGrid" class="kpi-grid"></div>
    <div id="pillarStrip" class="pillar-strip"></div>

    <div class="tabs">
      <button class="tab active" data-tab="opportunities" onclick="switchTab('opportunities')">Opportunity Dossiers</button>
      <button class="tab" data-tab="clusters" onclick="switchTab('clusters')">Triangulated Clusters</button>
      <button class="tab" data-tab="signals" onclick="switchTab('signals')">Live Signal Stream</button>
      <button class="tab" data-tab="sources" onclick="switchTab('sources')">Sources & Collectors (12 Pillars)</button>
      <button class="tab" data-tab="watchlists" onclick="switchTab('watchlists')">Custom Watchlists</button>
    </div>

    <main id="content"></main>
  </div>
  <div id="toast" class="toast"></div>

  <script>
    const state = {
      tab: 'opportunities',
      overview: null,
      opportunities: [],
      clusters: [],
      signals: [],
      sources: [],
      watchTargets: [],
      filters: { pillar: '', vector: '', q: '' }
    };

    const VECTOR_COLOR = {
      pain_friction: 'rose',
      willingness_to_pay: 'emerald',
      timing_trigger: 'amber',
      capability_enabler: 'blue',
      market_saturation: 'violet'
    };

    function toast(msg) {
      const el = document.getElementById('toast');
      el.textContent = msg;
      el.style.display = 'block';
      clearTimeout(window.__t);
      window.__t = setTimeout(() => { el.style.display = 'none'; }, 3500);
    }

    function esc(s) {
      return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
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

    async function refreshAll() {
      const [overview, opps, clusters, sources, targets] = await Promise.all([
        api('/api/overview'),
        api('/api/opportunities?limit=30'),
        api('/api/clusters?limit=30&includeAtoms=true'),
        api('/api/sources'),
        api('/api/watch-targets')
      ]);
      state.overview = overview;
      state.opportunities = opps.opportunities || [];
      state.clusters = clusters.clusters || [];
      state.sources = sources.sources || [];
      state.watchTargets = targets.targets || [];
      renderHeader();
      if (state.tab === 'signals') await loadSignals();
      else renderTab();
    }

    async function loadSignals() {
      const params = new URLSearchParams();
      if (state.filters.pillar) params.set('pillar', state.filters.pillar);
      if (state.filters.vector) params.set('vector', state.filters.vector);
      if (state.filters.q) params.set('q', state.filters.q);
      params.set('limit', '150');
      const data = await api('/api/signals?' + params.toString());
      state.signals = data.atoms || [];
      renderTab();
    }

    function renderHeader() {
      const o = state.overview;
      if (!o) return;
      const llmEl = document.getElementById('llmBadge');
      llmEl.textContent = o.llm.enabled
        ? 'LLM: ' + o.llm.provider + ' (synth ' + o.llm.synthModel + ' · extract ' + (o.llm.extractEnabled ? o.llm.extractModel : 'heuristic $0') + ' · ≤' + o.llm.maxCallsPerRun + ' calls/run)'
        : '$0 Mode: Deterministic + Prompt Packs';

      document.getElementById('kpiGrid').innerHTML = [
        ['Raw Signals Ingested', o.totals.rawItems.toLocaleString(), o.totals.unprocessedRaw + ' queued'],
        ['Extracted Atoms', o.totals.signalAtoms.toLocaleString(), 'Structured across all industries'],
        ['Triangulated Clusters', o.totals.clusters.toLocaleString(), 'Multi-pillar convergence'],
        ['Opportunity Dossiers', o.totals.opportunities.toLocaleString(), 'Ranked by conviction'],
        ['Active Pillars', o.totals.activePillars + ' / 12', o.collectors.configured + ' / ' + o.collectors.total + ' collectors active']
      ].map(([l, v, s]) => '<div class="kpi"><div class="label">' + l + '</div><div class="val">' + v + '</div><div class="sub">' + s + '</div></div>').join('');

      const counts = Object.fromEntries((o.byPillar || []).map((x) => [x.pillar, x.count]));
      document.getElementById('pillarStrip').innerHTML = Object.entries(o.pillars).map(([id, meta]) =>
        '<div class="pillar-chip" onclick="filterByPillar(\\'' + id + '\\')">' +
          '<span>' + meta.number + '. ' + esc(meta.shortLabel) + '</span>' +
          '<span class="cnt">' + (counts[id] || 0) + '</span>' +
        '</div>'
      ).join('');
    }

    function filterByPillar(pillarId) {
      state.filters.pillar = pillarId;
      switchTab('signals');
    }

    function switchTab(tab) {
      state.tab = tab;
      document.querySelectorAll('.tab').forEach((el) => el.classList.toggle('active', el.dataset.tab === tab));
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

    function renderOpportunities(root) {
      if (!state.opportunities.length) {
        root.innerHTML = '<div class="empty"><h3>No opportunity dossiers yet</h3><p>Click <strong>▶ Run Full Pipeline</strong> to pull live data across all 12 zero-cost pillars and triangulate real business ideas.</p></div>';
        return;
      }
      root.innerHTML = state.opportunities.map((o, idx) => {
        const scoreClass = o.convictionScore >= 75 ? 'emerald' : o.convictionScore >= 55 ? 'amber' : 'blue';
        return '<div class="card">' +
          '<div class="card-head">' +
            '<div>' +
              '<h2>#' + (idx + 1) + ' ' + esc(o.title) + '</h2>' +
              '<div class="meta-row">' +
                '<span class="pill ' + scoreClass + '">Conviction ' + o.convictionScore + '/100</span>' +
                '<span class="pill blue">' + esc(o.businessType) + '</span>' +
                '<span class="pill">' + esc(o.synthesisMode === 'llm' ? 'AI Synthesized' : '$0 Evidence Dossier') + '</span>' +
              '</div>' +
            '</div>' +
            '<div class="actions">' +
              '<button onclick="copyPrompt(' + idx + ')">📋 Copy AI Prompt Pack</button>' +
              '<button onclick="togglePrompt(' + idx + ')">View Prompt</button>' +
            '</div>' +
          '</div>' +
          '<p style="margin:0 0 12px; color:#cbd5e1">' + esc(o.oneLiner) + '</p>' +
          '<div class="grid-2">' +
            '<div class="field"><strong>Problem Thesis</strong>' + esc(o.problemThesis) + '</div>' +
            '<div class="field"><strong>Why Now / Trigger</strong>' + esc(o.whyNowTrigger) + '</div>' +
            '<div class="field"><strong>Willingness-to-Pay Proof</strong>' + esc(o.willingnessToPayProof) + '</div>' +
            '<div class="field"><strong>Target Customer & Distribution</strong>' + esc(o.targetCustomer) + '<br/><span style="color:var(--muted)">Channel: ' + esc(o.distributionChannel) + '</span></div>' +
            '<div class="field"><strong>Proposed Wedge MVP & Monetization</strong>' + esc(o.proposedWedgeMvp) + '<br/><span style="color:var(--muted)">Pricing: ' + esc(o.monetizationModel) + '</span></div>' +
            '<div class="field"><strong>Saturation Check & Devil\\'s Advocate Risks</strong>' + esc(o.saturationCheck) + '<ul style="margin:6px 0 0 16px;padding:0">' + (o.devilsAdvocateRisks || []).map((r) => '<li>' + esc(r) + '</li>').join('') + '</ul></div>' +
          '</div>' +
          '<div style="margin-top:12px"><strong style="font-size:11px;color:var(--muted);text-transform:uppercase">Verbatim Evidence Receipts (' + (o.evidenceLinks || []).length + ')</strong>' +
            '<ul class="evidence-list">' +
              (o.evidenceLinks || []).map((e) =>
                '<li><span class="pill ' + (VECTOR_COLOR[e.vector] || '') + '">' + esc(e.vector) + '</span>' +
                '<span class="pill">' + esc(e.pillar) + '</span>' +
                '<a href="' + esc(e.url) + '" target="_blank" rel="noopener">' + esc(e.title) + '</a></li>'
              ).join('') +
            '</ul>' +
          '</div>' +
          '<pre id="prompt-' + idx + '" class="prompt-box" style="display:none">' + esc(o.promptPack) + '</pre>' +
        '</div>';
      }).join('');
    }

    function copyPrompt(idx) {
      const o = state.opportunities[idx];
      if (!o) return;
      navigator.clipboard.writeText(o.promptPack).then(() => toast('Copied triangulated Prompt Pack to clipboard! Paste into any LLM.'));
    }

    function togglePrompt(idx) {
      const el = document.getElementById('prompt-' + idx);
      if (el) el.style.display = el.style.display === 'none' ? 'block' : 'none';
    }

    function renderClusters(root) {
      if (!state.clusters.length) {
        root.innerHTML = '<div class="empty"><h3>No triangulated clusters yet</h3><p>Run the pipeline to cluster converging signals across pillars.</p></div>';
        return;
      }
      root.innerHTML = state.clusters.map((c) =>
        '<div class="card">' +
          '<div class="card-head">' +
            '<div><h3>' + esc(c.title) + '</h3><p style="margin:4px 0 0;font-size:13px;color:var(--muted)">' + esc(c.themeSummary) + '</p></div>' +
            '<span class="pill emerald">Score ' + c.triangulationScore + '</span>' +
          '</div>' +
          '<div class="meta-row">' +
            '<span class="pill blue">' + c.pillarCount + ' Pillars</span>' +
            '<span class="pill amber">' + c.vectorCount + ' Vectors</span>' +
            '<span class="pill">' + c.atomCount + ' Signals</span>' +
            (c.vectors || []).map((v) => '<span class="pill ' + (VECTOR_COLOR[v] || '') + '">' + esc(v) + '</span>').join('') +
            (c.topKeywords || []).slice(0, 6).map((k) => '<span class="pill">#' + esc(k) + '</span>').join('') +
          '</div>' +
          '<ul class="evidence-list">' +
            (c.atoms || []).slice(0, 8).map((a) =>
              '<li><span class="pill ' + (VECTOR_COLOR[a.signalVector] || '') + '">' + esc(a.signalVector) + '</span>' +
              '<span class="pill">' + esc(a.source) + '</span>' +
              '<a href="' + esc(a.sourceUrl) + '" target="_blank" rel="noopener">' + esc(a.summary) + '</a></li>'
            ).join('') +
          '</ul>' +
        '</div>'
      ).join('');
    }

    function renderSignals(root) {
      const pillars = state.overview?.pillars || {};
      root.innerHTML =
        '<div class="filters">' +
          '<select id="fPillar" onchange="state.filters.pillar=this.value;loadSignals()">' +
            '<option value="">All 12 Pillars</option>' +
            Object.entries(pillars).map(([id, m]) => '<option value="' + id + '"' + (state.filters.pillar === id ? ' selected' : '') + '>' + m.number + '. ' + esc(m.label) + '</option>').join('') +
          '</select>' +
          '<select id="fVector" onchange="state.filters.vector=this.value;loadSignals()">' +
            '<option value="">All Vectors</option>' +
            ['pain_friction','willingness_to_pay','timing_trigger','capability_enabler','market_saturation'].map((v) =>
              '<option value="' + v + '"' + (state.filters.vector === v ? ' selected' : '') + '>' + v + '</option>'
            ).join('') +
          '</select>' +
          '<input id="fQ" placeholder="Search keyword, incumbent, pain..." value="' + esc(state.filters.q) + '" onkeydown="if(event.key===\\'Enter\\'){state.filters.q=this.value;loadSignals()}" />' +
          '<button onclick="state.filters.q=document.getElementById(\\'fQ\\').value;loadSignals()">Search</button>' +
          '<button onclick="state.filters={pillar:\\'\\',vector:\\'\\',q:\\'\\'};loadSignals()">Reset</button>' +
        '</div>' +
        '<div class="card" style="padding:0;overflow:auto">' +
          '<table><thead><tr><th>Signal</th><th>Vector</th><th>Industry / Model</th><th>Source</th><th>Urgency</th></tr></thead><tbody>' +
            (state.signals.length ? state.signals.map((a) =>
              '<tr>' +
                '<td><a href="' + esc(a.sourceUrl) + '" target="_blank" rel="noopener"><strong>' + esc(a.summary) + '</strong></a><div style="font-size:12px;color:var(--muted);margin-top:3px">"' + esc(a.quoteEvidence) + '"</div></td>' +
                '<td><span class="pill ' + (VECTOR_COLOR[a.signalVector] || '') + '">' + esc(a.signalVector) + '</span></td>' +
                '<td><div>' + esc(a.industry) + '</div><div style="font-size:11px;color:var(--muted)">' + esc(a.businessModelFit) + '</div></td>' +
                '<td><span class="pill">' + esc(a.source) + '</span></td>' +
                '<td>' + a.urgencyScore + '/5</td>' +
              '</tr>'
            ).join('') : '<tr><td colspan="5" style="text-align:center;color:var(--muted);padding:28px">No matching signals.</td></tr>') +
          '</tbody></table>' +
        '</div>';
    }

    function renderSources(root) {
      root.innerHTML = '<div class="card" style="padding:0;overflow:auto"><table>' +
        '<thead><tr><th>Collector</th><th>Pillar</th><th>Cost Tier</th><th>Last Status</th><th>Fetched / New</th><th>Action</th></tr></thead><tbody>' +
        state.sources.map((s) => {
          const tierPill = s.costTier === 'free_no_key' ? '<span class="pill emerald">$0 Zero-Key</span>'
            : s.costTier === 'free_key' ? '<span class="pill blue">$0 Free Key</span>'
            : '<span class="pill amber">Micro PAYG ($1-$5)</span>';
          const status = s.lastRun ? s.lastRun.status : (s.configured ? 'ready' : 'needs key');
          const statusColor = status === 'ok' ? 'emerald' : status === 'error' ? 'rose' : status === 'skipped' || status === 'needs key' ? 'amber' : 'blue';
          return '<tr>' +
            '<td><strong>' + esc(s.name) + '</strong><div style="font-size:12px;color:var(--muted)">' + esc(s.description) + '</div><div style="font-size:11px;color:#64748b">' + esc(s.estimatedCostNote) + '</div></td>' +
            '<td><span class="pill">' + esc(s.pillar) + '</span></td>' +
            '<td>' + tierPill + '</td>' +
            '<td><span class="pill ' + statusColor + '">' + esc(status) + '</span>' + (s.lastRun?.message ? '<div style="font-size:11px;color:var(--muted);margin-top:3px">' + esc(s.lastRun.message) + '</div>' : '') + '</td>' +
            '<td>' + (s.lastRun ? s.lastRun.fetched + ' / +' + s.lastRun.inserted + ' (' + s.lastRun.durationMs + 'ms)' : '—') + '</td>' +
            '<td><button ' + (!s.configured ? 'disabled ' : '') + 'onclick="runSingleCollector(\\'' + s.id + '\\')">Run</button></td>' +
          '</tr>';
        }).join('') +
      '</tbody></table></div>';
    }

    function renderWatchlists(root) {
      root.innerHTML =
        '<div class="card">' +
          '<h3 style="margin-bottom:10px">Add Dynamic Watch Target</h3>' +
          '<div class="filters">' +
            '<select id="wKind">' +
              '<option value="pricing_page">Competitor Pricing / Changelog Page (Diff Monitor)</option>' +
              '<option value="subreddit">Subreddit (Arctic Shift $0)</option>' +
              '<option value="discourse_forum">Discourse Forum Base URL (.json $0)</option>' +
              '<option value="ats_company">ATS Company (greenhouse:slug | ashby:slug | lever:slug)</option>' +
            '</select>' +
            '<input id="wLabel" placeholder="Label (e.g. Stripe Pricing or r/plumbing)" />' +
            '<input id="wTarget" style="min-width:260px" placeholder="URL, subreddit name, or ats:slug" />' +
            '<button class="primary" onclick="addWatch()">+ Add Target</button>' +
          '</div>' +
        '</div>' +
        '<div class="card" style="padding:0;overflow:auto"><table>' +
          '<thead><tr><th>Type</th><th>Label</th><th>Target</th><th>Last Checked</th><th>Action</th></tr></thead><tbody>' +
          (state.watchTargets.length ? state.watchTargets.map((t) =>
            '<tr><td><span class="pill">' + esc(t.kind) + '</span></td><td>' + esc(t.label) + '</td><td>' + esc(t.target) + '</td><td>' + esc(t.lastCheckedAt || 'Not yet') + '</td><td><button onclick="delWatch(' + t.id + ')">Delete</button></td></tr>'
          ).join('') : '<tr><td colspan="5" style="text-align:center;color:var(--muted);padding:24px">Default watch targets populate automatically on your first collection run.</td></tr>') +
        '</tbody></table></div>';
    }

    async function addWatch() {
      const kind = document.getElementById('wKind').value;
      const label = document.getElementById('wLabel').value.trim();
      const target = document.getElementById('wTarget').value.trim();
      if (!label || !target) return toast('Enter both label and target');
      try {
        await api('/api/watch-targets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, label, target }) });
        toast('Added watch target!');
        refreshAll();
      } catch (e) {
        toast('Error: ' + e.message);
      }
    }

    async function delWatch(id) {
      try {
        await api('/api/watch-targets/' + id, { method: 'DELETE' });
        toast('Removed watch target');
        refreshAll();
      } catch (e) {
        toast('Error: ' + e.message);
      }
    }

    // ---------------------------------------------------------------------
    // Background jobs: POST returns 202 Accepted; poll /api/jobs/current every 2s
    // ---------------------------------------------------------------------
    const JOB_STEPS = {
      collect: ['collecting'],
      analyze: ['extracting', 'triangulating', 'synthesizing'],
      pipeline: ['collecting', 'extracting', 'triangulating', 'synthesizing'],
      cron_pipeline: ['collecting', 'extracting', 'triangulating', 'synthesizing']
    };
    const JOB_LABEL = {
      collect: 'Collecting live data',
      analyze: 'Re-triangulating',
      pipeline: 'Running full pipeline',
      cron_pipeline: 'Scheduled pipeline run'
    };
    const RUN_BUTTONS = ['btnCollect', 'btnAnalyze', 'btnPipeline'];
    let trackedJobId = null;
    let pollTimer = null;
    let elapsedTimer = null;
    let bannerHideTimer = null;

    function setRunButtons(disabled) {
      RUN_BUTTONS.forEach((id) => { const el = document.getElementById(id); if (el) el.disabled = disabled; });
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
      let text;
      if (job.status === 'running') {
        const phase = job.phase === 'queued' ? 'starting' : job.phase;
        text = '<strong>' + esc(JOB_LABEL[job.kind] || job.kind) + '</strong> — ' + esc(phase) + '…';
      } else if (job.status === 'completed') {
        text = '<strong>✓ ' + esc(JOB_LABEL[job.kind] || job.kind) + ' finished.</strong> ' + esc(job.summary || '');
      } else {
        text = '<strong>✕ ' + esc(JOB_LABEL[job.kind] || job.kind) + ' failed.</strong> ' + esc(job.error || job.summary || 'Unknown error');
      }
      document.getElementById('jobText').innerHTML = text;
      document.getElementById('jobSteps').innerHTML = steps.map((st, i) => {
        const cls = job.status === 'completed' || i < activeIdx ? 'complete' : i === activeIdx && job.status === 'running' ? 'active' : '';
        return '<span class="step ' + cls + '">' + esc(st) + '</span>';
      }).join('');
      document.getElementById('jobElapsed').textContent = fmtElapsed(job.startedAt, job.finishedAt);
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
            // A different job is running now (e.g. cron fired) — follow it
            trackJob(data.currentJob);
            return;
          }
          const finished = data.lastJob && data.lastJob.id === trackedJobId ? data.lastJob : null;
          onJobFinished(finished);
        } catch (e) {
          if (e.status === 401) { stopPolling(); toast(e.message); setRunButtons(false); return; }
          pollTimer = setTimeout(poll, 4000); // transient network blip: back off and keep trying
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
        toast(job.status === 'completed' ? 'Done: ' + (job.summary || job.kind) : 'Job failed: ' + (job.error || 'unknown error'));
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
        } else if (res.job) {
          onJobFinished(res.job);
        }
      } catch (e) {
        if (e.status === 409 && e.data && e.data.job) {
          toast('A job is already running — showing its progress');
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
        toast('Downloaded Markdown report!');
      } catch (e) {
        toast('Error: ' + e.message);
      }
    }

    async function resumeJobIfRunning() {
      try {
        const data = await api('/api/jobs/current');
        if (data.currentJob) trackJob(data.currentJob);
      } catch (e) { /* non-fatal */ }
    }

    refreshAll().catch((e) => toast('Load failed: ' + e.message));
    resumeJobIfRunning();
  </script>
</body>
</html>`;
}
