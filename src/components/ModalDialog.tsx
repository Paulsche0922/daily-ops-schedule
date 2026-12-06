import React, { useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';

interface ModalDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidthClass?: string;
  allowLightDismiss?: boolean;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

/**
 * 原生 HTML <dialog> 封裝元件
 * 遵循 Modern Web Guidance：使用 showModal()、原生頂層焦點管理、closedby 屬性與 iOS Safari 點擊背景關閉備援
 */
export const ModalDialog: React.FC<ModalDialogProps> = ({
  open,
  onClose,
  title,
  subtitle,
  maxWidthClass = 'w-full max-w-3xl',
  allowLightDismiss = true,
  children,
  footer,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const pressedOutsideRef = useRef(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      if (!dialog.open) {
        try {
          dialog.showModal();
        } catch {
          dialog.setAttribute('open', '');
        }
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = '';
      onClose();
    };

    dialog.addEventListener('close', handleClose);
    return () => {
      dialog.removeEventListener('close', handleClose);
    };
  }, [onClose]);

  const isOutsideDialogBox = (e: React.PointerEvent<HTMLDialogElement>, dialog: HTMLDialogElement) => {
    const rect = dialog.getBoundingClientRect();
    return (
      e.clientX < rect.left ||
      e.clientX > rect.right ||
      e.clientY < rect.top ||
      e.clientY > rect.bottom
    );
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDialogElement>) => {
    if (!allowLightDismiss || !dialogRef.current) return;
    if ('closedBy' in HTMLDialogElement.prototype) return;
    pressedOutsideRef.current = e.target === dialogRef.current && isOutsideDialogBox(e, dialogRef.current);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDialogElement>) => {
    if (!allowLightDismiss || !dialogRef.current) return;
    if ('closedBy' in HTMLDialogElement.prototype) return;
    if (pressedOutsideRef.current && e.target === dialogRef.current && isOutsideDialogBox(e, dialogRef.current)) {
      dialogRef.current.close();
    }
    pressedOutsideRef.current = false;
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: allowLightDismiss ? 'any' : 'closerequest' } as React.DialogHTMLAttributes<HTMLDialogElement>)}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      className={`${maxWidthClass} m-auto rounded-2xl border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl`}
    >
      {open && (
        <div className="flex max-h-[calc(100dvh-1.5rem)] flex-col">
          <div className="flex items-start justify-between gap-3 border-b border-slate-200 bg-slate-900 px-4 py-3.5 text-white sm:px-6">
            <div className="min-w-0">
              <h1 id={titleId} className="text-base font-bold leading-snug sm:text-lg">
                {title}
              </h1>
              {subtitle && (
                <p className="mt-0.5 text-xs text-slate-300">{subtitle}</p>
              )}
            </div>
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              aria-label="關閉視窗"
              className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl bg-slate-800 text-slate-200 transition hover:bg-slate-700 hover:text-white"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6">
            {children}
          </div>

          {footer && (
            <div className="border-t border-slate-200 bg-slate-50 px-4 py-3 sm:px-6">
              {footer}
            </div>
          )}
        </div>
      )}
    </dialog>
  );
};
