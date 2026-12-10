/** Ambient app background: drifting aurora, fading grid, and film grain. Purely decorative. */
export function Backdrop() {
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      <div className="absolute inset-0">
        <div
          className="aurora-blob -left-[10%] -top-[20%] h-[55vh] w-[55vw]"
          style={{ background: 'var(--aurora-1)' }}
        />
        <div
          className="aurora-blob -right-[10%] top-[5%] h-[45vh] w-[45vw]"
          style={{ background: 'var(--aurora-2)' }}
        />
        <div
          className="aurora-blob bottom-[-25%] left-[25%] h-[50vh] w-[50vw]"
          style={{ background: 'var(--aurora-3)' }}
        />
      </div>
      <div className="backdrop-grid absolute inset-0" />
      <div className="noise absolute inset-0" />
    </div>
  );
}
