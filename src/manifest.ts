/** Chrome MV3 manifest (CRXJS consumes this object at build time). */
export default {
  manifest_version: 3,
  name: 'SentryFill',
  version: '0.1.0',
  description:
    'AI-powered medical form auto-fill using a local zero-knowledge encrypted vault.',
  permissions: ['storage', 'scripting', 'activeTab'],
  // Explicit strict CSP for extension pages (stricter than the MV3 default:
  // blocks base-uri injection and form actions to remote origins).
  content_security_policy: {
    extension_pages:
      "script-src 'self'; object-src 'self'; base-uri 'self'; form-action 'self'",
  },
  action: {
    default_popup: 'src/popup/index.html',
    default_title: 'SentryFill',
  },
  background: {
    service_worker: 'src/background/index.ts',
    type: 'module',
  },
};
