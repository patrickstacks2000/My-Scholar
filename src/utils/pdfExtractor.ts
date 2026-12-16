import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface PdfExtractionResult {
  text: string;
  pageCount: number;
  isLikelyScanned: boolean;
}

export async function extractPdfText(
  file: File,
  onProgress?: (currentPage: number, totalPages: number) => void
): Promise<PdfExtractionResult> {
  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
  const pdf = await loadingTask.promise;

  const pageTexts: string[] = [];
  const totalPages = pdf.numPages;

  for (let pageNumber = 1; pageNumber <= totalPages; pageNumber += 1) {
    onProgress?.(pageNumber, totalPages);
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    const strings = content.items
      .map((item) => ('str' in item ? item.str : ''))
      .filter((s) => s.length > 0);
    const joined = strings.join(' ').replace(/\s+/g, ' ').trim();
    if (joined) {
      pageTexts.push(`[Page ${pageNumber}]\n${joined}`);
    }
  }

  const combined = pageTexts.join('\n\n').trim();
  return {
    text: combined,
    pageCount: totalPages,
    isLikelyScanned: combined.length < 25,
  };
}
