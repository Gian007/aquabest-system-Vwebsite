export function authFeedback(error, action = 'signin') {
  const code = String(error?.code || '').toLowerCase();
  const status = Number(error?.status || 0);
  const message = String(error?.message || '').toLowerCase();
  if (status === 429 || code.includes('rate_limit')) return 'Too many requests. Wait a minute and try again.';
  if (status >= 500 || /failed to fetch|network|timeout/.test(message) || error?.name === 'AuthRetryableFetchError') {
    return 'Unable to connect to AquaBest. Check your connection and try again.';
  }
  if (action === 'signin') return 'Could not sign in. Check your email and password, verify your email if needed, or request a password reset.';
  if (action === 'verify') return 'The code could not be verified. Check the code or request a new one.';
  if (action === 'reset') {
    if (code === 'same_password') return 'Choose a password different from your current password.';
    if (code === 'weak_password') return 'Choose a stronger password and try again.';
    if (code === 'reauthentication_needed' || code === 'reauthentication_not_valid') return 'Request a security code, enter it, and retry.';
    if (code === 'invalid_credentials') return 'Check your current password and try again.';
    return 'Could not update your password. Request a fresh reset link or sign in again and retry.';
  }
  return 'This request could not be completed. Please try again.';
}

export function isAccountExistenceResponse(error) {
  return ['user_not_found','email_not_found','user_already_exists','email_exists'].includes(error?.code) ||
    /user not found|already (registered|exists)/i.test(String(error?.message || ''));
}
