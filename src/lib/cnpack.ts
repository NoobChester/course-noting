import JSZip from "jszip";

export const CNPACK_ENTRY_NAME = "pack.json";

/** Returns true if the byte slice begins with a standard ZIP signature. */
export function isZipBuffer(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) || (bytes[2] === 0x05 && bytes[3] === 0x06))
  );
}

/**
 * Serialize a .cnpack payload as minified JSON inside a DEFLATE-compressed ZIP archive.
 */
export async function encodeCnpackZip(payload: unknown): Promise<ArrayBuffer> {
  const zip = new JSZip();
  zip.file(CNPACK_ENTRY_NAME, JSON.stringify(payload));
  return zip.generateAsync({
    type: "arraybuffer",
    compression: "DEFLATE",
    compressionOptions: { level: 9 }
  });
}

/**
 * Decode a .cnpack (or plain JSON/text) byte buffer into UTF-8 text.
 * Supports both DEFLATE-compressed .cnpack ZIP archives and legacy plain-JSON .cnpack files.
 */
export async function decodeCnpackFileBytes(input: ArrayBuffer | Uint8Array): Promise<string> {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (!isZipBuffer(bytes)) {
    return new TextDecoder("utf-8").decode(bytes);
  }
  const zip = await JSZip.loadAsync(bytes);
  const entry =
    zip.file(CNPACK_ENTRY_NAME) ||
    Object.values(zip.files).find((f) => !f.dir && /\.(json|cnpack)$/i.test(f.name)) ||
    Object.values(zip.files).find((f) => !f.dir);
  if (!entry) {
    throw new Error("Empty .cnpack archive.");
  }
  return entry.async("string");
}
