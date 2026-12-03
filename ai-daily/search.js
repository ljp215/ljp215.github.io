import { SEARCH_SECTION_LABELS, searchIndex, tokenizeSearchText } from "./search-runtime.js";

const form = document.querySelector("[data-search-form]");
const input = document.querySelector("[data-search-input]");
const status = document.querySelector("[data-search-status]");
const resultsRoot = document.querySelector("[data-search-results]");
const filtersRoot = document.querySelector("[data-search-filters]");
const controlsRow = document.querySelector("[data-search-controls]");
const sortRoot = document.querySelector("[data-search-sort]");
const discoveryRoot = document.querySelector("[data-search-discovery]");

let index = null;
let activeSection = "all";
let sortMode = "relevance";
let debounceTimer = null;

initialize();

async function initialize() {
  const params = new URLSearchParams(location.search);
  const query = params.get("q") || "";
  input.value = query;
  form.addEventListener("submit", handleSubmit);
  input.addEventListener("input", handleLiveInput);
  filtersRoot.addEventListener("click", handleFilterClick);
  sortRoot?.addEventListener("click", handleSortClick);
  discoveryRoot?.addEventListener("click", handleDiscoveryClick);

  try {
    index = await fetchIndex();
  } catch (error) {
    console.error(error);
    status.textContent = "搜索索引加载失败，请稍后重试。";
    return;
  }

  if (query.trim()) {
    await runSearch(query);
  } else {
    renderDiscovery(index);
  }
}

function handleSubmit(event) {
  event.preventDefault();
  window.clearTimeout(debounceTimer);
  const query = input.value.trim();
  syncUrlQuery(query);
  activeSection = "all";
  runSearch(query);
}

function handleLiveInput() {
  window.clearTimeout(debounceTimer);
  const query = input.value.trim();
  debounceTimer = window.setTimeout(() => {
    syncUrlQuery(query);
    if (!query) {
      activeSection = "all";
      runSearch("");
      return;
    }
    runSearch(query);
  }, 180);
}

function syncUrlQuery(query) {
  const url = new URL(location.href);
  if (query) url.searchParams.set("q", query);
  else url.searchParams.delete("q");
  history.replaceState(null, "", url);
}

function handleFilterClick(event) {
  const button = event.target.closest("[data-search-section]");
  if (!button || !input.value.trim()) return;
  activeSection = button.dataset.searchSection;
  renderQuery(input.value);
}

function handleSortClick(event) {
  const button = event.target.closest("[data-sort-mode]");
  if (!button || !input.value.trim()) return;
  sortMode = button.dataset.sortMode === "newest" ? "newest" : "relevance";
  updateSortState();
  renderQuery(input.value);
}

function handleDiscoveryClick(event) {
  const chip = event.target.closest("[data-discovery-query]");
  if (!chip) return;
  const query = chip.dataset.discoveryQuery || "";
  input.value = query;
  syncUrlQuery(query);
  activeSection = "all";
  runSearch(query);
  input.focus();
}

async function runSearch(query) {
  const clean = query.trim();
  if (!clean) {
    resultsRoot.replaceChildren();
    filtersRoot.hidden = true;
    if (controlsRow) controlsRow.hidden = true;
    if (index) renderDiscovery(index);
    else status.textContent = "";
    return;
  }

  if (discoveryRoot) discoveryRoot.replaceChildren();
  status.textContent = "正在检索…";
  try {
    index ||= await fetchIndex();
    if (controlsRow) controlsRow.hidden = false;
    filtersRoot.hidden = false;
    renderQuery(clean);
  } catch (error) {
    console.error(error);
    status.textContent = "搜索索引加载失败，请稍后重试。";
    resultsRoot.replaceChildren();
  }
}

function renderQuery(query) {
  const allMatches = searchIndex(index, query, { section: "all", limit: 100 });
  const counts = { all: allMatches.length, company_updates: 0, technical_progress: 0, industry_views: 0, papers: 0 };
  for (const row of allMatches) {
    if (counts[row.section] !== undefined) counts[row.section] += 1;
  }
  updateFilterState(counts);
  updateSortState();
  const filtered = activeSection === "all"
    ? allMatches.slice(0, 60)
    : searchIndex(index, query, { section: activeSection, limit: 60 });
  const sorted = sortMode === "newest"
    ? [...filtered].sort((a, b) => b.date.localeCompare(a.date) || b.score - a.score)
    : filtered;
  renderResults(sorted, query);
}

function renderDiscovery(idx) {
  if (!discoveryRoot) return;
  const docs = idx?.documents || [];
  const dates = new Set(docs.map((doc) => doc.date).filter(Boolean));
  status.textContent = docs.length
    ? `已索引 ${docs.length} 条历史新闻与论文，覆盖 ${dates.size} 期日报`
    : "暂无可检索的历史日报索引";
  if (!docs.length) {
    discoveryRoot.replaceChildren();
    return;
  }

  const entityCounts = new Map();
  const topicCounts = new Map();
  for (const doc of docs) {
    if (doc.entity && doc.entity !== "Hugging Face Papers" && !/^(?:ai|unknown)$/i.test(doc.entity)) {
      entityCounts.set(doc.entity, (entityCounts.get(doc.entity) || 0) + 1);
    }
    for (const topic of doc.topics || []) {
      const clean = String(topic || "").trim();
      if (clean && clean.length <= 28) topicCounts.set(clean, (topicCounts.get(clean) || 0) + 1);
    }
  }
  const topEntities = [...entityCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "zh-CN")).slice(0, 12);
  const topTopics = [...topicCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "zh-CN")).slice(0, 12);
  const recentDocs = [...docs].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);

  discoveryRoot.innerHTML = `
    <div class="discovery-grid">
      ${topEntities.length ? `<section class="discovery-card">
        <h3>高频追踪实体</h3>
        <div class="discovery-chips">${topEntities.map(([name, count]) => `<button type="button" class="radar-chip radar-chip--entity" data-discovery-query="${escapeHtml(name)}">${escapeHtml(name)} <em>${count}</em></button>`).join("")}</div>
      </section>` : ""}
      ${topTopics.length ? `<section class="discovery-card">
        <h3>热门技术与议题</h3>
        <div class="discovery-chips">${topTopics.map(([name, count]) => `<button type="button" class="radar-chip" data-discovery-query="${escapeHtml(name)}">${escapeHtml(name)} <em>${count}</em></button>`).join("")}</div>
      </section>` : ""}
    </div>
    ${recentDocs.length ? `<section class="discovery-recent">
      <h3>最近收录</h3>
      <div class="discovery-recent-list">${recentDocs.map((doc) => `<a class="discovery-recent-row" href="${escapeHtml(doc.url)}">
        <time datetime="${escapeHtml(doc.date)}">${escapeHtml(doc.date)}</time>
        <span>${escapeHtml(doc.section_label)}</span>
        <strong>${escapeHtml(doc.title)}</strong>
      </a>`).join("")}</div>
    </section>` : ""}
  `;
}

async function fetchIndex() {
  const response = await fetch("/ai-daily/search-index.json", { cache: "no-cache" });
  if (!response.ok) throw new Error(`search index HTTP ${response.status}`);
  return response.json();
}

function renderResults(results, query) {
  status.textContent = results.length ? `找到 ${results.length} 条相关内容` : "没有找到相关内容，可尝试更短的英文模型名或公司名";
  resultsRoot.innerHTML = results.map((result) => `<article class="search-result">
    <div class="search-result-meta">
      <time datetime="${escapeHtml(result.date)}">${escapeHtml(result.date)}</time>
      <span>${escapeHtml(result.section_label)}</span>
      ${result.entity && result.entity !== result.section_label ? `<strong>${highlightText(result.entity, query)}</strong>` : ""}
    </div>
    <h2><a href="${escapeHtml(result.url)}">${highlightText(result.title, query)}</a></h2>
    ${result.snippet ? `<p>${highlightText(result.snippet, query)}</p>` : ""}
    <div class="search-result-footer">
      <span>相关度 ${formatScore(result.score)}</span>
      <div class="search-result-tags">${(result.topics || []).slice(0, 3).map((t) => `<small>${escapeHtml(t)}</small>`).join("")}</div>
      ${result.source_display ? `<em>${escapeHtml(result.source_display)}</em>` : ""}
    </div>
  </article>`).join("");
}

function updateFilterState(counts = {}) {
  for (const button of filtersRoot.querySelectorAll("[data-search-section]")) {
    const key = button.dataset.searchSection;
    const active = key === activeSection;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", active ? "true" : "false");
    const label = key === "all" ? "全部" : (SEARCH_SECTION_LABELS[key] || button.textContent);
    const count = counts[key];
    button.textContent = Number.isFinite(count) ? `${label} (${count})` : label;
  }
}

function updateSortState() {
  if (!sortRoot) return;
  for (const button of sortRoot.querySelectorAll("[data-sort-mode]")) {
    const active = button.dataset.sortMode === sortMode;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", active ? "true" : "false");
  }
}

function highlightText(value, query) {
  const text = String(value || "");
  const terms = [...new Set(tokenizeSearchText(query).filter((term) => term.length >= 2))]
    .sort((left, right) => right.length - left.length)
    .slice(0, 8);
  if (!terms.length) return escapeHtml(text);

  const ranges = [];
  const lowerText = text.toLocaleLowerCase("zh-CN");
  for (const term of terms) {
    const lowerTerm = term.toLocaleLowerCase("zh-CN");
    let start = lowerText.indexOf(lowerTerm);
    while (start !== -1) {
      ranges.push([start, start + lowerTerm.length]);
      start = lowerText.indexOf(lowerTerm, start + lowerTerm.length);
    }
  }
  if (!ranges.length) return escapeHtml(text);

  ranges.sort((left, right) => left[0] - right[0] || right[1] - left[1]);
  const merged = [];
  for (const range of ranges) {
    const last = merged.at(-1);
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([...range]);
  }

  let cursor = 0;
  let html = "";
  for (const [start, end] of merged) {
    html += escapeHtml(text.slice(cursor, start));
    html += `<mark>${escapeHtml(text.slice(start, end))}</mark>`;
    cursor = end;
  }
  return html + escapeHtml(text.slice(cursor));
}

function formatScore(value) {
  return Number(value || 0).toFixed(1);
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}
