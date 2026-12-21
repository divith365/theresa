import type { Exam, Subject } from '../../types';
import { formatMarksValue } from '../../utils/date';

interface StudentMarksMatrixProps {
  subjects: Subject[];
  exams: Exam[];
  compact?: boolean;
  marks: Array<{
    subjectId: string;
    examId: string;
    marksObtained: number | null;
    isAbsent: boolean;
  }>;
}

const SHORT_EXAM_LABEL: Record<string, string> = {
  'Internal Assessment I': 'Internal I',
  'Internal Assessment II': 'Internal II',
  'Model Exam': 'Model',
};

export function StudentMarksMatrix({ subjects, exams, marks, compact = false }: StudentMarksMatrixProps) {
  const byKey = new Map(marks.map((m) => [`${m.subjectId}:${m.examId}`, m]));
  const subjectSpacing = compact ? 'px-2.5 py-2 sm:px-4 sm:py-3' : 'px-4 py-3';
  const examSpacing = compact ? 'px-2 py-2 sm:px-3 sm:py-3' : 'px-3 py-3';

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <div className="overflow-x-auto marks-scroll">
        <table className={`w-full border-collapse text-left ${compact ? 'min-w-[320px] text-xs sm:min-w-[460px] sm:text-sm' : 'min-w-[460px] text-sm'}`}>
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
              <th scope="col" className={`sticky left-0 z-10 bg-slate-50 ${subjectSpacing}`}>Subject</th>
              {exams.map((ex) => (
                <th scope="col" key={ex.id} className={`text-center ${examSpacing}`}>
                  <div>{SHORT_EXAM_LABEL[ex.name] ?? ex.name}</div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {subjects.map((sub) => (
              <tr key={sub.id} className="hover:bg-slate-50/70">
                <th scope="row" className={`sticky left-0 z-10 bg-white font-semibold text-slate-900 ${subjectSpacing}`}>
                  {!compact && <span className="mr-1.5 text-[10px] font-medium text-slate-500">Sem {sub.semester ?? 1}</span>}
                  {sub.name}
                </th>
                {exams.map((ex) => {
                  const entry = byKey.get(`${sub.id}:${ex.id}`);
                  const text = entry
                    ? formatMarksValue(entry.marksObtained, entry.isAbsent)
                    : '-';
                  return (
                    <td key={ex.id} className={`whitespace-nowrap text-center tabular-nums ${examSpacing}`}>
                      {entry?.isAbsent ? (
                        <span className="inline-flex rounded-md bg-rose-50 px-2 py-0.5 text-xs font-bold text-rose-700">
                          AB
                        </span>
                      ) : text === '-' ? (
                        <span className="text-slate-400"><span className="sr-only">Marks not entered</span><span aria-hidden="true">-</span></span>
                      ) : (
                        <span className="font-semibold text-slate-900">
                          {text}
                          <span className="ml-0.5 text-xs font-normal text-slate-400">
                            /{sub.maxMarks ?? ex.maxMarks}
                          </span>
                        </span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
