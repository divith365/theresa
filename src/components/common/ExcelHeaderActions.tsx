import { Download, Pencil, Upload } from 'lucide-react';
import { Button } from '../ui/Button';

type Action = { onClick: () => void; help: string; disabled?: boolean; loading?: boolean };

export function ExcelHeaderActions({ download, add, update }: {
  download: Action;
  add?: Action;
  update?: Action;
}) {
  const actions = [
    { label: 'Export', Icon: Download, action: download },
    { label: 'Add in Bulk', Icon: Upload, action: add },
    { label: 'Bulk Update', Icon: Pencil, action: update },
  ];
  return (
    <div className="flex items-center gap-1" role="group" aria-label="Excel actions">
      {actions.map(({ label, Icon, action }) => action && (
        <Button key={label} type="button" size="sm" variant="outline"
          className="shrink-0 max-xl:w-10 max-xl:gap-0 max-xl:px-0"
          aria-label={label} title={action.help}
          disabled={action.disabled} loading={action.loading} onClick={action.onClick}
          leftIcon={<Icon aria-hidden="true" className="h-4 w-4" />}>
          <span className="hidden whitespace-nowrap xl:inline">{label}</span>
        </Button>
      ))}
    </div>
  );
}
