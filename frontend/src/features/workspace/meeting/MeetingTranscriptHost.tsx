import { useLayoutEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** Keep the recorder mounted when the desktop and mobile canvas exchange places. */
export function MeetingTranscriptHost({ slot, children }: { slot: HTMLElement | null; children: ReactNode }) {
  const [host] = useState(() => {
    const node = document.createElement('div');
    node.className = 'h-full min-h-0';
    return node;
  });
  useLayoutEffect(() => {
    slot?.appendChild(host);
    return () => host.remove();
  }, [host, slot]);
  return createPortal(children, host);
}
