(function () {
  "use strict";

  const CFG = window.GSC_CONFIG || {
    appName: "GSCMCPExit",
    priceUsd: 15,
    proPreunlocked: false,
    buyUrl: "https://soldevtools.sell.app",
    unlockPrefix: "GSCMCP-PRO-",
    genAiHistoryStart: "2026-05-18"
  };

  const PRO_STORAGE_KEY = "gscmcpexit_pro_unlocked_v1";

  const SAMPLES = {
    claudeMcp: {
      workspaceName: "agency-claude-mcp",
      files: [
        {
          name: "claude_desktop_config.json",
          content: `{
  "mcpServers": {
    "google-search-console": {
      "url": "https://searchconsole.googleapis.com/mcp",
      "tools": ["sites_list", "query"]
    }
  }
}`
        }
      ]
    },
    genAiScript: {
      workspaceName: "seo-ai-overview-report",
      files: [
        {
          name: "report.py",
          content: `# Calls unofficial MCP endpoint and mixes up OAuth scope / query dimension
MCP_ENDPOINT = "https://searchconsole.googleapis.com/mcp"
OAUTH_SCOPES = ["GENERATIVE_AI"]

payload = {
    "startDate": "2026-01-01",
    "endDate": "2026-12-20",
    "scope": "GENERATIVE_AI",
    "dimensions": ["date", "query"],
    "metrics": ["clicks", "impressions", "ctr", "position"]
}
`
        }
      ]
    },
    localWrapper: {
      workspaceName: "clean-local-gsc-mcp",
      files: [
        {
          name: "mcp.json",
          content: `{
  "mcpServers": {
    "gsc-local": {
      "command": "npx",
      "args": ["-y", "@sonnivasquez/gsc-mcp"]
    }
  }
}`
        },
        {
          name: "query.json",
          content: `{
  "startDate": "2026-05-18",
  "endDate": "2026-12-20",
  "scope": "generativeAi",
  "dimensions": ["date", "page"]
}`
        }
      ]
    }
  };

  const state = {
    files: [],
    findings: [],
    portfolio: [],
    proUnlocked: Boolean(CFG.proPreunlocked)
  };

  function isPro() {
    if (CFG.proPreunlocked || state.proUnlocked) return true;
    try {
      return localStorage.getItem(PRO_STORAGE_KEY) === "1";
    } catch (_) {
      return false;
    }
  }

  function setProUnlocked(val) {
    state.proUnlocked = Boolean(val);
    try {
      if (val) localStorage.setItem(PRO_STORAGE_KEY, "1");
    } catch (_) {}
    renderProStatus();
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  async function extractZipFiles(arrayBuffer) {
    const view = new DataView(arrayBuffer);
    const bytes = new Uint8Array(arrayBuffer);
    const decoder = new TextDecoder("utf-8", { fatal: false });
    const out = [];
    let eocdOffset = -1;
    const minOff = Math.max(0, bytes.length - 65557);
    for (let i = bytes.length - 22; i >= minOff; i--) {
      if (view.getUint32(i, true) === 0x06054b50) {
        eocdOffset = i;
        break;
      }
    }
    if (eocdOffset < 0) return out;

    const totalEntries = view.getUint16(eocdOffset + 10, true);
    let cdOffset = view.getUint32(eocdOffset + 16, true);
    const textExt = /\.(json|py|js|mjs|ts|tsx|yaml|yml|toml|md|txt|sh|env|example)$/i;

    for (let i = 0; i < totalEntries && cdOffset + 46 <= bytes.length; i++) {
      if (view.getUint32(cdOffset, true) !== 0x02014b50) break;
      const method = view.getUint16(cdOffset + 10, true);
      const compSize = view.getUint32(cdOffset + 20, true);
      const nameLen = view.getUint16(cdOffset + 28, true);
      const extraLen = view.getUint16(cdOffset + 30, true);
      const commentLen = view.getUint16(cdOffset + 32, true);
      const localOffset = view.getUint32(cdOffset + 42, true);
      const name = decoder.decode(bytes.subarray(cdOffset + 46, cdOffset + 46 + nameLen));
      cdOffset += 46 + nameLen + extraLen + commentLen;

      if (name.endsWith("/") || !textExt.test(name) || compSize > 2_000_000) continue;
      if (localOffset + 30 > bytes.length || view.getUint32(localOffset, true) !== 0x04034b50) continue;

      const lNameLen = view.getUint16(localOffset + 26, true);
      const lExtraLen = view.getUint16(localOffset + 28, true);
      const dataStart = localOffset + 30 + lNameLen + lExtraLen;
      const slice = bytes.subarray(dataStart, dataStart + compSize);

      try {
        if (method === 0) {
          out.push({ name, content: decoder.decode(slice) });
        } else if (method === 8 && typeof DecompressionStream !== "undefined") {
          const ds = new DecompressionStream("deflate-raw");
          const writer = ds.writable.getWriter();
          writer.write(slice);
          writer.close();
          const buf = await new Response(ds.readable).arrayBuffer();
          out.push({ name, content: decoder.decode(new Uint8Array(buf)) });
        }
      } catch (_) {}
      if (out.length >= 250) break;
    }
    return out;
  }

  function findMatches(files, regex) {
    const hits = [];
    files.forEach((f) => {
      const lines = f.content.split(/\r?\n/);
      lines.forEach((line, idx) => {
        if (regex.test(line)) hits.push(`${f.name}:${idx + 1}`);
      });
    });
    return hits;
  }

  function analyzeWorkspace(workspaceName, files, pastedText) {
    const allFiles = files.slice();
    if (pastedText && pastedText.trim()) {
      allFiles.push({ name: "pasted-config.txt", content: pastedText });
    }
    const combined = allFiles.map((f) => f.content).join("\n");
    const findings = [];

    const unofficialEndpointHits = findMatches(allFiles, /searchconsole\.googleapis\.com\/mcp/i);
    const genAiUpperHits = findMatches(allFiles, /\bGENERATIVE_AI\b/);
    const genAiCamelHits = findMatches(allFiles, /\bgenerativeAi\b/);
    const oauthScopeMixup = /OAUTH_SCOPES[^\n]*GENERATIVE_AI|oauth[^\n]*GENERATIVE_AI/i.test(combined);
    const hasGenAi = genAiUpperHits.length > 0 || genAiCamelHits.length > 0;
    const localWrapperHits = findMatches(allFiles, /\b(mcp-gsc|suganthan-gsc-mcp|searchconsole-mcp|@sonnivasquez\/gsc-mcp)\b/i);

    if (unofficialEndpointHits.length) {
      findings.push({
        severity: "HIGH",
        area: "Unofficial searchconsole.googleapis.com/mcp Endpoint",
        refs: unofficialEndpointHits.slice(0, 5).join(", "),
        detail: "Config or code targets searchconsole.googleapis.com/mcp. John Mueller stated on 2026-12-24 (LinkedIn) that it is 'not an official MCP server yet' and 'I suspect it will be taken down again soon' (and on Bluesky: 'Yes, it will be taken down', no date given). A Dec 25 check noted it was still responding with read-only tools 'query' and 'sites_list', so do not rely on it for long-term integrations.",
        action: "Migrate to the standard Search Console API directly or switch to an existing local API-backed MCP wrapper (mcp-gsc, suganthan-gsc-mcp, chrishart0/searchconsole-mcp, or @sonnivasquez/gsc-mcp)."
      });
    }

    if (genAiUpperHits.length) {
      findings.push({
        severity: "MED",
        area: "MCP scope 'GENERATIVE_AI' vs Official API 'generativeAi'",
        refs: genAiUpperHits.slice(0, 5).join(", "),
        detail: "Detected MCP-style scope value 'GENERATIVE_AI'. In Google's official 2026-12-09 Search Console API update, the request parameter is \"scope\": \"generativeAi\" (camelCase), which returns clicks, impressions, and CTR for AI Overviews / AI Mode — and it is a request parameter, NOT an OAuth scope.",
        action: "Use request parameter \"scope\": \"generativeAi\" in searchAnalytics.query and keep your OAuth scope as https://www.googleapis.com/auth/webmasters.readonly."
      });
    }

    if (oauthScopeMixup) {
      findings.push({
        severity: "HIGH",
        area: "OAuth Scope Mix-up Detected",
        refs: "OAUTH_SCOPES",
        detail: "GENERATIVE_AI appears inside an OAuth scope list. 'generativeAi' is a Search Console API request parameter, NOT an OAuth scope.",
        action: "Restore standard OAuth scope (https://www.googleapis.com/auth/webmasters.readonly) and pass \"scope\": \"generativeAi\" in the POST request body."
      });
    }

    if (hasGenAi) {
      if (/dimensions[^\n]*(["']query["'])/i.test(combined) || /\b(position|avg_position)\b/i.test(combined)) {
        findings.push({
          severity: "MED",
          area: "Unsupported Generative AI Dimension / Metric",
          refs: "query / position",
          detail: "Detected 'query' dimension or 'position' metric alongside generative AI scope. Official Search Console generative AI data does NOT include average position or query-level breakdowns (only clicks, impressions, and CTR).",
          action: "Remove 'query' from dimensions and stop expecting average position when querying scope='generativeAi'."
        });
      }

      const dateMatches = [...combined.matchAll(/startDate["']?\s*[:=]\s*["'](\d{4}-\d{2}-\d{2})["']/gi)].map((m) => m[1]);
      const preHistory = dateMatches.filter((d) => d < "2026-05-18");
      if (preHistory.length) {
        findings.push({
          severity: "MED",
          area: "Start Date Earlier Than 2026-05-18 History Floor",
          refs: preHistory.join(", "),
          detail: `Detected startDate (${preHistory.join(", ")}) before 2026-05-18. Generative AI Search Console history starts on 2026-05-18.`,
          action: "Clamp generativeAi startDate to 2026-05-18 or later to avoid skewed period-over-period comparisons."
        });
      }
    }

    if (localWrapperHits.length && !unofficialEndpointHits.length) {
      findings.push({
        severity: "OK",
        area: "Local Search Console API MCP Wrapper Detected",
        refs: localWrapperHits.slice(0, 5).join(", "),
        detail: "Config already uses a local Search Console API-backed MCP wrapper rather than the unofficial searchconsole.googleapis.com/mcp endpoint.",
        action: "Verify your wrapper supports the 2026-12-09 request parameter scope='generativeAi' if you track AI Overviews / AI Mode."
      });
    }

    if (!findings.length) {
      findings.push({
        severity: "OK",
        area: "No Unofficial GSC MCP Endpoint Detected",
        refs: "—",
        detail: "No references to searchconsole.googleapis.com/mcp or GENERATIVE_AI schema issues were found in the scanned files.",
        action: "Check any other Claude Desktop, Cursor, or agent MCP configs across your team."
      });
    }

    return {
      workspaceName,
      findings,
      summary: {
        filesScanned: allFiles.length,
        high: findings.filter((f) => f.severity === "HIGH").length,
        med: findings.filter((f) => f.severity === "MED").length,
        usesUnofficial: unofficialEndpointHits.length > 0
      }
    };
  }

  function runCurrentAudit() {
    const name = (document.getElementById("workspaceName").value || "untitled-workspace").trim();
    const pasted = document.getElementById("pasteInput").value;
    const res = analyzeWorkspace(name, state.files, pasted);
    state.findings = res.findings;
    renderResults(res);
    return res;
  }

  function renderResults(res) {
    document.getElementById("kpiFiles").textContent = String(res.summary.filesScanned);
    document.getElementById("kpiHigh").textContent = String(res.summary.high);
    document.getElementById("kpiMed").textContent = String(res.summary.med);
    document.getElementById("kpiEndpoint").textContent = res.summary.usesUnofficial ? "Unofficial MCP Found" : "Clean / Local API";

    const tbody = document.getElementById("findingsBody");
    tbody.innerHTML = res.findings
      .map((f) => {
        const cls = f.severity === "HIGH" ? "high" : f.severity === "MED" ? "med" : f.severity === "OK" ? "ok" : "info";
        return `<tr>
          <td><span class="badge ${cls}">${escapeHtml(f.severity)}</span></td>
          <td><strong>${escapeHtml(f.area)}</strong><div class="muted" style="font-family:var(--mono);font-size:0.75rem;">${escapeHtml(f.refs)}</div></td>
          <td>${escapeHtml(f.detail)}</td>
          <td>${escapeHtml(f.action)}</td>
        </tr>`;
      })
      .join("");
  }

  function updatePayloadPreview() {
    const site = (document.getElementById("siteUrlInput").value || "https://example.com/").trim();
    let start = document.getElementById("startDateInput").value || "2026-05-18";
    const end = document.getElementById("endDateInput").value || "2026-12-26";
    const dim = document.getElementById("dimSelect").value;
    const warnEl = document.getElementById("dateFloorWarn");
    if (start < "2026-05-18") {
      warnEl.textContent = "Note: Generative AI history starts 2026-05-18; clamped in preview below.";
      start = "2026-05-18";
    } else {
      warnEl.textContent = "Valid range (>= 2026-05-18). Returns clicks, impressions, and CTR (no average position or query dimension).";
    }
    const body = {
      startDate: start,
      endDate: end,
      scope: "generativeAi",
      dimensions: dim === "date_page" ? ["date", "page"] : [dim]
    };
    const out =
      `# Official Search Console API (2026-12-09 update)\n` +
      `# OAuth scope stays: https://www.googleapis.com/auth/webmasters.readonly\n` +
      `# POST https://searchconsole.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site)}/searchAnalytics/query\n\n` +
      JSON.stringify(body, null, 2);
    document.getElementById("payloadPreview").textContent = out;
  }

  function renderFileList() {
    const el = document.getElementById("loadedFiles");
    if (!state.files.length) {
      el.textContent = "No local files loaded yet. Drop claude_desktop_config.json, mcp.json, scripts, or a repo .zip — or load a sample below.";
      return;
    }
    const preview = state.files.slice(0, 8).map((f) => f.name).join(", ");
    const extra = state.files.length > 8 ? ` (+${state.files.length - 8} more)` : "";
    el.textContent = `Loaded ${state.files.length} local file(s): ${preview}${extra}`;
  }

  function renderPortfolio() {
    const tbody = document.getElementById("portfolioBody");
    if (!state.portfolio.length) {
      tbody.innerHTML = '<tr><td colspan="5" class="muted">No workspaces saved yet. Click "Add Workspace to Portfolio" to track multiple configs offline.</td></tr>';
      return;
    }
    tbody.innerHTML = state.portfolio
      .map((item, idx) => `<tr>
        <td><strong>${escapeHtml(item.workspaceName)}</strong></td>
        <td>${item.summary.usesUnofficial ? '<span class="badge high">Unofficial /mcp</span>' : '<span class="badge ok">Clean / Local</span>'}</td>
        <td><span class="badge high">${item.summary.high} High</span> <span class="badge med">${item.summary.med} Med</span></td>
        <td>${item.summary.filesScanned} file(s)</td>
        <td><button type="button" data-del="${idx}">Remove</button></td>
      </tr>`)
      .join("");
    tbody.querySelectorAll("button[data-del]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.portfolio.splice(parseInt(btn.getAttribute("data-del"), 10), 1);
        renderPortfolio();
      });
    });
  }

  function renderProStatus() {
    const badge = document.getElementById("proStatusBadge");
    const proBtn = document.getElementById("buyProBtn");
    const unlockRow = document.getElementById("unlockRow");
    if (isPro()) {
      badge.textContent = "PRO UNLOCKED (Offline Edition)";
      badge.className = "pill ok";
      if (proBtn) proBtn.style.display = "none";
      if (unlockRow) unlockRow.style.display = "none";
    } else {
      badge.textContent = `Free Tier • Pro $${CFG.priceUsd} One-Time`;
      badge.className = "pill warn";
      if (proBtn) {
        proBtn.href = CFG.buyUrl || "https://soldevtools.sell.app";
        proBtn.textContent = `Get Pro Offline Bundle ($${CFG.priceUsd})`;
      }
    }
  }

  function downloadFile(filename, content, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function csvCell(v) {
    return '"' + String(v == null ? "" : v).replace(/"/g, '""') + '"';
  }

  function exportCsv(fullPortfolio) {
    if (fullPortfolio && !isPro()) {
      alert(`Full multi-workspace CSV export is included in GSCMCPExit Pro ($${CFG.priceUsd} one-time offline bundle). Free tier exports up to 5 findings for the current workspace.`);
      return;
    }
    const rows = [["Workspace", "Severity", "Area", "Refs", "Finding & Action"]];
    const list = fullPortfolio ? (state.portfolio.length ? state.portfolio : [runCurrentAudit()]) : [runCurrentAudit()];
    list.forEach((entry) => {
      const items = fullPortfolio ? entry.findings : entry.findings.slice(0, 5);
      items.forEach((f) => {
        rows.push([entry.workspaceName, f.severity, f.area, f.refs, `${f.detail} | Next: ${f.action}`]);
      });
    });
    const csv = rows.map((r) => r.map(csvCell).join(",")).join("\n") + "\n";
    downloadFile(fullPortfolio ? "gscmcpexit-portfolio-audit.csv" : "gscmcpexit-free-findings.csv", csv, "text/csv;charset=utf-8");
  }

  function exportMarkdownBrief() {
    if (!isPro()) {
      alert(`Migration Markdown Brief is included in GSCMCPExit Pro ($${CFG.priceUsd} one-time offline bundle).`);
      return;
    }
    const list = state.portfolio.length ? state.portfolio : [runCurrentAudit()];
    const lines = [
      "# GSCMCPExit Migration Brief",
      "",
      "## Verified Facts",
      "- `searchconsole.googleapis.com/mcp`: John Mueller (2026-12-24 LinkedIn) stated it is 'not an official MCP server yet' and 'I suspect it will be taken down again soon' (Bluesky: 'Yes, it will be taken down', no takedown date published; Dec 25 check noted it still responded with `query` and `sites_list`).",
      "- Official 2026-12-09 Search Console API update: pass request parameter `\"scope\": \"generativeAi\"` (NOT an OAuth scope) for AI Overviews / AI Mode clicks, impressions, and CTR. No average position or query-level breakdown; history begins `2026-05-18`.",
      "- Existing local Search Console API MCP wrappers: `mcp-gsc`, `suganthan-gsc-mcp`, `chrishart0/searchconsole-mcp`, `@sonnivasquez/gsc-mcp`.",
      ""
    ];
    list.forEach((entry) => {
      lines.push(`## ${entry.workspaceName}`);
      entry.findings.forEach((f) => {
        lines.push(`- **[${f.severity}] ${f.area}** (\`${f.refs}\`): ${f.detail} — *Action:* ${f.action}`);
      });
      lines.push("");
    });
    downloadFile("gscmcpexit-migration-brief.md", lines.join("\n"), "text/markdown;charset=utf-8");
  }

  function loadSample(key) {
    const s = SAMPLES[key];
    if (!s) return;
    document.getElementById("workspaceName").value = s.workspaceName;
    document.getElementById("pasteInput").value = "";
    state.files = s.files.slice();
    renderFileList();
    runCurrentAudit();
  }

  async function handleFileInput(fileList) {
    const added = [];
    for (const file of fileList) {
      if (file.name.toLowerCase().endsWith(".zip")) {
        const buf = await file.arrayBuffer();
        const extracted = await extractZipFiles(buf);
        extracted.forEach((x) => added.push(x));
      } else {
        const text = await file.text();
        added.push({ name: file.name, content: text });
      }
    }
    state.files = added;
    renderFileList();
    runCurrentAudit();
  }

  function init() {
    renderProStatus();
    renderPortfolio();
    updatePayloadPreview();

    const dropzone = document.getElementById("dropzone");
    const fileInput = document.getElementById("fileInput");
    dropzone.addEventListener("click", () => fileInput.click());
    dropzone.addEventListener("dragover", (e) => { e.preventDefault(); dropzone.classList.add("dragover"); });
    dropzone.addEventListener("dragleave", () => dropzone.classList.remove("dragover"));
    dropzone.addEventListener("drop", (e) => {
      e.preventDefault();
      dropzone.classList.remove("dragover");
      if (e.dataTransfer.files && e.dataTransfer.files.length) handleFileInput(e.dataTransfer.files);
    });
    fileInput.addEventListener("change", (e) => {
      if (e.target.files && e.target.files.length) handleFileInput(e.target.files);
    });

    document.getElementById("runAuditBtn").addEventListener("click", runCurrentAudit);
    document.getElementById("clearFilesBtn").addEventListener("click", () => {
      state.files = [];
      document.getElementById("pasteInput").value = "";
      renderFileList();
      runCurrentAudit();
    });
    document.getElementById("addPortfolioBtn").addEventListener("click", () => {
      const res = runCurrentAudit();
      state.portfolio.push(res);
      renderPortfolio();
    });
    document.querySelectorAll("button[data-sample]").forEach((btn) => {
      btn.addEventListener("click", () => loadSample(btn.getAttribute("data-sample")));
    });

    ["siteUrlInput", "startDateInput", "endDateInput", "dimSelect"].forEach((id) => {
      document.getElementById(id).addEventListener("input", updatePayloadPreview);
      document.getElementById(id).addEventListener("change", updatePayloadPreview);
    });

    document.getElementById("copyPayloadBtn").addEventListener("click", () => {
      const code = document.getElementById("payloadPreview").textContent;
      if (navigator.clipboard) navigator.clipboard.writeText(code).catch(() => {});
      const btn = document.getElementById("copyPayloadBtn");
      btn.textContent = "Copied!";
      setTimeout(() => { btn.textContent = "Copy Official API Payload"; }, 1400);
    });

    document.getElementById("exportFreeCsvBtn").addEventListener("click", () => exportCsv(false));
    document.getElementById("exportProCsvBtn").addEventListener("click", () => exportCsv(true));
    document.getElementById("exportMdBtn").addEventListener("click", exportMarkdownBrief);

    document.getElementById("unlockProBtn").addEventListener("click", () => {
      const code = (document.getElementById("proCodeInput").value || "").trim().toUpperCase();
      if (code.startsWith(CFG.unlockPrefix || "GSCMCP-PRO-") && code.length >= 15) {
        setProUnlocked(true);
      } else {
        alert("Enter a valid GSCMCPExit Pro unlock code (format: GSCMCP-PRO-XXXX).");
      }
    });

    loadSample("genAiScript");
  }

  document.addEventListener("DOMContentLoaded", init);
})();
