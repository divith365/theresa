import { useId, useState } from 'react';
import { Camera, User } from 'lucide-react';
import { api } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { processProfilePhoto } from '../../utils/image';
import { ProfilePhoto } from './ProfilePhoto';

interface ProfilePhotoUploadProps {
  kind: 'teacher' | 'student';
  id: string;
  name: string;
  photoUrl?: string | null;
  onSaved: () => void;
  compact?: boolean;
}

export function ProfilePhotoUpload({ kind, id, name, photoUrl, onSaved, compact = false }: ProfilePhotoUploadProps) {
  const inputId = useId();
  const { showToast } = useToast();
  const [busy, setBusy] = useState(false);

  async function upload(file: File) {
    setBusy(true);
    try {
      const photo = await processProfilePhoto(file);
      await api.uploadProfilePhoto(kind, id, photo);
      onSaved();
      showToast('Profile photo saved.');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not save profile photo.', 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="shrink-0">
      <input id={inputId} type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} className="peer sr-only"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) void upload(file);
        }} />
      <label htmlFor={inputId}
        className="inline-flex cursor-pointer flex-col items-center gap-1 rounded-xl text-xs font-medium text-teal-700 peer-focus-visible:ring-2 peer-focus-visible:ring-teal-600 peer-disabled:cursor-wait">
        <span className={`relative flex items-center justify-center rounded-2xl bg-teal-100 text-teal-800 ${compact ? 'h-16 w-16 sm:h-20 sm:w-20' : 'h-20 w-20'}`}>
          {photoUrl ? <ProfilePhoto src={photoUrl} alt={name} className="h-full w-full rounded-2xl object-cover" />
            : <User className="h-8 w-8" aria-hidden="true" />}
          <Camera className="absolute bottom-1 right-1 z-10 h-6 w-6 rounded-full bg-white p-1 shadow" aria-hidden="true" />
        </span>
        <span aria-live="polite" className={compact ? 'max-w-16 text-center text-[10px] leading-tight sm:max-w-20 sm:text-xs' : undefined}>{busy ? 'Saving photo…' : photoUrl ? 'Change photo' : 'Upload photo'}</span>
      </label>
    </div>
  );
}
