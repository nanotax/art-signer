// Browser side: open a picture file and reduce it to what signing and checking need.
import { plate, fingerprint, METHOD } from "./fingerprint.js";

const LONGEST = 1024;
const canvasOf = (width, height) => Object.assign(document.createElement("canvas"), { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) });

export async function openPicture(file) {
  try {
    return await createImageBitmap(file);
  } catch {
    throw new Error("This file could not be opened as a picture. Use a JPEG, PNG or WebP.");
  }
}

// `area` (optional) is the part to use, as shares of the picture: { x, y, w, h }.
export function greyOf(bitmap, area = { x: 0, y: 0, w: 1, h: 1 }) {
  const sw = bitmap.width * area.w, sh = bitmap.height * area.h, scale = Math.min(1, LONGEST / Math.max(sw, sh));
  const canvas = canvasOf(sw * scale, sh * scale), context = canvas.getContext("2d", { willReadFrequently: true });
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, bitmap.width * area.x, bitmap.height * area.y, sw, sh, 0, 0, canvas.width, canvas.height);
  return plate(context.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
}

// Everything a signature records about the picture file.
export async function describe(file, bitmap) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()));
  const scale = 96 / Math.max(bitmap.width, bitmap.height), small = canvasOf(bitmap.width * scale, bitmap.height * scale);
  const context = small.getContext("2d");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, small.width, small.height);
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, 0, 0, small.width, small.height);
  return {
    sha256: [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join(""),
    width: bitmap.width, height: bitmap.height, method: METHOD,
    fingerprint: fingerprint(greyOf(bitmap)),
    preview: small.toDataURL("image/jpeg", 0.7),
  };
}
