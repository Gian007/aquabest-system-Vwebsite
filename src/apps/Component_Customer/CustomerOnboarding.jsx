import { useResendCooldown } from '../../hooks/useResendCooldown.js';
import { formatUserFacingSupabaseError } from '../../services/supabaseClient.js';
import { useEffect, useRef, useState } from 'react';
import {
  FiArrowLeft, FiArrowRight, FiCheckCircle, FiEdit2, FiEye, FiEyeOff, FiLock,
  FiMail, FiMapPin, FiPhone, FiRefreshCw, FiShield, FiUser, FiX
} from 'react-icons/fi';
import logo from '../../assets/AquaBest logo.png';
import ThemeToggle from '../../components/ThemeToggle.jsx';
import PhonePHInput from '../../components/PhonePHInput.jsx';
import DeliveryAddressDialog from '../../components/DeliveryAddressDialog.jsx';
import {
  LOCATION_TYPE_OPTIONS,
  formatCoordsLabel,
  formatStructuredAddress,
  normalizeCoordinate,
  validateStructuredAddress
} from '../../utils/stationMapConfig.js';
import {
  DEMO_CUSTOMER_PROFILE,
  completeCustomerPasswordRecovery,
  isDemoCustomerMode,
  loginDemoCustomer,
  normalizePhonePH,
  isValidEmail,
  requestCustomerPasswordReset,
  resendVerificationEmail,
  signInCustomer,
  signUpCustomer,
  validatePasswordStrength,
  verifyCustomerEmail
} from '../../services/customerAuth.js';

const initialSignup = {
  firstName: '',
  lastName: '',
  suffix: '',
  phone: '',
  email: '',
  password: '',
  confirmPassword: '',
  locationType: 'milan',
  tower: '',
  floorNo: '',
  unitNo: '',
  businessName: '',
  buildingArea: '',
  deliveryInstructions: '',
  street: '',
  barangay: 'Fairview',
  city: 'Quezon City',
  landmark: '',
  gallonLabel: '',
  latitude: null,
  longitude: null
};

const PASSWORD_RESET_COOLDOWN_MS = 2 * 60 * 1000;

function resetCooldownStorageKey(email) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  return normalizedEmail ? `aquabest:customer-reset-cooldown:${normalizedEmail}` : '';
}

function getResetCooldownMs(email) {
  if (typeof window === 'undefined' || !window.localStorage) return 0;
  const key = resetCooldownStorageKey(email);
  if (!key) return 0;
  const expiresAt = Number(window.localStorage.getItem(key) || 0);
  const remaining = Math.max(0, expiresAt - Date.now());
  if (!remaining && expiresAt) window.localStorage.removeItem(key);
  return remaining;
}

function formatResetCooldown(remainingMs) {
  const seconds = Math.ceil(remainingMs / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function hasExpiredRecoveryError() {
  if (typeof window === 'undefined') return false;
  const params = new URLSearchParams(`${window.location.search}&${window.location.hash.replace(/^#/, '')}`);
  return /expired|invalid|used|otp_expired|refresh_token_not_found/i.test(
    `${params.get('error_code') || ''} ${params.get('error_description') || ''}`
  );
}

export default function CustomerOnboarding({
  onComplete,
  onBackToHome = null,
  pendingCustomer = null,
  initialMode = 'signin',
  autoResendVerification = false
}) {
  const [stage, setStage] = useState(() => (
    initialMode === 'reset' && hasExpiredRecoveryError()
      ? 'forgot'
      : initialMode !== 'reset' && pendingCustomer && !pendingCustomer.emailVerified
        ? 'verify'
        : initialMode
  ));
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPw, setShowLoginPw] = useState(false);
  const [signup, setSignup] = useState(initialSignup);
  const [showSignupPw, setShowSignupPw] = useState(false);
  const [showSignupConfirmPw, setShowSignupConfirmPw] = useState(false);
  const [forgotEmail, setForgotEmail] = useState(pendingCustomer?.email || '');
  const [resetNewPw, setResetNewPw] = useState('');
  const [resetConfirmPw, setResetConfirmPw] = useState('');
  const [showResetPw, setShowResetPw] = useState(false);
  const [showResetConfirmPw, setShowResetConfirmPw] = useState(false);
  const [verifyEmailAddr, setVerifyEmailAddr] = useState(pendingCustomer?.email || '');
  const [verifyCode, setVerifyCode] = useState('');
  const [localCodeHint, setLocalCodeHint] = useState('');
  const [unverifiedProfile, setUnverifiedProfile] = useState(pendingCustomer || null);
  const [error, setError] = useState('');
  const [statusMsg, setStatusMsg] = useState(() => (
    initialMode === 'reset' && hasExpiredRecoveryError()
      ? 'This reset link has expired or was already used. Request a new email to choose your password.'
      : ''
  ));
  const [busy, setBusy] = useState(false);
  const [resetCooldownMs, setResetCooldownMs] = useState(() => getResetCooldownMs(forgotEmail));
  const [addressDialogOpen, setAddressDialogOpen] = useState(false);
  const [addressConfirmed, setAddressConfirmed] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [legalDialog, setLegalDialog] = useState(null); // 'terms' | 'privacy' | null
  const autoResendStarted = useRef(false);
  const signupErrorRef = useRef(null);

  const signupAddressFormatted = formatStructuredAddress(signup);
  const signupAddressError = validateStructuredAddress(signup);
  const signupHasValidAddress = addressConfirmed && !signupAddressError;
  const signupLocationLabel =
    LOCATION_TYPE_OPTIONS.find((opt) => opt.id === signup.locationType)?.label || 'Delivery Address';
  const signupPinnedCoords = normalizeCoordinate(signup.latitude, signup.longitude);

  const focusSignupError = () => {
    window.requestAnimationFrame(() => {
      if (signupErrorRef.current) {
        signupErrorRef.current.focus({ preventScroll: false });
      }
    });
  };

  useEffect(() => {
    if (!autoResendVerification || !pendingCustomer?.email || pendingCustomer.emailVerified || autoResendStarted.current) return;
    autoResendStarted.current = true;
    const email = pendingCustomer.email;
    setVerifyEmailAddr(email);
    setBusy(true);
    setError('');
    resendVerificationEmail(email)
      .then((res) => {
        if (res.localVerificationCode) setLocalCodeHint(res.localVerificationCode);
        setStatusMsg(`Verification email dispatched to ${email}. Confirm your email to place delivery orders.`);
      })
      .catch((err) => {
        setError(formatUserFacingSupabaseError(err, 'customer-verification-code'));
      })
      .finally(() => {
        setBusy(false);
      });
  }, [autoResendVerification, pendingCustomer?.email, pendingCustomer?.emailVerified]);

  const pwStrength = validatePasswordStrength(signup.password);
  const phoneNormalized = normalizePhonePH(signup.phone);

  const switchStage = (nextStage) => {
    setStage(nextStage);
    setError('');
    setStatusMsg('');
  };

  const [verifyCooldown, startVerifyCooldown] = useResendCooldown();

  useEffect(() => {
    const updateCooldown = () => setResetCooldownMs(getResetCooldownMs(forgotEmail));
    updateCooldown();
    const timer = window.setInterval(updateCooldown, 1000);
    return () => window.clearInterval(timer);
  }, [forgotEmail]);

  const setSignupField = (key, val) => {
    setSignup((prev) => ({ ...prev, [key]: val }));
    setError('');
  };

  const handleSignIn = async (e) => {
    e.preventDefault();
    if (busy) return;
    setError('');
    setStatusMsg('');
    setBusy(true);
    try {
      const res = await signInCustomer({ email: loginEmail, password: loginPassword });
      if (res.requiresVerification) {
        setUnverifiedProfile(res.customer);
        setVerifyEmailAddr(res.customer.email);
        setLocalCodeHint(res.localVerificationCode || '');
        setVerifyCode('');
        setStage('verify');
        setStatusMsg('Your email address is not verified yet. Enter your 6-digit verification code to unlock water ordering.');
      } else {
        onComplete(res.customer);
      }
    } catch (err) {
      setError(formatUserFacingSupabaseError(err, 'customer-sign-in'));
      setLoginPassword('');
    } finally {
      setBusy(false);
    }
  };

  const handleSignUp = async (e) => {
    e.preventDefault();
    if (busy) return;
    setError('');
    setStatusMsg('');
    const invalid = !signup.firstName.trim() || !signup.lastName.trim() ? 'Enter your first and last name.'
      : !isValidEmail(signup.email.trim()) ? 'Enter a valid email address.'
      : !normalizePhonePH(signup.phone) ? 'Enter a valid Philippine mobile number.'
      : !pwStrength.valid ? 'Use a stronger password. ' + pwStrength.errors.join(', ') + '.'
      : signup.password !== signup.confirmPassword ? 'Your passwords do not match.'
      : !acceptedTerms ? 'Please read and accept the Terms & Conditions and Privacy Policy to create an account.' : '';
    if (invalid) {
      setError(invalid);
      focusSignupError();
      return;
    }
    const addressError = validateStructuredAddress(signup);
    if (addressError) {
      setError(`${addressError} Use "Select Address" to complete your address.`);
      focusSignupError();
      return;
    }
    const formatted = formatStructuredAddress(signup);
    setBusy(true);
    try {
      const res = await signUpCustomer({
        firstName: signup.firstName,
        lastName: signup.lastName,
        suffix: signup.suffix,
        phone: signup.phone,
        email: signup.email,
        password: signup.password,
        confirmPassword: signup.confirmPassword,
        gallonLabel: signup.gallonLabel || formatted.gallonLabel,
        address: {
          ...formatted,
          latitude: signup.latitude,
          longitude: signup.longitude
        }
      });
      if (res.requiresVerification) {
        const draftProfile = {
          id: res.customer?.id || `cust-pending-${Date.now()}`,
          customerRecordId: res.customer?.customerRecordId || res.customer?.id || null,
          firstName: signup.firstName.trim(),
          lastName: signup.lastName.trim(),
          suffix: signup.suffix.trim(),
          fullName: [signup.firstName.trim(), signup.lastName.trim(), signup.suffix.trim()].filter(Boolean).join(' '),
          email: signup.email.trim().toLowerCase(),
          phone: normalizePhonePH(signup.phone) || signup.phone,
          gallonLabel: signup.gallonLabel || formatted.gallonLabel || '',
          address: {
            ...formatted,
            latitude: signup.latitude,
            longitude: signup.longitude
          },
          emailVerified: false,
          verifiedAt: null,
          ...res.customer
        };
        setUnverifiedProfile(draftProfile);
        setVerifyEmailAddr(draftProfile.email);
        setLocalCodeHint(res.localVerificationCode || '');
        setVerifyCode('');
        // Direct customers right into the customer dashboard (with verification banner if email is unconfirmed),
        // matching the previous onboarding flow.
        onComplete(draftProfile);
      } else {
        onComplete(res.customer);
      }
    } catch (err) {
      const message = err?.message || 'Could not create account.';
      setError(message);
      focusSignupError();
    } finally {
      setBusy(false);
    }
  };

  const handleForgotPassword = async (e) => {
    e.preventDefault();
    if (busy || getResetCooldownMs(forgotEmail || loginEmail) > 0) return;
    setError('');
    setStatusMsg('');
    if (!isValidEmail((forgotEmail || loginEmail).trim())) { setError('Enter a valid email address.'); return; }
    setBusy(true);
    try {
      const targetEmail = (forgotEmail || loginEmail).trim();
      await requestCustomerPasswordReset(targetEmail);
      const cooldownKey = resetCooldownStorageKey(targetEmail);
      if (cooldownKey && typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(cooldownKey, String(Date.now() + PASSWORD_RESET_COOLDOWN_MS));
      }
      setResetCooldownMs(PASSWORD_RESET_COOLDOWN_MS);
      setStatusMsg('If an account exists for this email, password reset instructions will be sent. Check your inbox and spam folder.');
    } catch (err) {
      setError(formatUserFacingSupabaseError(err, 'customer-password-reset'));
    } finally {
      setBusy(false);
    }
  };

  const handleCompleteReset = async (e) => {
    e.preventDefault();
    if (busy) return;
    setError('');
    setStatusMsg('');
    if (resetNewPw !== resetConfirmPw) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      const recoveryResult = await completeCustomerPasswordRecovery(resetNewPw, { email: forgotEmail || loginEmail });
      setResetNewPw('');
      setResetConfirmPw('');
      if (typeof window !== 'undefined') {
        window.history.replaceState({}, '', window.location.pathname || '/');
      }
      setStage('signin');
      setStatusMsg(recoveryResult.recoverySessionClosed === false
        ? 'Your password changed. Sign out before making another password change; request a new reset email to reset it again.'
        : 'Your password changed and the recovery session is closed. Sign in with your new password. To change it again, request a new reset email.');
    } catch (err) {
      const message = err?.message || 'Could not update your password.';
      if (/expired|invalid|used|fresh reset link|otp_expired|refresh_token_not_found/i.test(message)) {
        setForgotEmail((current) => current || loginEmail || pendingCustomer?.email || '');
        setResetNewPw('');
        setResetConfirmPw('');
        setStage('forgot');
        setError('');
        setStatusMsg('This reset link has expired or was already used. Request a new email to choose your password.');
      } else {
        setError(message);
      }
      setResetNewPw('');
      setResetConfirmPw('');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyEmail = async (e) => {
    e.preventDefault();
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      const res = await verifyCustomerEmail({ email: verifyEmailAddr, code: verifyCode });
      onComplete(res.customer);
    } catch (err) {
      setError(formatUserFacingSupabaseError(err, 'customer-verification'));
    } finally {
      setBusy(false);
    }
  };

  const handleResend = async () => {
    if (busy || verifyCooldown || !verifyEmailAddr) return;
    setError('');
    setBusy(true);
    try {
      const res = await resendVerificationEmail(verifyEmailAddr);
      if (res.localVerificationCode) setLocalCodeHint(res.localVerificationCode);
      startVerifyCooldown();
      setStatusMsg('Check your inbox and spam folder for a verification link or code.');
    } catch (err) {
      setError(formatUserFacingSupabaseError(err, 'customer-resend-verification'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`onboarding-shell customer-auth customer-auth-mode-${stage}`}>
      <div className="customer-auth-layout">
        {/* Desktop Full-Screen Brand Showcase (Slides & Swaps Side on Create Account) */}
        <section className="customer-auth-hero" aria-label="AquaBest Customer Portal">
          <div className="customer-auth-brand">
            <img src={logo} alt="AquaBest" />
            <span>MILAN RESIDENZE · FAIRVIEW</span>
          </div>

          <div className="customer-auth-hero-copy" key={`hero-${stage}`}>
            {stage === 'signup' ? (
              <>
                <p className="customer-auth-kicker">NEW CUSTOMER REGISTRATION</p>
                <h1>Fresh water.<br />Always on <em>schedule.</em></h1>
                <p className="customer-auth-description">
                  Fill up your delivery details once so our riders match your exact gallon label and deliver faster every refill.
                </p>
                <div className="customer-auth-benefits" aria-label="Registration highlights">
                  <span>Saved unit &amp; gallon tag</span>
                  <span>1-tap repeat orders</span>
                  <span>Live refill status</span>
                </div>
                <button
                  type="button"
                  className="customer-auth-hero-cta"
                  onClick={() => switchStage('signin')}
                >
                  <FiArrowLeft aria-hidden="true" /> Already have an account? Back to Sign In
                </button>
              </>
            ) : stage === 'verify' ? (
              <>
                <p className="customer-auth-kicker">EMAIL VERIFICATION</p>
                <h1>One quick step.<br />Then <em>hydrate.</em></h1>
                <p className="customer-auth-description">
                  Confirm your 6-digit verification code so we can keep your order notifications and delivery history secure.
                </p>
                <div className="customer-auth-benefits" aria-label="Verification benefits">
                  <span>Protected delivery profile</span>
                  <span>Verified order receipts</span>
                </div>
              </>
            ) : (
              <>
                <p className="customer-auth-kicker">ONLINE WATER REFILLING</p>
                <h1>Pure water.<br />Delivered to <em>your door.</em></h1>
                <p className="customer-auth-description">
                  Order purified or alkaline 5-gallon refills from AquaBest Milan Residenze with real-time delivery tracking.
                </p>
                <div className="customer-auth-benefits" aria-label="Service features">
                  <span>Purified ₱45 · Alkaline ₱65</span>
                  <span>Collect &amp; Return bottles</span>
                  <span>Cash, GCash, BPI &amp; BDO</span>
                </div>
                <button
                  type="button"
                  className="customer-auth-hero-cta"
                  onClick={() => switchStage('signup')}
                >
                  New here? Create an Account <FiArrowRight aria-hidden="true" />
                </button>
              </>
            )}
          </div>

          <p className="customer-auth-hero-footer">
            AquaBest Water Refilling Station <span aria-hidden="true">·</span> Milan Residenze, Fairview QC
          </p>
        </section>

        {/* Interactive Auth Panel (Full-Screen Right on Sign In, Slides Left on Create Account) */}
        <main className="customer-auth-right">
          <div className="customer-auth-desktop-tools">
            <ThemeToggle className="customer-auth-theme" />
          </div>

          <div className="onboarding-top customer-auth-mobile-brand">
            <img src={logo} alt="AquaBest" />
            <span className="onboarding-station-pill">Milan Residenze · Fairview</span>
            <ThemeToggle className="customer-auth-theme" />
          </div>

          <div className={`customer-auth-card ${stage === 'signup' ? 'is-wide' : ''}`}>
            {onBackToHome && (stage === 'signin' || stage === 'signup') && (
              <div className="customer-auth-back-wrap">
                <button
                  type="button"
                  className="onboarding-forgot-link"
                  style={{ gap: 6, fontSize: 13.5, minHeight: 34 }}
                  onClick={onBackToHome}
                >
                  <FiArrowLeft size={15} aria-hidden="true" />
                  <span>Back to AquaBest Home</span>
                </button>
              </div>
            )}
            {stage !== 'verify' && stage !== 'forgot' && stage !== 'reset' && (
              <div className="onboarding-mode-switch" role="tablist" aria-label="Customer account options">
                <button
                  type="button"
                  role="tab"
                  aria-selected={stage === 'signin'}
                  className={stage === 'signin' ? 'active' : ''}
                  onClick={() => switchStage('signin')}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={stage === 'signup'}
                  className={stage === 'signup' ? 'active' : ''}
                  onClick={() => switchStage('signup')}
                >
                  Create Account
                </button>
              </div>
            )}

            {stage === 'signin' && (
              <section key="stage-signin" className="onboarding-step customer-auth-stage" aria-labelledby="customer-signin-title">
                <div className="customer-auth-heading">
                  <span className="customer-auth-eyebrow">CUSTOMER PORTAL</span>
                  <h1 id="customer-signin-title">Welcome back to AquaBest</h1>
                  <p>Sign in with your verified email and password to order purified or alkaline water.</p>
                </div>

                <form onSubmit={handleSignIn} className="onboarding-form" noValidate>
                  <label htmlFor="cust-login-email">Email address</label>
                  <div className="field-with-icon">
                    <FiMail aria-hidden="true" />
                    <input
                      id="cust-login-email"
                      type="email"
                      inputMode="email"
                      autoComplete="email"
                      value={loginEmail}
                      onChange={(e) => { setLoginEmail(e.target.value); setError(''); }}
                      placeholder="you@example.com"
                      required
                    />
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <label htmlFor="cust-login-password" style={{ margin: 0 }}>Password</label>
                    <button
                      type="button"
                      className="onboarding-forgot-link"
                      onClick={() => {
                        setForgotEmail(loginEmail.trim());
                        switchStage('forgot');
                      }}
                    >
                      Forgot password?
                    </button>
                  </div>
                  <div className="field-with-icon field-password">
                    <FiLock aria-hidden="true" />
                    <input
                      id="cust-login-password"
                      type={showLoginPw ? 'text' : 'password'}
                      autoComplete="current-password"
                      value={loginPassword}
                      onChange={(e) => { setLoginPassword(e.target.value); setError(''); }}
                      placeholder="Enter your password"
                      required
                    />
                    <button
                      type="button"
                      className="pw-toggle-btn"
                      aria-label={showLoginPw ? 'Hide password' : 'Show password'}
                      onClick={() => setShowLoginPw((v) => !v)}
                    >
                      {showLoginPw ? <FiEyeOff /> : <FiEye />}
                    </button>
                  </div>

                  {statusMsg && <div className="onboarding-verified" role="status"><FiCheckCircle /> {statusMsg}</div>}
                  {error && <p className="onboarding-error" role="alert">{error}</p>}
                  <button type="submit" className="btn order-primary" disabled={busy || !loginEmail.trim() || !loginPassword}>
                    {busy ? 'Signing in…' : 'Sign In'} <FiArrowRight />
                  </button>
                </form>

                {isDemoCustomerMode() && (
                  <div className="onboarding-demo-box" aria-label="Local demo customer sign-in">
                    <div className="onboarding-demo-head">
                      <span>LOCAL DEMO MODE</span>
                      <small>Verified Customer Preview · Password: Demo1234!</small>
                    </div>
                    <button
                      type="button"
                      className="btn onboarding-demo-btn"
                      onClick={() => {
                        const demoProfile = loginDemoCustomer();
                        onComplete(demoProfile);
                      }}
                    >
                      <FiUser aria-hidden="true" />
                      <span>Continue as {DEMO_CUSTOMER_PROFILE.fullName} ({DEMO_CUSTOMER_PROFILE.email})</span>
                      <FiArrowRight aria-hidden="true" />
                    </button>
                  </div>
                )}

              </section>
            )}

            {stage === 'forgot' && (
              <section key="stage-forgot" className="onboarding-step customer-auth-stage" aria-labelledby="customer-forgot-title">
                <button type="button" className="onboarding-back" onClick={() => switchStage('signin')}>
                  <FiArrowLeft /> Back to Sign In
                </button>
                <div className="customer-auth-heading">
                  <span className="customer-auth-eyebrow">PASSWORD RECOVERY</span>
                  <h1 id="customer-forgot-title">Forgot your password?</h1>
                  <p>Enter your registered email address and we will email a secure link to reset your password.</p>
                </div>
                {statusMsg && <div className="onboarding-verified" role="status"><FiCheckCircle /> {statusMsg}</div>}
                <form onSubmit={handleForgotPassword} className="onboarding-form" noValidate>
                  <label htmlFor="cust-forgot-email">Email address</label>
                  <div className="field-with-icon">
                    <FiMail aria-hidden="true" />
                    <input
                      id="cust-forgot-email"
                      type="email"
                      inputMode="email"
                      autoComplete="email"
                      value={forgotEmail}
                      onChange={(e) => { setForgotEmail(e.target.value); setError(''); }}
                      placeholder="you@example.com"
                      required
                    />
                  </div>
                  {error && <p className="onboarding-error" role="alert">{error}</p>}
                  <button type="submit" className="btn order-primary" disabled={busy || resetCooldownMs > 0 || !forgotEmail.trim()}>
                    {busy
                      ? 'Sending reset link…'
                      : resetCooldownMs > 0
                        ? `Resend available in ${formatResetCooldown(resetCooldownMs)}`
                        : statusMsg
                          ? 'Resend Password Reset Email'
                          : 'Send Password Reset Link'} <FiArrowRight />
                  </button>
                </form>
                <button type="button" className="onboarding-back" onClick={() => switchStage('signup')}>Create Account</button>
              </section>
            )}

            {stage === 'reset' && (
              <section key="stage-reset" className="onboarding-step customer-auth-stage" aria-labelledby="customer-reset-title">
                <button type="button" className="onboarding-back" onClick={() => switchStage('signin')}>
                  <FiArrowLeft /> Back to Sign In
                </button>
                <div className="customer-auth-heading">
                  <span className="customer-auth-eyebrow">SET NEW PASSWORD</span>
                  <h1 id="customer-reset-title">Choose a new password</h1>
                  <p>Enter a strong new password (at least 8 characters with letters and numbers).</p>
                </div>
                <form onSubmit={handleCompleteReset} className="onboarding-form" noValidate>
                  <label htmlFor="cust-reset-pw">New password</label>
                  <div className="field-with-icon field-password">
                    <FiLock aria-hidden="true" />
                    <input
                      id="cust-reset-pw"
                      type={showResetPw ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={resetNewPw}
                      onChange={(e) => { setResetNewPw(e.target.value); setError(''); }}
                      placeholder="Min 8 chars, letters & numbers"
                      required
                    />
                    <button
                      type="button"
                      className="pw-toggle-btn"
                      aria-label={showResetPw ? 'Hide new password' : 'Show new password'}
                      onClick={() => setShowResetPw((v) => !v)}
                    >
                      {showResetPw ? <FiEyeOff /> : <FiEye />}
                    </button>
                  </div>
                  <label htmlFor="cust-reset-confirm">Confirm new password</label>
                  <div className="field-with-icon field-password">
                    <FiLock aria-hidden="true" />
                    <input
                      id="cust-reset-confirm"
                      type={showResetConfirmPw ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={resetConfirmPw}
                      onChange={(e) => { setResetConfirmPw(e.target.value); setError(''); }}
                      placeholder="Re-enter new password"
                      required
                    />
                    <button
                      type="button"
                      className="pw-toggle-btn"
                      aria-label={showResetConfirmPw ? 'Hide confirm password' : 'Show confirm password'}
                      onClick={() => setShowResetConfirmPw((v) => !v)}
                    >
                      {showResetConfirmPw ? <FiEyeOff /> : <FiEye />}
                    </button>
                  </div>
                  {error && <p className="onboarding-error" role="alert">{error}</p>}
                  <button type="submit" className="btn order-primary" disabled={busy || !resetNewPw || !resetConfirmPw}>
                    {busy ? 'Saving password…' : 'Update Password'} <FiArrowRight />
                  </button>
                </form>
                <button type="button" className="onboarding-back" onClick={() => switchStage('forgot')}>Request a new reset link</button>
              </section>
            )}

            {stage === 'signup' && (
              <section key="stage-signup" className="onboarding-step customer-auth-stage customer-auth-signup-stage" aria-labelledby="customer-signup-title">
                <div className="customer-auth-heading customer-signup-heading">
                  <span className="customer-auth-eyebrow">REGISTRATION FORM</span>
                  <h1 id="customer-signup-title">Create your AquaBest account</h1>
                  <p>Verify your email once to save your Milan Residenze / Fairview address and gallon label.</p>
                </div>

                <form onSubmit={handleSignUp} className="onboarding-form customer-signup-form" noValidate>
                  <div className="customer-signup-section customer-signup-stagger-1">
                    <div className="customer-signup-name-row">
                      <div className="customer-field-group">
                        <label htmlFor="signup-last-name"><FiUser aria-hidden="true" /> Last name</label>
                        <input
                          id="signup-last-name"
                          className="form-control"
                          autoComplete="family-name"
                          value={signup.lastName}
                          onChange={(e) => setSignupField('lastName', e.target.value)}
                          placeholder="e.g. Santos"
                          required
                        />
                      </div>

                      <div className="customer-field-group">
                        <label htmlFor="signup-first-name">First name</label>
                        <input
                          id="signup-first-name"
                          className="form-control"
                          autoComplete="given-name"
                          value={signup.firstName}
                          onChange={(e) => setSignupField('firstName', e.target.value)}
                          placeholder="e.g. Maria Clara"
                          required
                        />
                      </div>

                      <div className="customer-field-group customer-field-suffix">
                        <label htmlFor="signup-suffix">Suffix</label>
                        <select
                          id="signup-suffix"
                          className="form-control"
                          autoComplete="honorific-suffix"
                          value={signup.suffix}
                          onChange={(e) => setSignupField('suffix', e.target.value)}
                        >
                          <option value="">None</option>
                          <option value="Jr.">Jr.</option>
                          <option value="Sr.">Sr.</option>
                          <option value="II">II</option>
                          <option value="III">III</option>
                          <option value="IV">IV</option>
                        </select>
                      </div>
                    </div>

                    <div className="customer-signup-grid">
                      <div className="customer-field-group">
                        <label htmlFor="signup-phone"><FiPhone aria-hidden="true" /> Philippine mobile</label>
                        <PhonePHInput
                          id="signup-phone"
                          value={signup.phone}
                          onChange={(nextPhone) => setSignupField('phone', nextPhone)}
                          required
                          showStatus={false}
                        />
                        {signup.phone && !phoneNormalized && (
                          <small className="field-warn">Enter all 9 digits after +639</small>
                        )}
                      </div>

                      <div className="customer-field-group">
                        <label htmlFor="signup-email"><FiMail aria-hidden="true" /> Email address</label>
                        <input
                          id="signup-email"
                          className="form-control"
                          type="email"
                          inputMode="email"
                          autoComplete="email"
                          value={signup.email}
                          onChange={(e) => setSignupField('email', e.target.value)}
                          placeholder="you@example.com"
                          required
                        />
                      </div>
                    </div>

                    <div className="customer-signup-grid">
                      <div className="customer-field-group">
                        <label htmlFor="signup-password"><FiLock aria-hidden="true" /> Password</label>
                        <div className="field-with-icon field-password">
                          <FiLock aria-hidden="true" />
                          <input
                            id="signup-password"
                            type={showSignupPw ? 'text' : 'password'}
                            autoComplete="new-password"
                            value={signup.password}
                            onChange={(e) => setSignupField('password', e.target.value)}
                            placeholder="Min 8 chars, letters & numbers"
                            required
                          />
                          <button
                            type="button"
                            className="pw-toggle-btn"
                            aria-label={showSignupPw ? 'Hide password' : 'Show password'}
                            onClick={() => setShowSignupPw((v) => !v)}
                          >
                            {showSignupPw ? <FiEyeOff /> : <FiEye />}
                          </button>
                        </div>
                      </div>

                      <div className="customer-field-group">
                        <label htmlFor="signup-confirm">Confirm password</label>
                        <div className="field-with-icon field-password">
                          <FiLock aria-hidden="true" />
                          <input
                            id="signup-confirm"
                            type={showSignupConfirmPw ? 'text' : 'password'}
                            autoComplete="new-password"
                            value={signup.confirmPassword}
                            onChange={(e) => setSignupField('confirmPassword', e.target.value)}
                            placeholder="Re-enter password"
                            required
                          />
                          <button
                            type="button"
                            className="pw-toggle-btn"
                            aria-label={showSignupConfirmPw ? 'Hide confirm password' : 'Show confirm password'}
                            onClick={() => setShowSignupConfirmPw((v) => !v)}
                          >
                            {showSignupConfirmPw ? <FiEyeOff /> : <FiEye />}
                          </button>
                        </div>
                      </div>
                    </div>

                    {signup.password && (
                      <div className={`pw-strength pw-strength-${pwStrength.score}`} aria-live="polite">
                        <span>Strength: <strong>{pwStrength.label}</strong></span>
                        {!pwStrength.valid && <small>{pwStrength.errors.join(' · ')}</small>}
                      </div>
                    )}
                  </div>

                  <div className="customer-signup-stagger-2">
                    <div className={`customer-addr-compact-box ${signupHasValidAddress ? 'is-confirmed' : ''}`}>
                      <div className="customer-addr-compact-info">
                        <span className="customer-addr-compact-label">
                          <FiMapPin size={14} aria-hidden="true" />
                          <span>Default delivery address</span>
                          {signupHasValidAddress && (
                            <span className="customer-addr-type-pill">{signupLocationLabel}</span>
                          )}
                          {signupHasValidAddress && signupPinnedCoords && (
                            <span className="customer-addr-pin-pill is-pinned">Map pinned</span>
                          )}
                        </span>
                        {signupHasValidAddress ? (
                          <div className="customer-addr-compact-summary">
                            <strong>
                              {signupAddressFormatted.street}, {signupAddressFormatted.barangay || 'Fairview'}, {signupAddressFormatted.city || 'Quezon City'}
                            </strong>
                            {(signup.gallonLabel || signupAddressFormatted.gallonLabel || signupPinnedCoords) && (
                              <small>
                                {[
                                  (signup.gallonLabel || signupAddressFormatted.gallonLabel)
                                    ? `Gallon tag: ${signup.gallonLabel || signupAddressFormatted.gallonLabel}`
                                    : '',
                                  signupPinnedCoords ? formatCoordsLabel(signupPinnedCoords) : ''
                                ].filter(Boolean).join(' · ')}
                              </small>
                            )}
                          </div>
                        ) : (
                          <p className="customer-addr-compact-placeholder">
                            Select Milan Residence, Ayala Commercial, or Other Location &amp; map pin.
                          </p>
                        )}
                      </div>

                      <button
                        type="button"
                        className="customer-addr-trigger-btn"
                        onClick={() => {
                          setError('');
                          setAddressDialogOpen(true);
                        }}
                      >
                        {signupHasValidAddress ? (
                          <><FiEdit2 size={14} aria-hidden="true" /> Edit</>
                        ) : (
                          <><FiMapPin size={14} aria-hidden="true" /> Select Address</>
                        )}
                      </button>
                    </div>
                  </div>

                  {error && (
                    <div
                      ref={signupErrorRef}
                      tabIndex={-1}
                      className="onboarding-error customer-signup-error-box"
                      role="alert"
                    >
                      <span>{error}</span>
                    </div>
                  )}

                  <label className="customer-terms-check" htmlFor="signup-accept-terms">
                    <input
                      id="signup-accept-terms"
                      type="checkbox"
                      checked={acceptedTerms}
                      onChange={(e) => {
                        setAcceptedTerms(e.target.checked);
                        setError('');
                      }}
                    />
                    <span>
                      I have read and agree to the{' '}
                      <button
                        type="button"
                        className="customer-terms-link"
                        onClick={() => setLegalDialog('terms')}
                      >
                        Terms &amp; Conditions
                      </button>{' '}
                      and{' '}
                      <button
                        type="button"
                        className="customer-terms-link"
                        onClick={() => setLegalDialog('privacy')}
                      >
                        Privacy Policy
                      </button>{' '}
                      of AquaBest Milan Residenze Fairview.
                    </span>
                  </label>

                  <button type="button" className="onboarding-forgot-link" onClick={() => {
                    setForgotEmail(signup.email.trim());
                    switchStage('forgot');
                  }}>Already registered? Forgot password</button>
                  <button type="submit" className="btn order-primary customer-signup-submit-btn" disabled={busy || !acceptedTerms}>
                    {busy ? 'Creating account…' : 'Create Account & Continue'} <FiArrowRight aria-hidden="true" />
                  </button>
                </form>
              </section>
            )}

            {stage === 'verify' && (
              <section key="stage-verify" className="onboarding-step otp-stage customer-auth-stage" aria-labelledby="verify-email-title">
                <button type="button" className="onboarding-back" onClick={() => switchStage('signin')}>
                  <FiArrowLeft /> Back to Sign In
                </button>
                <div className="onboarding-symbol"><FiShield size={30} /></div>
                <h1 id="verify-email-title">Verify your email</h1>
                <p>
                  Mandatory verification is required before placing delivery orders. We sent a 6-digit code to{' '}
                  <strong>{verifyEmailAddr}</strong>.
                </p>
                {statusMsg && <div className="onboarding-verified" role="status"><FiCheckCircle /> {statusMsg}</div>}
                {localCodeHint && (
                  <div className="onboarding-local-code" role="status">
                    <span>Local demo email preview code:</span>
                    <strong data-testid="local-verification-code">{localCodeHint}</strong>
                  </div>
                )}
                <form className="onboarding-form" onSubmit={handleVerifyEmail}>
                  <label htmlFor="email-verify-code">6-digit email verification code</label>
                  <input
                    id="email-verify-code"
                    className="otp-input"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={verifyCode}
                    onChange={(e) => { setVerifyCode(e.target.value.replace(/\D/g, '')); setError(''); }}
                    placeholder="••••••"
                    required
                  />
                  {error && <p className="onboarding-error" role="alert">{error}</p>}
                  <button type="submit" className="btn order-primary" disabled={busy || verifyCode.length !== 6}>
                    {busy ? 'Verifying…' : 'Verify Email & Continue'} <FiArrowRight />
                  </button>
                </form>

                <div className="onboarding-verify-actions">
                  <button type="button" className="onboarding-text-action" onClick={handleResend} disabled={busy || verifyCooldown > 0}>
                    <FiRefreshCw /> {verifyCooldown ? 'Resend in ' + verifyCooldown + 's' : 'Resend Verification Email'}
                  </button>
                  {unverifiedProfile && (
                    <button
                      type="button"
                      className="onboarding-text-action muted"
                      onClick={() => onComplete(unverifiedProfile)}
                    >
                      Browse catalog first (ordering locked until verified)
                    </button>
                  )}
                </div>
              </section>
            )}
          </div>

          <p className="onboarding-footer customer-auth-bottom">
            <FiLock aria-hidden="true" /> AquaBest Milan Residenze <span aria-hidden="true">·</span>{' '}
            <a href={`${import.meta.env.BASE_URL}?view=business`}>Station Staff / Business Portal</a>
          </p>
        </main>
      </div>

      <DeliveryAddressDialog
        open={addressDialogOpen}
        value={signup}
        idPrefix="signup"
        title="Delivery Address & Map Pin"
        onCancel={() => setAddressDialogOpen(false)}
        onConfirm={(confirmedAddr) => {
          setSignup((prev) => ({ ...prev, ...confirmedAddr }));
          setAddressConfirmed(true);
          setAddressDialogOpen(false);
          setError('');
        }}
      />

      {legalDialog && (
        <div className="ab-custody-backdrop" role="presentation" onClick={() => setLegalDialog(null)}>
          <section
            className="ab-custody-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="customer-legal-modal-title"
            style={{ maxWidth: 540 }}
            onClick={(e) => e.stopPropagation()}
          >
            <header className="ab-custody-modal-head">
              <div>
                <span className="ab-custody-modal-kicker">AQUABEST MILAN RESIDENZE FAIRVIEW</span>
                <h2 id="customer-legal-modal-title">
                  {legalDialog === 'terms' ? 'Terms & Conditions' : 'Privacy Policy'}
                </h2>
              </div>
              <button
                type="button"
                className="ab-custody-close"
                aria-label="Close legal dialog"
                onClick={() => setLegalDialog(null)}
              >
                <FiX size={18} aria-hidden="true" />
              </button>
            </header>
            <div className="ab-custody-modal-body" style={{ fontSize: 13.5, lineHeight: 1.6 }}>
              {legalDialog === 'terms' ? (
                <>
                  <p style={{ margin: 0 }}>
                    By creating an AquaBest customer account, you agree to provide accurate contact and delivery details for order scheduling, container tagging, and receipt generation.
                  </p>
                  <ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 6 }}>
                    <li>Same-day delivery windows are Morning (9 AM–12 PM, cutoff 11:00 AM) and Afternoon (1 PM–5 PM, same-day ordering closes at 7:00 PM). Advance orders for tomorrow morning may be placed anytime.</li>
                    <li>Unprocessed same-day orders past 8:00 PM are automatically cancelled with clear status updates.</li>
                    <li>Borrowed AquaBest containers remain station property, are tracked by unique Bottle ID, and must be returned in good condition.</li>
                    <li>Digital payments (GCash, BPI, BDO) are verified manually against station records before marking Paid.</li>
                  </ul>
                </>
              ) : (
                <>
                  <p style={{ margin: 0 }}>
                    AquaBest Milan Residenze Fairview collects your name, mobile number, email address, delivery address/pin, and gallon label strictly for water refill fulfillment, delivery routing, bottle custody tracking, and digital receipts.
                  </p>
                  <p style={{ margin: 0 }}>
                    Your information is never sold to third parties. You may update your contact details, address, or profile photo anytime in Account Management.
                  </p>
                </>
              )}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
                <button type="button" className="btn order-secondary" onClick={() => setLegalDialog(null)}>
                  Close
                </button>
                <button
                  type="button"
                  className="btn order-primary"
                  onClick={() => {
                    setAcceptedTerms(true);
                    setLegalDialog(null);
                    setError('');
                  }}
                >
                  I Agree
                </button>
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
