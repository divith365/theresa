import { hashPin } from './crypto';
import type { Env } from './types';

let seededInIsolate = false;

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

function seededRandom(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

export async function ensureSeeded(env: Env): Promise<void> {
  if (seededInIsolate) return;

  await env.DB.batch([
    env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS student_contact_details (
        student_id TEXT PRIMARY KEY REFERENCES students(id),
        address TEXT,
        emergency_contact TEXT,
        email TEXT,
        updated_at TEXT NOT NULL
      )`
    ),
    env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS notices (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        message TEXT NOT NULL,
        link TEXT,
        attachment_url TEXT,
        attachment_type TEXT CHECK (attachment_type IN ('IMAGE', 'PDF') OR attachment_type IS NULL),
        attachment_name TEXT,
        attachment_r2_key TEXT,
        audience_type TEXT NOT NULL CHECK (audience_type IN ('EVERYONE', 'ALL_STUDENTS', 'ALL_TEACHERS', 'YEAR')),
        audience_year INTEGER CHECK (audience_year BETWEEN 1 AND 4 OR audience_year IS NULL),
        is_urgent INTEGER NOT NULL DEFAULT 0,
        is_pinned INTEGER NOT NULL DEFAULT 0,
        expires_at TEXT,
        created_by TEXT NOT NULL REFERENCES users(id),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      )`
    ),
    env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS notice_reads (
        id TEXT PRIMARY KEY,
        notice_id TEXT NOT NULL REFERENCES notices(id),
        user_id TEXT NOT NULL REFERENCES users(id),
        read_at TEXT NOT NULL,
        UNIQUE(notice_id, user_id)
      )`
    ),
    env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS push_subscriptions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        endpoint TEXT NOT NULL UNIQUE,
        p256dh_key TEXT NOT NULL,
        auth_key TEXT NOT NULL,
        user_agent TEXT,
        created_at TEXT NOT NULL,
        last_success_at TEXT,
        is_active INTEGER NOT NULL DEFAULT 1
      )`
    ),
    env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS teacher_leave_allocations (
        teacher_id TEXT PRIMARY KEY REFERENCES teachers(id),
        allocated_days INTEGER NOT NULL DEFAULT 12 CHECK (allocated_days >= 0),
        updated_at TEXT NOT NULL,
        updated_by TEXT REFERENCES users(id)
      )`
    ),
    env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS teacher_leaves (
        id TEXT PRIMARY KEY,
        teacher_id TEXT NOT NULL REFERENCES teachers(id),
        user_id TEXT NOT NULL REFERENCES users(id),
        start_date TEXT NOT NULL,
        end_date TEXT NOT NULL,
        days_count INTEGER NOT NULL CHECK (days_count >= 1),
        reason TEXT,
        status TEXT NOT NULL CHECK (status IN ('PENDING', 'APPROVED', 'DECLINED', 'CANCELLED')),
        admin_reason TEXT,
        reviewed_by TEXT REFERENCES users(id),
        reviewed_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`
    ),
    env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        updated_by TEXT REFERENCES users(id)
      )`
    ),
    env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS attendance_locations (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        latitude REAL NOT NULL,
        longitude REAL NOT NULL,
        radius_meters INTEGER NOT NULL DEFAULT 150 CHECK (radius_meters >= 20 AND radius_meters <= 5000),
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`
    ),
    env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS teacher_attendance (
        id TEXT PRIMARY KEY,
        teacher_id TEXT NOT NULL REFERENCES teachers(id),
        user_id TEXT NOT NULL REFERENCES users(id),
        attendance_date TEXT NOT NULL,
        mode TEXT NOT NULL CHECK (mode IN ('CAMPUS', 'WFH')),
        punch_in_at TEXT NOT NULL,
        punch_in_lat REAL,
        punch_in_lng REAL,
        punch_in_accuracy REAL,
        punch_in_location_id TEXT REFERENCES attendance_locations(id),
        punch_in_location_name TEXT,
        punch_in_distance_m REAL,
        punch_out_at TEXT,
        punch_out_lat REAL,
        punch_out_lng REAL,
        punch_out_accuracy REAL,
        punch_out_location_id TEXT REFERENCES attendance_locations(id),
        punch_out_location_name TEXT,
        punch_out_distance_m REAL,
        wfh_note TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(teacher_id, attendance_date)
      )`
    ),
    env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS teacher_wfh_permissions (
        teacher_id TEXT PRIMARY KEY REFERENCES teachers(id),
        allow_wfh INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL,
        updated_by TEXT REFERENCES users(id)
      )`
    ),
    env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS college_holidays (
        id TEXT PRIMARY KEY,
        holiday_date TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'COLLEGE' CHECK (category IN ('GOVT', 'COLLEGE')),
        year INTEGER NOT NULL,
        created_by TEXT REFERENCES users(id),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`
    ),
    env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS student_fee_targets (
        student_id TEXT NOT NULL REFERENCES students(id),
        fee_type TEXT NOT NULL CHECK (fee_type IN ('COLLEGE', 'HOSTEL')),
        total_fee REAL NOT NULL CHECK (total_fee >= 0),
        updated_at TEXT NOT NULL,
        updated_by TEXT REFERENCES users(id),
        PRIMARY KEY (student_id, fee_type)
      )`
    ),
    env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS student_fee_receipts (
        id TEXT PRIMARY KEY,
        student_id TEXT NOT NULL REFERENCES students(id),
        user_id TEXT NOT NULL REFERENCES users(id),
        fee_type TEXT NOT NULL CHECK (fee_type IN ('COLLEGE', 'HOSTEL')),
        hostel_month TEXT,
        payment_date TEXT,
        receipt_url TEXT NOT NULL,
        receipt_r2_key TEXT NOT NULL,
        receipt_data TEXT,
        receipt_type TEXT NOT NULL CHECK (receipt_type IN ('IMAGE', 'PDF')),
        receipt_name TEXT NOT NULL,
        student_comment TEXT,
        status TEXT NOT NULL CHECK (status IN ('PENDING', 'RECEIVED', 'REJECTED')),
        received_amount REAL,
        balance_amount REAL,
        received_date TEXT,
        admin_comment TEXT,
        reviewed_by TEXT REFERENCES users(id),
        reviewed_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`
    ),
    env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS student_activity_logs (
        id TEXT PRIMARY KEY,
        student_id TEXT NOT NULL,
        student_user_id TEXT NOT NULL,
        roll_number TEXT NOT NULL,
        student_name TEXT NOT NULL,
        student_year INTEGER NOT NULL,
        actor_user_id TEXT NOT NULL,
        actor_name TEXT NOT NULL,
        actor_role TEXT NOT NULL CHECK (actor_role IN ('STUDENT', 'TEACHER', 'ADMIN')),
        category TEXT NOT NULL CHECK (category IN ('FEE', 'MARKS', 'NOTICE', 'PROFILE', 'AUTH', 'ACCOUNT')),
        action TEXT NOT NULL,
        summary TEXT NOT NULL,
        details TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      )`
    ),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_sal_created ON student_activity_logs(created_at DESC)'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_sal_student ON student_activity_logs(student_id, created_at DESC)'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_sal_category ON student_activity_logs(category, created_at DESC)'),
  ]);

  // Safe migration for pre-existing tables created by 0007_student_fees.sql
  await env.DB.prepare('ALTER TABLE student_fee_receipts ADD COLUMN receipt_data TEXT')
    .run()
    .catch(() => {});

  // Ensure Internal Assessment III is removed from previously seeded DBs
  await env.DB.batch([
    env.DB.prepare("DELETE FROM marks WHERE exam_id = 'exam-ia3'"),
    env.DB.prepare("DELETE FROM marks_change_log WHERE exam_id = 'exam-ia3'"),
    env.DB.prepare("DELETE FROM upload_logs WHERE exam_id = 'exam-ia3'"),
    env.DB.prepare("DELETE FROM exams WHERE id = 'exam-ia3'"),
    env.DB.prepare("UPDATE exams SET display_order = 3 WHERE id = 'exam-model'"),
  ]).catch(() => {});

  const existingAdmin = await env.DB.prepare(
    "SELECT id FROM users WHERE user_type = 'ADMIN' LIMIT 1"
  ).first();

  if (existingAdmin) {
    seededInIsolate = true;
    return;
  }

  const now = Date.now();
  const hoursAgo = (h: number) => new Date(now - h * 3600 * 1000).toISOString();
  const daysAgo = (d: number) => new Date(now - d * 24 * 3600 * 1000).toISOString();

  const adminPhone = env.ADMIN_PHONE || '9000000001';
  const adminPin = env.ADMIN_PIN || '1234';
  const adminPinHash = await hashPin(adminPin);
  const defaultDemoPinHash = await hashPin('1234');

  const stmts: D1PreparedStatement[] = [];

  // 1. Subjects (1st Year)
  const subjects = [
    ['sub-anat', 'Anatomy', 1],
    ['sub-phys', 'Physiology', 2],
    ['sub-psyc', 'Psychology', 3],
    ['sub-soci', 'Sociology', 4],
  ] as const;

  for (const [id, name, order] of subjects) {
    stmts.push(
      env.DB.prepare(
        "INSERT OR IGNORE INTO subjects (id, name, program, year, display_order) VALUES (?, ?, 'BSc Nursing', 1, ?)"
      ).bind(id, name, order)
    );
  }

  // 2. Exams
  const exams = [
    ['exam-ia1', 'Internal Assessment I', 75, 1],
    ['exam-ia2', 'Internal Assessment II', 75, 2],
    ['exam-model', 'Model Exam', 75, 3],
  ] as const;

  for (const [id, name, maxMarks, order] of exams) {
    stmts.push(
      env.DB.prepare(
        'INSERT OR IGNORE INTO exams (id, name, max_marks, display_order) VALUES (?, ?, ?, ?)'
      ).bind(id, name, maxMarks, order)
    );
  }

  // 3. Role labels
  const roles = [
    ['role-cc', 'Class Coordinator'],
    ['role-lab', 'Lab In-charge'],
    ['role-fac', 'Faculty'],
  ] as const;
  for (const [id, name] of roles) {
    stmts.push(
      env.DB.prepare('INSERT OR IGNORE INTO role_labels (id, name, created_at) VALUES (?, ?, ?)').bind(
        id,
        name,
        daysAgo(30)
      )
    );
  }

  // 4. Admin user
  stmts.push(
    env.DB.prepare(
      "INSERT OR IGNORE INTO users (id, phone, user_type, pin_hash, status, failed_attempts, is_active, last_login_at, created_at) VALUES ('usr-admin-1', ?, 'ADMIN', ?, 'ACTIVE', 0, 1, ?, ?)"
    ).bind(adminPhone, adminPinHash, hoursAgo(2), daysAgo(35))
  );

  if (env.SEED_SAMPLE_DATA !== 'false') {
    // 5. Sample Teachers (3 PENDING_PIN per Section 11 + 1 ACTIVE demo teacher)
    const teachers = [
      {
        id: 'tch-1',
        userId: 'usr-tch-1',
        name: 'Prof. Theresa Mary J',
        phone: '9840000001',
        roleId: 'role-cc',
        status: 'PENDING_PIN',
        pinHash: null,
        qual: 'M.Sc. Nursing (Medical-Surgical)',
        email: 'theresa.mary@sttheresanursing.edu.in',
      },
      {
        id: 'tch-2',
        userId: 'usr-tch-2',
        name: 'Mrs. Kalaivani R',
        phone: '9840000002',
        roleId: 'role-lab',
        status: 'PENDING_PIN',
        pinHash: null,
        qual: 'M.Sc. Nursing (Anatomy & Physiology)',
        email: 'kalaivani.r@sttheresanursing.edu.in',
      },
      {
        id: 'tch-3',
        userId: 'usr-tch-3',
        name: 'Mr. Vigneshwaran S',
        phone: '9840000003',
        roleId: 'role-fac',
        status: 'PENDING_PIN',
        pinHash: null,
        qual: 'B.Sc. Nursing, M.A. Psychology',
        email: 'vignesh.s@sttheresanursing.edu.in',
      },
      {
        id: 'tch-4',
        userId: 'usr-tch-4',
        name: 'Dr. Meera Devi N',
        phone: '9840000004',
        roleId: 'role-cc',
        status: 'ACTIVE',
        pinHash: defaultDemoPinHash,
        qual: 'Ph.D. Nursing, M.Sc. (OBG)',
        email: 'meera.devi@sttheresanursing.edu.in',
      },
    ];

    for (const t of teachers) {
      stmts.push(
        env.DB.prepare(
          "INSERT OR IGNORE INTO users (id, phone, user_type, pin_hash, status, failed_attempts, is_active, last_login_at, created_at, created_by) VALUES (?, ?, 'TEACHER', ?, ?, 0, 1, ?, ?, 'usr-admin-1')"
        ).bind(t.userId, t.phone, t.pinHash, t.status, t.status === 'ACTIVE' ? hoursAgo(5) : null, daysAgo(14))
      );
      stmts.push(
        env.DB.prepare(
          'INSERT OR IGNORE INTO teachers (id, user_id, name, role_label_id, qualification, email, updated_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        ).bind(t.id, t.userId, t.name, t.roleId, t.qual, t.email, daysAgo(3), daysAgo(14))
      );
    }

    // 6. 30 Students + Marks
    const rand = seededRandom(202601);
    let markIdx = 1;

    for (let i = 0; i < 30; i++) {
      const num = i + 1;
      const pad = String(num).padStart(3, '0');
      const userId = `usr-stu-${num}`;
      const stuId = `stu-${num}`;
      const phone = `98410${String(10000 + num).slice(-5)}`;
      const parentPhone = `94430${String(20000 + num).slice(-5)}`;

      let status = 'ACTIVE';
      let failed = 0;
      let lockedAt: string | null = null;
      let pinHash: string | null = defaultDemoPinHash;
      if (num === 29) {
        status = 'PENDING_PIN';
        pinHash = null;
      } else if (num === 30) {
        status = 'LOCKED';
        failed = 3;
        lockedAt = hoursAgo(3);
      }

      stmts.push(
        env.DB.prepare(
          "INSERT OR IGNORE INTO users (id, phone, user_type, pin_hash, status, failed_attempts, locked_at, is_active, last_login_at, created_at, created_by) VALUES (?, ?, 'STUDENT', ?, ?, ?, ?, 1, ?, ?, 'usr-admin-1')"
        ).bind(
          userId,
          phone,
          pinHash,
          status,
          failed,
          lockedAt,
          status === 'ACTIVE' ? hoursAgo(10 + (num % 24)) : null,
          daysAgo(20)
        )
      );

      stmts.push(
        env.DB.prepare(
          "INSERT OR IGNORE INTO students (id, user_id, roll_number, registration_number, name, parent_phone, program, year, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, 'BSc Nursing', 1, ?, 'usr-admin-1')"
        ).bind(stuId, userId, `BN26-${pad}`, `TNNMC26${pad}`, STUDENT_NAMES[i], parentPhone, daysAgo(20))
      );

      for (const [examId] of exams) {
        if (examId === 'exam-model' && num > 25) continue;
        for (const [subId] of subjects) {
          const r = rand();
          const isAbsent = r < 0.06 ? 1 : 0;
          const rawMark = isAbsent ? null : Math.round((22 + rand() * 52) * 2) / 2;
          const val = rawMark !== null ? Math.min(75, Math.max(20, rawMark)) : null;
          stmts.push(
            env.DB.prepare(
              "INSERT OR IGNORE INTO marks (id, student_id, subject_id, exam_id, marks_obtained, is_absent, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'usr-tch-4', ?)"
            ).bind(`mrk-${markIdx++}`, stuId, subId, examId, val, isAbsent, examId === 'exam-model' ? hoursAgo(6) : daysAgo(5))
          );
        }
      }
    }

    // 7. Sample Logs
    stmts.push(
      env.DB.prepare(
        "INSERT OR IGNORE INTO upload_logs (id, upload_type, uploaded_by, uploaded_at, file_name, year, exam_id, rows_total, rows_added, rows_updated, rows_failed, result_summary) VALUES ('upl-1', 'STUDENTS', 'usr-admin-1', ?, 'bsc_nursing_1st_year_2026.xlsx', 1, NULL, 30, 30, 0, 0, '[]')"
      ).bind(daysAgo(15)),
      env.DB.prepare(
        "INSERT OR IGNORE INTO upload_logs (id, upload_type, uploaded_by, uploaded_at, file_name, year, exam_id, rows_total, rows_added, rows_updated, rows_failed, result_summary) VALUES ('upl-2', 'MARKS', 'usr-tch-4', ?, 'marks_year1_model_exam.xlsx', 1, 'exam-model', 25, 98, 2, 0, '[]')"
      ).bind(hoursAgo(6)),
      env.DB.prepare(
        "INSERT OR IGNORE INTO login_logs (id, phone_attempted, user_id, user_type, result, ip, user_agent, created_at) VALUES ('log-1', ?, 'usr-admin-1', 'ADMIN', 'SUCCESS', '103.48.198.12', 'Chrome Mobile', ?)"
      ).bind(adminPhone, hoursAgo(2)),
      env.DB.prepare(
        "INSERT OR IGNORE INTO login_logs (id, phone_attempted, user_id, user_type, result, ip, user_agent, created_at) VALUES ('log-2', '9841010030', 'usr-stu-30', 'STUDENT', 'FAIL_LOCKED', '49.37.211.84', 'Safari iOS', ?)"
      ).bind(hoursAgo(3)),
      env.DB.prepare(
        "INSERT OR IGNORE INTO admin_action_logs (id, admin_id, action, target_user_id, target_name, created_at, details) VALUES ('aal-1', 'usr-admin-1', 'TEACHER_CREATED', 'usr-tch-1', 'Prof. Theresa Mary J', ?, '{\"roleLabel\":\"Class Coordinator\"}')"
      ).bind(daysAgo(14)),
      // 8. Sample Notices
      env.DB.prepare(
        "INSERT OR IGNORE INTO notices (id, title, message, link, attachment_url, attachment_type, attachment_name, attachment_r2_key, audience_type, audience_year, is_urgent, is_pinned, expires_at, created_by, created_at, updated_at, deleted_at) VALUES ('ntc-1', 'RGUHS Theory & Practical Exam Schedule', 'All BSc Nursing students are informed that the upcoming university examination timetable has been released. Please verify your registration numbers with the class coordinator before Friday.', 'https://www.rguhs.ac.in', NULL, NULL, NULL, NULL, 'EVERYONE', NULL, 0, 1, NULL, 'usr-admin-1', ?, ?, NULL)"
      ).bind(daysAgo(2), daysAgo(2)),
      env.DB.prepare(
        "INSERT OR IGNORE INTO notices (id, title, message, link, attachment_url, attachment_type, attachment_name, attachment_r2_key, audience_type, audience_year, is_urgent, is_pinned, expires_at, created_by, created_at, updated_at, deleted_at) VALUES ('ntc-2', '1st Year Anatomy Lab Record Submission', 'Submit completed Anatomy & Physiology practical records in Lab 2 by tomorrow 4:00 PM. Attendance is mandatory for signature verification.', NULL, NULL, NULL, NULL, NULL, 'YEAR', 1, 1, 0, NULL, 'usr-tch-4', ?, ?, NULL)"
      ).bind(hoursAgo(5), hoursAgo(5))
    );
  }

  // D1 batch executes atomically; chunk into batches of 80 statements for safety
  for (let i = 0; i < stmts.length; i += 80) {
    await env.DB.batch(stmts.slice(i, i + 80));
  }

  seededInIsolate = true;
}
