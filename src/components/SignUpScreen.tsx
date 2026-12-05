import React, { useState, useEffect } from 'react';
import { ASSETS } from '../data/mockData';
import { validatePhoneNumber } from '../utils/phoneValidator';
import { validateEmail } from '../utils/emailValidator';
import { useAuth } from '../context/AuthContext';
import { Icon } from './common/Icon';
import { clearPendingReferral, getPendingReferral, parseReferralCode, setPendingReferral } from '../utils/referral';
import { FEATURES } from '../config/features';
import { RESEND_WAIT_SECONDS, codeBoxCount, formatCountdown, formatSentTime, wrongCodeMessage } from '../utils/loginCode';
import { WRONG_CODE_MESSAGE } from '../utils/authErrors';
import { useGoogleSignInAvailable } from '../hooks/useGoogleSignInAvailable';
import { GoogleSignInButton } from './GoogleSignInButton';

interface SignUpScreenProps {
  /** A sentence to show on the first step, e.g. when coming back from a failed Google sign-in. */
  initialError?: string | null;
  /** Called once the driver is fully signed in — for a returning driver this fires right after OTP verification; for a new driver, after they complete their profile. */
  onComplete: () => void;
  onCancel?: () => void;
  /** Offered when the driver is stuck on the compulsory profile step and wants a different account. */
  onSignOut?: () => void;
}

/**
 * Unified sign-in/sign-up: email + one-time code (Supabase Auth). There is no
 * separate "login" flow anymore — signInWithOtp transparently creates the
 * account on first verification, so the exact same two steps serve both a
 * new driver and a returning one. A brand-new driver additionally sees a
 * short "complete your profile" step; a returning driver skips straight in.
 */
export const SignUpScreen: React.FC<SignUpScreenProps> = ({ onComplete, onCancel, onSignOut, initialError }) => {
  const { sendLoginCode, verifyLoginCode, signInWithGoogle, providerName, updateProfile, driverProfile, needsPhone } = useAuth();
  const googleAvailable = useGoogleSignInAvailable();
  const [isOpeningGoogle, setIsOpeningGoogle] = useState(false);
  const [googleError, setGoogleError] = useState<string | null>(initialError ?? null);

  // A signed-in driver with no phone number lands straight on the profile step (it is
  // compulsory). One who already has a name only needs to add the number, so we ask for
  // just that and never overwrite the rest of their saved profile.
  const [resuming] = useState(needsPhone);
  const [phoneOnly] = useState(needsPhone && !!driverProfile.name.trim());
  const [step, setStep] = useState<1 | 2 | 3>(needsPhone ? 3 : 1);

  // Step 1: identity
  const [email, setEmail] = useState('');
  const [emailError, setEmailError] = useState<string | null>(null);
  const [isSendingCode, setIsSendingCode] = useState(false);

  // Step 2: verification code
  const [userCodeInput, setUserCodeInput] = useState('');
  const [codeError, setCodeError] = useState<string | null>(null);
  const [isVerifyingCode, setIsVerifyingCode] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  // The address the last code went to, so going back and forward does not send (and cancel) another one.
  const [codeSentTo, setCodeSentTo] = useState('');
  // When the working code was sent: only that email's code is accepted, so the screen names it by time.
  const [codeSentAt, setCodeSentAt] = useState<Date | null>(null);

  // Step 3: profile completion (new drivers only)
  const [fullName, setFullName] = useState(driverProfile.name || providerName);
  const [phone, setPhone] = useState('');
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [city, setCity] = useState('Abuja FCT');
  const [vehicleMake, setVehicleMake] = useState('Toyota Camry');
  const [vehicleYear, setVehicleYear] = useState('2018');
  const [vehicleType, setVehicleType] = useState<'private' | 'taxi' | 'keke' | 'truck'>('private');
  const [cngStatus, setCngStatus] = useState<'installed' | 'planning' | 'interested'>('installed');
  const [tankSize, setTankSize] = useState('15kg');
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  // Optional invite code (from a friend's link it is already filled in).
  const [inviteCode, setInviteCode] = useState(() => getPendingReferral() ?? '');
  const [showInvite, setShowInvite] = useState(() => !!getPendingReferral());
  const [inviteError, setInviteError] = useState<string | null>(null);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setInterval(() => setResendCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearInterval(timer);
  }, [resendCooldown]);

  const handleStep1Submit = async () => {
    const emailValidation = validateEmail(email);
    if (!emailValidation.isValid) {
      setEmailError(emailValidation.error || 'Please enter a valid email address.');
      return;
    }
    const phoneValidation = validatePhoneNumber(phone);
    if (!phoneValidation.isValid) {
      setPhoneError(phoneValidation.error || 'Please enter a valid Nigerian phone number.');
      return;
    }

    setEmailError(null);
    setPhoneError(null);
    if (resendCooldown > 0 && codeSentTo === emailValidation.normalized) {
      setStep(2);
      return;
    }
    setIsSendingCode(true);
    const res = await sendLoginCode(emailValidation.normalized || email);
    setIsSendingCode(false);

    if (!res.success) {
      setEmailError(res.error || 'Failed to send verification email.');
      return;
    }

    setResendCooldown(RESEND_WAIT_SECONDS);
    setCodeSentTo(emailValidation.normalized || email);
    setCodeSentAt(new Date());
    setUserCodeInput('');
    setCodeError(null);
    setStep(2);
  };

  const handleStep2Submit = async () => {
    // Supabase's email OTP length is a project-level setting (6-10 digits,
    // 6 by default) — don't hard-code an exact length here, or a project
    // configured for e.g. 8 digits would have every code rejected client-side
    // before it ever reached verifyOtp.
    if (userCodeInput.trim().length < 6) {
      setCodeError('Please enter the verification code from your email.');
      return;
    }

    setIsVerifyingCode(true);
    setCodeError(null);
    const emailValidation = validateEmail(email);
    const res = await verifyLoginCode(emailValidation.normalized || email, userCodeInput.trim());
    setIsVerifyingCode(false);

    if (!res.success) {
      setCodeError(res.error === WRONG_CODE_MESSAGE ? wrongCodeMessage(codeSentAt) : res.error || 'Verification failed. Please check your code.');
      return;
    }

    if (res.isNewDriver) {
      setStep(3);
    } else {
      onComplete();
    }
  };

  const handleGoogle = async () => {
    setGoogleError(null);
    setIsOpeningGoogle(true);
    const res = await signInWithGoogle();
    // On success the browser is already leaving for Google.
    if (!res.success) {
      setIsOpeningGoogle(false);
      setGoogleError(res.error || "Google sign-in didn't work. Use your email below instead.");
    }
  };

  const handleResendCode = async () => {
    if (resendCooldown > 0) return;
    const emailValidation = validateEmail(email);
    setIsSendingCode(true);
    const res = await sendLoginCode(emailValidation.normalized || email);
    setIsSendingCode(false);

    if (!res.success) {
      setCodeError(res.error || 'Failed to resend code.');
      return;
    }
    setResendCooldown(RESEND_WAIT_SECONDS);
    setCodeSentAt(new Date());
    setUserCodeInput('');
    setCodeError(null);
  };

  const handleStep3Submit = async () => {
    const phoneValidation = validatePhoneNumber(phone);
    if (!phoneValidation.isValid) {
      setPhoneError(phoneValidation.error || 'Please enter a valid Nigerian phone number (0 + 10 digits, e.g. 0803 123 4567)');
      return;
    }

    // Keep the invite code for the app to claim once the profile is saved.
    if (!phoneOnly && FEATURES.ENABLE_REFERRALS) {
      const typed = inviteCode.trim();
      if (typed) {
        if (!parseReferralCode(typed)) {
          setShowInvite(true);
          setInviteError('Invite codes are 4–12 letters and numbers, like K7M2QX.');
          return;
        }
        setPendingReferral(typed);
      } else {
        clearPendingReferral();
      }
    }

    setIsSavingProfile(true);
    if (phoneOnly) {
      await updateProfile({ phone: phoneValidation.formatted || phone.trim() });
      setIsSavingProfile(false);
      onComplete();
      return;
    }
    await updateProfile({
      name: fullName.trim() || 'CNG Driver',
      phone: phoneValidation.formatted || phone.trim(),
      vehicle: `${vehicleYear} ${vehicleMake}`,
      cngKit:
        cngStatus === 'installed'
          ? `${tankSize} cylinder, installed`
          : cngStatus === 'planning'
          ? 'Planning to convert soon'
          : 'Interested in Pi-CNG conversion grant',
      cngInstalledDate: cngStatus === 'installed' ? 'Recently Installed' : 'Planning',
      monthlySavings: cngStatus === 'installed' ? 78500 : 0,
      reportsCount: 0,
      reputationScore: 5.0,
      communityPoints: 100,
      state: city.includes('Lagos') ? 'Lagos' : city.includes('Edo') ? 'Edo' : city.includes('Oyo') ? 'Oyo' : city.includes('Rivers') ? 'Rivers' : city.includes('Kano') ? 'Kano' : 'Abuja FCT',
    });
    setIsSavingProfile(false);
    onComplete();
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (step === 1) handleStep1Submit();
    else if (step === 2) handleStep2Submit();
    else handleStep3Submit();
  };

  const isBusy = isSendingCode || isVerifyingCode || isSavingProfile;

  const codeBoxes = codeBoxCount(userCodeInput.length);
  const fmtCooldown = formatCountdown(resendCooldown);

  return (
    // data-theme="light": same reasoning as the other rebuilt screens — the handoff has no
    // dark-mode values yet.
    <div data-theme="light" className="min-h-[100dvh] bg-rd-bg text-rd-ink flex flex-col p-6 pt-[max(env(safe-area-inset-top,0px),1.75rem)] max-w-xl mx-auto animate-fade-in">
      {/* Top bar: back / step */}
      <div className="flex items-center gap-3.5 min-h-[44px]">
        {step === 2 ? (
          <button type="button" onClick={() => setStep(1)} aria-label="Back" className="w-11 h-11 rounded-full bg-white flex items-center justify-center text-rd-ink -ml-1 shadow-[0_2px_8px_rgba(20,32,26,0.06)]">
            <span aria-hidden="true" className="material-symbols-outlined text-[20px]">arrow_back</span>
          </button>
        ) : onCancel ? (
          <button type="button" onClick={onCancel} aria-label="Close" className="w-11 h-11 rounded-full bg-white flex items-center justify-center text-rd-ink -ml-1 shadow-[0_2px_8px_rgba(20,32,26,0.06)]">
            <span aria-hidden="true" className="material-symbols-outlined text-[20px]">close</span>
          </button>
        ) : null}
        <span className="text-micro font-semibold text-rd-text-tertiary">
          {step === 3 ? (phoneOnly ? 'One last step' : 'Almost there') : `Step ${step} of 2`}
        </span>
      </div>

      <h1 className="font-geist text-[1.625rem] font-bold text-rd-ink tracking-tight mt-6">
        {step === 1 ? 'Sign in or sign up' : step === 2 ? 'Enter your code' : phoneOnly ? 'Add your phone number' : 'Complete your profile'}
      </h1>
      {step === 1 && (
        <p className="text-caption text-rd-text-tertiary leading-relaxed mt-2">
          {googleAvailable ? 'Use Google, or we\u2019ll email you a code.' : 'We\u2019ll email you a code.'} No password needed.
        </p>
      )}
      {step === 2 && (
        <p className="text-caption text-rd-text-tertiary leading-relaxed mt-2">
          Sent to <strong className="text-rd-ink">{email}</strong>
          {codeSentAt && (
            <>
              {' '}at <strong className="text-rd-ink">{formatSentTime(codeSentAt)}</strong>
            </>
          )}
          . Use the code from that email only. If it isn&apos;t showing, pull down to refresh your email app and check Spam.
        </p>
      )}
      {step === 3 && (
        <p className="text-caption text-rd-text-tertiary leading-relaxed mt-2">
          {phoneOnly
            ? 'A phone number is required on every CNG-Connect account. It only takes a few seconds.'
            : "Just a few details so other drivers know who’s reporting. Your phone number is required."}
        </p>
      )}

      <div className="flex-1 flex flex-col mt-6">
        <form onSubmit={handleSubmit} className="flex flex-col gap-4 flex-1">
          {step === 1 && (
            <div>
              {googleAvailable && (
                <div className="mb-5">
                  <GoogleSignInButton busy={isOpeningGoogle} onClick={handleGoogle} />
                  <p className="mt-5 flex items-center gap-3 text-micro text-rd-text-tertiary">
                    <span aria-hidden="true" className="h-px flex-1 bg-rd-chip-grey" />
                    or use your email
                    <span aria-hidden="true" className="h-px flex-1 bg-rd-chip-grey" />
                  </p>
                </div>
              )}
              {googleError && (
                <p role="alert" className="mb-3 text-micro font-semibold text-status-red">
                  {googleError}
                </p>
              )}
              <div className={`flex items-center bg-white rounded-2xl px-4 h-14 transition-all ${
                emailError ? 'ring-2 ring-status-red/40' : 'focus-within:ring-2 focus-within:ring-primary/40'
              }`}>
                <span aria-hidden="true" className="material-symbols-outlined text-rd-text-tertiary text-[20px] mr-2.5">mail</span>
                <input
                  type="email"
                  aria-label="Email address"
                  required
                  autoComplete="email"
                  autoFocus
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (emailError) setEmailError(null);
                  }}
                  placeholder="Email address"
                  className="flex-1 bg-transparent text-caption font-medium text-rd-ink outline-none placeholder:text-rd-text-tertiary"
                />
              </div>
              {emailError && (
                <p className="text-micro font-medium text-status-red mt-2 flex items-center gap-1">
                  <span aria-hidden="true" className="material-symbols-outlined text-[15px]">error</span>
                  <span>{emailError}</span>
                </p>
              )}

              <div className={`flex items-center bg-white rounded-2xl px-4 h-14 mt-3 transition-all ${
                phoneError ? 'ring-2 ring-status-red/40' : 'focus-within:ring-2 focus-within:ring-primary/40'
              }`}>
                <span aria-hidden="true" className="material-symbols-outlined text-rd-text-tertiary text-[20px] mr-2.5">call</span>
                <input
                  id="signup-phone-step1"
                  aria-label="Phone number"
                  type="tel"
                  inputMode="tel"
                  required
                  autoComplete="tel"
                  value={phone}
                  onChange={(e) => {
                    setPhone(e.target.value);
                    if (phoneError) setPhoneError(null);
                  }}
                  placeholder="Phone number (required)"
                  className="flex-1 bg-transparent text-caption font-medium text-rd-ink outline-none placeholder:text-rd-text-tertiary"
                />
              </div>
              {phoneError ? (
                <p className="text-micro font-medium text-status-red mt-2 flex items-center gap-1">
                  <span aria-hidden="true" className="material-symbols-outlined text-[15px]">error</span>
                  <span>{phoneError}</span>
                </p>
              ) : (
                <p className="text-micro text-rd-text-tertiary mt-2">e.g. 0803 123 4567</p>
              )}
            </div>
          )}

          {step === 2 && (
            <div className="flex flex-col">
              <label className="relative block cursor-text">
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={10}
                  required
                  autoFocus
                  value={userCodeInput}
                  onChange={(e) => {
                    setUserCodeInput(e.target.value.replace(/\D/g, ''));
                    if (codeError) setCodeError(null);
                  }}
                  aria-label="Verification code"
                  className="absolute inset-0 w-full h-full opacity-0 cursor-text"
                />
                <div className="flex gap-2">
                  {Array.from({ length: codeBoxes }).map((_, i) => {
                    const ch = userCodeInput[i];
                    const isActive = i === userCodeInput.length;
                    return (
                      <div
                        key={i}
                        className={`flex-1 max-w-[46px] h-[62px] rounded-2xl flex items-center justify-center font-geist text-[1.375rem] font-bold text-rd-ink bg-white transition-all ${
                          isActive ? 'ring-2 ring-primary' : ''
                        }`}
                      >
                        {ch}
                      </div>
                    );
                  })}
                </div>
              </label>
              {codeError && (
                <p className="text-micro font-bold text-status-red mt-3 flex items-center gap-1">
                  <span aria-hidden="true" className="material-symbols-outlined text-[16px]">gpp_bad</span>
                  <span>{codeError}</span>
                </p>
              )}
              <div className="mt-5 flex items-center justify-between">
                <span className="text-micro text-rd-text-tertiary">Didn&apos;t get it?</span>
                <button
                  type="button"
                  onClick={handleResendCode}
                  disabled={resendCooldown > 0 || isSendingCode}
                  className={`font-geist-mono text-micro font-semibold px-3 py-1.5 rounded-full transition-colors ${
                    resendCooldown > 0 ? 'bg-rd-chip-grey text-rd-text-tertiary' : 'bg-rd-chip-grey text-primary'
                  }`}
                >
                  {resendCooldown > 0 ? `Resend in ${fmtCooldown}` : 'Resend code'}
                </button>
              </div>
            </div>
          )}

          {step === 3 && (
            <>
              {!phoneOnly && (
              <div>
                <label htmlFor="signup-full-name" className="block text-overline font-semibold text-rd-text-tertiary mb-1">Full Name</label>
                <div className="flex items-center bg-white border border-[#E3E6E4] rounded-2xl px-3.5 h-12 focus-within:ring-2 focus-within:ring-primary/30 focus-within:border-primary transition-all">
                  <span aria-hidden="true" className="material-symbols-outlined text-outline text-[20px] mr-2">person</span>
                  <input
                    id="signup-full-name"
                    type="text"
                    required
                    autoFocus
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="e.g. Tunde Adebayo"
                    className="flex-1 bg-transparent text-micro font-medium text-rd-ink outline-none"
                  />
                </div>
              </div>
              )}

              <div>
                <label htmlFor="signup-phone" className="block text-overline font-semibold text-rd-text-tertiary mb-1">
                  Phone number <span className="text-status-red">(required)</span>
                </label>
                <div className={`flex items-center bg-white border rounded-2xl px-3.5 h-12 transition-all ${
                  phoneError ? 'border-status-red ring-2 ring-status-red/20' : 'border-outline-variant focus-within:ring-2 focus-within:ring-primary/30 focus-within:border-primary'
                }`}>
                  <span aria-hidden="true" className="material-symbols-outlined text-outline text-[20px] mr-2">call</span>
                  <input
                    id="signup-phone"
                    type="tel"
                    inputMode="tel"
                    required
                    autoFocus={phoneOnly}
                    autoComplete="tel"
                    value={phone}
                    onChange={(e) => {
                      setPhone(e.target.value);
                      if (phoneError) setPhoneError(null);
                    }}
                    placeholder="0803 123 4567"
                    className="flex-1 bg-transparent text-micro font-medium text-rd-ink outline-none"
                  />
                </div>
                {phoneError ? (
                  <p className="text-overline font-medium text-status-red mt-1 flex items-center gap-1">
                    <span aria-hidden="true" className="material-symbols-outlined text-[15px]">error</span>
                    <span>{phoneError}</span>
                  </p>
                ) : (
                  <p className="text-overline text-outline mt-1">e.g. 0803 123 4567</p>
                )}
              </div>

              {!phoneOnly && (
                <>
                  {FEATURES.ENABLE_REFERRALS && (
                    <div>
                      {!showInvite ? (
                        <button
                          type="button"
                          onClick={() => setShowInvite(true)}
                          className="text-micro font-bold text-primary"
                        >
                          Have an invite code?
                        </button>
                      ) : (
                        <>
                          <label htmlFor="signup-invite" className="block text-overline font-semibold text-rd-text-tertiary mb-1">
                            Invite code <span className="text-outline font-medium">(optional)</span>
                          </label>
                          <div className={`flex items-center bg-white border rounded-2xl px-3.5 h-12 transition-all ${
                            inviteError ? 'border-status-red ring-2 ring-status-red/20' : 'border-outline-variant focus-within:ring-2 focus-within:ring-primary/30 focus-within:border-primary'
                          }`}>
                            <span aria-hidden="true" className="material-symbols-outlined text-outline text-[20px] mr-2">share</span>
                            <input
                              id="signup-invite"
                              type="text"
                              autoCapitalize="characters"
                              autoCorrect="off"
                              spellCheck={false}
                              maxLength={12}
                              value={inviteCode}
                              onChange={(e) => {
                                setInviteCode(e.target.value.toUpperCase());
                                if (inviteError) setInviteError(null);
                              }}
                              placeholder="e.g. K7M2QX"
                              className="flex-1 bg-transparent text-micro font-semibold tracking-widest text-rd-ink outline-none placeholder:font-medium placeholder:tracking-normal"
                            />
                          </div>
                          {inviteError && (
                            <p className="text-overline font-medium text-status-red mt-1">{inviteError}</p>
                          )}
                        </>
                      )}
                    </div>
                  )}


              <div>
                <label htmlFor="signup-primary-location-state" className="block text-overline font-semibold text-rd-text-tertiary mb-1">
                  Primary Location / State
                </label>
                <select id="signup-primary-location-state" aria-label="Primary Location / State"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="w-full bg-white border border-[#E3E6E4] rounded-2xl px-3.5 h-12 text-caption font-medium text-rd-ink outline-none focus:ring-2 focus:ring-primary/30"
                >
                  <option value="Abuja FCT">Abuja FCT</option>
                  <option value="Lagos State">Lagos State</option>
                  <option value="Edo State (Benin)">Edo State (Benin City)</option>
                  <option value="Oyo State (Ibadan)">Oyo State (Ibadan)</option>
                  <option value="Rivers State (PH)">Rivers State (Port Harcourt)</option>
                  <option value="Kano State">Kano State</option>
                </select>
              </div>

              <div>
                <label className="block text-overline font-bold text-rd-text-tertiary mb-2">Vehicle Category</label>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { id: 'private', icon: 'directions_car', label: 'Private Car', sub: 'Personal drive' },
                    { id: 'taxi', icon: 'local_taxi', label: 'Taxi / E-Hailing', sub: 'Uber / Bolt / InDrive' },
                    { id: 'keke', icon: 'electric_rickshaw', label: 'Keke / Minibus', sub: 'Commercial transit' },
                    { id: 'truck', icon: 'local_shipping', label: 'Heavy Truck / Bus', sub: 'Logistics' },
                  ].map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => setVehicleType(v.id as 'private' | 'taxi' | 'keke' | 'truck')}
                      className={`min-h-[78px] p-3 rounded-2xl text-left transition-all ${
                        vehicleType === v.id
                          ? 'bg-rd-ink text-white'
                          : 'bg-white text-rd-ink ring-1 ring-[#E3E6E4] hover:ring-rd-ink/30'
                      }`}
                    >
                      <p className="font-geist font-bold text-micro flex items-center gap-1.5"><Icon name={v.icon} size={18} className="shrink-0" />{v.label}</p>
                      <p className={`text-overline mt-0.5 ${vehicleType === v.id ? 'text-white/70' : 'text-rd-text-tertiary'}`}>{v.sub}</p>
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="signup-car-model" className="block text-overline font-bold text-rd-text-tertiary mb-1">Car Model</label>
                  <input id="signup-car-model"
                    type="text"
                    required
                    value={vehicleMake}
                    onChange={(e) => setVehicleMake(e.target.value)}
                    placeholder="e.g. Toyota Camry"
                    className="w-full bg-white border border-[#E3E6E4] rounded-2xl px-3.5 h-12 text-body font-bold text-rd-ink outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="signup-year" className="block text-overline font-bold text-rd-text-tertiary mb-1">Year</label>
                  <input id="signup-year"
                    type="text"
                    required
                    value={vehicleYear}
                    onChange={(e) => setVehicleYear(e.target.value)}
                    placeholder="2018"
                    className="w-full bg-white border border-[#E3E6E4] rounded-2xl px-3.5 h-12 text-body font-bold text-rd-ink outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-overline font-bold text-rd-text-tertiary mb-1.5">CNG Conversion Status</label>
                <div className="flex flex-col gap-2">
                  {[
                    { id: 'installed', icon: 'check_circle', label: 'CNG Kit Already Installed', desc: 'Active AutoCNG driver' },
                    { id: 'planning', icon: 'schedule', label: 'Planning to Convert Soon', desc: 'Looking for Pi-CNG conversion center' },
                    { id: 'interested', icon: 'radio_button_unchecked', label: 'Interested in Conversion Grant', desc: 'Exploring presidential subsidy' },
                  ].map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setCngStatus(st.id as 'installed' | 'planning' | 'interested')}
                      className={`min-h-[62px] p-3 rounded-2xl text-left transition-all ${
                        cngStatus === st.id
                          ? 'bg-white ring-2 ring-rd-ink'
                          : 'bg-white ring-1 ring-[#E3E6E4] hover:ring-rd-ink/30'
                      }`}
                    >
                      <p className="font-geist font-bold text-micro text-rd-ink flex items-center gap-1.5"><Icon name={st.icon} size={18} fill className="shrink-0" />{st.label}</p>
                      <p className="text-overline text-rd-text-tertiary">{st.desc}</p>
                    </button>
                  ))}
                </div>
              </div>

              {cngStatus === 'installed' && (
                <div>
                  <label htmlFor="signup-cng-cylinder-tank-size" className="block text-overline font-bold text-rd-text-tertiary mb-1">CNG Cylinder Tank Size</label>
                  <select id="signup-cng-cylinder-tank-size" aria-label="CNG Cylinder Tank Size"
                    value={tankSize}
                    onChange={(e) => setTankSize(e.target.value)}
                    className="w-full bg-white border border-[#E3E6E4] rounded-2xl px-3.5 h-12 text-body font-bold text-rd-ink outline-none"
                  >
                    <option value="12kg">12kg Cylinder</option>
                    <option value="15kg">15kg Cylinder (Standard Sedan)</option>
                    <option value="20kg">20kg Cylinder (SUV / Bus)</option>
                    <option value="60L Twin">60L Twin Tank System</option>
                  </select>
                </div>
              )}
              </>)}
            </>
          )}

          {/* Action button */}
          <div className="pt-2">
            <button
              type="submit"
              disabled={isBusy || (step === 2 && userCodeInput.trim().length < 6)}
              className="w-full h-14 bg-rd-ink text-white font-geist font-bold text-body rounded-full active:scale-[0.98] transition-transform flex items-center justify-center gap-2 disabled:opacity-35"
            >
              {isBusy ? (
                <div className="flex items-center gap-2">
                  <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  <span>{isSendingCode ? 'Sending code…' : isVerifyingCode ? 'Verifying…' : 'Saving…'}</span>
                </div>
              ) : (
                <span>{step === 1 ? 'Send code' : step === 2 ? 'Verify' : phoneOnly ? 'Save & continue' : 'Save and open map'}</span>
              )}
            </button>
            {resuming && onSignOut && (
              <button
                type="button"
                onClick={onSignOut}
                className="w-full mt-3 py-3 text-caption font-semibold text-rd-text-tertiary"
              >
                Use a different account
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
};
