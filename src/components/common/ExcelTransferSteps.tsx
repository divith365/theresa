import { useRef, type ReactNode } from 'react';
import { Download, FileSpreadsheet, Upload, XCircle } from 'lucide-react';
import { Button } from '../ui/Button';

export function ExcelTransferSteps({
  downloadLabel, downloadHint, onDownload, downloadDisabled, downloading,
  uploadLabel, onFile, uploading, error,
}: {
  downloadLabel: string;
  downloadHint: ReactNode;
  onDownload: () => void;
  downloadDisabled?: boolean;
  downloading?: boolean;
  uploadLabel: string;
  onFile: (file: File) => void;
  uploading: boolean;
  error: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  return <>
    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-teal-100 text-teal-800">
          <FileSpreadsheet aria-hidden="true" className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-slate-900">1. {downloadLabel}</p>
          <p className="text-xs text-slate-600">{downloadHint}</p>
        </div>
        <Button type="button" variant="outline" size="sm" aria-label={downloadLabel} title={downloadLabel}
          className="h-10 w-10 shrink-0 gap-0 px-0" onClick={onDownload}
          loading={downloading} disabled={downloadDisabled || uploading}
          leftIcon={<Download aria-hidden="true" className="h-4 w-4" />} />
      </div>
    </div>

    <div className="rounded-2xl border-2 border-dashed border-slate-300 bg-white p-4 text-center sm:p-6">
      <Upload aria-hidden="true" className="mx-auto h-8 w-8 text-teal-700" />
      <p className="mt-2 text-sm font-semibold text-slate-900">2. {uploadLabel}</p>
      <p className="mt-1 text-xs text-slate-600">Review the preview before confirming.</p>
      <input ref={input} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file && !uploading) onFile(file);
      }} />
      <Button type="button" className="mt-4" loading={uploading} onClick={() => input.current?.click()}
        leftIcon={<Upload aria-hidden="true" className="h-4 w-4" />}>
        Choose Excel or CSV File
      </Button>
    </div>
    {error && <p role="alert" className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
      <XCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
      {error}
    </p>}
  </>;
}
