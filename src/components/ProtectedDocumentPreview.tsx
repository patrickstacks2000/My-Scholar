import { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileText,
  Loader2,
  Lock,
  RefreshCw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { getSupabaseAccessToken } from '../lib/supabase';
import { getFileKindForPreview } from '../utils/academic';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const DEFAULT_SUPABASE_ORIGIN = 'https://vppnkktmckbnjehzpnbq.supabase.co';

function getConfiguredSupabaseOrigin(): string {
  const raw = String(import.meta.env.VITE_SUPABASE_URL ?? '').trim();
  if (!raw) return DEFAULT_SUPABASE_ORIGIN;
  try {
    return new URL(raw).origin;
  } catch {
    return DEFAULT_SUPABASE_ORIGIN;
  }
}

export function toFetchableDocumentUrl(rawUrl: string): string {
  const clean = (rawUrl || '').trim();
  if (!clean) return '';
  if (clean.startsWith('blob:') || clean.startsWith('data:') || clean.startsWith('/')) {
    return clean;
  }
  try {
    const parsed = new URL(clean);
    const supabaseOrigin = getConfiguredSupabaseOrigin();
    if (
      (parsed.origin === supabaseOrigin || parsed.origin === DEFAULT_SUPABASE_ORIGIN) &&
      parsed.pathname.startsWith('/storage/v1/')
    ) {
      return `/api/sb${parsed.pathname}${parsed.search}`;
    }
  } catch {
    // keep raw URL
  }
  return clean;
}

function getFileExtension(name: string, url: string): string {
  const cleanName = (name || '').trim().toLowerCase().split('?')[0];
  const nameMatch = cleanName.match(/\.([a-z0-9]+)$/);
  if (nameMatch) return nameMatch[1];
  const cleanUrl = (url || '').trim().toLowerCase().split('?')[0].split('#')[0];
  const urlMatch = cleanUrl.match(/\.([a-z0-9]+)$/);
  return urlMatch ? urlMatch[1] : '';
}

async function fetchDocumentArrayBuffer(rawUrl: string): Promise<ArrayBuffer> {
  const fetchUrl = toFetchableDocumentUrl(rawUrl);
  if (!fetchUrl) {
    throw new Error('No file URL provided.');
  }
  const isSameOriginProxy = fetchUrl.startsWith('/api/sb/');
  let res = await fetch(fetchUrl);

  if (!res.ok && isSameOriginProxy && (res.status === 400 || res.status === 401 || res.status === 403)) {
    const token = await getSupabaseAccessToken().catch(() => null);
    if (token) {
      res = await fetch(fetchUrl, {
        headers: { Authorization: `Bearer ${token}` },
      });
    }
  }

  if (!res.ok) {
    throw new Error(`Unable to load document (HTTP ${res.status}).`);
  }
  return res.arrayBuffer();
}

interface ParsedDocxBlock {
  kind: 'heading' | 'paragraph' | 'table';
  text?: string;
  rows?: string[][];
}

async function parseDocxBlocks(arrayBuffer: ArrayBuffer): Promise<ParsedDocxBlock[]> {
  const zip = await JSZip.loadAsync(arrayBuffer);
  const docFile = zip.file('word/document.xml');
  if (!docFile) {
    throw new Error('Document XML was not found inside this Word file.');
  }
  const xmlText = await docFile.async('string');
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(xmlText, 'application/xml');
  const body = xmlDoc.getElementsByTagNameNS('*', 'body')[0];
  if (!body) return [];

  const blocks: ParsedDocxBlock[] = [];
  const children = Array.from(body.childNodes);

  for (const node of children) {
    if (node.nodeType !== 1) continue;
    const el = node as Element;
    const localName = el.localName;

    if (localName === 'p') {
      const texts: string[] = [];
      const tNodes = el.getElementsByTagNameNS('*', 't');
      for (let i = 0; i < tNodes.length; i += 1) {
        texts.push(tNodes[i].textContent ?? '');
      }
      const line = texts.join('').trim();
      if (!line) continue;
      const pStyleEl = el.getElementsByTagNameNS('*', 'pStyle')[0];
      const styleVal = (pStyleEl?.getAttribute('w:val') || pStyleEl?.getAttribute('val') || '').toLowerCase();
      const isHeading = styleVal.includes('heading') || styleVal.includes('title');
      blocks.push({ kind: isHeading ? 'heading' : 'paragraph', text: line });
    } else if (localName === 'tbl') {
      const trNodes = el.getElementsByTagNameNS('*', 'tr');
      const rows: string[][] = [];
      for (let r = 0; r < trNodes.length; r += 1) {
        const tcNodes = trNodes[r].getElementsByTagNameNS('*', 'tc');
        const rowCells: string[] = [];
        for (let c = 0; c < tcNodes.length; c += 1) {
          const cellTexts: string[] = [];
          const tNodes = tcNodes[c].getElementsByTagNameNS('*', 't');
          for (let i = 0; i < tNodes.length; i += 1) {
            cellTexts.push(tNodes[i].textContent ?? '');
          }
          rowCells.push(cellTexts.join(' ').trim());
        }
        if (rowCells.some(Boolean)) {
          rows.push(rowCells);
        }
      }
      if (rows.length > 0) {
        blocks.push({ kind: 'table', rows });
      }
    }
  }
  return blocks;
}

async function parsePptxSlides(arrayBuffer: ArrayBuffer): Promise<Array<{ slideNumber: number; lines: string[] }>> {
  const zip = await JSZip.loadAsync(arrayBuffer);
  const slideEntries = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((a, b) => {
      const numA = Number(a.match(/slide(\d+)\.xml/i)?.[1] ?? 0);
      const numB = Number(b.match(/slide(\d+)\.xml/i)?.[1] ?? 0);
      return numA - numB;
    });

  const parser = new DOMParser();
  const slides: Array<{ slideNumber: number; lines: string[] }> = [];
  for (const path of slideEntries) {
    const slideNumber = Number(path.match(/slide(\d+)\.xml/i)?.[1] ?? slides.length + 1);
    const xml = await zip.files[path].async('string');
    const doc = parser.parseFromString(xml, 'application/xml');
    const pNodes = doc.getElementsByTagNameNS('*', 'p');
    const lines: string[] = [];
    for (let i = 0; i < pNodes.length; i += 1) {
      const tNodes = pNodes[i].getElementsByTagNameNS('*', 't');
      const parts: string[] = [];
      for (let j = 0; j < tNodes.length; j += 1) {
        parts.push(tNodes[j].textContent ?? '');
      }
      const joined = parts.join('').trim();
      if (joined) lines.push(joined);
    }
    slides.push({ slideNumber, lines });
  }
  return slides;
}

function PdfCanvasPage({
  pdfDoc,
  pageNumber,
  scale,
}: {
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  pageNumber: number;
  scale: number;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [visible, setVisible] = useState(pageNumber <= 2);
  const [rendered, setRendered] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || visible) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '400px 0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;
    setRendered(false);

    pdfDoc
      .getPage(pageNumber)
      .then((page) => {
        if (cancelled || !canvasRef.current) return;
        const containerWidth = containerRef.current?.clientWidth
          ? Math.max(280, containerRef.current.clientWidth - 16)
          : 760;
        const unscaledViewport = page.getViewport({ scale: 1 });
        const fitScale = Math.min(2, containerWidth / unscaledViewport.width);
        const effectiveScale = fitScale * scale;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const viewport = page.getViewport({ scale: effectiveScale });
        const canvas = canvasRef.current;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        renderTask = page.render({ canvas, canvasContext: ctx, viewport });
        return renderTask.promise;
      })
      .then(() => {
        if (!cancelled) setRendered(true);
      })
      .catch(() => {
        // ignore aborted render errors
      });

    return () => {
      cancelled = true;
      try {
        renderTask?.cancel();
      } catch {
        // ignore cancel error
      }
    };
  }, [pdfDoc, pageNumber, scale, visible]);

  return (
    <div
      ref={containerRef}
      className="flex flex-col items-center rounded-lg border border-slate-200 bg-white p-2 shadow-xs"
    >
      {!rendered && (
        <div className="flex h-32 items-center justify-center text-xs text-slate-400">
          Rendering page {pageNumber}…
        </div>
      )}
      <canvas
        ref={canvasRef}
        onContextMenu={(e) => e.preventDefault()}
        className={`max-w-full rounded ${rendered ? 'block' : 'hidden'}`}
      />
      <span className="mt-1.5 text-[11px] font-medium text-slate-400">
        Page {pageNumber}
      </span>
    </div>
  );
}

export interface ProtectedDocumentPreviewProps {
  name: string;
  url: string;
  type?: string;
  isExternal?: boolean;
}

export function ProtectedDocumentPreview({
  name,
  url,
  type,
  isExternal = false,
}: ProtectedDocumentPreviewProps) {
  const kind = getFileKindForPreview({ name, url, type });
  const ext = getFileExtension(name, url);
  const fetchUrl = toFetchableDocumentUrl(url);

  const [imgSrc, setImgSrc] = useState(fetchUrl);
  const [imgFailed, setImgFailed] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  // PDF state
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [zoom, setZoom] = useState(1);

  // Structured non-PDF document state
  const [docxBlocks, setDocxBlocks] = useState<ParsedDocxBlock[] | null>(null);
  const [sheets, setSheets] = useState<Array<{ name: string; rows: string[][] }> | null>(null);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const [pptxSlides, setPptxSlides] = useState<Array<{ slideNumber: number; lines: string[] }> | null>(
    null
  );
  const [plainText, setPlainText] = useState<string | null>(null);

  useEffect(() => {
    setImgSrc(toFetchableDocumentUrl(url));
    setImgFailed(false);
  }, [url]);

  useEffect(() => {
    if (kind === 'image') return;

    const isPdf = kind === 'pdf' || ext === 'pdf';
    const isDocx = ext === 'docx';
    const isSpreadsheet = ext === 'xlsx' || ext === 'xls' || ext === 'csv';
    const isPptx = ext === 'pptx';
    const isPlainText = ext === 'txt' || ext === 'md' || ext === 'json' || ext === 'log';

    if (!isPdf && !isDocx && !isSpreadsheet && !isPptx && !isPlainText) {
      setPdfDoc(null);
      setDocxBlocks(null);
      setSheets(null);
      setPptxSlides(null);
      setPlainText(null);
      setError(null);
      setLoading(false);
      return;
    }

    let cancelled = false;
    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;

    setLoading(true);
    setError(null);
    setPdfDoc(null);
    setNumPages(0);
    setCurrentPage(1);
    setDocxBlocks(null);
    setSheets(null);
    setActiveSheetIdx(0);
    setPptxSlides(null);
    setPlainText(null);

    (async () => {
      const buffer = await fetchDocumentArrayBuffer(url);
      if (cancelled) return;

      if (isPdf) {
        loadingTask = pdfjsLib.getDocument({ data: buffer });
        const loadedPdf = await loadingTask.promise;
        if (cancelled) {
          void loadingTask.destroy();
          return;
        }
        setPdfDoc(loadedPdf);
        setNumPages(loadedPdf.numPages);
      } else if (isDocx) {
        const blocks = await parseDocxBlocks(buffer);
        if (!cancelled) setDocxBlocks(blocks);
      } else if (isSpreadsheet) {
        const wb = XLSX.read(buffer, { type: 'array' });
        const parsedSheets = wb.SheetNames.map((sheetName) => {
          const ws = wb.Sheets[sheetName];
          const rows = XLSX.utils.sheet_to_json<string[]>(ws, {
            header: 1,
            defval: '',
            raw: false,
          });
          return {
            name: sheetName,
            rows: rows.slice(0, 250).map((r) => r.map((cell) => String(cell ?? ''))),
          };
        });
        if (!cancelled) setSheets(parsedSheets);
      } else if (isPptx) {
        const slides = await parsePptxSlides(buffer);
        if (!cancelled) setPptxSlides(slides);
      } else if (isPlainText) {
        const text = new TextDecoder('utf-8').decode(buffer);
        if (!cancelled) setPlainText(text);
      }
    })()
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : 'Unable to render this document preview.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      if (loadingTask) {
        void loadingTask.destroy();
      }
    };
  }, [url, kind, ext, reloadKey]);

  if (kind === 'image') {
    return (
      <div
        className="flex-1 flex flex-col items-center justify-center rounded-lg border border-slate-200 bg-slate-50 p-3 overflow-hidden select-none"
        onContextMenu={(e) => e.preventDefault()}
      >
        {imgFailed ? (
          <div className="py-10 text-center text-sm text-slate-600">
            <AlertCircle className="mx-auto mb-2 h-6 w-6 text-amber-600" aria-hidden="true" />
            <p>Unable to load this image preview right now.</p>
          </div>
        ) : (
          <img
            src={imgSrc}
            alt={name}
            draggable={false}
            onError={() => {
              if (imgSrc !== url) {
                setImgSrc(url);
              } else {
                setImgFailed(true);
              }
            }}
            className="max-h-[58vh] w-auto object-contain rounded"
          />
        )}
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex-1 min-h-[420px] flex flex-col items-center justify-center rounded-lg border border-slate-200 bg-slate-50 p-6">
        <Loader2 className="h-6 w-6 animate-spin text-[#1E3A5F]" aria-hidden="true" />
        <p className="mt-3 text-sm font-medium text-slate-700">Loading document preview…</p>
      </div>
    );
  }

  if (error) {
    return (
      <div
        className="flex-1 min-h-[380px] rounded-lg border border-slate-200 bg-slate-50 p-6 flex flex-col items-center justify-center text-center"
        onContextMenu={(e) => e.preventDefault()}
      >
        <AlertCircle className="h-7 w-7 text-amber-600 mb-3" aria-hidden="true" />
        <p className="text-sm font-semibold text-slate-900">{name}</p>
        <p className="mt-1.5 text-xs text-slate-600 max-w-md">{error}</p>
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => setReloadKey((k) => k + 1)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Retry Preview</span>
          </button>
          {isExternal && /^https?:\/\//i.test(url) && (
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A5F] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#162C49]"
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Open Source Link</span>
            </a>
          )}
        </div>
      </div>
    );
  }

  if (pdfDoc && numPages > 0) {
    const pagesToRender =
      numPages <= 30
        ? Array.from({ length: numPages }, (_, idx) => idx + 1)
        : [currentPage];

    return (
      <div className="flex-1 flex flex-col gap-2 min-h-[420px]" onContextMenu={(e) => e.preventDefault()}>
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
          <div className="flex items-center gap-1.5 text-xs text-slate-700">
            {numPages > 30 && (
              <>
                <button
                  type="button"
                  disabled={currentPage <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  aria-label="Previous page"
                  className="rounded border border-slate-300 bg-white p-1 text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <span className="font-mono font-medium px-1.5">
                  Page {currentPage} / {numPages}
                </span>
                <button
                  type="button"
                  disabled={currentPage >= numPages}
                  onClick={() => setCurrentPage((p) => Math.min(numPages, p + 1))}
                  aria-label="Next page"
                  className="rounded border border-slate-300 bg-white p-1 text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </>
            )}
            {numPages <= 30 && (
              <span className="font-mono font-medium">
                {numPages} {numPages === 1 ? 'page' : 'pages'}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={zoom <= 0.75}
              onClick={() => setZoom((z) => Math.max(0.75, Number((z - 0.15).toFixed(2))))}
              aria-label="Zoom out"
              className="rounded border border-slate-300 bg-white p-1 text-slate-700 hover:bg-slate-100 disabled:opacity-40"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <span className="min-w-[44px] text-center font-mono text-xs text-slate-700">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              disabled={zoom >= 1.9}
              onClick={() => setZoom((z) => Math.min(1.9, Number((z + 0.15).toFixed(2))))}
              aria-label="Zoom in"
              className="rounded border border-slate-300 bg-white p-1 text-slate-700 hover:bg-slate-100 disabled:opacity-40"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="flex-1 max-h-[60vh] overflow-y-auto rounded-lg border border-slate-200 bg-slate-100 p-3 space-y-3 select-none">
          {pagesToRender.map((pageNum) => (
            <PdfCanvasPage
              key={`${pageNum}-${zoom}`}
              pdfDoc={pdfDoc}
              pageNumber={pageNum}
              scale={zoom}
            />
          ))}
        </div>

        <p className="inline-flex items-center gap-1.5 text-xs text-slate-500">
          <Lock className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
          <span>Protected in-app reader — downloads are disabled to protect academic resources.</span>
        </p>
      </div>
    );
  }

  if (docxBlocks) {
    return (
      <div className="flex-1 flex flex-col gap-2 min-h-[400px]" onContextMenu={(e) => e.preventDefault()}>
        <div
          className="flex-1 max-h-[60vh] overflow-y-auto rounded-lg border border-slate-200 bg-white p-5 sm:p-6 space-y-3 select-none text-slate-900"
          style={{ fontFamily: 'Arial, sans-serif', fontSize: '12pt', lineHeight: 1.5 }}
        >
          {docxBlocks.length === 0 ? (
            <p className="text-sm text-slate-500">This Word document has no readable text content.</p>
          ) : (
            docxBlocks.map((block, idx) => {
              if (block.kind === 'heading') {
                return (
                  <h3 key={idx} className="text-base font-bold text-[#1E3A5F] pt-2">
                    {block.text}
                  </h3>
                );
              }
              if (block.kind === 'table' && block.rows) {
                return (
                  <div key={idx} className="overflow-x-auto my-2">
                    <table className="w-full border-collapse border border-slate-300 text-xs">
                      <tbody>
                        {block.rows.map((row, rIdx) => (
                          <tr key={rIdx} className={rIdx === 0 ? 'bg-slate-100 font-semibold' : ''}>
                            {row.map((cell, cIdx) => (
                              <td key={cIdx} className="border border-slate-300 px-2.5 py-1.5 align-top">
                                {cell}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                );
              }
              return (
                <p key={idx} className="text-justify">
                  {block.text}
                </p>
              );
            })
          )}
        </div>
        <p className="inline-flex items-center gap-1.5 text-xs text-slate-500">
          <Lock className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
          <span>Protected in-app reader — downloads are disabled to protect academic resources.</span>
        </p>
      </div>
    );
  }

  if (sheets) {
    const activeSheet = sheets[activeSheetIdx] ?? sheets[0];
    return (
      <div className="flex-1 flex flex-col gap-2 min-h-[400px]" onContextMenu={(e) => e.preventDefault()}>
        {sheets.length > 1 && (
          <div className="flex flex-wrap gap-1.5">
            {sheets.map((s, idx) => (
              <button
                key={s.name}
                type="button"
                onClick={() => setActiveSheetIdx(idx)}
                className={`rounded-md border px-2.5 py-1 text-xs font-medium ${
                  idx === activeSheetIdx
                    ? 'border-[#1E3A5F] bg-[#1E3A5F] text-white'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {s.name}
              </button>
            ))}
          </div>
        )}
        <div className="flex-1 max-h-[60vh] overflow-auto rounded-lg border border-slate-200 bg-white select-none">
          {activeSheet && activeSheet.rows.length > 0 ? (
            <table className="w-full border-collapse text-xs">
              <tbody>
                {activeSheet.rows.map((row, rIdx) => (
                  <tr key={rIdx} className={rIdx === 0 ? 'bg-slate-100 font-semibold' : 'odd:bg-white even:bg-slate-50/50'}>
                    {row.map((cell, cIdx) => (
                      <td key={cIdx} className="border border-slate-200 px-2.5 py-1.5 whitespace-nowrap">
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="p-6 text-sm text-slate-500">This spreadsheet has no rows.</p>
          )}
        </div>
        <p className="inline-flex items-center gap-1.5 text-xs text-slate-500">
          <Lock className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
          <span>Protected in-app reader — downloads are disabled to protect academic resources.</span>
        </p>
      </div>
    );
  }

  if (pptxSlides) {
    return (
      <div className="flex-1 flex flex-col gap-2 min-h-[400px]" onContextMenu={(e) => e.preventDefault()}>
        <div className="flex-1 max-h-[60vh] overflow-y-auto rounded-lg border border-slate-200 bg-slate-100 p-4 space-y-3 select-none">
          {pptxSlides.length === 0 ? (
            <p className="text-sm text-slate-500">No readable slides found in this presentation.</p>
          ) : (
            pptxSlides.map((slide) => (
              <div key={slide.slideNumber} className="rounded-lg border border-slate-200 bg-white p-4 shadow-xs space-y-1.5">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-[#1E3A5F]">
                  Slide {slide.slideNumber}
                </p>
                {slide.lines.length === 0 ? (
                  <p className="text-xs italic text-slate-400">Visual slide</p>
                ) : (
                  slide.lines.map((line, i) => (
                    <p key={i} className={i === 0 ? 'text-sm font-semibold text-slate-900' : 'text-xs text-slate-700'}>
                      {line}
                    </p>
                  ))
                )}
              </div>
            ))
          )}
        </div>
        <p className="inline-flex items-center gap-1.5 text-xs text-slate-500">
          <Lock className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
          <span>Protected in-app reader — downloads are disabled to protect academic resources.</span>
        </p>
      </div>
    );
  }

  if (plainText !== null) {
    return (
      <div className="flex-1 flex flex-col gap-2 min-h-[400px]" onContextMenu={(e) => e.preventDefault()}>
        <pre className="flex-1 max-h-[60vh] overflow-auto rounded-lg border border-slate-200 bg-white p-4 text-xs leading-relaxed text-slate-800 whitespace-pre-wrap break-words select-none font-sans">
          {plainText}
        </pre>
        <p className="inline-flex items-center gap-1.5 text-xs text-slate-500">
          <Lock className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
          <span>Protected in-app reader — downloads are disabled to protect academic resources.</span>
        </p>
      </div>
    );
  }

  return (
    <div
      className="flex-1 rounded-lg border border-slate-200 bg-slate-50 p-6 flex flex-col items-center justify-center text-center"
      onContextMenu={(e) => e.preventDefault()}
    >
      <FileText className="h-7 w-7 text-[#1E3A5F]" aria-hidden="true" />
      <p className="mt-3 text-sm font-semibold text-slate-900">{name}</p>
      <div className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-600">
        <Lock className="h-3.5 w-3.5 text-[#1E3A5F]" aria-hidden="true" />
        <span>Protected view only — direct file downloads are disabled in MyScholar.</span>
      </div>
      {isExternal && /^https?:\/\//i.test(url) && (
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A5F] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#162C49]"
        >
          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Open External Link</span>
        </a>
      )}
    </div>
  );
}
