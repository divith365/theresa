import type { Exam, Subject } from '../../types';
import { formatMarksValue } from '../../utils/date';

interface StudentMarksMatrixProps {
  subjects: Subject[];
  exams: Exam[];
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
  'Internal Assessment III': 'Internal III',
  'Model Exam': 'Model',
};

export function StudentMarksMatrix({ subjects, exams, marks }: StudentMarksMatrixProps) {
  const byKey = new Map(marks.map((m) => [`${m.subjectId}:${m.examId}`, m]));

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <div className="overflow-x-auto marks-scroll">
        <table className="w-full min-w-[460px] border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
              <th className="sticky left-0 z-10 bg-slate-50 px-4 py-3">Subject</th>
              {exams.map((ex) => (
                <th key={ex.id} className="px-3 py-3 text-center">
                  <div>{SHORT_EXAM_LABEL[ex.name] ?? ex.name}</div>
                  <div className="text-[10px] font-medium normal-case text-slate-400">
                    / {ex.maxMarks}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {subjects.map((sub) => (
              <tr key={sub.id} className="hover:bg-slate-50/70">
                <td className="sticky left-0 z-10 bg-white px-4 py-3 font-semibold text-slate-900">
                  {sub.name}
                </td>
                {exams.map((ex) => {
                  const entry = byKey.get(`${sub.id}:${ex.id}`);
                  const text = entry
                    ? formatMarksValue(entry.marksObtained, entry.isAbsent)
                    : '–';
                  return (
                    <td key={ex.id} className="px-3 py-3 text-center tabular-nums">
                      {entry?.isAbsent ? (
                        <span className="inline-flex rounded-md bg-rose-50 px-2 py-0.5 text-xs font-bold text-rose-700">
                          AB
                        </span>
                      ) : text === '–' ? (
                        <span className="text-slate-400">–</span>
                      ) : (
                        <span className="font-semibold text-slate-900">
                          {text}
                          <span className="ml-0.5 text-xs font-normal text-slate-400">
                            /{ex.maxMarks}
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
