import { useLayoutEffect, useRef, type ReactNode } from 'react';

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

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    // Native modal dialogs make the rest of the page inert and restore the opener's focus.
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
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
    </dialog>
  );
}
