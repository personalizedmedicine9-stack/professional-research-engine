import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { createServer as createHttpServer } from 'http';

// Vite plugin that mounts all /api/* handlers directly inside the Vite dev
// server — no separate node server process required.
function apiPlugin() {
  return {
    name: 'api-handler',
    async configureServer(server) {
      // Dynamically import handlers (ESM, server-side only)
      const [
        { default: searchHandler },
        { default: suggestHandler },
        { default: healthHandler },
        { default: generateReviewHandler },
        { default: generateChapterHandler },
        { default: generateOutlineHandler },
        { default: rewriteSelectionHandler },
      ] = await Promise.all([
        import('./api/search.js'),
        import('./api/suggest.js'),
        import('./api/health.js'),
        import('./api/generate-review.js'),
        import('./api/generate-chapter.js'),
        import('./api/generate-outline.js'),
        import('./api/rewrite-selection.js'),
      ]);

      // Minimal Express-compatible req/res shim so handlers work as-is
      function shimRes(nodeRes) {
        let statusCode = 200;
        const headers = {};
        const shim = {
          headersSent: false,
          status(code) { statusCode = code; return shim; },
          set(obj) {
            if (obj && typeof obj === 'object') {
              for (const [k, v] of Object.entries(obj)) headers[k] = v;
            }
            return shim;
          },
          json(data) {
            shim.headersSent = true;
            const body = JSON.stringify(data);
            headers['Content-Type'] = 'application/json';
            nodeRes.writeHead(statusCode, headers);
            nodeRes.end(body);
          },
          end() {
            shim.headersSent = true;
            nodeRes.writeHead(statusCode, headers);
            nodeRes.end();
          },
        };
        return shim;
      }

      function shimReq(nodeReq, body) {
        const url  = new URL(nodeReq.url, 'http://localhost');
        const query = {};
        for (const [k, v] of url.searchParams) query[k] = v;
        return {
          method:  nodeReq.method,
          url:     nodeReq.url,
          headers: nodeReq.headers,
          query,
          body,
        };
      }

      server.middlewares.use(async (nodeReq, nodeRes, next) => {
        const path = new URL(nodeReq.url, 'http://localhost').pathname;

        let handler = null;
        if (path === '/api/search')           handler = searchHandler;
        if (path === '/api/suggest')          handler = suggestHandler;
        if (path === '/api/health')           handler = healthHandler;
        if (path === '/api/generate-review')  handler = generateReviewHandler;
        if (path === '/api/generate-chapter') handler = generateChapterHandler;
        if (path === '/api/generate-outline')    handler = generateOutlineHandler;
        if (path === '/api/rewrite-selection')   handler = rewriteSelectionHandler;

        if (!handler) return next();

        // Collect body if POST
        let body = {};
        if (nodeReq.method === 'POST') {
          body = await new Promise(resolve => {
            let raw = '';
            nodeReq.on('data', c => { raw += c; });
            nodeReq.on('end', () => {
              try { resolve(JSON.parse(raw)); } catch { resolve({}); }
            });
          });
        }

        const req = shimReq(nodeReq, body);
        const res = shimRes(nodeRes);
        try {
          await handler(req, res);
        } catch (err) {
          console.error('[api]', path, err.message);
          if (!res.headersSent) {
            nodeRes.writeHead(500, { 'Content-Type': 'application/json' });
            nodeRes.end(JSON.stringify({ error: err.message }));
          }
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), apiPlugin()],
  build: {
    rollupOptions: {
      output: {
        manualChunks: { react: ['react', 'react-dom'] },
      },
    },
  },
});
