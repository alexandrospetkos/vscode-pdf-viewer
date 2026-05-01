import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

export const MCP_STATE_FILE = path.join(os.tmpdir(), 'vscode-pdf-viewer-mcp-state.json');

export class PdfEditorProvider implements vscode.CustomReadonlyEditorProvider {
	public static readonly viewType = 'vscode-pdf-viewer.pdf';
	private activePanel: vscode.WebviewPanel | undefined;

	public static register(context: vscode.ExtensionContext): vscode.Disposable {
		const provider = new PdfEditorProvider(context);

		const disposables: vscode.Disposable[] = [
			vscode.window.registerCustomEditorProvider(
				PdfEditorProvider.viewType,
				provider,
				{
					webviewOptions: {
						retainContextWhenHidden: true,
						enableFindWidget: true,
					},
					supportsMultipleEditorsPerDocument: true,
				}
			),
			vscode.commands.registerCommand('vscode-pdf-viewer.zoomIn', () => {
				provider.activePanel?.webview.postMessage({ type: 'zoom', direction: 'in' });
			}),
			vscode.commands.registerCommand('vscode-pdf-viewer.zoomOut', () => {
				provider.activePanel?.webview.postMessage({ type: 'zoom', direction: 'out' });
			}),
			vscode.commands.registerCommand('vscode-pdf-viewer.zoomReset', () => {
				provider.activePanel?.webview.postMessage({ type: 'zoom', direction: 'reset' });
			}),
		];

		return vscode.Disposable.from(...disposables);
	}

	constructor(private readonly context: vscode.ExtensionContext) {}

	async openCustomDocument(uri: vscode.Uri): Promise<vscode.CustomDocument> {
		return { uri, dispose: () => {} };
	}

	async resolveCustomEditor(
		document: vscode.CustomDocument,
		webviewPanel: vscode.WebviewPanel,
	): Promise<void> {
		const webview = webviewPanel.webview;
		const distUri = vscode.Uri.joinPath(this.context.extensionUri, 'dist');

		webview.options = {
			enableScripts: true,
			localResourceRoots: [
				distUri,
				vscode.Uri.joinPath(document.uri, '..'),
			],
		};

		const pdfJsUri = webview.asWebviewUri(vscode.Uri.joinPath(distUri, 'pdf.min.mjs'));
		const workerUri = webview.asWebviewUri(vscode.Uri.joinPath(distUri, 'pdf.worker.min.mjs'));
		const cssUri = webview.asWebviewUri(vscode.Uri.joinPath(distUri, 'pdf_viewer.css'));
		const pdfUri = webview.asWebviewUri(document.uri);

		webview.html = this.getHtml(webview, pdfJsUri, workerUri, cssUri, pdfUri);

		this.activePanel = webviewPanel;

		// MCP state bridge: track selection and page text for the MCP server
		const pdfName = path.basename(document.uri.fsPath);
		const state = {
			pdfPath: document.uri.fsPath,
			pdfName,
			selection: { text: '', pageNumber: null as number | null },
			pages: [] as { pageNumber: number; text: string }[],
		};

		webview.onDidReceiveMessage((msg: { type: string; [key: string]: unknown }) => {
			if (msg.type === 'pageTexts') {
				state.pages = msg.pageTexts as typeof state.pages;
				fs.writeFileSync(MCP_STATE_FILE, JSON.stringify(state, null, 2));
			} else if (msg.type === 'selectionChanged') {
				state.selection = { text: msg.text as string, pageNumber: msg.pageNumber as number | null };
				fs.writeFileSync(MCP_STATE_FILE, JSON.stringify(state, null, 2));
			}
		});

		webviewPanel.onDidChangeViewState(() => {
			if (webviewPanel.active) {
				this.activePanel = webviewPanel;
			}
		});
		webviewPanel.onDidDispose(() => {
			if (this.activePanel === webviewPanel) {
				this.activePanel = undefined;
			}
			try { fs.unlinkSync(MCP_STATE_FILE); } catch {}
		});
	}

	private getHtml(
		webview: vscode.Webview,
		pdfJsUri: vscode.Uri,
		workerUri: vscode.Uri,
		cssUri: vscode.Uri,
		pdfUri: vscode.Uri,
	): string {
		const nonce = getNonce();

		return /*html*/`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy"
    content="default-src 'none'; script-src 'nonce-${nonce}' ${webview.cspSource}; style-src 'nonce-${nonce}' ${webview.cspSource}; worker-src blob: ${webview.cspSource}; connect-src ${webview.cspSource}; font-src data: blob: ${webview.cspSource};">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <link rel="stylesheet" href="${cssUri}">
  <style nonce="${nonce}">
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      background: var(--vscode-editor-background, #1e1e1e);
      color: var(--vscode-editor-foreground, #d4d4d4);
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      align-items: center;
      padding: 0 0 16px;
      gap: 12px;
    }
    #toolbar {
      position: sticky;
      top: 0;
      z-index: 10;
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 6px 12px;
      background: var(--vscode-editorWidget-background, #252526);
      border-bottom: 1px solid var(--vscode-editorWidget-border, #454545);
      width: 100%;
      justify-content: center;
      font-family: var(--vscode-font-family, sans-serif);
      font-size: 13px;
    }
    #toolbar button {
      background: var(--vscode-button-secondaryBackground, #3a3d41);
      color: var(--vscode-button-secondaryForeground, #ccc);
      border: none;
      padding: 4px 10px;
      border-radius: 3px;
      cursor: pointer;
      font-size: 13px;
      font-family: inherit;
    }
    #toolbar button:hover {
      background: var(--vscode-button-secondaryHoverBackground, #505354);
    }
    #zoom-level {
      min-width: 48px;
      text-align: center;
    }
    .page-wrapper {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 4px;
    }
    .page-container {
      position: relative;
    }
    .page-label {
      font-family: var(--vscode-font-family, sans-serif);
      font-size: 12px;
      color: var(--vscode-descriptionForeground, #888);
    }
    canvas {
      display: block;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.3);
    }
    #loading {
      font-family: var(--vscode-font-family, sans-serif);
      font-size: 14px;
      padding: 32px;
    }
    #error {
      font-family: var(--vscode-font-family, sans-serif);
      font-size: 14px;
      color: var(--vscode-errorForeground, #f44);
      padding: 32px;
      white-space: pre-wrap;
      display: none;
    }
  </style>
</head>
<body>
  <div id="toolbar">
    <button id="zoom-out" title="Zoom out (Ctrl+-)">&#x2212;</button>
    <span id="zoom-level">100%</span>
    <button id="zoom-in" title="Zoom in (Ctrl+=)">+</button>
    <button id="zoom-fit" title="Fit to width">Fit</button>
  </div>
  <div id="loading">Loading PDF\u2026</div>
  <div id="error"></div>
  <div id="container"></div>

  <script nonce="${nonce}" type="module">
    import * as pdfjsLib from '${pdfJsUri}';

    // PDF.js worker must be loaded as a same-origin blob: URL. The webview
    // page lives at vscode-webview://… while asWebviewUri() rewrites resources
    // to https://…vscode-cdn.net/…, and browsers block cross-origin Worker
    // construction — pdf.js silently falls back to running the worker on the
    // main thread, taking ~30s to parse a typical PDF.
    const workerBlob = await (await fetch('${workerUri}')).blob();
    pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(workerBlob);

    const vscodeApi = acquireVsCodeApi();

    const container = document.getElementById('container');
    const loading = document.getElementById('loading');
    const errorEl = document.getElementById('error');
    const zoomLevelEl = document.getElementById('zoom-level');

    let pdf = null;
    let pages = [];
    let slots = [];
    let observer = null;
    let renderGeneration = 0;
    let layoutRafId = 0;

    let zoomPercent = 100;
    const ZOOM_STEP = 25;
    const SCROLL_ZOOM_STEP = 5;
    const ZOOM_MIN = 25;
    const ZOOM_MAX = 500;

    function computeFitZoom(firstPage) {
      const toolbarEl = document.getElementById('toolbar');
      const toolbarHeight = toolbarEl ? toolbarEl.offsetHeight : 40;
      const availableHeight = window.innerHeight - toolbarHeight - 28;
      const availableWidth = document.body.clientWidth - 32;
      const unscaled = firstPage.getViewport({ scale: 1 });
      const heightAt100 = unscaled.height * (availableWidth / unscaled.width);
      if (heightAt100 <= availableHeight) return 100;
      return Math.max(ZOOM_MIN, Math.floor(availableHeight / heightAt100 * 100));
    }

    // First-time DOM creation — empty placeholders only.
    function buildPlaceholders() {
      container.innerHTML = '';
      const viewportWidth = document.body.clientWidth - 32;
      const zoomFactor = zoomPercent / 100;

      slots = pages.map((page, idx) => {
        const unscaled = page.getViewport({ scale: 1 });
        const scale = (viewportWidth / unscaled.width) * zoomFactor;
        const viewport = page.getViewport({ scale });

        const wrapper = document.createElement('div');
        wrapper.className = 'page-wrapper';
        wrapper.dataset.pageIdx = String(idx);

        const label = document.createElement('div');
        label.className = 'page-label';
        label.textContent = 'Page ' + (idx + 1) + ' of ' + pdf.numPages;

        const pageContainer = document.createElement('div');
        pageContainer.className = 'page-container';
        pageContainer.style.width = viewport.width + 'px';
        pageContainer.style.height = viewport.height + 'px';

        wrapper.appendChild(label);
        wrapper.appendChild(pageContainer);
        container.appendChild(wrapper);

        return { wrapper, pageContainer, page, viewport, scale, rendered: false, canvas: null, textLayerDiv: null };
      });
    }

    // Subsequent zooms — keep existing canvases stretched as a preview.
    function updateSlotSizes() {
      const viewportWidth = document.body.clientWidth - 32;
      const zoomFactor = zoomPercent / 100;

      for (const slot of slots) {
        const unscaled = slot.page.getViewport({ scale: 1 });
        const scale = (viewportWidth / unscaled.width) * zoomFactor;
        slot.viewport = slot.page.getViewport({ scale });
        slot.scale = scale;
        slot.rendered = false;

        const w = slot.viewport.width + 'px';
        const h = slot.viewport.height + 'px';

        slot.pageContainer.style.width = w;
        slot.pageContainer.style.height = h;

        // Stretch existing canvas to new size (instant but blurry).
        if (slot.canvas) {
          slot.canvas.style.width = w;
          slot.canvas.style.height = h;
        }
        // Remove stale text layer — it can't be rescaled correctly.
        if (slot.textLayerDiv) {
          slot.textLayerDiv.remove();
          slot.textLayerDiv = null;
        }
      }
    }

    async function renderPage(slot, generation) {
      if (slot.rendered) return;
      slot.rendered = true;

      const { page, pageContainer, viewport, scale } = slot;
      const dpr = window.devicePixelRatio || 1;

      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      canvas.width = Math.round(viewport.width * dpr);
      canvas.height = Math.round(viewport.height * dpr);
      canvas.style.width = viewport.width + 'px';
      canvas.style.height = viewport.height + 'px';
      ctx.scale(dpr, dpr);

      if (generation !== renderGeneration) return;

      await page.render({ canvasContext: ctx, viewport }).promise;
      if (generation !== renderGeneration) return;

      // Swap stretched preview canvas for the crisp re-rendered one.
      if (slot.canvas) slot.canvas.remove();
      slot.canvas = canvas;
      pageContainer.insertBefore(canvas, pageContainer.firstChild);

      const textLayerDiv = document.createElement('div');
      textLayerDiv.className = 'textLayer';
      textLayerDiv.style.setProperty('--scale-factor', String(viewport.scale));
      pageContainer.appendChild(textLayerDiv);

      if (generation !== renderGeneration) { textLayerDiv.remove(); return; }

      const textContent = await page.getTextContent();
      if (generation !== renderGeneration) { textLayerDiv.remove(); return; }

      slot.textLayerDiv = textLayerDiv;
      const textLayer = new pdfjsLib.TextLayer({
        textContentSource: textContent,
        container: textLayerDiv,
        viewport: viewport,
      });
      // The constructor calls setLayerDimensions which sizes the layer
      // with CSS round(down, …, 1px), up to 1px smaller than the canvas.
      // Override with exact viewport values so percentage-based span
      // positions resolve identically to the canvas pixel grid.
      textLayerDiv.style.width = viewport.width + 'px';
      textLayerDiv.style.height = viewport.height + 'px';
      await textLayer.render();
    }

    function setupObserver() {
      if (observer) observer.disconnect();
      const gen = renderGeneration;

      observer = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const idx = parseInt(entry.target.dataset.pageIdx, 10);
          const slot = slots[idx];
          if (slot && !slot.rendered) renderPage(slot, gen);
        }
      }, { rootMargin: '200% 0px' });

      for (const slot of slots) observer.observe(slot.wrapper);
    }

    function applyLayout() {
      renderGeneration++;
      const se = document.scrollingElement;
      const scrollRatio = se.scrollHeight > 0 ? se.scrollTop / se.scrollHeight : 0;

      if (slots.length === 0) {
        buildPlaceholders();
      } else {
        updateSlotSizes();
      }

      zoomLevelEl.textContent = zoomPercent + '%';
      setupObserver();
      se.scrollTop = scrollRatio * se.scrollHeight;
    }

    function zoom(delta) {
      const next = zoomPercent + delta;
      if (next < ZOOM_MIN || next > ZOOM_MAX) return;
      zoomPercent = next;
      zoomLevelEl.textContent = zoomPercent + '%';
      // Batch rapid zoom changes (e.g. fast scroll wheel) into one layout.
      cancelAnimationFrame(layoutRafId);
      layoutRafId = requestAnimationFrame(applyLayout);
    }

    function fitToWidth() {
      zoomPercent = 100;
      zoomLevelEl.textContent = zoomPercent + '%';
      cancelAnimationFrame(layoutRafId);
      layoutRafId = requestAnimationFrame(applyLayout);
    }

    document.getElementById('zoom-in').addEventListener('click', () => zoom(ZOOM_STEP));
    document.getElementById('zoom-out').addEventListener('click', () => zoom(-ZOOM_STEP));
    document.getElementById('zoom-fit').addEventListener('click', fitToWidth);

    // Zoom via VS Code commands (Ctrl+= / Ctrl+- / Ctrl+0) — these are
    // routed through the extension host and are 100% reliable, unlike
    // keyboard events inside the webview which VS Code may intercept.
    window.addEventListener('message', (e) => {
      const msg = e.data;
      if (msg.type === 'zoom') {
        if (msg.direction === 'in') zoom(ZOOM_STEP);
        else if (msg.direction === 'out') zoom(-ZOOM_STEP);
        else if (msg.direction === 'reset') fitToWidth();
      }
    });

    // Capture phase so we intercept before the browser's scroll handler.
    window.addEventListener('wheel', (e) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      e.stopPropagation();
      zoom(e.deltaY < 0 ? SCROLL_ZOOM_STEP : -SCROLL_ZOOM_STEP);
    }, { passive: false, capture: true });

    async function init() {
      try {
        pdf = await pdfjsLib.getDocument('${pdfUri}').promise;
        loading.style.display = 'none';
        for (let i = 1; i <= pdf.numPages; i++) {
          pages.push(await pdf.getPage(i));
        }
        zoomPercent = computeFitZoom(pages[0]);
        applyLayout();

        // Extract all page text and send to extension for MCP server
        const pageTexts = [];
        for (let i = 0; i < pages.length; i++) {
          const tc = await pages[i].getTextContent();
          const text = tc.items.map(item => item.str + (item.hasEOL ? '\\n' : '')).join('');
          pageTexts.push({ pageNumber: i + 1, text });
        }
        vscodeApi.postMessage({ type: 'pageTexts', pageTexts });
      } catch (err) {
        loading.style.display = 'none';
        errorEl.style.display = 'block';
        errorEl.textContent = 'Failed to load PDF: ' + (err.message || err);
        console.error(err);
      }
    }

    // Track text selection and send to extension for MCP server
    document.addEventListener('selectionchange', () => {
      const sel = window.getSelection();
      const text = sel?.toString().trim();
      if (!text) {
        vscodeApi.postMessage({ type: 'selectionChanged', text: '', pageNumber: null });
        return;
      }
      let node = sel.anchorNode;
      let pageNumber = null;
      while (node && node !== document.body) {
        if (node.classList?.contains('page-wrapper')) {
          pageNumber = parseInt(node.dataset.pageIdx, 10) + 1;
          break;
        }
        node = node.parentNode;
      }
      vscodeApi.postMessage({ type: 'selectionChanged', text, pageNumber });
    });

    init();
  </script>
</body>
</html>`;
	}
}

function getNonce(): string {
	const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
	let nonce = '';
	for (let i = 0; i < 32; i++) {
		nonce += chars.charAt(Math.floor(Math.random() * chars.length));
	}
	return nonce;
}
