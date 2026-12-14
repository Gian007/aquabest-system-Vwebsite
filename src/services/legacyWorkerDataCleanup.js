/** Legacy keys are cleared when the authenticated worker workspace opens. */
export const LEGACY_WORKER_STORAGE_KEYS=Object.freeze({
 orders:'aquabest-staff-operations-demo-v1',
 trips:'aquabest-staff-trips-demo-v1',
 settings:'aquabest-staff-dashboard-settings-v1',
 notifications:'aquabest-staff-notifications-demo-v1',
 notificationPrefs:'aquabest-staff-notification-prefs-v1'
});

export function clearWorkerLocalData(){
 try{
  Object.values(LEGACY_WORKER_STORAGE_KEYS).forEach((key)=>localStorage.removeItem(key));
  [
   'aquabest-offline-outbox-v1',
   'aquabest-manager-remittance-v2',
   'aquabest-manager-refill-activity-v2',
   'aquabest-manager-delivery-verification-demo-v1',
   'aquabest-business-demo-session-v1'
  ].forEach((key)=>localStorage.removeItem(key));
 }catch{}
 if(typeof indexedDB!=='undefined'){
  try{indexedDB.deleteDatabase('aquabest-staff-proof-demo-v1');}catch{}
 }
}

/**
 * Backend interface checklist (not implemented):
 * signIn(email,password) -> authenticated user & server-managed session
 * getMyProfile() -> {id, email, role, branchId}
 * getQueue({branchId,status}) / getMyTasks()
 * claimTasks({orderIds,expectedVersions}) -> authoritative assignments
 * dispatchTrip({orderIds,idempotencyKey}) -> trip and order states
 * confirmDelivery({orderId,proofId,cashCollected,idempotencyKey})
 * uploadProof({orderId,file}) -> durable object storage
 * getNotifications() / markNotificationsRead(ids)
 * getSettings() / saveSettings(payload)
 *
 * All mutations must be authorized server-side. Legacy browser values
 * must never be treated as proof of identity, payment, or order ownership.
 */
