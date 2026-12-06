"use client";

import { useState, type ReactNode } from "react";
import {
  autoUpdate, flip, FloatingPortal, offset, safePolygon, shift,
  useDismiss, useFloating, useFocus, useHover, useInteractions, useRole,
  type Placement,
} from "@floating-ui/react";

export default function HoverDetails({ label, trigger, children, placement = "bottom", focusable = true }: {
  label?: string;
  trigger: ReactNode;
  children: ReactNode;
  placement?: Placement;
  focusable?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { refs: { setReference, setFloating }, floatingStyles, context } = useFloating({
    open,
    onOpenChange: setOpen,
    placement,
    whileElementsMounted: autoUpdate,
    middleware: [offset(8), flip(), shift({ padding: 8 })],
  });
  const hover = useHover(context, {
    delay: { open: 180 },
    handleClose: safePolygon(),
    move: false,
  });
  const focus = useFocus(context);
  const dismiss = useDismiss(context, { outsidePress: false });
  const role = useRole(context, { role: "tooltip" });
  const { getReferenceProps, getFloatingProps } = useInteractions([hover, focus, dismiss, role]);

  return (
    <>
      <span ref={setReference} tabIndex={focusable ? 0 : undefined}
        {...getReferenceProps({ "aria-label": label })}
        className="inline-flex shrink-0 items-center rounded-sm">
        {trigger}
      </span>
      {open ? (
        <FloatingPortal>
          <div ref={setFloating} style={floatingStyles}
            {...getFloatingProps({ onClick: (event) => event.stopPropagation() })}
            className="z-50 max-w-64 rounded-lg border border-zinc-200 bg-white px-3 py-2.5 text-xs text-zinc-700 shadow-lg dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200">
            {children}
          </div>
        </FloatingPortal>
      ) : null}
    </>
  );
}
