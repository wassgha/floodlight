import type { PDFWorker } from "pdfjs-dist";

let worker: PDFWorker | undefined;
let queue: Promise<unknown> = Promise.resolve();
const thumbnails = new Map<string, Promise<string>>();

async function renderThumbnail(url: string, pageNumber: number, edge: number): Promise<string> {
  const pdf = await import("pdfjs-dist");
  worker ??= pdf.PDFWorker.create({
    port: new Worker(new URL("../../workers/pdf-preview.worker.ts", import.meta.url), { type: "module" }),
  });
  const task = pdf.getDocument({ url, worker });
  try {
    const doc = await task.promise;
    const page = await doc.getPage(Math.max(1, Math.min(doc.numPages, pageNumber)));
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: edge / Math.max(base.width, base.height) });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await page.render({ canvas, viewport }).promise;
    return canvas.toDataURL("image/png");
  } finally {
    await task.destroy();
  }
}

export function pdfThumbnail(url: string, page: number, edge: number): Promise<string> {
  const key = JSON.stringify([url, page, edge]);
  const cached = thumbnails.get(key);
  if (cached) return cached;
  const pending = queue.catch(() => {}).then(() => renderThumbnail(url, page, edge));
  queue = pending;
  thumbnails.set(key, pending);
  if (thumbnails.size > 100) thumbnails.delete(thumbnails.keys().next().value!);
  void pending.catch(() => {
    if (thumbnails.get(key) === pending) thumbnails.delete(key);
  });
  return pending;
}
