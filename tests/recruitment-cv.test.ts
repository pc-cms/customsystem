import assert from "node:assert/strict";
import { zipSync } from "npm:fflate@0.8.4";
import { readCv } from "../supabase/functions/recruitment/cv-text.ts";
import { contactNumbers } from "../supabase/functions/recruitment/contact.mjs";

const encode = (text: string) => new TextEncoder().encode(text);

function samplePdf(line: string) {
  const stream = "BT /F1 12 Tf 40 710 Td (" + line + ") Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Length " + stream.length + " >>\nstream\n" + stream + "\nendstream",
  ];
  let content = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = content.length;
    content += (index + 1) + " 0 obj\n" + object + "\nendobj\n";
    return String(offset).padStart(10, "0") + " 00000 n \n";
  });
  return encode(content + "xref\n0 6\n0000000000 65535 f \n" + offsets.join("") +
    "trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n" + content.length + "\n%%EOF");
}

Deno.test("extracts a labelled contact from text in a PDF", async () => {
  const cv = samplePdf("Phone: +255 700 123 456");
  assert.deepEqual([...contactNumbers(await readCv("pdf", cv))], ["+255700123456"]);
});

Deno.test("reads candidate contact from DOCX paragraphs and skips unrelated ZIP files", async () => {
  const cv = zipSync({
    "word/document.xml": encode('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Synthetic Applicant</w:t></w:r></w:p><w:p><w:r><w:t>References</w:t></w:r></w:p><w:p><w:r><w:t>Phone: 0710 123 456</w:t></w:r></w:p></w:body></w:document>'),
    "word/comments.xml": encode("Phone: 0799 123 456"),
    "word/header1.xml": encode("<w:hdr><w:p><w:r><w:t>Phone: 0700 123 456</w:t></w:r></w:p></w:hdr>"),
  });
  assert.deepEqual([...contactNumbers(await readCv("docx", cv))], ["0700123456"]);
});
