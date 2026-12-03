export function renderStudio(basePath = ""): string {
  if (basePath && !/^(\/[a-z0-9-]+)+$/.test(basePath)) throw new Error("Invalid application base path");
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="Compose, review, and publish your enterprise front-end experience.">
  <meta name="application-base" content="${basePath}">
  <title>FCMS — Enterprise Studio</title>
  <link rel="icon" type="image/svg+xml" href="${basePath}/assets/favicon.svg">
  <link rel="stylesheet" href="${basePath}/assets/style.css">
  <script type="module" src="${basePath}/assets/studio.js"></script>
</head>
<body class="studio-body">
  <a class="skip-link" href="#studio-main">Skip to content</a>
  <div id="studio"><main id="studio-main" tabindex="-1"><p class="boot-message" role="status">Opening your workspace…</p></main></div>
  <noscript>This workspace requires JavaScript to sign in and manage your compositions.</noscript>
</body>
</html>`;
}
