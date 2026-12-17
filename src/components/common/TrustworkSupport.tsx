import { Mail, Phone } from 'lucide-react';

export function TrustworkSupport() {
  const contacts = <>
    <a href="https://trustwork.co.in" target="_blank" rel="noreferrer" className="block truncate font-semibold text-slate-800 hover:text-teal-800">trustwork.co.in</a>
    <a href="mailto:support@trustwork.co.in" className="flex items-center gap-1 truncate text-slate-600 hover:text-teal-800">
      <Mail aria-hidden="true" className="h-2.5 w-2.5 shrink-0" />support@trustwork.co.in
    </a>
    <div className="flex items-center gap-1 whitespace-nowrap text-slate-600">
      <Phone aria-hidden="true" className="h-2.5 w-2.5 shrink-0" />
      <span>
        <a href="tel:+919448610107" className="hover:text-teal-800">9448610107</a>
        {' / '}
        <a href="tel:+919353010107" className="hover:text-teal-800">9353010107</a>
      </span>
    </div>
  </>;

  return <>
    <div className="hidden items-center gap-2 rounded-xl border border-slate-200 bg-white px-2 py-1 md:flex">
      <img src="/images/trustwork-logo.png" alt="TrustWork Solutions" className="h-8 w-[106px] shrink-0 object-contain" />
      <div className="min-w-max text-[9px] leading-3">{contacts}</div>
    </div>
    <details className="relative md:hidden">
      <summary aria-label="TrustWork support contacts" title="TrustWork support" className="flex h-9 min-w-[92px] cursor-pointer list-none items-center justify-center rounded-lg border border-slate-200 bg-white px-1.5">
        <img src="/images/trustwork-logo.png" alt="TrustWork Solutions" className="h-7 w-[84px] object-contain" />
      </summary>
      <div className="absolute right-0 top-11 z-50 w-52 rounded-xl border border-slate-200 bg-white p-3 text-xs leading-5 shadow-lg">
        {contacts}
      </div>
    </details>
  </>;
}
