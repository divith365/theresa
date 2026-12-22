import { isValidEmail } from './email';

export interface StudentContactPatch {
  email?: string | null;
  emergencyContact?: string | null;
  address?: string | null;
}

export function hasStudentContactPatch(input: StudentContactPatch) {
  return input.email !== undefined || input.emergencyContact !== undefined || input.address !== undefined;
}

export function parseStudentContact(input: StudentContactPatch, normalizePhone: (value: string) => string):
  { contact: StudentContactPatch; error?: never } | { contact?: never; error: string } {
  const contact: StudentContactPatch = {};
  if (input.email !== undefined) {
    const email = typeof input.email === 'string' ? input.email.trim() : input.email;
    if (email !== null && (typeof email !== 'string' || (email !== '' && !isValidEmail(email)))) {
      return { error: 'Please enter a valid email address.' };
    }
    contact.email = email || null;
  }
  if (input.emergencyContact !== undefined) {
    const phone = typeof input.emergencyContact === 'string' ? input.emergencyContact.trim() : input.emergencyContact;
    const emergencyContact = phone && typeof phone === 'string' ? normalizePhone(phone) : null;
    if (phone !== null && (typeof phone !== 'string' || (phone !== '' && !/^[6-9]\d{9}$/.test(emergencyContact ?? '')))) {
      return { error: 'Emergency contact must be a valid 10-digit Indian mobile number.' };
    }
    contact.emergencyContact = emergencyContact;
  }
  if (input.address !== undefined) {
    const address = typeof input.address === 'string' ? input.address.trim() : input.address;
    if (address !== null && (typeof address !== 'string' || address.length > 300)) {
      return { error: 'Address must be 300 characters or fewer.' };
    }
    contact.address = address || null;
  }
  return { contact };
}
