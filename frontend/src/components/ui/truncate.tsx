/** A long value kept on one line. The full text shows as a tooltip on hover, and in place on keyboard focus or tap. */
export function Truncate({ children }: { children: string }) {
  if (!children) return <span className="muted">—</span>;
  return <span className="truncate-value" tabIndex={0} title={children}>{children}</span>;
}
