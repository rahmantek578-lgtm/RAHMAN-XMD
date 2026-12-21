'use strict';

function attachWorkerHttpRoutes(app, options = {}) {
  const control = options.control;
  const registry = options.registry;
  const workerId = options.workerId;
  const startSession = options.startSession;
  const stopSession = options.stopSession;
  const getSessionStatus = options.getSessionStatus || (async () => ({ status: 'unknown' }));
  const listGroups = options.listGroups || (async () => ({ groups: [] }));
  const setGroupAds = options.setGroupAds || (async () => { throw new Error('Group settings are unavailable.'); });

  if (!app || typeof app.post !== 'function') throw new TypeError('An Express-compatible app is required.');
  if (!control || typeof control.verify !== 'function') throw new TypeError('Worker request authentication is required.');
  if (!registry || typeof registry.validateAssignment !== 'function') throw new TypeError('Assignment validation is required.');
  if (typeof workerId !== 'string' || !/^[a-zA-Z0-9._-]{1,100}$/.test(workerId)) throw new TypeError('Invalid worker ID.');
  if (typeof startSession !== 'function' || typeof stopSession !== 'function') throw new TypeError('Session lifecycle callbacks are required.');

  async function authorize(req, res, next) {
    try {
      const body = req.body || {};
      const userId = String(body.userId || '');
      const assignedWorker = String(body.workerId || '');
      const token = String(body.fencingToken || '');
      const validSignature = control.verify(req.method, req.path, body, req.headers || {});
      if (!validSignature || assignedWorker !== workerId) return res.status(401).json({ message: 'Worker authentication failed.' });
      const validLease = await registry.validateAssignment(userId, workerId, token);
      if (!validLease) return res.status(409).json({ message: 'This account is no longer assigned to this worker.' });
      req.workerAssignment = { userId, workerId, fencingToken: token };
      return await next();
    } catch (error) {
      res.status(500).json({ message: 'Could not validate worker ownership.' });
    }
  }

  app.post('/internal/session/pair', authorize, async (req, res) => {
    try {
      const phone = String(req.body.phone || '');
      if (!/^\d{8,15}$/.test(phone)) return res.status(400).json({ message: 'Invalid phone number.' });
      const result = await startSession(req.workerAssignment, phone);
      res.set('Cache-Control', 'no-store');
      res.json(result || {});
    } catch (error) {
      try { await stopSession(req.workerAssignment, false); } catch (_) {}
      res.status(502).json({ message: error.message || 'Could not start WhatsApp session.' });
    }
  });

  app.post('/internal/session/disconnect', authorize, async (req, res) => {
    try {
      await stopSession(req.workerAssignment, true);
      res.json({ status: 'disconnected' });
    } catch (error) {
      res.status(500).json({ message: error.message || 'Could not disconnect WhatsApp session.' });
    }
  });

  app.post('/internal/session/status', authorize, async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      res.json(await getSessionStatus(req.workerAssignment));
    } catch (error) {
      res.status(500).json({ message: 'Could not read WhatsApp session status.' });
    }
  });


  app.post('/internal/session/groups', authorize, async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      res.json(await listGroups(req.workerAssignment));
    } catch (error) {
      res.status(500).json({ message: 'Could not read groups for this account.' });
    }
  });

  app.post('/internal/session/ads-group', authorize, async (req, res) => {
    try {
      const jid = String(req.body.jid || '');
      const enabled = req.body.enabled;
      if (!/^\\d+-\\d+@g\\.us$/.test(jid) || typeof enabled !== 'boolean') {
        return res.status(400).json({ message: 'Invalid group setting.' });
      }
      res.json(await setGroupAds(req.workerAssignment, jid, enabled));
    } catch (error) {
      res.status(403).json({ message: error.message || 'Could not update group setting.' });
    }
  });

  return { authorize };
}

module.exports = { attachWorkerHttpRoutes };
