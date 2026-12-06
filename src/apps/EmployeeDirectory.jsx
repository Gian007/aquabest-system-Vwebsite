import { useEffect, useMemo, useState } from 'react';
import { FiUserPlus, FiUser, FiCheckCircle, FiActivity, FiBriefcase, FiEdit2, FiMail } from 'react-icons/fi';
import { managementDataAdapter } from '../services/managementDataAdapter.js';

const emptyEmployee = { lastName: '', firstName: '', email: '', phone: '', role: 'staff' };
const roleLabel = (role) => role === 'owner' ? 'Owner / Admin' : role === 'manager' ? 'Manager' : 'Staff / Operations';
const isEmployeeActive = (employee) => typeof employee.active === 'boolean'
  ? employee.active
  : employee.status === 'active' || employee.status === 'Active';

export default function EmployeeDirectory({ initialEmployees = [], orders = [], onEvent, onRefresh }) {
  const [people, setPeople] = useState(initialEmployees);
  const [selected, setSelected] = useState(null);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState(emptyEmployee);
  const [advanced, setAdvanced] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => setPeople(Array.isArray(initialEmployees) ? initialEmployees : []), [initialEmployees]);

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
      setError(err?.message || 'Could not create the employee account.');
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
      setError(err?.message || 'Could not update this employee.');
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
      setResetEmail(picked.email || '');
    } catch (err) {
      setError(err?.message || 'Could not send a temporary password to this employee.');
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
            <option value="staff">Staff / Operations</option>
            <option value="manager">Manager</option>
            <option value="owner">Owner / Admin</option>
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
        return <button key={employee.id} type="button" className={'owner-person ' + (selected === employee.id ? 'selected' : '')} onClick={() => { setSelected(selected === employee.id ? null : employee.id); setAdding(false); setAdvanced(false); }}>
          <span className="owner-avatar"><FiUser /></span>
          <span className="owner-person-name"><strong>{name}</strong><small>{roleLabel(employee.role)}</small></span>
          <span className={'owner-state ' + (active ? 'active' : '')}>{active ? 'Active' : 'Inactive'}</span>
          <FiEdit2 />
        </button>;
      }) : <div className="owner-empty"><FiUser /><strong>No employee accounts yet</strong><p>Use Add Employee to invite the first team member.</p></div>}
    </div>
    {picked && <div className="mgmt-card owner-profile">
      <div className="mgmt-section-title">
        <h2>{picked.fullName || picked.name || picked.email}</h2>
        <span className={'owner-state ' + (isEmployeeActive(picked) ? 'active' : '')}>{isEmployeeActive(picked) ? 'Active' : 'Inactive'}</span>
      </div>
      <p className="mgmt-sub">{roleLabel(picked.role)} · {picked.email || picked.phone || 'No contact information'}</p>
      <div className="mgmt-stats">
        <div className="mgmt-stat"><div className="mgmt-stat-top"><span>Assigned Orders</span><FiBriefcase /></div><strong>{assigned.length}</strong></div>
        <div className="mgmt-stat"><div className="mgmt-stat-top"><span>Finished / Ready</span><FiCheckCircle /></div><strong>{finished}</strong></div>
      </div>
      <div className="mgmt-section-title"><h2><FiActivity /> Operational Workload</h2></div>
      <p className="mgmt-sub">{assigned.length} assigned order(s); {finished} ready or completed across station refills and deliveries.</p>
      {picked.role !== 'owner' && isEmployeeActive(picked) && <form className="mgmt-card owner-form" style={{ marginTop: 12 }} onSubmit={resetTemporaryPassword}>
        <h3 className="owner-subtitle"><FiMail /> Reset Employee Password</h3>
        <div className="mgmt-field">
          <label htmlFor="employee-reset-email">Confirm employee email address</label>
          <input id="employee-reset-email" type="email" required value={resetEmail} onChange={(event) => setResetEmail(event.target.value)} autoComplete="off" />
        </div>
        <p className="mgmt-sub">A new temporary password will replace the current one and be sent to this employee. They must change it at their next sign-in.</p>
        <button className="mgmt-btn secondary" type="submit" disabled={busy || !managementDataAdapter.isSupabase || !resetEmail.trim()}>{busy ? 'Sending…' : 'Generate & Send Temporary Password'}</button>
        {!managementDataAdapter.isSupabase && <p className="mgmt-notice" role="status">Password resets require the Supabase backend.</p>}
      </form>}
      <div className="owner-actions">
        <button className="mgmt-btn secondary" type="button" disabled={busy} onClick={() => updateEmployee(picked.id, { active: !isEmployeeActive(picked) }, `Employee ${picked.fullName || picked.name} ${isEmployeeActive(picked) ? 'deactivated' : 'reactivated'}.`)}>
          {isEmployeeActive(picked) ? 'Deactivate Account' : 'Reactivate Account'}
        </button>
        <button className="mgmt-btn secondary" type="button" disabled={busy} onClick={() => setAdvanced((value) => !value)}>{advanced ? 'Hide' : 'Edit'} Role</button>
      </div>
      {advanced && <div className="mgmt-formgrid" style={{ marginTop: 12 }}>
        <div className="mgmt-field">
          <label htmlFor="employee-edit-role">Role</label>
          <select id="employee-edit-role" value={picked.role} disabled={busy} onChange={(event) => updateEmployee(picked.id, { role: event.target.value }, `Employee ${picked.fullName || picked.name} role updated to ${roleLabel(event.target.value)}.`)}>
            <option value="owner">Owner / Admin</option>
            <option value="manager">Manager</option>
            <option value="staff">Staff / Operations</option>
          </select>
        </div>
      </div>}
    </div>}
  </>;
}
