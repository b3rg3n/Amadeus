import { createContext, useContext, useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export const DialogLayer = createContext<HTMLDivElement | null>(null);

interface DialogProps {
  id: string;
  className?: string;
  labelledBy: string;
  open: boolean;
  onCancel: () => void;
  children: ReactNode;
}

export function Dialog({ id, className, labelledBy, open, onCancel, children }: DialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const layer = useContext(DialogLayer);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    // Native modal dialogs make the rest of the page inert and restore the opener's focus.
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [layer, open]);

  return layer && createPortal(
    <dialog
      ref={dialogRef}
      className={className ? `modal-dialog ${className}` : 'modal-dialog'}
      id={id}
      aria-labelledby={labelledBy}
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
    >
      {children}
    </dialog>,
    layer,
  );
}
