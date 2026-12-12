// Position a profile photo inside the circle: drag to move, pinch or use the slider to zoom.
// What is saved is the small cropped square; the larger original stays on this device so it can be re-adjusted later.
import { useEffect, useRef, useState } from 'react';

export interface Crop { x: number; y: number; z: number }   // x, y: image offset from centre as a share of the frame; z: zoom, 1 = just covers
const FRAME = 280, OUT = 240;

// Shrinks a picked file to something light enough to keep around (longest side 900 px).
export function readPhoto(file: File): Promise<string> {
  return new Promise((done, fail) => {
    const url = URL.createObjectURL(file); const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 900 / Math.max(img.width, img.height)); const c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url); done(c.toDataURL('image/jpeg', 0.86));
    };
    img.onerror = () => { URL.revokeObjectURL(url); fail(new Error('unreadable')); };
    img.src = url;
  });
}

export function PhotoCrop({ src, start, onSave, onCancel }: { src: string; start?: Crop; onSave: (avatar: string, crop: Crop) => void; onCancel: () => void }) {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [c, setC] = useState<Crop>(start ?? { x: 0, y: 0, z: 1 });
  const touches = useRef(new Map<number, { x: number; y: number }>()); const pinch = useRef(0);
  useEffect(() => { const i = new Image(); i.onload = () => setImg(i); i.src = src; }, [src]);
  const base = img ? FRAME / Math.min(img.width, img.height) : 1;
  // Keep the photo covering the circle: it can never be dragged or shrunk to show an empty edge.
  const clamp = (n: Crop): Crop => {
    const z = Math.min(4, Math.max(1, n.z)); if (!img) return { ...n, z };
    const mx = (img.width * base * z - FRAME) / 2 / FRAME, my = (img.height * base * z - FRAME) / 2 / FRAME;
    return { z, x: Math.min(mx, Math.max(-mx, n.x)), y: Math.min(my, Math.max(-my, n.y)) };
  };
  useEffect(() => { if (img) setC(clamp); }, [img]);
  const down = (e: React.PointerEvent) => { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY }); pinch.current = 0; };
  const move = (e: React.PointerEvent) => {
    const t = touches.current; const prev = t.get(e.pointerId); if (!prev) return;
    t.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (t.size === 1) setC(k => clamp({ ...k, x: k.x + (e.clientX - prev.x) / FRAME, y: k.y + (e.clientY - prev.y) / FRAME }));
    else if (t.size === 2) { const [a, b] = [...t.values()]; const d = Math.hypot(a.x - b.x, a.y - b.y); if (pinch.current) setC(k => clamp({ ...k, z: k.z * d / pinch.current })); pinch.current = d; }
  };
  const up = (e: React.PointerEvent) => { touches.current.delete(e.pointerId); pinch.current = 0; };
  const save = () => {
    if (!img) return;
    const k = base * c.z, side = FRAME / k;                                   // the part of the original inside the frame, in its own pixels
    const sx = (img.width * k - FRAME) / 2 / k - c.x * FRAME / k, sy = (img.height * k - FRAME) / 2 / k - c.y * FRAME / k;
    const out = document.createElement('canvas'); out.width = out.height = OUT;
    out.getContext('2d')!.drawImage(img, sx, sy, side, side, 0, 0, OUT, OUT);
    onSave(out.toDataURL('image/jpeg', 0.84), c);
  };
  const w = img ? img.width * base * c.z : FRAME, h = img ? img.height * base * c.z : FRAME;
  return (
    <div className="cropper" role="dialog" aria-modal="true" aria-label="Adjust your photo">
      <div className="col" style={{ gap: 6, textAlign: 'center' }}><h2 className="serif" style={{ fontSize: 24, fontWeight: 600 }}>Adjust your photo</h2><p className="muted" style={{ fontSize: 14 }}>Drag to move. Pinch or slide to zoom.</p></div>
      <div className="cropframe" style={{ width: FRAME, height: FRAME }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        {img && <img src={src} alt="" draggable={false} style={{ width: w, height: h, left: (FRAME - w) / 2 + c.x * FRAME, top: (FRAME - h) / 2 + c.y * FRAME }} />}
        <span className="cropring" aria-hidden="true" />
      </div>
      <input className="cropzoom" type="range" min={1} max={4} step={0.01} value={c.z} aria-label="Zoom" onChange={e => setC(k => clamp({ ...k, z: Number(e.target.value) }))} />
      <div className="col" style={{ gap: 10, width: '100%', maxWidth: 340 }}>
        <button className="btn" disabled={!img} onClick={save}>Use this photo</button>
        <button className="btn ghost" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}
