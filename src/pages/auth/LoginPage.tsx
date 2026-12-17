import { isExistingPin, isNewPin } from '../../../shared/pin';
import React, { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Lock, Phone, ShieldCheck } from 'lucide-react';
import { api, ApiError } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { PinInput } from '../../components/ui/PinInput';
import { CollegeBanner } from '../../components/common/CollegeBanner';
import { TrustworkSupport } from '../../components/common/TrustworkSupport';
import { formatPhoneDisplay, isValidIndianPhone, normalizeIndianPhone } from '../../utils/phone';

type LoginStep = 'PHONE' | 'ENTER_PIN' | 'SET_PIN' | 'REPLACE_TEMPORARY_PIN' | 'LOCKED';

export function LoginPage() {
  const navigate = useNavigate();
  const { setSession } = useAuth();
  const { showToast } = useToast();

  const [step, setStep] = useState<LoginStep>('PHONE');
  const [phoneInput, setPhoneInput] = useState('');
  const [normalizedPhone, setNormalizedPhone] = useState('');
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const temporaryPin = useRef('');
  const [error, setError] = useState('');
  const loginInFlight = useRef(false);
  const [loading, setLoading] = useState(false);
  const [lockedUserType, setLockedUserType] = useState<'ADMIN' | 'TEACHER' | 'STUDENT' | null>(null);

  const routeAfterLogin = (userType: 'ADMIN' | 'TEACHER' | 'STUDENT') => {
    if (userType === 'ADMIN') navigate('/admin', { replace: true });
    else if (userType === 'TEACHER') navigate('/teacher', { replace: true });
    else navigate('/student/marks', { replace: true });
  };

  const handleCheckPhone = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const norm = normalizeIndianPhone(phoneInput);
    if (!isValidIndianPhone(norm)) {
      setError('Enter a valid 10-digit Indian mobile number.');
      return;
    }

    setLoading(true);
    try {
      const res = await api.checkPhone(norm);
      setLockedUserType(res.userType ?? null);
      setNormalizedPhone(norm);
      setPin('');
      setConfirmPin('');

      if (res.status === 'NOT_FOUND') {
        setError('Phone number not registered. Contact your college admin.');
        return;
      }
      if (res.status === 'LOCKED') {
        setStep('LOCKED');
        return;
      }
      if (res.status === 'PENDING_PIN') {
        if (res.userType === 'ADMIN') {
          setError('Contact Super Admin for a temporary PIN.');
          return;
        }
        setStep('SET_PIN');
        return;
      }
      setStep('ENTER_PIN');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to verify phone number.');
    } finally {
      setLoading(false);
    }
  };

  const handleSetPin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!isNewPin(pin)) {
      setError('Enter a 6-digit numeric PIN.');
      return;
    }
    if (pin !== confirmPin) {
      setError('PINs do not match. Please re-enter.');
      return;
    }

    setLoading(true);
    try {
      const session = step === 'REPLACE_TEMPORARY_PIN'
        ? await api.login(normalizedPhone, temporaryPin.current, pin)
        : await api.setPin(normalizedPhone, pin);
      temporaryPin.current = '';
      setSession(session);
      showToast('PIN set successfully. Welcome!');
      routeAfterLogin(session.userType);
    } catch (err) {
      if (err instanceof ApiError && ['WRONG_PIN', 'LOCKED', 'NOT_FOUND', 'PIN_SETUP_CHANGED'].includes(err.code ?? '')) {
        temporaryPin.current = '';
        setPin('');
        setConfirmPin('');
        setStep(err.code === 'LOCKED' ? 'LOCKED' : 'PHONE');
      }
      setError(err instanceof ApiError ? err.message : 'Failed to set PIN.');
    } finally {
      setLoading(false);
    }
  };

  const submitLogin = async (pinValue: string) => {
    if (loginInFlight.current) return;
    setError('');
    if (!isExistingPin(pinValue)) {
      setError('Enter your 4- or 6-digit PIN.');
      return;
    }

    loginInFlight.current = true;
    setLoading(true);
    try {
      const session = await api.login(normalizedPhone, pinValue);
      setSession(session);
      routeAfterLogin(session.userType);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'PIN_CHANGE_REQUIRED') {
        temporaryPin.current = pinValue;
        setPin('');
        setConfirmPin('');
        setStep('REPLACE_TEMPORARY_PIN');
        return;
      }
      if (err instanceof ApiError && err.code === 'LOCKED') {
        setStep('LOCKED');
        setPin('');
        return;
      }
      setError(err instanceof ApiError ? err.message : 'Login failed.');
      setPin('');
    } finally {
      loginInFlight.current = false;
      setLoading(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitLogin(pin);
  };

  const handleEnterPinChange = (nextPin: string) => {
    setPin(nextPin);
    if (error) setError('');
    if (isNewPin(nextPin)) void submitLogin(nextPin);
  };

  const handleBackToPhone = () => {
    temporaryPin.current = '';
    setStep('PHONE');
    setPin('');
    setConfirmPin('');
    setError('');
  };

  return (
    <div className="relative flex min-h-[100svh] flex-col items-center justify-center bg-slate-50 px-4 py-3 sm:py-6">
      <div className="fixed right-3 top-3 z-50"><TrustworkSupport /></div>
      <div className="w-full max-w-md space-y-3 sm:space-y-4">
        <CollegeBanner />

        {/* Auth Card */}
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
          {step === 'PHONE' && (
            <form onSubmit={(e) => void handleCheckPhone(e)} className="space-y-5">
              <div className="flex items-center gap-3 rounded-xl bg-teal-50 px-4 py-3.5">
                <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-white text-teal-700 ring-1 ring-teal-100">
                  <ShieldCheck aria-hidden="true" className="size-5" />
                </div>
                <div>
                  <h1 className="text-xl font-bold tracking-tight text-slate-900">Sign in</h1>
                  <p className="mt-0.5 text-sm leading-snug text-slate-600">Use your registered mobile number.</p>
                </div>
              </div>

              <Input
                label="Mobile number"
                type="tel"
                inputMode="numeric"
                autoComplete="tel"
                autoFocus
                leftAddon={<Phone className="h-4 w-4" />}
                maxLength={16}
                value={phoneInput}
                onChange={(e) => {
                  const raw = e.target.value;
                  const digits = raw.replace(/\D/g, '');
                  if (digits.length <= 10 || (digits.length === 12 && digits.startsWith('91')) || (digits.length === 11 && digits.startsWith('0'))) {
                    setPhoneInput(raw);
                  }
                }}
                error={error}
              />

              <Button type="submit" fullWidth loading={loading}>
                <span className="inline-flex items-center gap-2">
                  Continue <ArrowRight aria-hidden="true" className="size-4" />
                </span>
              </Button>
            </form>
          )}

          {(step === 'SET_PIN' || step === 'REPLACE_TEMPORARY_PIN') && (
            <form onSubmit={(e) => void handleSetPin(e)} className="space-y-4">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleBackToPhone}
                  className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50"
                  aria-label="Change phone number"
                >
                  <ArrowLeft className="h-4 w-4" />
                </button>
                <div>
                  <h2 className="text-base font-bold text-slate-900">Set Your 6-Digit PIN</h2>
                  <p className="text-xs text-slate-500 tabular-nums">
                    {step === 'REPLACE_TEMPORARY_PIN' ? 'Replace the temporary PIN for' : 'First-time setup for'} {formatPhoneDisplay(normalizedPhone)}
                  </p>
                </div>
              </div>

              <div className="rounded-xl border border-teal-200 bg-teal-50/70 px-3 py-2 text-xs text-teal-900">
                Choose a 6-digit numeric PIN you can remember. You will use this PIN to sign in next time.
              </div>

              <PinInput
                label="New 6-Digit PIN"
                value={pin}
                onChange={setPin}
                idPrefix="set-pin"
                autoFocus
              />

              <PinInput
                label="Confirm 6-Digit PIN"
                value={confirmPin}
                onChange={setConfirmPin}
                idPrefix="confirm-pin"
              />

              {error && (
                <p className="rounded-xl bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">{error}</p>
              )}

              <Button type="submit" fullWidth loading={loading} leftIcon={<ShieldCheck className="h-4 w-4" />}>
                Set PIN &amp; Sign In
              </Button>
            </form>
          )}

          {step === 'ENTER_PIN' && (
            <form onSubmit={(e) => void handleLogin(e)} className="space-y-4">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleBackToPhone}
                  className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50"
                  aria-label="Change phone number"
                >
                  <ArrowLeft className="h-4 w-4" />
                </button>
                <div>
                  <h2 className="text-base font-bold text-slate-900">Enter Your PIN</h2>
                  <p className="text-xs text-slate-500 tabular-nums">
                    Signing in as {formatPhoneDisplay(normalizedPhone)}
                  </p>
                </div>
              </div>

              <PinInput
                label="PIN (6 digits)"
                value={pin}
                onChange={handleEnterPinChange}
                idPrefix="login-pin"
                autoFocus
                disabled={loading}
                error={error}
              />

              <Button type="submit" fullWidth loading={loading}>
                {loading ? 'Signing In...' : 'Sign In'}
              </Button>
            </form>
          )}

          {step === 'LOCKED' && (
            <div className="space-y-4 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-100 text-rose-700">
                <Lock className="h-6 w-6" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">Account Locked</h2>
                <p className="mt-1 text-sm text-slate-600">
                  Your account is locked. {lockedUserType === 'ADMIN'
                    ? 'Contact the Super Admin to unlock your account.'
                    : 'Contact your College Admin to unlock your account.'}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
                <p className="font-semibold text-slate-800">Account support</p>
                <p className="mt-0.5">{lockedUserType === 'ADMIN' ? 'Super Admin' : 'College Admin'}</p>
              </div>
              <Button variant="outline" fullWidth onClick={handleBackToPhone}>
                Try Another Phone Number
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
