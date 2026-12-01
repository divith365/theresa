export function CollegeBanner({ compact = false }: { compact?: boolean }) {
  if (compact) {
    return (
      <div className="relative overflow-hidden rounded-2xl border border-teal-200/80 bg-gradient-to-r from-teal-900 via-teal-800 to-teal-700 px-4 py-3 text-white shadow-xs">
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
            className="h-12 w-12 shrink-0 rounded-full border-2 border-white/80 bg-white object-cover shadow-xs"
          />
          <div className="min-w-0">
            <h2 className="text-sm font-bold leading-snug text-white sm:text-base">
              St. Theresa&apos;s College of Nursing
            </h2>
            <p className="mt-0.5 text-[11px] leading-snug text-teal-100">
              Affiliated to Rajiv Gandhi University of Health Sciences, Karnataka &amp; Indian Nursing Council · Recognized by Karnataka Nursing Council
            </p>
            <p className="mt-0.5 text-[11px] font-medium text-teal-50/95">
              (Unit of Salesian Trust) · Dr.Rajkumar Road, Rajajinagar, Bangalore-10
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3 text-center">
      <div className="relative mx-auto overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
        <div className="relative h-28 w-full overflow-hidden bg-teal-900">
          <img
            src="/images/campus-gate.webp"
            alt="St. Theresa's College of Nursing campus"
            className="h-full w-full object-cover opacity-85"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-slate-900/70 via-slate-900/20 to-transparent" />
        </div>
        <div className="-mt-10 relative px-4 pb-4">
          <img
            src="/images/college-logo.jpg"
            alt="St. Theresa's College of Nursing crest"
            className="mx-auto h-20 w-20 rounded-full border-4 border-white bg-white object-cover shadow-md"
          />
          <h1 className="mt-2 text-lg font-bold tracking-tight text-slate-900 sm:text-xl">
            St. Theresa&apos;s College of Nursing
          </h1>
          <div className="mt-1 space-y-0.5 text-[11px] leading-relaxed text-slate-600">
            <p className="font-medium text-slate-700">
              Affiliated to Rajiv Gandhi University of Health Sciences, Karnataka and Indian Nursing Council
            </p>
            <p>Recognized by Karnataka Nursing Council</p>
            <p className="font-semibold text-teal-800">(Unit of Salesian Trust)</p>
            <p className="text-slate-500">Dr.Rajkumar Road, Rajajinagar, Bangalore-10</p>
          </div>
        </div>
      </div>
    </div>
  );
}
