import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getDefaultOperatingSchedule,
  normalizeOperatingSchedule,
  formatOperatingScheduleSummary,
  isDateClosedBySchedule
} from '../src/services/operatingScheduleService.js';
import {
  classifyAuditCategory,
  loadAuditHistory,
  recordAuditEvent
} from '../src/services/auditLogService.js';

function withMemoryStorage(fn) {
  const store = new Map();
  const prev = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
  };
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      if (prev === undefined) delete globalThis.localStorage;
      else globalThis.localStorage = prev;
    });
}

test('default operating schedule opens Mon–Sat and closes Sunday', () => {
  const schedule = getDefaultOperatingSchedule();
  assert.deepEqual(schedule.openDays, [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(schedule.closedDays, [0]);
  assert.equal(isDateClosedBySchedule('2026-10-25', schedule), true);  // Sunday
  assert.equal(isDateClosedBySchedule('2026-10-31', schedule), false); // Saturday

  const summary = formatOperatingScheduleSummary(schedule);
  assert.match(summary.openLabel, /Mon–Sat/);
  assert.match(summary.closedLabel, /Sun/);
});

test('normalizeOperatingSchedule guards openDays and derives closedDays', () => {
  const custom = normalizeOperatingSchedule({
    openDays: [1, 2, 3, 4, 5],
    openTime: '08:00',
    closeTime: '18:00',
    deliveryFee: 35,
    lowStockThreshold: 20
  });
  assert.deepEqual(custom.openDays, [1, 2, 3, 4, 5]);
  assert.deepEqual(custom.closedDays, [0, 6]);
  assert.equal(String(custom.deliveryFee), '35');
  assert.equal(String(custom.lowStockThreshold), '20');
});

test('auditLogService records events locally and merges operational history', async () => {
  await withMemoryStorage(async () => {
    assert.equal(classifyAuditCategory({ action: 'payment_config_updated' }), 'Payments');
    assert.equal(classifyAuditCategory({ action: 'operating_schedule_updated' }), 'Settings');
    assert.equal(classifyAuditCategory({ entityType: 'employee' }), 'Employees');

    await recordAuditEvent({
      category: 'Settings',
      action: 'operating_schedule_updated',
      entityType: 'business_settings',
      entityId: 'operating_schedule',
      description: 'Updated operating schedule to Mon–Sat (Closed: Sun)',
      actorName: 'Owner / Super Admin'
    });

    const history = await loadAuditHistory({
      orders: [
        { id: 'AB-101', customer: 'Juan', amount: 150, status: 'Completed', date: '2026-11-27', createdAt: '2026-11-27T08:00:00Z' }
      ],
      expenses: [
        { id: 'EXP-1', category: 'Electricity', amount: 450, date: '2026-11-26' }
      ],
      stockLog: [],
      employees: []
    });

    assert.ok(history.length >= 3, 'Expected recorded settings event plus derived order and expense history');
    assert.equal(history[0].category, 'Settings');
    assert.match(history[0].description, /operating schedule/i);
    assert.ok(history.some((e) => e.entityId === 'AB-101'));
    assert.ok(history.some((e) => e.category === 'Expenses' && e.entityId === 'EXP-1'));
  });
});
