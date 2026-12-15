import { useEffect, useMemo, useState } from 'react';
import { formatUserFacingSupabaseError } from '../services/supabaseClient.js';
import { FiUserPlus, FiUser, FiCheckCircle, FiActivity, FiBriefcase, FiEdit2, FiKey, FiMail, FiPhone, FiShield, FiX } from 'react-icons/fi';
import { managementDataAdapter } from '../services/managementDataAdapter.js';
import ProfileAvatar from '../components/ProfileAvatar.jsx';
import {
  OPERATIONAL_PERMISSION_META,
  loadEmployeePermissionsMap,
  loadLocalEmployeePermissionsMap,
  normalizePrimaryRole,
  resolveEmployeePermissions,
  saveEmployeePermissions
} from '../services/rbacPermissionsService.js';

const emptyEmployee = { lastName: '', firstName: '', email: '', phone: '', role: 'staff' };
const roleLabel = (role) => role === 'owner' ? 'Admin' : role === 'manager' ? 'Manager' : 'Staff (Operations & Delivery)';
const isEmployeeActive = (employee) => typeof employee.active === 'boolean'
  ? employee.active
  : employee.status === 'active' || employee.status === 'Active';

export default function EmployeeDirectory({ initialEmployees = [], orders = [], currentActorId = '', actorName = 'Admin', onEvent, onRefresh }) {
  const [people, setPeople] = useState(initialEmployees);
  const [selected, setSelected] = useState(null);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState(emptyEmployee);
  const [advanced, setAdvanced] = useState(false);
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [permMap, setPermMap] = useState(() => loadLocalEmployeePermissionsMap());
  const [permFeedback, setPermFeedback] = useState('');

  useEffect(() => setPeople(Array.isArray(initialEmployees) ? initialEmployees : []), [initialEmployees]);
  useEffect(() => {
    let active = true;
    loadEmployeePermissionsMap().then((loaded) => {
      if (active && loaded) setPermMap(loaded);
    });
    return () => {
      active = false;
    };
  }, []);

  const picked = people.find((employee) => employee.id === selected);
  const assigned = useMemo(() => orders.filter((order) => order.assigned === picked?.name), [orders, picked?.name]);
  const finished = assigned.filter((order) => ['Completed', 'Ready', 'Delivered'].includes(order.status)).length;

  const refresh = async () => {
    if (onRefresh) await onRefresh();
  };

  useEffect(() => setResetEmail(picked?.email || ''), [picked?.id, picked?.email]);

  const invite = async (event) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const fullName = [draft.firstName.trim(), draft.lastName.trim()].filter(Boolean).join(' ');
      const created = await managementDataAdapter.inviteEmployee({
        firstName: draft.firstName.trim(),
        lastName: draft.lastName.trim(),
        fullName,
        email: draft.email.trim().toLowerCase(),
        phone: draft.phone.trim(),
        role: draft.role
      });
      onEvent?.(created?.invited && created?.emailSent
        ? `Temporary password sent to ${draft.email.trim().toLowerCase()}. They must replace it on their first sign-in.`
        : `The existing account for ${draft.email.trim().toLowerCase()} was linked to this employee record. No new setup email was sent.`);
      setAdding(false);
      setDraft(emptyEmployee);
      await refresh();
      if (created?.employee?.id) setSelected(created.employee.id);
    } catch (err) {
      setError(formatUserFacingSupabaseError(err, 'employee-create'));
    } finally {
      setBusy(false);
    }
  };

  const updateEmployee = async (id, patch, description) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await managementDataAdapter.updateEmployee(id, patch);
      onEvent?.(description);
      await refresh();
    } catch (err) {
      setError(formatUserFacingSupabaseError(err, 'employee-update'));
    } finally {
      setBusy(false);
    }
  };

  const resetTemporaryPassword = async (event) => {
    event.preventDefault();
    if (!picked || busy) return;
    setBusy(true);
    setError('');
    try {
      await managementDataAdapter.inviteEmployee({
        action: 'reset_password',
        employeeId: picked.id,
        email: resetEmail.trim().toLowerCase()
      });
      onEvent?.(`A new temporary password was sent to ${resetEmail.trim().toLowerCase()}. The employee must change it at the next sign-in.`);
      setResetModalOpen(false);
      setResetEmail(picked.email || '');
    } catch (err) {
      setError(formatUserFacingSupabaseError(err, 'employee-password-reset'));
    } finally {
      setBusy(false);
    }
  };

  return <>
    <div className="mgmt-heading">
      <div className="overline">Team directory</div>
      <h1>Employee Management</h1>
      <p>Manage employee access and review workload from Supabase.</p>
    </div>
    <div className="owner-actions" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
      <span className="mgmt-sub">{people.filter(isEmployeeActive).length} active · {people.length} employee accounts</span>
      <button className="mgmt-btn" type="button" onClick={() => { setAdding((value) => !value); setSelected(null); setError(''); }}>
        <FiUserPlus /> Add Employee
      </button>
    </div>
    {error && <p className="mgmt-notice" role="alert">{error}</p>}
    {adding && <form className="mgmt-card owner-form" onSubmit={invite}>
        <h2 className="owner-subtitle">Create Employee Account</h2>
      <div className="mgmt-formgrid">
        <div className="mgmt-field">
          <label htmlFor="employee-last-name">Last Name</label>
          <input id="employee-last-name" value={draft.lastName} onChange={(event) => setDraft((value) => ({ ...value, lastName: event.target.value }))} placeholder="Last name" autoComplete="family-name" required />
        </div>
        <div className="mgmt-field">
          <label htmlFor="employee-first-name">First Name</label>
          <input id="employee-first-name" value={draft.firstName} onChange={(event) => setDraft((value) => ({ ...value, firstName: event.target.value }))} placeholder="First name" autoComplete="given-name" required />
        </div>
        <div className="mgmt-field">
          <label htmlFor="employee-email">Work Email Address</label>
          <input id="employee-email" type="email" value={draft.email} onChange={(event) => setDraft((value) => ({ ...value, email: event.target.value }))} placeholder="employee@example.com" autoComplete="email" required />
        </div>
        <div className="mgmt-field">
          <label htmlFor="employee-phone">Mobile Number</label>
          <input id="employee-phone" type="tel" value={draft.phone} onChange={(event) => setDraft((value) => ({ ...value, phone: event.target.value }))} placeholder="09XX XXX XXXX" autoComplete="tel" required />
        </div>
        <div className="mgmt-field">
          <label htmlFor="employee-role">Role</label>
          <select id="employee-role" value={draft.role} onChange={(event) => setDraft((value) => ({ ...value, role: event.target.value }))}>
            <option value="staff">Staff (Operations &amp; Delivery)</option>
            <option value="manager">Manager</option>
            <option value="owner">Admin</option>
          </select>
        </div>
      </div>
      <p className="mgmt-sub">A randomly generated temporary password will be emailed to the employee. Their workspace stays locked until they replace it on first sign-in.</p>
      <div className="owner-actions">
        <button className="mgmt-btn" type="submit" disabled={busy || !managementDataAdapter.isSupabase}>{busy ? 'Creating…' : 'Create Account & Send Temporary Password'}</button>
        <button className="mgmt-btn secondary" type="button" onClick={() => { setAdding(false); setError(''); }}>Cancel</button>
      </div>
      {!managementDataAdapter.isSupabase && <p className="mgmt-notice" role="status">Employee accounts require the Supabase backend.</p>}
    </form>}
    <div className="mgmt-card owner-directory">
      {people.length ? people.map((employee) => {
        const active = isEmployeeActive(employee);
        const name = employee.fullName || employee.name || employee.email || 'Employee';
        return <button key={employee.id} type="button" className={'owner-person ' + (selected === employee.id ? 'selected' : '')} onClick={() => { setSelected(selected === employee.id ? null : employee.id); setAdding(false); setAdvanced(false); setResetModalOpen(false); }}>
          <ProfileAvatar name={name} src={employee.avatarUrl} className="ab-avatar-badge" />
          <span className="owner-person-name"><strong>{name}</strong><small>{roleLabel(employee.role)}{employee.email ? ` · ${employee.email}` : ''}</small></span>
          <span className={'owner-state ' + (active ? 'active' : '')}>{active ? 'Active' : 'Inactive'}</span>
          <FiEdit2 />
        </button>;
      }) : <div className="owner-empty"><FiUser /><strong>No employee accounts yet</strong><p>Use Add Employee to invite the first team member.</p></div>}
    </div>
    {picked && (() => {
      const displayName = picked.fullName || picked.name || picked.email || 'Employee';
      const active = isEmployeeActive(picked);
      const isOperationsStaff = String(picked.role || '').toLowerCase() === 'staff';
      return (
        <div className="mgmt-card owner-profile">
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', paddingBottom: 14, borderBottom: '1px solid var(--a-line, #e2eaf5)' }}>
            <ProfileAvatar
              name={displayName}
              src={picked.avatarUrl}
              className="ab-avatar-badge"
              style={{ width: 52, height: 52, fontSize: 17, borderRadius: 14 }}
            />
            <div style={{ flex: 1, minWidth: 180 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <h2 style={{ margin: 0, fontSize: 18 }}>{displayName}</h2>
                <span className={'owner-state ' + (active ? 'active' : '')}>{active ? 'Active' : 'Inactive'}</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginTop: 6 }}>
                <span className="ab-activity-pill is-loyal">
                  <FiShield size={11} aria-hidden="true" /> {roleLabel(picked.role)}
                </span>
                {picked.email && (
                  <span className="mgmt-sub" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <FiMail size={12} aria-hidden="true" /> {picked.email}
                  </span>
                )}
                {picked.phone && (
                  <span className="mgmt-sub" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <FiPhone size={12} aria-hidden="true" /> {picked.phone}
                  </span>
                )}
              </div>
            </div>
          </div>

          {isOperationsStaff ? (
            <>
              <div className="mgmt-stats" style={{ marginTop: 14 }}>
                <div className="mgmt-stat"><div className="mgmt-stat-top"><span>Assigned Orders</span><FiBriefcase /></div><strong className="tnum">{assigned.length}</strong></div>
                <div className="mgmt-stat"><div className="mgmt-stat-top"><span>Finished / Ready</span><FiCheckCircle /></div><strong className="tnum">{finished}</strong></div>
              </div>
              <div className="mgmt-section-title"><h2><FiActivity /> Operational Workload</h2></div>
              <p className="mgmt-sub">{assigned.length} assigned order(s); {finished} ready or completed across station refills and deliveries.</p>
            </>
          ) : (
            <p className="mgmt-sub" style={{ marginTop: 14 }}>
              {picked.role === 'owner'
                ? 'Admin monitoring & configuration access: performance monitoring, sales reports, bottle/order/delivery oversight, accounts & permissions, policies, products, locations, and audit logs. Admin cannot directly operate POS or execute routine fulfillment.'
                : 'Manager supervision access: daily operations queue, task assignment, exception handling, payment verification, inventory/remittance supervision. POS access requires explicit can_pos permission below.'}
            </p>
          )}

          {/* Granular Operational Permissions (REV-01) */}
          <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--a-line, #e2eaf5)' }}>
            <strong style={{ display: 'block', fontSize: 13.5, marginBottom: 6 }}>
              Operational Permissions ({roleLabel(picked.role)})
            </strong>
            {normalizePrimaryRole(picked.role) === 'owner' ? (
              <p className="mgmt-sub" style={{ margin: 0 }}>
                Admin accounts are strictly monitoring and configuration accounts. Operational POS, preparation, delivery, and payment collection permissions cannot be assigned to Admin. Use a separate Staff or Manager account for operational duties.
              </p>
            ) : (() => {
              const targetRole = normalizePrimaryRole(picked.role);
              const effectivePerms = resolveEmployeePermissions({
                role: targetRole,
                employeeId: picked.id,
                userId: picked.userId || picked.user_id,
                email: picked.email,
                explicitPermissions: picked.permissions,
                permissionsMap: permMap
              });
              const applicableMeta = OPERATIONAL_PERMISSION_META.filter((m) => m.applicableRoles.includes(targetRole));
              return (
                <div style={{ display: 'grid', gap: 8 }}>
                  {applicableMeta.map((meta) => {
                    const checked = Boolean(effectivePerms[meta.key]);
                    return (
                      <label
                        key={meta.key}
                        style={{
                          display: 'flex',
                          alignItems: 'flex-start',
                          justifyContent: 'space-between',
                          gap: 10,
                          padding: '8px 10px',
                          borderRadius: 10,
                          border: '1px solid var(--a-line, rgba(16,42,92,0.14))',
                          cursor: busy ? 'not-allowed' : 'pointer'
                        }}
                      >
                        <span>
                          <strong style={{ display: 'block', fontSize: 13 }}>{meta.label}</strong>
                          <small className="mgmt-sub">{meta.description}</small>
                        </span>
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={busy}
                          onChange={async (e) => {
                            const nextPerms = { ...effectivePerms, [meta.key]: e.target.checked };
                            setBusy(true);
                            setError('');
                            setPermFeedback('');
                            try {
                              const res = await saveEmployeePermissions(picked, nextPerms, {
                                actorName,
                                actorId: currentActorId
                              });
                              setPermMap(loadLocalEmployeePermissionsMap());
                              const msg = `${displayName}: ${meta.label} ${e.target.checked ? 'enabled' : 'disabled'}${res.persistedToSupabase ? ' (saved to Supabase)' : ' (saved locally)'}.`;
                              setPermFeedback(msg);
                              onEvent?.(msg);
                            } catch (err) {
                              setError(formatUserFacingSupabaseError(err, 'employee-permissions'));
                            } finally {
                              setBusy(false);
                            }
                          }}
                        />
                      </label>
                    );
                  })}
                  {permFeedback && <p className="mgmt-notice" role="status" style={{ margin: 0 }}>{permFeedback}</p>}
                </div>
              );
            })()}
          </div>

          <div className="owner-actions" style={{ marginTop: 14 }}>
            {picked.role !== 'owner' && active && (
              <button
                className="mgmt-btn secondary"
                type="button"
                disabled={busy}
                onClick={() => {
                  setResetEmail(picked.email || '');
                  setError('');
                  setResetModalOpen(true);
                }}
              >
                <FiKey /> Reset Password
              </button>
            )}
            <button
              className="mgmt-btn secondary"
              type="button"
              disabled={busy}
              onClick={() => updateEmployee(picked.id, { active: !active }, `Employee ${displayName} ${active ? 'deactivated' : 'reactivated'}.`)}
            >
              {active ? 'Deactivate Account' : 'Reactivate Account'}
            </button>
            <button className="mgmt-btn secondary" type="button" disabled={busy} onClick={() => setAdvanced((value) => !value)}>
              {advanced ? 'Hide Role' : 'Edit Role'}
            </button>
          </div>

          {advanced && (
            <div className="mgmt-formgrid" style={{ marginTop: 12 }}>
              <div className="mgmt-field">
                <label htmlFor="employee-edit-role">Role</label>
                <select
                  id="employee-edit-role"
                  value={picked.role}
                  disabled={busy}
                  onChange={(event) => updateEmployee(picked.id, { role: event.target.value }, `Employee ${displayName} role updated to ${roleLabel(event.target.value)}.`)}
                >
                  <option value="owner">Admin (Monitoring &amp; Configuration)</option>
                  <option value="manager">Manager</option>
                  <option value="staff">Staff (Operations &amp; Delivery)</option>
                </select>
              </div>
            </div>
          )}
        </div>
      );
    })()}

    {resetModalOpen && picked && (
      <div className="mgmt-drawer" role="presentation" onClick={() => !busy && setResetModalOpen(false)}>
        <div
          className="mgmt-sheet"
          role="dialog"
          aria-modal="true"
          aria-label="Reset employee password"
          style={{ maxWidth: 440, borderRadius: 20 }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="mgmt-sheet-head">
            <h2 style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <FiKey size={18} aria-hidden="true" /> Reset Employee Password
            </h2>
            <button type="button" className="mgmt-icobtn" aria-label="Close password reset modal" disabled={busy} onClick={() => setResetModalOpen(false)}>
              <FiX />
            </button>
          </div>
          <form onSubmit={resetTemporaryPassword} style={{ display: 'grid', gap: 12 }}>
            <p className="mgmt-sub" style={{ margin: 0 }}>
              Send a new temporary password for <strong>{picked.fullName || picked.name}</strong>. Their workspace will lock until they set a private password on next sign-in.
            </p>
            <div className="mgmt-field" style={{ margin: 0 }}>
              <label htmlFor="employee-reset-email">Confirm employee email address</label>
              <input
                id="employee-reset-email"
                type="email"
                required
                value={resetEmail}
                onChange={(event) => setResetEmail(event.target.value)}
                autoComplete="off"
              />
            </div>
            {error && <p className="mgmt-notice" role="alert" style={{ margin: 0 }}>{error}</p>}
            {!managementDataAdapter.isSupabase && (
              <p className="mgmt-notice" role="status" style={{ margin: 0 }}>Password resets require the Supabase backend.</p>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
              <button type="button" className="mgmt-btn secondary" disabled={busy} onClick={() => setResetModalOpen(false)}>
                Cancel
              </button>
              <button className="mgmt-btn" type="submit" disabled={busy || !managementDataAdapter.isSupabase || !resetEmail.trim()}>
                <FiMail /> {busy ? 'Sending…' : 'Send Temporary Password'}
              </button>
            </div>
          </form>
        </div>
      </div>
    )}
  </>;
}
