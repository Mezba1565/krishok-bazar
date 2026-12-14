// A very small Express look-alike: just enough of the API that src/app.js and src/routes/* use,
// so the real server code can answer requests inside the browser.

function compile(path) {
  const keys = [];
  const src = path.replace(/\/$/, '').replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; });
  return { keys, prefix: new RegExp(`^${src}(?=/|$)`), exact: new RegExp(`^${src}/?$`) };
}

class RouterImpl {
  constructor() { this.stack = []; }
  use(path, ...fns) {
    if (typeof path !== 'string') { fns.unshift(path); path = '/'; }
    for (const fn of fns) this.stack.push({ method: null, ...compile(path === '/' ? '' : path), fn, mount: path !== '/' });
    return this;
  }
  route(method, path, fns) {
    for (const fn of fns) this.stack.push({ method, ...compile(path), fn, route: true });
    return this;
  }
  get(p, ...f) { return this.route('GET', p, f); }
  post(p, ...f) { return this.route('POST', p, f); }
  patch(p, ...f) { return this.route('PATCH', p, f); }
  delete(p, ...f) { return this.route('DELETE', p, f); }

  // Express-style dispatch: walk the stack, honour next() and next(err).
  handle(req, res, done) {
    let i = 0;
    const base = req.path;
    const next = err => {
      if (res.finished) return;
      const layer = this.stack[i++];
      if (!layer) { req.path = base; return done(err); }
      const m = (layer.route ? layer.exact : layer.prefix).exec(base);
      if (!m || (layer.method && layer.method !== req.method)) return next(err);
      if (layer.route) layer.keys.forEach((k, j) => { req.params[k] = decodeURIComponent(m[j + 1]); });
      const isErr = layer.fn.length === 4;
      if (err ? !isErr : isErr) return next(err);
      const sub = layer.fn instanceof RouterImpl ? layer.fn : null;
      try {
        if (sub) {
          req.path = base.slice(m[0].length) || '/';
          return sub.handle(req, res, e => { req.path = base; next(e); });
        }
        req.path = layer.mount ? base.slice(m[0].length) || '/' : base;
        const out = err ? layer.fn(err, req, res, next) : layer.fn(req, res, next);
        req.path = base;
        if (out && typeof out.catch === 'function') out.catch(next);
      } catch (e) {
        req.path = base;
        next(e);
      }
    };
    next();
  }
}

// Express lets routes call Router() without `new`.
export function Router() { return new RouterImpl(); }

function express() {
  const app = new RouterImpl();
  app.disable = () => {};
  app.listen = () => { throw new Error('not in the browser demo'); };
  return app;
}
express.Router = Router;
express.json = () => (_req, _res, next) => next();
express.static = () => (_req, _res, next) => next();
export default express;
