import { useCallback, useEffect, useRef, useState } from 'react';
import { supabaseConfigured } from '../services/supabaseClient.js';
import { isDemoProfileMode, loadAvatarBlob, loadPersonalProfile } from '../services/personalProfileService.js';

export function usePersonalProfile(userId) {
  const demoMode = isDemoProfileMode();
  const enabled = Boolean(userId && (supabaseConfigured || demoMode));
  const [state, setState] = useState(null);
  const [request, setRequest] = useState(0);
  const [avatar, setAvatar] = useState(null);
  const appliedTheme = useRef(null);
  const reload = useCallback(() => setRequest((previous) => previous + 1), []);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let newestRequest = 0;
    const load = async () => {
      const requestNumber = ++newestRequest;
      try {
        const profile = await loadPersonalProfile(userId);
        if (!active || requestNumber !== newestRequest) return;
        setState({ userId, profile, error: '' });
        const nextTheme = userId + '/' + (profile.theme || '');
        if (appliedTheme.current !== nextTheme) {
          appliedTheme.current = nextTheme;
          if (profile.theme) window.dispatchEvent(new CustomEvent('aquabest:theme', { detail: profile.theme }));
        }
      } catch (error) {
        if (active && requestNumber === newestRequest) setState({ userId, profile: null, error: error.message });
      }
    };
    load();
    window.addEventListener('focus', load);
    window.addEventListener('aquabest:profile-updated', load);
    return () => {
      active = false;
      window.removeEventListener('focus', load);
      window.removeEventListener('aquabest:profile-updated', load);
    };
  }, [enabled, userId, request]);

  const profile = enabled && state?.userId === userId ? state.profile : null;
  const avatarPath = profile?.avatar_path;
  const demoAvatarUrl = demoMode ? (profile?.avatar_data_url || '') : '';

  useEffect(() => {
    if (!avatarPath || demoMode) return;
    let active = true;
    let url;
    loadAvatarBlob(avatarPath).then((blob) => {
      if (!active) return;
      url = URL.createObjectURL(blob);
      setAvatar({ path: avatarPath, url });
    }).catch(() => {});
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [avatarPath, demoMode]);

  return {
    enabled,
    isDemo: demoMode,
    loading: enabled && state?.userId !== userId,
    error: enabled && state?.userId === userId ? state.error : '',
    profile,
    userId,
    avatarUrl: demoMode ? demoAvatarUrl : (avatarPath && avatar?.path === avatarPath ? avatar.url : ''),
    reload
  };
}
