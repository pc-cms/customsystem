// Shared by the public Worker and the CMS Edge Function. Never log envelope contents.
const maxBody = 16_384;
const maxHeaders = 1024;
const directMedia = /^(application\/json|application\/xml|text\/xml)(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i;
const multipartMedia = /^multipart\/form-data\s*;\s*boundary\s*=\s*(?:"([A-Za-z0-9'()+_,./:=?-]{1,70})"|([A-Za-z0-9'()+_,.-]{1,70}))$/i;
const metadataPart = /^form-data\s*;\s*name\s*=\s*"event_log"$/i;
const privateField = /(?:biometric|fingerprint|face|palm|photo|picture|portrait|image|template|url|attachment|binary|base64|href)/i;
const privateValue = /(?:\b(?:https?|ftp|file|data|blob|smb|rtsp):|(?:^|\s)\/\/\S|(?:^|\/)[^\s/]+\.(?:jpe?g|png|webp|bmp|tiff?)(?:\b|$))/i;
const allowedXmlNamespace = /\sxmlns(?::[a-z][a-z0-9_-]*)?=(["'])http:\/\/www\.hikvision\.com\/ver20\/XMLSchema\1/gi;

export class EnvelopeError extends Error {
  /** @param {number} status */
  constructor(status = 400) {
    super("Invalid notification envelope");
    this.status = status;
  }
}

/** @param {Request} request */
async function readBody(request) {
  if (!request.body) throw new EnvelopeError();
  const length = request.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > maxBody)) {
    throw new EnvelopeError(413);
  }
  const reader = request.body.getReader();
  const buffer = new Uint8Array(maxBody);
  let size = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      if (next.value.length > maxBody - size) {
        await reader.cancel();
        throw new EnvelopeError(413);
      }
      buffer.set(next.value, size);
      size += next.value.length;
    }
  } finally {
    reader.releaseLock();
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, size));
  } catch {
    throw new EnvelopeError();
  }
}

/** @param {string} text @param {string} boundary */
function unpackMultipart(text, boundary) {
  const marker = "--" + boundary;
  const start = marker + "\r\n";
  const end = "\r\n" + marker + "--";
  const body = text.endsWith("\r\n") ? text.slice(0, -2) : text;
  if (!body.startsWith(start) || !body.endsWith(end)) throw new EnvelopeError();
  const separator = body.indexOf("\r\n\r\n", start.length);
  if (separator < 0 || separator - start.length > maxHeaders) throw new EnvelopeError();
  const headers = new Map();
  for (const line of body.slice(start.length, separator).split("\r\n")) {
    const match = /^(Content-Type|Content-Disposition):[ \t]*([ -~]*)$/i.exec(line);
    if (!match || headers.has(match[1].toLowerCase())) throw new EnvelopeError();
    headers.set(match[1].toLowerCase(), match[2].trim());
  }
  if (!metadataPart.test(headers.get("content-disposition") ?? "")) throw new EnvelopeError();
  const type = directMedia.exec(headers.get("content-type") ?? "");
  if (!type) throw new EnvelopeError(415);
  const metadata = body.slice(separator + 4, -end.length);
  if (!metadata || metadata.includes("\r\n" + marker)) throw new EnvelopeError();
  return { media: type[1].toLowerCase(), text: metadata };
}

/** @param {{media:string,text:string}} envelope */
function checkMetadata(envelope) {
  if (envelope.media === "application/json") {
    let json;
    try {
      json = JSON.parse(envelope.text);
    } catch {
      throw new EnvelopeError();
    }
    if (!json || typeof json !== "object" || Array.isArray(json)) throw new EnvelopeError();
    const pending = [json];
    while (pending.length) {
      for (const [key, value] of Object.entries(pending.pop())) {
        if (privateField.test(key)) throw new EnvelopeError();
        if (typeof value === "string" && (value.length > 256 || privateValue.test(value))) {
          throw new EnvelopeError();
        }
        if (value && typeof value === "object") pending.push(value);
      }
    }
    return;
  }
  const xml = envelope.text.replace(allowedXmlNamespace, "");
  if (/<!|&#|>[^<]{257}/i.test(xml) || privateValue.test(xml)) throw new EnvelopeError();
  const tagOrAttribute = /<\/?([\w.-]+:)?([A-Za-z_][\w.-]*)|\s([\w.-]+:)?([A-Za-z_][\w.-]*)\s*=/g;
  for (const field of xml.matchAll(tagOrAttribute)) {
    if (privateField.test(field[2] ?? field[4])) throw new EnvelopeError();
  }
}

/** @param {Request} request @param {boolean} inspectDirect */
export async function readHikvisionEnvelope(request, inspectDirect = false) {
  const header = request.headers.get("content-type")?.trim() ?? "";
  const direct = directMedia.exec(header);
  if (direct) {
    const envelope = { media: direct[1].toLowerCase(), text: await readBody(request) };
    if (inspectDirect) checkMetadata(envelope);
    return envelope;
  }
  if (!/^multipart\/form-data(?:[ ;]|$)/i.test(header)) throw new EnvelopeError(415);
  const match = multipartMedia.exec(header);
  if (!match) throw new EnvelopeError();
  const envelope = unpackMultipart(await readBody(request), match[1] ?? match[2]);
  checkMetadata(envelope);
  return envelope;
}
