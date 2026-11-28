/**
 * Motor Dedicado de Geração de PDF Vetorial — Central de Relatórios (Portal Web - Doar & Guardar)
 * Gera documento oficial A4 Paisagem com jsPDF + jsPDF-AutoTable e gráficos offscreen em alta resolução,
 * sem captura/print de tela e sem quebra de informações entre linhas.
 */

(function (root) {
  'use strict';

  const PAGE_W = 297;
  const PAGE_H = 210;
  const MARGIN_X = 12;
  const CONTENT_W = PAGE_W - MARGIN_X * 2; // 273 mm exatos
  const CONTENT_TOP_NEXT = 20;
  const CONTENT_BOTTOM = 195;

  const CORES_PDF = {
    brandBlue: [30, 58, 138],
    brandBlueDark: [23, 37, 84],
    emerald: [16, 185, 129],
    emeraldDark: [6, 95, 70],
    pastelBlue: [230, 240, 250],
    pastelGreen: [209, 240, 228],
    pastelYellow: [255, 244, 214],
    amberDark: [146, 64, 14],
    redLight: [254, 226, 226],
    redDark: [153, 27, 27],
    slate50: [248, 250, 252],
    slate100: [241, 245, 249],
    slate200: [226, 232, 240],
    slate500: [100, 116, 139],
    slate700: [51, 65, 85],
    slate900: [15, 23, 42],
    white: [255, 255, 255]
  };

  const PALETA_GRAFICOS_PDF = [
    '#1E3A8A', '#10B981', '#F59E0B', '#DC2626',
    '#3B82F6', '#059669', '#D97706', '#6366F1',
    '#0EA5E9', '#8B5CF6', '#EC4899', '#64748B'
  ];

  /**
   * Converte textos arbitrários para string segura em WinAnsi (Helvetica padrão do jsPDF),
   * eliminando quebras de linha internas e emojis que distorcem a paginação.
   */
  function sanitizarTextoPdf(valor, fallback = '--') {
    if (valor === null || valor === undefined) return fallback;
    let texto = String(valor);
    if (!texto.trim()) return fallback;

    texto = texto
      .replace(/\r\n|\r|\n/g, ' ')
      .replace(/≤/g, '<=')
      .replace(/≥/g, '>=')
      .replace(/→/g, '->')
      .replace(/←/g, '<-')
      .replace(/↔/g, '<->')
      .replace(/×/g, 'x')
      .replace(/−/g, '-')
      .replace(/…/g, '...')
      .replace(/[“”]/g, '"')
      .replace(/[‘’]/g, "'")
      // Remove surrogates/emojis e caracteres fora do intervalo WinAnsi/Latin-1
      .replace(/[\uD800-\uDFFF]/g, '')
      .replace(/[^\u0020-\u007E\u00A0-\u00FF\u2013\u2014\u2022\u20AC\u2122]/g, '')
      .replace(/\s{2,}/g, ' ')
      .trim();

    return texto || fallback;
  }

  /**
   * Trunca texto para caber estritamente em uma única linha dentro de maxWidth (mm).
   */
  function truncarTextoLargura(doc, texto, maxWidth) {
    const limpo = sanitizarTextoPdf(texto, '');
    if (!limpo || maxWidth <= 2) return limpo;
    if (doc.getTextWidth(limpo) <= maxWidth) return limpo;

    const sufixo = '...';
    const largSufixo = doc.getTextWidth(sufixo);
    let inicio = 0;
    let fim = limpo.length;
    let melhor = '';

    while (inicio <= fim) {
      const meio = Math.floor((inicio + fim) / 2);
      const candidato = limpo.slice(0, meio).trimEnd();
      if (doc.getTextWidth(candidato) + largSufixo <= maxWidth) {
        melhor = candidato;
        inicio = meio + 1;
      } else {
        fim = meio - 1;
      }
    }
    return melhor ? `${melhor}${sufixo}` : sufixo;
  }

  /**
   * Calcula larguras exatas das colunas para o PDF garantindo soma igual a CONTENT_W (273mm).
   */
  function calcularLargurasSecao(colunas) {
    const colsPdf = (Array.isArray(colunas) ? colunas : []).filter((c) => c && !c.apenasUi);
    if (colsPdf.length === 0) return [];

    const pesosBrutos = colsPdf.map((c) => {
      const w = Number(c.larguraPdf);
      return Number.isFinite(w) && w > 0 ? w : (CONTENT_W / colsPdf.length);
    });
    const somaBruta = pesosBrutos.reduce((acc, w) => acc + w, 0) || CONTENT_W;
    const fator = CONTENT_W / somaBruta;

    const larguras = pesosBrutos.map((w) => Math.round(w * fator * 100) / 100);
    const somaParcial = larguras.slice(0, -1).reduce((acc, w) => acc + w, 0);
    larguras[larguras.length - 1] = Math.round((CONTENT_W - somaParcial) * 100) / 100;
    return larguras;
  }

  function hexParaRgba(hex, alpha) {
    const limpo = String(hex || '#1E3A8A').replace('#', '');
    if (limpo.length !== 6) return `rgba(30, 58, 138, ${alpha})`;
    const r = parseInt(limpo.slice(0, 2), 16);
    const g = parseInt(limpo.slice(2, 4), 16);
    const b = parseInt(limpo.slice(4, 6), 16);
    if ([r, g, b].some(Number.isNaN)) return `rgba(30, 58, 138, ${alpha})`;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  function criarCanvasOffscreen(largura, altura) {
    if (typeof root.document === 'undefined' || typeof root.document.createElement !== 'function') {
      return null;
    }
    const canvas = root.document.createElement('canvas');
    canvas.width = largura;
    canvas.height = altura;
    if (canvas.style) {
      canvas.style.width = `${largura}px`;
      canvas.style.height = `${altura}px`;
    }
    const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
    if (!ctx) return null;
    return { canvas, ctx };
  }

  const pluginFundoBranco = {
    id: 'fundoBrancoPdf',
    beforeDraw(chart) {
      const ctx = chart.ctx;
      if (!ctx) return;
      ctx.save();
      ctx.globalCompositeOperation = 'destination-over';
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, chart.width, chart.height);
      ctx.restore();
    }
  };

  /**
   * Renderiza o gráfico principal em canvas offscreen de alta resolução (tema claro institucional).
   */
  function gerarImagemGraficoPrincipalPdf(configPrincipal, tipoPreferido) {
    if (typeof root.Chart === 'undefined' || !configPrincipal || configPrincipal.vazio) {
      return null;
    }

    const labels = Array.isArray(configPrincipal.labels) ? configPrincipal.labels : [];
    const datasetsBrutos = Array.isArray(configPrincipal.datasets) ? configPrincipal.datasets : [];
    if (labels.length === 0 || datasetsBrutos.length === 0) return null;

    const superficie = criarCanvasOffscreen(1270, 500);
    if (!superficie) return null;

    const ehHorizontal = tipoPreferido === 'horizontalBar';
    const ehLinha = tipoPreferido === 'line';
    const tipoChart = ehLinha ? 'line' : 'bar';
    const indexAxis = ehHorizontal ? 'y' : 'x';

    const datasets = datasetsBrutos.map((ds, idx) => {
      const corBase = typeof ds.backgroundColor === 'string'
        ? ds.backgroundColor
        : PALETA_GRAFICOS_PDF[idx % PALETA_GRAFICOS_PDF.length];
      if (ehLinha) {
        return {
          label: sanitizarTextoPdf(ds.label, `Série ${idx + 1}`),
          data: Array.isArray(ds.data) ? ds.data.map((n) => Number(n) || 0) : [],
          borderColor: corBase,
          backgroundColor: hexParaRgba(corBase, 0.14),
          fill: true,
          tension: 0.3,
          borderWidth: 4,
          pointRadius: 5,
          pointBackgroundColor: '#FFFFFF',
          pointBorderColor: corBase,
          pointBorderWidth: 3
        };
      }
      return {
        label: sanitizarTextoPdf(ds.label, `Série ${idx + 1}`),
        data: Array.isArray(ds.data) ? ds.data.map((n) => Number(n) || 0) : [],
        backgroundColor: Array.isArray(ds.backgroundColor) ? ds.backgroundColor : corBase,
        borderRadius: 8,
        borderSkipped: false,
        maxBarThickness: 58
      };
    });

    const labelsSeguros = labels.map((l) => {
      const txt = sanitizarTextoPdf(l, '');
      return txt.length > 26 ? `${txt.slice(0, 24)}...` : txt;
    });

    const eixoValor = {
      beginAtZero: true,
      grid: { color: '#E2E8F0' },
      ticks: {
        precision: 0,
        color: '#475569',
        font: { size: 19, family: 'Inter, Arial, sans-serif' }
      }
    };

    const eixoCategoria = {
      grid: { display: false },
      ticks: {
        autoSkip: false,
        maxRotation: ehHorizontal ? 0 : 22,
        color: '#1E293B',
        font: { size: 18, weight: '600', family: 'Inter, Arial, sans-serif' }
      }
    };

    let chart = null;
    try {
      chart = new root.Chart(superficie.ctx, {
        type: tipoChart,
        data: { labels: labelsSeguros, datasets },
        plugins: [pluginFundoBranco],
        options: {
          responsive: false,
          animation: false,
          devicePixelRatio: 1,
          indexAxis,
          layout: { padding: { top: 18, right: 24, bottom: 14, left: 16 } },
          plugins: {
            legend: {
              display: datasets.length > 1,
              position: 'bottom',
              labels: {
                boxWidth: 20,
                padding: 18,
                color: '#1E293B',
                font: { size: 19, weight: '600', family: 'Inter, Arial, sans-serif' }
              }
            },
            tooltip: { enabled: false }
          },
          scales: ehHorizontal
            ? { x: eixoValor, y: eixoCategoria }
            : { x: eixoCategoria, y: eixoValor }
        }
      });
      return chart.toBase64Image('image/png', 1.0);
    } catch (erro) {
      console.warn('Falha ao gerar gráfico principal para PDF:', erro);
      return null;
    } finally {
      if (chart && typeof chart.destroy === 'function') chart.destroy();
    }
  }

  /**
   * Renderiza o gráfico secundário (Rosca/Doughnut) em canvas offscreen com legenda à direita e total no centro.
   */
  function gerarImagemGraficoSecundarioPdf(configSecundario) {
    if (typeof root.Chart === 'undefined' || !configSecundario || configSecundario.vazio) {
      return null;
    }

    const labels = Array.isArray(configSecundario.labels) ? configSecundario.labels : [];
    const valores = Array.isArray(configSecundario.valores) ? configSecundario.valores.map((v) => Math.max(0, Number(v) || 0)) : [];
    const total = valores.reduce((acc, v) => acc + v, 0);
    if (labels.length === 0 || total <= 0) return null;

    const superficie = criarCanvasOffscreen(960, 500);
    if (!superficie) return null;

    const cores = Array.isArray(configSecundario.cores) && configSecundario.cores.length > 0
      ? configSecundario.cores
      : PALETA_GRAFICOS_PDF;

    const unidadeCentro = sanitizarTextoPdf(configSecundario.unidadeCentro || 'total', 'total');

    const pluginCentroRosca = {
      id: 'centroRoscaPdf',
      afterDatasetsDraw(chart) {
        const meta = chart.getDatasetMeta(0);
        const arco = meta && meta.data && meta.data[0];
        if (!arco) return;
        const { x, y } = arco;
        const ctx = chart.ctx;
        ctx.save();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#1E3A8A';
        ctx.font = 'bold 42px Inter, Arial, sans-serif';
        ctx.fillText(total.toLocaleString('pt-BR'), x, y - 14);
        ctx.fillStyle = '#64748B';
        ctx.font = '600 18px Inter, Arial, sans-serif';
        ctx.fillText(unidadeCentro, x, y + 20);
        ctx.restore();
      }
    };

    let chart = null;
    try {
      chart = new root.Chart(superficie.ctx, {
        type: 'doughnut',
        data: {
          labels: labels.map((l) => sanitizarTextoPdf(l, '')),
          datasets: [{
            data: valores,
            backgroundColor: labels.map((_, idx) => cores[idx % cores.length]),
            borderColor: '#FFFFFF',
            borderWidth: 4
          }]
        },
        plugins: [pluginFundoBranco, pluginCentroRosca],
        options: {
          responsive: false,
          animation: false,
          devicePixelRatio: 1,
          cutout: '62%',
          layout: { padding: { top: 20, right: 20, bottom: 20, left: 18 } },
          plugins: {
            tooltip: { enabled: false },
            legend: {
              display: true,
              position: 'right',
              labels: {
                boxWidth: 18,
                boxHeight: 18,
                padding: 16,
                color: '#1E293B',
                font: { size: 15, weight: '600', family: 'Inter, Arial, sans-serif' },
                generateLabels(chartInst) {
                  const data = chartInst.data;
                  const ds = data.datasets[0] || {};
                  return (data.labels || []).map((lbl, idx) => {
                    const val = Number((ds.data || [])[idx] || 0);
                    const perc = total > 0 ? Math.round((val / total) * 100) : 0;
                    const nomeCurto = lbl.length > 36 ? `${lbl.slice(0, 34)}...` : lbl;
                    return {
                      text: `${nomeCurto}: ${val.toLocaleString('pt-BR')} (${perc}%)`,
                      fillStyle: Array.isArray(ds.backgroundColor) ? ds.backgroundColor[idx] : '#1E3A8A',
                      strokeStyle: '#FFFFFF',
                      lineWidth: 2,
                      hidden: false,
                      index: idx
                    };
                  });
                }
              }
            }
          }
        }
      });
      return chart.toBase64Image('image/png', 1.0);
    } catch (erro) {
      console.warn('Falha ao gerar gráfico secundário para PDF:', erro);
      return null;
    } finally {
      if (chart && typeof chart.destroy === 'function') chart.destroy();
    }
  }

  function garantirEspacoVertical(doc, yAtual, alturaNecessaria) {
    if (yAtual + alturaNecessaria > CONTENT_BOTTOM) {
      doc.addPage();
      return CONTENT_TOP_NEXT;
    }
    return yAtual;
  }

  function desenharBannerCabecalho(doc, metadados) {
    // Faixa institucional superior
    doc.setFillColor(...CORES_PDF.brandBlue);
    doc.rect(0, 0, PAGE_W, 25, 'F');
    doc.setFillColor(...CORES_PDF.emerald);
    doc.rect(0, 25, PAGE_W, 2, 'F');

    doc.setTextColor(...CORES_PDF.white);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text('CASA DA CRIANÇA  •  SISTEMA DOAR & GUARDAR', MARGIN_X, 8);

    doc.setFontSize(14);
    const titulo = truncarTextoLargura(doc, metadados.tituloDocumento || 'Relatório Administrativo', 200);
    doc.text(titulo, MARGIN_X, 15.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    const subtitulo = truncarTextoLargura(doc, metadados.subtituloDocumento || 'Prestação de contas e indicadores operacionais em tempo real', 205);
    doc.text(subtitulo, MARGIN_X, 21.5);

    // Selo à direita
    doc.setFillColor(...CORES_PDF.pastelGreen);
    doc.roundedRect(PAGE_W - MARGIN_X - 46, 5.5, 46, 7, 2, 2, 'F');
    doc.setTextColor(...CORES_PDF.emeraldDark);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.text('DOCUMENTO OFICIAL', PAGE_W - MARGIN_X - 23, 10.2, { align: 'center' });

    doc.setTextColor(...CORES_PDF.pastelBlue);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.text(truncarTextoLargura(doc, `Emitido em ${metadados.emitidoEm}`, 68), PAGE_W - MARGIN_X, 17, { align: 'right' });
    doc.text(truncarTextoLargura(doc, `Responsável: ${metadados.emissor}`, 68), PAGE_W - MARGIN_X, 21.5, { align: 'right' });

    // Caixa de metadados e filtros ativos
    const yBox = 30.5;
    doc.setFillColor(...CORES_PDF.slate50);
    doc.setDrawColor(...CORES_PDF.slate200);
    doc.setLineWidth(0.3);
    doc.roundedRect(MARGIN_X, yBox, CONTENT_W, 11.5, 2, 2, 'FD');

    const escopoTexto = `Escopo: ${sanitizarTextoPdf(metadados.escopoRotulo)}  |  Local: ${sanitizarTextoPdf(metadados.localFiltro)}  |  Categoria: ${sanitizarTextoPdf(metadados.categoriaFiltro)}  |  Período: ${sanitizarTextoPdf(metadados.periodoRotulo)}`;
    doc.setTextColor(...CORES_PDF.brandBlue);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.text(truncarTextoLargura(doc, escopoTexto, CONTENT_W - 55), MARGIN_X + 3.5, yBox + 5);

    doc.setTextColor(...CORES_PDF.slate500);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    const resumoModulos = `${metadados.totalSecoes} módulo(s) incluído(s) • Gerado a partir dos registros ativos da AWS`;
    doc.text(truncarTextoLargura(doc, resumoModulos, CONTENT_W - 8), MARGIN_X + 3.5, yBox + 9.5);

    return yBox + 15;
  }

  function desenharKpisPdf(doc, kpis, startY) {
    const lista = Array.isArray(kpis) ? kpis.slice(0, 4) : [];
    if (lista.length === 0) return startY;

    const alturaCard = 20;
    const y = garantirEspacoVertical(doc, startY, alturaCard + 4);
    const gap = 4;
    const larguraCard = (CONTENT_W - gap * (lista.length - 1)) / lista.length;

    const estilosTema = [
      { bg: CORES_PDF.pastelBlue, border: [191, 219, 254], label: CORES_PDF.brandBlue, valor: CORES_PDF.brandBlue },
      { bg: CORES_PDF.pastelGreen, border: [167, 243, 208], label: CORES_PDF.emeraldDark, valor: CORES_PDF.emeraldDark },
      { bg: CORES_PDF.pastelYellow, border: [253, 230, 138], label: CORES_PDF.amberDark, valor: CORES_PDF.amberDark },
      { bg: CORES_PDF.white, border: CORES_PDF.slate200, label: CORES_PDF.slate500, valor: CORES_PDF.brandBlue }
    ];

    lista.forEach((kpi, idx) => {
      const x = MARGIN_X + idx * (larguraCard + gap);
      const tema = estilosTema[idx % estilosTema.length];
      const maxTxt = larguraCard - 6;

      doc.setFillColor(...tema.bg);
      doc.setDrawColor(...tema.border);
      doc.setLineWidth(0.35);
      doc.roundedRect(x, y, larguraCard, alturaCard, 2, 2, 'FD');

      doc.setTextColor(...tema.label);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      doc.text(truncarTextoLargura(doc, String(kpi.label || '').toUpperCase(), maxTxt), x + 3, y + 5.5);

      doc.setTextColor(...tema.valor);
      doc.setFont('helvetica', 'bold');
      const valorSanitizado = sanitizarTextoPdf(kpi.valor);
      let fontSizeValor = 11;
      doc.setFontSize(fontSizeValor);
      while (fontSizeValor > 8 && doc.getTextWidth(valorSanitizado) > maxTxt) {
        fontSizeValor -= 0.5;
        doc.setFontSize(fontSizeValor);
      }
      doc.text(truncarTextoLargura(doc, valorSanitizado, maxTxt), x + 3, y + 12.2);

      doc.setTextColor(...CORES_PDF.slate500);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7);
      doc.text(truncarTextoLargura(doc, kpi.subtitulo || 'Indicador consolidado', maxTxt), x + 3, y + 17);
    });

    return y + alturaCard + 4.5;
  }

  function desenharBlocoGraficosPdf(doc, configPrincipal, configSecundario, tipoPreferido, startY) {
    const alturaBox = 74;
    const y = garantirEspacoVertical(doc, startY, alturaBox + 4);

    const wEsq = 156;
    const gap = 5;
    const wDir = CONTENT_W - wEsq - gap; // 112mm
    const xEsq = MARGIN_X;
    const xDir = MARGIN_X + wEsq + gap;

    const imgEsq = gerarImagemGraficoPrincipalPdf(configPrincipal, tipoPreferido);
    const imgDir = gerarImagemGraficoSecundarioPdf(configSecundario);

    // Card esquerdo
    doc.setFillColor(...CORES_PDF.white);
    doc.setDrawColor(...CORES_PDF.slate200);
    doc.setLineWidth(0.35);
    doc.roundedRect(xEsq, y, wEsq, alturaBox, 2, 2, 'FD');
    doc.setTextColor(...CORES_PDF.brandBlue);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text(truncarTextoLargura(doc, configPrincipal?.titulo || 'Gráfico Comparativo', wEsq - 8), xEsq + 4, y + 6);

    if (imgEsq) {
      doc.addImage(imgEsq, 'PNG', xEsq + 2.5, y + 8.5, wEsq - 5, alturaBox - 11, undefined, 'FAST');
    } else {
      doc.setTextColor(...CORES_PDF.slate500);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.text('Sem dados suficientes para exibir o gráfico neste recorte.', xEsq + wEsq / 2, y + alturaBox / 2 + 2, { align: 'center' });
    }

    // Card direito
    doc.setFillColor(...CORES_PDF.white);
    doc.setDrawColor(...CORES_PDF.slate200);
    doc.roundedRect(xDir, y, wDir, alturaBox, 2, 2, 'FD');
    doc.setTextColor(...CORES_PDF.brandBlue);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text(truncarTextoLargura(doc, configSecundario?.titulo || 'Distribuição Proporcional', wDir - 8), xDir + 4, y + 6);

    if (imgDir) {
      doc.addImage(imgDir, 'PNG', xDir + 2, y + 8.5, wDir - 4, alturaBox - 11, undefined, 'FAST');
    } else {
      doc.setTextColor(...CORES_PDF.slate500);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.text('Sem registros proporcionais para exibir.', xDir + wDir / 2, y + alturaBox / 2 + 2, { align: 'center' });
    }

    return y + alturaBox + 5;
  }

  function desenharIndiceModulosPdf(doc, secoes, startY) {
    if (!Array.isArray(secoes) || secoes.length <= 1) return startY;

    let y = garantirEspacoVertical(doc, startY, 38);

    doc.setFillColor(...CORES_PDF.pastelBlue);
    doc.roundedRect(MARGIN_X, y, CONTENT_W, 8, 1.5, 1.5, 'F');
    doc.setTextColor(...CORES_PDF.brandBlue);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text('SUMÁRIO EXECUTIVO DOS MÓDULOS INCLUÍDOS NO RELATÓRIO', MARGIN_X + 3.5, y + 5.4);
    y += 9.5;

    const colunasSumario = [
      { titulo: 'Nº', larguraPdf: 14, alinhamento: 'center', quebraLinha: false },
      { titulo: 'Módulo / Categoria do Relatório', larguraPdf: 100, alinhamento: 'left', quebraLinha: false },
      { titulo: 'Registros', larguraPdf: 34, alinhamento: 'center', quebraLinha: false },
      { titulo: 'Resumo de Indicadores', larguraPdf: 125, alinhamento: 'left', quebraLinha: false }
    ];
    const larguras = calcularLargurasSecao(colunasSumario);
    const columnStyles = {};
    larguras.forEach((w, idx) => {
      columnStyles[idx] = {
        cellWidth: w,
        halign: colunasSumario[idx].alinhamento,
        overflow: 'ellipsize'
      };
    });

    const linhas = secoes.map((sec, idx) => [
      String(sec.numero || idx + 1).padStart(2, '0'),
      sanitizarTextoPdf(sec.titulo),
      `${Number(sec.totalRegistros ?? (sec.linhas ? sec.linhas.length : 0))} reg.`,
      sanitizarTextoPdf(sec.resumoInline || sec.subtitulo)
    ]);

    doc.autoTable({
      startY: y,
      head: [colunasSumario.map((c) => c.titulo)],
      body: linhas,
      tableWidth: CONTENT_W,
      margin: { left: MARGIN_X, right: MARGIN_X, top: CONTENT_TOP_NEXT, bottom: 15 },
      rowPageBreak: 'avoid',
      showHead: 'everyPage',
      theme: 'grid',
      styles: {
        font: 'helvetica',
        fontSize: 7.5,
        textColor: CORES_PDF.slate900,
        lineColor: CORES_PDF.slate200,
        lineWidth: 0.2,
        cellPadding: { top: 1.8, right: 2, bottom: 1.8, left: 2 },
        valign: 'middle'
      },
      headStyles: {
        fillColor: CORES_PDF.brandBlue,
        textColor: CORES_PDF.white,
        fontStyle: 'bold',
        fontSize: 7.5,
        overflow: 'ellipsize'
      },
      alternateRowStyles: { fillColor: CORES_PDF.slate50 },
      columnStyles
    });

    return (doc.lastAutoTable && doc.lastAutoTable.finalY ? doc.lastAutoTable.finalY : y + 20) + 6;
  }

  function resolverEstiloSemanticaCelula(textoCelula) {
    const txt = String(textoCelula || '').toLowerCase();
    if (!txt) return null;

    if (txt.includes('vencido') || txt.includes('abaixo do') || txt.includes('abaixo da meta') || txt.includes('faltam')) {
      return { fillColor: CORES_PDF.redLight, textColor: CORES_PDF.redDark, fontStyle: 'bold' };
    }
    if (txt.includes('urgente') || txt.includes('atenção') || txt.includes('atencao') || txt.includes('alerta')) {
      return { fillColor: CORES_PDF.pastelYellow, textColor: CORES_PDF.amberDark, fontStyle: 'bold' };
    }
    if (txt.includes('sucesso') || txt.includes('abastecido') || txt.includes('regular') || txt === 'ativo' || txt === 'ativa' || txt.includes('em uso')) {
      return { fillColor: CORES_PDF.pastelGreen, textColor: CORES_PDF.emeraldDark, fontStyle: 'bold' };
    }
    if (txt === 'inativo' || txt === 'inativa' || txt.includes('sem estoque') || txt.includes('livre') || txt.includes('disponível') || txt.includes('disponivel')) {
      return { fillColor: CORES_PDF.slate100, textColor: CORES_PDF.slate700, fontStyle: 'bold' };
    }
    return null;
  }

  function desenharSecaoTabelaPdf(doc, secao, indice, startY) {
    // Evita título órfão no fim da página
    let y = garantirEspacoVertical(doc, startY, 38);

    const numeroFmt = String(secao.numero || indice + 1).padStart(2, '0');
    const tituloSecao = `${numeroFmt}. ${sanitizarTextoPdf(secao.titulo)}`;
    const resumoSecao = sanitizarTextoPdf(secao.resumoInline || '');

    // Barra de título da seção
    doc.setFillColor(...CORES_PDF.pastelBlue);
    doc.setDrawColor(191, 219, 254);
    doc.setLineWidth(0.3);
    doc.roundedRect(MARGIN_X, y, CONTENT_W, 9, 1.5, 1.5, 'FD');

    doc.setTextColor(...CORES_PDF.brandBlue);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.text(truncarTextoLargura(doc, tituloSecao, 145), MARGIN_X + 3.5, y + 6);

    if (resumoSecao && resumoSecao !== '--') {
      doc.setTextColor(...CORES_PDF.slate700);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.text(truncarTextoLargura(doc, resumoSecao, 120), PAGE_W - MARGIN_X - 3.5, y + 5.9, { align: 'right' });
    }

    y += 10.5;

    const colunasPdf = (Array.isArray(secao.colunas) ? secao.colunas : []).filter((c) => c && !c.apenasUi);
    const linhas = Array.isArray(secao.linhas) ? secao.linhas : [];

    if (colunasPdf.length === 0 || linhas.length === 0) {
      doc.setFillColor(...CORES_PDF.slate50);
      doc.setDrawColor(...CORES_PDF.slate200);
      doc.roundedRect(MARGIN_X, y, CONTENT_W, 11, 1.5, 1.5, 'FD');
      doc.setTextColor(...CORES_PDF.slate500);
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(8);
      doc.text('Nenhum registro encontrado para este recorte.', MARGIN_X + 4, y + 7);
      return y + 15;
    }

    const larguras = calcularLargurasSecao(colunasPdf);
    const columnStyles = {};
    const indicesDestaqueSemantica = new Set();

    colunasPdf.forEach((col, colIdx) => {
      columnStyles[colIdx] = {
        cellWidth: larguras[colIdx],
        halign: col.alinhamento || 'left',
        overflow: col.quebraLinha ? 'linebreak' : 'ellipsize'
      };
      if (col.destaqueSemantica) {
        indicesDestaqueSemantica.add(colIdx);
      }
    });

    const head = [colunasPdf.map((c) => sanitizarTextoPdf(c.titulo))];
    const body = linhas.map((linha) =>
      colunasPdf.map((_, colIdx) => sanitizarTextoPdf(Array.isArray(linha) ? linha[colIdx] : '--'))
    );

    const foot = Array.isArray(secao.linhaTotal) && secao.linhaTotal.length > 0
      ? [colunasPdf.map((_, colIdx) => sanitizarTextoPdf(secao.linhaTotal[colIdx], ''))]
      : undefined;

    doc.autoTable({
      startY: y,
      head,
      body,
      foot,
      tableWidth: CONTENT_W,
      margin: { left: MARGIN_X, right: MARGIN_X, top: CONTENT_TOP_NEXT, bottom: 15 },
      rowPageBreak: 'avoid',
      showHead: 'everyPage',
      showFoot: foot ? 'lastPage' : 'never',
      theme: 'grid',
      styles: {
        font: 'helvetica',
        fontSize: 7.5,
        textColor: CORES_PDF.slate900,
        lineColor: CORES_PDF.slate200,
        lineWidth: 0.2,
        cellPadding: { top: 2, right: 2, bottom: 2, left: 2 },
        valign: 'middle'
      },
      headStyles: {
        fillColor: CORES_PDF.brandBlue,
        textColor: CORES_PDF.white,
        fontStyle: 'bold',
        fontSize: 7.5,
        overflow: 'ellipsize',
        valign: 'middle'
      },
      footStyles: {
        fillColor: CORES_PDF.pastelBlue,
        textColor: CORES_PDF.brandBlue,
        fontStyle: 'bold',
        fontSize: 7.5,
        overflow: 'ellipsize'
      },
      alternateRowStyles: { fillColor: CORES_PDF.slate50 },
      columnStyles,
      didParseCell(data) {
        if (data.section === 'body' && indicesDestaqueSemantica.has(data.column.index)) {
          const estilo = resolverEstiloSemanticaCelula(data.cell.text && data.cell.text[0]);
          if (estilo) {
            data.cell.styles.fillColor = estilo.fillColor;
            data.cell.styles.textColor = estilo.textColor;
            data.cell.styles.fontStyle = estilo.fontStyle;
          }
        }
      }
    });

    const finalY = doc.lastAutoTable && doc.lastAutoTable.finalY ? doc.lastAutoTable.finalY : y + 20;
    return finalY + 6;
  }

  function estamparCabecalhoRodapePaginas(doc, metadados) {
    const totalPaginas = doc.getNumberOfPages();
    for (let p = 1; p <= totalPaginas; p += 1) {
      doc.setPage(p);

      // Cabeçalho corrido a partir da página 2
      if (p >= 2) {
        doc.setTextColor(...CORES_PDF.brandBlue);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8);
        doc.text('Casa da Criança  •  Doar & Guardar', MARGIN_X, 11);

        doc.setTextColor(...CORES_PDF.slate500);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.5);
        doc.text(truncarTextoLargura(doc, metadados.tituloDocumento || 'Relatório Administrativo', 150), PAGE_W - MARGIN_X, 11, { align: 'right' });

        doc.setDrawColor(...CORES_PDF.slate200);
        doc.setLineWidth(0.3);
        doc.line(MARGIN_X, 14, PAGE_W - MARGIN_X, 14);
      }

      // Rodapé oficial em todas as páginas
      doc.setDrawColor(...CORES_PDF.slate200);
      doc.setLineWidth(0.3);
      doc.line(MARGIN_X, 199, PAGE_W - MARGIN_X, 199);

      doc.setTextColor(...CORES_PDF.slate500);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.text(
        truncarTextoLargura(doc, `Emitido em ${sanitizarTextoPdf(metadados.emitidoEm)}  •  ${sanitizarTextoPdf(metadados.emissor)}  •  Documento Oficial`, 190),
        MARGIN_X,
        204
      );

      doc.setFont('helvetica', 'bold');
      doc.setTextColor(...CORES_PDF.brandBlue);
      doc.text(`Página ${p} de ${totalPaginas}`, PAGE_W - MARGIN_X, 204, { align: 'right' });
    }
  }

  /**
   * Gera e salva o arquivo PDF próprio do relatório (sem screenshot do DOM).
   */
  function gerarPdfRelatorioInstitucional(payload) {
    const jsPdfCtor = root.jspdf && root.jspdf.jsPDF;
    if (typeof jsPdfCtor !== 'function') {
      throw new Error('Biblioteca jsPDF não carregada. Verifique a conexão com a internet e recarregue a página.');
    }

    const doc = new jsPdfCtor({
      orientation: 'landscape',
      unit: 'mm',
      format: 'a4',
      compress: true
    });

    if (typeof doc.autoTable !== 'function') {
      throw new Error('Plugin jsPDF-AutoTable não carregado. Verifique a conexão e recarregue a página.');
    }

    const secoes = Array.isArray(payload?.secoes) ? payload.secoes : [];
    const metadados = {
      tituloDocumento: payload?.tituloDocumento || 'Relatório Institucional',
      subtituloDocumento: payload?.subtituloDocumento || 'Dados consolidados em tempo real',
      emitidoEm: payload?.emitidoEm || new Date().toLocaleString('pt-BR'),
      emissor: payload?.emissor || 'Administrador',
      escopoRotulo: payload?.escopoRotulo || 'Completo',
      localFiltro: payload?.localFiltro || 'Todos os locais',
      categoriaFiltro: payload?.categoriaFiltro || 'Todas as categorias',
      periodoRotulo: payload?.periodoRotulo || 'Todo o histórico',
      totalSecoes: secoes.length
    };

    let y = desenharBannerCabecalho(doc, metadados);
    y = desenharKpisPdf(doc, payload?.kpis || [], y);
    y = desenharBlocoGraficosPdf(
      doc,
      payload?.graficoPrincipal,
      payload?.graficoSecundario,
      payload?.tipoGraficoPreferido || 'bar',
      y
    );

    if (secoes.length > 1) {
      y = desenharIndiceModulosPdf(doc, secoes, y);
    }

    secoes.forEach((secao, idx) => {
      y = desenharSecaoTabelaPdf(doc, secao, idx, y);
    });

    estamparCabecalhoRodapePaginas(doc, metadados);

    const nomeArquivo = sanitizarTextoPdf(
      payload?.nomeArquivo || `relatorio_casadacrianca_${new Date().toISOString().split('T')[0]}.pdf`,
      'relatorio_casadacrianca.pdf'
    ).replace(/\s+/g, '_');

    doc.save(nomeArquivo);
    return {
      sucesso: true,
      nomeArquivo,
      totalPaginas: doc.getNumberOfPages(),
      totalSecoes: secoes.length
    };
  }

  const engine = {
    PAGE_W,
    PAGE_H,
    MARGIN_X,
    CONTENT_W,
    gerarPdfRelatorioInstitucional,
    sanitizarTextoPdf,
    calcularLargurasSecao,
    truncarTextoLargura
  };

  root.RelatoriosPdfEngine = engine;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = engine;
  }
})(typeof window !== 'undefined' ? window : globalThis);
