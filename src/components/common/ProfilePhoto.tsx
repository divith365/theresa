import { useEffect, useState, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';

export function ProfilePhoto({ src, alt, className }: { src: string; alt: string; className: string }) {
  const [preview, setPreview] = useState<{ left: number; top: number; size: number } | null>(null);

  useEffect(() => {
    if (!preview) return;
    const dismiss = () => setPreview(null);
    window.addEventListener('scroll', dismiss, true);
    window.addEventListener('resize', dismiss);
    return () => {
      window.removeEventListener('scroll', dismiss, true);
      window.removeEventListener('resize', dismiss);
    };
  }, [preview]);

  function showPreview(event: PointerEvent<HTMLImageElement>) {
    if (event.pointerType !== 'mouse') return;
    const photo = event.currentTarget.getBoundingClientRect();
    const margin = 8;
    const size = Math.min(192, window.innerWidth - 2 * margin, window.innerHeight - 2 * margin);
    if (size <= photo.width) return;
    const right = photo.right + margin;
    const left = right + size <= window.innerWidth - margin ? right : photo.left - size - margin;
    const top = photo.top + (photo.height - size) / 2;
    setPreview({
      left: Math.max(margin, left),
      top: Math.max(margin, Math.min(top, window.innerHeight - size - margin)),
      size,
    });
  }

  return (
    <>
      <img src={src} alt={alt} className={className} onPointerEnter={showPreview}
        onPointerLeave={() => setPreview(null)} />
      {preview && createPortal(
        <img src={src} alt="" aria-hidden="true"
          className="pointer-events-none fixed z-[100] rounded-xl border border-slate-200 bg-white object-contain shadow-xl"
          style={{ left: preview.left, top: preview.top, width: preview.size, height: preview.size }} />,
        document.body,
      )}
    </>
  );
}
