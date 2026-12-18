/// Pictures in the page: the frozen screen, a photo, and the circled area
/// cut out of either. Only the circled area is sent to be explained, as a
/// JPEG no wider than 1,600 pixels (the size Smart Jelly sent).

export interface Frame {
  /// For showing it.
  url: string;
  /// For cutting areas out of it.
  img: HTMLImageElement;
  width: number;
  height: number;
  /// The whole picture as JPEG base64, kept with the explanation.
  jpegBase64: string;
  /// What the browser calls what was shared (a window's title), if known.
  label?: string;
}

export interface Cut {
  jpegBase64: string;
  width: number;
  height: number;
}

function toJpegData(c: HTMLCanvasElement, quality = 0.75): string {
  const data = c.toDataURL("image/jpeg", quality);
  return data.slice(data.indexOf(",") + 1);
}

/// A picture file (a photo, a pasted picture) as a frame.
export async function frameOfBlob(file: Blob, maxW = 2400): Promise<Frame> {
  const src = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = src;
    await img.decode();
    return frameOf(img, img.naturalWidth, img.naturalHeight, maxW);
  } finally {
    URL.revokeObjectURL(src);
  }
}

/// Draws a source into a frame no wider than `maxW`.
async function frameOf(source: CanvasImageSource, w: number, h: number, maxW: number, label?: string): Promise<Frame> {
  const scale = Math.min(1, maxW / w);
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w * scale));
  c.height = Math.max(1, Math.round(h * scale));
  c.getContext("2d")!.drawImage(source, 0, 0, c.width, c.height);
  const jpegBase64 = toJpegData(c, 0.85);
  const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), "image/jpeg", 0.85));
  const url = URL.createObjectURL(blob);
  const img = new Image();
  img.src = url;
  await img.decode();
  return { url, img, width: c.width, height: c.height, jpegBase64, label };
}

/// A kept picture (base64 JPEG) as a frame again.
export async function frameOfJpeg(jpegBase64: string, mime = "image/jpeg"): Promise<Frame> {
  const bytes = Uint8Array.from(atob(jpegBase64), (ch) => ch.charCodeAt(0));
  return frameOfBlob(new Blob([bytes], { type: mime }));
}

/// Whether this browser can share the screen (desktop browsers can; phones
/// cannot).
export function canShareScreen(): boolean {
  return typeof navigator !== "undefined" && !!navigator.mediaDevices?.getDisplayMedia;
}

/// One still of the screen, window or tab the person picks. Sharing stops
/// the moment the still is taken: nothing more is seen.
export async function captureScreen(): Promise<Frame> {
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 5 }, audio: false });
  const track = stream.getVideoTracks()[0];
  try {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    await video.play();
    // The first frames can be black while the share starts.
    await new Promise((r) => setTimeout(r, 350));
    const w = video.videoWidth;
    const h = video.videoHeight;
    if (!w || !h) throw new Error("no picture came");
    return await frameOf(video, w, h, 3200, track?.label);
  } finally {
    stream.getTracks().forEach((t) => t.stop());
  }
}

/// Where a frame sits when it fills the window without being cut (its
/// shape kept, centred): left, top, width and height in window points.
export function fitRect(fw: number, fh: number, vw: number, vh: number): { x: number; y: number; w: number; h: number } {
  const s = Math.min(vw / fw, vh / fh);
  const w = fw * s;
  const h = fh * s;
  return { x: (vw - w) / 2, y: (vh - h) / 2, w, h };
}

/// The circled area (window points) in the frame's pixels, kept inside it;
/// null when it falls off the picture.
export function areaInFrame(area: { x: number; y: number; w: number; h: number }, frame: { width: number; height: number }, vw: number, vh: number): [number, number, number, number] | null {
  const f = fitRect(frame.width, frame.height, vw, vh);
  const s = frame.width / f.w;
  const x0 = Math.max(0, (area.x - f.x) * s);
  const y0 = Math.max(0, (area.y - f.y) * s);
  const x1 = Math.min(frame.width, (area.x + area.w - f.x) * s);
  const y1 = Math.min(frame.height, (area.y + area.h - f.y) * s);
  if (x1 - x0 < 16 || y1 - y0 < 16) return null;
  return [x0, y0, x1 - x0, y1 - y0];
}

/// The frame's pixels back in window points.
export function areaOnScreen(px: [number, number, number, number], frame: { width: number; height: number }, vw: number, vh: number): { x: number; y: number; w: number; h: number } {
  const f = fitRect(frame.width, frame.height, vw, vh);
  const s = f.w / frame.width;
  return { x: f.x + px[0] * s, y: f.y + px[1] * s, w: px[2] * s, h: px[3] * s };
}

/// Cuts an area (frame pixels) out as a JPEG no wider than 1,600 pixels.
export function cut(frame: Frame, px: [number, number, number, number]): Cut {
  const [x, y, w, h] = px;
  const scale = Math.min(1, 1600 / w);
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w * scale));
  c.height = Math.max(1, Math.round(h * scale));
  c.getContext("2d")!.drawImage(frame.img, x, y, w, h, 0, 0, c.width, c.height);
  return { jpegBase64: toJpegData(c), width: c.width, height: c.height };
}
