import { useEffect, useRef, useState } from 'react';
import {
  FiArrowLeft, FiArrowRight, FiCheckCircle, FiEye, FiEyeOff, FiLock,
  FiMail, FiMapPin, FiPhone, FiRefreshCw, FiShield, FiTag, FiUser
} from 'react-icons/fi';
import logo from '../../assets/AquaBest logo.png';
import ThemeToggle from '../../components/ThemeToggle.jsx';
import CustomerLocationPinPicker from '../../components/CustomerLocationPinPicker.jsx';
import {
  completeCustomerPasswordReset,
  DEMO_VERIFIED_CUSTOMER,
  normalizePhonePH,
  requestCustomerPasswordReset,
  resendVerificationEmail,
  signInCustomer,
  signUpCustomer,
  validatePasswordStrength,
  verifyCustomerEmail
} from '../../services/customerAuth.js';
import { supabase } from '../../services/supabaseClient.js';

const initialSignup = {
  firstName: '',
  lastName: '',
  suffix: '',
  phone: '',
  email: '',
  password: '',
  confirmPassword: '',
  street: '',
  barangay: 'Fairview',
  landmark: '',
  gallonLabel: '',
  latitude: null,
  longitude: null
};

export default function CustomerOnboarding({
  onComplete,
  pendingCustomer = null,
  initialMode = 'signin',
  autoResendVerification = false
}) {
  const [stage, setStage] = useState(() => (pendingCustomer && !pendingCustomer.emailVerified ? 'verify' : initialMode));
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPw, setShowLoginPw] = useState(false);
  const [signup, setSignup] = useState(initialSignup);
  const [showSignupPw, setShowSignupPw] = useState(false);
  const [verifyEmailAddr, setVerifyEmailAddr] = useState(pendingCustomer?.email || '');
  const [verifyCode, setVerifyCode] = useState('');
  const [localCodeHint, setLocalCodeHint] = useState('');
  const [unverifiedProfile, setUnverifiedProfile] = useState(pendingCustomer || null);
  const [error, setError] = useState('');
  const [errorCode, setErrorCode] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetStep, setResetStep] = useState('request');
  const [resetCode, setResetCode] = useState('');
  const [resetPassword, setResetPassword] = useState('');
  const [resetConfirmPassword, setResetConfirmPassword] = useState('');
  const [showResetPw, setShowResetPw] = useState(false);
  const [localResetHint, setLocalResetHint] = useState('');
  const [hasRecoverySession, setHasRecoverySession] = useState(false);
  const autoResendStarted = useRef(false);

  useEffect(() => {
    if (!supabase) return undefined;
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') {
        setHasRecoverySession(true);
        setResetEmail(session?.user?.email || '');
        setResetStep('confirm');
        setStage('forgot');
        setError('');
        setErrorCode('');
        setStatusMsg('Recovery link verified. Enter your new password below.');
      }
    });
    return () => {
      sub?.subscription?.unsubscribe?.();
    };
  }, []);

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
        setError(err?.message || 'Could not send a verification code.');
      })
      .finally(() => {
        setBusy(false);
      });
  }, [autoResendVerification, pendingCustomer?.email, pendingCustomer?.emailVerified]);

  const pwStrength = validatePasswordStrength(signup.password);
  const resetPwStrength = validatePasswordStrength(resetPassword);
  const phoneNormalized = normalizePhonePH(signup.phone);

  const switchStage = (nextStage) => {
    setStage(nextStage);
    setError('');
    setErrorCode('');
    setStatusMsg('');
  };

  const openForgotPassword = (prefillEmail = '') => {
    setResetEmail(prefillEmail || loginEmail || signup.email || '');
    setResetStep('request');
    setResetCode('');
    setResetPassword('');
    setResetConfirmPassword('');
    setLocalResetHint('');
    setHasRecoverySession(false);
    setStage('forgot');
    setError('');
    setErrorCode('');
    setStatusMsg('');
  };

  const setSignupField = (key, val) => {
    setSignup((prev) => ({ ...prev, [key]: val }));
    setError('');
    setErrorCode('');
  };

  const handleSignIn = async (e) => {
    e.preventDefault();
    if (busy) return;
    setError('');
    setErrorCode('');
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
      setError(err?.message || 'Sign in failed. Please check your credentials.');
      setErrorCode(err?.code || '');
    } finally {
      setBusy(false);
    }
  };

  const handleSignUp = async (e) => {
    e.preventDefault();
    if (busy) return;
    setError('');
    setErrorCode('');
    setStatusMsg('');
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
        gallonLabel: signup.gallonLabel,
        address: {
          street: signup.street,
          barangay: signup.barangay,
          city: 'Quezon City',
          landmark: signup.landmark,
          latitude: signup.latitude,
          longitude: signup.longitude
        }
      });
      if (res.requiresVerification) {
        setUnverifiedProfile(res.customer);
        setVerifyEmailAddr(res.customer.email);
        setLocalCodeHint(res.localVerificationCode || '');
        setVerifyCode('');
        setStage('verify');
        setStatusMsg(`Verification email dispatched to ${res.customer.email}. Confirm your email to place delivery orders.`);
      } else {
        onComplete(res.customer);
      }
    } catch (err) {
      setError(err?.message || 'Could not create account.');
      setErrorCode(err?.code || '');
    } finally {
      setBusy(false);
    }
  };

  const handleRequestPasswordReset = async (e) => {
    e.preventDefault();
    if (busy) return;
    setError('');
    setErrorCode('');
    setStatusMsg('');
    setBusy(true);
    try {
      const res = await requestCustomerPasswordReset(resetEmail);
      setLocalResetHint(res.localResetCode || '');
      setResetStep('confirm');
      setStatusMsg(`Password reset instructions sent to ${resetEmail.trim().toLowerCase()}. Enter the 6-digit code from your email or click the reset link.`);
    } catch (err) {
      setError(err?.message || 'Could not send password reset email.');
      setErrorCode(err?.code || '');
    } finally {
      setBusy(false);
    }
  };

  const handleCompletePasswordReset = async (e) => {
    e.preventDefault();
    if (busy) return;
    setError('');
    setErrorCode('');
    setBusy(true);
    try {
      await completeCustomerPasswordReset({
        email: resetEmail,
        code: resetCode,
        newPassword: resetPassword,
        confirmPassword: resetConfirmPassword,
        recoverySession: hasRecoverySession
      });
      setLoginEmail(resetEmail.trim().toLowerCase());
      setLoginPassword('');
      setHasRecoverySession(false);
      setStage('signin');
      setStatusMsg('Password updated! You can now sign in with your new password.');
    } catch (err) {
      setError(err?.message || 'Could not update your password.');
      setErrorCode(err?.code || '');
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
      setError(err?.message || 'Verification failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleResend = async () => {
    if (busy || !verifyEmailAddr) return;
    setError('');
    setBusy(true);
    try {
      const res = await resendVerificationEmail(verifyEmailAddr);
      if (res.localVerificationCode) setLocalCodeHint(res.localVerificationCode);
      setStatusMsg(`A fresh verification email has been sent to ${verifyEmailAddr}.`);
    } catch (err) {
      setError(err?.message || 'Could not resend verification email.');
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
            ) : stage === 'forgot' ? (
              <>
                <p className="customer-auth-kicker">PASSWORD RECOVERY</p>
                <h1>Reset your<br /><em>password.</em></h1>
                <p className="customer-auth-description">
                  Recover access to your AquaBest delivery profile and saved refill address in just a few moments.
                </p>
                <div className="customer-auth-benefits" aria-label="Recovery highlights">
                  <span>Email verification code</span>
                  <span>Encrypted password reset</span>
                </div>
                <button
                  type="button"
                  className="customer-auth-hero-cta"
                  onClick={() => switchStage('signin')}
                >
                  <FiArrowLeft aria-hidden="true" /> Back to Sign In
                </button>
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
            {stage !== 'verify' && stage !== 'forgot' && (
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

                  <div className="onboarding-label-row">
                    <label htmlFor="cust-login-password">Password</label>
                    <button
                      type="button"
                      className="onboarding-forgot-link"
                      onClick={() => openForgotPassword(loginEmail)}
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
                      onChange={(e) => { setLoginPassword(e.target.value); setError(''); setErrorCode(''); }}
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
                  {error && (
                    <div className="onboarding-error-box" role="alert">
                      <p className="onboarding-error">{error}</p>
                      {errorCode === 'ACCOUNT_NOT_REGISTERED' && (
                        <div className="onboarding-error-actions">
                          <button
                            type="button"
                            className="onboarding-inline-btn"
                            onClick={() => {
                              setSignup((prev) => ({ ...prev, email: loginEmail.trim() }));
                              switchStage('signup');
                            }}
                          >
                            Create an Account
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                  <button type="submit" className="btn order-primary" disabled={busy || !loginEmail.trim() || !loginPassword}>
                    {busy ? 'Signing in…' : 'Sign In'} <FiArrowRight />
                  </button>
                </form>

                <div className="onboarding-demo-box">
                  <strong>Quick verified demo account</strong>
                  <p>{DEMO_VERIFIED_CUSTOMER.fullName} · <code>{DEMO_VERIFIED_CUSTOMER.email}</code> / <code>{DEMO_VERIFIED_CUSTOMER.password}</code></p>
                  <button
                    type="button"
                    className="onboarding-demo-fill"
                    onClick={() => {
                      setLoginEmail(DEMO_VERIFIED_CUSTOMER.email);
                      setLoginPassword(DEMO_VERIFIED_CUSTOMER.password);
                      setError('');
                    }}
                  >
                    Fill Verified Demo Account
                  </button>
                </div>
              </section>
            )}

            {stage === 'signup' && (
              <section key="stage-signup" className="onboarding-step customer-auth-stage customer-auth-signup-stage" aria-labelledby="customer-signup-title">
                <div className="customer-auth-heading">
                  <span className="customer-auth-eyebrow">REGISTRATION FORM</span>
                  <h1 id="customer-signup-title">Create your AquaBest account</h1>
                  <p>Verify your email once to save your Milan Residenze / Fairview address and gallon label.</p>
                </div>

                <form onSubmit={handleSignUp} className="onboarding-form customer-signup-form" noValidate>
                  <div className="customer-signup-section customer-signup-stagger-1">
                    <div className="customer-signup-grid">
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
                    </div>

                    <div className="customer-signup-grid">
                      <div className="customer-field-group">
                        <label htmlFor="signup-suffix">Suffix (optional)</label>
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

                      <div className="customer-field-group">
                        <label htmlFor="signup-phone"><FiPhone aria-hidden="true" /> Philippine mobile number</label>
                        <input
                          id="signup-phone"
                          className="form-control"
                          type="tel"
                          inputMode="tel"
                          autoComplete="tel"
                          value={signup.phone}
                          onChange={(e) => setSignupField('phone', e.target.value)}
                          placeholder="09171234567 or +639171234567"
                          required
                        />
                        <small className={signup.phone && !phoneNormalized ? 'field-warn' : ''}>
                          {phoneNormalized ? `Normalized: ${phoneNormalized}` : '09XXXXXXXXX or +639XXXXXXXXX'}
                        </small>
                      </div>
                    </div>

                    <div className="customer-field-group">
                      <label htmlFor="signup-email"><FiMail aria-hidden="true" /> Email address (verification required)</label>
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
                        <input
                          id="signup-confirm"
                          className="form-control"
                          type={showSignupPw ? 'text' : 'password'}
                          autoComplete="new-password"
                          value={signup.confirmPassword}
                          onChange={(e) => setSignupField('confirmPassword', e.target.value)}
                          placeholder="Re-enter password"
                          required
                        />
                      </div>
                    </div>

                    {signup.password && (
                      <div className={`pw-strength pw-strength-${pwStrength.score}`} aria-live="polite">
                        <span>Strength: <strong>{pwStrength.label}</strong></span>
                        {!pwStrength.valid && <small>{pwStrength.errors.join(' · ')}</small>}
                      </div>
                    )}
                  </div>

                  <div className="customer-signup-section customer-signup-stagger-2">
                    <h2><FiMapPin aria-hidden="true" /> Default delivery address</h2>

                    <div className="customer-signup-grid">
                      <div className="customer-field-group">
                        <label htmlFor="signup-street">House / Unit / Tower &amp; Street</label>
                        <input
                          id="signup-street"
                          className="form-control"
                          autoComplete="address-line1"
                          value={signup.street}
                          onChange={(e) => setSignupField('street', e.target.value)}
                          placeholder="e.g. Blk 4 Lot 12, Milan Residenze"
                          required
                        />
                      </div>

                      <div className="customer-field-group">
                        <label htmlFor="signup-barangay">Barangay / Area</label>
                        <input
                          id="signup-barangay"
                          className="form-control"
                          value={signup.barangay}
                          onChange={(e) => setSignupField('barangay', e.target.value)}
                          placeholder="Fairview, Quezon City"
                          required
                        />
                      </div>
                    </div>

                    <div className="customer-signup-grid">
                      <div className="customer-field-group">
                        <label htmlFor="signup-landmark">Landmark (optional)</label>
                        <input
                          id="signup-landmark"
                          className="form-control"
                          value={signup.landmark}
                          onChange={(e) => setSignupField('landmark', e.target.value)}
                          placeholder="Nearby gate, lobby, or landmark"
                        />
                      </div>

                      <div className="customer-field-group">
                        <label htmlFor="signup-gallon-label"><FiTag aria-hidden="true" /> Gallon Label / Unit Tag</label>
                        <input
                          id="signup-gallon-label"
                          className="form-control"
                          value={signup.gallonLabel}
                          onChange={(e) => setSignupField('gallonLabel', e.target.value)}
                          placeholder="e.g. T9-111, Blk 4 Lot 12"
                          maxLength={40}
                        />
                      </div>
                    </div>
                    <small>Printed on your order tickets so riders match your exact gallons every refill.</small>
                    <CustomerLocationPinPicker
                      latitude={signup.latitude}
                      longitude={signup.longitude}
                      compactHint="Optional: Pin your home once so future deliveries route straight to you."
                      onChange={(lat, lng) => setSignup((prev) => ({ ...prev, latitude: lat, longitude: lng }))}
                    />
                  </div>

                  {error && (
                    <div className="onboarding-error-box" role="alert">
                      <p className="onboarding-error">{error}</p>
                      {errorCode === 'EMAIL_ALREADY_EXISTS' && (
                        <div className="onboarding-error-actions">
                          <button
                            type="button"
                            className="onboarding-inline-btn"
                            onClick={() => {
                              setLoginEmail(signup.email.trim());
                              switchStage('signin');
                            }}
                          >
                            Back to Sign In
                          </button>
                          <button
                            type="button"
                            className="onboarding-inline-btn secondary"
                            onClick={() => openForgotPassword(signup.email.trim())}
                          >
                            Forgot Password?
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                  <button type="submit" className="btn order-primary" disabled={busy}>
                    {busy ? 'Creating account…' : 'Create Account & Send Verification'} <FiArrowRight />
                  </button>
                </form>
              </section>
            )}

            {stage === 'forgot' && (
              <section key="stage-forgot" className="onboarding-step customer-auth-stage" aria-labelledby="customer-forgot-title">
                <button type="button" className="onboarding-back" onClick={() => switchStage('signin')}>
                  <FiArrowLeft /> Back to Sign In
                </button>
                <div className="customer-auth-heading">
                  <span className="customer-auth-eyebrow">ACCOUNT RECOVERY</span>
                  <h1 id="customer-forgot-title">
                    {resetStep === 'request' ? 'Forgot your password?' : 'Set a new password'}
                  </h1>
                  <p>
                    {resetStep === 'request'
                      ? 'Enter your registered email address and we will send a password reset email.'
                      : hasRecoverySession
                        ? 'Your recovery link is confirmed. Choose a strong new password below.'
                        : `Enter the 6-digit recovery code sent to ${resetEmail} and choose a new password.`}
                  </p>
                </div>

                {statusMsg && <div className="onboarding-verified" role="status"><FiCheckCircle /> {statusMsg}</div>}
                {localResetHint && (
                  <div className="onboarding-local-code" role="status">
                    <span>Local demo recovery code:</span>
                    <strong>{localResetHint}</strong>
                  </div>
                )}

                {resetStep === 'request' ? (
                  <form onSubmit={handleRequestPasswordReset} className="onboarding-form" noValidate>
                    <label htmlFor="cust-reset-email">Registered email address</label>
                    <div className="field-with-icon">
                      <FiMail aria-hidden="true" />
                      <input
                        id="cust-reset-email"
                        type="email"
                        inputMode="email"
                        autoComplete="email"
                        value={resetEmail}
                        onChange={(e) => { setResetEmail(e.target.value); setError(''); setErrorCode(''); }}
                        placeholder="you@example.com"
                        required
                      />
                    </div>
                    {error && (
                      <div className="onboarding-error-box" role="alert">
                        <p className="onboarding-error">{error}</p>
                        {errorCode === 'ACCOUNT_NOT_REGISTERED' && (
                          <div className="onboarding-error-actions">
                            <button
                              type="button"
                              className="onboarding-inline-btn"
                              onClick={() => {
                                setSignup((prev) => ({ ...prev, email: resetEmail.trim() }));
                                switchStage('signup');
                              }}
                            >
                              Create an Account
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                    <button type="submit" className="btn order-primary" disabled={busy || !resetEmail.trim()}>
                      {busy ? 'Sending reset email…' : 'Send Reset Email'} <FiArrowRight />
                    </button>
                  </form>
                ) : (
                  <form onSubmit={handleCompletePasswordReset} className="onboarding-form" noValidate>
                    {!hasRecoverySession && (
                      <>
                        <label htmlFor="cust-reset-code">6-digit recovery code</label>
                        <input
                          id="cust-reset-code"
                          className="otp-input"
                          type="text"
                          inputMode="numeric"
                          autoComplete="one-time-code"
                          maxLength={6}
                          value={resetCode}
                          onChange={(e) => { setResetCode(e.target.value.replace(/\D/g, '')); setError(''); }}
                          placeholder="••••••"
                          required
                        />
                      </>
                    )}

                    <label htmlFor="cust-reset-new-pw">New password</label>
                    <div className="field-with-icon field-password">
                      <FiLock aria-hidden="true" />
                      <input
                        id="cust-reset-new-pw"
                        type={showResetPw ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={resetPassword}
                        onChange={(e) => { setResetPassword(e.target.value); setError(''); }}
                        placeholder="Min 8 chars, letters & numbers"
                        required
                      />
                      <button
                        type="button"
                        className="pw-toggle-btn"
                        aria-label={showResetPw ? 'Hide password' : 'Show password'}
                        onClick={() => setShowResetPw((v) => !v)}
                      >
                        {showResetPw ? <FiEyeOff /> : <FiEye />}
                      </button>
                    </div>

                    <label htmlFor="cust-reset-confirm-pw">Confirm new password</label>
                    <input
                      id="cust-reset-confirm-pw"
                      className="form-control"
                      type={showResetPw ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={resetConfirmPassword}
                      onChange={(e) => { setResetConfirmPassword(e.target.value); setError(''); }}
                      placeholder="Re-enter new password"
                      required
                    />

                    {resetPassword && (
                      <div className={`pw-strength pw-strength-${resetPwStrength.score}`} aria-live="polite">
                        <span>Strength: <strong>{resetPwStrength.label}</strong></span>
                        {!resetPwStrength.valid && <small>{resetPwStrength.errors.join(' · ')}</small>}
                      </div>
                    )}

                    {error && <p className="onboarding-error" role="alert">{error}</p>}
                    <button
                      type="submit"
                      className="btn order-primary"
                      disabled={busy || (!hasRecoverySession && resetCode.length !== 6) || !resetPassword || !resetConfirmPassword}
                    >
                      {busy ? 'Updating password…' : 'Update Password'} <FiArrowRight />
                    </button>
                    {!hasRecoverySession && (
                      <button
                        type="button"
                        className="onboarding-text-action"
                        onClick={() => { setResetStep('request'); setError(''); setStatusMsg(''); }}
                        disabled={busy}
                      >
                        <FiRefreshCw /> Use a different email or resend
                      </button>
                    )}
                  </form>
                )}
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
                  <button type="button" className="onboarding-text-action" onClick={handleResend} disabled={busy}>
                    <FiRefreshCw /> Resend Verification Email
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
            <a href="?view=business">Station Staff / Business Portal</a>
          </p>
        </main>
      </div>
    </div>
  );
}
