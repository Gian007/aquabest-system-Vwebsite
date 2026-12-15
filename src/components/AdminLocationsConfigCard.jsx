import { useEffect, useState } from 'react';
import { FiHome, FiPlus, FiSave } from 'react-icons/fi';
import {
  buildFloorRangeList,
  loadDeliveryLocationsConfig,
  loadLocalDeliveryLocationsConfig,
  saveDeliveryLocationsConfig
} from '../services/deliveryLocationsService.js';

export default function AdminLocationsConfigCard({ actorName = 'Admin', onSaved }) {
  const [draft, setDraft] = useState(() => loadLocalDeliveryLocationsConfig());
  const [newTowerName, setNewTowerName] = useState('');
  const [newTowerMaxFloor, setNewTowerMaxFloor] = useState('12');
  const [newFloorLabels, setNewFloorLabels] = useState({});
  const [newBuildingName, setNewBuildingName] = useState('');
  const [newBuildingFloors, setNewBuildingFloors] = useState('Lower Ground Floor (LGF), Ground Floor (GF), 2nd Floor (2F), 3rd Floor (3F)');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState('');

  useEffect(() => {
    let active = true;
    loadDeliveryLocationsConfig().then((loaded) => {
      if (active && loaded) setDraft(loaded);
    });
    return () => {
      active = false;
    };
  }, []);

  const handleAddMilanTower = () => {
    const name = newTowerName.trim();
    if (!name) return;
    if (draft.milanTowers.some((t) => t.name.toLowerCase() === name.toLowerCase())) {
      setFeedback(`"${name}" already exists in Milan Residence towers.`);
      return;
    }
    const maxF = Math.max(2, Math.min(60, Number(newTowerMaxFloor) || 12));
    const floors = buildFloorRangeList(2, maxF, { includeGround: true });
    setDraft((prev) => ({
      ...prev,
      milanTowers: [
        ...prev.milanTowers,
        { id: `milan-${Date.now()}`, name, floors, active: true }
      ]
    }));
    setNewTowerName('');
    setFeedback('');
  };

  const updateLocationFloors = (collection, locationId, update) => {
    setDraft((prev) => ({
      ...prev,
      [collection]: prev[collection].map((location) =>
        location.id === locationId
          ? { ...location, floors: update(location.floors) }
          : location
      )
    }));
  };

  const handleAddFloor = (collection, location) => {
    const labelKey = `${collection}:${location.id}`;
    const floor = String(newFloorLabels[labelKey] || '').trim();
    if (!floor) return;
    if (location.floors.some((item) => item.toLowerCase() === floor.toLowerCase())) {
      setFeedback(`"${floor}" is already in ${location.name}.`);
      return;
    }
    updateLocationFloors(collection, location.id, (floors) => [...floors, floor]);
    setNewFloorLabels((prev) => ({ ...prev, [labelKey]: '' }));
    setFeedback('');
  };

  const handleRemoveFloor = (collection, location, floor) => {
    if (location.floors.length <= 1) {
      setFeedback(`${location.name} must keep at least one floor option.`);
      return;
    }
    updateLocationFloors(collection, location.id, (floors) => floors.filter((item) => item !== floor));
    setFeedback('');
  };

  const renderFloorEditor = (collection, location) => {
    const labelKey = `${collection}:${location.id}`;
    return (
      <div className="mgmt-field" style={{ margin: 0 }}>
        <label style={{ fontSize: 11.5 }}>Floor options shown when customer selects {location.name}</label>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {location.floors.map((floor) => (
            <span
              key={floor}
              className="mgmt-pill"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              {floor}
              <button
                type="button"
                aria-label={`Remove ${floor} from ${location.name}`}
                title={`Remove ${floor}`}
                onClick={() => handleRemoveFloor(collection, location, floor)}
                disabled={location.floors.length <= 1}
                style={{ border: 0, background: 'transparent', color: 'inherit', cursor: location.floors.length <= 1 ? 'not-allowed' : 'pointer', padding: 0, fontWeight: 800 }}
              >
                ×
              </button>
            </span>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
          <input
            aria-label={`New floor option for ${location.name}`}
            value={newFloorLabels[labelKey] || ''}
            onChange={(e) => setNewFloorLabels((prev) => ({ ...prev, [labelKey]: e.target.value }))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAddFloor(collection, location);
              }
            }}
            placeholder="e.g. 75th Floor (75F)"
            maxLength={48}
          />
          <button type="button" className="ab-table-btn" onClick={() => handleAddFloor(collection, location)}>
            <FiPlus size={13} aria-hidden="true" /> Add Floor
          </button>
        </div>
      </div>
    );
  };

  const handleToggleTower = (towerId) => {
    setDraft((prev) => ({
      ...prev,
      milanTowers: prev.milanTowers.map((t) =>
        t.id === towerId ? { ...t, active: !t.active } : t
      )
    }));
  };

  const handleAddAyalaBuilding = () => {
    const name = newBuildingName.trim();
    if (!name) return;
    if (draft.ayalaBuildings.some((b) => b.name.toLowerCase() === name.toLowerCase())) {
      setFeedback(`"${name}" already exists in Ayala Commercial buildings.`);
      return;
    }
    const floors = newBuildingFloors
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    setDraft((prev) => ({
      ...prev,
      ayalaBuildings: [
        ...prev.ayalaBuildings,
        {
          id: `ayala-${Date.now()}`,
          name,
          floors: floors.length ? floors : ['Ground Floor (GF)', 'Not Applicable (N/A)'],
          active: true
        }
      ]
    }));
    setNewBuildingName('');
    setFeedback('');
  };

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    setFeedback('');
    try {
      const res = await saveDeliveryLocationsConfig(draft, { actorName });
      setDraft(res.config);
      const msg = res.persistedToSupabase
        ? 'Delivery locations, towers, and per-tower floor options saved to Supabase.'
        : 'Delivery locations, towers, and per-tower floor options saved locally (apply pending DB migration for central sync).';
      setFeedback(msg);
      onSaved?.(msg, res.config);
    } catch (err) {
      setFeedback(err?.message || 'Could not save delivery location configuration.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mgmt-card owner-schedule-card" style={{ marginTop: 14 }}>
      <div className="owner-schedule-head">
        <div>
          <strong>
            <FiHome size={16} aria-hidden="true" /> Delivery Locations, Towers &amp; Floors Configuration
          </strong>
          <p className="mgmt-sub" style={{ margin: '4px 0 0' }}>
            Configure available Milan Residence towers, per-tower floor dropdown options, and Ayala Commercial buildings shared by Customer Checkout and POS Delivery. Historical saved addresses are always preserved.
          </p>
        </div>
        <span className="mgmt-pill">
          {draft.milanTowers.filter((t) => t.active).length} Milan Towers · {draft.ayalaBuildings.filter((b) => b.active).length} Ayala Areas
        </span>
      </div>

      <p className="mgmt-notice" role="status" style={{ marginTop: 10, fontSize: 12.5 }}>
        <strong>Admin Confirmation Note:</strong> Starter tower and floor presets are editable below. Confirm actual active building towers and floor ranges before going live — no source code edits are required to add future towers or floors.
      </p>

      {/* Milan Residence Towers */}
      <div style={{ marginTop: 12 }}>
        <strong style={{ display: 'block', fontSize: 13.5, marginBottom: 8 }}>Milan Residence Towers &amp; Per-Tower Floors</strong>
        <div style={{ display: 'grid', gap: 8 }}>
          {draft.milanTowers.map((tower) => (
            <div
              key={tower.id}
              style={{
                padding: '10px 12px',
                borderRadius: 10,
                border: '1px solid var(--a-line, rgba(16,42,92,0.14))',
                background: tower.active ? 'var(--a-surface-subtle, rgba(16,42,92,0.03))' : 'rgba(148,163,184,0.12)',
                display: 'grid',
                gap: 6
              }}
            >
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <strong>{tower.name}</strong>
                  <span className={'mgmt-pill ' + (tower.active ? 'ok' : 'warn')}>
                    {tower.active ? 'Active' : 'Inactive'}
                  </span>
                  <small className="mgmt-sub">{tower.floors.length} floor option(s)</small>
                </div>
                <button
                  type="button"
                  className="ab-table-btn"
                  onClick={() => handleToggleTower(tower.id)}
                >
                  {tower.active ? 'Deactivate' : 'Activate'}
                </button>
              </div>
              {renderFloorEditor('milanTowers', tower)}
            </div>
          ))}
        </div>

        <div className="mgmt-formgrid" style={{ marginTop: 10, alignItems: 'end' }}>
          <div className="mgmt-field" style={{ margin: 0 }}>
            <label htmlFor="new-milan-tower">Add Milan Tower</label>
            <input
              id="new-milan-tower"
              value={newTowerName}
              onChange={(e) => setNewTowerName(e.target.value)}
              placeholder="e.g. Tower 5 or Tower 11"
              maxLength={40}
            />
          </div>
          <div className="mgmt-field" style={{ margin: 0 }}>
            <label htmlFor="new-milan-max-floor">Highest Floor Number (auto-builds GF..NF)</label>
            <input
              id="new-milan-max-floor"
              type="number"
              min="2"
              max="60"
              value={newTowerMaxFloor}
              onChange={(e) => setNewTowerMaxFloor(e.target.value)}
            />
          </div>
          <button type="button" className="mgmt-btn secondary" onClick={handleAddMilanTower}>
            <FiPlus size={14} aria-hidden="true" /> Add Tower
          </button>
        </div>
      </div>

      {/* Ayala Commercial Buildings */}
      <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--a-line, rgba(16,42,92,0.14))' }}>
        <strong style={{ display: 'block', fontSize: 13.5, marginBottom: 8 }}>Ayala Commercial Buildings &amp; Areas</strong>
        <div style={{ display: 'grid', gap: 8 }}>
          {draft.ayalaBuildings.map((bldg) => (
            <div
              key={bldg.id}
              style={{
                padding: '10px 12px',
                borderRadius: 10,
                border: '1px solid var(--a-line, rgba(16,42,92,0.14))',
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8
              }}
            >
              <div style={{ display: 'grid', gap: 8, flex: '1 1 420px' }}>
                <strong>{bldg.name}</strong>{' '}
                <span className={'mgmt-pill ' + (bldg.active ? 'ok' : 'warn')}>{bldg.active ? 'Active' : 'Inactive'}</span>
                {renderFloorEditor('ayalaBuildings', bldg)}
              </div>
              <button
                type="button"
                className="ab-table-btn"
                onClick={() =>
                  setDraft((prev) => ({
                    ...prev,
                    ayalaBuildings: prev.ayalaBuildings.map((b) =>
                      b.id === bldg.id ? { ...b, active: !b.active } : b
                    )
                  }))
                }
              >
                {bldg.active ? 'Deactivate' : 'Activate'}
              </button>
            </div>
          ))}
        </div>

        <div className="mgmt-formgrid" style={{ marginTop: 10, alignItems: 'end' }}>
          <div className="mgmt-field" style={{ margin: 0 }}>
            <label htmlFor="new-ayala-bldg">Add Ayala Building / Area</label>
            <input
              id="new-ayala-bldg"
              value={newBuildingName}
              onChange={(e) => setNewBuildingName(e.target.value)}
              placeholder="e.g. Ayala Technohub Annex"
              maxLength={60}
            />
          </div>
          <div className="mgmt-field" style={{ margin: 0 }}>
            <label htmlFor="new-ayala-floors">Supported Floors (comma-separated)</label>
            <input
              id="new-ayala-floors"
              value={newBuildingFloors}
              onChange={(e) => setNewBuildingFloors(e.target.value)}
            />
          </div>
          <button type="button" className="mgmt-btn secondary" onClick={handleAddAyalaBuilding}>
            <FiPlus size={14} aria-hidden="true" /> Add Area
          </button>
        </div>
      </div>

      {feedback && (
        <div className="mgmt-notice" role="status" style={{ marginTop: 12, marginBottom: 0 }}>
          {feedback}
        </div>
      )}

      <div className="owner-actions" style={{ marginTop: 12 }}>
        <button type="button" className="mgmt-btn" disabled={saving} onClick={handleSave}>
          <FiSave size={15} aria-hidden="true" /> {saving ? 'Saving…' : 'Save Delivery Locations & Floors'}
        </button>
      </div>
    </div>
  );
}
