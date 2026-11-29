
const origin = 'https://dylanevans00-coder.github.io';

export default {
  async fetch(request, env) {
    const headers = {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Cache-Control': 'no-store',
      'Vary': 'Origin'
    };

    const json = (body, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers
      });

    // Handle browser preflight requests
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers
      });
    }

    // Backend health check
    if (request.method === 'GET') {
      return json({
        ok: true,
        service: 'climb-os',
        providerConnected: Boolean(env.AI),
        authenticationConfigured: Boolean(env.COACH_ACCESS_TOKEN),
        inferenceEnabled: false
      });
    }

    // Only accept POST requests
    if (request.method !== 'POST') {
      return json({
        error: 'Method not allowed'
      }, 405);
    }

    // Verify authentication configuration
    if (!env.COACH_ACCESS_TOKEN) {
      return json({
        error: 'Endpoint authentication not configured'
      }, 503);
    }

    // Authenticate the request
    if (
      request.headers.get('Authorization') !==
      `Bearer ${env.COACH_ACCESS_TOKEN}`
    ) {
      return json({
        error: 'Unauthorized'
      }, 401);
    }

    // Verify Workers AI binding
    if (!env.AI) {
      return json({
        error: 'Workers AI binding not configured'
      }, 503);
    }

    return json({
      error: 'AI inference not enabled yet'
    }, 503);
  }
};
