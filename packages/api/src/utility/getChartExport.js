const { createChartFormatter, fitChartLegend } = require('dbgate-datalib');

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// JSON embedded in <script> must not be able to close the script element
function toScriptJson(value) {
  return JSON.stringify(value ?? {})
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

// source code of self-contained function embedded into <script>
// only "</script" can close the script element; replacing every "</" would break regular expressions (eg. /</g)
function getFunctionSource(func) {
  return func.toString().replace(/<\/script/gi, '<\\/script');
}

/**
 * Creates standalone HTML page with exported chart.
 * @param {string} title
 * @param {{ option: any, themeType?: 'light' | 'dark' }} config ECharts option (JSON-serializable)
 * @param {string} imageFile preview image file name, displayed until ECharts is loaded
 */
const getChartExport = (title, config, imageFile) => {
  const isDark = config?.themeType == 'dark';
  const background = isDark ? '#151B23' : '#FFFFFF';
  const foreground = isDark ? '#9AA5B5' : '#5B6575';

  return `<!doctype html>
<html>
<head>
    <meta charset='utf-8'>
    <meta name="viewport" content="width=device-width, initial-scale=1">
    ${title ? `<title>${escapeHtml(title)}</title>` : ''}
    <script src="https://cdn.jsdelivr.net/npm/echarts@6.1.0/dist/echarts.min.js"></script>

    <style>
        html, body { margin: 0; height: 100%; background: ${background}; }
        a { text-decoration: none; color: inherit; text-decoration: underline; }
        .container { position: relative; height: calc(100% - 36px); min-height: 360px; }
        #myChart { position: absolute; inset: 0; }
        #myImage { max-width: 100%; max-height: 100%; }
        .footer {
            text-align: right;
            font-family: Arial, sans-serif;
            color: ${foreground};
            padding: 10px 14px;
            font-size: 10pt;
        }
    </style>
</head>

<body>
    <div class="container">
        <img src="${escapeHtml(imageFile)}" id="myImage" alt="" />
        <div id="myChart"></div>
    </div>

    <div class="footer">
        Exported from <a href='https://www.dbgate.io/' target='_blank'>DbGate</a>, powered by <a href='https://echarts.apache.org/' target='_blank'>Apache ECharts</a>
    </div>

    <script>
        const option = ${toScriptJson(config?.option)};

        const createChartFormatter = ${getFunctionSource(createChartFormatter)};

        // legend can have more rows - chart is moved by real legend size
        const fitChartLegend = ${getFunctionSource(fitChartLegend)};

        // formatters are exported as { __chartFormatter: config }
        function reviveFormatters(value) {
            if (Array.isArray(value)) return value.map(reviveFormatters);
            if (value && typeof value == 'object') {
                if (value.__chartFormatter) return createChartFormatter(value.__chartFormatter);
                for (const key of Object.keys(value)) value[key] = reviveFormatters(value[key]);
            }
            return value;
        }

        window.addEventListener('load', function () {
            if (!window.echarts) return;
            document.getElementById('myImage').style.display = 'none';
            const chart = echarts.init(document.getElementById('myChart'));
            const revivedOption = reviveFormatters(option);
            chart.setOption(revivedOption);
            fitChartLegend(chart, revivedOption);
            window.addEventListener('resize', function () {
                chart.resize();
                // legend rows depend on the width
                fitChartLegend(chart, revivedOption);
            });
        });
    </script>
</body>

</html>`;
};

module.exports = getChartExport;
