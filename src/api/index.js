import api from './client'

// ── Auth ────────────────────────────────────────────────
export const authApi = {
  login: (data) => api.post('/auth/login', data),
  me: () => api.get('/auth/me'),
  logout: () => api.post('/auth/logout'),
}

// ── Users ────────────────────────────────────────────────
export const usersApi = {
  list: (params) => api.get('/users', { params }),
  get: (id) => api.get(`/users/${id}`),
  create: (data) => api.post('/users', data),
  update: (id, data) => api.patch(`/users/${id}`, data),
  delete: (id) => api.delete(`/users/${id}`),
}

// ── Bus Groups ───────────────────────────────────────────
export const groupsApi = {
  list: (params) => api.get('/groups', { params }),
  get: (id) => api.get(`/groups/${id}`),
  create: (data) => api.post('/groups', data),
  update: (id, data) => api.patch(`/groups/${id}`, data),
  delete: (id) => api.delete(`/groups/${id}`),
}

// ── Routes & Stops ───────────────────────────────────────
export const routesApi = {
  list: (params) => api.get('/routes', { params }),
  get: (id) => api.get(`/routes/${id}`),
  create: (data) => api.post('/routes', data),
  update: (id, data) => api.patch(`/routes/${id}`, data),
  delete: (id) => api.delete(`/routes/${id}`),

  importCsv: (formData) => api.post('/routes/import', formData, {
    headers: { 'Content-Type': undefined },
  }),

  // Two-step import with conflict detection
  previewImport: (formData) => api.post('/routes/import/preview', formData, {
    headers: { 'Content-Type': undefined },
  }),
  confirmImport: (payload) => api.post('/routes/import/confirm', payload),

  // Stop search
  searchStops: (q, limit = 10) => api.get(`/stops/search`, { params: { q, limit } }),

  // Stops
  addStop: (routeId, data) => api.post(`/routes/${routeId}/stops`, data),
  updateStop: (routeId, stopId, data) => api.patch(`/routes/${routeId}/stops/${stopId}`, data),
  deleteStop: (routeId, stopId) => api.delete(`/routes/${routeId}/stops/${stopId}`),
  reorderStops: (routeId, orderedIds) => api.put(`/routes/${routeId}/stops/reorder`, { orderedIds }),
}

// ── Route Schedules ──────────────────────────────────────
export const schedulesApi = {
  list: (params) => api.get('/schedules', { params }),
  get: (id) => api.get(`/schedules/${id}`),
  create: (data) => api.post('/schedules', data),
  update: (id, data) => api.patch(`/schedules/${id}`, data),
  delete: (id) => api.delete(`/schedules/${id}`),
  addRoute: (scheduleId, data) => api.post(`/schedules/${scheduleId}/routes`, data),
  removeRoute: (scheduleId, routeId) => api.delete(`/schedules/${scheduleId}/routes/${routeId}`),
  copyRoutes: (scheduleId, data) => api.post(`/schedules/${scheduleId}/copy-routes`, data),
  assignBus: (scheduleId, data) => api.post(`/schedules/${scheduleId}/assign`, data),
  unassignBus: (scheduleId, busId) => api.delete(`/schedules/${scheduleId}/assign/${busId}`),
}

// ── Buses ────────────────────────────────────────────────
// ── Branding Settings ────────────────────────────────────
export const brandingApi = {
  get: () => api.get('/settings/branding'),
  update: (formData) => api.put('/settings/branding', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  }),
}

export const busesApi = {
  list: (params) => api.get('/buses', { params }),
  get: (id) => api.get(`/buses/${id}`),
  create: (data) => api.post('/buses', data),
  update: (id, data) => api.patch(`/buses/${id}`, data),
  delete: (id) => api.delete(`/buses/${id}`),
  assignRoute: (id, data) => api.post(`/buses/${id}/assign-route`, data),
}

// ── Mobile Trips, Tickets, Expenses & Shifts ─────────────
export const tripsApi = {
  live: (params) => api.get('/trips/live', { params }),
  start: (data) => api.post('/trips/start', data),
  end: (id, data) => api.post(`/trips/${id}/end`, data),
}

export const ticketsApi = {
  list: (params) => api.get('/tickets', { params }),
  create: (data) => api.post('/tickets', data),
  verify: (data) => api.post('/tickets/verify', data),
}

export const expensesApi = {
  list: (params) => api.get('/expenses', { params }),
  create: (data) => api.post('/expenses', data),
}

export const shiftsApi = {
  summary: (params) => api.get('/shifts/summary', { params }),
  close: (data) => api.post('/shifts/close', data),
}

// ── Bus owners (superadmin) ──────────────────────────────
export const ownersApi = {
  list: () => api.get('/owners'),
  get: (id, params) => api.get(`/owners/${id}`, { params }),
  bank: (id) => api.get(`/owners/${id}/bank`),
  revealBank: (id) => api.get(`/owners/${id}/bank/reveal`),
  unlockBank: (id) => api.post(`/owners/${id}/bank/unlock`),
}

// ── Approvals: new owners and fleet changes from the app (superadmin) ──
export const approvalsApi = {
  list: () => api.get('/fleet-approvals'),
  approveOwner: (groupId) => api.post(`/fleet-approvals/owners/${groupId}/approve`),
  approveChange: (batchId) => api.post(`/fleet-approvals/changes/${batchId}/approve`),
  rejectChange: (batchId, note) => api.post(`/fleet-approvals/changes/${batchId}/reject`, { note }),
}

// ── Deletion requests from the mobile app (superadmin) ──
export const deletionRequestsApi = {
  list: () => api.get('/deletion-requests'),
  restore: (kind, id) => api.post(`/deletion-requests/${kind}/${id}/restore`),
  confirm: (kind, id) => api.post(`/deletion-requests/${kind}/${id}/confirm`),
}

// Master data → Corrections: find misspelled / duplicate stops and merge them (superadmin, nothing deleted)
export const stopCorrectionsApi = {
  duplicates: () => api.get('/stop-corrections/duplicates'),
  search: (q) => api.get('/stop-corrections/search', { params: { q } }),
  merge: (body) => api.post('/stop-corrections/merge', body),
  notDuplicates: (stopIds) => api.post('/stop-corrections/not-duplicates', { stopIds }),
  history: () => api.get('/stop-corrections/merges'),
  undo: (id) => api.post(`/stop-corrections/merges/${id}/undo`),
}

// Superadmin's team (website sub-users with ready-made roles)
export const teamApi = {
  list: () => api.get('/team'),
  create: (body) => api.post('/team', body),
  update: (id, body) => api.patch(`/team/${id}`, body),
}
