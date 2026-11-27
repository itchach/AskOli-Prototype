/* ============================================
   AskOli — Admin Analytics Dashboard & Charts
   Zero-dependency SVG charts + date filter controller
   ============================================ */

const AdminAnalytics = (() => {
  let currentRange = '7d';
  let customStart = '';
  let customEnd = '';
  let initialized = false;

  const MULTI_COLORS = ['#22d3ee', '#8b5cf6', '#34d399', '#f59e0b'];

  function init() {
    if (initialized) return;
    initialized = true;

    const filterBtns = document.querySelectorAll('.analytics-range-btn');
    const customWrap = document.getElementById('analytics-custom-range');
    const startInput = document.getElementById('analytics-start-date');
    const endInput = document.getElementById('analytics-end-date');
    const applyCustomBtn = document.getElementById('analytics-apply-custom');
    const refreshBtn = document.getElementById('analytics-refresh-btn');

    filterBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        filterBtns.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        currentRange = btn.dataset.range;
        if (currentRange === 'custom') {
          customWrap.style.display = 'flex';
        } else {
          customWrap.style.display = 'none';
          load();
        }
      });
    });

    if (applyCustomBtn) {
      applyCustomBtn.addEventListener('click', () => {
        customStart = startInput.value;
        customEnd = endInput.value;
        if (!customStart || !customEnd) {
          _showError('Please select both a start date and an end date.');
          return;
        }
        load();
      });
    }

    if (refreshBtn) {
      refreshBtn.addEventListener('click', load);
    }
  }

  async function load() {
    init();
    const loadingEl = document.getElementById('analytics-loading');
    const errorEl = document.getElementById('analytics-error');
    if (errorEl) errorEl.style.display = 'none';
    if (loadingEl) loadingEl.style.display = 'flex';

    const params = new URLSearchParams({ range: currentRange });
    if (currentRange === 'custom') {
      params.set('start', customStart);
      params.set('end', customEnd);
    }
    const qs = params.toString();

    try {
      const [sumRes, chartRes, tableRes] = await Promise.all([
        fetch(`/api/admin/analytics/summary?${qs}`, { credentials: 'same-origin' }),
        fetch(`/api/admin/analytics/charts?${qs}`, { credentials: 'same-origin' }),
        fetch(`/api/admin/analytics/tables?${qs}`, { credentials: 'same-origin' })
      ]);

      if (!sumRes.ok || !chartRes.ok || !tableRes.ok) {
        const errBody = await (sumRes.ok ? (chartRes.ok ? tableRes : chartRes) : sumRes).json().catch(() => ({}));
        throw new Error(errBody.error || 'Failed to load analytics data.');
      }

      const sumData = await sumRes.json();
      const chartData = await chartRes.json();
      const tableData = await tableRes.json();

      _renderRangeLabel(sumData.range);
      _renderSummary(sumData.summary);
      _renderCharts(chartData.charts);
      _renderTables(tableData.tables);
    } catch (err) {
      _showError(err.message);
    } finally {
      if (loadingEl) loadingEl.style.display = 'none';
    }
  }

  function _showError(msg) {
    const errorEl = document.getElementById('analytics-error');
    if (!errorEl) return;
    errorEl.textContent = msg;
    errorEl.style.display = 'block';
  }

  function _renderRangeLabel(range) {
    const el = document.getElementById('analytics-date-label');
    if (el && range) {
      el.textContent = `Showing: ${range.startDate} to ${range.endDate} (Asia/Manila)`;
    }
  }

  function _renderSummary(s) {
    document.getElementById('kpi-visitors').textContent = s.totalVisitors ?? 0;
    document.getElementById('kpi-conversations').textContent = s.totalConversations ?? 0;
    document.getElementById('kpi-inquiries').textContent = s.totalInquiries ?? 0;
    document.getElementById('kpi-responses').textContent = s.totalAiResponses ?? 0;
    document.getElementById('kpi-unanswered').textContent = s.unansweredInquiries ?? 0;
    const ms = s.avgResponseTimeMs || 0;
    document.getElementById('kpi-avg-time').textContent = ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${ms}ms`;

    const avgInqEl = document.getElementById('kpi-avg-inq-conv');
    if (avgInqEl) avgInqEl.textContent = s.avgInquiriesPerConversation ?? 0;

    document.getElementById('kpi-answer-rate').textContent = `${s.answerRate ?? 0}%`;
    document.getElementById('kpi-unanswered-rate').textContent = `${s.unansweredRate ?? 0}%`;
    document.getElementById('kpi-kb-rate').textContent = `${s.kbRetrievalRate ?? 0}%`;
    document.getElementById('kpi-source-rate').textContent = `${s.sourceReferenceRate ?? 0}%`;
    document.getElementById('kpi-failed-ai').textContent = s.failedAiResponses ?? 0;

    document.getElementById('kpi-fb-total').textContent = s.feedbackTotal ?? 0;
    document.getElementById('kpi-fb-helpful').textContent = s.feedbackHelpful ?? 0;
    document.getElementById('kpi-fb-not-helpful').textContent = s.feedbackNotHelpful ?? 0;
    document.getElementById('kpi-fb-rate').textContent = `${s.helpfulnessRate ?? 0}%`;
  }

  function _renderCharts(c) {
    _renderTimeSeriesSvg('chart-visitors', c.visitorActivity, '#22d3ee', 'line');
    _renderTimeSeriesSvg('chart-conversations', c.conversationActivity, '#34d399', 'bar');
    _renderTimeSeriesSvg('chart-inquiries', c.inquiryActivity, '#8b5cf6', 'bar');
    _renderHoursBarSvg('chart-peak-hours', c.peakUsageHours, '#38bdf8');
    _renderHorizontalBarList('chart-topics', c.frequentlyAskedTopics, '#22d3ee', true);
    _renderMultiLineSvg('chart-category-trends', c.categoryTrends);
    _renderTimeSeriesSvg('chart-resp-time', c.responseTimeTrend, '#f59e0b', 'line');
    _renderTimeSeriesSvg('chart-unanswered', c.unansweredTrend, '#f87171', 'bar');
    _renderHorizontalBarList('chart-kb-cats', c.kbCategories, '#a78bfa', false);
  }

  function _renderTimeSeriesSvg(containerId, series, color, mode = 'line') {
    const container = document.getElementById(containerId);
    if (!container) return;

    if (!Array.isArray(series) || series.length === 0) {
      container.innerHTML = '<div class="chart-empty">No data in selected range</div>';
      return;
    }

    const w = 460;
    const h = 190;
    const padL = 38;
    const padR = 14;
    const padT = 16;
    const padB = 28;
    const innerW = w - padL - padR;
    const innerH = h - padT - padB;
    const maxVal = Math.max(1, ...series.map(d => d.count));

    let gridSvg = '';
    for (let i = 0; i <= 4; i++) {
      const y = padT + (innerH * i) / 4;
      const val = Math.round(maxVal * (1 - i / 4));
      gridSvg += `<line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="rgba(255,255,255,0.06)" stroke-width="1"/>`;
      gridSvg += `<text x="${padL - 6}" y="${y + 3}" text-anchor="end" fill="#71717a" font-size="9">${val}</text>`;
    }

    let dataSvg = '';
    const n = series.length;

    if (mode === 'bar') {
      const slot = innerW / n;
      const barW = Math.max(4, Math.min(26, slot * 0.65));
      series.forEach((pt, idx) => {
        const barH = (pt.count / maxVal) * innerH;
        const x = padL + idx * slot + (slot - barW) / 2;
        const y = padT + innerH - barH;
        dataSvg += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(1, barH).toFixed(1)}" rx="3" fill="${color}" fill-opacity="0.82"><title>${pt.date}: ${pt.count}</title></rect>`;
      });
    } else {
      const coords = series.map((pt, idx) => {
        const x = n === 1 ? padL + innerW / 2 : padL + (idx / (n - 1)) * innerW;
        const y = padT + innerH - (pt.count / maxVal) * innerH;
        return { x, y, ...pt };
      });
      const polyPoints = coords.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
      const areaPoints = `${coords[0].x.toFixed(1)},${padT + innerH} ${polyPoints} ${coords[coords.length - 1].x.toFixed(1)},${padT + innerH}`;
      dataSvg += `<polygon points="${areaPoints}" fill="${color}" fill-opacity="0.12"/>`;
      if (coords.length > 1) {
        dataSvg += `<polyline fill="none" stroke="${color}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" points="${polyPoints}"/>`;
      }
      coords.forEach(p => {
        dataSvg += `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.5" fill="${color}" stroke="#0a0a0f" stroke-width="1.5"><title>${p.date}: ${p.count}</title></circle>`;
      });
    }

    let xLabels = '';
    const step = Math.max(1, Math.ceil(n / 6));
    series.forEach((pt, idx) => {
      if (idx % step === 0 || idx === n - 1) {
        const x = n === 1 ? padL + innerW / 2 : padL + (idx / (n - 1)) * innerW;
        xLabels += `<text x="${x.toFixed(1)}" y="${h - 6}" text-anchor="middle" fill="#71717a" font-size="9">${pt.date.slice(5)}</text>`;
      }
    });

    container.innerHTML = `<svg viewBox="0 0 ${w} ${h}" class="analytics-svg">${gridSvg}${dataSvg}${xLabels}</svg>`;
  }

  function _renderHoursBarSvg(containerId, hours, color) {
    const container = document.getElementById(containerId);
    if (!container) return;

    if (!Array.isArray(hours) || hours.every(h => h.count === 0)) {
      container.innerHTML = '<div class="chart-empty">No hourly inquiry activity yet</div>';
      return;
    }

    const w = 460;
    const h = 190;
    const padL = 34;
    const padR = 10;
    const padT = 16;
    const padB = 28;
    const innerW = w - padL - padR;
    const innerH = h - padT - padB;
    const maxVal = Math.max(1, ...hours.map(d => d.count));

    let svg = '';
    for (let i = 0; i <= 4; i++) {
      const y = padT + (innerH * i) / 4;
      const val = Math.round(maxVal * (1 - i / 4));
      svg += `<line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="rgba(255,255,255,0.06)" stroke-width="1"/>`;
      svg += `<text x="${padL - 6}" y="${y + 3}" text-anchor="end" fill="#71717a" font-size="9">${val}</text>`;
    }

    const slot = innerW / 24;
    const barW = Math.max(4, slot * 0.68);
    hours.forEach((pt, idx) => {
      const barH = (pt.count / maxVal) * innerH;
      const x = padL + idx * slot + (slot - barW) / 2;
      const y = padT + innerH - barH;
      svg += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(1, barH).toFixed(1)}" rx="2" fill="${color}" fill-opacity="0.82"><title>${pt.label}: ${pt.count} inquiries</title></rect>`;
      if (idx % 4 === 0) {
        svg += `<text x="${(x + barW / 2).toFixed(1)}" y="${h - 6}" text-anchor="middle" fill="#71717a" font-size="8.5">${pt.label}</text>`;
      }
    });

    container.innerHTML = `<svg viewBox="0 0 ${w} ${h}" class="analytics-svg">${svg}</svg>`;
  }

  function _renderMultiLineSvg(containerId, trends) {
    const container = document.getElementById(containerId);
    if (!container) return;

    if (!Array.isArray(trends) || trends.length === 0 || trends.every(t => t.series.every(p => p.count === 0))) {
      container.innerHTML = '<div class="chart-empty">No category trend data in selected range</div>';
      return;
    }

    const w = 460;
    const h = 190;
    const padL = 34;
    const padR = 14;
    const padT = 16;
    const padB = 28;
    const innerW = w - padL - padR;
    const innerH = h - padT - padB;
    const maxVal = Math.max(1, ...trends.flatMap(t => t.series.map(p => p.count)));

    let svg = '';
    for (let i = 0; i <= 4; i++) {
      const y = padT + (innerH * i) / 4;
      const val = Math.round(maxVal * (1 - i / 4));
      svg += `<line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="rgba(255,255,255,0.06)" stroke-width="1"/>`;
      svg += `<text x="${padL - 6}" y="${y + 3}" text-anchor="end" fill="#71717a" font-size="9">${val}</text>`;
    }

    trends.forEach((tr, sIdx) => {
      const color = MULTI_COLORS[sIdx % MULTI_COLORS.length];
      const n = tr.series.length;
      const coords = tr.series.map((pt, idx) => {
        const x = n === 1 ? padL + innerW / 2 : padL + (idx / (n - 1)) * innerW;
        const y = padT + innerH - (pt.count / maxVal) * innerH;
        return { x, y, ...pt };
      });
      if (coords.length > 1) {
        const polyPoints = coords.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
        svg += `<polyline fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" points="${polyPoints}"/>`;
      }
      coords.forEach(p => {
        svg += `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="2.8" fill="${color}"><title>${tr.category} (${p.date}): ${p.count}</title></circle>`;
      });
    });

    const firstSeries = trends[0].series;
    const n = firstSeries.length;
    const step = Math.max(1, Math.ceil(n / 6));
    firstSeries.forEach((pt, idx) => {
      if (idx % step === 0 || idx === n - 1) {
        const x = n === 1 ? padL + innerW / 2 : padL + (idx / (n - 1)) * innerW;
        svg += `<text x="${x.toFixed(1)}" y="${h - 6}" text-anchor="middle" fill="#71717a" font-size="9">${pt.date.slice(5)}</text>`;
      }
    });

    const legendHtml = `<div class="chart-legend">${trends.map((tr, i) => `
      <span class="chart-legend-item"><span class="chart-legend-dot" style="background:${MULTI_COLORS[i % MULTI_COLORS.length]}"></span>${_escapeHtml(tr.category)}</span>
    `).join('')}</div>`;

    container.innerHTML = `<div style="width:100%"><svg viewBox="0 0 ${w} ${h}" class="analytics-svg">${svg}</svg>${legendHtml}</div>`;
  }

  function _renderHorizontalBarList(containerId, items, color, showPct = false) {
    const container = document.getElementById(containerId);
    if (!container) return;

    if (!Array.isArray(items) || items.length === 0) {
      container.innerHTML = '<div class="chart-empty">No category records yet</div>';
      return;
    }

    const top = items.slice(0, 8);
    const maxVal = Math.max(1, ...top.map(i => i.count));

    container.innerHTML = `<div class="hbar-list">${top.map(item => {
      const pctWidth = Math.round((item.count / maxVal) * 100);
      const valText = showPct && item.percentage !== undefined ? `${item.count} (${item.percentage}%)` : `${item.count}`;
      return `
        <div class="hbar-row">
          <div class="hbar-meta">
            <span class="hbar-label">${_escapeHtml(item.category)}</span>
            <span class="hbar-val">${valText}</span>
          </div>
          <div class="hbar-track">
            <div class="hbar-fill" style="width:${pctWidth}%; background:${color};"></div>
          </div>
        </div>
      `;
    }).join('')}</div>`;
  }

  function _renderTables(t) {
    _renderTable('analytics-faq-body', t.topTopics, 5, 'No inquiries recorded yet.', r => `
      <tr>
        <td><strong>#${r.rank}</strong></td>
        <td class="table-title">${_escapeHtml(r.topic)}</td>
        <td><span class="table-category">${_escapeHtml(r.category)}</span></td>
        <td><strong>${r.count}</strong></td>
        <td>${r.percentage}%</td>
      </tr>
    `);

    _renderTable('analytics-failed-body', t.failedAiEvents, 4, 'No failed AI responses in selected range.', r => `
      <tr>
        <td>${_formatTimestamp(r.createdAt)}</td>
        <td><span class="table-status draft">${_escapeHtml(r.errorCategory)}</span></td>
        <td>${_escapeHtml(r.category)}</td>
        <td><code>${_escapeHtml(r.conversationRef)}</code></td>
      </tr>
    `);

    _renderTable('analytics-kb-most-body', t.mostUsedKbEntries, 5, 'No knowledge base retrievals recorded yet.', r => `
      <tr>
        <td class="table-title">${_escapeHtml(r.title)}</td>
        <td><span class="table-category">${_escapeHtml(r.category)}</span></td>
        <td><strong>${r.retrievalCount}</strong></td>
        <td>${r.percentage}%</td>
        <td>${_formatTimestamp(r.lastRetrieved)}</td>
      </tr>
    `);

    _renderTable('analytics-kb-least-body', t.leastUsedKbEntries, 4, 'No active knowledge base entries.', r => `
      <tr>
        <td class="table-title">${_escapeHtml(r.title)}</td>
        <td><span class="table-category">${_escapeHtml(r.category)}</span></td>
        <td>${r.retrievalCount}</td>
        <td>${r.lastRetrieved ? _formatTimestamp(r.lastRetrieved) : 'Not retrieved in period'}</td>
      </tr>
    `);

    _renderTable('analytics-gaps-body', t.knowledgeGapAnalysis, 5, 'No knowledge gaps detected in selected range.', r => `
      <tr>
        <td class="table-title">${_escapeHtml(r.question)}</td>
        <td><span class="table-category">${_escapeHtml(r.category)}</span></td>
        <td><strong>${r.occurrences}</strong></td>
        <td>${_formatTimestamp(r.lastOccurrence)}</td>
        <td>${_escapeHtml(r.suggestedAction)}</td>
      </tr>
    `);

    _renderTable('analytics-unanswered-body', t.unansweredInquiries, 5, 'No unanswered inquiries in selected range.', r => `
      <tr>
        <td class="table-title">${_escapeHtml(r.question)}</td>
        <td><span class="table-category">${_escapeHtml(r.category)}</span></td>
        <td>${_escapeHtml(r.reason)}</td>
        <td>${_escapeHtml(r.suggestedImprovement)}</td>
        <td>${_formatTimestamp(r.createdAt)}</td>
      </tr>
    `);

    _renderTable('analytics-neg-fb-body', t.negativeFeedbackTopics, 4, 'No negative feedback recorded in selected range.', r => `
      <tr>
        <td class="table-title">${_escapeHtml(r.topic)}</td>
        <td><span class="table-category">${_escapeHtml(r.category)}</span></td>
        <td style="color:var(--status-error);"><strong>${r.notHelpfulCount}</strong></td>
        <td>${r.totalCount}</td>
      </tr>
    `);

    _renderTable('analytics-recent-body', t.recentActivity, 5, 'No recent activity in selected range.', ev => `
      <tr>
        <td><span class="table-category">${_escapeHtml(ev.eventType)}</span></td>
        <td><code>${_escapeHtml(ev.sessionRef)}</code></td>
        <td><code>${_escapeHtml(ev.conversationRef)}</code></td>
        <td>${_escapeHtml(ev.category)}</td>
        <td>${_formatTimestamp(ev.createdAt)}</td>
      </tr>
    `);
  }

  function _renderTable(tbodyId, rows, colSpan, emptyMsg, rowBuilder) {
    const tbody = document.getElementById(tbodyId);
    if (!tbody) return;
    if (!Array.isArray(rows) || rows.length === 0) {
      tbody.innerHTML = `<tr><td colspan="${colSpan}" class="empty-state">${emptyMsg}</td></tr>`;
      return;
    }
    tbody.innerHTML = rows.map(rowBuilder).join('');
  }

  function _formatTimestamp(utcSql) {
    if (!utcSql) return '—';
    const d = new Date(utcSql.replace(' ', 'T') + 'Z');
    if (isNaN(d.getTime())) return utcSql;
    return d.toLocaleString('en-US', {
      timeZone: 'Asia/Manila',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  function _escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }

  return { init, load };
})();
