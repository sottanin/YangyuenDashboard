export default function Loading(): React.JSX.Element {
  return <div role="status" className="space-y-4"><p className="text-muted">Loading system logs…</p>{[0, 1, 2].map((row) => <div key={row} className="glass h-24 animate-pulse rounded-2xl" />)}</div>
}
