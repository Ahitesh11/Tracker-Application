import { useEffect, useRef, type FormEvent, type KeyboardEvent, type MouseEvent, type SyntheticEvent } from 'react';
import { useI18n } from '@/lib/i18n';

/* The browser's Back button must close the open window, not leave the page under it. While any window is open there is
   one extra history entry (same address) for Back to consume. It is shared, so one window can hand over to the next. */
const backHandlers: (() => void)[] = [];
let timer: number | undefined, leaving = false;
const guarded = () => Boolean((window.history.state as { dialogGuard?: boolean } | null)?.dialogGuard);
function syncHistory() {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    if (leaving) return; // the popstate of our own back() calls this again
    if (backHandlers.length && !guarded()) window.history.pushState({ ...window.history.state, dialogGuard: true }, '');
    else if (!backHandlers.length && guarded()) { leaving = true; window.history.back(); }
  }, 0);
}
if (typeof window !== 'undefined') window.addEventListener('popstate', () => {
  if (leaving) leaving = false;
  else if (!guarded()) backHandlers[backHandlers.length - 1]?.();
  syncHistory();
});

/** Keeps a form window from being closed, and its entries lost, by accident. Spread `guard` on the <dialog> and use
 *  `requestClose` for its close button. A successful save calls `close` directly. */
export function useDialogGuard(close: () => void) {
  const { t } = useI18n(), changed = useRef(new Set<Element>()), pressedOutside = useRef(false);
  // only fields still on screen count: after a save the form is gone and nothing is left to lose
  const dirty = () => [...changed.current].some(field => field.isConnected);
  const requestClose = () => { if (!dirty() || window.confirm(t('Close this window? What you have filled in will be lost.'))) close(); };
  const latest = useRef({ requestClose, dirty }); latest.current = { requestClose, dirty };
  useEffect(() => {
    const back = () => latest.current.requestClose();
    const unload = (e: BeforeUnloadEvent) => { if (latest.current.dirty()) { e.preventDefault(); e.returnValue = ''; } };
    backHandlers.push(back); syncHistory(); window.addEventListener('beforeunload', unload);
    return () => { backHandlers.splice(backHandlers.indexOf(back), 1); syncHistory(); window.removeEventListener('beforeunload', unload); };
  }, []);
  const remember = (e: FormEvent<HTMLDialogElement>) => { changed.current.add(e.target as Element); };
  const guard = {
    onInput: remember,
    onChange: remember,
    // a file chooser closed without a new file also sends "cancel", and it bubbles up to the window: ignore that one
    onCancel: (e: SyntheticEvent<HTMLDialogElement>) => { if (e.target !== e.currentTarget) return; e.preventDefault(); requestClose(); },
    // handled here too, because browsers may close a dialog on a second Escape even when "cancel" was refused
    onKeyDown: (e: KeyboardEvent<HTMLDialogElement>) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); requestClose(); } },
    onClose: (e: SyntheticEvent<HTMLDialogElement>) => { if (e.target === e.currentTarget && e.currentTarget.isConnected && !e.currentTarget.open) e.currentTarget.showModal(); },
    // a click outside closes only an untouched window, and not when a text selection merely ended outside
    onMouseDown: (e: MouseEvent<HTMLDialogElement>) => { pressedOutside.current = e.target === e.currentTarget; },
    onClick: (e: MouseEvent<HTMLDialogElement>) => { if (e.target === e.currentTarget && pressedOutside.current && !dirty()) close(); },
  };
  return { guard, requestClose };
}
