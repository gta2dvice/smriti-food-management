export default function LoadingState({ label, variant = 'page', className = '' }) {
  if (variant === 'menu') {
    return (
      <div role="status" aria-live="polite" className={className}>
        <span className="sr-only">{label}</span>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-hidden="true">
          {Array.from({ length: 6 }, (_, index) => (
            <div key={index} className="overflow-hidden rounded-2xl border border-stone-200 bg-white p-3">
              <div className="skeleton-block aspect-[4/3] rounded-xl" />
              <div className="space-y-2 px-1 pb-1 pt-4">
                <div className="skeleton-block h-4 w-3/5 rounded" />
                <div className="skeleton-block h-3 w-2/5 rounded" />
                <div className="skeleton-block mt-4 h-10 rounded-lg" />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div role="status" aria-live="polite" className={`flex min-h-40 items-center justify-center p-6 ${className}`}>
      <span className="sr-only">{label}</span>
      <span aria-hidden="true" className="h-7 w-7 animate-spin rounded-full border-2 border-emerald-200 border-t-emerald-800" />
    </div>
  );
}
