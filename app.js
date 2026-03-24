document.addEventListener('DOMContentLoaded', () => {
    const dropZone = document.getElementById('drop-zone');
    const fileInput = document.getElementById('csv-files');
    const fileListDisplay = document.getElementById('file-list');
    const reportContainer = document.getElementById('report-container');
    const btnExportPdf = document.getElementById('btn-export-pdf');

    // Chart instances
    let plChartInstance = null;
    let cfChartInstance = null;

    // Data Store
    const parsedData = {
        monthlyLabels: [],
        sales: [],
        cogs: [],
        gross: [],
        exp: [],
        opProfit: [],
        // Yearly comparison storage if found
        prevYearSales: [],
        prevYearProfit: [],
        // Flag to tracking if the actual Cashflow CSV was uploaded
        hasCashflowFile: false
    };

    // Events
    dropZone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropZone.classList.add('bg-blue-50', 'border-primary');
    });

    dropZone.addEventListener('dragleave', (e) => {
        e.preventDefault();
        dropZone.classList.remove('bg-blue-50', 'border-primary');
    });

    dropZone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropZone.classList.remove('bg-blue-50', 'border-primary');
        handleFiles(e.dataTransfer.files);
    });

    fileInput.addEventListener('change', (e) => {
        handleFiles(e.target.files);
    });

    btnExportPdf.addEventListener('click', exportToPDF);

    async function handleFiles(files) {
        if (!files || files.length === 0) return;

        fileListDisplay.innerHTML = `<ul class="list-disc pl-5 text-left inline-block">${Array.from(files).map(f => `<li>${f.name}</li>`).join('')}</ul>`;
        
        try {
            await processFiles(Array.from(files));
            generateReport();
            btnExportPdf.disabled = false;
        } catch (error) {
            console.error(error);
            alert('ファイルの読み込み中にエラーが発生しました。CSVの形式を確認してください。');
        }
    }

    async function processFiles(files) {
        // Reset data
        parsedData.monthlyLabels = [];
        parsedData.sales = [];
        parsedData.cogs = [];
        parsedData.gross = [];
        parsedData.exp = [];
        parsedData.opProfit = [];
        parsedData.cash = [];
        parsedData.prevYearSales = [];
        parsedData.prevYearProfit = [];
        parsedData.hasCashflowFile = false;

        for (const file of files) {
            const text = await readFileAsShiftJIS(file);
            const csv = Papa.parse(text, { skipEmptyLines: true });
            if (csv.data.length < 2) continue;
            
            const isCashflow = file.name.includes('キャッシュフロー') || file.name.includes('cash');
            if (isCashflow) parsedData.hasCashflowFile = true;
            const isPrevYear = file.name.includes('前期比較');

            // Find header row that contains months (e.g., "1月", "2025/01")
            let headerIndex = 0;
            let timeCols = [];
            
            for (let r = 0; r < Math.min(10, csv.data.length); r++) {
                const row = csv.data[r];
                const cols = [];
                for (let c = 0; c < row.length; c++) {
                    const val = row[c] ? row[c].trim() : '';
                    if (val.match(/\d{1,2}月/) || val.match(/\d{4}\/\d{2}/) || val === '当期') {
                        cols.push({ index: c, label: val });
                    }
                }
                if (cols.length > 0) {
                    headerIndex = r;
                    timeCols = cols;
                    // filter out "計" (Total) or other totals if they slip in, usually they don't match the regex but just in case
                    break;
                }
            }

            if (timeCols.length === 0) continue; // Skip if no months found

            if (!isCashflow && !isPrevYear && parsedData.monthlyLabels.length === 0) {
                parsedData.monthlyLabels = timeCols.map(t => t.label);
            }

            // Read the rows below header
            for (let r = headerIndex + 1; r < csv.data.length; r++) {
                const rowStr = csv.data[r].join('').replace(/\s/g, ''); // all columns squashed for easy matching
                const firstCol = (csv.data[r][0] || '').replace(/\s/g, '');
                const secondCol = (csv.data[r][1] || '').replace(/\s/g, '');
                
                // Helper to extract array of values
                const extractVals = () => timeCols.map(t => parseNumber(csv.data[r][t.index]));

                if (isPrevYear) {
                    timeCols.forEach(tc => {
                        if (tc.label.includes('前期')) {
                            const val = parseNumber(csv.data[r][tc.index]);
                            if (rowStr.includes('売上高') && (parsedData.prevYearSales.length === 0 || parsedData.prevYearSales[0] === 0) && val !== 0) {
                                parsedData.prevYearSales = [val];
                            }
                            if ((rowStr.includes('営業利益') || rowStr.includes('控除前所得')) && (parsedData.prevYearProfit.length === 0 || parsedData.prevYearProfit[0] === 0) && val !== 0) {
                                parsedData.prevYearProfit = [val];
                            }
                        }
                    });
                } else if (isCashflow) {
                    if (rowStr.includes('現金') || rowStr.includes('残高') || rowStr.includes('次期繰越')) {
                        const vals = extractVals();
                        if (vals.some(v => v !== 0)) parsedData.cash = vals;
                    }
                } else {
                    // P&L and B/S monthly logic
                    const vals = extractVals();
                    const hasData = vals.some(v => v !== 0);

                    if (!hasData) continue; // Skip category headers like ["売上高"] that have no numbers array

                    if ((firstCol.includes('売上高') || secondCol.includes('売上高')) && !firstCol.includes('総利益') && !secondCol.includes('総利益')) {
                        parsedData.sales = vals; // Overwrite allows hitting "売上高計" which comes after "売上高"
                    }
                    else if (firstCol.includes('売上原価') || firstCol.includes('仕入') || secondCol.includes('売上原価') || secondCol.includes('仕入')) {
                        parsedData.cogs = vals;
                    }
                    else if (firstCol.includes('総利益') || secondCol.includes('総利益')) {
                        parsedData.gross = vals;
                    }
                    else if (firstCol.includes('一般管理費') || firstCol.includes('経費') || secondCol.includes('一般管理費')) {
                        parsedData.exp = vals;
                    }
                    else if (firstCol.includes('営業利益') || secondCol.includes('営業利益') || rowStr.includes('営業利益金額') || firstCol.includes('控除前所得') || secondCol.includes('控除前所得') || rowStr.includes('控除前所得金額')) {
                        parsedData.opProfit = vals;
                    }
                    else if (firstCol.includes('現金') || secondCol.includes('現金')) {
                        if (parsedData.cash.length === 0 || !parsedData.cash.some(v => v !== 0)) parsedData.cash = vals;
                    }
                }
            }
        }
        
        // Ensure arrays are populated to prevent errors
        const len = parsedData.monthlyLabels.length || 6;
        if (parsedData.sales.length === 0) parsedData.sales = Array(len).fill(0);
        if (parsedData.cogs.length === 0) parsedData.cogs = Array(len).fill(0);
        if (parsedData.gross.length === 0) parsedData.gross = Array(len).fill(0);
        if (parsedData.exp.length === 0) parsedData.exp = Array(len).fill(0);
        if (parsedData.opProfit.length === 0) parsedData.opProfit = Array(len).fill(0);
        if (parsedData.cash.length === 0) parsedData.cash = Array(len).fill(0);
    }

    function readFileAsShiftJIS(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = (e) => {
                const buffer = e.target.result;
                const decoder = new TextDecoder('shift_jis');
                resolve(decoder.decode(buffer));
            };
            reader.onerror = reject;
            reader.readAsArrayBuffer(file);
        });
    }

    function parseNumber(val) {
        if (!val) return 0;
        const num = parseFloat(val.toString().replace(/,/g, ''));
        return isNaN(num) ? 0 : num;
    }

    function formatCurrency(num) {
        if (num === undefined || num === null || isNaN(num)) return "0円";
        return Math.round(num).toLocaleString() + '円';
    }

    function getDiffText(latest, previous, prefix = "前月比", invert = false) {
        if (!previous || previous === 0) return { text: "-", color: "text-gray-500" };
        const diff = latest - previous;
        const pct = (diff / Math.abs(previous)) * 100;
        
        const goodColor = "text-green-600";
        const badColor = "text-red-600";

        if (diff > 0) {
            return { text: `${prefix}: +${formatCurrency(diff)} (+${pct.toFixed(1)}%)`, color: invert ? badColor : goodColor };
        } else if (diff < 0) {
            return { text: `${prefix}: ${formatCurrency(diff)} (${pct.toFixed(1)}%)`, color: invert ? goodColor : badColor };
        }
        return { text: `${prefix}: 増減なし`, color: "text-gray-500" };
    }

    function generateReport() {
        if (parsedData.monthlyLabels.length === 0) return;

        // Show UI
        reportContainer.classList.remove('hidden');

        const labels = parsedData.monthlyLabels;
        const latestMonth = labels[labels.length - 1];
        
        // Remove "度" as requested
        document.getElementById('report-date').textContent = `${latestMonth}`;

        const latest = {
            sales: parsedData.sales[labels.length - 1] || 0,
            cogs: parsedData.cogs[labels.length - 1] || 0,
            gross: parsedData.gross[labels.length - 1] || 0,
            exp: parsedData.exp[labels.length - 1] || 0,
            profit: parsedData.opProfit[labels.length - 1] || 0,
            cash: parsedData.cash[labels.length - 1] || 0
        };

        const prev = {
            sales: labels.length > 1 ? parsedData.sales[labels.length - 2] : 0,
            cogs: labels.length > 1 ? parsedData.cogs[labels.length - 2] : 0,
            gross: labels.length > 1 ? parsedData.gross[labels.length - 2] : 0,
            exp: labels.length > 1 ? parsedData.exp[labels.length - 2] : 0,
            profit: labels.length > 1 ? parsedData.opProfit[labels.length - 2] : 0,
            cash: labels.length > 1 ? parsedData.cash[labels.length - 2] : 0
        };

        // UI Updates for all 5 P&L items
        const updateMetric = (id, val, prevVal, invertColor = false) => {
            document.getElementById(`metric-${id}`).textContent = formatCurrency(val);
            const diff = getDiffText(val, prevVal, "前月比", invertColor);
            document.getElementById(`metric-${id}-diff`).textContent = diff.text;
            document.getElementById(`metric-${id}-diff`).className = `text-[10px] sm:text-xs font-semibold ${diff.color}`;
        };

        updateMetric('sales', latest.sales, prev.sales);
        updateMetric('cogs', latest.cogs, prev.cogs, true);
        updateMetric('gross', latest.gross, prev.gross);
        updateMetric('exp', latest.exp, prev.exp, true);
        updateMetric('profit', latest.profit, prev.profit);
        
        // Cash update
        document.getElementById('metric-cash').textContent = formatCurrency(latest.cash);
        const cashDiff = getDiffText(latest.cash, prev.cash);
        document.getElementById('metric-cash-diff').textContent = cashDiff.text;
        document.getElementById('metric-cash-diff').className = `text-xs font-semibold mt-1 ${cashDiff.color}`;

        // Add YoY info if available in the comments
        let yoySalesText = "";
        let yoyProfitText = "";
        if (parsedData.prevYearSales && parsedData.prevYearSales.length > 0) {
            const yoySalesDiff = latest.sales - parsedData.prevYearSales[0];
            const pct = (yoySalesDiff / Math.max(1, Math.abs(parsedData.prevYearSales[0]))) * 100;
            yoySalesText = `前年同月と比較すると、売上高は${formatCurrency(yoySalesDiff)}（${pct > 0 ? '+':''}${pct.toFixed(1)}%）の変動となっています。\n`;
        }
        if (parsedData.prevYearProfit && parsedData.prevYearProfit.length > 0) {
            const yoyProfitDiff = latest.profit - parsedData.prevYearProfit[0];
            yoyProfitText = `営業利益についても前年同月比で${formatCurrency(yoyProfitDiff)}の増減です。\n`;
        }

        // Helper for formatting diff text in comments
        const formatDiffForComment = (diff) => {
            if (diff > 0) return `+${formatCurrency(diff)}`;
            if (diff < 0) return `▲${formatCurrency(Math.abs(diff))}`;
            return `±0円`;
        };

        // Factual Comments (P&L)
        let plComment = `【損益計算書サマリー】\n`;
        plComment += `当月（${latestMonth}）の売上高は${formatCurrency(latest.sales)}、営業利益は${formatCurrency(latest.profit)}で着地しました。\n`;
        plComment += `※前月比：売上高 ${formatDiffForComment(latest.sales - prev.sales)} / 営業利益 ${formatDiffForComment(latest.profit - prev.profit)}\n`;
        if (yoySalesText) plComment += `※前年比分析：${yoySalesText}${yoyProfitText}`;
        if (latest.cogs > latest.sales) plComment += `※注意：当月は仕入・原価が売上高を上回っています。\n`;
        if (latest.profit < 0) plComment += `※今月は営業損失が計上されております。\n`;
        document.getElementById('pl-comment').value = plComment;

        // Factual Comments (CF)
        let cfComment = `【資金繰り状況】\n`;
        if (parsedData.hasCashflowFile) {
            cfComment += `当月（${latestMonth}）末における現金預金等の残高は${formatCurrency(latest.cash)}と算出されています。\n`;
            const diff = latest.cash - prev.cash;
            if (diff > 0) {
                cfComment += `前月末からは${formatCurrency(diff)}の増加です。\n`;
            } else if (diff < 0) {
                cfComment += `前月末からは${formatCurrency(Math.abs(diff))}の減少です。\n`;
            } else {
                cfComment += `前月末からの増減はありません。\n`;
            }
        } else {
            cfComment += `マネーフォワードのご利用プランの都合上、表示できません。\nマネーフォワードのキャッシュフローレポートから直接ご確認ください。\n`;
        }
        document.getElementById('cf-comment').value = cfComment;

        // General Message Auto-Generation (Summarizing overall status)
        let generalMsg = `【${latestMonth} 総評】\n`;
        generalMsg += `今月の経営成績は、`;
        
        if (parsedData.hasCashflowFile) {
            if (latest.profit > 0 && latest.cash >= prev.cash) {
                generalMsg += `利益を安定して確保できており、資金繰りも前月より良化（または維持）している健全な状態です。この調子で事業計画の達成を目指しましょう。`;
            } else if (latest.profit > 0 && latest.cash < prev.cash) {
                generalMsg += `営業利益は黒字を確保していますが、現金残高が前月から減少しています。借入金の返済や設備投資など、要因をご確認ください。`;
            } else if (latest.profit <= 0 && latest.cash >= prev.cash) {
                generalMsg += `当月は営業赤字となりましたが、資金繰りは今のところ維持されています。経費（当月：${formatCurrency(latest.exp)}）のコントロールに注力し、早期の黒字転換を図りましょう。`;
            } else {
                generalMsg += `営業赤字が計上され、かつ現金預金残高も減少している厳しい状態です。早急な売上確保策の実行や、徹底したコストカット等の財務対策が急務です。`;
            }
        } else {
            if (latest.profit > 0) {
                generalMsg += `営業利益ベースで黒字を確保できております。この調子で利益水準の維持および事業計画の達成を目指しましょう。`;
            } else {
                generalMsg += `当月は営業赤字が計上されております。経費（当月：${formatCurrency(latest.exp)}）のコントロールに注力し、早期の黒字転換を図ることが急務です。`;
            }
        }
        
        document.getElementById('general-message').value = generalMsg;

        renderCharts();
    }

    function renderCharts() {
        const labels = parsedData.monthlyLabels;

        if (plChartInstance) plChartInstance.destroy();
        const ctxPL = document.getElementById('pl-chart').getContext('2d');
        plChartInstance = new Chart(ctxPL, {
            type: 'bar',
            data: {
                labels: labels,
                datasets: [
                    {
                        type: 'line',
                        label: '営業利益',
                        data: parsedData.opProfit,
                        borderColor: '#d97706',
                        backgroundColor: '#d97706',
                        borderWidth: 2,
                        tension: 0.1,
                        yAxisID: 'y1'
                    },
                    {
                        type: 'bar',
                        label: '売上高',
                        data: parsedData.sales,
                        backgroundColor: '#3b82f6',
                        borderRadius: 2,
                        yAxisID: 'y'
                    }
                ]
            },
            options: {
                devicePixelRatio: 4,
                responsive: true,
                maintainAspectRatio: false,
                interaction: { mode: 'index', intersect: false },
                scales: {
                    x: { grid: { display: false } },
                    y: { type: 'linear', display: true, position: 'left', min: 0 },
                    y1: { type: 'linear', display: true, position: 'right', grid: { drawOnChartArea: false } }
                },
                plugins: {
                    legend: { position: 'top', labels: { boxWidth: 10, font: {size: 10} } }
                }
            }
        });

        if (cfChartInstance) cfChartInstance.destroy();
        const ctxCF = document.getElementById('cf-chart').getContext('2d');
        cfChartInstance = new Chart(ctxCF, {
            type: 'bar',
            data: {
                labels: labels,
                datasets: [
                    {
                        label: '現金預金残高',
                        data: parsedData.cash,
                        backgroundColor: '#10b981',
                        borderRadius: 2
                    }
                ]
            },
            options: {
                devicePixelRatio: 4,
                responsive: true,
                maintainAspectRatio: false,
                scales: {
                    x: { grid: { display: false } },
                    y: { beginAtZero: true }
                },
                plugins: {
                    legend: { position: 'top', labels: { boxWidth: 10, font: {size: 10} } }
                }
            }
        });
    }

    function exportToPDF() {
        btnExportPdf.disabled = true;
        btnExportPdf.textContent = '出力中...';

        // 1. Temporarily replace textareas with divs to fix html2canvas text-wrapping bugs
        const textareas = document.querySelectorAll('textarea');
        const fakeDivs = [];
        textareas.forEach(ta => {
            const div = document.createElement('div');
            div.textContent = ta.value;
            div.className = ta.className;
            div.style.whiteSpace = 'pre-wrap';
            div.style.wordWrap = 'break-word';
            div.style.border = 'none';
            div.style.resize = 'none';
            div.style.overflow = 'hidden';
            div.style.boxShadow = 'none';
            div.style.backgroundColor = 'transparent';
            
            ta.parentNode.insertBefore(div, ta);
            ta.style.display = 'none';
            fakeDivs.push({ div, ta });
        });

        // 2. Temporarily replace canvases with static images to prevent Chart.js rendering bugs during export
        const charts = document.querySelectorAll('canvas');
        const fakeImgs = [];
        charts.forEach(canvas => {
            const img = document.createElement('img');
            img.src = canvas.toDataURL('image/png', 1.0);
            img.style.width = canvas.style.width || canvas.width + 'px';
            img.style.height = canvas.style.height || canvas.height + 'px';
            img.style.maxWidth = '100%';
            img.style.display = 'block';
            img.style.margin = '0 auto';
            
            canvas.parentNode.insertBefore(img, canvas);
            canvas.style.display = 'none';
            fakeImgs.push({ img, canvas });
        });

        const opt = {
            margin:       10, // 10mm border on export
            filename:     '月次サマリーレポート.pdf',
            image:        { type: 'jpeg', quality: 1.0 }, // Maximum JPEG quality
            html2canvas:  { scale: 3, useCORS: true }, // Ultra-high scale for text sharpness
            pagebreak:    { mode: ['avoid-all', 'css', 'legacy'] }, // avoid-all automatically jumps split elements to next page
            jsPDF:        { unit: 'mm', format: 'a4', orientation: 'portrait' }
        };

        // Delay export slightly to ensure DOM has updated with images/divs
        setTimeout(() => {
            html2pdf().set(opt).from(reportContainer).save().then(() => {
                restoreUI();
            }).catch(err => {
                console.error(err);
                alert("PDF出力中に予期せぬエラーが発生しました。");
                restoreUI();
            });
        }, 300);

        function restoreUI() {
            // Restore textareas
            fakeDivs.forEach(({ div, ta }) => {
                div.remove();
                ta.style.display = '';
            });
            // Restore canvases
            fakeImgs.forEach(({ img, canvas }) => {
                img.remove();
                canvas.style.display = '';
            });
            btnExportPdf.disabled = false;
            btnExportPdf.textContent = 'PDF出力';
        }
    }
});
