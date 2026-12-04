import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Search, X } from 'lucide-react';
import { api } from '../../api/client';
import { queryKeys, useModuleSettings } from '../../api/hooks';
import { formatINR } from '../../utils/date';
import { formatPhoneDisplay } from '../../utils/phone';

export function GlobalSearchBar({ placeholder = 'Search students by name, roll no, reg ID, or phone...' }: { placeholder?: string }) {
  const [raw, setRaw] = useState('');
  const [debounced, setDebounced] = useState('');
  const [page, setPage] = useState(1);
  const navigate = useNavigate();
  const { data: moduleSettings } = useModuleSettings();

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebounced(raw.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(t);
  }, [raw]);

  const { data, isFetching } = useQuery({
    queryKey: queryKeys.globalSearch(debounced, page),
    queryFn: () => api.globalSearch(debounced, page),
    enabled: debounced.length > 0,
  });

  return (
    <div className="relative">
      <div className="relative flex items-center">
        <Search className="pointer-events-none absolute left-3.5 h-4.5 w-4.5 text-slate-400" />
        <input
          type="search"
          value={raw}
          onChange={(e) => setRaw(e.target.value)}
          placeholder={placeholder}
          aria-label="Global student search"
          className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white pl-10 pr-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100"
        />
        {raw && (
          <button
            type="button"
            onClick={() => {
              setRaw('');
              setDebounced('');
            }}
            aria-label="Clear search"
            className="absolute right-2.5 flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {debounced.length > 0 && (
        <div className="mt-2 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-lg">
          <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-4 py-2 text-xs font-medium text-slate-500">
            <span>
              {isFetching ? 'Searching...' : `${data?.total ?? 0} matching student${data?.total === 1 ? '' : 's'}`}
            </span>
            {data && data.totalPages > 1 && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                  className="rounded px-1.5 py-0.5 text-teal-700 disabled:text-slate-300"
                >
                  Prev
                </button>
                <span className="tabular-nums">
                  {page}/{data.totalPages}
                </span>
                <button
                  type="button"
                  disabled={page >= data.totalPages}
                  onClick={() => setPage((p) => p + 1)}
                  className="rounded px-1.5 py-0.5 text-teal-700 disabled:text-slate-300"
                >
                  Next
                </button>
              </div>
            )}
          </div>

          {!isFetching && data?.items.length === 0 ? (
            <p className="px-4 py-4 text-sm text-slate-500">No students match &ldquo;{debounced}&rdquo;.</p>
          ) : (
            <ul className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
              {data?.items.map((stu) => (
                <li key={stu.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setRaw('');
                      setDebounced('');
                      navigate(`/students/${stu.id}`);
                    }}
                    className="flex min-h-[52px] w-full items-center justify-between gap-3 px-4 py-2.5 text-left hover:bg-teal-50/60"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <p className="truncate text-sm font-semibold text-slate-900">{stu.name}</p>
                      <p className="truncate text-xs text-slate-500 tabular-nums">
                        {stu.rollNumber} · Year {stu.year} · {formatPhoneDisplay(stu.phone)}
                      </p>
                      {moduleSettings?.feeManagementEnabled && stu.feeSummary && (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 pt-0.5 text-[11px] font-semibold tabular-nums">
                          <span className="text-emerald-700">
                            College Recvd: {formatINR(stu.feeSummary.collegeReceived)}
                          </span>
                          <span
                            className={
                              stu.feeSummary.collegePending && stu.feeSummary.collegePending > 0
                                ? 'text-amber-700'
                                : 'text-slate-500'
                            }
                          >
                            Pending:{' '}
                            {stu.feeSummary.collegePending !== null
                              ? formatINR(stu.feeSummary.collegePending)
                              : 'Not set'}
                          </span>
                          {stu.feeSummary.hostelReceived > 0 && (
                            <span className="text-sky-700">
                              Hostel Recvd: {formatINR(stu.feeSummary.hostelReceived)}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                    <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
