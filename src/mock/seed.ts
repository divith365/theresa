import type {
  AdminActionLog,
  Exam,
  LoginLog,
  MarkEntry,
  MarksChangeLog,
  RoleLabel,
  StudentActivityLog,
  StudentRecord,
  Subject,
  TeacherProfile,
  UploadLog,
  UserRecord,
} from '../types';

export interface MockDatabaseState {
  users: UserRecord[];
  roleLabels: RoleLabel[];
  teachers: TeacherProfile[];
  students: StudentRecord[];
  hostelStatuses?: Record<string, Record<string, boolean>>;
  subjects: Subject[];
  exams: Exam[];
  marks: MarkEntry[];
  uploadLogs: UploadLog[];
  marksChangeLogs: MarksChangeLog[];
  loginLogs: LoginLog[];
  adminActionLogs: AdminActionLog[];
  studentActivityLogs: StudentActivityLog[];
}

// Deterministic pseudo-random helper so initial POC state is reproducible
function seededRandom(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

/**
 * Lightweight browser-safe PIN hash for the frontend POC mock layer.
 * Real backend uses bcrypt/argon2 server-side.
 */
export function mockHashPin(pin: string): string {
  return `poc_sha_pin_${btoa(`theresa:${pin}:salt`)}`;
}

export function verifyMockPin(pin: string, hash: string | null): boolean {
  if (!hash) return false;
  return mockHashPin(pin) === hash;
}

const STUDENT_NAMES = [
  'Aarthi Krishnan',
  'Abirami Sundaram',
  'Ananya Rajendran',
  'Bhavani Murugan',
  'Deepika Selvam',
  'Divya Bharathi S',
  'Gayathri Natarajan',
  'Harini Venkatesh',
  'Janani Balasubramanian',
  'Kaviya Muthukumar',
  'Keerthana Arumugam',
  'Lakshmi Narayanan',
  'Madhumitha Ravi',
  'Meenakshi Subramanian',
  'Monisha Karthik',
  'Nandhini Chandran',
  'Nithya Senthil',
  'Pavithra Ganesh',
  'Priyadharshini K',
  'Ramya Vijayakumar',
  'Revathi Dhanapal',
  'Sandhya Prakash',
  'Shalini Saravanan',
  'Sneha Manoharan',
  'Sowmya Ramesh',
  'Subhashini Palani',
  'Swetha Mohan',
  'Tharani Govindan',
  'Vaishnavi Sekar',
  'Yamini Ashok',
];

export function createInitialDatabaseState(): MockDatabaseState {
  const now = Date.now();
  const hoursAgo = (h: number) => new Date(now - h * 3600 * 1000).toISOString();
  const daysAgo = (d: number) => new Date(now - d * 24 * 3600 * 1000).toISOString();

  const subjects: Subject[] = [
    { id: 'sub-anat', name: 'Anatomy', program: 'BSc Nursing', year: 1, displayOrder: 1 },
    { id: 'sub-phys', name: 'Physiology', program: 'BSc Nursing', year: 1, displayOrder: 2 },
    { id: 'sub-psyc', name: 'Psychology', program: 'BSc Nursing', year: 1, displayOrder: 3 },
    { id: 'sub-soci', name: 'Sociology', program: 'BSc Nursing', year: 1, displayOrder: 4 },
  ];

  const exams: Exam[] = [
    { id: 'exam-ia1', name: 'Internal Assessment I', maxMarks: 75, displayOrder: 1 },
    { id: 'exam-ia2', name: 'Internal Assessment II', maxMarks: 75, displayOrder: 2 },
    { id: 'exam-model', name: 'Model Exam', maxMarks: 75, displayOrder: 3 },
  ];

  const roleLabels: RoleLabel[] = [
    { id: 'role-cc', name: 'Class Coordinator', createdAt: daysAgo(30) },
    { id: 'role-lab', name: 'Lab In-charge', createdAt: daysAgo(30) },
    { id: 'role-fac', name: 'Faculty', createdAt: daysAgo(30) },
  ];

  const adminUser: UserRecord = {
    id: 'usr-admin-1',
    phone: '9000000001',
    userType: 'ADMIN',
    pinHash: mockHashPin('123456'),
    status: 'ACTIVE',
    failedAttempts: 0,
    lockedAt: null,
    isActive: true,
    lastLoginAt: hoursAgo(2),
    createdAt: daysAgo(35),
    createdBy: null,
  };

  // 3 sample teachers in PENDING_PIN (per Section 11) + 1 ACTIVE faculty account for 1-click preview
  const teacherSeeds = [
    {
      id: 'tch-1',
      userId: 'usr-tch-1',
      name: 'Prof. Theresa Mary J',
      phone: '9840000001',
      roleLabelId: 'role-cc',
      roleLabelName: 'Class Coordinator',
      status: 'PENDING_PIN' as const,
      pin: null as string | null,
      qualification: 'M.Sc. Nursing (Medical-Surgical)',
      email: 'theresa.mary@theresanursing.edu.in',
    },
    {
      id: 'tch-2',
      userId: 'usr-tch-2',
      name: 'Mrs. Kalaivani R',
      phone: '9840000002',
      roleLabelId: 'role-lab',
      roleLabelName: 'Lab In-charge',
      status: 'PENDING_PIN' as const,
      pin: null as string | null,
      qualification: 'M.Sc. Nursing (Anatomy & Physiology)',
      email: 'kalaivani.r@theresanursing.edu.in',
    },
    {
      id: 'tch-3',
      userId: 'usr-tch-3',
      name: 'Mr. Vigneshwaran S',
      phone: '9840000003',
      roleLabelId: 'role-fac',
      roleLabelName: 'Faculty',
      status: 'PENDING_PIN' as const,
      pin: null as string | null,
      qualification: 'B.Sc. Nursing, M.A. Psychology',
      email: 'vignesh.s@theresanursing.edu.in',
    },
    {
      id: 'tch-4',
      userId: 'usr-tch-4',
      name: 'Dr. Meera Devi N',
      phone: '9840000004',
      roleLabelId: 'role-cc',
      roleLabelName: 'Class Coordinator',
      status: 'ACTIVE' as const,
      pin: '123456',
      qualification: 'Ph.D. Nursing, M.Sc. (OBG)',
      email: 'meera.devi@theresanursing.edu.in',
    },
  ];

  const users: UserRecord[] = [adminUser];
  const teachers: TeacherProfile[] = [];

  for (const t of teacherSeeds) {
    users.push({
      id: t.userId,
      phone: t.phone,
      userType: 'TEACHER',
      pinHash: t.pin ? mockHashPin(t.pin) : null,
      status: t.status,
      failedAttempts: 0,
      lockedAt: null,
      isActive: true,
      lastLoginAt: t.status === 'ACTIVE' ? hoursAgo(5) : null,
      createdAt: daysAgo(14),
      createdBy: adminUser.id,
    });

    teachers.push({
      id: t.id,
      userId: t.userId,
      name: t.name,
      phone: t.phone,
      status: t.status,
      failedAttempts: 0,
      isActive: true,
      roleLabelId: t.roleLabelId,
      roleLabelName: t.roleLabelName,
      photoUrl: null,
      qualification: t.qualification,
      designation: null,
      joiningDate: null,
      emergencyContact: null,
      email: t.email,
      updatedAt: daysAgo(3),
      createdAt: daysAgo(14),
    });
  }

  // 30 1st Year Students
  const students: StudentRecord[] = [];
  const rand = seededRandom(202601);

  for (let i = 0; i < 30; i++) {
    const num = i + 1;
    const pad = String(num).padStart(3, '0');
    const userId = `usr-stu-${num}`;
    const studentId = `stu-${num}`;
    const phone = `98410${String(10000 + num).slice(-5)}`;
    const parentPhone = `94430${String(20000 + num).slice(-5)}`;

    // Make #1 ACTIVE (PIN 123456), #29 PENDING_PIN, #30 LOCKED so all lifecycle states are visible
    let status: UserRecord['status'] = 'ACTIVE';
    let failedAttempts = 0;
    let lockedAt: string | null = null;
    let pinHash: string | null = mockHashPin('123456');

    if (num === 29) {
      status = 'PENDING_PIN';
      pinHash = null;
    } else if (num === 30) {
      status = 'LOCKED';
      failedAttempts = 3;
      lockedAt = hoursAgo(3);
    }

    users.push({
      id: userId,
      phone,
      userType: 'STUDENT',
      pinHash,
      status,
      failedAttempts,
      lockedAt,
      isActive: true,
      lastLoginAt: status === 'ACTIVE' ? hoursAgo(10 + (num % 24)) : null,
      createdAt: daysAgo(20),
      createdBy: adminUser.id,
    });

    students.push({
      id: studentId,
      userId,
      rollNumber: `BN26-${pad}`,
      registrationNumber: `TNNMC26${pad}`,
      name: STUDENT_NAMES[i],
      phone,
      parentPhone,
      address: null,
      emergencyContact: null,
      email: null,
      program: 'BSc Nursing',
      year: 1,
      status,
      failedAttempts,
      isActive: true,
      createdAt: daysAgo(20),
      createdBy: adminUser.id,
    });
  }

  // Generate marks between 20 and 75 + occasional AB across exams
  const marks: MarkEntry[] = [];
  const marksChangeLogs: MarksChangeLog[] = [];
  let markIdx = 1;

  for (const stu of students) {
    for (const exam of exams) {
      // Leave Model Exam partially unentered for the last 5 students so teachers can edit/upload
      if (exam.id === 'exam-model' && Number(stu.id.replace('stu-', '')) > 25) {
        continue;
      }
      for (const sub of subjects) {
        const roll = rand();
        const isAbsent = roll < 0.06; // ~6% AB
        // Marks between 22 and 74 (occasionally .5)
        const rawMark = isAbsent ? null : Math.round((22 + rand() * 52) * 2) / 2;
        const clamped = rawMark !== null ? Math.min(75, Math.max(20, rawMark)) : null;

        const id = `mrk-${markIdx++}`;
        const updatedAt = exam.id === 'exam-model' ? hoursAgo(6) : daysAgo(5);
        marks.push({
          id,
          studentId: stu.id,
          subjectId: sub.id,
          examId: exam.id,
          marksObtained: clamped,
          isAbsent,
          updatedBy: 'usr-tch-4',
          updatedAt,
        });
      }
    }
  }

  // Seed sample marks change logs
  const sampleChanges: MarksChangeLog[] = [
    {
      id: 'mcl-1',
      marksId: marks[0].id,
      studentId: students[0].id,
      studentName: students[0].name,
      rollNumber: students[0].rollNumber,
      subjectId: subjects[0].id,
      subjectName: subjects[0].name,
      examId: exams[0].id,
      examName: exams[0].name,
      oldValue: 54,
      newValue: marks[0].marksObtained,
      oldAbsent: false,
      newAbsent: marks[0].isAbsent,
      changedBy: 'usr-tch-4',
      changedByName: 'Dr. Meera Devi N',
      changedAt: hoursAgo(8),
      source: 'MANUAL',
    },
    {
      id: 'mcl-2',
      marksId: marks[1].id,
      studentId: students[0].id,
      studentName: students[0].name,
      rollNumber: students[0].rollNumber,
      subjectId: subjects[1].id,
      subjectName: subjects[1].name,
      examId: exams[0].id,
      examName: exams[0].name,
      oldValue: null,
      newValue: marks[1].marksObtained,
      oldAbsent: false,
      newAbsent: marks[1].isAbsent,
      changedBy: adminUser.id,
      changedByName: 'College Admin',
      changedAt: hoursAgo(6),
      source: 'UPLOAD',
    },
  ];
  marksChangeLogs.push(...sampleChanges);

  const uploadLogs: UploadLog[] = [
    {
      id: 'upl-1',
      uploadType: 'STUDENTS',
      uploadedBy: adminUser.id,
      uploadedByName: 'College Admin',
      uploadedAt: daysAgo(15),
      fileName: 'bsc_nursing_1st_year_2026.xlsx',
      year: 1,
      examId: null,
      examName: null,
      rowsTotal: 30,
      rowsAdded: 30,
      rowsUpdated: 0,
      rowsFailed: 0,
      resultSummary: [],
    },
    {
      id: 'upl-2',
      uploadType: 'MARKS',
      uploadedBy: 'usr-tch-4',
      uploadedByName: 'Dr. Meera Devi N',
      uploadedAt: hoursAgo(6),
      fileName: 'marks_year1_model_exam.xlsx',
      year: 1,
      examId: 'exam-model',
      examName: 'Model Exam',
      rowsTotal: 25,
      rowsAdded: 98,
      rowsUpdated: 2,
      rowsFailed: 0,
      resultSummary: [],
    },
  ];

  const loginLogs: LoginLog[] = [
    {
      id: 'log-1',
      phoneAttempted: '9000000001',
      userId: adminUser.id,
      userName: 'College Admin',
      userType: 'ADMIN',
      result: 'SUCCESS',
      ip: '103.48.198.12',
      userAgent: 'Chrome Mobile (Android)',
      createdAt: hoursAgo(2),
    },
    {
      id: 'log-2',
      phoneAttempted: students[29].phone,
      userId: students[29].userId,
      userName: students[29].name,
      userType: 'STUDENT',
      result: 'FAIL_WRONG_PIN',
      ip: '49.37.211.84',
      userAgent: 'Safari (iPhone)',
      createdAt: hoursAgo(3),
    },
    {
      id: 'log-3',
      phoneAttempted: students[29].phone,
      userId: students[29].userId,
      userName: students[29].name,
      userType: 'STUDENT',
      result: 'FAIL_LOCKED',
      ip: '49.37.211.84',
      userAgent: 'Safari (iPhone)',
      createdAt: hoursAgo(3),
    },
    {
      id: 'log-4',
      phoneAttempted: '9840000004',
      userId: 'usr-tch-4',
      userName: 'Dr. Meera Devi N',
      userType: 'TEACHER',
      result: 'SUCCESS',
      ip: '157.49.112.9',
      userAgent: 'Chrome (Android)',
      createdAt: hoursAgo(5),
    },
    {
      id: 'log-5',
      phoneAttempted: '9999988888',
      userId: null,
      userName: null,
      userType: null,
      result: 'FAIL_UNKNOWN_PHONE',
      ip: '106.208.15.44',
      userAgent: 'Chrome Mobile',
      createdAt: hoursAgo(12),
    },
  ];

  const adminActionLogs: AdminActionLog[] = [
    {
      id: 'aal-1',
      adminId: adminUser.id,
      adminName: 'College Admin',
      action: 'TEACHER_CREATED',
      targetUserId: 'usr-tch-1',
      targetName: 'Prof. Theresa Mary J',
      createdAt: daysAgo(14),
      details: { roleLabel: 'Class Coordinator' },
    },
  ];

  return {
    users,
    roleLabels,
    teachers,
    students,
    subjects,
    exams,
    marks,
    uploadLogs,
    marksChangeLogs,
    loginLogs,
    adminActionLogs,
    studentActivityLogs: [],
  };
}
