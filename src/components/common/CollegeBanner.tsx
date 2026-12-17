export function CollegeBanner({ compact = false }: { compact?: boolean }) {
  if (compact) {
    return (
      <div className="relative overflow-hidden rounded-2xl border border-teal-200/80 bg-gradient-to-r from-teal-900 via-teal-800 to-teal-700 px-3.5 py-2.5 text-white shadow-xs">
        <img
          src="/images/campus-gate.webp"
          alt=""
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-15 mix-blend-luminosity"
        />
        <div className="relative flex items-center gap-3">
          <img
            src="/images/college-logo.jpg"
            alt="St. Theresa's College of Nursing crest"
            className="h-10 w-10 shrink-0 rounded-full border-2 border-white/80 bg-white object-cover shadow-xs"
          />
          <div className="min-w-0">
            <h2 className="truncate text-sm font-bold leading-snug text-white sm:text-base">
              St. Theresa&apos;s College of Nursing
            </h2>
            <p className="truncate text-[11px] font-medium text-teal-100">
              Dr. Rajkumar Road, Bangalore-10
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3 text-center">
      <div className="relative mx-auto overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
        <div className="relative h-20 w-full overflow-hidden bg-teal-900">
          <img
            src="/images/campus-gate.webp"
            alt="St. Theresa's College of Nursing campus"
            className="h-full w-full object-cover opacity-85"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-slate-900/70 via-slate-900/20 to-transparent" />
        </div>
        <div className="-mt-8 relative px-4 pb-3 sm:-mt-10 sm:pb-4">
          <img
            src="/images/college-logo.jpg"
            alt="St. Theresa's College of Nursing crest"
            className="mx-auto h-16 w-16 rounded-full border-4 border-white bg-white object-cover shadow-md sm:h-20 sm:w-20"
          />
          <h1 className="mt-1.5 text-base font-bold tracking-tight text-slate-900 sm:text-xl">
            St. Theresa&apos;s College of Nursing
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">Dr. Rajkumar Road, Bangalore-10</p>
        </div>
      </div>
    </div>
  );
}
