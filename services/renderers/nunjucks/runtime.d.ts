declare module "nunjucks/browser/nunjucks-slim.js" {
  const runtime: {
    Environment: typeof import("nunjucks").Environment;
    PrecompiledLoader: new (templates: Record<string, object>) => import("nunjucks").PrecompiledLoader;
  };
  export default runtime;
}
