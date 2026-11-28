import { chunkText } from './retrieval';
import type { DocumentRecord } from './types';

export const MAX_FILE_BYTES = 15 * 1024 * 1024;
export const MAX_DOCUMENTS = 30;
export const SUPPORTED = ['pdf', 'txt', 'md', 'docx', 'xlsx', 'csv'];
const MAX_TEXT_LENGTH = 2_000_000;

export async function parseDocument(file: File): Promise<DocumentRecord> {
  const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (!SUPPORTED.includes(extension)) throw new Error(`${file.name}: unsupported format.`);
  if (file.size > MAX_FILE_BYTES) throw new Error(`${file.name}: maximum file size is 15 MB.`);
  if (!file.size) throw new Error(`${file.name}: this file is empty.`);
  const bytes = await file.arrayBuffer();
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  const fingerprint = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
  const sections: { text: string; location: string }[] = [];
  if (extension === 'pdf') {
    const pdfjs = await import('pdfjs-dist');
    const { default: workerUrl } = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
    const assetBase = `${import.meta.env.BASE_URL}pdf-assets/`;
    const loadingTask = pdfjs.getDocument({
      data: new Uint8Array(bytes),
      cMapUrl: `${assetBase}cmaps/`,
      cMapPacked: true,
      standardFontDataUrl: `${assetBase}standard_fonts/`,
      wasmUrl: `${assetBase}wasm/`,
    });
    try {
      const pdf = await loadingTask.promise;
      let total = 0;
      for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
        const page = await pdf.getPage(pageNumber);
        const content = await page.getTextContent();
        const text = content.items.map(item => 'str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : '').join('');
        total += text.length;
        if (total > MAX_TEXT_LENGTH) throw new Error(`${file.name}: extracted text exceeds 2 million characters.`);
        sections.push({ text, location: `Page ${pageNumber}` });
        page.cleanup();
      }
    } finally {
      await loadingTask.destroy();
    }
  } else if (extension === 'docx') {
    const mammoth = await import('mammoth');
    const result = await mammoth.extractRawText({ arrayBuffer: bytes });
    sections.push({ text: result.value, location: 'Document text' });
  } else if (extension === 'xlsx') {
    const { default: ExcelJS } = await import('exceljs');
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(bytes);
    let total = 0;
    workbook.eachSheet(sheet => {
      const header = sheet.getRow(1);
      sheet.eachRow((row, rowNumber) => {
        const cells: string[] = [];
        row.eachCell({ includeEmpty: true }, (cell, column) => {
          cells.push(rowNumber === 1 ? cell.text : `${header.getCell(column).text || `Column ${column}`}: ${cell.text}`);
        });
        const text = cells.join(' | ');
        total += text.length;
        if (total > MAX_TEXT_LENGTH) throw new Error(`${file.name}: extracted text exceeds 2 million characters.`);
        sections.push({ text, location: `${sheet.name}, row ${rowNumber}` });
      });
    });
  } else if (extension === 'csv') {
    const { default: Papa } = await import('papaparse');
    const result = Papa.parse<string[]>(new TextDecoder().decode(bytes), { skipEmptyLines: true });
    if (result.errors.length) throw new Error(`${file.name}: invalid CSV (${result.errors[0].message}).`);
    const header = result.data[0] ?? [];
    result.data.forEach((row, index) => {
      sections.push({
        text: index === 0 ? row.join(' | ') : row.map((value, column) => `${header[column] || `Column ${column + 1}`}: ${value}`).join(' | '),
        location: `Row ${index + 1}`,
      });
    });
  } else {
    sections.push({ text: new TextDecoder().decode(bytes), location: 'Document text' });
  }
  if (sections.reduce((sum, section) => sum + section.text.length, 0) > MAX_TEXT_LENGTH) {
    throw new Error(`${file.name}: extracted text exceeds 2 million characters.`);
  }
  const chunks = sections.flatMap(section => chunkText(section.text, section.location));
  if (!chunks.length) throw new Error(`${file.name}: no readable text found. Scanned PDFs need OCR before upload.`);
  return { id: crypto.randomUUID(), name: file.name, size: file.size, type: extension, fingerprint, addedAt: Date.now(), chunks };
}
