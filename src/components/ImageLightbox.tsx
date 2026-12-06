import React, { useState } from 'react';
import { ChevronLeft, ChevronRight, ZoomIn, ZoomOut, RotateCcw } from 'lucide-react';
import { ModalDialog } from './ModalDialog';

interface ImageLightboxProps {
  images: string[];
  initialIndex: number;
  open: boolean;
  title?: string;
  onClose: () => void;
}

export const ImageLightbox: React.FC<ImageLightboxProps> = ({
  images,
  initialIndex,
  open,
  title = '附圖檢視（交管圖／車隊排列／安檢站配置）',
  onClose,
}) => {
  const [index, setIndex] = useState(initialIndex);
  const [zoom, setZoom] = useState(1);

  React.useEffect(() => {
    setIndex(initialIndex);
    setZoom(1);
  }, [initialIndex, open]);

  if (images.length === 0) return null;
  const safeIndex = Math.min(Math.max(0, index), images.length - 1);
  const currentSrc = images[safeIndex];

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title={title}
      subtitle={`第 ${safeIndex + 1} / ${images.length} 張示意圖・支援縮放檢視`}
      maxWidthClass="w-full max-w-4xl"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(1, Number((z - 0.5).toFixed(1))))}
              disabled={zoom <= 1}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40"
            >
              <ZoomOut className="h-4 w-4" aria-hidden="true" />
              縮小
            </button>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(3, Number((z + 0.5).toFixed(1))))}
              disabled={zoom >= 3}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40"
            >
              <ZoomIn className="h-4 w-4" aria-hidden="true" />
              放大 ({Math.round(zoom * 100)}%)
            </button>
            <button
              type="button"
              onClick={() => setZoom(1)}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              原尺寸
            </button>
          </div>

          {images.length > 1 && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setIndex((i) => (i - 1 + images.length) % images.length);
                  setZoom(1);
                }}
                className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                上一張
              </button>
              <button
                type="button"
                onClick={() => {
                  setIndex((i) => (i + 1) % images.length);
                  setZoom(1);
                }}
                className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100"
              >
                下一張
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      }
    >
      <div
        role="region"
        aria-label="可縮放圖片檢視區"
        tabIndex={0}
        className="flex min-h-[280px] max-h-[65dvh] items-center justify-center overflow-auto rounded-xl bg-slate-900/95 p-3"
      >
        <img
          src={currentSrc}
          alt={`${title} 第 ${safeIndex + 1} 張`}
          style={{
            transform: `scale(${zoom})`,
            transformOrigin: 'center center',
            transition: 'transform 150ms ease-out',
          }}
          className="max-h-[60dvh] w-auto rounded-lg object-contain"
        />
      </div>
    </ModalDialog>
  );
};
