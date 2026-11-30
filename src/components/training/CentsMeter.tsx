/** Horizontal pitch meter: centre = on the target. Needle position is clamped to +/-100 cents. */
export default function CentsMeter({ cents, toleranceCents, isDark }: { cents: number | null; toleranceCents: number; isDark: boolean }) {
  const clamped = cents === null ? null : Math.max(-100, Math.min(100, cents));
  const on = cents !== null && Math.abs(cents) <= toleranceCents;
  const label = cents === null ? 'No clear pitch detected'
    : on ? `On pitch (${Math.round(cents)} cents)`
    : `${Math.abs(Math.round(cents))} cents ${cents > 0 ? 'sharp' : 'flat'}${Math.abs(cents) > 100 ? ' (far from the target)' : ''}`;
  return (
    <div>
      <div role="img" aria-label={label} className={`relative h-6 rounded-full overflow-hidden ${isDark ? 'bg-gray-800' : 'bg-gray-200'}`}>
        <div className="absolute inset-y-0 bg-green-500/25" style={{ left: `${50 - toleranceCents / 2}%`, width: `${toleranceCents}%` }} />
        <div className={`absolute inset-y-0 left-1/2 w-px ${isDark ? 'bg-gray-500' : 'bg-gray-400'}`} />
        {clamped !== null && (
          <div className={`absolute top-0.5 bottom-0.5 w-1.5 rounded-full transition-[left] duration-75 ${on ? 'bg-green-500' : 'bg-amber-500'}`} style={{ left: `calc(${50 + clamped / 2}% - 3px)` }} />
        )}
      </div>
      <div className="flex justify-between text-[10px] mt-1 opacity-60"><span>flat</span><span>on pitch</span><span>sharp</span></div>
      <div className={`text-center text-sm mt-1 font-medium ${on ? 'text-green-500' : isDark ? 'text-gray-300' : 'text-gray-600'}`}>{label}</div>
    </div>
  );
}
