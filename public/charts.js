/* ==========================================================================
   charts.js — StudyTrack Chart Component (adapter / wrapper)
   --------------------------------------------------------------------------
   Component-Based Development (CBD) for Deliverable 10.

   THIRD-PARTY COMPONENT : Chart.js 4.4.1 (MIT license) — https://www.chartjs.org
   LOADED FROM           : jsDelivr CDN (see <script> tag in index.html)

   Why a wrapper? The rest of StudyTrack never calls Chart.js directly. It only
   uses the small public interface below (StudyTrackCharts). If the chart
   library is ever replaced (e.g. by ApexCharts or Google Charts), only this
   file changes — app.js stays the same. This is loose coupling through a
   well-defined interface, the core idea of CBD.

   PUBLIC INTERFACE
     StudyTrackCharts.bar(canvasId,      { labels, values, passMark, label })
     StudyTrackCharts.doughnut(canvasId, { labels, values, colors })
     StudyTrackCharts.groupedBar(canvasId, { labels, series:[{name, values}] })
     StudyTrackCharts.destroyAll()       // call before the page is re-rendered
   ========================================================================== */
const StudyTrackCharts = (() => {

  const COLOR = {
    pass:   '#168568',
    fail:   '#c2414b',
    purple: '#7650d8',
    amber:  '#edaa45',
    line:   '#b7791f',
    grid:   '#e8e0f2',
    ink:    '#776e89'
  };
  const SERIES_COLORS = ['#7650d8', '#edaa45', '#168568', '#c2414b'];

  const instances = {};          // canvasId -> Chart object

  /* Is the third-party library available (CDN loaded)? */
  function isLoaded() {
    return typeof window.Chart === 'function';
  }

  /* Remove one chart so its canvas can be reused */
  function destroy(id) {
    if (instances[id]) { instances[id].destroy(); delete instances[id]; }
  }

  function destroyAll() {
    Object.keys(instances).forEach(destroy);
  }

  /* Create a chart, or show a friendly message if the library is missing */
  function mount(id, config) {
    const canvas = document.getElementById(id);
    if (!canvas) return null;

    if (!isLoaded()) {
      canvas.parentElement.innerHTML =
        '<div class="chart-fallback">Chart component could not be loaded. ' +
        'Check your internet connection and refresh the page.</div>';
      return null;
    }

    destroy(id);
    config.options = Object.assign({ responsive: true, maintainAspectRatio: false }, config.options);
    instances[id] = new window.Chart(canvas, config);
    return instances[id];
  }

  /* College scale axis: 1.00 at the top, 5.00 at the bottom (lower grade = better).
     Bars are anchored at 5.00 so a better grade gives a taller bar. */
  const collegeAxis = {
    reverse: true,
    min: 1,
    max: 5,
    ticks: { color: COLOR.ink, stepSize: 0.5, callback: v => Number(v).toFixed(2) },
    grid:  { color: COLOR.grid }
  };

  const axisStyle = {
    ticks: { color: COLOR.ink },
    grid:  { color: COLOR.grid }
  };

  /* --- Bar chart with a dashed "passing grade" line --- */
  function bar(id, { labels, values, passMark, label = 'Grade', college = false }) {
    const passes = v => (college ? v <= passMark : v >= passMark);
    const datasets = [{
      type: 'bar',
      label,
      data: values,
      backgroundColor: values.map(v => (v === null ? COLOR.grid : passes(v) ? COLOR.pass : COLOR.fail)),
      borderRadius: 6,
      maxBarThickness: 46
    }];
    if (college) datasets[0].base = 5;

    if (typeof passMark === 'number') {
      datasets.push({
        type: 'line',
        label: `Passing grade (${college ? passMark.toFixed(2) : passMark})`,
        data: labels.map(() => passMark),
        borderColor: COLOR.line,
        borderDash: [6, 5],
        borderWidth: 2,
        pointRadius: 0
      });
    }

    return mount(id, {
      data: { labels, datasets },
      options: {
        scales: {
          y: college ? collegeAxis : Object.assign({ min: 0, max: 100 }, axisStyle),
          x: { ticks: { color: COLOR.ink }, grid: { display: false } }
        },
        plugins: { legend: { position: 'bottom' } }
      }
    });
  }

  /* --- Doughnut chart (e.g. passing vs. needs attention) --- */
  function doughnut(id, { labels, values, colors = [COLOR.pass, COLOR.fail] }) {
    return mount(id, {
      type: 'doughnut',
      data: { labels, datasets: [{ data: values, backgroundColor: colors, borderWidth: 2 }] },
      options: { cutout: '62%', plugins: { legend: { position: 'bottom' } } }
    });
  }

  /* --- Grouped bar chart (e.g. section comparison) --- */
  function groupedBar(id, { labels, series, college = false }) {
    return mount(id, {
      type: 'bar',
      data: {
        labels,
        datasets: series.map((s, i) => ({
          label: s.name,
          data: s.values,
          backgroundColor: SERIES_COLORS[i % SERIES_COLORS.length],
          borderRadius: 5,
          base: college ? 5 : undefined
        }))
      },
      options: {
        scales: {
          y: college ? collegeAxis : Object.assign({ min: 0, max: 100 }, axisStyle),
          x: { ticks: { color: COLOR.ink }, grid: { display: false } }
        },
        plugins: { legend: { position: 'bottom' } }
      }
    });
  }

  return { isLoaded, bar, doughnut, groupedBar, destroyAll };
})();
