const decoder = new TextDecoder();

export async function readCv(kind: string, data: Uint8Array): Promise<string> {
  if (kind === "docx") {
    const { unzipSync } = await import("npm:fflate@0.8.4");
    const entries = unzipSync(data, {
      filter: ({ name, size, originalSize }) =>
        /^(?:word\/document|word\/header[1-3])\.xml$/.test(name) &&
        size <= 262144 && originalSize <= 262144,
    });
    return Object.entries(entries)
      .sort(([a], [b]) => Number(a === "word/document.xml") - Number(b === "word/document.xml"))
      .map(([, xml]) => decoder.decode(xml)
        .replace(/<\/w:p\s*>|<w:br\b[^>]*>/g, "\n")
        .replace(/<w:tab\b[^>]*>/g, " ")
        .replace(/<[^>]*>/g, "")
        .replace(/&amp;/g, "&").replace(/&#43;/g, "+"))
      .join("\n");
  }
  if (kind !== "pdf") return "";
  const { getDocumentProxy } = await import("npm:unpdf@3.1.0");
  const pdf = await getDocumentProxy(Uint8Array.from(data), {
    useSystemFonts: false,
    disableFontFace: true,
    useWasm: false,
    useWorkerFetch: false,
    stopAtErrors: true,
  });
  try {
    let text = "";
    for (let index = 1; index <= Math.min(pdf.numPages, 3) && text.length < 20000; index++) {
      const page = await pdf.getPage(index);
      const { items } = await page.getTextContent();
      text += items.map(item => "str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "").join("").trimEnd() + "\n";
      page.cleanup();
    }
    return text.slice(0, 20000);
  } finally {
    await pdf.loadingTask.destroy();
  }
}
