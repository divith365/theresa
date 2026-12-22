import type { HostelAllocation, HostelComponent } from '../../shared/hostelFees';
import type { FeeAccount, PassbookEntry, PassbookStudent } from '../../shared/feePassbook';

export type UserType = 'ADMIN' | 'TEACHER' | 'STUDENT';
export type RosterUserType = 'TEACHER' | 'STUDENT';
export type RosterSecurityAction = 'LOCK' | 'UNLOCK' | 'RESET_PIN';
export type RosterAccountAction = 'DEACTIVATE' | 'REACTIVATE' | 'PURGE';
export interface RosterAccount {
  id: string;
  name: string;
  phone: string;
  semester: number | null;
  rollNumber: string | null;
  roleLabelName?: string | null;
  dayScholar?: boolean;
}
export type AccountStatus = 'PENDING_PIN' | 'ACTIVE' | 'LOCKED';

export interface AuthSession {
  token: string;
  userId: string;
  userType: UserType;
  phone: string;
  name: string;
  status: AccountStatus;
  expiresAt: string;
  isSuperAdmin?: boolean;
}

export interface UserRecord {
  id: string;
  phone: string; // normalized 10-digit Indian mobile
  userType: UserType;
  pinHash: string | null;
  status: AccountStatus;
  failedAttempts: number;
  lockedAt: string | null;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  createdBy: string | null;
}

export interface RoleLabel {
  id: string;
  name: string;
  createdAt: string;
}

export interface TeacherProfile {
  birthday?: string | null;
  id: string;
  userId: string;
  name: string;
  phone: string;
  status: AccountStatus;
  failedAttempts: number;
  isActive: boolean;
  roleLabelId: string | null;
  roleLabelName: string | null;
  photoUrl: string | null;
  qualification: string | null;
  designation: string | null;
  joiningDate: string | null;
  emergencyContact: string | null;
  email: string | null;
  updatedAt: string;
  createdAt: string;
}

export interface StudentFeeSummaryBrief {
  collegeTotalFee: number | null;
  collegeReceived: number;
  collegePending: number | null;
  hostelMonthlyFee: number | null;
  hostelRates?: Record<HostelComponent, number | null>;
  hostelReceived: number;
  hostelAccounts?: Record<HostelComponent, { received: number; pending: number }>;
  pendingReceiptCount: number;
}

export interface StudentRecord {
  birthday?: string | null;
  photoUrl?: string | null;
  id: string;
  userId: string;
  rollNumber: string;
  registrationNumber: string | null;
  name: string;
  phone: string;
  parentPhone: string | null;
  address: string | null;
  emergencyContact: string | null;
  email: string | null;
  program: string;
  year: number; // Academic year used for fee settings
  semester?: number;
  dayScholar?: boolean;
  status: AccountStatus;
  failedAttempts: number;
  isActive: boolean;
  createdAt: string;
  createdBy: string | null;
  feeSummary?: StudentFeeSummaryBrief;
}

export interface CurriculumRow {
  semester: number;
  subject: string;
  maxMarks: number;
}

export interface Subject {
  semester?: number;
  maxMarks?: number | null;
  canDelete?: boolean;
  id: string;
  name: string;
  program: string;
  year: number;
  displayOrder: number;
}

export interface Exam {
  id: string;
  name: string;
  maxMarks: number;
  displayOrder: number;
}

export interface MarkEntry {
  id: string;
  studentId: string;
  subjectId: string;
  examId: string;
  marksObtained: number | null;
  isAbsent: boolean;
  updatedBy: string;
  updatedAt: string;
}

export interface UploadRowError {
  rowNumber: number;
  field: string;
  identifier?: string;
  reason: string;
}

export type UploadType = 'STUDENTS' | 'TEACHERS' | 'MARKS';

export interface UploadLog {
  id: string;
  uploadType: UploadType;
  uploadedBy: string;
  uploadedByName: string;
  uploadedAt: string;
  fileName: string;
  year: number | null;
  examId: string | null;
  examName: string | null;
  rowsTotal: number;
  rowsAdded: number;
  rowsUpdated: number;
  rowsFailed: number;
  resultSummary: UploadRowError[];
  marksUndoCount?: number | null;
  marksUndoneAt?: string | null;
}

export interface MarksUploadAudit {
  undoneAt: string | null;
  changes: {
    id: string;
    studentName: string;
    rollNumber: string | null;
    registrationNumber: string | null;
    subjectName: string;
    oldValue: number | null;
    newValue: number | null;
    oldAbsent: number;
    newAbsent: number;
  }[];
}

export interface MarksChangeLog {
  id: string;
  marksId: string;
  studentId: string;
  studentName: string;
  rollNumber: string;
  subjectId: string;
  subjectName: string;
  examId: string;
  examName: string;
  oldValue: number | null;
  newValue: number | null;
  oldAbsent: boolean;
  newAbsent: boolean;
  changedBy: string;
  changedByName: string;
  changedAt: string;
  source: 'UPLOAD' | 'MANUAL' | 'UNDO' | 'RESTORE';
}

export type LoginResult =
  | 'SUCCESS'
  | 'FAIL_WRONG_PIN'
  | 'FAIL_LOCKED'
  | 'FAIL_UNKNOWN_PHONE'
  | 'FAIL_DEACTIVATED'
  | 'PIN_SET'
  | 'PIN_CHANGED';

export interface LoginLog {
  id: string;
  phoneAttempted: string;
  userId: string | null;
  userName: string | null;
  userType: UserType | null;
  result: LoginResult;
  ip: string;
  userAgent: string;
  createdAt: string;
}

export interface AdminActionLog {
  id: string;
  adminId: string;
  adminName: string;
  action: string;
  targetUserId: string | null;
  targetName: string | null;
  createdAt: string;
  details: Record<string, unknown>;
}

export type StudentActivityCategory = 'FEE' | 'MARKS' | 'NOTICE' | 'PROFILE' | 'AUTH' | 'ACCOUNT';

export interface StudentActivityLog {
  id: string;
  studentId: string;
  studentUserId: string;
  rollNumber: string;
  studentName: string;
  studentYear: number;
  actorUserId: string;
  actorName: string;
  actorRole: UserType;
  category: StudentActivityCategory;
  action: string;
  summary: string;
  details: Record<string, unknown>;
  createdAt: string;
}

export interface AdminStats {
  totalStudents: number;
  totalTeachers: number;
  pendingPinCount: number;
  lockedCount: number;
  failedLogins24h: number;
  lastMarksUploadAt: string | null;
}

export interface LockedUserItem {
  userId: string;
  userType: UserType;
  name: string;
  phone: string;
  rollNumber?: string;
  roleLabelName?: string | null;
  failedAttempts: number;
  lockedAt: string | null;
}

export interface SuperAdminAccount {
  mustChangePin?: boolean;
  userId: string;
  phone: string;
  status: AccountStatus;
  failedAttempts: number;
  lockedAt: string | null;
}

export interface PaginatedResult<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface MarksGridRow {
  studentId: string;
  rollNumber: string;
  name: string;
  cells: Record<
    string,
    {
      marksObtained: number | null;
      isAbsent: boolean;
      updatedAt: string | null;
    }
  >;
}

export interface MarksGridResponse {
  year: number;
  exam: Exam;
  subjects: Subject[];
  rows: MarksGridRow[];
}

export interface StudentMarkCellEdit {
  studentId: string;
  subjectId: string;
  marksObtained: number | null;
  isAbsent: boolean;
}

// Bulk Preview DTOs
export interface TeacherBulkPreviewRow extends Partial<import('../../shared/teacherBulkUpdate').TeacherUpdateValues> {
  rowNumber: number;
  name: string;
  phone: string;
}

export interface TeacherBulkPreview {
  previewId: string;
  fileName: string;
  totalRows: number;
  validRows: TeacherBulkPreviewRow[];
  errors: UploadRowError[];
}

export interface StudentBulkPreviewRow {
  rowNumber: number;
  rollNumber: string;
  registrationNumber: string | null;
  name: string;
  phone: string;
  parentPhone: string | null;
}

export interface StudentBulkPreview {
  previewId: string;
  fileName: string;
  year: number;
  totalRows: number;
  validRows: StudentBulkPreviewRow[];
  errors: UploadRowError[];
}

export interface MarksPreviewChange {
  rowNumber: number;
  studentId: string;
  rollNumber: string;
  studentName: string;
  subjectId: string;
  subjectName: string;
  oldValue: number | null;
  oldAbsent: boolean;
  newValue: number | null;
  newAbsent: boolean;
  kind: 'NEW' | 'UPDATE';
}

export interface MarksBulkPreview {
  previewId: string;
  fileName: string;
  year: number;
  examId: string;
  examName: string;
  totalRows: number;
  newEntries: MarksPreviewChange[];
  updates: MarksPreviewChange[];
  unchangedCount: number;
  errors: UploadRowError[];
}

export interface BulkConfirmResult {
  uploadLogId: string;
  rowsTotal: number;
  rowsAdded: number;
  rowsUpdated: number;
  rowsFailed: number;
  errors: UploadRowError[];
}

export type NoticeAudienceType = 'EVERYONE' | 'ALL_STUDENTS' | 'ALL_TEACHERS' | 'YEAR';
export type NoticeAttachmentType = 'IMAGE' | 'PDF';

export interface NoticeRecord {
  id: string;
  title: string;
  message: string;
  link: string | null;
  attachmentUrl: string | null;
  attachmentType: NoticeAttachmentType | null;
  attachmentName: string | null;
  audienceType: NoticeAudienceType;
  audienceYear: number | null;
  isUrgent: boolean;
  isPinned: boolean;
  expiresAt: string | null;
  isExpired: boolean;
  createdBy: string;
  creatorName: string;
  creatorRole: string | null;
  createdAt: string;
  updatedAt: string;
  isRead: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canSeeReads: boolean;
  readCount?: number;
}

export interface NoticeReaderItem {
  userId: string;
  userType: 'STUDENT' | 'TEACHER';
  name: string;
  rollNumber: string | null;
  year: number | null;
  readAt?: string;
}

export interface NoticeReadsResponse {
  noticeId: string;
  totalTarget: number;
  readCount: number;
  unreadCount: number;
  readBy: Array<NoticeReaderItem & { readAt: string }>;
  unreadBy: NoticeReaderItem[];
}

export interface NoticePayload {
  title: string;
  message: string;
  link?: string | null;
  audienceType: NoticeAudienceType;
  audienceYear?: number | null;
  isUrgent?: boolean;
  isPinned?: boolean;
  expiresAt?: string | null;
  file?: File | null;
  removeAttachment?: boolean;
  notifyAgain?: boolean;
}

export type LeaveStatus = 'PENDING' | 'APPROVED' | 'DECLINED' | 'CANCELLED';

export interface LeaveBalance {
  allocatedDays: number;
  approvedUsedDays: number;
  pendingDays: number;
  availableDays: number;
}

export interface TeacherLeaveRecord {
  id: string;
  startDate: string;
  endDate: string;
  daysCount: number;
  reason: string | null;
  status: LeaveStatus;
  adminReason: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminLeaveRecord extends TeacherLeaveRecord {
  teacherId: string;
  userId: string;
  teacherName: string;
  teacherPhone: string;
  roleLabelName: string | null;
  allocatedDays: number;
  approvedUsedDays: number;
  availableDays: number;
}

export interface TeacherLeaveAllocation {
  teacherId: string;
  userId: string;
  name: string;
  phone: string;
  roleLabelName: string | null;
  allocatedDays: number;
  approvedUsedDays: number;
  pendingDays: number;
  availableDays: number;
}

export interface TodayLeaveItem {
  leaveId: string;
  teacherId: string;
  userId: string;
  teacherName: string;
  roleLabelName: string | null;
  startDate: string;
  endDate: string;
  daysCount: number;
}

export interface TodayLeaveResponse {
  today: string;
  items: TodayLeaveItem[];
}

export interface ModuleSettings {
  attendanceEnabled: boolean;
  leaveEnabled: boolean;
  allowWfh: boolean;
  teacherNotificationsEnabled: boolean;
  teacherRoleLabelsEnabled: boolean;
  studentAttendanceEnabled: boolean;
  feeManagementEnabled: boolean;
  studentFeeEnabled: boolean;
  studentNotificationsEnabled: boolean;
  accountLockControlsEnabled: boolean;
  marksEnabled: boolean;
  activeSemesters: number[];
  featureEntitlements: Record<ModuleFeatureKey, boolean>;
}

export type ModuleFeatureKey =
  | 'attendanceEnabled'
  | 'leaveEnabled'
  | 'allowWfh'
  | 'teacherNotificationsEnabled'
  | 'teacherRoleLabelsEnabled'
  | 'studentAttendanceEnabled'
  | 'feeManagementEnabled'
  | 'studentFeeEnabled'
  | 'studentNotificationsEnabled'
  | 'accountLockControlsEnabled'
  | 'marksEnabled';

export type AttendanceMode = 'CAMPUS' | 'WFH';

export interface AttendanceLocation {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface TeacherAttendanceRecord {
  id: string;
  teacherId: string;
  userId: string;
  attendanceDate: string;
  mode: AttendanceMode;
  punchInAt: string;
  punchInLat: number | null;
  punchInLng: number | null;
  punchInAccuracy: number | null;
  punchInLocationId: string | null;
  punchInLocationName: string | null;
  punchInDistanceM: number | null;
  punchOutAt: string | null;
  punchOutLat: number | null;
  punchOutLng: number | null;
  punchOutAccuracy: number | null;
  punchOutLocationId: string | null;
  punchOutLocationName: string | null;
  punchOutDistanceM: number | null;
  wfhNote: string | null;
}

export interface TeacherAttendanceState {
  todayDate: string;
  allowWfh: boolean;
  locations: AttendanceLocation[];
  todayRecord: TeacherAttendanceRecord | null;
  history: TeacherAttendanceRecord[];
}

export interface AdminTeacherAttendanceRow {
  teacherId: string;
  userId: string;
  name: string;
  phone: string;
  roleLabelName: string | null;
  onApprovedLeave: boolean;
  record: TeacherAttendanceRecord | null;
}

export interface AdminAttendanceResponse {
  date: string;
  allowWfh: boolean;
  locations: AttendanceLocation[];
  summary: {
    totalTeachers: number;
    campusCount: number;
    wfhCount: number;
    onLeaveCount: number;
    absentCount: number;
  };
  items: AdminTeacherAttendanceRow[];
}

export interface AdminAttendanceExportResponse {
  startDate: string;
  endDate: string;
  teachers: Array<{
    teacherId: string;
    name: string;
    phone: string;
    roleLabelName: string | null;
    campusDays: number;
    wfhDays: number;
    totalPunchedDays: number;
    missingPunchOutDays: number;
    approvedLeaveDaysInRange: number;
  }>;
  logs: Array<
    TeacherAttendanceRecord & {
      teacherName: string;
      teacherPhone: string;
      roleLabelName: string | null;
    }
  >;
}

export interface TeacherWfhPermission {
  teacherId: string;
  userId: string;
  name: string;
  phone: string;
  roleLabelName: string | null;
  allowWfh: boolean;
}

export type HolidayCategory = 'GOVT' | 'COLLEGE';

export interface CollegeHoliday {
  id: string;
  holidayDate: string;
  name: string;
  category: HolidayCategory;
  year: number;
  createdAt: string;
  updatedAt: string;
}

export interface HolidayListResponse {
  year: number;
  weeklyOffDays: number[];
  items: CollegeHoliday[];
}

export type FeeType = 'COLLEGE' | 'HOSTEL';
export type FeeReceiptStatus = 'PENDING' | 'RECEIVED' | 'REJECTED';

export interface StudentFeeReceipt {
  id: string;
  studentId: string;
  userId: string;
  feeType: FeeType;
  account?: FeeAccount | null;
  historical?: boolean;
  collegeYear?: number | null;
  semesterAtSubmission?: number | null;
  hostelMonth: string | null;
  paymentDate: string | null;
  receiptUrl: string;
  receiptType: NoticeAttachmentType;
  receiptName: string;
  studentComment: string | null;
  paidAmount: number | null;
  status: FeeReceiptStatus;
  receivedAmount: number | null;
  balanceAmount: number | null;
  receivedDate: string | null;
  adminComment: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
  hostelAllocations?: HostelAllocation[];
  officialReceiptNumber?: number | null;
  issuedAt?: string | null;
  canRemoveSubmission?: boolean;
}

export interface PaymentHistoryItem extends StudentFeeReceipt {
  studentName: string;
  rollNumber: string;
  semester: number;
  registrationNumber: string | null;
  phone: string;
  semesterAtSubmission: number | null;
  reviewedByName: string | null;
}

export interface StudentFeesResponse {
  student: PassbookStudent & {
    program: string;
    year: number;
  };
  items: StudentFeeReceipt[];
  entries: PassbookEntry[];
}
