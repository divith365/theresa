import { isExistingPin, isNewPin } from '../../../shared/pin';
import React, { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, ChevronDown, ChevronUp, Lock, Phone, RotateCcw, ShieldCheck } from 'lucide-react';
import { api, ApiError, resetMockDatabase } from '../../api/client';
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
  const [demoOpen, setDemoOpen] = useState(false);
  const [lockedUserType, setLockedUserType] = useState<'ADMIN' | 'TEACHER' | 'STUDENT' | null>(null);

  const routeAfterLogin = (userType: 'ADMIN' | 'TEACHER' | 'STUDENT') => {
    if (userType === 'ADMIN') navigate('/admin', { replace: true });
    else if (userType === 'TEACHER') navigate('/teacher', { replace: true });
    else navigate('/student/marks', { replace: true });
  };

  const handleCheckPhone = async (e?: React.FormEvent, overridePhone?: string) => {
    e?.preventDefault();
    setError('');
    const raw = overridePhone ?? phoneInput;
    const norm = normalizeIndianPhone(raw);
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

  const fillDemo = (demoPhone: string) => {
    setPhoneInput(demoPhone);
    setError('');
    void handleCheckPhone(undefined, demoPhone);
  };

  const handleResetDemo = () => {
    resetMockDatabase();
    setStep('PHONE');
    setPhoneInput('');
    setNormalizedPhone('');
    setPin('');
    setConfirmPin('');
    setError('');
    showToast('Demo data reset to initial POC seed.');
  };

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4 py-8">
      <div className="fixed right-3 top-3 z-50"><TrustworkSupport /></div>
      <div className="w-full max-w-md space-y-5">
        <CollegeBanner />

        {/* Auth Card */}
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          {step === 'PHONE' && (
            <form onSubmit={(e) => void handleCheckPhone(e)} className="space-y-4">
              <div>
                <h2 className="text-base font-bold text-slate-900">Sign In</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Enter your registered 10-digit mobile number to continue.
                </p>
              </div>

              <Input
                label="Mobile Number"
                type="tel"
                inputMode="numeric"
                autoComplete="tel"
                autoFocus
                leftAddon={<Phone className="h-4 w-4" />}
                placeholder="e.g. 98400 00004"
                value={phoneInput}
                onChange={(e) => setPhoneInput(e.target.value)}
                error={error}
                hint="Supports 10 digits, leading 0, or +91"
              />

              <Button type="submit" fullWidth loading={loading}>
                Continue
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

        {/* Collapsible POC Demo Switcher */}
        <div className="rounded-2xl border border-slate-200 bg-white">
          <button
            type="button"
            onClick={() => setDemoOpen((o) => !o)}
            className="flex min-h-[44px] w-full items-center justify-between px-4 py-2.5 text-xs font-semibold text-slate-600 hover:text-slate-900"
          >
            <span>POC Demo Accounts &amp; Test Numbers</span>
            {demoOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>

          {demoOpen && (
            <div className="space-y-2.5 border-t border-slate-100 px-4 py-3 text-xs">
              <p className="text-slate-500">
                Tap an account below to pre-fill. Active demo PINs are <code className="font-bold text-slate-800">123456</code>.
              </p>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => fillDemo('9000000001')}
                  className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-left hover:bg-teal-50"
                >
                  <div className="font-semibold text-slate-900">Admin (Active)</div>
                  <div className="text-[11px] text-slate-500 tabular-nums">9000000001 · PIN 123456</div>
                </button>
                <button
                  type="button"
                  onClick={() => fillDemo('9840000004')}
                  className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-left hover:bg-teal-50"
                >
                  <div className="font-semibold text-slate-900">Teacher (Active)</div>
                  <div className="text-[11px] text-slate-500 tabular-nums">9840000004 · PIN 123456</div>
                </button>
                <button
                  type="button"
                  onClick={() => fillDemo('9840000001')}
                  className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-left hover:bg-amber-50"
                >
                  <div className="font-semibold text-slate-900">Teacher (Pending PIN)</div>
                  <div className="text-[11px] text-slate-500 tabular-nums">9840000001 · First Login</div>
                </button>
                <button
                  type="button"
                  onClick={() => fillDemo('9841010001')}
                  className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-left hover:bg-teal-50"
                >
                  <div className="font-semibold text-slate-900">Student (Active)</div>
                  <div className="text-[11px] text-slate-500 tabular-nums">9841010001 · PIN 123456</div>
                </button>
                <button
                  type="button"
                  onClick={() => fillDemo('9841010029')}
                  className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-left hover:bg-amber-50"
                >
                  <div className="font-semibold text-slate-900">Student (Pending PIN)</div>
                  <div className="text-[11px] text-slate-500 tabular-nums">9841010029 · First Login</div>
                </button>
                <button
                  type="button"
                  onClick={() => fillDemo('9841010030')}
                  className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-left hover:bg-rose-50"
                >
                  <div className="font-semibold text-slate-900">Student (Locked)</div>
                  <div className="text-[11px] text-slate-500 tabular-nums">9841010030 · Locked State</div>
                </button>
              </div>

              {import.meta.env.VITE_USE_MOCK === 'true' && (
                <div className="flex justify-end pt-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={handleResetDemo}
                    leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
                  >
                    Reset Demo Data
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
