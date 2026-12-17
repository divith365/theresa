import { isExistingPin, isNewPin } from '../../../shared/pin';
import React, { useState } from 'react';
import { api, ApiError } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { PinInput } from '../ui/PinInput';

export function ChangePinModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { showToast } = useToast();
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const resetForm = () => {
    setCurrentPin('');
    setNewPin('');
    setConfirmPin('');
    setError('');
  };

  const handleClose = () => {
    resetForm();
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!isExistingPin(currentPin)) {
      setError('Enter your current 4- or 6-digit PIN.');
      return;
    }
    if (!isNewPin(newPin)) {
      setError('New PIN must be 6 digits.');
      return;
    }
    if (newPin !== confirmPin) {
      setError('New PIN and confirmation do not match.');
      return;
    }
    setSubmitting(true);
    try {
      await api.changePin(currentPin, newPin);
      showToast('Your PIN has been updated.');
      handleClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to change PIN.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal open={open} onClose={handleClose} title="Change PIN" maxWidthClass="max-w-md">
      <form onSubmit={handleSubmit} className="space-y-4">
        <PinInput
          label="Current PIN"
          value={currentPin}
          onChange={setCurrentPin}
          idPrefix="chg-cur"
          autoFocus
        />
        <PinInput
          label="New 6-Digit PIN"
          value={newPin}
          onChange={setNewPin}
          idPrefix="chg-new"
        />
        <PinInput
          label="Confirm New PIN"
          value={confirmPin}
          onChange={setConfirmPin}
          idPrefix="chg-conf"
        />
        {error && <p className="rounded-xl bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">{error}</p>}
        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" onClick={handleClose}>
            Cancel
          </Button>
          <Button type="submit" loading={submitting}>
            Update PIN
          </Button>
        </div>
      </form>
    </Modal>
  );
}
