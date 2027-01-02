const TAMIL_RE = /[\u0B80-\u0BFF]/;
const DEVANAGARI_RE = /[\u0900-\u097F]/;

export function detectIndicScript(text: string): "tamil" | "devanagari" | null {
  if (TAMIL_RE.test(text)) return "tamil";
  if (DEVANAGARI_RE.test(text)) return "devanagari";
  return null;
}

const fontBase64Cache: Record<string, string> = {};

async function loadBundledFontBase64(url: string): Promise<string | null> {
  if (fontBase64Cache[url]) return fontBase64Cache[url]!;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let binary = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    const b64 = btoa(binary);
    fontBase64Cache[url] = b64;
    return b64;
  } catch {
    return null;
  }
}

/**
 * Generates an A4 PDF from a chord sheet string, automatically loading bundled
 * offline Noto Sans Tamil / Devanagari TTF fonts when Indic text is detected.
 */
export async function downloadSheetPdf(text: string, filename: string) {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const margin = 40;
  const lineHeight = 14;
  const pageHeight = doc.internal.pageSize.getHeight();
  let y = margin;

  let hasTamilFont = false;
  let hasDevFont = false;

  if (TAMIL_RE.test(text)) {
    const b64 = await loadBundledFontBase64("/fonts/NotoSansTamil-Regular.ttf");
    if (b64) {
      doc.addFileToVFS("NotoSansTamil-Regular.ttf", b64);
      doc.addFont("NotoSansTamil-Regular.ttf", "NotoSansTamil", "normal");
      hasTamilFont = true;
    }
  }
  if (DEVANAGARI_RE.test(text)) {
    const b64 = await loadBundledFontBase64("/fonts/NotoSansDevanagari-Regular.ttf");
    if (b64) {
      doc.addFileToVFS("NotoSansDevanagari-Regular.ttf", b64);
      doc.addFont("NotoSansDevanagari-Regular.ttf", "NotoSansDevanagari", "normal");
      hasDevFont = true;
    }
  }

  const lines = text.split("\n");
  doc.setFont("courier", "normal");
  doc.setFontSize(10);

  for (const line of lines) {
    const script = detectIndicScript(line);
    if (script === "tamil" && hasTamilFont) {
      doc.setFont("NotoSansTamil", "normal");
      doc.setFontSize(10.5);
    } else if (script === "devanagari" && hasDevFont) {
      doc.setFont("NotoSansDevanagari", "normal");
      doc.setFontSize(10.5);
    } else {
      doc.setFont("courier", "normal");
      doc.setFontSize(10);
    }

    const wrapped = doc.splitTextToSize(line || " ", 515) as string[];
    for (const w of wrapped) {
      if (y > pageHeight - margin) {
        doc.addPage();
        y = margin;
      }
      doc.text(w, margin, y);
      y += lineHeight;
    }
  }
  doc.save(filename.endsWith(".pdf") ? filename : `${filename}.pdf`);
}

/**
 * Captures a DOM element as a high-DPI PNG image and triggers a browser download.
 */
export async function downloadSheetImage(node: HTMLElement, filename: string) {
  const { toPng } = await import("html-to-image");
  const dataUrl = await toPng(node, {
    pixelRatio: 2,
    backgroundColor: getComputedStyle(document.body).backgroundColor || "#0d0f14",
    cacheBust: true,
  });
  const a = document.createElement("a");
  a.href = dataUrl;
  a.download = filename.endsWith(".png") ? filename : `${filename}.png`;
  a.click();
}

/**
 * Creates a plain-text Blob from `text` and triggers a browser download.
 */
export function downloadText(text: string, filename: string) {
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename.endsWith(".txt") ? filename : `${filename}.txt`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
